<script lang="ts">
  import { Route } from '#lib/route.ts';
  import { Icon } from '@immich/ui';
  import {
    mdiAlertCircleOutline,
    mdiBookmark,
    mdiBookmarkOutline,
    mdiCheck,
    mdiChevronDown,
    mdiHeart,
    mdiHeartOutline,
    mdiPlaylistPlay,
    mdiRefresh,
    mdiVideoOffOutline,
  } from '@mdi/js';
  import { SvelteSet } from 'svelte/reactivity';
  import { goto } from '$app/navigation';
  import ClipCard from './ClipCard.svelte';
  import LibraryAuthorPanel from './LibraryAuthorPanel.svelte';
  import LibraryHistoryPanel from './LibraryHistoryPanel.svelte';
  import LibraryListRow from './LibraryListRow.svelte';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import { display } from './display.svelte.ts';
  import {
    SORT_OPTIONS,
    getResponsiveGridVars,
    getSourceLabel,
    matchesClipQuery,
    sortClips,
    type PlatformRecordFilter,
    type PreferenceFilter,
    type SortOption,
    type SourceFilter,
    type ViewMode,
  } from './library-helpers.ts';
  import type { HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  type FilterDropdownKind = 'source' | 'platform' | 'preference' | 'sort';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  let preferenceFilter = $state<PreferenceFilter>('all');
  let platformFilter = $state<PlatformRecordFilter>('all');
  let sortBy = $state<SortOption>('newest');
  let viewMode = $state<ViewMode>('grid');
  let openDropdown = $state<FilterDropdownKind | null>(null);
  let dropdownPosition = $state<{ left: number; top: number }>({ left: 12, top: 64 });
  let isBatchMode = $state(false);
  let isApplyingBatch = $state(false);
  let visibleCount = $state(Math.max(24, display.batch || 72));
  let loadMoreSentinel = $state<HTMLElement | undefined>(undefined);
  const selectedIds = new SvelteSet<string>();

  const batchSize = $derived(Math.max(24, display.batch || 72));
  const gridVars = $derived(getResponsiveGridVars((base) => display.columns(base), display.density));
  const hasOtherClips = $derived(hub.clips.some((clip) => !organizer.hidden(clip.id) && clip.source === 'other'));

  const sourceOptions = $derived.by(() => {
    const base: Array<{ id: SourceFilter; label: string }> = [
      { id: 'all', label: '全部来源' },
      { id: 'bilibili', label: '哔哩哔哩' },
      { id: 'douyin', label: '抖音' },
      { id: 'youtube', label: 'YouTube' },
    ];
    for (const id of ['x', 'instagram'] as const) {
      if (hub.source === id || hub.clips.some((clip) => clip.source === id))
        base.push({ id, label: getSourceLabel(id) });
    }
    if (hasOtherClips || hub.source === 'other') {
      base.push({ id: 'other', label: '其他' });
    }
    return base;
  });

  const activeSource = $derived<SourceFilter>(sourceOptions.find((option) => option.id === hub.source)?.id ?? 'all');
  const isPlatformHome = $derived(hub.view === 'home' && hub.source !== 'all');
  const activePlatformLabel = $derived(getSourceLabel(hub.source));
  const isPortraitPlatform = $derived(isPlatformHome && (hub.source === 'douyin' || hub.source === 'instagram'));
  const showPlatformFilter = $derived(activeSource === 'bilibili' || activeSource === 'douyin');
  const usePlatformFilter = $derived(isPlatformHome || showPlatformFilter);

  const activeGridVars = $derived.by(() => {
    if (!isPortraitPlatform) {
      return gridVars;
    }
    const mobile = 2;
    const sm = Math.max(3, Math.min(5, Math.round(display.columns(3))));
    const lg = Math.max(3, Math.min(6, Math.round(display.columns(4))));
    const xl = Math.max(3, Math.min(8, Math.round(display.columns(5))));
    return { mobile, sm, lg, xl };
  });

  $effect(() => {
    if (!usePlatformFilter && platformFilter !== 'all') {
      platformFilter = 'all';
    }
    if ((!showPlatformFilter || isPlatformHome) && openDropdown === 'platform') {
      openDropdown = null;
    }
    if (isPlatformHome && openDropdown === 'source') {
      openDropdown = null;
    }
  });

  $effect(() => {
    void hub.source;
    if (isPlatformHome) {
      platformFilter = 'all';
    }
  });

  const platformBaseClips = $derived.by(() => {
    if (!isPlatformHome) {
      return [];
    }
    return hub.clips.filter((clip) => {
      if (organizer.hidden(clip.id)) {
        return false;
      }
      if (clip.source !== hub.source) {
        return false;
      }
      if (preferenceFilter !== 'all' && String(hub.preference(clip)) !== preferenceFilter) {
        return false;
      }
      return matchesClipQuery(clip, hub.query, organizer.author(clip.id));
    });
  });

  const platformAllCount = $derived(platformBaseClips.length);
  const platformLikedCount = $derived(platformBaseClips.filter((clip) => hub.platformLiked(clip)).length);
  const platformSavedCount = $derived(platformBaseClips.filter((clip) => hub.platformSaved(clip)).length);

  const filteredClips = $derived.by(() => {
    const matched = isPlatformHome
      ? platformBaseClips.filter((clip) => {
          if (platformFilter === 'liked') {
            return hub.platformLiked(clip);
          }
          if (platformFilter === 'saved') {
            return hub.platformSaved(clip);
          }
          return true;
        })
      : hub.clips.filter((clip) => {
          if (organizer.hidden(clip.id)) {
            return false;
          }
          if (activeSource !== 'all' && clip.source !== activeSource) {
            return false;
          }
          if (showPlatformFilter) {
            if (platformFilter === 'liked' && !hub.platformLiked(clip)) {
              return false;
            }
            if (platformFilter === 'saved' && !hub.platformSaved(clip)) {
              return false;
            }
          }
          if (preferenceFilter !== 'all' && String(hub.preference(clip)) !== preferenceFilter) {
            return false;
          }
          return matchesClipQuery(clip, hub.query, organizer.author(clip.id));
        });
    return sortClips(matched, sortBy);
  });

  const currentSortLabel = $derived(SORT_OPTIONS.find((option) => option.id === sortBy)?.label ?? '最新入库');
  const currentSourceTitle = $derived(activeSource === 'all' ? '来源筛选' : getSourceLabel(activeSource));
  const currentPlatformLabel = $derived(
    platformFilter === 'liked' ? '平台点赞' : platformFilter === 'saved' ? '平台收藏' : '平台记录',
  );
  const currentPreferenceLabel = $derived(
    preferenceFilter === '1'
      ? '喜欢'
      : preferenceFilter === '2'
        ? '特别喜欢'
        : preferenceFilter === '0'
          ? '未标记'
          : '喜好',
  );

  const visibleClips = $derived(filteredClips.slice(0, visibleCount));
  const hasMore = $derived(visibleCount < filteredClips.length);

  const selectedClips = $derived(filteredClips.filter((clip) => selectedIds.has(clip.id)));
  const selectedCount = $derived(selectedClips.length);
  const allFilteredSelected = $derived(filteredClips.length > 0 && selectedCount === filteredClips.length);
  const hasActiveFilters = $derived(
    (!isPlatformHome && activeSource !== 'all') ||
      (usePlatformFilter && platformFilter !== 'all') ||
      preferenceFilter !== 'all' ||
      Boolean(hub.query.trim()),
  );

  $effect(() => {
    void isPlatformHome;
    void hub.source;
    void activeSource;
    void platformFilter;
    void preferenceFilter;
    void hub.query;
    void sortBy;
    void viewMode;
    void batchSize;
    visibleCount = batchSize;
  });

  function loadMore() {
    if (visibleCount >= filteredClips.length) {
      return;
    }
    visibleCount = Math.min(filteredClips.length, visibleCount + batchSize);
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

  function toggleDropdownMenu(kind: FilterDropdownKind, event: MouseEvent) {
    event.stopPropagation();
    if (openDropdown === kind) {
      openDropdown = null;
      return;
    }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const menuWidth = 160;
    const maxLeft = typeof window !== 'undefined' ? Math.max(8, window.innerWidth - menuWidth - 10) : rect.left;
    const preferredLeft = kind === 'sort' ? rect.right - menuWidth : rect.left;
    dropdownPosition = {
      left: Math.max(8, Math.min(preferredLeft, maxLeft)),
      top: rect.bottom + 6,
    };
    openDropdown = kind;
  }

  function selectSource(source: SourceFilter) {
    openDropdown = null;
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

  function openOrganizerBatch(action: 'author' | 'remove' | 'album') {
    if (selectedClips.length === 0) {
      return;
    }
    organizer.open(selectedClips, action);
  }

  function resetAllFilters() {
    preferenceFilter = 'all';
    platformFilter = 'all';
    hub.query = '';
    if (!isPlatformHome && activeSource !== 'all') {
      void hub.navigate('library', 'all');
    }
  }
</script>

<svelte:window
  onclick={() => {
    openDropdown = null;
  }}
  onscroll={() => {
    openDropdown = null;
  }}
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      openDropdown = null;
    }
  }}
