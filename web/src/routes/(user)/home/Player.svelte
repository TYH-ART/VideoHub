<script lang="ts">
  import { toastManager } from '@immich/ui';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import { getAssetVideoHubMeta } from '../videohub/videohub.ts';
  import CleanScreenIcon from './CleanScreenIcon.svelte';
  import PlayerHeader from './PlayerHeader.svelte';
  import PlayerInfoPanel from './PlayerInfoPanel.svelte';
  import PlayerStage from './PlayerStage.svelte';
  import { artwork } from './artwork.svelte.ts';
  import { display } from './display.svelte.ts';
  import { info } from './info.svelte.ts';
  import type { Clip, HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';
  import { formatPlayerDuration, getPlayerQueueState, getSameSourceClips } from './player-utils.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  const clip = $derived(hub.selected);
  const isDouyin = $derived(clip?.source === 'douyin');
  const douyinMeta = $derived(clip && isDouyin ? getAssetVideoHubMeta(clip.asset) : undefined);
  const activePool = $derived.by(() => {
    if (!clip) {
      return hub.clips;
    }
    const cinema = (hub as HubModel & { cinemaClips?: Clip[] }).cinemaClips ?? [];
    return cinema.some((item) => item.id === clip.id) ? cinema : hub.clips;
  });
  const queueState = $derived(clip ? getPlayerQueueState(activePool, hub.queue, clip) : null);
  const isQueue = $derived(queueState?.isQueue ?? false);
  const canPrev = $derived(queueState?.canPrev ?? false);
  const canNext = $derived(queueState?.canNext ?? false);
  const canStepAny = $derived(canPrev || canNext);
  const autoNextSlideshow = $derived(info.show('autoplay') && (isQueue ? canNext : hub.autoNext && canNext));

  let stageRef = $state<PlayerStage | undefined>(undefined);
  let liveTime = $state(0);
  let liveDuration = $state(0);
  let isInfoDrawerOpen = $state(false);
  let isCleanScreen = $state(Boolean((display as typeof display & { cleanStart?: boolean }).cleanStart));
  let confirmRemoveOpen = $state(false);
  let capturingCover = $state(false);
  let undoState = $state<{ clip: Clip; wasQueue: boolean; previousQueue: Clip[] } | null>(null);
  let undoTimer: ReturnType<typeof setTimeout> | undefined;

  let trackedClip: Clip | null = null;
  let trackedTime = 0;
  let trackedDuration = 0;
  let hasPlayedCurrent = false;
  let lastRecordAt = 0;
  let lastRecordedClipId: string | null = null;
  let lastStepAt = 0;
  let pushedHistory = false;
  let unlistenPopstate: (() => void) | undefined;

  const HISTORY_THROTTLE_MS = 2000;

  function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) {
      return false;
    }
    if (target instanceof HTMLElement && target.isContentEditable) {
      return true;
    }
    return target.closest('input, textarea, select') !== null;
  }

  function isInteractiveControlTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) {
      return false;
    }
    return target.closest('video, button, a, input, textarea, select') !== null || isEditableTarget(target);
  }

  function flushSnapshot(overrideTime?: number, overrideDuration?: number) {
    if (!trackedClip) {
      return;
    }
    const time = overrideTime === undefined ? trackedTime : overrideTime;
    const duration = overrideDuration === undefined ? trackedDuration : overrideDuration;
    if (!hasPlayedCurrent && time <= 0.5 && !hub.history[trackedClip.id]) {
      return;
    }
    lastRecordAt = Date.now();
    lastRecordedClipId = trackedClip.id;
    hub.record(trackedClip, Math.max(0, time), Math.max(0, duration));
  }

  function handleProgress(time: number, duration: number) {
    trackedTime = time;
    trackedDuration = duration;
    liveTime = time;
    liveDuration = duration;
    if (time > 0) {
      hasPlayedCurrent = true;
    }
    if (!trackedClip) {
      return;
    }
    if (time <= 0.5 && !hub.history[trackedClip.id]) {
      return;
    }
    const now = Date.now();
    if (lastRecordedClipId === trackedClip.id && now - lastRecordAt < HISTORY_THROTTLE_MS) {
      return;
    }
    lastRecordAt = now;
    lastRecordedClipId = trackedClip.id;
    hub.record(trackedClip, Math.max(0, time), Math.max(0, duration));
  }

  function handleFlush(time: number, duration: number) {
    trackedTime = time;
    trackedDuration = duration;
    liveTime = time;
    liveDuration = duration;
    if (time > 0) {
      hasPlayedCurrent = true;
    }
    flushSnapshot(time, duration);
  }

  function handleEnded(duration: number) {
    trackedTime = duration;
    trackedDuration = duration;
    liveTime = duration;
    liveDuration = duration;
    hasPlayedCurrent = true;
    flushSnapshot(duration, duration);
    if (!queueState || !info.show('autoplay')) {
      return;
    }
    if (queueState.isQueue) {
      if (queueState.nextClip) {
        stepClip('next', 0);
      }
      return;
    }
    if (hub.autoNext && queueState.nextClip) {
      stepClip('next', 0);
    }
  }

  function popPlayerHistory() {
    unlistenPopstate?.();
    unlistenPopstate = undefined;
    if (!pushedHistory) {
      return;
    }
    pushedHistory = false;
    try {
      const state = history.state as Record<string, unknown> | null;
      if (state?.videohubPlayer) {
        history.back();
      }
    } catch (error) {
      const _ = error;
    }
  }

  function returnHome() {
    if (hub.view === 'home' && hub.source === 'all') {
      closePlayer();
      return;
    }
    if (pushedHistory && history.state?.videohubPlayer) {
      const state = { ...history.state };
      delete state.videohubPlayer;
      history.replaceState(state, '');
      pushedHistory = false;
    }
    closePlayer();
    hub.navigate('home');
  }

  function closePlayer() {
    flushSnapshot();
    popPlayerHistory();
    hub.close();
  }

  function jumpToAuthor(author: string) {
    if (!author) {
      return;
    }
    flushSnapshot();
    popPlayerHistory();
    hub.navigate('author', undefined, author);
    hub.close();
  }

  function stepClip(direction: 'next' | 'prev', cooldownMs = 220) {
    if (!clip || !queueState) {
      return;
    }
    const now = Date.now();
    if (now - lastStepAt < cooldownMs) {
      return;
    }
    const target = direction === 'next' ? queueState.nextClip : queueState.prevClip;
    if (!target) {
      return;
    }
    lastStepAt = now;
    flushSnapshot();
    if (queueState.isQueue) {
      hub.selected = target;
    } else {
      hub.play(target);
    }
  }

  function enterCleanScreen() {
    isInfoDrawerOpen = false;
    confirmRemoveOpen = false;
    isCleanScreen = true;
  }

  async function handleCaptureCover() {
    if (!clip || capturingCover) {
      return;
    }
    capturingCover = true;
    try {
      const source = stageRef?.getCaptureSource() ?? null;
      const saved = await artwork.captureCover(clip.id, source);
      if (saved) {
        toastManager.success('已将当前播放帧设为封面');
      }
    } finally {
      capturingCover = false;
    }
  }

  function requestTrash() {
    if (!clip) {
      return;
    }
    const shouldConfirm = (display as typeof display & { confirmRemove?: boolean }).confirmRemove ?? true;
    if (shouldConfirm) {
      confirmRemoveOpen = true;
      return;
    }
    performTrashRemove();
  }

  function performTrashRemove() {
    confirmRemoveOpen = false;
    if (!clip || !queueState) {
      return;
    }
    const targetClip = clip;
    const wasQueue = queueState.isQueue;
    const previousQueue = wasQueue ? [...hub.queue] : [];
    const currentIndex = queueState.index;

    const remaining = wasQueue
      ? previousQueue.filter((item) => item.id !== targetClip.id)
      : getSameSourceClips(activePool, targetClip).filter((item) => item.id !== targetClip.id);

    const nextClip =
      remaining.length === 0
        ? null
        : wasQueue
          ? remaining[Math.min(currentIndex, remaining.length - 1)]
          : remaining[currentIndex % remaining.length];

    flushSnapshot();
    clearTimeout(undoTimer);
    undoState = { clip: targetClip, wasQueue, previousQueue };
    undoTimer = setTimeout(() => {
      undoState = null;
    }, 6000);

    organizer.remove([targetClip]);

    if (nextClip) {
      if (wasQueue) {
        hub.selected = nextClip;
      } else {
        hub.play(nextClip);
      }
      return;
    }

    popPlayerHistory();
    hub.close();
    toastManager.info('已移至回收站');
  }

  function undoTrashRemove() {
    clearTimeout(undoTimer);
    const pending = undoState;
    undoState = null;
    if (!pending) {
      return;
    }
    organizer.restore([pending.clip.id]);
    if (pending.wasQueue) {
      hub.queue = pending.previousQueue;
      hub.selected = pending.clip;
    } else {
      hub.play(pending.clip);
    }
  }

  function goToTrashView() {
    clearTimeout(undoTimer);
    undoState = null;
    flushSnapshot();
    popPlayerHistory();
    hub.navigate('trash');
    hub.close();
  }

  $effect(() => {
    const nextClip = clip;
    untrack(() => {
      if (trackedClip && trackedClip.id !== nextClip?.id) {
        flushSnapshot();
        trackedTime = 0;
        trackedDuration = nextClip?.duration ?? 0;
        liveTime = 0;
        liveDuration = nextClip?.duration ?? 0;
        hasPlayedCurrent = false;
        lastRecordAt = 0;
        lastRecordedClipId = null;
        isInfoDrawerOpen = false;
      } else if (!trackedClip && nextClip) {
        trackedTime = 0;
        trackedDuration = nextClip.duration ?? 0;
        liveTime = 0;
        liveDuration = nextClip.duration ?? 0;
      }
      if (nextClip?.source !== 'douyin') {
        isInfoDrawerOpen = false;
      }
      trackedClip = nextClip;
    });
  });

  onMount(() => {
    try {
      const currentState =
        history.state && typeof history.state === 'object' ? (history.state as Record<string, unknown>) : {};
      if (!currentState.videohubPlayer) {
        history.pushState({ ...currentState, videohubPlayer: true }, '');
        pushedHistory = true;
      }
    } catch (error) {
      const _ = error;
    }

    const cleanups: Array<() => void> = [];

    unlistenPopstate = on(window, 'popstate', () => {
      const state = history.state as Record<string, unknown> | null;
      if (!state?.videohubPlayer) {
        pushedHistory = false;
        flushSnapshot();
        hub.close();
      }
    });

    cleanups.push(
      on(window, 'keydown', (event: KeyboardEvent) => {
        if(organizer.isOpen || event.defaultPrevented)return;
        if (event.metaKey || event.ctrlKey || event.altKey) {
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (confirmRemoveOpen) {
            confirmRemoveOpen = false;
            return;
          }
          if (isInfoDrawerOpen) {
            isInfoDrawerOpen = false;
            return;
          }
          if (isCleanScreen) {
            isCleanScreen = false;
            return;
          }
          closePlayer();
          return;
        }
        if (isEditableTarget(event.target)) {
          return;
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          stepClip('next', 180);
          return;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          stepClip('prev', 180);
          return;
        }
        if (event.key === ' ' && !isInteractiveControlTarget(event.target)) {
          event.preventDefault();
          stageRef?.togglePlayPause();
          return;
        }
        if ((event.key === 'm' || event.key === 'M') && !isInteractiveControlTarget(event.target)) {
          stageRef?.toggleMute();
        }
      }),
      on(document, 'visibilitychange', () => {
        if (document.hidden) {
          stageRef?.pause();
          flushSnapshot();
        }
      }),
      on(window, 'pagehide', () => {
        flushSnapshot();
      }),
    );

    return () => {
      unlistenPopstate?.();
      unlistenPopstate = undefined;
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
  });

  onDestroy(() => {
    clearTimeout(undoTimer);
    flushSnapshot();
  });

  const footerDuration = $derived(liveDuration > 0 ? liveDuration : (clip?.duration ?? 0));
  const hasCustomCover = $derived(clip ? Boolean(artwork.cover(clip.id).trim()) : false);
</script>

{#if clip}
  <div
    data-testid="home-player-overlay"
    role="dialog"
    aria-modal="true"
    aria-label={clip.title ? `播放 ${clip.title}` : '视频播放器'}
    class="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#050507] text-white"
  >
    {#if !isCleanScreen}
      <PlayerHeader
        {hub}
        {clip}
        index={queueState?.index ?? 0}
        total={queueState?.total ?? 0}
        {isQueue}
        {canPrev}
        {canNext}
        {isDouyin}
        {hasCustomCover}
        {capturingCover}
        onHome={returnHome}
        onClose={closePlayer}
        onStep={(direction) => stepClip(direction, 0)}
        onJumpAuthor={jumpToAuthor}
        onOpenInfo={() => (isInfoDrawerOpen = true)}
        onCleanScreen={enterCleanScreen}
        onCaptureCover={() => void handleCaptureCover()}
        onRequestTrash={requestTrash}
      />
    {/if}

    <div class="relative flex min-h-0 flex-1 flex-row overflow-hidden">
      <div class="flex min-w-0 flex-1 flex-col overflow-hidden">
        <PlayerStage
          bind:this={stageRef}
          {hub}
          {clip}
          {canPrev}
          {canNext}
          {autoNextSlideshow}
          clean={isCleanScreen}
          onStep={(direction) => stepClip(direction, 260)}
          onProgress={handleProgress}
          onFlush={handleFlush}
          onEnded={handleEnded}
        />

        {#if !isCleanScreen}
          <footer
            data-no-gesture
            data-testid="player-footer"
            class="flex shrink-0 flex-col gap-2 border-t border-white/10 bg-[#09090b]/94 px-3 pt-2.5 pb-[max(env(safe-area-inset-bottom,0px),0.625rem)] backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between sm:px-5"
          >
            <div class="flex min-w-0 flex-1 flex-col gap-1.5">
              <p class="truncate text-sm font-medium text-white lg:hidden" data-testid="player-footer-title">
                {clip.title || '未命名作品'}
              </p>

              {#if clip.tags.length > 0}
                <div class="flex scrollbar-hidden items-center gap-1.5 overflow-x-auto" data-testid="player-tags">
                  {#each clip.tags as tag (tag)}
                    <span
                      class="shrink-0 rounded-full border border-white/12 bg-white/8 px-2.5 py-0.5 text-xs whitespace-nowrap text-white/80"
                    >
                      #{tag}
                    </span>
                  {/each}
                </div>
              {/if}
            </div>

            <div class="flex shrink-0 items-center justify-between gap-3 text-xs text-white/55 sm:justify-end">
              {#if footerDuration > 0}
                <span class="tabular-nums" data-testid="player-time-summary">
                  {formatPlayerDuration(liveTime)} / {formatPlayerDuration(footerDuration)}
                </span>
              {/if}
              <span class="hidden md:inline">
                {#if isQueue}
                  {canStepAny ? '播放队列 · 上下滑动或 ↑↓ 切换 · Esc 返回' : '播放队列 · Esc 返回'}
                {:else}
                  {canStepAny ? '上下滑动或 ↑↓ 切换同来源作品 · Esc 返回' : 'Esc 返回'}
                {/if}
              </span>
            </div>
          </footer>
        {/if}
      </div>

      {#if !isCleanScreen && isDouyin}
        <PlayerInfoPanel
          asset={clip.asset}
          author={clip.author}
          title={clip.title}
          fallbackCaption={clip.asset.exifInfo?.description ?? ''}
          fallbackDate={clip.asset.exifInfo?.dateTimeOriginal ?? clip.asset.fileCreatedAt}
          tags={clip.tags}
          importLiked={douyinMeta?.liked ?? false}
          importBookmarked={douyinMeta?.bookmarked ?? false}
          openMobileDrawer={isInfoDrawerOpen}
          onCloseMobileDrawer={() => (isInfoDrawerOpen = false)}
          onAuthorClick={(author) => jumpToAuthor(author)}
        />
      {/if}

      {#if isCleanScreen}
        <button
          type="button"
          data-no-gesture
          data-testid="player-exit-clean-screen"
          aria-label="退出清屏"
          title="退出清屏"
          onclick={() => (isCleanScreen = false)}
          class="absolute right-4 bottom-5 z-40 flex size-10 items-center justify-center rounded-full border border-white/25 bg-black/65 text-white shadow-2xl backdrop-blur-md transition hover:border-white/50 hover:bg-black/85 active:scale-95"
        >
          <CleanScreenIcon class="size-5" active />
        </button>
      {/if}
    </div>

    {#if undoState && !isCleanScreen}
      <div
        data-no-gesture
        data-testid="player-undo-toast"
        role="status"
        class="fixed bottom-16 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full border border-white/20 bg-zinc-950/95 px-4 py-2 text-xs text-white shadow-2xl backdrop-blur-xl"
      >
        <span>已移至回收站</span>
        <button
          type="button"
          data-testid="player-undo-button"
          onclick={undoTrashRemove}
          class="rounded-full bg-white px-3 py-1 font-semibold text-black transition hover:bg-zinc-200 active:scale-95"
        >
          撤销
        </button>
        <button
          type="button"
          data-testid="player-go-trash"
          onclick={goToTrashView}
          class="rounded-full border border-white/20 px-2.5 py-1 text-white/85 transition hover:border-white/40 hover:text-white"
        >
          回收站
        </button>
      </div>
    {/if}

    {#if confirmRemoveOpen}
      <div
        data-no-gesture
        data-testid="player-remove-confirm"
        role="dialog"
        aria-modal="true"
        aria-label="确认移至回收站"
        class="fixed inset-0 z-60 flex items-center justify-center bg-black/75 px-4 backdrop-blur-sm"
      >
        <div
          class="w-full max-w-xs space-y-4 rounded-3xl border border-white/15 bg-zinc-950 p-5 text-center shadow-2xl"
        >
          <div class="space-y-1.5">
            <h3 class="text-base font-semibold text-white">移至回收站？</h3>
            <p class="text-xs text-white/65">移除后可在回收站恢复。</p>
          </div>
          <div class="flex items-center justify-center gap-2.5">
            <button
              type="button"
              data-testid="player-remove-cancel"
              onclick={() => (confirmRemoveOpen = false)}
              class="rounded-full border border-white/18 bg-white/8 px-4 py-2 text-xs font-medium text-white transition hover:bg-white/15"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="player-remove-confirm-button"
              onclick={performTrashRemove}
              class="rounded-full bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200"
            >
              移至回收站
            </button>
          </div>
        </div>
      </div>
    {/if}
  </div>
{/if}
