<script lang="ts">
  import LoadingDots from '#lib/components/LoadingDots.svelte';
  import { Icon } from '@immich/ui';
  import { mdiAlertCircleOutline, mdiChevronDown, mdiPlay, mdiRefresh, mdiVolumeOff } from '@mdi/js';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import { info } from '../home/info.svelte.ts';
  import Slideshow from '../home/Slideshow.svelte';
  import { SWIPE_COOLDOWN_MS, WHEEL_COOLDOWN_MS, type VideoHubController } from './videohub-state.svelte.ts';
  import {
    getAssetSlides,
    getAssetSoundtrack,
    getOriginalVideoUrl,
    isSlideshowAsset,
    releaseVideoElement,
    type VideoHubItem,
  } from './videohub.ts';

  interface Props {
    controller: VideoHubController;
    currentItem: VideoHubItem;
    nextPreloadItem: VideoHubItem | null;
    clean?: boolean;
  }

  let { controller, currentItem, nextPreloadItem, clean = false }: Props = $props();

  let stageEl = $state<HTMLElement | undefined>(undefined);
  let activeVideoEl = $state<HTMLVideoElement | undefined>(undefined);
  let slideshowRef = $state<Slideshow | undefined>(undefined);

  let activePointerId = $state<number | null>(null);
  let startX = 0;
  let startY = 0;
  let hasDragged = false;
  let dragOffsetY = $state(0);
  let suppressClickUntil = 0;
  let showUnmuteHint = $state(false);
  let unmuteHintTimer: ReturnType<typeof setTimeout> | undefined;
  let restoredKey = '';

  let wheelAccumulator = 0;
  let lastWheelAt = 0;
  let lastWheelSwitchAt = 0;

  const WHEEL_THRESHOLD = 45;
  const WHEEL_IDLE_RESET_MS = 180;
  const SWIPE_THRESHOLD_PX = 52;
  const UNMUTE_HINT_DURATION_MS = 3500;

  function triggerUnmuteHint() {
    clearTimeout(unmuteHintTimer);
    if (!controller.isMuted) {
      showUnmuteHint = false;
      return;
    }
    showUnmuteHint = true;
    unmuteHintTimer = setTimeout(() => {
      showUnmuteHint = false;
    }, UNMUTE_HINT_DURATION_MS);
  }

  const slides = $derived(getAssetSlides(currentItem.asset));
  const soundtrack = $derived(getAssetSoundtrack(currentItem.asset));
  const isSlideshow = $derived(slides.length > 0);
  const activeSrc = $derived(isSlideshow ? '' : getOriginalVideoUrl(currentItem.asset));
  const preloadSrc = $derived(
    nextPreloadItem && !isSlideshowAsset(nextPreloadItem.asset) ? getOriginalVideoUrl(nextPreloadItem.asset) : null,
  );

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
      video.muted = controller.isMuted;
      await video.play();
      if (document.hidden) {
        video.pause();
        controller.isPlaying = false;
        controller.isBuffering = false;
        return;
      }
      controller.isPlaying = !video.paused;
      controller.isBuffering = false;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      if (error instanceof DOMException && error.name === 'NotAllowedError' && !video.muted) {
        controller.isMuted = true;
        video.muted = true;
        try {
          await video.play();
          controller.isPlaying = !video.paused;
          controller.isBuffering = false;
          return;
        } catch {
          controller.isPlaying = false;
          controller.isBuffering = false;
          return;
        }
      }
      controller.isPlaying = false;
      controller.isBuffering = false;
    }
  }

  function attachActiveVideo(node: HTMLVideoElement) {
    untrack(() => {
      activeVideoEl = node;
      node.muted = controller.isMuted;
      node.setAttribute('playsinline', '');
      node.setAttribute('webkit-playsinline', 'true');
      controller.isBuffering = true;
      controller.playbackError = null;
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
      node.setAttribute('playsinline', '');
    });

    return () => {
      releaseVideoElement(node);
    };
  }

  $effect(() => {
    if (activeVideoEl) {
      activeVideoEl.muted = controller.isMuted;
    }
    if (controller.isMuted) {
      triggerUnmuteHint();
    } else {
      clearTimeout(unmuteHintTimer);
      showUnmuteHint = false;
    }
  });

  export function toggleMute() {
    if (isSlideshow) {
      slideshowRef?.toggleMute();
      return;
    }
    controller.toggleMute();
    if (activeVideoEl) {
      activeVideoEl.muted = controller.isMuted;
      if (!controller.isMuted && activeVideoEl.paused && !controller.playbackError) {
        void attemptPlay(activeVideoEl);
      }
    }
  }

  export function unmuteAndPlay(event?: Event) {
    event?.stopPropagation();
    if (isSlideshow) {
      if (controller.isMuted) {
        slideshowRef?.toggleMute();
      }
      return;
    }
    controller.unmute();
    if (activeVideoEl) {
      activeVideoEl.muted = false;
      if (activeVideoEl.paused && !controller.playbackError) {
        void attemptPlay(activeVideoEl);
      }
    }
  }

  export function togglePlayPause() {
    if (isSlideshow) {
      slideshowRef?.togglePlayPause();
      return;
    }
    if (!activeVideoEl || controller.playbackError) {
      return;
    }
    if (activeVideoEl.paused) {
      void attemptPlay(activeVideoEl);
    } else {
      activeVideoEl.pause();
      controller.isPlaying = false;
      controller.isBuffering = false;
    }
  }

  export function seekTo(seconds: number) {
    if (!activeVideoEl) {
      return;
    }
    const maxDuration = Number.isFinite(activeVideoEl.duration) ? activeVideoEl.duration : controller.duration;
    const clamped = Math.min(maxDuration > 0 ? maxDuration : seconds, Math.max(0, seconds));
    activeVideoEl.currentTime = clamped;
    controller.currentTime = clamped;
  }

  function syncProgress(video: HTMLVideoElement) {
    if (!controller.isScrubbing) {
      controller.currentTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    }
    controller.duration = Number.isFinite(video.duration) ? video.duration : 0;
    if (video.buffered.length > 0) {
      controller.bufferedEnd = video.buffered.end(video.buffered.length - 1);
    }
  }

  function restoreSavedPosition(video: HTMLVideoElement) {
    const resumeKey = `${currentItem.asset.id}:${controller.retryVersion}`;
    if (restoredKey === resumeKey) {
      return;
    }
    restoredKey = resumeKey;
    const savedTime = controller.getResumeTime(currentItem);
    const videoDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (savedTime > 0.5 && (videoDuration <= 0 || savedTime < Math.max(0, videoDuration - 1.5))) {
      video.currentTime = savedTime;
      controller.currentTime = savedTime;
    }
  }

  function isInsideNoGesture(target: EventTarget | null): boolean {
    return target instanceof Element && target.closest('[data-no-gesture]') !== null;
  }

  function handlePointerDown(event: PointerEvent) {
    if (controller.isScrubbing || isInsideNoGesture(event.target)) {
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
    if (controller.isScrubbing) {
      activePointerId = null;
      dragOffsetY = 0;
      hasDragged = false;
      return;
    }
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (!hasDragged) {
      if (Math.abs(dx) > 12 && Math.abs(dx) >= Math.abs(dy)) {
        activePointerId = null;
        dragOffsetY = 0;
        return;
      }
      if (Math.abs(dy) > 16 && Math.abs(dy) > Math.abs(dx) * 1.35) {
        hasDragged = true;
      }
    }
    if (hasDragged) {
      dragOffsetY = Math.max(-140, Math.min(140, dy * 0.45));
    }
  }

  function handlePointerEnd(event: PointerEvent) {
    if (activePointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    const dragged = hasDragged;
    activePointerId = null;
    dragOffsetY = 0;
    hasDragged = false;

    if (!dragged || controller.isScrubbing || Math.abs(dy) <= Math.abs(dx) * 1.35) {
      return;
    }

    suppressClickUntil = Date.now() + 140;
    if (dy <= -SWIPE_THRESHOLD_PX) {
      controller.step('next', SWIPE_COOLDOWN_MS);
    } else if (dy >= SWIPE_THRESHOLD_PX) {
      controller.step('prev', SWIPE_COOLDOWN_MS);
    }
  }

  function handleStageClick(event: MouseEvent) {
    if (Date.now() < suppressClickUntil || controller.isScrubbing || isInsideNoGesture(event.target)) {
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
            if (event.ctrlKey || controller.isScrubbing || isInsideNoGesture(event.target)) {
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
              if (controller.step(direction, WHEEL_COOLDOWN_MS)) {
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
          controller.flushCurrentWatchProgress();
          if (isSlideshow) {
            slideshowRef?.pause();
          } else {
            activeVideoEl?.pause();
          }
          controller.isPlaying = false;
          controller.isBuffering = false;
        }
      }),
      on(window, 'pagehide', () => {
        controller.flushCurrentWatchProgress();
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
    controller.flushCurrentWatchProgress();
    releaseVideoElement(activeVideoEl);
  });
</script>

<div
  bind:this={stageEl}
  data-testid="video-stage"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerEnd}
  onpointercancel={handlePointerEnd}
  onclick={handleStageClick}
  role="presentation"
  class="relative flex size-full touch-none items-center justify-center overflow-hidden bg-black select-none"
>
  <div
    class="relative flex size-full items-center justify-center transition-transform duration-150 ease-out md:max-w-[min(100%,1200px)]"
    style:transform={dragOffsetY === 0 ? undefined : `translate3d(0, ${dragOffsetY}px, 0)`}
  >
    {#if isSlideshow}
      <Slideshow
        reserveRail
        bind:this={slideshowRef}
        itemKey={currentItem.douyinId}
        {slides}
        {soundtrack}
        title={currentItem.headline}
        muted={controller.isMuted}
        autoNext={info.show('autoplay') && controller.filteredItems.length > 1}
        loopOnEnd={!info.show('autoplay') || controller.filteredItems.length <= 1}
        {clean}
        controlsBottomClass="bottom-[max(env(safe-area-inset-bottom,0px),0.5rem)]"
        onEnded={() => {
          if (info.show('autoplay') && controller.filteredItems.length > 1) {
            controller.flushCurrentWatchProgress();
            controller.step('next', 0);
          }
        }}
        onPlayStateChange={(playing) => {
          controller.isPlaying = playing;
          controller.isBuffering = false;
        }}
        onMutedChange={(nextMuted) => {
          controller.isMuted = nextMuted;
        }}
        onProgress={(time, total) => {
          controller.currentTime = time;
          controller.duration = total;
          controller.recordWatchProgress(currentItem, time, total);
        }}
      />
    {:else}
      {#key `${currentItem.asset.id}:${controller.retryVersion}`}
        <video
          {@attach attachActiveVideo}
          data-testid="active-video"
          data-video-id={currentItem.douyinId}
          data-asset-id={currentItem.asset.id}
          src={activeSrc}
          playsinline
          autoplay
          loop={!info.show('autoplay') || controller.filteredItems.length <= 1}
          muted={controller.isMuted}
          preload="auto"
          onloadedmetadata={(event) => {
            restoreSavedPosition(event.currentTarget);
            syncProgress(event.currentTarget);
          }}
          oncanplay={() => {
            controller.isBuffering = false;
          }}
          onwaiting={() => {
            controller.isBuffering = true;
          }}
          onplaying={() => {
            controller.isBuffering = false;
            controller.isPlaying = true;
            controller.playbackError = null;
          }}
          onpause={() => {
            controller.isPlaying = false;
            controller.isBuffering = false;
            controller.flushCurrentWatchProgress();
          }}
          onseeked={(event) => {
            syncProgress(event.currentTarget);
            controller.flushCurrentWatchProgress();
          }}
          ontimeupdate={(event) => {
            syncProgress(event.currentTarget);
            controller.recordWatchProgress(currentItem, controller.currentTime, controller.duration);
          }}
          onended={() => {
            if (info.show('autoplay') && controller.filteredItems.length > 1) {
              controller.flushCurrentWatchProgress();
              controller.step('next', 0);
            }
          }}
          onprogress={(event) => {
            syncProgress(event.currentTarget);
          }}
          onerror={(event) => {
            const target = event.currentTarget;
            controller.isBuffering = false;
            controller.isPlaying = false;
            controller.playbackError = {
              itemId: currentItem.asset.id,
              message:
                target instanceof HTMLVideoElement ? mapMediaError(target) : '视频播放失败，请点击重试或切换下一条',
            };
          }}
          class="size-full object-contain"
        >
          <track kind="captions" />
        </video>
      {/key}
    {/if}

    {#if nextPreloadItem && preloadSrc}
      {#key nextPreloadItem.asset.id}
        <video
          {@attach attachPreloadVideo}
          data-testid="preload-video"
          data-preload-id={nextPreloadItem.douyinId}
          src={preloadSrc}
          preload="metadata"
          muted
          playsinline
          aria-hidden="true"
          class="pointer-events-none fixed top-0 left-[-9999px] size-px opacity-0"
        >
          <track kind="captions" />
        </video>
      {/key}
    {/if}
  </div>

  {#if !isSlideshow && controller.isBuffering && !controller.playbackError}
    <div class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
      <div class="rounded-full bg-black/55 px-4 py-2 backdrop-blur-md">
        <LoadingDots />
      </div>
    </div>
  {/if}

  {#if !isSlideshow && !controller.isPlaying && !controller.isBuffering && !controller.playbackError}
    <div class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
      <div
        data-testid="paused-indicator"
        class="flex size-16 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white/95 shadow-2xl backdrop-blur-md"
      >
        <Icon icon={mdiPlay} size="2.2rem" class="translate-x-0.5" aria-hidden />
      </div>
    </div>
  {/if}

  {#if !isSlideshow && !clean && controller.isMuted && !controller.playbackError}
    <button
      type="button"
      data-no-gesture
      data-testid="unmute-pill"
      onclick={unmuteAndPlay}
      class={[
        'absolute top-20 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/25 bg-black/80 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap text-white shadow-[0_4px_20px_rgba(0,0,0,0.65)] backdrop-blur-md transition-opacity duration-500 hover:border-white/45 hover:bg-white/15 active:scale-95',
        showUnmuteHint ? 'opacity-100' : 'pointer-events-none opacity-0',
      ]}
    >
      <Icon icon={mdiVolumeOff} size="0.95rem" class="shrink-0" aria-hidden />
      <span>点按开启声音</span>
    </button>
  {/if}

  {#if !isSlideshow && controller.playbackError && controller.playbackError.itemId === currentItem.asset.id}
    <div
      data-no-gesture
      data-testid="playback-error"
      role="alert"
      class="absolute inset-0 z-20 flex items-center justify-center bg-black/72 px-6 backdrop-blur-sm"
    >
      <div
        class="flex max-w-sm flex-col items-center gap-4 rounded-3xl border border-white/15 bg-zinc-950/92 p-6 text-center shadow-2xl"
      >
        <div class="flex size-12 items-center justify-center rounded-full bg-rose-500/18 text-rose-300">
          <Icon icon={mdiAlertCircleOutline} size="1.7rem" aria-hidden />
        </div>
        <div class="space-y-1.5">
          <h2 class="text-base font-semibold text-white">视频播放失败</h2>
          <p class="text-sm text-white/70">{controller.playbackError.message}</p>
        </div>
        <div class="flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            data-testid="playback-retry"
            onclick={() => controller.retryCurrent()}
            class="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-zinc-200 active:scale-95"
          >
            <Icon icon={mdiRefresh} size="1rem" aria-hidden />
            <span>重试播放</span>
          </button>
          {#if controller.filteredItems.length > 1}
            <button
              type="button"
              data-testid="playback-next"
              onclick={() => controller.step('next', 0)}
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
</div>
