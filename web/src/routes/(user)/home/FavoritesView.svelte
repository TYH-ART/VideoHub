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
    mdiStar,
  } from '@mdi/js';
  import { SvelteSet } from 'svelte/reactivity';
  import FavoritesAssignModal from './FavoritesAssignModal.svelte';
  import FavoritesCard from './FavoritesCard.svelte';
  import FavoritesFolderModal from './FavoritesFolderModal.svelte';
  import FavoritesPickerModal from './FavoritesPickerModal.svelte';
  import { folders } from './folders.svelte.ts';
  import { getClipTimestamp, getSourceLabel, matchesClipQuery, type SourceFilter } from './library-helpers.ts';
  import type { Clip, HubModel } from './model.svelte.ts';

  type FavoritesSort = 'recent-fav' | 'recent-added' | 'duration-desc' | 'title-asc';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  const SORT_TABS: Array<{ id: FavoritesSort; label: string }> = [
    { id: 'recent-fav', label: '最近收藏' },
    { id: 'recent-added', label: '最近入库' },
    { id: 'duration-desc', label: '时长最长' },
    { id: 'title-asc', label: '标题排序' },
  ];

  const FAVORITES_BATCH_SIZE = 60;

  let activeKey = $state('default');
  let sortBy = $state<FavoritesSort>('recent-fav');
  let sourceFilter = $state<SourceFilter>('all');
  let searchQuery = $state('');
  let visibleLimit = $state(FAVORITES_BATCH_SIZE);
  let loadMoreSentinel = $state<HTMLDivElement | undefined>(undefined);
  let sidebarExpanded = $state(true);
  let sourceMenuOpen = $state(false);
  let isBatchMode = $state(false);
  let isApplyingBatch = $state(false);
  let pickerOpen = $state(false);
  let assignTargets = $state<Clip[] | null>(null);
  let folderModal = $state<{
    mode: 'create' | 'rename' | 'delete';
    folderId?: string;
    initialName?: string;
  } | null>(null);
  const selectedIds = new SvelteSet<string>();

  const clipById = $derived(new Map(hub.clips.map((clip) => [clip.id, clip])));
  const defaultClips = $derived(hub.clips.filter((clip) => hub.preference(clip) > 0));
  const superClips = $derived(hub.clips.filter((clip) => hub.preference(clip) === 2));

  const customFolderCounts = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const folder of folders.items) {
      if (hub.clips.length === 0) {
        counts.set(folder.id, folder.ids.length);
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

  $effect(() => {
    if (activeKey !== 'default' && activeKey !== 'super' && !activeCustomFolder) {
      activeKey = 'default';
    }
  });

  const activeFolderTitle = $derived.by(() => {
    if (activeKey === 'default') {
      return '默认收藏夹';
    }
    if (activeKey === 'super') {
      return '特别喜欢';
    }
    return activeCustomFolder?.name ?? '默认收藏夹';
  });

  const baseFolderClips = $derived.by(() => {
    if (activeKey === 'default') {
      return defaultClips;
    }
    if (activeKey === 'super') {
      return superClips;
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
    if (hub.clips.some((clip) => clip.source === 'other') || sourceFilter === 'other') {
      list.push('other');
    }
    return list;
  });

  const filteredClips = $derived.by(() => {
    const filtered = baseFolderClips.filter((clip) => {
      if (sourceFilter !== 'all' && clip.source !== sourceFilter) {
        return false;
      }
      return matchesClipQuery(clip, effectiveQuery);
    });

    if (sortBy === 'recent-fav' && activeCustomFolder) {
      return filtered;
    }

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case 'duration-desc': {
          return b.duration - a.duration;
        }
        case 'title-asc': {
          return a.title.localeCompare(b.title, 'zh-Hans-CN');
        }
        case 'recent-added':
        case 'recent-fav': {
          return getClipTimestamp(b) - getClipTimestamp(a);
        }
      }
    });
  });

  const visibleClips = $derived(filteredClips.slice(0, visibleLimit));
  const hasMoreClips = $derived(visibleClips.length < filteredClips.length);
  const folderExistingIds = $derived(new Set(baseFolderClips.map((clip) => clip.id)));
  const coverClip = $derived(baseFolderClips[0] ?? null);
  const selectedClips = $derived(filteredClips.filter((clip) => selectedIds.has(clip.id)));
  const selectedCount = $derived(selectedClips.length);
  const allFilteredSelected = $derived(filteredClips.length > 0 && selectedCount === filteredClips.length);
  const hasActiveFilter = $derived(sourceFilter !== 'all' || Boolean(effectiveQuery));
  const currentSourceLabel = $derived(sourceFilter === 'all' ? '当前' : getSourceLabel(sourceFilter));
  const singleRemoveLabel = $derived(
    activeKey === 'default' ? '取消收藏' : activeKey === 'super' ? '移出特别喜欢' : '移出分组',
  );

  $effect(() => {
    void activeKey;
    void sortBy;
    void sourceFilter;
    void effectiveQuery;
    visibleLimit = FAVORITES_BATCH_SIZE;
  });

  $effect(() => {
    if (!loadMoreSentinel || !hasMoreClips) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          visibleLimit += FAVORITES_BATCH_SIZE;
        }
      },
      { rootMargin: '320px' },
    );
    observer.observe(loadMoreSentinel);
    return () => observer.disconnect();
  });

  function selectFolder(key: string) {
    activeKey = key;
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
    const targetLevel = activeKey === 'super' ? 2 : 1;
    for (const clip of clips) {
      if (hub.preference(clip) < targetLevel) {
        await hub.setPreference(clip, targetLevel);
      }
    }
  }

  async function handleRemoveSingle(clip: Clip) {
    if (activeCustomFolder) {
      folders.drop(activeCustomFolder.id, [clip.id]);
      return;
    }
    const nextLevel = activeKey === 'super' ? 1 : 0;
    await hub.setPreference(clip, nextLevel);
  }

  async function handleBatchRemove(targetLevel?: number) {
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
        const level = targetLevel ?? (activeKey === 'super' ? 1 : 0);
        for (const clip of selectedClips) {
          await hub.setPreference(clip, level);
        }
      }
      selectedIds.clear();
    } finally {
      isApplyingBatch = false;
    }
  }

  function handleAssignToFolder(folderId: string) {
    if (!assignTargets || assignTargets.length === 0) {
      return;
    }
    folders.add(
      folderId,
      assignTargets.map((clip) => clip.id),
    );
    if (isBatchMode) {
      selectedIds.clear();
    }
    assignTargets = null;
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
      class="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#00aeec]/45 bg-[#00aeec]/12 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-[#33c2f5]"
    >
      <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14m-7-7h14" />
      </svg>
      <span>新建</span>
    </button>

    <button
      type="button"
      aria-pressed={activeKey === 'default'}
      onclick={() => selectFolder('default')}
      class={[
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition',
        activeKey === 'default'
          ? 'border-[#00aeec] bg-[#00aeec] text-white'
          : 'border-white/10 bg-[#14171c] text-zinc-200',
      ]}
    >
      <span>默认收藏夹</span>
      <span class="opacity-80 tabular-nums">{defaultClips.length}</span>
    </button>

    <button
      type="button"
      aria-pressed={activeKey === 'super'}
      onclick={() => selectFolder('super')}
      class={[
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition',
        activeKey === 'super'
          ? 'border-[#00aeec] bg-[#00aeec] text-white'
          : 'border-white/10 bg-[#14171c] text-zinc-200',
      ]}
    >
      <span>特别喜欢</span>
      <span class="opacity-80 tabular-nums">{superClips.length}</span>
    </button>

    {#each folders.items as folder (folder.id)}
      <button
        type="button"
        aria-pressed={activeKey === folder.id}
        onclick={() => selectFolder(folder.id)}
        class={[
          'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition',
          activeKey === folder.id
            ? 'border-[#00aeec] bg-[#00aeec] text-white'
            : 'border-white/10 bg-[#14171c] text-zinc-200',
        ]}
      >
        <span>{folder.name}</span>
        <span class="opacity-80 tabular-nums">{customFolderCounts.get(folder.id) ?? 0}</span>
      </button>
    {/each}
  </div>

  <div class="flex min-w-0 flex-col gap-4 md:flex-row md:items-start md:gap-5">
    <aside
      aria-label="收藏夹列表"
      class="hidden w-56 shrink-0 flex-col overflow-hidden rounded-xl border border-white/8 bg-[#12151a] md:flex lg:w-60"
    >
      <button
        type="button"
        aria-expanded={sidebarExpanded}
        onclick={() => (sidebarExpanded = !sidebarExpanded)}
        class="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-zinc-400 transition hover:text-zinc-200"
      >
        <span>我创建的收藏夹</span>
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
            class="flex items-center gap-2.5 px-4 py-2.5 text-left text-sm font-medium text-zinc-200 transition hover:bg-white/6 hover:text-[#33c2f5]"
          >
            <svg class="size-4 shrink-0 text-[#00aeec]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm9 4v4m-2-2h4" />
            </svg>
            <span>新建收藏夹</span>
          </button>

          <button
            type="button"
            aria-current={activeKey === 'default' ? 'page' : undefined}
            onclick={() => selectFolder('default')}
            class={[
              'flex items-center justify-between gap-2 px-4 py-2.5 text-left text-sm transition',
              activeKey === 'default'
                ? 'bg-[#00aeec] font-medium text-white'
                : 'text-zinc-200 hover:bg-white/6',
            ]}
          >
            <span class="flex min-w-0 items-center gap-2.5">
              <svg class="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
              </svg>
              <span class="truncate">默认收藏夹</span>
            </span>
            <span class={['shrink-0 text-xs tabular-nums', activeKey === 'default' ? 'text-white/90' : 'text-zinc-400']}>
              {defaultClips.length}
            </span>
          </button>

          <button
            type="button"
            aria-current={activeKey === 'super' ? 'page' : undefined}
            onclick={() => selectFolder('super')}
            class={[
              'flex items-center justify-between gap-2 px-4 py-2.5 text-left text-sm transition',
              activeKey === 'super'
                ? 'bg-[#00aeec] font-medium text-white'
                : 'text-zinc-200 hover:bg-white/6',
            ]}
          >
            <span class="flex min-w-0 items-center gap-2.5">
              <Icon
                icon={mdiStar}
                size="1rem"
                class={activeKey === 'super' ? 'shrink-0 text-white' : 'shrink-0 text-amber-400'}
                aria-hidden
              />
              <span class="truncate">特别喜欢</span>
            </span>
            <span class={['shrink-0 text-xs tabular-nums', activeKey === 'super' ? 'text-white/90' : 'text-zinc-400']}>
              {superClips.length}
            </span>
          </button>

          {#each folders.items as folder (folder.id)}
            <div
              class={[
                'group/folder flex items-center justify-between gap-1 pr-2 transition',
                activeKey === folder.id ? 'bg-[#00aeec] text-white' : 'text-zinc-200 hover:bg-white/6',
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
                      ? 'text-white/90 hover:bg-white/20'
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
                    activeKey === folder.id ? 'text-white/90' : 'text-zinc-400',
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

    <div class="flex min-w-0 flex-1 flex-col gap-4 rounded-xl border border-white/8 bg-[#12151a] p-3 sm:p-5">
      <div class="flex flex-col gap-3 border-b border-white/8 pb-4 sm:flex-row sm:items-end sm:justify-between sm:gap-5">
        <div class="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
          <div class="relative mt-2 w-40 shrink-0 sm:w-48">
            <div
              aria-hidden="true"
              class="absolute -top-2 inset-x-3 h-3 rounded-t-lg border border-white/10 bg-[#00aeec]/20"
            ></div>
            <div
              aria-hidden="true"
              class="absolute -top-1 inset-x-1.5 h-3 rounded-t-lg border border-white/12 bg-[#1c232d]"
            ></div>
            <div class="relative z-10 aspect-video w-full overflow-hidden rounded-lg bg-[#191e26] ring-1 ring-white/14">
              {#if coverClip?.cover}
                <img src={coverClip.cover} alt={activeFolderTitle} class="size-full object-cover" />
              {:else}
                <div class="flex size-full items-center justify-center bg-linear-to-br from-[#162330] to-[#11151b] text-[#00aeec]/70">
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
                  aria-label="修改收藏夹名称"
                  onclick={() =>
                    (folderModal = {
                      mode: 'rename',
                      folderId: activeCustomFolder.id,
                      initialName: activeCustomFolder.name,
                    })}
                  class="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300 transition hover:border-[#00aeec]/50 hover:text-[#33c2f5]"
                >
                  <svg class="size-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z" />
                  </svg>
                  <span>改名</span>
                </button>
                <button
                  type="button"
                  aria-label="删除收藏夹"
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
              <span>{activeCustomFolder ? '自建分组' : '系统收藏'}</span>
              <span class="text-zinc-600" aria-hidden="true">·</span>
              <span>视频数：{baseFolderClips.length}</span>
            </div>

            <div class="mt-0.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={filteredClips.length === 0}
                onclick={handlePlayAll}
                class="inline-flex items-center gap-1.5 rounded-lg bg-[#00aeec] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[#19b9f3] active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
              >
                <Icon icon={mdiPlay} size="1rem" aria-hidden />
                <span>播放全部</span>
              </button>

              <button
                type="button"
                disabled={hub.clips.length === 0}
                onclick={() => (pickerOpen = true)}
                class="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/6 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-[#00aeec]/50 hover:text-white disabled:opacity-40 sm:text-sm"
              >
                <span>添加视频</span>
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
                ? 'border-[#00aeec] bg-[#00aeec]/18 text-[#33c2f5]'
                : 'border-white/15 bg-white/5 text-zinc-200 hover:border-white/30 hover:text-white',
            ]}
          >
            {isBatchMode ? '完成批量' : '批量操作'}
          </button>
        </div>
      </div>

      <div class="flex min-w-0 flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div class="flex min-w-0 items-center gap-1.5 scrollbar-hidden flex-nowrap overflow-x-auto">
          {#each SORT_TABS as tab (tab.id)}
            <button
              type="button"
              aria-pressed={sortBy === tab.id}
              onclick={() => (sortBy = tab.id)}
              class={[
                'shrink-0 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition sm:text-[13px]',
                sortBy === tab.id ? 'bg-[#00aeec] text-white' : 'text-zinc-300 hover:bg-white/6 hover:text-white',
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
              class="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#0d1014] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/25"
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
                class="absolute left-0 z-30 mt-1.5 w-32 overflow-hidden rounded-xl border border-white/12 bg-[#161a1f] p-1 shadow-2xl sm:right-0 sm:left-auto"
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
                      sourceFilter === src ? 'bg-[#00aeec]/18 text-[#33c2f5]' : 'text-zinc-200 hover:bg-white/8',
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
            class="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-white/12 bg-[#0d1014] px-2.5 py-1.5 focus-within:border-[#00aeec] sm:w-56 sm:flex-initial"
          >
            <input
              type="search"
              bind:value={searchQuery}
              placeholder="请输入关键词"
              aria-label="在当前收藏夹搜索"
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
          class="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#00aeec]/35 bg-[#0f1922] px-3.5 py-2.5"
        >
          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs font-semibold text-[#33c2f5] tabular-nums">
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
              onclick={() => (assignTargets = selectedClips)}
              class="rounded-md border border-[#00aeec]/50 bg-[#00aeec]/18 px-2.5 py-1 text-xs font-medium text-[#33c2f5] transition hover:bg-[#00aeec]/28 disabled:cursor-not-allowed disabled:opacity-40"
            >
              添加到分组
            </button>

            <button
              type="button"
              disabled={selectedCount === 0 || isApplyingBatch}
              onclick={() => void handleBatchRemove()}
              class="rounded-md border border-rose-500/45 bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {singleRemoveLabel}
            </button>

            {#if activeKey === 'super'}
              <button
                type="button"
                disabled={selectedCount === 0 || isApplyingBatch}
                onclick={() => void handleBatchRemove(0)}
                class="rounded-md border border-white/15 bg-white/8 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
              >
                彻底取消喜欢
              </button>
            {/if}
          </div>
        </div>
      {/if}

      {#if hub.loading && hub.clips.length === 0}
        <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {#each [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as skeletonId (skeletonId)}
            <div class="flex flex-col gap-1.5">
              <div class="aspect-video w-full animate-pulse rounded-lg bg-[#191d24]"></div>
              <div class="h-3.5 w-5/6 animate-pulse rounded bg-[#191d24]"></div>
              <div class="h-3 w-1/2 animate-pulse rounded bg-[#161a20]"></div>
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
            class="inline-flex items-center gap-1.5 rounded-lg bg-[#00aeec] px-4 py-1.5 text-xs font-semibold text-white"
          >
            <Icon icon={mdiRefresh} size="0.95rem" aria-hidden />
            <span>重试</span>
          </button>
        </div>
      {:else if filteredClips.length === 0}
        <div class="flex flex-col items-center justify-center gap-3.5 rounded-xl border border-white/6 bg-[#0e1116] px-4 py-16 text-center">
          <div class="flex size-12 items-center justify-center rounded-full bg-[#00aeec]/14 text-[#00aeec]">
            {#if activeKey === 'super'}
              <Icon icon={mdiStar} size="1.5rem" aria-hidden />
            {:else if activeKey === 'default'}
              <Icon icon={mdiHeart} size="1.5rem" aria-hidden />
            {:else}
              <svg class="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
              </svg>
            {/if}
          </div>

          <div class="space-y-1">
            <h2 class="text-sm font-semibold text-white sm:text-base">
              {baseFolderClips.length === 0 ? `「${activeFolderTitle}」暂无视频` : '暂无符合筛选的视频'}
            </h2>
            <p class="text-xs text-zinc-400 sm:text-sm">
              {baseFolderClips.length === 0
                ? '可以从视频库中挑选喜欢的视频加入当前收藏夹'
                : '试试调整来源筛选或清除搜索关键词'}
            </p>
          </div>

          <div class="flex flex-wrap items-center justify-center gap-2">
            {#if baseFolderClips.length === 0 && hub.clips.length > 0}
              <button
                type="button"
                onclick={() => (pickerOpen = true)}
                class="rounded-lg bg-[#00aeec] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#19b9f3] sm:text-sm"
              >
                从库选视频加入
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
        <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3.5 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {#each visibleClips as clip (clip.id)}
            <FavoritesCard
              {hub}
              {clip}
              selectable={isBatchMode}
              selected={selectedIds.has(clip.id)}
              removeLabel={singleRemoveLabel}
              onToggleSelect={() => toggleSelection(clip.id)}
              onRemove={(target) => void handleRemoveSingle(target)}
              onAddToFolder={(target) => (assignTargets = [target])}
            />
          {/each}
        </div>

        {#if hasMoreClips}
          <div bind:this={loadMoreSentinel} class="flex justify-center pt-2">
            <button
              type="button"
              onclick={() => (visibleLimit += FAVORITES_BATCH_SIZE)}
              class="rounded-lg border border-white/12 bg-white/6 px-4 py-2 text-xs font-medium text-zinc-200 transition hover:border-[#00aeec]/50 hover:text-white sm:text-sm"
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

{#if assignTargets}
  <FavoritesAssignModal
    clipCount={assignTargets.length}
    excludeFolderId={activeCustomFolder?.id ?? null}
    onClose={() => (assignTargets = null)}
    onSelectFolder={handleAssignToFolder}
  />
{/if}
