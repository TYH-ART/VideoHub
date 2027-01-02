<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiCheck, mdiClose, mdiMagnify } from '@mdi/js';
  import { SvelteSet } from 'svelte/reactivity';
  import { artwork } from './artwork.svelte.ts';
  import { display } from './display.svelte.ts';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import {
    formatDuration,
    getClipTimestamp,
    hasClipCover,
    matchesClipQuery,
    type SourceFilter,
  } from './library-helpers.ts';
  import type { Clip, HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
    targetName: string;
    existingIds: ReadonlySet<string>;
    onClose: () => void;
    onConfirm: (clips: Clip[]) => void | Promise<void>;
  }

  let { hub, targetName, existingIds, onClose, onConfirm }: Props = $props();

  const PICKER_BATCH_SIZE = 48;

  let searchQuery = $state('');
  let sourceFilter = $state<SourceFilter>('all');
  let submitting = $state(false);
  let visibleLimit = $state(PICKER_BATCH_SIZE);
  let scrollContainer = $state<HTMLDivElement | undefined>(undefined);
  let loadMoreSentinel = $state<HTMLDivElement | undefined>(undefined);
  const pickedIds = new SvelteSet<string>();
  const coverFailedIds = new SvelteSet<string>();

  function resolveClipAuthor(clip: Clip): string {
    return organizer.author(clip.id).trim() || clip.author.trim();
  }

  function getPickerCoverUrl(clip: Clip): string {
    const customCover = artwork.cover(clip.id).trim();
    if (customCover) {
      return customCover;
    }
    if (hasClipCover(clip)) {
      return clip.cover;
    }
    const meta = (clip.asset as { videohub?: { slides?: Array<{ image?: string }> } | null })?.videohub;
    const firstSlide = meta?.slides?.[0]?.image;
    return typeof firstSlide === 'string' ? firstSlide.trim() : '';
  }

  function matchesWithAuthor(clip: Clip, query: string): boolean {
    const resolvedAuthor = resolveClipAuthor(clip);
    if (!resolvedAuthor || resolvedAuthor === clip.author.trim()) {
      return matchesClipQuery(clip, query);
    }
    return matchesClipQuery({ ...clip, author: resolvedAuthor }, query);
  }

  const visibleHubClips = $derived(hub.clips.filter((clip) => !organizer.hidden(clip.id)));
  const hasOther = $derived(visibleHubClips.some((clip) => clip.source === 'other'));

  const sourceOptions = $derived.by(() => {
    const base: Array<{ id: SourceFilter; label: string }> = [
      { id: 'all', label: '全部' },
      { id: 'bilibili', label: '哔哩哔哩' },
      { id: 'douyin', label: '抖音' },
      { id: 'youtube', label: 'YouTube' },
    ];
    if (hasOther) {
      base.push({ id: 'other', label: '其他' });
    }
    return base;
  });

  const filteredClips = $derived.by(() => {
    return [...visibleHubClips]
      .filter((clip) => {
        if (sourceFilter !== 'all' && clip.source !== sourceFilter) {
          return false;
        }
        return matchesWithAuthor(clip, searchQuery);
      })
      .sort((a, b) => getClipTimestamp(b) - getClipTimestamp(a));
  });

  const visibleClips = $derived(filteredClips.slice(0, visibleLimit));
  const hasMoreClips = $derived(visibleClips.length < filteredClips.length);
  const availableClips = $derived(filteredClips.filter((clip) => !existingIds.has(clip.id)));
  const selectedClips = $derived(visibleHubClips.filter((clip) => pickedIds.has(clip.id) && !existingIds.has(clip.id)));
  const allAvailableSelected = $derived(
    availableClips.length > 0 && availableClips.every((clip) => pickedIds.has(clip.id)),
  );

  $effect(() => {
    void searchQuery;
    void sourceFilter;
    visibleLimit = PICKER_BATCH_SIZE;
  });

  $effect(() => {
    if (!scrollContainer || !loadMoreSentinel || !hasMoreClips) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          visibleLimit += PICKER_BATCH_SIZE;
        }
      },
      { root: scrollContainer, rootMargin: '240px' },
    );
    observer.observe(loadMoreSentinel);
    return () => observer.disconnect();
  });

  function togglePick(id: string) {
    if (existingIds.has(id)) {
      return;
    }
    if (pickedIds.has(id)) {
      pickedIds.delete(id);
    } else {
      pickedIds.add(id);
    }
  }

  function toggleAllAvailable() {
    if (allAvailableSelected) {
      for (const clip of availableClips) {
        pickedIds.delete(clip.id);
      }
    } else {
      for (const clip of availableClips) {
        pickedIds.add(clip.id);
      }
    }
  }

  async function handleConfirm() {
    if (submitting || selectedClips.length === 0) {
      return;
    }
    submitting = true;
    try {
      await Promise.resolve(onConfirm(selectedClips));
      onClose();
    } finally {
      submitting = false;
    }
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape' && !submitting) {
      onClose();
    }
  }}
