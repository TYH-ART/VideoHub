<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiCheck, mdiDotsVertical, mdiHeart, mdiHeartOutline, mdiPlay } from '@mdi/js';
  import CoverFrameModal from './CoverFrameModal.svelte';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import { artwork } from './artwork.svelte.ts';
  import { display } from './display.svelte.ts';
  import {
    formatDuration,
    formatWatchedAt,
    getCoverGradientClass,
    getEffectiveAuthor,
    getHistoryProgress,
    getSourceLabel,
    hasClipCover,
    type HistoryEntry,
  } from './library-helpers.ts';
  import type { Clip, HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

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

  let coverFailed = $state(false);
  let avatarFailed = $state(false);
  let contextMenu = $state<{ x: number; y: number } | null>(null);
  let coverPickerOpen = $state(false);

  const preference = $derived(hub.preference(clip));
  const isSaved = $derived(hub.saved(clip));
  const customCover = $derived(artwork.cover(clip.id));
  const effectiveCover = $derived(customCover || (hasClipCover(clip) ? clip.cover : ''));
  const showCover = $derived(Boolean(effectiveCover) && !coverFailed);
  const gradientClass = $derived(getCoverGradientClass(clip.source));
  const effectiveAuthor = $derived(getEffectiveAuthor(clip, organizer.author(clip.id)));
  const authorAvatarUrl = $derived(effectiveAuthor ? artwork.avatar(effectiveAuthor) : '');
  const showAuthorAvatarImage = $derived(display.avatarMode !== 'none' && Boolean(authorAvatarUrl) && !avatarFailed);
  const showAuthorAvatarFallback = $derived(
    display.avatarMode === 'all' && !showAuthorAvatarImage && Boolean(effectiveAuthor),
  );
  const publishedLabel = $derived(display.date ? display.published(clip) : '');
  const sourceLabel = $derived(getSourceLabel(clip.source));
  const progress = $derived(historyEntry ? getHistoryProgress(clip, historyEntry) : null);
  const watchedAtLabel = $derived(historyEntry ? formatWatchedAt(historyEntry.at) : '');
  const visibleTags = $derived(clip.tags.slice(0, 3));

  $effect(() => {
    void effectiveCover;
    coverFailed = false;
  });

  $effect(() => {
    void authorAvatarUrl;
    avatarFailed = false;
  });

  $effect(() => {
    void clip.id;
    contextMenu = null;
    coverPickerOpen = false;
  });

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

  function openMenuAt(clientX: number, clientY: number) {
    const menuWidth = 188;
    const menuHeight = 340;
    const maxX = typeof window !== 'undefined' ? Math.max(8, window.innerWidth - menuWidth - 8) : clientX;
    const maxY = typeof window !== 'undefined' ? Math.max(8, window.innerHeight - menuHeight - 8) : clientY;
    contextMenu = {
      x: Math.max(8, Math.min(clientX, maxX)),
      y: Math.max(8, Math.min(clientY, maxY)),
    };
  }

  function handleContextMenu(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    openMenuAt(event.clientX, event.clientY);
  }

  function handleMenuButton(event: MouseEvent) {
    event.stopPropagation();
    if (contextMenu) {
      contextMenu = null;
      return;
    }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    openMenuAt(rect.right - 188, rect.bottom + 6);
  }

  function closeMenu() {
    contextMenu = null;
  }
</script>

<svelte:window
  onclick={() => {
    contextMenu = null;
  }}
  onscroll={() => {
    contextMenu = null;
  }}
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      contextMenu = null;
    }
  }}
/>

