<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiCheck, mdiClose, mdiMagnify } from '@mdi/js';
  import { SvelteSet } from 'svelte/reactivity';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import { artwork } from './artwork.svelte.ts';
  import {
    formatDuration,
    getClipTimestamp,
    getCoverGradientClass,
    getEffectiveAuthor,
    getSourceLabel,
    hasClipCover,
    matchesClipQuery,
    type SourceFilter,
  } from './library-helpers.ts';
  import type { HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
    authorName: string;
    onClose: () => void;
    onImportNew: () => void;
  }

  let { hub, authorName, onClose, onImportNew }: Props = $props();

  const PICK_BATCH_SIZE = 48;

  let searchQuery = $state('');
  let sourceFilter = $state<SourceFilter>('all');
  let visibleLimit = $state(PICK_BATCH_SIZE);
  let scrollContainer = $state<HTMLDivElement | undefined>(undefined);
  let loadMoreSentinel = $state<HTMLDivElement | undefined>(undefined);
  const pickedIds = new SvelteSet<string>();
  const coverFailedIds = new SvelteSet<string>();

  const hasOther = $derived(hub.clips.some((clip) => !organizer.hidden(clip.id) && clip.source === 'other'));

  const sourceOptions = $derived.by(() => {
    const list: SourceFilter[] = ['all', 'bilibili', 'douyin', 'youtube'];
    if (hasOther) {
      list.push('other');
    }
    return list;
  });

  const filteredClips = $derived.by(() => {
    return [...hub.clips]
      .filter((clip) => {
        if (organizer.hidden(clip.id)) {
          return false;
        }
        if (sourceFilter !== 'all' && clip.source !== sourceFilter) {
          return false;
        }
        return matchesClipQuery(clip, searchQuery, organizer.author(clip.id));
      })
      .sort((a, b) => getClipTimestamp(b) - getClipTimestamp(a));
  });

  const visibleClips = $derived(filteredClips.slice(0, visibleLimit));
  const hasMoreClips = $derived(visibleClips.length < filteredClips.length);

  const availableClips = $derived(
    filteredClips.filter((clip) => getEffectiveAuthor(clip, organizer.author(clip.id)) !== authorName),
  );
  const selectedIdsList = $derived(
    hub.clips
      .filter((clip) => pickedIds.has(clip.id) && getEffectiveAuthor(clip, organizer.author(clip.id)) !== authorName)
      .map((clip) => clip.id),
  );
  const allAvailableSelected = $derived(
    availableClips.length > 0 && availableClips.every((clip) => pickedIds.has(clip.id)),
  );

  $effect(() => {
    void searchQuery;
    void sourceFilter;
    visibleLimit = PICK_BATCH_SIZE;
  });

  $effect(() => {
    if (!scrollContainer || !loadMoreSentinel || !hasMoreClips || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          visibleLimit += PICK_BATCH_SIZE;
        }
      },
      { root: scrollContainer, rootMargin: '240px' },
    );
    observer.observe(loadMoreSentinel);
    return () => observer.disconnect();
  });

  function isAlreadyOwned(clipId: string): boolean {
    const clip = hub.clips.find((entry) => entry.id === clipId);
    if (!clip) {
      return false;
    }
    return getEffectiveAuthor(clip, organizer.author(clip.id)) === authorName;
  }

  function resolveCover(clipId: string): string {
    const custom = artwork.cover(clipId);
    if (custom) {
      return custom;
    }
    const clip = hub.clips.find((entry) => entry.id === clipId);
    if (!clip || !hasClipCover(clip)) {
      return '';
    }
    return clip.cover;
  }

  function togglePick(id: string) {
    if (isAlreadyOwned(id)) {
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

  function handleConfirm() {
    if (selectedIdsList.length === 0) {
      return;
    }
    organizer.setAuthor(selectedIdsList, authorName);
    onClose();
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      onClose();
    }
  }}
/>

<div
  class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-xs sm:p-5"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }}