/>

<div
  class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-xs sm:p-5"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget && !submitting) {
      onClose();
    }
  }}
>
  <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="favorites-picker-title"
    class="flex max-h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#141518] shadow-2xl"
  >
    <div class="flex items-center justify-between gap-3 border-b border-white/8 px-4 py-3.5 sm:px-6">
      <div class="min-w-0">
        <h2 id="favorites-picker-title" class="truncate text-base font-semibold text-white sm:text-lg">
          从库选择加入「{targetName}」
        </h2>
      </div>
      <button
        type="button"
        disabled={submitting}
        aria-label="关闭选择弹窗"
        onclick={onClose}
        class="flex size-8 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
      >
        <Icon icon={mdiClose} size="1.1rem" aria-hidden />
      </button>
    </div>

    <div class="flex flex-col gap-2.5 border-b border-white/8 px-4 py-3 sm:px-6">
      <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div
          class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-white/10 bg-[#0c0d10] px-3 py-2 focus-within:border-white/45"
        >
          <Icon icon={mdiMagnify} size="1rem" class="shrink-0 text-zinc-400" aria-hidden />
          <input
            type="search"
            bind:value={searchQuery}
            placeholder="搜索标题、作者或标签…"
            aria-label="搜索作品库"
            class="min-w-0 flex-1 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none sm:text-sm"
          />
          {#if searchQuery}
            <button
              type="button"
              aria-label="清空搜索"
              onclick={() => (searchQuery = '')}
              class="flex size-5 items-center justify-center rounded-full bg-white/10 text-zinc-300 hover:bg-white/20"
            >
              <Icon icon={mdiClose} size="0.75rem" aria-hidden />
            </button>
          {/if}
        </div>

        <button
          type="button"
          disabled={availableClips.length === 0}
          onclick={toggleAllAvailable}
          class="shrink-0 self-end rounded-lg border border-white/12 bg-white/6 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/12 disabled:opacity-40 sm:self-auto"
        >
          {allAvailableSelected ? '取消全选' : `全选可加入 (${availableClips.length})`}
        </button>
      </div>

      <div class="flex scrollbar-hidden flex-nowrap items-center gap-1.5 overflow-x-auto">
        {#each sourceOptions as option (option.id)}
          <button
            type="button"
            aria-pressed={sourceFilter === option.id}
            onclick={() => (sourceFilter = option.id)}
            class={[
              'inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs whitespace-nowrap transition',
              sourceFilter === option.id
                ? 'border-white bg-white font-medium text-zinc-950'
                : 'border-white/10 bg-[#0c0d10] text-zinc-300 hover:border-white/25',
            ]}
          >
            {#if option.id !== 'all'}
              <LibrarySourceIcon source={option.id} active={sourceFilter === option.id} class="size-3.5" />
            {/if}
            <span>{option.label}</span>
          </button>
        {/each}
      </div>
    </div>

    <div bind:this={scrollContainer} class="immich-scrollbar min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
      {#if filteredClips.length === 0}
        <div class="flex flex-col items-center justify-center gap-2 py-12 text-center">
          <p class="text-sm font-medium text-zinc-300">未找到可添加的作品</p>
          {#if searchQuery || sourceFilter !== 'all'}
            <button
              type="button"
              onclick={() => {
                searchQuery = '';
                sourceFilter = 'all';
              }}
              class="rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
            >
              重置筛选
            </button>
          {/if}
        </div>
      {:else}
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {#each visibleClips as clip (clip.id)}
            {@const pickerCover = getPickerCoverUrl(clip)}
            {@const pickerAuthor = resolveClipAuthor(clip) || '未知作者'}
            {@const pickerDate = display.date ? display.published(clip) : ''}
            <button
              type="button"
              disabled={existingIds.has(clip.id)}
              onclick={() => togglePick(clip.id)}
              aria-pressed={pickedIds.has(clip.id)}
              class={[
                'group relative flex flex-col overflow-hidden rounded-xl border p-1.5 text-left transition',
                existingIds.has(clip.id)
                  ? 'cursor-not-allowed border-white/6 bg-white/3 opacity-55'
                  : pickedIds.has(clip.id)
                    ? 'border-white bg-white/10'
                    : 'border-white/8 bg-[#0e0f12] hover:border-white/25',
              ]}
            >
              <div class="relative aspect-video w-full overflow-hidden rounded-lg bg-zinc-900">
                {#if pickerCover && !coverFailedIds.has(clip.id)}
                  <img
                    src={pickerCover}
                    alt={clip.title}
                    loading="lazy"
                    decoding="async"
                    onerror={() => coverFailedIds.add(clip.id)}
                    class="size-full object-cover"
                  />
                {:else}
                  <div class="flex size-full items-center justify-center bg-linear-to-br from-zinc-800 via-zinc-900 to-zinc-950 p-2 text-center">
                    <span class="line-clamp-2 text-[11px]/snug font-semibold text-white/90">
                      {clip.title || '未命名作品'}
                    </span>
                  </div>
                {/if}

                {#if existingIds.has(clip.id)}
                  <span class="absolute top-1.5 left-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-zinc-200">
                    已加入
                  </span>
                {:else}
                  <span
                    class={[
                      'absolute top-1.5 left-1.5 flex size-5 items-center justify-center rounded-md border transition',
                      pickedIds.has(clip.id)
                        ? 'border-white bg-white text-zinc-950'
                        : 'border-white/70 bg-black/55 text-transparent',
                    ]}
                  >
                    <Icon icon={mdiCheck} size="0.8rem" aria-hidden />
                  </span>
                {/if}

                {#if display.duration && clip.duration > 0}
                  <span class="absolute right-1.5 bottom-1.5 rounded bg-black/80 px-1 py-0.5 text-[10px] text-white tabular-nums">
                    {formatDuration(clip.duration)}
                  </span>
                {/if}
              </div>

              <div class="mt-1.5 min-w-0 px-0.5">
                <p class="line-clamp-2 text-xs/snug font-medium text-zinc-100">{clip.title || '未命名作品'}</p>
                {#if display.author || pickerDate}
                  <p class="mt-0.5 truncate text-[11px] text-zinc-400">
                    {#if display.author}{pickerAuthor}{/if}{#if display.author && pickerDate} · {/if}{#if pickerDate}{pickerDate}{/if}
                  </p>
                {/if}
              </div>
            </button>
          {/each}
        </div>

        {#if hasMoreClips}
          <div bind:this={loadMoreSentinel} class="mt-4 flex justify-center">
            <button
              type="button"
              onclick={() => (visibleLimit += PICKER_BATCH_SIZE)}
              class="rounded-lg border border-white/12 bg-white/6 px-4 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/40 hover:text-white"
            >
              加载更多（已显示 {visibleClips.length} / {filteredClips.length}）
            </button>
          </div>
        {/if}
      {/if}
    </div>

    <div class="flex items-center justify-between gap-3 border-t border-white/8 px-4 py-3 sm:px-6">
      <span class="text-xs text-zinc-400 tabular-nums sm:text-sm">已选 {selectedClips.length} 个作品</span>
      <div class="flex items-center gap-2.5">
        <button
          type="button"
          disabled={submitting}
          onclick={onClose}
          class="rounded-lg border border-white/12 bg-white/6 px-4 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/12 disabled:opacity-45 sm:text-sm"
        >
          取消
        </button>
        <button
          type="button"
          disabled={selectedClips.length === 0 || submitting}
          onclick={() => void handleConfirm()}
          class="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
        >
          {submitting ? '加入中…' : `确认加入 (${selectedClips.length})`}
        </button>
      </div>
    </div>
  </div>
</div>