<div
  data-testid={`library-row-${clip.id}`}
  oncontextmenu={handleContextMenu}
  role="group"
  aria-label={clip.title || '视频条目'}
  class={[
    'group relative flex items-center gap-3 rounded-2xl border p-2.5 transition sm:gap-4 sm:p-3',
    selected
      ? 'border-white/75 bg-white/10'
      : activePlaying
        ? 'border-white/60 bg-zinc-900'
        : 'border-white/8 bg-[#121414] hover:border-white/20 hover:bg-[#17191a]',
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
          ? 'border-white bg-white text-black'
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
    {#if showCover}
      <img
        src={effectiveCover}
        alt={clip.title}
        loading="lazy"
        decoding="async"
        onerror={() => {
          coverFailed = true;
        }}
        class="size-full object-cover transition duration-300 group-hover:scale-105"
      />
    {:else}
      <div class={`flex size-full items-center justify-center p-2 text-center ${gradientClass}`}>
        <span class="line-clamp-2 text-[11px]/snug font-semibold text-white/90 sm:text-xs">{clip.title || '未命名视频'}</span>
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

    {#if display.duration && clip.duration > 0}
      <span
        class="absolute right-1.5 bottom-1.5 rounded-md bg-black/82 px-1.5 py-0.5 text-[11px]/4 font-medium text-white tabular-nums"
      >
        {formatDuration(clip.duration)}
      </span>
    {/if}

    {#if display.progress && progress && progress.totalDuration > 0}
      <div class="absolute inset-x-0 bottom-0 h-1 bg-white/20">
        <div class="h-full bg-white" style:width={`${progress.progressPercent}%`}></div>
      </div>
    {/if}
  </button>

  <div class="flex min-w-0 flex-1 flex-col gap-1.5">
    <button
      type="button"
      onclick={handlePrimaryClick}
      class="line-clamp-2 text-left text-sm/snug font-medium text-zinc-100 transition group-hover:text-white sm:text-base"
    >
      {clip.title}
    </button>

    <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400">
      {#if display.author && effectiveAuthor}
        <button
          type="button"
          onclick={() => {
            if (!selectable) {
              void hub.navigate('author', undefined, effectiveAuthor);
            } else {
              onToggleSelect?.();
            }
          }}
          class="inline-flex min-w-0 items-center gap-1.5 font-medium text-zinc-300 transition hover:text-white"
        >
          {#if showAuthorAvatarImage}
            <img
              src={authorAvatarUrl}
              alt={effectiveAuthor}
              loading="lazy"
              decoding="async"
              onerror={() => {
                avatarFailed = true;
              }}
              class="size-4.5 shrink-0 rounded-full object-cover ring-1 ring-white/15"
            />
          {:else if showAuthorAvatarFallback}
            <span
              aria-hidden="true"
              class="flex size-4.5 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[10px] font-semibold text-zinc-200 ring-1 ring-white/15"
            >
              {effectiveAuthor.slice(0, 1).toUpperCase()}
            </span>
          {/if}
          <span class="truncate">{effectiveAuthor}</span>
        </button>
        <span class="text-zinc-600" aria-hidden="true">·</span>
      {/if}

      <span class="inline-flex items-center" title={sourceLabel} aria-label={sourceLabel}>
        <LibrarySourceIcon source={clip.source} class="size-3.5" />
      </span>

      {#if watchedAtLabel}
        <span class="text-zinc-600" aria-hidden="true">·</span>
        <span class="text-zinc-400 tabular-nums">{watchedAtLabel}</span>
      {:else if publishedLabel}
        <span class="text-zinc-600" aria-hidden="true">·</span>
        <span class="text-zinc-500 tabular-nums">{publishedLabel}</span>
      {/if}

      {#if activePlaying}
        <span class="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-black">
          正在连播
        </span>
      {/if}
    </div>

    {#if display.progress && progress}
      <div class="flex flex-wrap items-center gap-2 text-xs">
        {#if progress.isCompleted}
          <span class="font-medium text-white">已看完</span>
        {:else if historyEntry && historyEntry.time > 0}
          <span class="text-zinc-200 tabular-nums">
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
    <div class="flex shrink-0 items-center gap-1 sm:gap-1.5">
      <button
        type="button"
        title={preference === 1 ? '取消喜欢' : '标记为喜欢'}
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
        title={preference === 2 ? '取消特别喜欢' : '标记为特别喜欢'}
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
        title={isSaved ? '移出默认收藏' : '加入默认收藏'}
        aria-label={isSaved ? '移出默认收藏' : '加入默认收藏'}
        aria-pressed={isSaved}
        onclick={() => void hub.setSaved(clip, !isSaved)}
        class={[
          'hidden size-8 items-center justify-center rounded-full border transition sm:flex sm:size-9',
          isSaved
            ? 'border-white bg-white text-black'
            : 'border-white/10 bg-[#191c1c] text-zinc-400 hover:border-white/25 hover:text-white',
        ]}
      >
        <svg
          class="size-4"
          viewBox="0 0 24 24"
          fill={isSaved ? 'currentColor' : 'none'}
          stroke="currentColor"
          stroke-width="1.8"
          aria-hidden="true"
        >
          <path stroke-linecap="round" stroke-linejoin="round" d="M6 4.5h12a1 1 0 0 1 1 1v15l-7-4-7 4v-15a1 1 0 0 1 1-1Z" />
        </svg>
      </button>

      <button
        type="button"
        title="更多操作"
        aria-label="更多操作"
        aria-expanded={contextMenu !== null}
        onclick={handleMenuButton}
        class="flex size-8 items-center justify-center rounded-full border border-white/10 bg-[#191c1c] text-zinc-400 transition hover:border-white/25 hover:text-white sm:size-9"
      >
        <Icon icon={mdiDotsVertical} size="1rem" aria-hidden />
      </button>
    </div>
  {/if}
</div>

{#if contextMenu}
  <div
    role="menu"
    aria-label="视频操作菜单"
    style:left={`${contextMenu.x}px`}
    style:top={`${contextMenu.y}px`}
    class="fixed z-50 w-44 rounded-2xl border border-white/12 bg-[#161919]/98 p-1.5 shadow-2xl backdrop-blur-xl"
  >
    <button
      type="button"
      role="menuitem"
      onclick={(event) => {
        event.stopPropagation();
        closeMenu();
        handlePrimaryClick();
      }}
      class="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-zinc-100 transition hover:bg-white/8"
    >
      <Icon icon={mdiPlay} size="0.95rem" class="text-white" aria-hidden />
      <span>{progress && !progress.isCompleted && historyEntry && historyEntry.time > 0 ? '继续播放' : '立即播放'}</span>
    </button>

    <button
      type="button"
      role="menuitem"
      onclick={(event) => {
        event.stopPropagation();
        closeMenu();
        void hub.setSaved(clip, !isSaved);
      }}
      class="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/8"
    >
      <span class={isSaved ? 'text-white' : 'text-zinc-500'}>●</span>
      <span>{isSaved ? '取消默认收藏' : '加入默认收藏'}</span>
    </button>

    <div class="my-1 border-t border-white/8"></div>

    <button
      type="button"
      role="menuitem"
      onclick={(event) => {
        event.stopPropagation();
        closeMenu();
        coverPickerOpen = true;
      }}
      class="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/8"
    >
      <span>{customCover ? '更换封面' : '添加封面'}</span>
    </button>

    {#if customCover}
      <button
        type="button"
        role="menuitem"
        onclick={(event) => {
          event.stopPropagation();
          closeMenu();
          artwork.clearCover(clip.id);
        }}
        class="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-white/8"
      >
        <span>清除封面</span>
      </button>
    {/if}

    <button
      type="button"
      role="menuitem"
      onclick={(event) => {
        event.stopPropagation();
        closeMenu();
        organizer.open([clip], 'author');
      }}
      class="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/8"
    >
      <span>设置作者</span>
    </button>

    <button
      type="button"
      role="menuitem"
      onclick={(event) => {
        event.stopPropagation();
        closeMenu();
        organizer.open([clip], 'album');
      }}
      class="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/8"
    >
      <span>加入收藏夹</span>
    </button>

    <button
      type="button"
      role="menuitem"
      onclick={(event) => {
        event.stopPropagation();
        closeMenu();
        organizer.open([clip], 'remove');
      }}
      class="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-rose-300 transition hover:bg-rose-500/15"
    >
      <span>移除视频</span>
    </button>
  </div>
{/if}

{#if coverPickerOpen}
  <CoverFrameModal
    open={coverPickerOpen}
    targetId={clip.id}
    {clip}
    initialTime={historyEntry?.time ?? 0}
    hasCustomCover={Boolean(customCover)}
    onClose={() => (coverPickerOpen = false)}
  />
{/if}
