<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiAlertCircleOutline,
    mdiCheck,
    mdiChevronDown,
    mdiClose,
    mdiHeart,
    mdiMagnify,
    mdiPlay,
    mdiRefresh,
  } from '@mdi/js';
  import { SvelteSet } from 'svelte/reactivity';
  import { artwork } from './artwork.svelte.ts';
  import { display } from './display.svelte.ts';
  import FavoritesCard from './FavoritesCard.svelte';
  import FavoritesFolderModal from './FavoritesFolderModal.svelte';
  import FavoritesPickerModal from './FavoritesPickerModal.svelte';
  import { folders } from './folders.svelte.ts';
  import {
    getClipTimestamp,
    getSourceLabel,
    hasClipCover,
    matchesClipQuery,
    type SourceFilter,
  } from './library-helpers.ts';
  import type { Clip, HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  type FavoritesSort = 'recent-added-folder' | 'newest' | 'oldest' | 'duration-desc' | 'title-asc';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  const CUSTOM_SORT_TABS: Array<{ id: FavoritesSort; label: string }> = [
    { id: 'recent-added-folder', label: '最近加入' },
    { id: 'newest', label: '最新入库' },
    { id: 'duration-desc', label: '时长最长' },
    { id: 'title-asc', label: '标题排序' },
  ];

  const SYSTEM_SORT_TABS: Array<{ id: FavoritesSort; label: string }> = [
    { id: 'newest', label: '最新入库' },
    { id: 'oldest', label: '最早入库' },
    { id: 'duration-desc', label: '时长最长' },
    { id: 'title-asc', label: '标题排序' },
  ];

  function resolveBatchSize(): number {
    return Number.isFinite(display.batch) && display.batch > 0 ? Math.max(1, Math.round(display.batch)) : 72;
  }

  function resolveClipAuthor(clip: Clip): string {
    return organizer.author(clip.id).trim() || clip.author.trim();
  }

  function matchesClipWithResolvedAuthor(clip: Clip, query: string): boolean {
    const resolvedAuthor = resolveClipAuthor(clip);
    if (!resolvedAuthor || resolvedAuthor === clip.author.trim()) {
      return matchesClipQuery(clip, query);
    }
    return matchesClipQuery({ ...clip, author: resolvedAuthor }, query);
  }

  function getHeaderCoverUrl(clip: Clip): string {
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

  let activeKey = $state('default');
  let sortBy = $state<FavoritesSort>('newest');
  let headerCoverFailed = $state(false);
  let sourceFilter = $state<SourceFilter>('all');
  let searchQuery = $state('');
  let visibleLimit = $state(resolveBatchSize());
  let loadMoreSentinel = $state<HTMLDivElement | undefined>(undefined);
  let sidebarExpanded = $state(true);
  let sourceMenuOpen = $state(false);
  let isBatchMode = $state(false);
  let isApplyingBatch = $state(false);
  let pickerOpen = $state(false);
  let folderModal = $state<{
    mode: 'create' | 'rename' | 'delete';
    folderId?: string;
    initialName?: string;
  } | null>(null);
  const selectedIds = new SvelteSet<string>();

  const batchSize = $derived(resolveBatchSize());
  const dense = $derived(display.density >= 1.35);
  const colsXs = $derived(Math.max(1, Math.round(display.columns(2))));
  const colsSm = $derived(Math.max(2, Math.round(display.columns(3))));
  const colsLg = $derived(Math.max(2, Math.round(display.columns(3))));
  const colsXl = $derived(Math.max(3, Math.round(display.columns(4))));
  const cols2xl = $derived(Math.max(3, Math.round(display.columns(5))));

  const visibleHubClips = $derived(hub.clips.filter((clip) => !organizer.hidden(clip.id)));
  const clipById = $derived(new Map(visibleHubClips.map((clip) => [clip.id, clip])));
  const defaultClips = $derived(visibleHubClips.filter((clip) => hub.saved(clip)));

  const customFolderCounts = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const folder of folders.items) {
      if (hub.clips.length === 0) {
        counts.set(folder.id, folder.ids.filter((id) => !organizer.hidden(id)).length);
      } else {
        let matched = 0;
        for (const id of folder.ids) {
          if (clipById.has(id)) {
            matched += 1;
          }
        }
        counts.set(folder.id, matched);
      }
    }
    return counts;
  });

  const activeCustomFolder = $derived(folders.items.find((folder) => folder.id === activeKey) ?? null);
  const sortTabs = $derived(activeCustomFolder ? CUSTOM_SORT_TABS : SYSTEM_SORT_TABS);

  $effect(() => {
    if (activeKey !== 'default' && !activeCustomFolder) {
      activeKey = 'default';
    }
  });

  $effect(() => {
    if (activeCustomFolder) {
      if (sortBy === 'oldest') {
        sortBy = 'recent-added-folder';
      }
    } else if (sortBy === 'recent-added-folder') {
      sortBy = 'newest';
    }
  });

  const activeFolderTitle = $derived.by(() => {
    if (activeKey === 'default') {
      return '默认收藏';
    }
    return activeCustomFolder?.name ?? '默认收藏';
  });

  const baseFolderClips = $derived.by(() => {
    if (activeKey === 'default') {
      return defaultClips;
    }
    if (!activeCustomFolder) {
      return [];
    }
    const resolved: Clip[] = [];
    for (const id of activeCustomFolder.ids) {
      const clip = clipById.get(id);
      if (clip) {
        resolved.push(clip);
      }
    }
    return resolved;
  });

  const effectiveQuery = $derived([hub.query.trim(), searchQuery.trim()].filter(Boolean).join(' '));

  const availableSources = $derived.by(() => {
    const list: SourceFilter[] = ['all', 'bilibili', 'douyin', 'youtube'];
    if (visibleHubClips.some((clip) => clip.source === 'other') || sourceFilter === 'other') {
      list.push('other');
    }
    return list;
  });

  const filteredClips = $derived.by(() => {
    const filtered = baseFolderClips.filter((clip) => {
      if (sourceFilter !== 'all' && clip.source !== sourceFilter) {
        return false;
      }
      return matchesClipWithResolvedAuthor(clip, effectiveQuery);
    });

    if (sortBy === 'recent-added-folder' && activeCustomFolder) {
      return filtered;
    }

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'oldest': {
          return getClipTimestamp(a) - getClipTimestamp(b);
        }
        case 'duration-desc': {
          return b.duration - a.duration;
        }
        case 'title-asc': {
          return a.title.localeCompare(b.title, 'zh-Hans-CN');
        }
        case 'newest':
        case 'recent-added-folder': {
          return getClipTimestamp(b) - getClipTimestamp(a);
        }
      }
    });
  });

  const visibleClips = $derived(filteredClips.slice(0, visibleLimit));
  const hasMoreClips = $derived(visibleClips.length < filteredClips.length);
  const folderExistingIds = $derived(new Set(baseFolderClips.map((clip) => clip.id)));
  const coverClip = $derived(baseFolderClips[0] ?? null);
  const headerCoverUrl = $derived(coverClip ? getHeaderCoverUrl(coverClip) : '');

  $effect(() => {
    void headerCoverUrl;
    headerCoverFailed = false;
  });
  const selectedClips = $derived(filteredClips.filter((clip) => selectedIds.has(clip.id)));
  const selectedCount = $derived(selectedClips.length);
  const allFilteredSelected = $derived(filteredClips.length > 0 && selectedCount === filteredClips.length);
  const hasActiveFilter = $derived(sourceFilter !== 'all' || Boolean(effectiveQuery));
  const currentSourceLabel = $derived(sourceFilter === 'all' ? '当前' : getSourceLabel(sourceFilter));
  const singleRemoveLabel = $derived(activeKey === 'default' ? '取消收藏' : '移出合集');

  $effect(() => {
    void activeKey;
    void sortBy;
    void sourceFilter;
    void effectiveQuery;
    void batchSize;
    visibleLimit = batchSize;
  });

  $effect(() => {
    if (!loadMoreSentinel || !hasMoreClips) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          visibleLimit += batchSize;
        }
      },
      { rootMargin: '320px' },
    );
    observer.observe(loadMoreSentinel);
    return () => observer.disconnect();
  });

  function selectFolder(key: string) {
    activeKey = key;
    sortBy = key === 'default' ? 'newest' : 'recent-added-folder';
    selectedIds.clear();
    isBatchMode = false;
  }

  function toggleSelection(id: string) {
    if (selectedIds.has(id)) {
      selectedIds.delete(id);
    } else {
      selectedIds.add(id);
    }
  }

  function toggleSelectAll() {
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

  function handlePlayAll() {
    if (filteredClips.length === 0) {
      return;
    }
    hub.playQueue(filteredClips);
  }

  async function handlePickerConfirm(clips: Clip[]) {
    if (clips.length === 0) {
      return;
    }
    if (activeCustomFolder) {
      folders.add(
        activeCustomFolder.id,
        clips.map((clip) => clip.id),
      );
      return;
    }
    for (const clip of clips) {
      if (!hub.saved(clip)) {
        await hub.setSaved(clip, true);
      }
    }
  }

  async function handleRemoveSingle(clip: Clip) {
    if (activeCustomFolder) {
      folders.drop(activeCustomFolder.id, [clip.id]);
      return;
    }
    await hub.setSaved(clip, false);
  }

  async function handleBatchRemove() {
    if (isApplyingBatch || selectedClips.length === 0) {
      return;
    }
    isApplyingBatch = true;
    try {
      if (activeCustomFolder) {
        folders.drop(
          activeCustomFolder.id,
          selectedClips.map((clip) => clip.id),
        );
      } else {
        for (const clip of selectedClips) {
          await hub.setSaved(clip, false);
        }
      }
      selectedIds.clear();
    } finally {
      isApplyingBatch = false;
    }
  }

  function handleFolderModalName(name: string) {
    if (!folderModal) {
      return;
    }
    if (folderModal.mode === 'create') {
      const createdId = folders.create(name);
      selectFolder(createdId);
    } else if (folderModal.mode === 'rename' && folderModal.folderId) {
      folders.rename(folderModal.folderId, name);
    }
    folderModal = null;
  }

  function handleFolderModalDelete() {
    if (!folderModal?.folderId) {
      return;
    }
    const removedId = folderModal.folderId;
    folders.remove(removedId);
    if (activeKey === removedId) {
      selectFolder('default');
    }
    folderModal = null;
  }

  function resetFilters() {
    sourceFilter = 'all';
    searchQuery = '';
    hub.query = '';
  }
</script>

<svelte:window
  onclick={() => {
    sourceMenuOpen = false;
  }}
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      sourceMenuOpen = false;
    }
  }}