/>

{#if hub.view === 'history'}
  <LibraryHistoryPanel {hub} />
{:else if hub.view === 'author'}
  <LibraryAuthorPanel {hub} />
{:else}
  <section
    aria-label={isPlatformHome ? activePlatformLabel : undefined}
    class="flex w-full min-w-0 flex-col gap-3 py-2 sm:gap-4"
  >
    <div
      class={[
        'flex min-w-0 items-center gap-1.5 py-0.5 sm:gap-2',
        isPlatformHome ? 'flex-wrap' : 'scrollbar-hidden flex-nowrap overflow-x-auto',
      ]}
    >
      {#if isPlatformHome}
        <div
          role="tablist"
          aria-label={`${activePlatformLabel}分类筛选`}
          class="flex flex-wrap items-center gap-1.5 sm:gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={platformFilter === 'all'}
            onclick={() => {
              platformFilter = 'all';
            }}
            class={[
              'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs whitespace-nowrap transition sm:px-3.5 sm:py-1.5 sm:text-sm',
              platformFilter === 'all'
                ? 'border-white bg-white font-semibold text-black'
                : 'border-white/10 bg-[#141717] font-medium text-zinc-200 hover:border-white/25 hover:text-white',
            ]}
          >
            <span>全部</span>
            <span
              class={[
                'rounded-full px-1.5 text-[11px]/4 tabular-nums',
                platformFilter === 'all' ? 'bg-black/15 text-black' : 'bg-white/10 text-zinc-400',
              ]}
            >
              {platformAllCount}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={platformFilter === 'liked'}
            title="包含平台导入点赞与本地点赞标记"
            onclick={() => {
              platformFilter = 'liked';
            }}
            class={[
              'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs whitespace-nowrap transition sm:px-3.5 sm:py-1.5 sm:text-sm',
              platformFilter === 'liked'
                ? 'border-white bg-white font-semibold text-black'
                : 'border-white/10 bg-[#141717] font-medium text-zinc-200 hover:border-white/25 hover:text-white',
            ]}
          >
            <Icon
              icon={platformFilter === 'liked' ? mdiHeart : mdiHeartOutline}
              size="0.95rem"
              class={platformFilter === 'liked' ? 'text-black' : 'text-zinc-300'}
              aria-hidden
            />
            <span>点赞</span>
            <span
              class={[
                'rounded-full px-1.5 text-[11px]/4 tabular-nums',
                platformFilter === 'liked' ? 'bg-black/15 text-black' : 'bg-white/10 text-zinc-400',
              ]}
            >
              {platformLikedCount}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={platformFilter === 'saved'}
            title="包含平台导入收藏与本地默认收藏"
            onclick={() => {
              platformFilter = 'saved';
            }}
            class={[
              'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs whitespace-nowrap transition sm:px-3.5 sm:py-1.5 sm:text-sm',
              platformFilter === 'saved'
                ? 'border-white bg-white font-semibold text-black'
                : 'border-white/10 bg-[#141717] font-medium text-zinc-200 hover:border-white/25 hover:text-white',
            ]}
          >
            <Icon
              icon={platformFilter === 'saved' ? mdiBookmark : mdiBookmarkOutline}
              size="0.95rem"
              class={platformFilter === 'saved' ? 'text-black' : 'text-zinc-300'}
              aria-hidden
            />
            <span>收藏</span>
            <span
              class={[
                'rounded-full px-1.5 text-[11px]/4 tabular-nums',
                platformFilter === 'saved' ? 'bg-black/15 text-black' : 'bg-white/10 text-zinc-400',
              ]}
            >
              {platformSavedCount}
            </span>
          </button>
        </div>

        {#if hub.source === 'douyin' && filteredClips.length > 0}
          <a
            href={Route.videohub()}
            onclick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              void goto(Route.videohub(), { state: { hubBack: true } });
            }}
            class="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-[#141717] px-2.5 py-1 text-xs font-medium whitespace-nowrap text-zinc-200 transition hover:border-white/25 hover:text-white sm:px-3.5 sm:py-1.5 sm:text-sm"
          >
            <Icon icon={mdiPlaylistPlay} size="1rem" aria-hidden />
            <span>连续播放</span>
          </a>
        {/if}
      {:else}
        <button
          type="button"
          title={currentSourceTitle}
          aria-label={currentSourceTitle}
          aria-expanded={openDropdown === 'source'}
          aria-haspopup="listbox"
          onclick={(event) => toggleDropdownMenu('source', event)}
          class={[
            'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs whitespace-nowrap transition sm:px-3.5 sm:py-1.5 sm:text-sm',
            activeSource !== 'all'
              ? 'border-white bg-white font-semibold text-black'
              : 'border-white/10 bg-[#141717] font-medium text-zinc-200 hover:border-white/25 hover:text-white',
          ]}
        >
          {#if activeSource !== 'all'}
            <LibrarySourceIcon source={activeSource} active class="size-3.5 sm:size-4" />
          {:else}
            <span>来源</span>
          {/if}
          <Icon icon={mdiChevronDown} size="0.95rem" aria-hidden />
        </button>

        {#if showPlatformFilter}
          <button
            type="button"
            aria-expanded={openDropdown === 'platform'}
            aria-haspopup="listbox"
            onclick={(event) => toggleDropdownMenu('platform', event)}
            class={[
              'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs whitespace-nowrap transition sm:px-3.5 sm:py-1.5 sm:text-sm',
              platformFilter !== 'all'
                ? 'border-white bg-white font-semibold text-black'
                : 'border-white/10 bg-[#141717] font-medium text-zinc-200 hover:border-white/25 hover:text-white',
            ]}
          >
            <span>{currentPlatformLabel}</span>
            <Icon icon={mdiChevronDown} size="0.95rem" aria-hidden />
          </button>
        {/if}
      {/if}

      <button
        type="button"
        aria-expanded={openDropdown === 'preference'}
        aria-haspopup="listbox"
        onclick={(event) => toggleDropdownMenu('preference', event)}
        class={[
          'inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition sm:px-3.5 sm:py-1.5 sm:text-sm',
          preferenceFilter !== 'all'
            ? 'border-white bg-white font-semibold text-black'
            : 'border-white/10 bg-[#141717] text-zinc-200 hover:border-white/25 hover:text-white',
        ]}
      >
        {#if preferenceFilter === '1'}
          <Icon icon={mdiHeart} size="0.85rem" class="text-rose-500" aria-hidden />
        {:else if preferenceFilter === '2'}
          <svg class="size-3.5 text-amber-500" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5-4.8-4.6 6.6-.9L12 2.5Z" />
          </svg>
        {/if}
        <span>{currentPreferenceLabel}</span>
        <Icon icon={mdiChevronDown} size="0.95rem" aria-hidden />
      </button>

      <div class={['ml-auto flex items-center gap-1.5 sm:gap-2', isPlatformHome ? 'flex-wrap' : 'shrink-0']}>
        <button
          type="button"
          aria-expanded={openDropdown === 'sort'}
          aria-haspopup="listbox"
          onclick={(event) => toggleDropdownMenu('sort', event)}
          class="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-[#141717] px-2.5 py-1 text-xs font-medium whitespace-nowrap text-zinc-200 transition hover:border-white/25 hover:text-white sm:px-3 sm:py-1.5 sm:text-sm"
        >
          <span>{currentSortLabel}</span>
          <Icon icon={mdiChevronDown} size="0.95rem" aria-hidden />
        </button>

        <button
          type="button"
          onclick={isBatchMode ? exitBatchMode : enterBatchMode}
          class={[
            'shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition sm:px-3.5 sm:py-1.5 sm:text-sm',
            isBatchMode
              ? 'border-white bg-white font-semibold text-black'
              : 'border-white/10 bg-[#141717] text-zinc-300 hover:border-white/25 hover:text-white',
          ]}
        >
          {isBatchMode ? '完成' : '管理'}
        </button>

        <button
          type="button"
          title="回收站"
          aria-label="回收站"
          onclick={() => void hub.navigate('trash')}
          class="flex size-7.5 shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#141717] text-zinc-300 transition hover:border-white/25 hover:text-white sm:size-8"
        >
          <svg
            class="size-3.5 sm:size-4"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.9"
            aria-hidden="true"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"
            />
          </svg>
        </button>

        <div class="flex shrink-0 items-center gap-0.5 rounded-full border border-white/10 bg-[#141717] p-0.5">
          <button
            type="button"
            title="网格视图"
            aria-label="网格视图"
            aria-pressed={viewMode === 'grid'}
            onclick={() => (viewMode = 'grid')}
            class={[
              'flex size-7 items-center justify-center rounded-full transition sm:size-7.5',
              viewMode === 'grid' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white',
            ]}
          >
            <svg class="size-3.5 sm:size-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <rect x="3" y="3" width="8" height="8" rx="2" />
              <rect x="13" y="3" width="8" height="8" rx="2" />
              <rect x="3" y="13" width="8" height="8" rx="2" />
              <rect x="13" y="13" width="8" height="8" rx="2" />
            </svg>
          </button>

          <button
            type="button"
            title="列表视图"
            aria-label="列表视图"
            aria-pressed={viewMode === 'list'}
            onclick={() => (viewMode = 'list')}
            class={[
              'flex size-7 items-center justify-center rounded-full transition sm:size-7.5',
              viewMode === 'list' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white',
            ]}
          >
            <svg
              class="size-3.5 sm:size-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              aria-hidden="true"
            >
              <path stroke-linecap="round" d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
            </svg>
          </button>
        </div>
      </div>
    </div>

    {#if hub.query.trim()}
      <div
        class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/15 bg-zinc-900/90 px-4 py-2 text-xs text-zinc-300 sm:text-sm"
      >
        <span>
          搜索：<strong class="font-medium text-white">「{hub.query}」</strong> · 共 {filteredClips.length} 条匹配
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
        class="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-white/15 bg-zinc-900/90 px-3.5 py-2.5 sm:px-4 sm:py-3"
      >
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-xs font-semibold text-white tabular-nums sm:text-sm">
            已选 {selectedCount} / {filteredClips.length} 项
          </span>
          <button
            type="button"
            disabled={filteredClips.length === 0 || isApplyingBatch}
            onclick={toggleSelectAllFiltered}
            class="rounded-full border border-white/12 bg-white/8 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:bg-white/15 disabled:opacity-40"
          >
            {allFilteredSelected ? '取消全选' : '全选当前'}
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            disabled={selectedCount === 0 || isApplyingBatch}
            onclick={() => openOrganizerBatch('author')}
            class="rounded-full border border-white/15 bg-white/8 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-white hover:text-black disabled:cursor-not-allowed disabled:opacity-40"
          >
            设置作者
          </button>

          <button
            type="button"
            disabled={selectedCount === 0 || isApplyingBatch}
            onclick={() => openOrganizerBatch('album')}
            class="rounded-full border border-white/15 bg-white/8 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-white hover:text-black disabled:cursor-not-allowed disabled:opacity-40"
          >
            加入收藏夹
          </button>

          <button
            type="button"
            disabled={selectedCount === 0 || isApplyingBatch}
            onclick={() => openOrganizerBatch('remove')}
            class="rounded-full border border-rose-500/45 bg-rose-500/14 px-3 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/24 disabled:cursor-not-allowed disabled:opacity-40"
          >
            移除
          </button>

          <button
            type="button"
            disabled={selectedCount === 0 || isApplyingBatch}
            onclick={() => void applyBatchPreference(1)}
            class="inline-flex items-center gap-1 rounded-full border border-rose-500/45 bg-rose-500/14 px-3 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/24 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Icon icon={mdiHeart} size="0.85rem" class="text-rose-400" aria-hidden />
            <span>喜欢</span>
          </button>

          <button
            type="button"
            disabled={selectedCount === 0 || isApplyingBatch}
            onclick={() => void applyBatchPreference(2)}
            class="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-400/14 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-400/24 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg class="size-3.5 text-amber-400" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="m12 2.5 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5-4.8-4.6 6.6-.9L12 2.5Z" />
            </svg>
            <span>特别喜欢</span>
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

    {#if (isPlatformHome && hub.assembling) || (hub.loading && hub.clips.length === 0)}
      <div
        class="hub-dynamic-grid grid gap-2.5 sm:gap-4"
        style:--grid-cols-mobile={activeGridVars.mobile}
        style:--grid-cols-sm={activeGridVars.sm}
        style:--grid-cols-lg={activeGridVars.lg}
        style:--grid-cols-xl={activeGridVars.xl}
      >
        {#each [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as skeletonId (skeletonId)}
          <div class="flex flex-col gap-2">
            <div
              class={[
                'w-full animate-pulse rounded-xl bg-[#161919] sm:rounded-2xl',
                isPortraitPlatform ? 'aspect-[9/14]' : 'aspect-video',
              ]}
            ></div>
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
          class="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200"
        >
          <Icon icon={mdiRefresh} size="1rem" aria-hidden />
          <span>重试</span>
        </button>
      </div>
    {:else if filteredClips.length === 0}
      <div
        class="flex flex-col items-center justify-center gap-4 rounded-3xl border border-white/8 bg-[#111313] px-6 py-16 text-center"
      >
        <div
          class="flex size-14 items-center justify-center rounded-full border border-white/10 bg-[#171a1a] text-zinc-400"
        >
          <Icon icon={mdiVideoOffOutline} size="1.6rem" aria-hidden />
        </div>
        <div class="space-y-1">
          <h2 class="text-base font-semibold text-white">暂无符合条件的视频</h2>
          <p class="text-sm text-zinc-400">
            {hasActiveFilters ? '尝试切换筛选条件或清除搜索词。' : '当前视频库中还没有可展示的视频。'}
          </p>
        </div>
        {#if hasActiveFilters}
          <button
            type="button"
            onclick={resetAllFilters}
            class="rounded-full bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200"
          >
            重置全部筛选
          </button>
        {/if}
      </div>
    {:else if viewMode === 'grid'}
      <div
        class="hub-dynamic-grid grid gap-2.5 sm:gap-4"
        style:--grid-cols-mobile={activeGridVars.mobile}
        style:--grid-cols-sm={activeGridVars.sm}
        style:--grid-cols-lg={activeGridVars.lg}
        style:--grid-cols-xl={activeGridVars.xl}
      >
        {#each visibleClips as clip (clip.id)}
          {#if isBatchMode}
            <div class="relative rounded-2xl">
              <ClipCard {hub} {clip} portrait={isPortraitPlatform} />
              <button
                type="button"
                aria-label={selectedIds.has(clip.id) ? `取消选择 ${clip.title}` : `选择 ${clip.title}`}
                aria-pressed={selectedIds.has(clip.id)}
                onclick={() => toggleClipSelection(clip.id)}
                class={[
                  'absolute inset-0 z-20 flex items-start justify-start rounded-2xl p-2 transition focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none sm:p-3',
                  selectedIds.has(clip.id)
                    ? 'bg-white/12 ring-2 ring-white'
                    : 'bg-black/25 ring-1 ring-white/15 hover:bg-black/10 hover:ring-white/35',
                ]}
              >
                <span
                  class={[
                    'flex size-6 items-center justify-center rounded-full border transition',
                    selectedIds.has(clip.id)
                      ? 'border-white bg-white text-black shadow-md'
                      : 'border-white/55 bg-black/60 text-transparent',
                  ]}
                >
                  <Icon icon={mdiCheck} size="0.9rem" aria-hidden />
                </span>
              </button>
            </div>
          {:else}
            <ClipCard {hub} {clip} portrait={isPortraitPlatform} />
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
      <div bind:this={loadMoreSentinel} class="flex flex-col items-center justify-center gap-2 pt-3 pb-2">
        <button
          type="button"
          onclick={loadMore}
          class="inline-flex items-center gap-2 rounded-full border border-white/12 bg-[#141717] px-5 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/35 hover:bg-[#1c2020] hover:text-white sm:text-sm"
        >
          <span>加载更多</span>
          <span class="text-zinc-400 tabular-nums">({visibleClips.length} / {filteredClips.length})</span>
        </button>
      </div>
    {/if}
  </section>
{/if}

{#if openDropdown}
  <div
    role="listbox"
    aria-label="筛选菜单"
    style:left={`${dropdownPosition.left}px`}
    style:top={`${dropdownPosition.top}px`}
    class="fixed z-40 w-40 overflow-hidden rounded-2xl border border-white/12 bg-[#161919]/98 p-1.5 shadow-2xl backdrop-blur-xl"
  >
    {#if openDropdown === 'source'}
      {#each sourceOptions as option (option.id)}
        <button
          type="button"
          role="option"
          aria-selected={activeSource === option.id}
          onclick={(event) => {
            event.stopPropagation();
            selectSource(option.id);
          }}
          class={[
            'flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition',
            activeSource === option.id ? 'bg-white text-black font-semibold' : 'text-zinc-200 hover:bg-white/8',
          ]}
        >
          <span class="flex items-center gap-2">
            {#if option.id !== 'all'}
              <LibrarySourceIcon source={option.id} active={activeSource === option.id} class="size-3.5" />
            {/if}
            <span>{option.label}</span>
          </span>
          {#if activeSource === option.id}
            <Icon icon={mdiCheck} size="0.85rem" class="text-black" aria-hidden />
          {/if}
        </button>
      {/each}
    {:else if openDropdown === 'platform'}
      {#each [{ id: 'all', label: '全部记录' }, { id: 'liked', label: '平台点赞' }, { id: 'saved', label: '平台收藏' }] as option (option.id)}
        <button
          type="button"
          role="option"
          aria-selected={platformFilter === option.id}
          onclick={(event) => {
            event.stopPropagation();
            platformFilter = option.id as PlatformRecordFilter;
            openDropdown = null;
          }}
          class={[
            'flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition',
            platformFilter === option.id ? 'bg-white text-black font-semibold' : 'text-zinc-200 hover:bg-white/8',
          ]}
        >
          <span>{option.label}</span>
          {#if platformFilter === option.id}
            <Icon icon={mdiCheck} size="0.85rem" class="text-black" aria-hidden />
          {/if}
        </button>
      {/each}
    {:else if openDropdown === 'preference'}
      {#each [{ id: 'all', label: '全部喜好' }, { id: '1', label: '喜欢' }, { id: '2', label: '特别喜欢' }, { id: '0', label: '未标记' }] as option (option.id)}
        <button
          type="button"
          role="option"
          aria-selected={preferenceFilter === option.id}
          onclick={(event) => {
            event.stopPropagation();
            preferenceFilter = option.id as PreferenceFilter;
            openDropdown = null;
          }}
          class={[
            'flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition',
            preferenceFilter === option.id ? 'bg-white text-black font-semibold' : 'text-zinc-200 hover:bg-white/8',
          ]}
        >
          <span>{option.label}</span>
          {#if preferenceFilter === option.id}
            <Icon icon={mdiCheck} size="0.85rem" class="text-black" aria-hidden />
          {/if}
        </button>
      {/each}
    {:else if openDropdown === 'sort'}
      {#each SORT_OPTIONS as option (option.id)}
        <button
          type="button"
          role="option"
          aria-selected={sortBy === option.id}
          onclick={(event) => {
            event.stopPropagation();
            sortBy = option.id;
            openDropdown = null;
          }}
          class={[
            'flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition',
            sortBy === option.id ? 'bg-white text-black font-semibold' : 'text-zinc-200 hover:bg-white/8',
          ]}
        >
          <span>{option.label}</span>
          {#if sortBy === option.id}
            <Icon icon={mdiCheck} size="0.85rem" class="text-black" aria-hidden />
          {/if}
        </button>
      {/each}
    {/if}
  </div>
{/if}

<style>
  .hub-dynamic-grid {
    grid-template-columns: repeat(var(--grid-cols-mobile, 2), minmax(0, 1fr));
  }

  @media (min-width: 640px) {
    .hub-dynamic-grid {
      grid-template-columns: repeat(var(--grid-cols-sm, 3), minmax(0, 1fr));
    }
  }

  @media (min-width: 1024px) {
    .hub-dynamic-grid {
      grid-template-columns: repeat(var(--grid-cols-lg, 4), minmax(0, 1fr));
    }
  }

  @media (min-width: 1280px) {
    .hub-dynamic-grid {
      grid-template-columns: repeat(var(--grid-cols-xl, 6), minmax(0, 1fr));
    }
  }
</style>
