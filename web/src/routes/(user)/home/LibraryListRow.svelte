<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiCheck, mdiHeart, mdiHeartOutline } from '@mdi/js';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import {
    formatClipDate,
    formatDuration,
    formatWatchedAt,
    getHistoryProgress,
    getSourceLabel,
    type HistoryEntry,
  } from './library-helpers.ts';
  import type { Clip, HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
    clip: Clip;
    historyEntry?: HistoryEntry;
    selectable?: boolean;
    selected?: boolean;
    activePlaying?: boolean;
    onToggleSelect?: () => void;
    onPlay?: (clip: Clip) => void;
  }

  let {
    hub,
    clip,
    historyEntry = undefined,
    selectable = false,
    selected = false,
    activePlaying = false,
    onToggleSelect,
    onPlay,
  }: Props = $props();

  const preference = $derived(hub.preference(clip));
  const dateLabel = $derived(formatClipDate(clip));
  const sourceLabel = $derived(getSourceLabel(clip.source));
  const progress = $derived(historyEntry ? getHistoryProgress(clip, historyEntry) : null);
  const watchedAtLabel = $derived(historyEntry ? formatWatchedAt(historyEntry.at) : '');
  const visibleTags = $derived(clip.tags.slice(0, 3));

  function handlePrimaryClick() {
    if (selectable) {
      onToggleSelect?.();
      return;
    }
    if (onPlay) {
      onPlay(clip);
      return;
    }
    void hub.play(clip);
  }
</script>

<div
  data-testid={`library-row-${clip.id}`}
  class={[
    'group relative flex items-center gap-3 rounded-2xl border p-2.5 transition sm:gap-4 sm:p-3',
    selected
      ? 'border-[#8ce9c7]/75 bg-[#8ce9c7]/10'
      : activePlaying
        ? 'border-[#8ce9c7]/60 bg-[#141a18]'
        : 'border-white/8 bg-[#121414] hover:border-white/18 hover:bg-[#171a1a]',
  ]}