/>

<section class="mx-auto flex w-full max-w-[1480px] min-w-0 flex-col gap-3 px-2.5 py-3 sm:gap-5 sm:px-6 sm:py-5 lg:px-8">
  <div class="flex min-w-0 items-center gap-1.5 scrollbar-hidden flex-nowrap overflow-x-auto pb-0.5 md:hidden">
    <button
      type="button"
      onclick={() => (folderModal = { mode: 'create' })}
      class="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/20 bg-white/8 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-zinc-100 transition hover:bg-white/14"
    >
      <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14m-7-7h14" />
      </svg>
      <span>新建合集</span>
    </button>

    <button
      type="button"
      aria-pressed={activeKey === 'default'}
      onclick={() => selectFolder('default')}
      class={[
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition',
        activeKey === 'default'
          ? 'border-white bg-white text-zinc-950'
          : 'border-white/10 bg-[#141518] text-zinc-200 hover:border-white/25',
      ]}
    >
      <span>默认收藏</span>
      <span class="opacity-75 tabular-nums">{defaultClips.length}</span>
    </button>

    {#each folders.items as folder (folder.id)}
      <button
        type="button"
        aria-pressed={activeKey === folder.id}
        onclick={() => selectFolder(folder.id)}
        class={[
          'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition',
          activeKey === folder.id
            ? 'border-white bg-white text-zinc-950'
            : 'border-white/10 bg-[#141518] text-zinc-200 hover:border-white/25',
        ]}
      >
        <span>{folder.name}</span>
        <span class="opacity-75 tabular-nums">{customFolderCounts.get(folder.id) ?? 0}</span>
      </button>
    {/each}
  </div>

  <div class="flex min-w-0 flex-col gap-4 md:flex-row md:items-start md:gap-5">
    <aside
      aria-label="收藏与合集列表"
      class="hidden w-56 shrink-0 flex-col overflow-hidden rounded-xl border border-white/8 bg-[#121316] md:flex lg:w-60"
    >
      <div class="flex flex-col pt-2 pb-1">
        <button
          type="button"
          aria-current={activeKey === 'default' ? 'page' : undefined}
          onclick={() => selectFolder('default')}
          class={[
            'flex items-center justify-between gap-2 px-4 py-2.5 text-left text-sm transition',
            activeKey === 'default'
              ? 'bg-white font-medium text-zinc-950'
              : 'text-zinc-200 hover:bg-white/6',
          ]}
        >
          <span class="flex min-w-0 items-center gap-2.5">
            <Icon
              icon={mdiHeart}
              size="1rem"
              class={activeKey === 'default' ? 'shrink-0 text-zinc-950' : 'shrink-0 text-zinc-300'}
              aria-hidden
            />
            <span class="truncate">默认收藏</span>
          </span>
          <span class={['shrink-0 text-xs tabular-nums', activeKey === 'default' ? 'text-zinc-950/75' : 'text-zinc-400']}>
            {defaultClips.length}
          </span>
        </button>
      </div>

      <div class="mx-3 border-t border-white/8"></div>

      <button
        type="button"
        aria-expanded={sidebarExpanded}
        onclick={() => (sidebarExpanded = !sidebarExpanded)}
        class="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-zinc-400 transition hover:text-zinc-200"
      >
        <span>自建合集</span>
        <Icon
          icon={mdiChevronDown}
          size="1rem"
          class={sidebarExpanded ? 'rotate-180 transition-transform' : 'transition-transform'}
          aria-hidden
        />
      </button>

      {#if sidebarExpanded}
        <div class="flex flex-col pb-2">
          <button
            type="button"
            onclick={() => (folderModal = { mode: 'create' })}
            class="flex items-center gap-2.5 px-4 py-2.5 text-left text-sm font-medium text-zinc-200 transition hover:bg-white/6 hover:text-white"
          >
            <svg class="size-4 shrink-0 text-zinc-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm9 4v4m-2-2h4" />
            </svg>
            <span>新建合集</span>
          </button>

          {#each folders.items as folder (folder.id)}
            <div
              class={[
                'group/folder flex items-center justify-between gap-1 pr-2 transition',
                activeKey === folder.id ? 'bg-white text-zinc-950' : 'text-zinc-200 hover:bg-white/6',
              ]}
            >
              <button
                type="button"
                aria-current={activeKey === folder.id ? 'page' : undefined}
                onclick={() => selectFolder(folder.id)}
                class="flex min-w-0 flex-1 items-center gap-2.5 py-2.5 pl-4 text-left text-sm"
              >
                <svg class="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
                </svg>
                <span class="truncate font-medium">{folder.name}</span>
              </button>

              <div class="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  aria-label={`重命名 ${folder.name}`}
                  onclick={() =>
                    (folderModal = { mode: 'rename', folderId: folder.id, initialName: folder.name })}
                  class={[
                    'hidden size-6 items-center justify-center rounded transition group-hover/folder:flex',
                    activeKey === folder.id
                      ? 'text-zinc-950/80 hover:bg-black/10'
                      : 'text-zinc-400 hover:bg-white/10 hover:text-white',
                  ]}
                >
                  <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z" />
                  </svg>
                </button>
                <span
                  class={[
                    'px-1.5 text-xs tabular-nums',
                    activeKey === folder.id ? 'text-zinc-950/75' : 'text-zinc-400',
                  ]}
                >
                  {customFolderCounts.get(folder.id) ?? 0}
                </span>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </aside>

    <div class="flex min-w-0 flex-1 flex-col gap-4 rounded-xl border border-white/8 bg-[#121316] p-3 sm:p-5">
      <div class="flex flex-col gap-3 border-b border-white/8 pb-4 sm:flex-row sm:items-end sm:justify-between sm:gap-5">
        <div class="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
          <div class="relative mt-2 w-40 shrink-0 sm:w-48">
            <div
              aria-hidden="true"
              class="absolute -top-2 inset-x-3 h-3 rounded-t-lg border border-white/10 bg-white/8"
            ></div>
            <div
              aria-hidden="true"
              class="absolute -top-1 inset-x-1.5 h-3 rounded-t-lg border border-white/12 bg-zinc-800"
            ></div>
            <div class="relative z-10 aspect-video w-full overflow-hidden rounded-lg bg-zinc-900 ring-1 ring-white/14">
              {#if coverClip && headerCoverUrl && !headerCoverFailed}
                <img
                  src={headerCoverUrl}
                  alt={activeFolderTitle}
                  onerror={() => {
                    headerCoverFailed = true;
                  }}
                  class="size-full object-cover"
                />
              {:else if coverClip}
                <div class="flex size-full items-center justify-center bg-linear-to-br from-zinc-800 via-zinc-900 to-zinc-950 p-3 text-center">
                  <span class="line-clamp-2 text-xs/snug font-semibold text-white/90">
                    {coverClip.title || '未命名作品'}
                  </span>
                </div>
              {:else}
                <div class="flex size-full items-center justify-center bg-linear-to-br from-zinc-800 to-zinc-950 text-zinc-400">
                  <svg class="size-9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
                  </svg>
                </div>
              {/if}
            </div>
          </div>

          <div class="flex min-w-0 flex-1 flex-col gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="truncate text-lg font-bold tracking-tight text-white sm:text-xl">{activeFolderTitle}</h1>
              {#if activeCustomFolder}
                <button
                  type="button"
                  aria-label="修改合集名称"
                  onclick={() =>
                    (folderModal = {
                      mode: 'rename',
                      folderId: activeCustomFolder.id,
                      initialName: activeCustomFolder.name,
                    })}
                  class="inline-flex items-center gap-1 rounded-md border border-white/12 bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300 transition hover:border-white/35 hover:text-white"
                >
                  <svg class="size-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z" />
                  </svg>
                  <span>改名</span>
                </button>
                <button
                  type="button"
                  aria-label="删除合集"
                  onclick={() =>
                    (folderModal = {
                      mode: 'delete',
                      folderId: activeCustomFolder.id,
                      initialName: activeCustomFolder.name,
                    })}
                  class="inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-300 transition hover:bg-rose-500/20"
                >
                  <span>删除</span>
                </button>
              {/if}
            </div>

            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400 tabular-nums">
              <span>{activeCustomFolder ? '自建合集' : '默认收藏'}</span>
              <span class="text-zinc-600" aria-hidden="true">·</span>
              <span>作品数：{baseFolderClips.length}</span>
            </div>

            <div class="mt-0.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={filteredClips.length === 0}
                onclick={handlePlayAll}
                class="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
              >
                <Icon icon={mdiPlay} size="1rem" aria-hidden />
                <span>播放全部</span>
              </button>

              <button
                type="button"
                disabled={visibleHubClips.length === 0}
                onclick={() => (pickerOpen = true)}
                class="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/6 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/35 hover:text-white disabled:opacity-40 sm:text-sm"
              >
                <span>添加作品</span>
              </button>
            </div>
          </div>
        </div>

        <div class="flex shrink-0 items-center justify-end gap-2">
          <button
            type="button"
            disabled={filteredClips.length === 0 && !isBatchMode}
            onclick={() => {
              selectedIds.clear();
              isBatchMode = !isBatchMode;
            }}
            class={[
              'rounded-lg border px-3.5 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm',
              isBatchMode
                ? 'border-white bg-white text-zinc-950'
                : 'border-white/15 bg-white/5 text-zinc-200 hover:border-white/30 hover:text-white',
            ]}
          >
            {isBatchMode ? '完成批量' : '批量操作'}
          </button>
        </div>
      </div>

      <div class="flex min-w-0 flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div class="flex min-w-0 items-center gap-1.5 scrollbar-hidden flex-nowrap overflow-x-auto">
          {#each sortTabs as tab (tab.id)}
            <button
              type="button"
              aria-pressed={sortBy === tab.id}
              onclick={() => (sortBy = tab.id)}
              class={[
                'shrink-0 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition sm:text-[13px]',
                sortBy === tab.id ? 'bg-white text-zinc-950' : 'text-zinc-300 hover:bg-white/6 hover:text-white',
              ]}
            >
              {tab.label}
            </button>
          {/each}
        </div>

        <div class="flex min-w-0 items-center gap-2">
          <div class="relative shrink-0">
            <button
              type="button"
              aria-expanded={sourceMenuOpen}
              aria-haspopup="listbox"
              onclick={(event) => {
                event.stopPropagation();
                sourceMenuOpen = !sourceMenuOpen;
              }}
              class="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#0c0d10] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/25"
            >
              <span>{currentSourceLabel}</span>
              <Icon
                icon={mdiChevronDown}
                size="0.95rem"
                class={sourceMenuOpen ? 'rotate-180 transition-transform' : 'transition-transform'}
                aria-hidden
              />
            </button>

            {#if sourceMenuOpen}
              <div
                role="listbox"
                aria-label="按来源筛选"
                class="absolute left-0 z-30 mt-1.5 w-32 overflow-hidden rounded-xl border border-white/12 bg-[#16171b] p-1 shadow-2xl sm:right-0 sm:left-auto"
              >
                {#each availableSources as src (src)}
                  <button
                    type="button"
                    role="option"
                    aria-selected={sourceFilter === src}
                    onclick={(event) => {
                      event.stopPropagation();
                      sourceFilter = src;
                      sourceMenuOpen = false;
                    }}
                    class={[
                      'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
                      sourceFilter === src ? 'bg-white text-zinc-950' : 'text-zinc-200 hover:bg-white/8',
                    ]}
                  >
                    <span>{src === 'all' ? '全部来源' : getSourceLabel(src)}</span>
                    {#if sourceFilter === src}
                      <Icon icon={mdiCheck} size="0.85rem" aria-hidden />
                    {/if}
                  </button>
                {/each}
              </div>
            {/if}
          </div>

          <div
            class="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-white/12 bg-[#0c0d10] px-2.5 py-1.5 focus-within:border-white/45 sm:w-56 sm:flex-initial"
          >
            <input
              type="search"
              bind:value={searchQuery}
              placeholder="请输入关键词"
              aria-label="在当前列表搜索"
              class="min-w-0 flex-1 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
            />
            {#if searchQuery}
              <button
                type="button"
                aria-label="清空关键词"
                onclick={() => (searchQuery = '')}
                class="flex size-4 shrink-0 items-center justify-center rounded-full bg-white/12 text-zinc-300 hover:bg-white/20"
              >
                <Icon icon={mdiClose} size="0.7rem" aria-hidden />
              </button>
            {:else}
              <Icon icon={mdiMagnify} size="0.95rem" class="shrink-0 text-zinc-400" aria-hidden />
            {/if}
          </div>
        </div>
      </div>

      {#if isBatchMode}
        <div
          class="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-white/15 bg-white/6 px-3.5 py-2.5"
        >
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs font-semibold text-white tabular-nums">
              已选 {selectedCount} / {filteredClips.length} 项
            </span>
            <button
              type="button"
              disabled={filteredClips.length === 0 || isApplyingBatch}
              onclick={toggleSelectAll}
              class="rounded-md border border-white/12 bg-white/6 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-white/12 disabled:opacity-40"
            >
              {allFilteredSelected ? '取消全选' : '全选当前'}
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={selectedCount === 0 || isApplyingBatch}
              onclick={() => organizer.open(selectedClips, 'album')}
              class="rounded-md bg-white px-2.5 py-1 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
            >
              加入合集
            </button>

            <button
              type="button"
              disabled={selectedCount === 0 || isApplyingBatch}
              onclick={() => organizer.open(selectedClips, 'author')}
              class="rounded-md border border-white/15 bg-white/8 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
            >
              设置作者
            </button>

            <button
              type="button"
              disabled={selectedCount === 0 || isApplyingBatch}
              onclick={() => void handleBatchRemove()}
              class="rounded-md border border-white/15 bg-white/8 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {singleRemoveLabel}
            </button>

            <button
              type="button"
              disabled={selectedCount === 0 || isApplyingBatch}
              onclick={() => organizer.open(selectedClips, 'remove')}
              class="rounded-md border border-rose-500/45 bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40"
            >
              移除作品
            </button>
          </div>
        </div>
      {/if}

      {#if hub.loading && hub.clips.length === 0}
        <div
          class={['favorites-grid', dense ? 'gap-2 sm:gap-2.5' : 'gap-2.5 sm:gap-3.5']}
          style:--cols-xs={colsXs}
          style:--cols-sm={colsSm}
          style:--cols-lg={colsLg}
          style:--cols-xl={colsXl}
          style:--cols-2xl={cols2xl}
        >
          {#each [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as skeletonId (skeletonId)}
            <div class="flex flex-col gap-1.5">
              <div class="aspect-video w-full animate-pulse rounded-lg bg-zinc-800/80"></div>
              <div class="h-3.5 w-5/6 animate-pulse rounded bg-zinc-800/80"></div>
              <div class="h-3 w-1/2 animate-pulse rounded bg-zinc-900"></div>
            </div>
          {/each}
        </div>
      {:else if hub.error && hub.clips.length === 0}
        <div class="flex flex-col items-center justify-center gap-3 rounded-xl border border-rose-500/25 bg-[#151216] py-14 text-center">
          <Icon icon={mdiAlertCircleOutline} size="1.8rem" class="text-rose-400" aria-hidden />
          <p class="text-sm text-zinc-300">{hub.error}</p>
          <button
            type="button"
            onclick={() => void hub.load()}
            class="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
          >
            <Icon icon={mdiRefresh} size="0.95rem" aria-hidden />
            <span>重试</span>
          </button>
        </div>
      {:else if filteredClips.length === 0}
        <div class="flex flex-col items-center justify-center gap-3.5 rounded-xl border border-white/6 bg-[#0d0e11] px-4 py-16 text-center">
          <div class="flex size-12 items-center justify-center rounded-full bg-white/8 text-zinc-200">
            {#if activeKey === 'default'}
              <Icon icon={mdiHeart} size="1.5rem" aria-hidden />
            {:else}
              <svg class="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
              </svg>
            {/if}
          </div>

          <div class="space-y-1">
            <h2 class="text-sm font-semibold text-white sm:text-base">
              {baseFolderClips.length === 0 ? `「${activeFolderTitle}」暂无作品` : '暂无符合筛选的作品'}
            </h2>
            <p class="text-xs text-zinc-400 sm:text-sm">
              {baseFolderClips.length === 0
                ? `可以从库中挑选作品加入当前${activeCustomFolder ? '合集' : '默认收藏'}`
                : '试试调整来源筛选或清除搜索关键词'}
            </p>
          </div>

          <div class="flex flex-wrap items-center justify-center gap-2">
            {#if baseFolderClips.length === 0 && visibleHubClips.length > 0}
              <button
                type="button"
                onclick={() => (pickerOpen = true)}
                class="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200 sm:text-sm"
              >
                从库选择加入
              </button>
            {/if}
            {#if hasActiveFilter}
              <button
                type="button"
                onclick={resetFilters}
                class="rounded-lg border border-white/12 bg-white/8 px-4 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/15 sm:text-sm"
              >
                重置筛选
              </button>
            {/if}
          </div>
        </div>
      {:else}
        <div
          class={['favorites-grid', dense ? 'gap-2 sm:gap-2.5' : 'gap-2.5 sm:gap-3.5']}
          style:--cols-xs={colsXs}
          style:--cols-sm={colsSm}
          style:--cols-lg={colsLg}
          style:--cols-xl={colsXl}
          style:--cols-2xl={cols2xl}
        >
          {#each visibleClips as clip (clip.id)}
            <FavoritesCard
              {hub}
              {clip}
              selectable={isBatchMode}
              selected={selectedIds.has(clip.id)}
              {selectedClips}
              removeLabel={singleRemoveLabel}
              onToggleSelect={() => toggleSelection(clip.id)}
              onRemove={(target) => void handleRemoveSingle(target)}
            />
          {/each}
        </div>

        {#if hasMoreClips}
          <div bind:this={loadMoreSentinel} class="flex justify-center pt-2">
            <button
              type="button"
              onclick={() => (visibleLimit += batchSize)}
              class="rounded-lg border border-white/12 bg-white/6 px-4 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/40 hover:text-white sm:text-sm"
            >
              加载更多（已显示 {visibleClips.length} / {filteredClips.length}）
            </button>
          </div>
        {/if}
      {/if}
    </div>
  </div>
</section>

{#if folderModal}
  <FavoritesFolderModal
    mode={folderModal.mode}
    initialName={folderModal.initialName ?? ''}
    onClose={() => (folderModal = null)}
    onSubmitName={handleFolderModalName}
    onConfirmDelete={handleFolderModalDelete}
  />
{/if}

{#if pickerOpen}
  <FavoritesPickerModal
    {hub}
    targetName={activeFolderTitle}
    existingIds={folderExistingIds}
    onClose={() => (pickerOpen = false)}
    onConfirm={handlePickerConfirm}
  />
{/if}

<style>
  .favorites-grid {
    display: grid;
    grid-template-columns: repeat(var(--cols-xs, 2), minmax(0, 1fr));
  }

  @media (min-width: 640px) {
    .favorites-grid {
      grid-template-columns: repeat(var(--cols-sm, 3), minmax(0, 1fr));
    }
  }

  @media (min-width: 1024px) {
    .favorites-grid {
      grid-template-columns: repeat(var(--cols-lg, 4), minmax(0, 1fr));
    }
  }

  @media (min-width: 1280px) {
    .favorites-grid {
      grid-template-columns: repeat(var(--cols-xl, 5), minmax(0, 1fr));
    }
  }

  @media (min-width: 1536px) {
    .favorites-grid {
      grid-template-columns: repeat(var(--cols-2xl, 6), minmax(0, 1fr));
    }
  }
</style>
