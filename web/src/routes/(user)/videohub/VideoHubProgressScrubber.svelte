<script lang="ts">
  import type { VideoHubController } from './videohub-state.svelte.ts';
  import { formatDuration } from './videohub.ts';

  interface Props {
    controller: VideoHubController;
    onSeek: (seconds: number) => void;
  }

  let { controller, onSeek }: Props = $props();

  let trackEl = $state<HTMLDivElement | undefined>(undefined);
  let activePointerId = $state<number | null>(null);
  let previewTime = $state<number | null>(null);
  let isHovering = $state(false);

  const safeDuration = $derived(
    Number.isFinite(controller.duration) && controller.duration > 0 ? controller.duration : 0,
  );
  const displayTime = $derived(previewTime ?? controller.currentTime);
  const progressPercent = $derived(
    safeDuration > 0 ? Math.min(100, Math.max(0, (displayTime / safeDuration) * 100)) : 0,
  );
  const bufferedPercent = $derived(
    safeDuration > 0 ? Math.min(100, Math.max(0, (controller.bufferedEnd / safeDuration) * 100)) : 0,
  );

  function computeTimeFromClientX(clientX: number): number {
    if (!trackEl || safeDuration <= 0) {
      return 0;
    }
    const rect = trackEl.getBoundingClientRect();
    if (rect.width <= 0) {
      return 0;
    }
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * safeDuration;
  }

  function stopEvent(event: Event) {
    event.stopPropagation();
  }

  function handlePointerDown(event: PointerEvent) {
    event.stopPropagation();
    if (safeDuration <= 0) {
      return;
    }
    activePointerId = event.pointerId;
    controller.setScrubbing(true);
    trackEl?.setPointerCapture(event.pointerId);
    const targetTime = computeTimeFromClientX(event.clientX);
    previewTime = targetTime;
    onSeek(targetTime);
  }

  function handlePointerMove(event: PointerEvent) {
    event.stopPropagation();
    if (activePointerId !== event.pointerId) {
      return;
    }
    const targetTime = computeTimeFromClientX(event.clientX);
    previewTime = targetTime;
    onSeek(targetTime);
  }

  function finishScrub(event: PointerEvent) {
    event.stopPropagation();
    if (activePointerId !== event.pointerId) {
      return;
    }
    const targetTime = computeTimeFromClientX(event.clientX);
    onSeek(targetTime);
    if (trackEl?.hasPointerCapture(event.pointerId)) {
      trackEl.releasePointerCapture(event.pointerId);
    }
    activePointerId = null;
    previewTime = null;
    controller.setScrubbing(false);
  }

  function handleKeydown(event: KeyboardEvent) {
    if (safeDuration <= 0) {
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.stopPropagation();
      event.preventDefault();
      const delta = event.key === 'ArrowRight' ? 5 : -5;
      onSeek(Math.min(safeDuration, Math.max(0, controller.currentTime + delta)));
    }
  }
</script>

<div
  data-no-gesture
  class="absolute inset-x-0 bottom-0 z-30 px-3 pb-[max(env(safe-area-inset-bottom,0px),0.5rem)] sm:px-5"
  onclick={stopEvent}
  onpointerdown={stopEvent}
  ontouchstart={stopEvent}
  ontouchmove={stopEvent}
  ontouchend={stopEvent}
  onwheel={stopEvent}
  role="presentation"
>
  <div class="mx-auto flex w-full max-w-5xl flex-col gap-1.5">
    {#if controller.isScrubbing}
      <div
        data-testid="scrub-time-pill"
        class="self-center rounded-full border border-teal-400/40 bg-black/80 px-3 py-1 text-xs font-medium tracking-wide text-white tabular-nums backdrop-blur-md"
      >
        <span class="text-teal-300">{formatDuration(displayTime)}</span>
        <span class="mx-1 text-white/40">/</span>
        <span class="text-white/75">{formatDuration(safeDuration)}</span>
      </div>
    {/if}

    <div class="flex items-center gap-3">
      <div
        bind:this={trackEl}
        role="slider"
        tabindex="0"
        aria-label="播放进度"
        aria-valuemin={0}
        aria-valuemax={safeDuration}
        aria-valuenow={Math.floor(displayTime)}
        data-testid="progress-scrubber"
        onpointerdown={handlePointerDown}
        onpointermove={handlePointerMove}
        onpointerup={finishScrub}
        onpointercancel={finishScrub}
        onpointerenter={() => (isHovering = true)}
        onpointerleave={() => (isHovering = false)}
        onkeydown={handleKeydown}
        class="group relative flex h-7 flex-1 touch-none items-center select-none"
      >
        <div
          class={[
            'relative w-full overflow-hidden rounded-full bg-white/22 transition-all duration-150',
            controller.isScrubbing || isHovering ? 'h-1.5' : 'h-1',
          ]}
        >
          <div
            class="absolute inset-y-0 left-0 rounded-full bg-white/35 transition-[width] duration-150"
            style:width="{bufferedPercent}%"
          ></div>
          <div class="absolute inset-y-0 left-0 rounded-full bg-teal-400" style:width="{progressPercent}%"></div>
        </div>
        <div
          class={[
            'pointer-events-none absolute top-1/2 -translate-1/2 rounded-full bg-teal-300 shadow-[0_0_10px_rgba(45,212,191,0.9)] transition-transform duration-150',
            controller.isScrubbing ? 'size-4 scale-110' : isHovering ? 'size-3.5 scale-100' : 'size-2.5 scale-90',
          ]}
          style:left="{progressPercent}%"
        ></div>
      </div>

      <span class="shrink-0 text-[11px] font-medium text-white/75 tabular-nums drop-shadow-sm">
        {formatDuration(displayTime)} / {formatDuration(safeDuration)}
      </span>
    </div>
  </div>
</div>
