<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import type { Clip, HubModel } from './model.svelte.ts';
  import PlayerHeader from './PlayerHeader.svelte';
  import PlayerStage from './PlayerStage.svelte';
  import {
    formatPlayerDuration,
    getPlayerQueueState,
  } from './player-utils.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  const clip = $derived(hub.selected);
  const queueState = $derived(clip ? getPlayerQueueState(hub.clips, hub.queue, clip) : null);
  const isQueue = $derived(queueState?.isQueue ?? false);
  const canPrev = $derived(queueState?.canPrev ?? false);
  const canNext = $derived(queueState?.canNext ?? false);
  const canStepAny = $derived(canPrev || canNext);

  let stageRef = $state<PlayerStage | undefined>(undefined);
  let liveTime = $state(0);
  let liveDuration = $state(0);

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
    if (!queueState) {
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
      } else if (!trackedClip && nextClip) {
        trackedTime = 0;
        trackedDuration = nextClip.duration ?? 0;
        liveTime = 0;
        liveDuration = nextClip.duration ?? 0;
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
        if (event.metaKey || event.ctrlKey || event.altKey) {
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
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
    flushSnapshot();
  });

  const footerDuration = $derived(liveDuration > 0 ? liveDuration : (clip?.duration ?? 0));
</script>

{#if clip}
  <div
    data-testid="home-player-overlay"
    role="dialog"
    aria-modal="true"
    aria-label={clip.title ? `播放 ${clip.title}` : '视频播放器'}
    class="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#050507] text-white"
  >
    <PlayerHeader
      {hub}
      {clip}
      index={queueState?.index ?? 0}
      total={queueState?.total ?? 0}
      {isQueue}
      {canPrev}
      {canNext}
      onClose={closePlayer}
      onStep={(direction) => stepClip(direction, 0)}
      onJumpAuthor={jumpToAuthor}
    />

    <PlayerStage
      bind:this={stageRef}
      {hub}
      {clip}
      {canPrev}
      {canNext}
      onStep={(direction) => stepClip(direction, 260)}
      onProgress={handleProgress}
      onFlush={handleFlush}
      onEnded={handleEnded}
    />

    <footer
      data-no-gesture
      data-testid="player-footer"
      class="flex shrink-0 flex-col gap-2 border-t border-white/10 bg-[#09090b]/94 px-3 pt-2.5 pb-[max(env(safe-area-inset-bottom,0px),0.625rem)] backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between sm:px-5"
    >
      <div class="flex min-w-0 flex-1 flex-col gap-1.5">
        <p class="truncate text-sm font-medium text-white lg:hidden" data-testid="player-footer-title">
          {clip.title || '未命名视频'}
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
            {canStepAny ? '上下滑动或 ↑↓ 切换同来源视频 · Esc 返回' : 'Esc 返回'}
          {/if}
        </span>
      </div>
    </footer>
  </div>
{/if}
