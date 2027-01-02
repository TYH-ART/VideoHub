<script lang="ts">
  import LoadingDots from '#lib/components/LoadingDots.svelte';
  import { Icon, toastManager } from '@immich/ui';
  import {
    mdiAlertCircleOutline,
    mdiChevronLeft,
    mdiChevronRight,
    mdiClose,
    mdiImageEditOutline,
    mdiImageOffOutline,
    mdiPlay,
    mdiRefresh,
  } from '@mdi/js';
  import { onDestroy, untrack } from 'svelte';
  import { on } from 'svelte/events';
  import { getAssetSlides } from '../videohub/videohub.ts';
  import { artwork, type CoverCaptureSource } from './artwork.svelte.ts';
  import type { Clip } from './model.svelte.ts';
  import {
    formatPlayerDuration,
    getOriginalClipUrl,
    mapPlayerMediaError,
    releasePlayerVideo,
  } from './player-utils.ts';

  export interface CoverEpisodeOption {
    id: string;
    label: string;
    clip: Clip;
  }

  interface Props {
    open: boolean;
    targetId: string;
    clip: Clip;
    title?: string;
    initialTime?: number;
    hasCustomCover?: boolean;
    episodes?: CoverEpisodeOption[];
    onSave?: (targetId: string, source: CoverCaptureSource) => Promise<boolean>;
    onClear?: (targetId: string) => Promise<void> | void;
    onClose: () => void;
  }

  let {
    open,
    targetId,
    clip,
    title = '',
    initialTime = 0,
    hasCustomCover = false,
    episodes = [],
    onSave,
    onClear,
    onClose,
  }: Props = $props();

  const titleId = `cover-frame-modal-${Math.random().toString(36).slice(2, 9)}`;

  let selectedClipId = $state('');
  let videoEl = $state<HTMLVideoElement | undefined>(undefined);
  let slideVideoEl = $state<HTMLVideoElement | undefined>(undefined);
  let slideImageEl = $state<HTMLImageElement | undefined>(undefined);

  let currentTime = $state(0);
  let mediaDuration = $state(0);
  let isPlaying = $state(false);
  let isScrubbing = $state(false);
  let isLoading = $state(true);
  let frameReady = $state(false);
  let mediaError = $state('');
  let retryVersion = $state(0);
  let saving = $state(false);
  let clearing = $state(false);
  let slideIndex = $state(0);
  let slideVideoFailed = $state(false);

  let pendingSeekTime: number | null = null;
  let initializedSeekKey = '';

  const activeClip = $derived.by(() => {
    if (selectedClipId && episodes.length > 0) {
      const matched = episodes.find((option) => option.id === selectedClipId);
      if (matched) {
        return matched.clip;
      }
    }
    return clip;
  });

  const displayTitle = $derived(title.trim() || activeClip.title.trim() || '未命名视频');
  const slides = $derived(getAssetSlides(activeClip.asset));
  const isSlideshow = $derived(slides.length > 0);
  const safeSlideIndex = $derived(slides.length > 0 ? Math.min(Math.max(0, slideIndex), slides.length - 1) : 0);
  const currentSlide = $derived(slides[safeSlideIndex]);
  const hasSlideVideo = $derived(Boolean(currentSlide?.video) && !slideVideoFailed);
  const videoSrc = $derived(isSlideshow ? '' : getOriginalClipUrl(activeClip));
  const fallbackPoster = $derived(artwork.cover(targetId).trim() || activeClip.cover || undefined);
  const effectiveDuration = $derived.by(() => {
    if (Number.isFinite(mediaDuration) && mediaDuration > 0) {
      return mediaDuration;
    }
    return Number.isFinite(activeClip.duration) && activeClip.duration > 0 ? activeClip.duration : 0;
  });
  const sliderMax = $derived(effectiveDuration > 0 ? effectiveDuration : 1);
  const sliderStep = $derived(effectiveDuration > 600 ? 0.5 : 0.05);
  const sliderPercent = $derived(
    effectiveDuration > 0 ? Math.min(100, Math.max(0, (currentTime / effectiveDuration) * 100)) : 0,
  );
  const activeVideoElement = $derived(isSlideshow ? (hasSlideVideo ? slideVideoEl : undefined) : videoEl);
  const canScrubVideo = $derived(
    (!isSlideshow || hasSlideVideo) && effectiveDuration > 0 && !mediaError,
  );
  const canCapture = $derived(frameReady && !saving && !clearing && !mediaError);

  function formatScrubTime(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return '00:00.0';
    }
    const base = formatPlayerDuration(seconds);
    const tenths = Math.floor((seconds - Math.floor(seconds)) * 10);
    return `${base}.${tenths}`;
  }

  function resetMediaState(nextClip: Clip) {
    currentTime = 0;
    mediaDuration = nextClip.duration > 0 ? nextClip.duration : 0;
    isPlaying = false;
    isScrubbing = false;
    isLoading = true;
    frameReady = false;
    mediaError = '';
    slideIndex = 0;
    slideVideoFailed = false;
    pendingSeekTime = null;
    initializedSeekKey = '';
  }

  $effect(() => {
    if (!open) {
      return;
    }
    const nextClip = clip;
    untrack(() => {
      selectedClipId = nextClip.id;
      retryVersion = 0;
      saving = false;
      clearing = false;
      resetMediaState(nextClip);
    });
  });

  $effect(() => {
    if (!open) {
      return;
    }
    return on(
      window,
      'keydown',
      (event: KeyboardEvent) => {
        if (event.metaKey || event.ctrlKey || event.altKey) {
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (!saving && !clearing) {
            onClose();
          }
          return;
        }
        const target = event.target;
        const isFormControl =
          target instanceof Element && target.closest('input, textarea, select, button') !== null;
        if (isFormControl) {
          return;
        }
        if (isSlideshow && !hasSlideVideo) {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            stepSlide(-1);
          } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            stepSlide(1);
          }
          return;
        }
        if (event.key === ' ') {
          event.preventDefault();
          void togglePlayPause();
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          nudgeTime(-1);
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          nudgeTime(1);
        }
      },
      { capture: true },
    );
  });

  $effect(() => {
    const img = slideImageEl;
    if (!img || !isSlideshow || hasSlideVideo) {
      return;
    }
    if (img.complete && img.naturalWidth > 0) {
      frameReady = true;
      isLoading = false;
      mediaError = '';
    }
  });

  onDestroy(() => {
    releasePlayerVideo(videoEl);
    releasePlayerVideo(slideVideoEl);
  });

  function portalToBody(node: HTMLElement) {
    document.body.append(node);
    return () => {
      node.remove();
    };
  }

  function attachVideo(node: HTMLVideoElement, isSlide: boolean) {
    untrack(() => {
      if (isSlide) {
        slideVideoEl = node;
      } else {
        videoEl = node;
      }
      node.muted = true;
      node.setAttribute('playsinline', '');
      node.setAttribute('webkit-playsinline', 'true');
    });

    return () => {
      if (isSlide) {
        if (slideVideoEl === node) {
          slideVideoEl = undefined;
        }
      } else if (videoEl === node) {
        videoEl = undefined;
      }
      releasePlayerVideo(node);
    };
  }

  function handleSelectEpisode(event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    const nextId = select.value;
    const matched = episodes.find((option) => option.id === nextId);
    if (!matched) {
      return;
    }
    selectedClipId = matched.id;
    retryVersion = 0;
    resetMediaState(matched.clip);
  }

  function computeInitialSeekTarget(duration: number): number {
    if (!isSlideshow && activeClip.id === clip.id && Number.isFinite(initialTime) && initialTime > 0.5) {
      if (duration <= 0) {
        return initialTime;
      }
      if (initialTime < Math.max(0, duration - 0.5)) {
        return initialTime;
      }
    }
    if (duration > 1) {
      return Math.min(0.5, duration * 0.1);
    }
    return 0;
  }

  function handleLoadedMetadata(video: HTMLVideoElement) {
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : activeClip.duration;
    if (Number.isFinite(duration) && duration > 0) {
      mediaDuration = duration;
    }
    const seekKey = `${activeClip.id}:${safeSlideIndex}:${retryVersion}`;
    if (initializedSeekKey !== seekKey) {
      initializedSeekKey = seekKey;
      const target = computeInitialSeekTarget(duration);
      if (target > 0) {
        currentTime = target;
        try {
          video.currentTime = target;
          return;
        } catch {
          currentTime = 0;
        }
      }
    }
    if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      frameReady = true;
      isLoading = false;
    }
  }

  function handleLoadedData(video: HTMLVideoElement) {
    if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      frameReady = true;
      isLoading = false;
    }
    if (Number.isFinite(video.currentTime)) {
      currentTime = video.currentTime;
    }
  }

  function handleVideoSeeked(video: HTMLVideoElement) {
    if (pendingSeekTime !== null) {
      const next = pendingSeekTime;
      pendingSeekTime = null;
      if (Math.abs(video.currentTime - next) > 0.01) {
        try {
          video.currentTime = next;
          return;
        } catch {
          pendingSeekTime = null;
        }
      }
    }
    if (Number.isFinite(video.currentTime)) {
      currentTime = video.currentTime;
    }
    if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      frameReady = true;
    }
    isLoading = false;
  }

  function handleTimeUpdate(video: HTMLVideoElement) {
    if (!isScrubbing && Number.isFinite(video.currentTime)) {
      currentTime = video.currentTime;
    }
  }

  function handleVideoError(target: EventTarget | null) {
    isLoading = false;
    isPlaying = false;
    frameReady = false;
    if (isSlideshow && hasSlideVideo) {
      slideVideoFailed = true;
      mediaDuration = 0;
      currentTime = 0;
      return;
    }
    mediaError = target instanceof HTMLVideoElement ? mapPlayerMediaError(target) : '无法加载视频画面，请重试';
  }

  function seekTo(nextTime: number) {
    const video = activeVideoElement;
    const maxTime = effectiveDuration > 0.1 ? effectiveDuration - 0.05 : effectiveDuration;
    const clamped = Math.max(0, Math.min(nextTime, Math.max(0, maxTime)));
    currentTime = clamped;
    if (!video) {
      return;
    }
    if (!video.paused) {
      video.pause();
      isPlaying = false;
    }
    if (video.seeking) {
      pendingSeekTime = clamped;
      return;
    }
    pendingSeekTime = null;
    try {
      video.currentTime = clamped;
    } catch {
      return;
    }
  }

  function nudgeTime(deltaSeconds: number) {
    if (!canScrubVideo) {
      return;
    }
    seekTo(currentTime + deltaSeconds);
  }

  function handleRangeInput(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const nextValue = Number.parseFloat(input.value);
    if (!Number.isFinite(nextValue)) {
      return;
    }
    isScrubbing = true;
    seekTo(nextValue);
  }

  function handleRangeEnd() {
    isScrubbing = false;
  }

  async function togglePlayPause() {
    const video = activeVideoElement;
    if (!video || mediaError) {
      return;
    }
    if (!video.paused) {
      video.pause();
      isPlaying = false;
      return;
    }
    try {
      video.muted = true;
      await video.play();
      isPlaying = true;
    } catch {
      isPlaying = false;
    }
  }

  function stepSlide(delta: -1 | 1) {
    if (slides.length <= 1) {
      return;
    }
    const next = Math.min(Math.max(0, safeSlideIndex + delta), slides.length - 1);
    if (next === safeSlideIndex) {
      return;
    }
    slideIndex = next;
    slideVideoFailed = false;
    currentTime = 0;
    mediaDuration = 0;
    isPlaying = false;
    isLoading = true;
    frameReady = false;
    mediaError = '';
    pendingSeekTime = null;
    initializedSeekKey = '';
  }

  function handleSlideRangeInput(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const next = Number.parseInt(input.value, 10);
    if (!Number.isFinite(next) || next === safeSlideIndex) {
      return;
    }
    slideIndex = Math.min(Math.max(0, next), slides.length - 1);
    slideVideoFailed = false;
    currentTime = 0;
    mediaDuration = 0;
    isPlaying = false;
    isLoading = true;
    frameReady = false;
    mediaError = '';
    pendingSeekTime = null;
    initializedSeekKey = '';
  }

  function handleRetry() {
    mediaError = '';
    isLoading = true;
    frameReady = false;
    isPlaying = false;
    pendingSeekTime = null;
    initializedSeekKey = '';
    retryVersion += 1;
  }

  function resolveCaptureSource(): CoverCaptureSource | null {
    if (isSlideshow) {
      if (hasSlideVideo && slideVideoEl) {
        return slideVideoEl;
      }
      return slideImageEl ?? null;
    }
    return videoEl ?? null;
  }

  function notifySuccess(message: string) {
    try {
      toastManager.success(message);
    } catch {
      return;
    }
  }

  async function handleCaptureConfirm() {
    if (!canCapture) {
      return;
    }
    const source = resolveCaptureSource();
    if (!source) {
      return;
    }
    if (activeVideoElement && !activeVideoElement.paused) {
      activeVideoElement.pause();
      isPlaying = false;
    }
    saving = true;
    try {
      const saved = onSave
        ? await onSave(targetId, source)
        : await artwork.captureCover(targetId, source);
      if (saved) {
        notifySuccess('已将当前画面设为封面');
        onClose();
      }
    } finally {
      saving = false;
    }
  }

  async function handleClearCover() {
    if (saving || clearing) {
      return;
    }
    clearing = true;
    try {
      if (onClear) {
        await Promise.resolve(onClear(targetId));
      } else {
        await artwork.clearCover(targetId);
      }
      onClose();
    } finally {
      clearing = false;
    }
  }

  function handleClose() {
    if (saving || clearing) {
      return;
    }
    onClose();
  }