>
  <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="author-pick-title"
    class="flex max-h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#141616] shadow-2xl"
  >
    <div class="flex items-center justify-between gap-3 border-b border-white/8 px-4 py-3.5 sm:px-6">
      <h2 id="author-pick-title" class="truncate text-base font-semibold text-white sm:text-lg">
        为「{authorName}」添加作品
      </h2>

      <div class="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onclick={() => {
            onClose();
            onImportNew();
          }}
          class="rounded-full border border-white/15 bg-white/8 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-white hover:text-black"
        >
          导入新作品
        </button>
        <button
          type="button"
          title="关闭"
          aria-label="关闭弹窗"
          onclick={onClose}
          class="flex size-8 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
        >
          <Icon icon={mdiClose} size="1.1rem" aria-hidden />
        </button>
      </div>
    </div>

    <div class="flex flex-col gap-2.5 border-b border-white/8 px-4 py-3 sm:px-6">
      <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div
          class="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-white/10 bg-[#0c0d0d] px-3 py-2 focus-within:border-white/45"
        >
          <Icon icon={mdiMagnify} size="1rem" class="shrink-0 text-zinc-400" aria-hidden />
          <input
            type="search"
            bind:value={searchQuery}
            placeholder="从普通库搜索标题、作者或标签…"
            aria-label="从普通库搜索作品"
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
          class="shrink-0 self-end rounded-full border border-white/12 bg-white/8 px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/15 disabled:opacity-40 sm:self-auto"
        >
          {allAvailableSelected ? '取消全选' : `全选可选 (${availableClips.length})`}
        </button>
      </div>

      <div class="flex scrollbar-hidden flex-nowrap items-center gap-1.5 overflow-x-auto">
        {#each sourceOptions as option (option)}
          <button
            type="button"
            title={getSourceLabel(option)}
            aria-label={getSourceLabel(option)}
            aria-pressed={sourceFilter === option}
            onclick={() => (sourceFilter = option)}
            class={[
              'inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs whitespace-nowrap transition',
              sourceFilter === option
                ? 'border-white bg-white font-semibold text-black'
                : 'border-white/10 bg-[#0c0d0d] text-zinc-300 hover:border-white/25 hover:text-white',
            ]}
          >
            {#if option === 'all'}
              <span>全部</span>
            {:else}
              <LibrarySourceIcon source={option} active={sourceFilter === option} class="size-3.5" />
            {/if}
          </button>
        {/each}
      </div>
    </div>

    <div bind:this={scrollContainer} class="immich-scrollbar min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
      {#if filteredClips.length === 0}
        <div class="flex flex-col items-center justify-center gap-2 py-12 text-center">
          <p class="text-sm font-medium text-zinc-300">未找到可归入的作品</p>
          {#if searchQuery || sourceFilter !== 'all'}
            <button
              type="button"
              onclick={() => {
                searchQuery = '';
                sourceFilter = 'all';
              }}
              class="rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-black"
            >
              重置筛选
            </button>
          {/if}
        </div>
      {:else}
        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {#each visibleClips as clip (clip.id)}
            <button
              type="button"
              disabled={getEffectiveAuthor(clip, organizer.author(clip.id)) === authorName}
              onclick={() => togglePick(clip.id)}
              aria-pressed={pickedIds.has(clip.id)}
              class={[
                'group relative flex flex-col overflow-hidden rounded-xl border p-1.5 text-left transition',
                getEffectiveAuthor(clip, organizer.author(clip.id)) === authorName
                  ? 'cursor-not-allowed border-white/6 bg-white/4 opacity-55'
                  : pickedIds.has(clip.id)
                    ? 'border-white bg-white/12'
                    : 'border-white/8 bg-[#0e0f0f] hover:border-white/25',
              ]}
            >
              <div class="relative aspect-video w-full overflow-hidden rounded-lg bg-zinc-900">
                {#if resolveCover(clip.id) && !coverFailedIds.has(clip.id)}
                  <img
                    src={resolveCover(clip.id)}
                    alt={clip.title}
                    loading="lazy"
                    decoding="async"
                    onerror={() => coverFailedIds.add(clip.id)}
                    class="size-full object-cover"
                  />
                {:else}
                  <div class={`flex size-full items-center justify-center p-2 text-center ${getCoverGradientClass(clip.source)}`}>
                    <span class="line-clamp-2 text-[11px]/snug font-semibold text-white/90">
                      {clip.title || '未命名视频'}
                    </span>
                  </div>
                {/if}

                {#if getEffectiveAuthor(clip, organizer.author(clip.id)) === authorName}
                  <span class="absolute top-1.5 left-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-zinc-200">
                    已在作者下
                  </span>
                {:else}
                  <span
                    class={[
                      'absolute top-1.5 left-1.5 flex size-5 items-center justify-center rounded-md border transition',
                      pickedIds.has(clip.id)
                        ? 'border-white bg-white text-black'
                        : 'border-white/70 bg-black/55 text-transparent',
                    ]}
                  >
                    <Icon icon={mdiCheck} size="0.8rem" aria-hidden />
                  </span>
                {/if}

                {#if clip.duration > 0}
                  <span class="absolute right-1.5 bottom-1.5 rounded bg-black/80 px-1 py-0.5 text-[10px] text-white tabular-nums">
                    {formatDuration(clip.duration)}
                  </span>
                {/if}
              </div>

              <div class="mt-1.5 min-w-0 px-0.5">
                <p class="line-clamp-2 text-xs/snug font-medium text-zinc-100">{clip.title || '未命名视频'}</p>
                <p class="mt-0.5 truncate text-[11px] text-zinc-400">
                  {getEffectiveAuthor(clip, organizer.author(clip.id)) || '未设置作者'}
                </p>
              </div>
            </button>
          {/each}
        </div>

        {#if hasMoreClips}
          <div bind:this={loadMoreSentinel} class="mt-4 flex justify-center">
            <button
              type="button"
              onclick={() => (visibleLimit += PICK_BATCH_SIZE)}
              class="rounded-full border border-white/12 bg-white/6 px-4 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/35 hover:text-white"
            >
              加载更多（已显示 {visibleClips.length} / {filteredClips.length}）
            </button>
          </div>
        {/if}
      {/if}
    </div>

    <div class="flex items-center justify-between gap-3 border-t border-white/8 px-4 py-3 sm:px-6">
      <span class="text-xs text-zinc-400 tabular-nums sm:text-sm">已选 {selectedIdsList.length} 个作品</span>
      <div class="flex items-center gap-2.5">
        <button
          type="button"
          onclick={onClose}
          class="rounded-full border border-white/12 bg-white/6 px-4 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/12 sm:text-sm"
        >
          取消
        </button>
        <button
          type="button"
          disabled={selectedIdsList.length === 0}
          onclick={handleConfirm}
          class="rounded-full bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
        >
          归入作者 ({selectedIdsList.length})
        </button>
      </div>
    </div>
  </div>
</div>
