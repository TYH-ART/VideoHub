<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiChevronLeft, mdiChevronRight, mdiPlay, mdiVolumeOff } from '@mdi/js';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import type { VideoHubSlide } from '../videohub/videohub.ts';
  import type { CoverCaptureSource } from './artwork.svelte.ts';
  import { releasePlayerVideo } from './player-utils.ts';

  interface Props {
    itemKey: string;
    slides: VideoHubSlide[];
    soundtrack?: string;
    title?: string;
    muted?: boolean;
    autoNext?: boolean;
    loopOnEnd?: boolean;
    clean?: boolean;
    reserveRail?: boolean;
    controlsBottomClass?: string;
    onEnded?: () => void;
    onPlayStateChange?: (playing: boolean) => void;
    onMutedChange?: (muted: boolean) => void;
    onProgress?: (currentSeconds: number, totalSeconds: number) => void;
  }

  let {
    itemKey,
    slides,
    soundtrack = '',
    title = '',
    muted = false,
    autoNext = true,
    loopOnEnd = false,
    clean = false,
    reserveRail = false,
    controlsBottomClass = 'bottom-3',
    onEnded,
    onPlayStateChange,
    onMutedChange,
    onProgress,
  }: Props = $props();

  const SLIDE_DURATION_MS = 4500;
  const TICK_INTERVAL_MS = 80;
  const SWIPE_THRESHOLD_PX = 44;
  const WHEEL_THRESHOLD = 45;
  const WHEEL_COOLDOWN_MS = 320;

  let currentIndex = $state(0);
  let isPaused = $state(false);
  let isMuted = $state(untrack(() => muted));
  let showUnmuteHint = $state(false);
  let autoplayBlocked = $state(false);
  let elapsedInSlideMs = $state(0);
  let slideVideoDurationMs = $state(0);
  let failedVideoKeys = $state<Record<string, boolean>>({});
  let dragOffsetX = $state(0);

  let stageEl = $state<HTMLElement | undefined>(undefined);
  let slideVideoEl = $state<HTMLVideoElement | undefined>(undefined);
  let slideImageEl = $state<HTMLImageElement | undefined>(undefined);
  let audioEl = $state<HTMLAudioElement | undefined>(undefined);

  let lastItemKey = '';
  let activePointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let hasHorizontalDrag = false;
  let suppressClickUntil = 0;
  let wheelAccumulator = 0;
  let lastWheelSwitchAt = 0;
  let timerId: ReturnType<typeof setInterval> | undefined;

  const safeIndex = $derived(slides.length > 0 ? Math.min(Math.max(0, currentIndex), slides.length - 1) : 0);
  const currentSlide = $derived(slides[safeIndex]);
  const nextPreloadImage = $derived(safeIndex + 1 < slides.length ? slides[safeIndex + 1]?.image : undefined);
  const slideVideoKey = $derived(`${itemKey}:${safeIndex}`);
  const hasSlideVideo = $derived(Boolean(currentSlide?.video) && !failedVideoKeys[slideVideoKey]);
  const activeSlideDurationMs = $derived(
    hasSlideVideo && slideVideoDurationMs > SLIDE_DURATION_MS
      ? Math.min(30000, slideVideoDurationMs)
      : SLIDE_DURATION_MS,
  );
  const activeSegmentPercent = $derived(
    Math.min(100, Math.max(0, (elapsedInSlideMs / Math.max(1, activeSlideDurationMs)) * 100)),
  );
  const hasPrev = $derived(safeIndex > 0);
  const hasNext = $derived(safeIndex + 1 < slides.length);

  $effect(() => {
    isMuted = muted;
  });

  $effect(() => {
    const key = itemKey;
    untrack(() => {
      if (lastItemKey !== key) {
        lastItemKey = key;
        currentIndex = 0;
        isPaused = false;
        autoplayBlocked = false;
        showUnmuteHint = false;
        elapsedInSlideMs = 0;
        slideVideoDurationMs = 0;
        dragOffsetX = 0;
        failedVideoKeys = {};
        onPlayStateChange?.(true);
      }
    });
  });

  $effect(() => {
    if (audioEl) {
      audioEl.muted = isMuted;
    }
    if (slideVideoEl) {
      slideVideoEl.muted = Boolean(soundtrack) || isMuted;
    }
  });

  function emitProgress() {
    if (!onProgress || slides.length === 0) {
      return;
    }
    const perSlideSec = SLIDE_DURATION_MS / 1000;
    const totalSeconds = slides.length * perSlideSec;
    const currentSeconds = safeIndex * perSlideSec + Math.min(perSlideSec, elapsedInSlideMs / 1000);
    onProgress(currentSeconds, totalSeconds);
  }

  async function attemptAudioPlay(audio: HTMLAudioElement) {
    if (isPaused || document.hidden) {
      return;
    }
    try {
      audio.muted = isMuted;
      await audio.play();
      if (document.hidden || isPaused) {
        audio.pause();
        return;
      }
      autoplayBlocked = false;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      if (error instanceof DOMException && error.name === 'NotAllowedError' && !audio.muted) {
        isMuted = true;
        audio.muted = true;
        showUnmuteHint = true;
        onMutedChange?.(true);
        try {
          await audio.play();
          autoplayBlocked = false;
          return;
        } catch {
          autoplayBlocked = true;
          return;
        }
      }
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        autoplayBlocked = true;
      }
    }
  }

  async function attemptSlideVideoPlay(video: HTMLVideoElement) {
    if (isPaused || document.hidden) {
      return;
    }
    try {
      video.muted = Boolean(soundtrack) || isMuted;
      await video.play();
      if (document.hidden || isPaused) {
        video.pause();
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      if (error instanceof DOMException && error.name === 'NotAllowedError' && !video.muted) {
        isMuted = true;
        video.muted = true;
        showUnmuteHint = true;
        onMutedChange?.(true);
        try {
          await video.play();
        } catch {
          return;
        }
      }
    }
  }

  function attachAudio(node: HTMLAudioElement) {
    untrack(() => {
      audioEl = node;
      node.muted = isMuted;
      node.setAttribute('playsinline', '');
      void attemptAudioPlay(node);
    });

    return () => {
      if (audioEl === node) {
        audioEl = undefined;
      }
      releasePlayerVideo(node);
    };
  }

  function attachSlideVideo(node: HTMLVideoElement) {
    untrack(() => {
      slideVideoEl = node;
      node.muted = Boolean(soundtrack) || isMuted;
      node.setAttribute('playsinline', '');
      node.setAttribute('webkit-playsinline', 'true');
      void attemptSlideVideoPlay(node);
    });

    return () => {
      if (slideVideoEl === node) {
        slideVideoEl = undefined;
      }
      releasePlayerVideo(node);
    };
  }

  function syncMediaPlayback() {
    if (isPaused || document.hidden) {
      audioEl?.pause();
      slideVideoEl?.pause();
      return;
    }
    if (audioEl && audioEl.paused) {
      void attemptAudioPlay(audioEl);
    }
    if (slideVideoEl && slideVideoEl.paused) {
      void attemptSlideVideoPlay(slideVideoEl);
    }
  }

  export function goToSlide(index: number) {
    if (slides.length === 0) {
      return;
    }
    const clamped = Math.min(Math.max(0, index), slides.length - 1);
    currentIndex = clamped;
    elapsedInSlideMs = 0;
    slideVideoDurationMs = 0;
    autoplayBlocked = false;
    if (isPaused) {
      isPaused = false;
      onPlayStateChange?.(true);
    }
    syncMediaPlayback();
    emitProgress();
  }

  export function nextSlide(): boolean {
    if (safeIndex + 1 >= slides.length) {
      return false;
    }
    goToSlide(safeIndex + 1);
    return true;
  }

  export function prevSlide(): boolean {
    if (safeIndex <= 0) {
      return false;
    }
    goToSlide(safeIndex - 1);
    return true;
  }

  export function pause() {
    if (isPaused) {
      return;
    }
    isPaused = true;
    onPlayStateChange?.(false);
    audioEl?.pause();
    slideVideoEl?.pause();
  }

  export function togglePlayPause() {
    isPaused = !isPaused;
    autoplayBlocked = false;
    onPlayStateChange?.(!isPaused);
    syncMediaPlayback();
  }

  export function toggleMute() {
    isMuted = !isMuted;
    showUnmuteHint = false;
    onMutedChange?.(isMuted);
    if (audioEl) {
      audioEl.muted = isMuted;
      if (!isMuted && !isPaused && audioEl.paused) {
        void attemptAudioPlay(audioEl);
      }
    }
    if (slideVideoEl) {
      slideVideoEl.muted = Boolean(soundtrack) || isMuted;
    }
  }

  export function getCaptureSource(): CoverCaptureSource | null {
    if (hasSlideVideo && slideVideoEl) {
      return slideVideoEl;
    }
    return slideImageEl ?? null;
  }

  function handleUnmutePill(event: MouseEvent) {
    event.stopPropagation();
    isMuted = false;
    showUnmuteHint = false;
    onMutedChange?.(false);
    if (audioEl) {
      audioEl.muted = false;
      if (!isPaused && audioEl.paused) {
        void attemptAudioPlay(audioEl);
      }
    }
    if (slideVideoEl) {
      slideVideoEl.muted = Boolean(soundtrack);
    }
  }

  function handleManualStart(event: MouseEvent) {
    event.stopPropagation();
    autoplayBlocked = false;
    if (isPaused) {
      isPaused = false;
      onPlayStateChange?.(true);
    }
    syncMediaPlayback();
  }

  function isInsideNoGesture(target: EventTarget | null): boolean {
    return (
      target instanceof Element &&
      target.closest('[data-no-gesture], button, a, input, textarea, select') !== null
    );
  }

  function isEditableOrSliderTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) {
      return false;
    }
    if (target instanceof HTMLElement && target.isContentEditable) {
      return true;
    }
    return target.closest('input, textarea, select, [role="slider"]') !== null;
  }

  function handlePointerDown(event: PointerEvent) {
    if (slides.length <= 1 || isInsideNoGesture(event.target)) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return;
    }
    activePointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    hasHorizontalDrag = false;
    dragOffsetX = 0;
  }

  function handlePointerMove(event: PointerEvent) {
    if (activePointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (!hasHorizontalDrag) {
      if (Math.abs(dy) > 12 && Math.abs(dy) >= Math.abs(dx)) {
        activePointerId = null;
        dragOffsetX = 0;
        return;
      }
      if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        hasHorizontalDrag = true;
      }
    }
    if (hasHorizontalDrag) {
      const canMove = (dx < 0 && hasNext) || (dx > 0 && hasPrev);
      dragOffsetX = canMove ? Math.max(-120, Math.min(120, dx * 0.45)) : Math.max(-28, Math.min(28, dx * 0.16));
    }
  }

  function handlePointerEnd(event: PointerEvent) {
    if (activePointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    const dragged = hasHorizontalDrag;
    activePointerId = null;
    hasHorizontalDrag = false;
    dragOffsetX = 0;

    if (!dragged || Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) <= Math.abs(dy) * 1.35) {
      return;
    }
    suppressClickUntil = Date.now() + 180;
    if (dx < 0) {
      nextSlide();
    } else {
      prevSlide();
    }
  }

  function handleStageClick(event: MouseEvent) {
    if (Date.now() < suppressClickUntil || isInsideNoGesture(event.target)) {
      return;
    }
    event.stopPropagation();
    togglePlayPause();
  }

  function handleSlideAdvanceTick() {
    if (isPaused || document.hidden || slides.length === 0) {
      return;
    }
    elapsedInSlideMs += TICK_INTERVAL_MS;
    emitProgress();
    if (elapsedInSlideMs < activeSlideDurationMs) {
      return;
    }
    if (safeIndex + 1 < slides.length) {
      currentIndex = safeIndex + 1;
      elapsedInSlideMs = 0;
      slideVideoDurationMs = 0;
      return;
    }
    if (loopOnEnd) {
      currentIndex = 0;
      elapsedInSlideMs = 0;
      slideVideoDurationMs = 0;
      return;
    }
    if (autoNext) {
      elapsedInSlideMs = 0;
      onEnded?.();
      return;
    }
    isPaused = true;
    elapsedInSlideMs = activeSlideDurationMs;
    onPlayStateChange?.(false);
    audioEl?.pause();
    slideVideoEl?.pause();
    onEnded?.();
  }

  onMount(() => {
    timerId = setInterval(handleSlideAdvanceTick, TICK_INTERVAL_MS);

    const cleanups: Array<() => void> = [
      on(window, 'keydown', (event: KeyboardEvent) => {
        if (event.metaKey || event.ctrlKey || event.altKey || isEditableOrSliderTarget(event.target)) {
          return;
        }
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          event.stopPropagation();
          prevSlide();
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          event.stopPropagation();
          nextSlide();
        }
      }),
      on(document, 'visibilitychange', () => {
        if (document.hidden) {
          audioEl?.pause();
          slideVideoEl?.pause();
        } else {
          syncMediaPlayback();
        }
      }),
    ];

    if (stageEl) {
      cleanups.push(
        on(
          stageEl,
          'wheel',
          (event: WheelEvent) => {
            if (slides.length <= 1 || event.ctrlKey || isInsideNoGesture(event.target)) {
              return;
            }
            if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) * 1.5) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            const now = Date.now();
            if (now - lastWheelSwitchAt < WHEEL_COOLDOWN_MS) {
              wheelAccumulator = 0;
              return;
            }
            wheelAccumulator += event.deltaX;
            if (Math.abs(wheelAccumulator) >= WHEEL_THRESHOLD) {
              const direction = wheelAccumulator > 0 ? 'next' : 'prev';
              wheelAccumulator = 0;
              lastWheelSwitchAt = now;
              if (direction === 'next') {
                nextSlide();
              } else {
                prevSlide();
              }
            }
          },
          { passive: false },
        ),
      );
    }

    return () => {
      clearInterval(timerId);
      for (const cleanup of cleanups) {
        cleanup();
      }
    };
  });

  onDestroy(() => {
    clearInterval(timerId);
    releasePlayerVideo(slideVideoEl);
    releasePlayerVideo(audioEl);
  });
