<script lang="ts">
  import LoadingDots from '#lib/components/LoadingDots.svelte';
  import { Icon } from '@immich/ui';
  import { mdiAlertCircleOutline, mdiChevronDown, mdiPlay, mdiRefresh, mdiVolumeOff } from '@mdi/js';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import {
    getAssetSlides,
    getAssetSoundtrack,
  } from '../videohub/videohub.ts';
  import { artwork, type CoverCaptureSource } from './artwork.svelte.ts';
  import type { Clip, HubModel } from './model.svelte.ts';
  import Slideshow from './Slideshow.svelte';
  import {
    formatPlayerDuration,
    getClipResumePosition,
    getOriginalClipUrl,
    isInNativeControlsZone,
    mapPlayerMediaError,
    releasePlayerVideo,
  } from './player-utils.ts';

  interface Props {
    hub: HubModel;
    clip: Clip;
    canPrev: boolean;
    canNext: boolean;
    clean?: boolean;
    onStep: (direction: 'next' | 'prev') => void;
    onProgress: (time: number, duration: number) => void;
    onFlush: (time: number, duration: number) => void;
    onEnded: (duration: number) => void;
  }

  let {
    hub,
    clip,
    canPrev,
    canNext,
    clean = false,
    onStep,
    onProgress,
    onFlush,
    onEnded,
  }: Props = $props();
  const canSwipeAny = $derived(canPrev || canNext);

  let stageEl = $state<HTMLElement | undefined>(undefined);
  let videoEl = $state<HTMLVideoElement | undefined>(undefined);
  let slideshowRef = $state<Slideshow | undefined>(undefined);

  let isMuted = $state(false);
  let isBuffering = $state(true);
  let autoplayBlocked = $state(false);
  let showMutedAutoplayPill = $state(false);
  let resumeLabel = $state('');
  let playbackError = $state<{ clipId: string; message: string } | null>(null);
  let retryVersion = $state(0);

  let activePointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let hasVerticalDrag = false;
  let dragOffsetY = $state(0);

  let wheelAccumulator = 0;
  let lastWheelAt = 0;
  let lastWheelSwitchAt = 0;
  let restoredKey = '';
  let resumeTimer: ReturnType<typeof setTimeout> | undefined;

  const SWIPE_THRESHOLD_PX = 56;
  const WHEEL_THRESHOLD = 50;
  const WHEEL_IDLE_RESET_MS = 180;
  const WHEEL_COOLDOWN_MS = 460;

  const slides = $derived(getAssetSlides(clip.asset));
  const soundtrack = $derived(getAssetSoundtrack(clip.asset));
  const isSlideshow = $derived(slides.length > 0);
  const videoSrc = $derived(isSlideshow ? '' : getOriginalClipUrl(clip));
  const videoPoster = $derived(artwork.cover(clip.id).trim() || clip.cover || undefined);

  function clearResumeHint() {
    clearTimeout(resumeTimer);
    resumeLabel = '';
  }

  $effect(() => {
    void clip.id;
    clearResumeHint();
  });

  function showResumeHint(seconds: number) {
    clearTimeout(resumeTimer);
    resumeLabel = `已从 ${formatPlayerDuration(seconds)} 继续播放`;
    resumeTimer = setTimeout(() => {
      resumeLabel = '';
    }, 2800);
  }

  function effectiveDuration(video: HTMLVideoElement): number {
    if (Number.isFinite(video.duration) && video.duration > 0) {
      return video.duration;
    }
    return Number.isFinite(clip.duration) && clip.duration > 0 ? clip.duration : 0;
  }

  async function attemptPlay(video: HTMLVideoElement) {
    autoplayBlocked = false;
    try {
      video.muted = isMuted;
      await video.play();
      if (document.hidden) {
        video.pause();
        isBuffering = false;
        return;
      }
      isBuffering = false;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      if (error instanceof DOMException && error.name === 'NotAllowedError' && !video.muted) {
        isMuted = true;
        video.muted = true;
        showMutedAutoplayPill = true;
        try {
          await video.play();
          isBuffering = false;
          return;
        } catch {
          autoplayBlocked = true;
          isBuffering = false;
          return;
        }
      }
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        autoplayBlocked = true;
      }
      isBuffering = false;
    }
  }

  function attachVideo(node: HTMLVideoElement) {
    untrack(() => {
      videoEl = node;
      node.muted = isMuted;
      node.setAttribute('playsinline', '');
      node.setAttribute('webkit-playsinline', 'true');
      isBuffering = true;
      playbackError = null;
      autoplayBlocked = false;
      showMutedAutoplayPill = false;
      void attemptPlay(node);
    });

    return () => {
      if (videoEl === node) {
        videoEl = undefined;
      }
      releasePlayerVideo(node);
    };
  }

  export function pause() {
    if (isSlideshow) {
      slideshowRef?.pause();
      return;
    }
    videoEl?.pause();
  }

  export function togglePlayPause() {
    if (isSlideshow) {
      slideshowRef?.togglePlayPause();
      return;
    }
    if (!videoEl || playbackError) {
      return;
    }
    if (videoEl.paused) {
      void attemptPlay(videoEl);
    } else {
      videoEl.pause();
    }
  }

  export function toggleMute() {
    if (isSlideshow) {
      slideshowRef?.toggleMute();
      return;
    }
    isMuted = !isMuted;
    if (videoEl) {
      videoEl.muted = isMuted;
      if (!isMuted) {
        showMutedAutoplayPill = false;
      }
    }
  }

  export function getCaptureSource(): CoverCaptureSource | null {
    if (isSlideshow) {
      return slideshowRef?.getCaptureSource() ?? null;
    }
    return videoEl ?? null;
  }

  function handleUnmuteClick(event: MouseEvent) {
    event.stopPropagation();
    isMuted = false;
    showMutedAutoplayPill = false;
    if (videoEl) {
      videoEl.muted = false;
      if (videoEl.paused && !playbackError) {
        void attemptPlay(videoEl);
      }
    }
  }

  function handleManualPlay(event: MouseEvent) {
    event.stopPropagation();
    if (!videoEl) {
      return;
    }
    void attemptPlay(videoEl);
  }

  function handleRetry() {
    playbackError = null;
    isBuffering = true;
    autoplayBlocked = false;
    retryVersion += 1;
  }

  function isActiveVideo(video: HTMLVideoElement): boolean {
    return video === videoEl && video.dataset.clipId === clip.id;
  }

  function handleLoadedMetadata(video: HTMLVideoElement) {
    if (!isActiveVideo(video)) {
      return;
    }
    const key = `${clip.id}:${retryVersion}`;
    if (restoredKey !== key) {
      restoredKey = key;
      const duration = effectiveDuration(video);
      if (hub.resumeEnabled) {
        const resumeAt = getClipResumePosition(clip, hub.history);
        if (resumeAt > 0.5 && (duration <= 0 || resumeAt < Math.max(0, duration - 1.5))) {
          video.currentTime = resumeAt;
          showResumeHint(resumeAt);
          onProgress(resumeAt, duration);
        } else {
          clearResumeHint();
        }
      } else {
        clearResumeHint();
      }
    }
    isBuffering = false;
  }

  function handleTimeUpdate(video: HTMLVideoElement) {
    if (!isActiveVideo(video) || restoredKey !== `${clip.id}:${retryVersion}`) {
      return;
    }
    const time = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    onProgress(time, effectiveDuration(video));
  }

  function handlePause(video: HTMLVideoElement) {
    if (!isActiveVideo(video)) {
      return;
    }
    isBuffering = false;
    if (restoredKey !== `${clip.id}:${retryVersion}`) {
      return;
    }
    const time = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    onFlush(time, effectiveDuration(video));
  }

  function handleSeeked(video: HTMLVideoElement) {
    if (!isActiveVideo(video) || restoredKey !== `${clip.id}:${retryVersion}`) {
      return;
    }
    const time = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    onFlush(time, effectiveDuration(video));
  }

  function handleEnded(video: HTMLVideoElement) {
    if (!isActiveVideo(video)) {
      return;
    }
    isBuffering = false;
    onEnded(effectiveDuration(video));
  }

  function handleError(target: EventTarget | null) {
    isBuffering = false;
    autoplayBlocked = false;
    playbackError = {
      clipId: clip.id,
      message: target instanceof HTMLVideoElement ? mapPlayerMediaError(target) : '视频播放失败，请点击重试或切换下一条',
    };
  }

  function isInsideNoGesture(target: EventTarget | null): boolean {
    return (
      target instanceof Element &&
      target.closest('[data-no-gesture], button, a, input, textarea, select') !== null
    );
  }

  function handlePointerDown(event: PointerEvent) {
    if (!canSwipeAny || isInsideNoGesture(event.target) || isInNativeControlsZone(videoEl, event.clientY)) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    activePointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    hasVerticalDrag = false;
    dragOffsetY = 0;
  }

  function handlePointerMove(event: PointerEvent) {
    if (activePointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (!hasVerticalDrag) {
      if (Math.abs(dx) > 14 && Math.abs(dx) >= Math.abs(dy)) {
        activePointerId = null;
        dragOffsetY = 0;
        return;
      }
      if (Math.abs(dy) > 16 && Math.abs(dy) > Math.abs(dx) * 1.35) {
        hasVerticalDrag = true;
      }
    }
    if (hasVerticalDrag) {
      const canMove = (dy < 0 && canNext) || (dy > 0 && canPrev);
      dragOffsetY = canMove ? Math.max(-100, Math.min(100, dy * 0.4)) : Math.max(-24, Math.min(24, dy * 0.15));
    }
  }

  function handlePointerEnd(event: PointerEvent) {
    if (activePointerId !== event.pointerId) {
      return;
    }
    const dy = event.clientY - startY;
    const dx = event.clientX - startX;
    const dragged = hasVerticalDrag;
    activePointerId = null;
    hasVerticalDrag = false;
    dragOffsetY = 0;

    if (!dragged || Math.abs(dy) < SWIPE_THRESHOLD_PX || Math.abs(dy) <= Math.abs(dx) * 1.35) {
      return;
    }
    if (dy < 0 && canNext) {
      onStep('next');
    } else if (dy > 0 && canPrev) {
      onStep('prev');
    }
  }

  onMount(() => {
    if (!stageEl) {
      return;
    }
    return on(
      stageEl,
      'wheel',
      (event: WheelEvent) => {
        if (
          !canSwipeAny ||
          event.ctrlKey ||
          isInsideNoGesture(event.target) ||
          isInNativeControlsZone(videoEl, event.clientY)
        ) {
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
          if ((direction === 'next' && canNext) || (direction === 'prev' && canPrev)) {
            lastWheelSwitchAt = now;
            onStep(direction);
          }
        }
      },
      { passive: false },
    );
  });

  onDestroy(() => {
    clearTimeout(resumeTimer);
    releasePlayerVideo(videoEl);
  });
</script>

<div
  bind:this={stageEl}
  data-testid="player-stage"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerEnd}
  onpointercancel={handlePointerEnd}
  role="presentation"
  class="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden bg-black px-2 py-2 select-none sm:px-6 sm:py-4"
