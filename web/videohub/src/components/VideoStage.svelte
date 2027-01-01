<script lang="ts">
  import LoadingDots from '#lib/components/LoadingDots.svelte';
  import { Icon } from '@immich/ui';
  import { mdiAlertCircleOutline, mdiChevronDown, mdiPlay, mdiRefresh, mdiVolumeOff } from '@mdi/js';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import { SWIPE_COOLDOWN_MS, WHEEL_COOLDOWN_MS, type FeedController } from '../lib/feed-state.svelte.ts';
  import { getVideoUrl, releaseVideoElement } from '../lib/feed.ts';
  import type { FeedItem } from '../lib/types.ts';

  interface Props {
    feed: FeedController;
    currentItem: FeedItem;
    nextPreloadItem: FeedItem | null;
  }

  let { feed, currentItem, nextPreloadItem }: Props = $props();

  let stageEl = $state<HTMLElement | undefined>(undefined);
  let activeVideoEl = $state<HTMLVideoElement | undefined>(undefined);

  let activePointerId = $state<number | null>(null);
  let startX = 0;
  let startY = 0;
  let hasDragged = false;
  let dragOffsetY = $state(0);
  let suppressClickUntil = 0;
  let showUnmuteHint = $state(false);
  let unmuteHintTimer: ReturnType<typeof setTimeout> | undefined;

  let wheelAccumulator = 0;
  let lastWheelAt = 0;
  let lastWheelSwitchAt = 0;

  const WHEEL_THRESHOLD = 45;
  const WHEEL_IDLE_RESET_MS = 180;
  const SWIPE_THRESHOLD_PX = 52;
  const UNMUTE_HINT_DURATION_MS = 3500;

  function triggerUnmuteHint() {
    clearTimeout(unmuteHintTimer);
    if (!feed.isMuted) {
      showUnmuteHint = false;
      return;
    }
    showUnmuteHint = true;
    unmuteHintTimer = setTimeout(() => {
      showUnmuteHint = false;
    }, UNMUTE_HINT_DURATION_MS);
  }

  const activeSrc = $derived(getVideoUrl(currentItem.id));
  const preloadSrc = $derived(nextPreloadItem ? getVideoUrl(nextPreloadItem.id) : null);

  function mapMediaError(video: HTMLVideoElement): string {
    switch (video.error?.code) {
      case MediaError.MEDIA_ERR_NETWORK: {
        return '网络异常，无法加载原片视频';
      }
      case MediaError.MEDIA_ERR_DECODE: {
        return '视频解码失败，媒体数据可能损坏';
      }
      case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED: {
        return '原片地址不可用或当前浏览器不支持该格式';
      }
      default: {
        return '视频播放失败，请点击重试或切换下一条';
      }
    }
  }

  async function attemptPlay(video: HTMLVideoElement) {
    try {
      video.muted = feed.isMuted;
      await video.play();
      if (document.hidden) {
        video.pause();
        feed.isPlaying = false;
        feed.isBuffering = false;
        return;
      }
      feed.isPlaying = !video.paused;
      feed.isBuffering = false;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      if (error instanceof DOMException && error.name === 'NotAllowedError' && !video.muted) {
        feed.isMuted = true;
        video.muted = true;
        try {
          await video.play();
          feed.isPlaying = !video.paused;
          feed.isBuffering = false;
          return;
        } catch {
          feed.isPlaying = false;
          feed.isBuffering = false;
          return;
        }
      }
      feed.isPlaying = false;
      feed.isBuffering = false;
    }
  }

  function attachActiveVideo(node: HTMLVideoElement) {
    untrack(() => {
      activeVideoEl = node;
      node.muted = feed.isMuted;
      node.playsInline = true;
      node.setAttribute('webkit-playsinline', 'true');
      feed.isBuffering = true;
      feed.playbackError = null;
      void attemptPlay(node);
    });

    return () => {
      if (activeVideoEl === node) {
        activeVideoEl = undefined;
      }
      releaseVideoElement(node);
    };
  }

  function attachPreloadVideo(node: HTMLVideoElement) {
    untrack(() => {
      node.muted = true;
      node.playsInline = true;
    });

    return () => {
      releaseVideoElement(node);
    };
  }

  $effect(() => {
    if (activeVideoEl) {
      activeVideoEl.muted = feed.isMuted;
    }
    if (feed.isMuted) {
      triggerUnmuteHint();
    } else {
      clearTimeout(unmuteHintTimer);
      showUnmuteHint = false;
    }
  });

  export function toggleMute() {
    feed.toggleMute();
    if (activeVideoEl) {
      activeVideoEl.muted = feed.isMuted;
      if (!feed.isMuted && activeVideoEl.paused && !feed.playbackError) {
        void attemptPlay(activeVideoEl);
      }
    }
  }

  export function unmuteAndPlay(event?: Event) {
    event?.stopPropagation();
    feed.unmute();
    if (activeVideoEl) {
      activeVideoEl.muted = false;
      if (activeVideoEl.paused && !feed.playbackError) {
        void attemptPlay(activeVideoEl);
      }
    }
  }

  export function togglePlayPause() {
    if (!activeVideoEl || feed.playbackError) {
      return;
    }
    if (activeVideoEl.paused) {
      void attemptPlay(activeVideoEl);
    } else {
      activeVideoEl.pause();
      feed.isPlaying = false;
      feed.isBuffering = false;
    }
  }

  export function seekTo(seconds: number) {
    if (!activeVideoEl) {
      return;
    }
    const maxDuration = Number.isFinite(activeVideoEl.duration) ? activeVideoEl.duration : feed.duration;
    const clamped = Math.min(maxDuration > 0 ? maxDuration : seconds, Math.max(0, seconds));
    activeVideoEl.currentTime = clamped;
    feed.currentTime = clamped;
  }

  function syncProgress(video: HTMLVideoElement) {
    if (!feed.isScrubbing) {
      feed.currentTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    }
    feed.duration = Number.isFinite(video.duration) ? video.duration : 0;
    if (video.buffered.length > 0) {
      feed.bufferedEnd = video.buffered.end(video.buffered.length - 1);
    }
  }

  function isInsideNoGesture(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest('[data-no-gesture]') !== null;
  }

  function handlePointerDown(event: PointerEvent) {
    if (feed.isScrubbing || isInsideNoGesture(event.target)) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    activePointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    hasDragged = false;
    dragOffsetY = 0;
  }

  function handlePointerMove(event: PointerEvent) {
    if (activePointerId !== event.pointerId) {
      return;
    }
    if (feed.isScrubbing) {
      activePointerId = null;
      dragOffsetY = 0;
      hasDragged = false;
      return;
    }
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
      hasDragged = true;
      dragOffsetY = Math.max(-140, Math.min(140, dy * 0.45));
    }
  }

  function handlePointerEnd(event: PointerEvent) {
    if (activePointerId !== event.pointerId) {
      return;
    }
    const dy = event.clientY - startY;
    const dragged = hasDragged;
    activePointerId = null;
    dragOffsetY = 0;
    hasDragged = false;

    if (!dragged || feed.isScrubbing) {
      return;
    }

    suppressClickUntil = Date.now() + 140;
    if (dy <= -SWIPE_THRESHOLD_PX) {
      feed.step('next', SWIPE_COOLDOWN_MS);
    } else if (dy >= SWIPE_THRESHOLD_PX) {
      feed.step('prev', SWIPE_COOLDOWN_MS);
    }
  }

  function handleStageClick(event: MouseEvent) {
    if (Date.now() < suppressClickUntil || feed.isScrubbing || isInsideNoGesture(event.target)) {
      return;
    }
    togglePlayPause();
  }

  onMount(() => {
    const cleanups: Array<() => void> = [];

    if (stageEl) {
      cleanups.push(
        on(
          stageEl,
          'wheel',
          (event: WheelEvent) => {
            if (event.ctrlKey || feed.isScrubbing || isInsideNoGesture(event.target)) {
              return;
            }
            event.preventDefault();

            const now = Date.now();
            if (now - lastWheelSwitchAt < WHEEL_COOLDOWN_MS) {
              wheelAccumulator = 0;
              return;
            }
            if (now - lastWheelAt > WHEEL_IDLE_RESET_MS) {
              wheelAccumulator = 0;
            }
            lastWheelAt = now;
            wheelAccumulator += event.deltaY;

            if (Math.abs(wheelAccumulator) >= WHEEL_THRESHOLD) {
              const direction = wheelAccumulator > 0 ? 'next' : 'prev';
              wheelAccumulator = 0;
              if (feed.step(direction, WHEEL_COOLDOWN_MS)) {
                lastWheelSwitchAt = now;
              }
            }
          },
          { passive: false },
        ),
      );
    }

    cleanups.push(
      on(document, 'visibilitychange', () => {
        if (document.hidden) {
          activeVideoEl?.pause();
          feed.isPlaying = false;
          feed.isBuffering = false;
        }
      }),
    );

    return () => {
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
  });

  onDestroy(() => {
    clearTimeout(unmuteHintTimer);
    releaseVideoElement(activeVideoEl);
  });
</script>

<main
  bind:this={stageEl}
  data-testid="video-stage"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerEnd}
  onpointercancel={handlePointerEnd}
  onclick={handleStageClick}
  role="presentation"
  class="relative flex h-dvh w-full touch-none items-center justify-center overflow-hidden bg-black select-none"
