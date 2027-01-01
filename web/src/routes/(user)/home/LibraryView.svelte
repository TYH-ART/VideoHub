<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiAlertCircleOutline,
    mdiCheck,
    mdiChevronDown,
    mdiHeart,
    mdiRefresh,
    mdiVideoOffOutline,
  } from '@mdi/js';
  import { SvelteSet } from 'svelte/reactivity';
  import ClipCard from './ClipCard.svelte';
  import LibraryAuthorPanel from './LibraryAuthorPanel.svelte';
  import LibraryHistoryPanel from './LibraryHistoryPanel.svelte';
  import LibraryListRow from './LibraryListRow.svelte';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import {
    SORT_OPTIONS,
    matchesClipQuery,
    sortClips,
    type PreferenceFilter,
    type SortOption,
    type SourceFilter,
    type ViewMode,
  } from './library-helpers.ts';
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  const BATCH_SIZE = 48;

  let preferenceFilter = $state<PreferenceFilter>('all');
  let sortBy = $state<SortOption>('newest');
  let viewMode = $state<ViewMode>('grid');
  let sortMenuOpen = $state(false);
  let isBatchMode = $state(false);
  let isApplyingBatch = $state(false);
  let visibleCount = $state(BATCH_SIZE);
  let loadMoreSentinel = $state<HTMLElement | undefined>(undefined);
  const selectedIds = new SvelteSet<string>();

  const hasOtherClips = $derived(hub.clips.some((clip) => clip.source === 'other'));

  const sourceOptions = $derived.by(() => {
    const base: Array<{ id: SourceFilter; label: string }> = [
      { id: 'all', label: '全部' },
      { id: 'bilibili', label: '哔哩哔哩' },
      { id: 'douyin', label: '抖音' },
      { id: 'youtube', label: 'YouTube' },
    ];
    if (hasOtherClips || hub.source === 'other') {
      base.push({ id: 'other', label: '其他' });
    }
    return base;
  });

  const activeSource = $derived<SourceFilter>(
    hub.source === 'bilibili' || hub.source === 'douyin' || hub.source === 'youtube' || hub.source === 'other'
      ? hub.source
      : 'all',
  );

  const filteredClips = $derived.by(() => {
    const matched = hub.clips.filter((clip) => {
      if (activeSource !== 'all' && clip.source !== activeSource) {
        return false;
      }
      if (preferenceFilter !== 'all' && String(hub.preference(clip)) !== preferenceFilter) {
        return false;
      }
      return matchesClipQuery(clip, hub.query);
    });
    return sortClips(matched, sortBy);
  });

  const currentSortLabel = $derived(SORT_OPTIONS.find((option) => option.id === sortBy)?.label ?? '最新收藏');

  const visibleClips = $derived(filteredClips.slice(0, visibleCount));
  const hasMore = $derived(visibleCount < filteredClips.length);

  const selectedClips = $derived(filteredClips.filter((clip) => selectedIds.has(clip.id)));
  const selectedCount = $derived(selectedClips.length);
  const allFilteredSelected = $derived(filteredClips.length > 0 && selectedCount === filteredClips.length);
  const hasActiveFilters = $derived(activeSource !== 'all' || preferenceFilter !== 'all' || Boolean(hub.query.trim()));

  $effect(() => {
    void activeSource;
    void preferenceFilter;
    void hub.query;
    void sortBy;
    void viewMode;
    visibleCount = BATCH_SIZE;
  });

  function loadMore() {
    if (visibleCount >= filteredClips.length) {
      return;
    }
    visibleCount = Math.min(filteredClips.length, visibleCount + BATCH_SIZE);
  }

  $effect(() => {
    const sentinel = loadMoreSentinel;
    if (!sentinel || !hasMore || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMore();
        }
      },
      { rootMargin: '320px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  });

  function selectSource(source: SourceFilter) {
    void hub.navigate('library', source);
  }

  function enterBatchMode() {
    selectedIds.clear();
    isBatchMode = true;
  }

  function exitBatchMode() {
    selectedIds.clear();
    isBatchMode = false;
  }

  function toggleClipSelection(id: string) {
    if (selectedIds.has(id)) {
      selectedIds.delete(id);
    } else {
      selectedIds.add(id);
    }
  }

  function toggleSelectAllFiltered() {
    if (allFilteredSelected) {
      for (const clip of filteredClips) {
        selectedIds.delete(clip.id);
      }
    } else {
      for (const clip of filteredClips) {
        selectedIds.add(clip.id);
      }
    }
  }

  async function applyBatchPreference(level: number) {
    if (isApplyingBatch || selectedClips.length === 0) {
      return;
    }
    isApplyingBatch = true;
    try {
      for (const clip of selectedClips) {
        await Promise.resolve(hub.setPreference(clip, level));
      }
      selectedIds.clear();
    } finally {
      isApplyingBatch = false;
    }
  }

  function resetAllFilters() {
    preferenceFilter = 'all';
    hub.query = '';
    if (activeSource !== 'all') {
      void hub.navigate('library', 'all');
    }
  }
</script>

<svelte:window
  onclick={() => {
    sortMenuOpen = false;
  }}
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      sortMenuOpen = false;
    }
  }}