>
  {#if selectable}
    <button
      type="button"
      aria-label={selected ? `取消选择 ${clip.title}` : `选择 ${clip.title}`}
      aria-pressed={selected}
      onclick={() => onToggleSelect?.()}
      class={[
        'flex size-6 shrink-0 items-center justify-center rounded-full border transition',
        selected
          ? 'border-[#8ce9c7] bg-[#8ce9c7] text-[#091310]'
          : 'border-white/35 bg-black/50 text-transparent hover:border-white/60',
      ]}
    >
      <Icon icon={mdiCheck} size="0.9rem" aria-hidden />
    </button>
  {/if}

  <button
    type="button"
    onclick={handlePrimaryClick}
    aria-label={selectable ? `选择 ${clip.title}` : `播放 ${clip.title}`}
    class="relative aspect-video w-28 shrink-0 overflow-hidden rounded-xl bg-zinc-900 sm:w-44"
  >
    {#if clip.cover}
      <img
        src={clip.cover}
        alt={clip.title}
        loading="lazy"
        class="size-full object-cover transition duration-300 group-hover:scale-105"
      />
    {:else}
      <div class="flex size-full items-center justify-center text-zinc-600">
        <LibrarySourceIcon source={clip.source} class="size-7" />
      </div>
    {/if}

    {#if preference === 2}
      <span
        class="absolute top-1.5 right-1.5 flex size-6 items-center justify-center rounded-full bg-amber-400 text-[#191202] shadow-md"
        aria-label="特别喜欢"
      >
        <svg class="size-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5-4.8-4.6 6.6-.9L12 2.5Z" />
        </svg>
      </span>
    {:else if preference === 1}
      <span
        class="absolute top-1.5 right-1.5 flex size-6 items-center justify-center rounded-full bg-rose-500 text-white shadow-md"
        aria-label="喜欢"
      >
        <Icon icon={mdiHeart} size="0.8rem" aria-hidden />
      </span>
    {/if}

    <span
      class="absolute right-1.5 bottom-1.5 rounded-md bg-black/82 px-1.5 py-0.5 text-[11px]/4 font-medium text-white tabular-nums"
    >
      {formatDuration(clip.duration)}
    </span>

    {#if progress && progress.totalDuration > 0}
      <div class="absolute inset-x-0 bottom-0 h-1 bg-white/20">
        <div class="h-full bg-[#8ce9c7]" style:width={`${progress.progressPercent}%`}></div>
      </div>
    {/if}
  </button>

  <div class="flex min-w-0 flex-1 flex-col gap-1.5">
    <button
      type="button"
      onclick={handlePrimaryClick}
      class="line-clamp-2 text-left text-sm/snug font-medium text-white transition group-hover:text-[#8ce9c7] sm:text-base"
    >
      {clip.title}
    </button>

    <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-400">
      {#if clip.author}
        <button
          type="button"
          onclick={() => {
            if (!selectable) {
              void hub.navigate('author', undefined, clip.author);
            } else {
              onToggleSelect?.();
            }
          }}
          class="truncate font-medium text-zinc-300 transition hover:text-[#8ce9c7]"
        >
          {clip.author}
        </button>
        <span class="text-zinc-600" aria-hidden="true">·</span>
      {/if}

      <span class="inline-flex items-center gap-1 text-zinc-400">
        <LibrarySourceIcon source={clip.source} class="size-3.5" />
        <span>{sourceLabel}</span>
      </span>

      {#if watchedAtLabel}
        <span class="text-zinc-600" aria-hidden="true">·</span>
        <span class="text-zinc-400 tabular-nums">{watchedAtLabel}</span>
      {:else if dateLabel}
        <span class="text-zinc-600" aria-hidden="true">·</span>
        <span class="text-zinc-500 tabular-nums">{dateLabel}</span>
      {/if}

      {#if activePlaying}
        <span class="rounded-full bg-[#8ce9c7]/18 px-2 py-0.5 text-[11px] font-medium text-[#8ce9c7]">
          正在连播
        </span>
      {/if}
    </div>

    {#if progress}
      <div class="flex flex-wrap items-center gap-2 text-xs">
        {#if progress.isCompleted}
          <span class="font-medium text-[#8ce9c7]">已看完</span>
        {:else if historyEntry && historyEntry.time > 0}
          <span class="text-[#8ce9c7] tabular-nums">
            已看 {formatDuration(historyEntry.time)}
          </span>
          <span class="text-zinc-500 tabular-nums">
            剩余 {formatDuration(progress.remainingSeconds)}
          </span>
        {:else}
          <span class="text-zinc-400">刚打开</span>
        {/if}
      </div>
    {:else if visibleTags.length > 0}
      <div class="hidden flex-wrap items-center gap-1.5 sm:flex">
        {#each visibleTags as tag (tag)}
          <button
            type="button"
            onclick={() => {
              if (!selectable) {
                hub.query = tag;
              } else {
                onToggleSelect?.();
              }
            }}
            class="rounded-full border border-white/8 bg-white/4 px-2 py-0.5 text-[11px] text-zinc-400 transition hover:border-white/20 hover:text-zinc-200"
          >
            #{tag}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  {#if !selectable}
    <div class="flex shrink-0 items-center gap-1.5 sm:gap-2">
      <button
        type="button"
        aria-label={preference === 1 ? '取消喜欢' : '标记为喜欢'}
        aria-pressed={preference === 1}
        onclick={() => void hub.setPreference(clip, preference === 1 ? 0 : 1)}
        class={[
          'flex size-8 items-center justify-center rounded-full border transition sm:size-9',
          preference === 1
            ? 'border-rose-500/60 bg-rose-500/18 text-rose-400'
            : 'border-white/10 bg-[#191c1c] text-zinc-400 hover:border-white/25 hover:text-rose-400',
        ]}
      >
        <Icon icon={preference === 1 ? mdiHeart : mdiHeartOutline} size="1rem" aria-hidden />
      </button>

      <button
        type="button"
        aria-label={preference === 2 ? '取消特别喜欢' : '标记为特别喜欢'}
        aria-pressed={preference === 2}
        onclick={() => void hub.setPreference(clip, preference === 2 ? 0 : 2)}
        class={[
          'flex size-8 items-center justify-center rounded-full border transition sm:size-9',
          preference === 2
            ? 'border-amber-400/65 bg-amber-400/16 text-amber-400'
            : 'border-white/10 bg-[#191c1c] text-zinc-400 hover:border-white/25 hover:text-amber-300',
        ]}
      >
        {#if preference === 2}
          <svg class="size-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5-4.8-4.6 6.6-.9L12 2.5Z" />
          </svg>
        {:else}
          <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <path
              stroke-linejoin="round"
              d="m12 3 2.75 5.6 6.15.9-4.45 4.35 1.05 6.15L12 17.1l-5.5 2.9 1.05-6.15L3.1 9.5l6.15-.9L12 3Z"
            />
          </svg>
        {/if}
      </button>

      <button
        type="button"
        onclick={handlePrimaryClick}
        class="hidden items-center gap-1 rounded-full bg-[#8ce9c7] px-3 py-1.5 text-xs font-semibold text-[#091310] transition hover:bg-[#a3f0d4] active:scale-95 sm:inline-flex"
      >
        <svg class="size-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M8 5.14v14l11-7-11-7Z" />
        </svg>
        <span>{progress && !progress.isCompleted && historyEntry && historyEntry.time > 0 ? '继续' : '播放'}</span>
      </button>
    </div>
  {/if}
</div>