>
  <div
    class="relative flex h-full w-full items-center justify-center transition-transform duration-150 ease-out md:max-w-[min(100vw,1200px)]"
    style:transform={dragOffsetY !== 0 ? `translate3d(0, ${dragOffsetY}px, 0)` : undefined}
  >
    {#key `${currentItem.id}:${feed.retryVersion}`}
      <video
        {@attach attachActiveVideo}
        data-testid="active-video"
        data-video-id={currentItem.id}
        src={activeSrc}
        playsinline
        autoplay
        loop
        muted={feed.isMuted}
        preload="auto"
        onloadedmetadata={(event) => {
          syncProgress(event.currentTarget);
        }}
        oncanplay={() => {
          feed.isBuffering = false;
        }}
        onwaiting={() => {
          feed.isBuffering = true;
        }}
        onplaying={() => {
          feed.isBuffering = false;
          feed.isPlaying = true;
          feed.playbackError = null;
        }}
        onpause={() => {
          feed.isPlaying = false;
          feed.isBuffering = false;
        }}
        ontimeupdate={(event) => {
          syncProgress(event.currentTarget);
        }}
        onprogress={(event) => {
          syncProgress(event.currentTarget);
        }}
        onerror={(event) => {
          const target = event.currentTarget;
          feed.isBuffering = false;
          feed.isPlaying = false;
          feed.playbackError = {
            itemId: currentItem.id,
            message: target instanceof HTMLVideoElement ? mapMediaError(target) : '视频播放失败，请点击重试或切换下一条',
          };
        }}
        class="h-full w-full object-contain"
      >
        <track kind="captions" />
      </video>
    {/key}

    {#if nextPreloadItem && preloadSrc}
      {#key nextPreloadItem.id}
        <video
          {@attach attachPreloadVideo}
          data-testid="preload-video"
          data-preload-id={nextPreloadItem.id}
          src={preloadSrc}
          preload="metadata"
          muted
          playsinline
          aria-hidden="true"
          class="pointer-events-none fixed top-0 -left-[9999px] h-px w-px opacity-0"
        >
          <track kind="captions" />
        </video>
      {/key}
    {/if}
  </div>

  {#if feed.isBuffering && !feed.playbackError}
    <div class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
      <div class="rounded-full bg-black/55 px-4 py-2 backdrop-blur-md">
        <LoadingDots />
      </div>
    </div>
  {/if}

  {#if !feed.isPlaying && !feed.isBuffering && !feed.playbackError}
    <div class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
      <div
        data-testid="paused-indicator"
        class="flex size-16 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white/95 shadow-2xl backdrop-blur-md"
      >
        <Icon icon={mdiPlay} size="2.2rem" class="translate-x-0.5" aria-hidden />
      </div>
    </div>
  {/if}

  {#if feed.isMuted && !feed.playbackError}
    <button
      type="button"
      data-no-gesture
      data-testid="unmute-pill"
      onclick={unmuteAndPlay}
      class={[
        'fixed top-20 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-teal-400/45 bg-black/75 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap text-teal-300 shadow-[0_4px_20px_rgba(0,0,0,0.65)] backdrop-blur-md transition-opacity duration-500 hover:border-teal-300 hover:bg-teal-400/18 active:scale-95',
        showUnmuteHint ? 'opacity-100' : 'pointer-events-none opacity-0',
      ]}
    >
      <Icon icon={mdiVolumeOff} size="0.95rem" class="shrink-0" aria-hidden />
      <span>点按开启声音</span>
    </button>
  {/if}

  {#if feed.playbackError && feed.playbackError.itemId === currentItem.id}
    <div
      data-no-gesture
      data-testid="playback-error"
      role="alert"
      class="absolute inset-0 z-20 flex items-center justify-center bg-black/72 px-6 backdrop-blur-sm"
    >
      <div class="flex max-w-sm flex-col items-center gap-4 rounded-3xl border border-white/15 bg-zinc-950/92 p-6 text-center shadow-2xl">
        <div class="flex size-12 items-center justify-center rounded-full bg-rose-500/18 text-rose-300">
          <Icon icon={mdiAlertCircleOutline} size="1.7rem" aria-hidden />
        </div>
        <div class="space-y-1.5">
          <h2 class="text-base font-semibold text-white">视频播放失败</h2>
          <p class="text-sm text-white/70">{feed.playbackError.message}</p>
        </div>
        <div class="flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            data-testid="playback-retry"
            onclick={() => feed.retryCurrent()}
            class="inline-flex items-center gap-1.5 rounded-full bg-teal-400 px-4 py-2 text-sm font-semibold text-black transition hover:bg-teal-300 active:scale-95"
          >
            <Icon icon={mdiRefresh} size="1rem" aria-hidden />
            <span>重试播放</span>
          </button>
          {#if feed.filteredItems.length > 1}
            <button
              type="button"
              data-testid="playback-next"
              onclick={() => feed.step('next', 0)}
              class="inline-flex items-center gap-1 rounded-full border border-white/18 bg-white/8 px-4 py-2 text-sm font-medium text-white transition hover:bg-white/15 active:scale-95"
            >
              <span>下一条</span>
              <Icon icon={mdiChevronDown} size="1rem" aria-hidden />
            </button>
          {/if}
        </div>
      </div>
    </div>
  {/if}
</main>