>
  <div
    class="relative flex size-full max-w-6xl items-center justify-center transition-transform duration-150 ease-out"
    style:transform={dragOffsetY === 0 ? undefined : `translate3d(0, ${dragOffsetY}px, 0)`}
  >
    {#if isSlideshow}
      <Slideshow
        bind:this={slideshowRef}
        itemKey={clip.id}
        {slides}
        {soundtrack}
        title={clip.title}
        muted={isMuted}
        autoNext={false}
        loopOnEnd={false}
        {clean}
        onEnded={() => onEnded(slides.length * 4.5)}
        onMutedChange={(nextMuted) => {
          isMuted = nextMuted;
        }}
        onProgress={(currentSeconds, totalSeconds) => onProgress(currentSeconds, totalSeconds)}
      />
    {:else}
      {#key `${clip.id}:${retryVersion}`}
        <video
          {@attach attachVideo}
          data-testid="player-video"
          data-clip-id={clip.id}
          src={videoSrc}
          poster={videoPoster}
          controls
          playsinline
          autoplay
          muted={isMuted}
          preload="auto"
          onloadedmetadata={(event) => handleLoadedMetadata(event.currentTarget)}
          oncanplay={() => {
            isBuffering = false;
          }}
          onwaiting={() => {
            isBuffering = true;
          }}
          onplaying={() => {
            isBuffering = false;
            autoplayBlocked = false;
            playbackError = null;
          }}
          onpause={(event) => handlePause(event.currentTarget)}
          onseeked={(event) => handleSeeked(event.currentTarget)}
          ontimeupdate={(event) => handleTimeUpdate(event.currentTarget)}
          onended={(event) => handleEnded(event.currentTarget)}
          onerror={(event) => handleError(event.currentTarget)}
          class="size-full max-h-full max-w-full rounded-xl bg-black object-contain outline-none"
        >
          <track kind="captions" />
        </video>
      {/key}
    {/if}
  </div>

  {#if !isSlideshow && isBuffering && !playbackError && !autoplayBlocked}
    <div class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
      <div class="rounded-full border border-white/10 bg-black/65 px-4 py-2 backdrop-blur-md">
        <LoadingDots />
      </div>
    </div>
  {/if}

  {#if !isSlideshow && resumeLabel && !playbackError}
    <div
      data-testid="player-resume-toast"
      class="pointer-events-none absolute top-4 left-1/2 z-20 -translate-x-1/2 rounded-full border border-white/25 bg-black/82 px-3.5 py-1 text-xs font-medium text-white shadow-lg backdrop-blur-md"
    >
      {resumeLabel}
    </div>
  {/if}

  {#if !isSlideshow && showMutedAutoplayPill && isMuted && !playbackError && !autoplayBlocked}
    <button
      type="button"
      data-no-gesture
      data-testid="player-unmute"
      onclick={handleUnmuteClick}
      class="absolute top-4 right-4 z-20 inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-black/82 px-3.5 py-1.5 text-xs font-medium text-white shadow-xl backdrop-blur-md transition hover:border-white/45 hover:bg-white/15 active:scale-95"
    >
      <Icon icon={mdiVolumeOff} size="0.95rem" aria-hidden />
      <span>声音已静音，点按开启</span>
    </button>
  {/if}

  {#if !isSlideshow && autoplayBlocked && !playbackError}
    <div data-no-gesture class="absolute inset-0 z-20 flex items-center justify-center bg-black/45">
      <button
        type="button"
        data-testid="player-autoplay-retry"
        onclick={handleManualPlay}
        class="inline-flex items-center gap-2 rounded-full border border-white/30 bg-white px-5 py-2.5 text-sm font-semibold text-black shadow-2xl transition hover:bg-zinc-200 active:scale-95"
      >
        <Icon icon={mdiPlay} size="1.25rem" aria-hidden />
        <span>点击播放</span>
      </button>
    </div>
  {/if}

  {#if !isSlideshow && playbackError && playbackError.clipId === clip.id}
    <div
      data-no-gesture
      data-testid="player-error"
      role="alert"
      class="absolute inset-0 z-30 flex items-center justify-center bg-black/78 px-6 backdrop-blur-sm"
    >
      <div
        class="flex max-w-sm flex-col items-center gap-4 rounded-3xl border border-white/14 bg-zinc-950/95 p-6 text-center shadow-2xl"
      >
        <div class="flex size-12 items-center justify-center rounded-full bg-rose-500/18 text-rose-300">
          <Icon icon={mdiAlertCircleOutline} size="1.7rem" aria-hidden />
        </div>
        <div class="space-y-1.5">
          <h3 class="text-base font-semibold text-white">视频播放失败</h3>
          <p class="text-sm text-white/70">{playbackError.message}</p>
        </div>
        <div class="flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            data-testid="player-retry"
            onclick={handleRetry}
            class="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-zinc-200 active:scale-95"
          >
            <Icon icon={mdiRefresh} size="1rem" aria-hidden />
            <span>重试播放</span>
          </button>
          {#if canNext}
            <button
              type="button"
              data-testid="player-error-next"
              onclick={() => onStep('next')}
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