</script>

<div
  bind:this={stageEl}
  data-testid="slideshow-stage"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={handlePointerEnd}
  onpointercancel={handlePointerEnd}
  onclick={handleStageClick}
  role="presentation"
  class="relative flex size-full items-center justify-center overflow-hidden bg-black select-none"
>
  <div
    class="relative flex size-full items-center justify-center transition-transform duration-150 ease-out"
    style:transform={dragOffsetX === 0 ? undefined : `translate3d(${dragOffsetX}px, 0, 0)`}
  >
    {#if currentSlide}
      {#if hasSlideVideo}
        {#key `${itemKey}:${safeIndex}:${currentSlide.video}`}
          <video
            {@attach attachSlideVideo}
            data-testid="slideshow-slide-video"
            src={currentSlide.video}
            poster={currentSlide.image}
            playsinline
            autoplay
            loop
            muted={Boolean(soundtrack) || isMuted}
            preload="auto"
            onloadedmetadata={(event) => {
              const dur = event.currentTarget.duration;
              slideVideoDurationMs = Number.isFinite(dur) && dur > 0 ? dur * 1000 : 0;
            }}
            onerror={() => {
              failedVideoKeys = { ...failedVideoKeys, [slideVideoKey]: true };
              slideVideoDurationMs = 0;
            }}
            class="size-full max-h-full max-w-full object-contain"
          >
            <track kind="captions" />
          </video>
        {/key}
      {:else}
        <img
          bind:this={slideImageEl}
          data-testid="slideshow-slide-image"
          src={currentSlide.image}
          alt={title ? `${title}（第 ${safeIndex + 1} 页）` : `图文第 ${safeIndex + 1} 页`}
          draggable="false"
          class="size-full max-h-full max-w-full object-contain select-none"
        />
      {/if}
    {/if}

    {#if nextPreloadImage}
      <img
        src={nextPreloadImage}
        alt=""
        aria-hidden="true"
        class="pointer-events-none fixed top-0 left-[-9999px] size-px opacity-0"
      />
    {/if}
  </div>

  {#if soundtrack}
    {#key `${itemKey}:${soundtrack}`}
      <audio
        {@attach attachAudio}
        data-testid="slideshow-audio"
        src={soundtrack}
        loop
        muted={isMuted}
        playsinline
        preload="auto"
      ></audio>
    {/key}
  {/if}

  {#if !clean && slides.length > 0}
    <div
      data-testid="slideshow-counter"
      class="pointer-events-none absolute top-16 right-3 z-20 rounded-full border border-white/15 bg-black/65 px-2.5 py-1 text-xs font-medium text-white/90 tabular-nums backdrop-blur-md sm:top-4 sm:right-4"
    >
      {safeIndex + 1} / {slides.length}
    </div>
  {/if}

  {#if !clean && slides.length > 1}
    <button
      type="button"
      data-no-gesture
      data-testid="slideshow-prev"
      aria-label="上一张图片"
      disabled={!hasPrev}
      onclick={(event) => {
        event.stopPropagation();
        prevSlide();
      }}
      class="absolute top-1/2 left-2.5 z-20 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md transition hover:border-white/40 hover:bg-black/80 active:scale-95 disabled:pointer-events-none disabled:opacity-25 sm:left-4 sm:size-11"
    >
      <Icon icon={mdiChevronLeft} size="1.45rem" aria-hidden />
    </button>

    <button
      type="button"
      data-no-gesture
      data-testid="slideshow-next"
      style:right={reserveRail ? "calc(5rem + env(safe-area-inset-right, 0px))" : undefined}
      aria-label="下一张图片"
      disabled={!hasNext}
      onclick={(event) => {
        event.stopPropagation();
        nextSlide();
      }}
      class="absolute top-1/2 right-2.5 z-20 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md transition hover:border-white/40 hover:bg-black/80 active:scale-95 disabled:pointer-events-none disabled:opacity-25 sm:right-4 sm:size-11"
    >
      <Icon icon={mdiChevronRight} size="1.45rem" aria-hidden />
    </button>
  {/if}

  {#if isPaused && !autoplayBlocked}
    <div class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
      <div
        data-testid="slideshow-paused-indicator"
        class="flex size-16 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white/95 shadow-2xl backdrop-blur-md"
      >
        <Icon icon={mdiPlay} size="2.2rem" class="translate-x-0.5" aria-hidden />
      </div>
    </div>
  {/if}

  {#if !clean && showUnmuteHint && isMuted && soundtrack}
    <button
      type="button"
      data-no-gesture
      data-testid="slideshow-unmute"
      onclick={handleUnmutePill}
      class="absolute top-16 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/25 bg-black/80 px-3.5 py-1.5 text-xs font-medium text-white shadow-xl backdrop-blur-md transition hover:border-white/45 hover:bg-white/15 active:scale-95 sm:top-4"
    >
      <Icon icon={mdiVolumeOff} size="0.95rem" aria-hidden />
      <span>配乐已静音，点按开启</span>
    </button>
  {/if}

  {#if autoplayBlocked}
    <div data-no-gesture class="absolute inset-0 z-20 flex items-center justify-center bg-black/45">
      <button
        type="button"
        data-testid="slideshow-manual-play"
        onclick={handleManualStart}
        class="inline-flex items-center gap-2 rounded-full border border-white/30 bg-white px-5 py-2.5 text-sm font-semibold text-black shadow-2xl transition hover:bg-zinc-200 active:scale-95"
      >
        <Icon icon={mdiPlay} size="1.25rem" aria-hidden />
        <span>点击播放配乐</span>
      </button>
    </div>
  {/if}

  {#if !clean && slides.length > 0}
    <div
      data-no-gesture
      data-testid="slideshow-progress"
      class="absolute inset-x-0 {controlsBottomClass} z-30 mx-auto flex w-full max-w-5xl items-center gap-1.5 px-3 sm:px-5"
    >
      {#each slides as slide, index (`${itemKey}:${index}:${slide.image}`)}
        <button
          type="button"
          data-testid="slideshow-segment"
          aria-label={`第 ${index + 1} 页`}
          aria-current={index === safeIndex ? 'step' : undefined}
          onclick={(event) => {
            event.stopPropagation();
            goToSlide(index);
          }}
          class="group flex flex-1 items-center py-2 focus:outline-none"
        >
          <span class="relative h-1 w-full overflow-hidden rounded-full bg-white/25 transition-all group-hover:h-1.5">
            <span
              class={[
                'absolute inset-y-0 left-0 rounded-full',
                index <= safeIndex ? 'bg-white' : 'bg-transparent',
              ]}
              style:width={index < safeIndex ? '100%' : index === safeIndex ? `${activeSegmentPercent}%` : '0%'}
            ></span>
          </span>
        </button>
      {/each}
    </div>
  {/if}
</div>