</script>

{#if open}
  <div
    {@attach portalToBody}
    data-testid="cover-frame-modal"
    class="fixed inset-0 z-60 flex items-end justify-center p-0 sm:items-center sm:p-4"
  >
    <button
      type="button"
      aria-label="关闭封面选帧弹窗"
      onclick={handleClose}
      class="absolute inset-0 bg-black/78 backdrop-blur-xs"
    ></button>

    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      class="relative z-10 flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-white/12 bg-[#141519] text-zinc-100 shadow-[0_24px_64px_rgba(0,0,0,0.88)] sm:max-w-2xl sm:rounded-2xl sm:border"
    >
      <div class="flex items-center justify-between gap-3 border-b border-white/8 px-4 py-3 sm:px-5">
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="flex size-8 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white">
            <Icon icon={mdiImageEditOutline} size="1.05rem" aria-hidden />
          </span>
          <div class="min-w-0">
            <h2 id={titleId} class="truncate text-sm font-semibold text-white sm:text-base">
              {hasCustomCover ? '更换封面 · 选帧截取' : '添加封面 · 选帧截取'}
            </h2>
            <p class="truncate text-[11px] text-zinc-400">{displayTitle}</p>
          </div>
        </div>

        <button
          type="button"
          aria-label="取消并关闭"
          disabled={saving || clearing}
          onclick={handleClose}
          class="flex size-8 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
        >
          <Icon icon={mdiClose} size="1.1rem" aria-hidden />
        </button>
      </div>

      {#if episodes.length > 1}
        <div class="flex items-center justify-between gap-2 border-b border-white/8 bg-white/[0.02] px-4 py-2 sm:px-5">
          <label for={`${titleId}-episode`} class="shrink-0 text-xs font-medium text-zinc-400">
            选帧剧集
          </label>
          <select
            id={`${titleId}-episode`}
            value={activeClip.id}
            onchange={handleSelectEpisode}
            class="min-w-0 max-w-xs flex-1 rounded-lg border border-white/12 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-white/45 focus:outline-none"
          >
            {#each episodes as option (option.id)}
              <option value={option.id}>{option.label}</option>
            {/each}
          </select>
        </div>
      {/if}

      <div class="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
        <div
          class="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-black"
        >
          {#if isSlideshow && currentSlide}
            {#if hasSlideVideo}
              {#key `${activeClip.id}:slide-video:${safeSlideIndex}:${retryVersion}`}
                <video
                  {@attach (node) => attachVideo(node, true)}
                  data-testid="cover-frame-video"
                  src={currentSlide.video}
                  poster={currentSlide.image}
                  muted
                  playsinline
                  preload="auto"
                  onloadedmetadata={(event) => handleLoadedMetadata(event.currentTarget)}
                  onloadeddata={(event) => handleLoadedData(event.currentTarget)}
                  oncanplay={(event) => handleLoadedData(event.currentTarget)}
                  onseeked={(event) => handleVideoSeeked(event.currentTarget)}
                  ontimeupdate={(event) => handleTimeUpdate(event.currentTarget)}
                  onplay={() => {
                    isPlaying = true;
                  }}
                  onpause={() => {
                    isPlaying = false;
                  }}
                  onended={() => {
                    isPlaying = false;
                  }}
                  onerror={(event) => handleVideoError(event.currentTarget)}
                  class="size-full max-h-full max-w-full object-contain"
                >
                  <track kind="captions" />
                </video>
              {/key}
            {:else}
              {#key `${activeClip.id}:slide-img:${safeSlideIndex}:${retryVersion}`}
                <img
                  bind:this={slideImageEl}
                  data-testid="cover-frame-image"
                  src={currentSlide.image}
                  alt={displayTitle}
                  onload={() => {
                    frameReady = true;
                    isLoading = false;
                    mediaError = '';
                  }}
                  onerror={() => {
                    isLoading = false;
                    frameReady = false;
                    mediaError = '无法加载图文画面，请重试或切换其他页';
                  }}
                  class="size-full max-h-full max-w-full object-contain"
                />
              {/key}
            {/if}
          {:else}
            {#key `${activeClip.id}:video:${retryVersion}`}
              <video
                {@attach (node) => attachVideo(node, false)}
                data-testid="cover-frame-video"
                src={videoSrc}
                poster={fallbackPoster}
                muted
                playsinline
                preload="auto"
                onloadedmetadata={(event) => handleLoadedMetadata(event.currentTarget)}
                onloadeddata={(event) => handleLoadedData(event.currentTarget)}
                oncanplay={(event) => handleLoadedData(event.currentTarget)}
                onseeked={(event) => handleVideoSeeked(event.currentTarget)}
                ontimeupdate={(event) => handleTimeUpdate(event.currentTarget)}
                onplay={() => {
                  isPlaying = true;
                }}
                onpause={() => {
                  isPlaying = false;
                }}
                onended={() => {
                  isPlaying = false;
                }}
                onerror={(event) => handleVideoError(event.currentTarget)}
                class="size-full max-h-full max-w-full object-contain"
              >
                <track kind="captions" />
              </video>
            {/key}
          {/if}

          {#if isLoading && !mediaError}
            <div class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35">
              <div class="rounded-full border border-white/12 bg-black/70 px-3.5 py-1.5 backdrop-blur-md">
                <LoadingDots />
              </div>
            </div>
          {/if}

          {#if mediaError}
            <div
              role="alert"
              class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/82 px-5 text-center backdrop-blur-xs"
            >
              <div class="flex size-10 items-center justify-center rounded-full bg-rose-500/18 text-rose-300">
                <Icon icon={mdiAlertCircleOutline} size="1.4rem" aria-hidden />
              </div>
              <p class="max-w-xs text-xs/relaxed text-zinc-200">{mediaError}</p>
              <button
                type="button"
                onclick={handleRetry}
                class="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
              >
                <Icon icon={mdiRefresh} size="0.95rem" aria-hidden />
                <span>重新加载</span>
              </button>
            </div>
          {/if}

          {#if !isSlideshow || hasSlideVideo}
            <div
              class="pointer-events-none absolute right-2.5 bottom-2.5 rounded-md border border-white/15 bg-black/75 px-2 py-0.5 text-[11px] font-medium text-white tabular-nums backdrop-blur-md"
            >
              {formatScrubTime(currentTime)} / {formatPlayerDuration(effectiveDuration)}
            </div>
          {:else if slides.length > 0}
            <div
              class="pointer-events-none absolute right-2.5 bottom-2.5 rounded-md border border-white/15 bg-black/75 px-2 py-0.5 text-[11px] font-medium text-white tabular-nums backdrop-blur-md"
            >
              第 {safeSlideIndex + 1} / {slides.length} 页
            </div>
          {/if}
        </div>

        <div class="mt-4 space-y-3">
          {#if isSlideshow && slides.length > 1}
            <div class="space-y-1.5">
              <div class="flex items-center justify-between text-xs text-zinc-400">
                <span>拖动选择图文页</span>
                <span class="tabular-nums text-zinc-200">{safeSlideIndex + 1} / {slides.length}</span>
              </div>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="上一页"
                  disabled={safeSlideIndex <= 0}
                  onclick={() => stepSlide(-1)}
                  class="flex size-8 shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/6 text-zinc-200 transition hover:border-white/35 hover:text-white disabled:opacity-35"
                >
                  <Icon icon={mdiChevronLeft} size="1.05rem" aria-hidden />
                </button>
                <input
                  type="range"
                  min="0"
                  max={slides.length - 1}
                  step="1"
                  value={safeSlideIndex}
                  oninput={handleSlideRangeInput}
                  aria-label="拖动选择图文页"
                  class="h-2 flex-1 cursor-pointer appearance-none rounded-full bg-white/15 accent-white"
                />
                <button
                  type="button"
                  aria-label="下一页"
                  disabled={safeSlideIndex >= slides.length - 1}
                  onclick={() => stepSlide(1)}
                  class="flex size-8 shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/6 text-zinc-200 transition hover:border-white/35 hover:text-white disabled:opacity-35"
                >
                  <Icon icon={mdiChevronRight} size="1.05rem" aria-hidden />
                </button>
              </div>
            </div>
          {/if}

          {#if !isSlideshow || hasSlideVideo}
            <div class="space-y-2">
              <div class="flex items-center justify-between gap-2 text-xs text-zinc-400">
                <span>拖动时间条实时预览并定位画面</span>
                <span class="tabular-nums text-zinc-200">
                  {formatScrubTime(currentTime)} / {formatPlayerDuration(effectiveDuration)}
                </span>
              </div>

              <div class="relative flex items-center py-1">
                <input
                  type="range"
                  data-testid="cover-frame-slider"
                  min="0"
                  max={sliderMax}
                  step={sliderStep}
                  value={Math.min(currentTime, sliderMax)}
                  disabled={!canScrubVideo}
                  oninput={handleRangeInput}
                  onchange={handleRangeEnd}
                  onpointerup={handleRangeEnd}
                  onpointercancel={handleRangeEnd}
                  aria-label="拖动时间条预览选帧"
                  style={`background: linear-gradient(to right, #ffffff ${sliderPercent}%, rgba(255,255,255,0.16) ${sliderPercent}%);`}
                  class="h-2 w-full cursor-pointer appearance-none rounded-full accent-white disabled:cursor-not-allowed disabled:opacity-45"
                />
              </div>

              <div class="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="cover-frame-play-toggle"
                  disabled={Boolean(mediaError)}
                  onclick={() => void togglePlayPause()}
                  class="inline-flex items-center gap-1.5 rounded-full border border-white/14 bg-white/8 px-3 py-1.5 text-xs font-medium text-white transition hover:border-white/35 hover:bg-white/14 disabled:opacity-40"
                >
                  {#if isPlaying}
                    <svg class="size-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <rect x="6" y="5" width="4" height="14" rx="1" />
                      <rect x="14" y="5" width="4" height="14" rx="1" />
                    </svg>
                    <span>暂停</span>
                  {:else}
                    <Icon icon={mdiPlay} size="0.95rem" aria-hidden />
                    <span>预览播放</span>
                  {/if}
                </button>

                <div class="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!canScrubVideo}
                    onclick={() => nudgeTime(-5)}
                    class="rounded-full border border-white/12 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-200 tabular-nums transition hover:border-white/30 hover:text-white disabled:opacity-35"
                  >
                    -5s
                  </button>
                  <button
                    type="button"
                    disabled={!canScrubVideo}
                    onclick={() => nudgeTime(-0.5)}
                    class="rounded-full border border-white/12 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-200 tabular-nums transition hover:border-white/30 hover:text-white disabled:opacity-35"
                  >
                    -0.5s
                  </button>
                  <button
                    type="button"
                    disabled={!canScrubVideo}
                    onclick={() => nudgeTime(0.5)}
                    class="rounded-full border border-white/12 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-200 tabular-nums transition hover:border-white/30 hover:text-white disabled:opacity-35"
                  >
                    +0.5s
                  </button>
                  <button
                    type="button"
                    disabled={!canScrubVideo}
                    onclick={() => nudgeTime(5)}
                    class="rounded-full border border-white/12 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-200 tabular-nums transition hover:border-white/30 hover:text-white disabled:opacity-35"
                  >
                    +5s
                  </button>
                </div>
              </div>
            </div>
          {/if}
        </div>
      </div>

      <div
        class="flex flex-wrap items-center justify-between gap-2 border-t border-white/8 bg-white/[0.02] px-4 pt-3 pb-[max(env(safe-area-inset-bottom,0px),0.75rem)] sm:px-5"
      >
        {#if hasCustomCover}
          <button
            type="button"
            disabled={saving || clearing}
            onclick={() => void handleClearCover()}
            class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/14 bg-white/6 px-3 text-xs font-medium text-zinc-300 transition hover:border-white/35 hover:text-white disabled:opacity-40 sm:text-sm"
          >
            <Icon icon={mdiImageOffOutline} size="0.95rem" aria-hidden />
            <span>{clearing ? '恢复中…' : '恢复默认封面'}</span>
          </button>
        {:else}
          <span class="text-xs text-zinc-500">截取当前画面并保存为本地封面</span>
        {/if}

        <div class="ml-auto flex items-center gap-2">
          <button
            type="button"
            disabled={saving || clearing}
            onclick={handleClose}
            class="h-9 rounded-xl border border-white/12 bg-white/6 px-4 text-xs font-medium text-zinc-200 transition hover:bg-white/12 disabled:opacity-40 sm:text-sm"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="cover-frame-confirm"
            disabled={!canCapture}
            onclick={() => void handleCaptureConfirm()}
            class="h-9 rounded-xl bg-white px-4 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40 sm:px-5 sm:text-sm"
          >
            {saving ? '保存中…' : '截取当前帧为封面'}
          </button>
        </div>
      </div>
    </div>
  </div>
{/if}