/>

{#if hub.view === 'history'}
  <LibraryHistoryPanel {hub} />
{:else if hub.view === 'author'}
  <LibraryAuthorPanel {hub} />
{:else}
  <section class="mx-auto flex w-full max-w-[1440px] min-w-0 flex-col gap-3 px-2.5 py-3 sm:gap-5 sm:px-6 sm:py-6 lg:px-8">
    <div class="flex items-center justify-between gap-3">
      <h1 class="text-xl font-bold tracking-tight text-white sm:text-3xl">视频库</h1>

      {#if isBatchMode}
        <button
          type="button"
          onclick={exitBatchMode}
          class="rounded-full border border-[#8ce9c7]/50 bg-[#8ce9c7]/16 px-3.5 py-1 text-xs font-medium text-[#8ce9c7] transition hover:bg-[#8ce9c7]/24 sm:px-4 sm:py-1.5 sm:text-sm"
        >
          完成
        </button>
      {:else}
        <button
          type="button"
          onclick={enterBatchMode}
          class="rounded-full px-2.5 py-1 text-xs font-medium text-zinc-300 transition hover:bg-white/8 hover:text-white sm:px-3 sm:py-1.5 sm:text-sm"
        >
          管理
        </button>
      {/if}
    </div>

    <div class="flex min-w-0 flex-col gap-2 sm:gap-3">
      <div class="flex min-w-0 items-center gap-2 sm:gap-2.5">
        <span class="hidden w-12 shrink-0 text-sm font-medium text-zinc-400 sm:inline">来源：</span>
        <div
          class="flex min-w-0 flex-1 scrollbar-hidden flex-nowrap items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:gap-2 sm:overflow-visible"
          role="group"
          aria-label="来源筛选"
        >
          {#each sourceOptions as option (option.id)}
            <button
              type="button"
              aria-pressed={activeSource === option.id}
              onclick={() => selectSource(option.id)}
              class={[
                'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs whitespace-nowrap transition sm:gap-1.5 sm:px-4 sm:py-1.5 sm:text-sm',
                activeSource === option.id
                  ? 'border-[#8ce9c7] bg-[#8ce9c7] font-semibold text-[#091310]'
                  : 'border-white/10 bg-[#141717] font-medium text-zinc-200 hover:border-white/25 hover:bg-[#1c2020] hover:text-white',
              ]}
            >
              {#if option.id !== 'all'}
                <LibrarySourceIcon source={option.id} active={activeSource === option.id} class="size-3.5 sm:size-4" />
              {/if}
              <span>{option.label}</span>
            </button>
          {/each}
        </div>
      </div>

      <div class="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <div class="flex min-w-0 items-center gap-2 sm:gap-2.5">
          <span class="hidden w-12 shrink-0 text-sm font-medium text-zinc-400 sm:inline">喜好：</span>
          <div
            class="flex min-w-0 flex-1 scrollbar-hidden flex-nowrap items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:gap-2 sm:overflow-visible"
            role="group"
            aria-label="喜好筛选"
          >
            <button
              type="button"
              aria-pressed={preferenceFilter === 'all'}
              onclick={() => (preferenceFilter = 'all')}
              class={[
                'shrink-0 rounded-full border px-2.5 py-1 text-xs whitespace-nowrap transition sm:px-4 sm:py-1.5 sm:text-sm',
                preferenceFilter === 'all'
                  ? 'border-[#8ce9c7] bg-[#8ce9c7] font-semibold text-[#091310]'
                  : 'border-white/10 bg-[#141717] font-medium text-zinc-200 hover:border-white/25 hover:bg-[#1c2020] hover:text-white',
              ]}
            >
              全部
            </button>

            <button
              type="button"
              aria-pressed={preferenceFilter === '1'}
              onclick={() => (preferenceFilter = preferenceFilter === '1' ? 'all' : '1')}
              class={[
                'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition sm:gap-1.5 sm:px-4 sm:py-1.5 sm:text-sm',
                preferenceFilter === '1'
                  ? 'border-rose-500/65 bg-rose-500/16 text-rose-200'
                  : 'border-white/10 bg-[#141717] text-zinc-200 hover:border-white/25 hover:bg-[#1c2020] hover:text-white',
              ]}
            >
              <Icon icon={mdiHeart} size="0.9rem" class="text-rose-500" aria-hidden />
              <span>喜欢</span>
            </button>

            <button
              type="button"
              aria-pressed={preferenceFilter === '2'}
              onclick={() => (preferenceFilter = preferenceFilter === '2' ? 'all' : '2')}
              class={[
                'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition sm:gap-1.5 sm:px-4 sm:py-1.5 sm:text-sm',
                preferenceFilter === '2'
                  ? 'border-amber-400/65 bg-amber-400/14 text-amber-200'
                  : 'border-white/10 bg-[#141717] text-zinc-200 hover:border-white/25 hover:bg-[#1c2020] hover:text-white',
              ]}
            >
              <svg class="size-3.5 text-amber-400 sm:size-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5-4.8-4.6 6.6-.9L12 2.5Z" />
              </svg>
              <span>特别喜欢</span>
            </button>

            <button
              type="button"
              aria-pressed={preferenceFilter === '0'}
              onclick={() => (preferenceFilter = preferenceFilter === '0' ? 'all' : '0')}
              class={[
                'shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition sm:px-4 sm:py-1.5 sm:text-sm',
                preferenceFilter === '0'
                  ? 'border-white/40 bg-white/14 text-white'
                  : 'border-white/10 bg-[#141717] text-zinc-200 hover:border-white/25 hover:bg-[#1c2020] hover:text-white',
              ]}
            >
              未标记
            </button>
          </div>
        </div>

        <div class="flex shrink-0 items-center justify-end gap-2 sm:ml-auto sm:gap-3">
          <div class="relative">
            <button
              type="button"
              aria-expanded={sortMenuOpen}
              aria-haspopup="listbox"
              onclick={(event) => {
                event.stopPropagation();
                sortMenuOpen = !sortMenuOpen;
              }}
              class="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-zinc-300 transition hover:bg-white/8 hover:text-white sm:text-sm"
            >
              <span>{currentSortLabel}</span>
              <Icon
                icon={mdiChevronDown}
                size="1rem"
                class={sortMenuOpen ? 'rotate-180 transition-transform' : 'transition-transform'}
                aria-hidden
              />
            </button>

            {#if sortMenuOpen}
              <div
                role="listbox"
                aria-label="视频排序方式"
                class="absolute right-0 z-30 mt-2 w-36 overflow-hidden rounded-2xl border border-white/12 bg-[#161919] p-1.5 shadow-2xl"
              >
                {#each SORT_OPTIONS as option (option.id)}
                  <button
                    type="button"
                    role="option"
                    aria-selected={sortBy === option.id}
                    onclick={(event) => {
                      event.stopPropagation();
                      sortBy = option.id;
                      sortMenuOpen = false;
                    }}
                    class={[
                      'flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition',
                      sortBy === option.id ? 'bg-[#8ce9c7]/18 text-[#8ce9c7]' : 'text-zinc-200 hover:bg-white/8',
                    ]}
                  >
                    <span>{option.label}</span>
                    {#if sortBy === option.id}
                      <Icon icon={mdiCheck} size="0.9rem" class="text-[#8ce9c7]" aria-hidden />
                    {/if}
                  </button>
                {/each}
              </div>
            {/if}
          </div>

          <div class="h-4 w-px bg-white/15" aria-hidden="true"></div>

          <div class="flex items-center gap-1 rounded-xl bg-[#141717] p-1">
            <button
              type="button"
              aria-label="网格视图"
              aria-pressed={viewMode === 'grid'}
              onclick={() => (viewMode = 'grid')}
              class={[
                'flex size-8 items-center justify-center rounded-lg transition',
                viewMode === 'grid' ? 'bg-[#8ce9c7] text-[#091310]' : 'text-zinc-400 hover:text-white',
              ]}
            >
              <svg class="size-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="3" y="3" width="8" height="8" rx="2" />
                <rect x="13" y="3" width="8" height="8" rx="2" />
                <rect x="3" y="13" width="8" height="8" rx="2" />
                <rect x="13" y="13" width="8" height="8" rx="2" />
              </svg>
            </button>

            <button
              type="button"
              aria-label="列表视图"
              aria-pressed={viewMode === 'list'}
              onclick={() => (viewMode = 'list')}
              class={[
                'flex size-8 items-center justify-center rounded-lg transition',
                viewMode === 'list' ? 'bg-[#8ce9c7] text-[#091310]' : 'text-zinc-400 hover:text-white',
              ]}
            >
              <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path stroke-linecap="round" d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>

    {#if hub.query.trim()}
      <div
        class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#8ce9c7]/25 bg-[#111715] px-4 py-2.5 text-xs text-zinc-300 sm:text-sm"
      >
        <span>
          搜索：<strong class="font-medium text-[#8ce9c7]">「{hub.query}」</strong> · 共 {filteredClips.length} 条匹配
        </span>
        <button
          type="button"
          onclick={() => (hub.query = '')}
          class="rounded-full border border-white/15 bg-white/8 px-3 py-1 text-xs font-medium text-white transition hover:bg-white/16"
        >
          清除搜索
        </button>
      </div>
    {/if}

    {#if isBatchMode}
      <div
        class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#8ce9c7]/30 bg-[#111715] px-4 py-3"
      >
        <div class="flex flex-wrap items-center gap-2.5">
          <span class="text-xs font-semibold text-[#8ce9c7] tabular-nums sm:text-sm">
            已选 {selectedCount} / {filteredClips.length} 项
          </span>
          <button
            type="button"
            disabled={filteredClips.length === 0 || isApplyingBatch}
            onclick={toggleSelectAllFiltered}
            class="rounded-full border border-white/12 bg-white/6 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:bg-white/12 disabled:opacity-40"
          >
            {allFilteredSelected ? '取消全选' : '全选当前'}
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={selectedCount === 0 || isApplyingBatch}
            onclick={() => void applyBatchPreference(1)}
            class="inline-flex items-center gap-1.5 rounded-full border border-rose-500/45 bg-rose-500/14 px-3 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/24 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Icon icon={mdiHeart} size="0.9rem" class="text-rose-400" aria-hidden />
            <span>设为喜欢</span>
          </button>

          <button
            type="button"
            disabled={selectedCount === 0 || isApplyingBatch}
            onclick={() => void applyBatchPreference(2)}
            class="inline-flex items-center gap-1.5 rounded-full border border-amber-400/45 bg-amber-400/14 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-400/24 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg class="size-3.5 text-amber-400" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5-4.8-4.6 6.6-.9L12 2.5Z" />
            </svg>
            <span>设为特别喜欢</span>
          </button>

          <button
            type="button"
            disabled={selectedCount === 0 || isApplyingBatch}
            onclick={() => void applyBatchPreference(0)}
            class="rounded-full border border-white/15 bg-white/8 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/16 disabled:cursor-not-allowed disabled:opacity-40"
          >
            取消标记
          </button>
        </div>
      </div>
    {/if}

    {#if hub.loading && hub.clips.length === 0}
      <div class="grid grid-cols-2 gap-2.5 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4">
        {#each [0, 1, 2, 3, 4, 5, 6, 7] as skeletonId (skeletonId)}
          <div class="flex flex-col gap-2">
            <div class="aspect-video w-full animate-pulse rounded-xl bg-[#161919] sm:rounded-2xl"></div>
            <div class="flex items-center gap-2">
              <div class="size-7 shrink-0 animate-pulse rounded-full bg-[#161919] sm:size-8"></div>
              <div class="flex flex-1 flex-col gap-1.5">
                <div class="h-3 w-4/5 animate-pulse rounded bg-[#161919] sm:h-3.5"></div>
                <div class="h-2.5 w-1/2 animate-pulse rounded bg-[#141717] sm:h-3"></div>
              </div>
            </div>
          </div>
        {/each}
      </div>
    {:else if hub.error && hub.clips.length === 0}
      <div
        class="flex flex-col items-center justify-center gap-4 rounded-3xl border border-rose-500/25 bg-[#141213] px-6 py-16 text-center"
      >
        <div class="flex size-12 items-center justify-center rounded-full bg-rose-500/18 text-rose-300">
          <Icon icon={mdiAlertCircleOutline} size="1.5rem" aria-hidden />
        </div>
        <div class="space-y-1">
          <h2 class="text-base font-semibold text-white">视频库加载失败</h2>
          <p class="text-sm text-zinc-400">{hub.error}</p>
        </div>
        <button
          type="button"
          onclick={() => void hub.load()}
          class="inline-flex items-center gap-1.5 rounded-full bg-[#8ce9c7] px-4 py-2 text-xs font-semibold text-[#091310] transition hover:bg-[#a3f0d4]"
        >
          <Icon icon={mdiRefresh} size="1rem" aria-hidden />
          <span>重试</span>
        </button>
      </div>
    {:else if filteredClips.length === 0}
      <div
        class="flex flex-col items-center justify-center gap-4 rounded-3xl border border-white/8 bg-[#111313] px-6 py-16 text-center"
      >
        <div class="flex size-14 items-center justify-center rounded-full border border-white/10 bg-[#171a1a] text-zinc-400">
          <Icon icon={mdiVideoOffOutline} size="1.6rem" aria-hidden />
        </div>
        <div class="space-y-1">
          <h2 class="text-base font-semibold text-white">暂无符合条件的视频</h2>
          <p class="text-sm text-zinc-400">
            {hasActiveFilters ? '尝试切换来源、喜好分级或清除搜索词。' : '当前视频库中还没有可展示的视频。'}
          </p>
        </div>
        {#if hasActiveFilters}
          <button
            type="button"
            onclick={resetAllFilters}
            class="rounded-full bg-[#8ce9c7] px-4 py-2 text-xs font-semibold text-[#091310] transition hover:bg-[#a3f0d4]"
          >
            重置全部筛选
          </button>
        {/if}
      </div>
    {:else if viewMode === 'grid'}
      <div class="grid grid-cols-2 gap-2.5 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4">
        {#each visibleClips as clip (clip.id)}
          {#if isBatchMode}
            <div class="relative rounded-2xl">
              <ClipCard {hub} {clip} />
              <button
                type="button"
                aria-label={selectedIds.has(clip.id) ? `取消选择 ${clip.title}` : `选择 ${clip.title}`}
                aria-pressed={selectedIds.has(clip.id)}
                onclick={() => toggleClipSelection(clip.id)}
                class={[
                  'absolute inset-0 z-20 flex items-start justify-start rounded-2xl p-2 transition focus-visible:ring-2 focus-visible:ring-[#8ce9c7] focus-visible:outline-none sm:p-3',
                  selectedIds.has(clip.id)
                    ? 'bg-[#8ce9c7]/10 ring-2 ring-[#8ce9c7]'
                    : 'bg-black/25 ring-1 ring-white/15 hover:bg-black/10 hover:ring-white/35',
                ]}
              >
                <span
                  class={[
                    'flex size-6 items-center justify-center rounded-full border transition',
                    selectedIds.has(clip.id)
                      ? 'border-[#8ce9c7] bg-[#8ce9c7] text-[#091310] shadow-md'
                      : 'border-white/55 bg-black/60 text-transparent',
                  ]}
                >
                  <Icon icon={mdiCheck} size="0.9rem" aria-hidden />
                </span>
              </button>
            </div>
          {:else}
            <ClipCard {hub} {clip} />
          {/if}
        {/each}
      </div>
    {:else}
      <div class="flex flex-col gap-2.5">
        {#each visibleClips as clip (clip.id)}
          <LibraryListRow
            {hub}
            {clip}
            historyEntry={hub.history[clip.id]}
            selectable={isBatchMode}
            selected={selectedIds.has(clip.id)}
            onToggleSelect={() => toggleClipSelection(clip.id)}
          />
        {/each}
      </div>
    {/if}

    {#if hasMore && filteredClips.length > 0}
      <div bind:this={loadMoreSentinel} class="flex flex-col items-center justify-center gap-2 pt-4 pb-2">
        <button
          type="button"
          onclick={loadMore}
          class="inline-flex items-center gap-2 rounded-full border border-white/12 bg-[#141717] px-5 py-2 text-xs font-medium text-zinc-200 transition hover:border-[#8ce9c7]/50 hover:bg-[#1c2020] hover:text-white sm:text-sm"
        >
          <span>加载更多</span>
          <span class="text-zinc-400 tabular-nums">({visibleClips.length} / {filteredClips.length})</span>
        </button>
      </div>
    {/if}
  </section>
{/if}
