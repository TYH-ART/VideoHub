<script lang="ts">
  import { normalizeSearchString } from '#lib/utils/string-utils.ts';
  import { Icon } from '@immich/ui';
  import { mdiArrowLeft, mdiCheck, mdiChevronDown } from '@mdi/js';
  import { SvelteSet } from 'svelte/reactivity';
  import ClipCard from './ClipCard.svelte';
  import LibraryAuthorPickModal from './LibraryAuthorPickModal.svelte';
  import LibraryListRow from './LibraryListRow.svelte';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import { artwork } from './artwork.svelte.ts';
  import { display } from './display.svelte.ts';
  import {
    SORT_OPTIONS,
    getEffectiveAuthor,
    getResponsiveGridVars,
    getSourceLabel,
    isClipWatched,
    matchesClipQuery,
    sortClips,
    type AuthorWatchFilter,
    type SortOption,
    type SourceFilter,
    type ViewMode,
  } from './library-helpers.ts';
  import type { Clip, HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  let watchFilter = $state<AuthorWatchFilter>('all');
  let sortBy = $state<SortOption>('newest');
  let viewMode = $state<ViewMode>('grid');
  let sortMenuOpen = $state(false);
  let pickModalOpen = $state(false);
  let headerAvatarFailed = $state(false);
  let continuousIds = $state<string[]>([]);
  let lastAutoAdvancedId = $state('');
  let visibleCount = $state(Math.max(24, display.batch || 72));
  let loadMoreSentinel = $state<HTMLElement | undefined>(undefined);
  const failedDirectoryAvatars = new SvelteSet<string>();

  const batchSize = $derived(Math.max(24, display.batch || 72));
  const gridVars = $derived(getResponsiveGridVars((base) => display.columns(base), display.density));
  const isPinned = $derived(Boolean(hub.author && hub.pinned.includes(hub.author)));
  const directorySources = $derived.by(() => {
    const sources: SourceFilter[] = ['all', 'bilibili', 'douyin', 'youtube'];
    for (const id of ['x', 'instagram', 'other'] as const) {
      if (hub.source === id || hub.clips.some((clip) => clip.source === id && !organizer.hidden(clip.id)))
        sources.push(id);
    }
    return sources;
  });
  const activeSource = $derived(directorySources.find((source) => source === hub.source) ?? 'all');
  const headerAvatarUrl = $derived(hub.author ? artwork.avatar(hub.author) : '');

  $effect(() => {
    void headerAvatarUrl;
    headerAvatarFailed = false;
  });

  const authorDirectory = $derived.by(() => {
    const groups = new Map<string, { name: string; total: number; unwatched: number }>();
    for (const clip of hub.clips) {
      if (organizer.hidden(clip.id)) {
        continue;
      }
      if (activeSource !== 'all' && clip.source !== activeSource) {
        continue;
      }
      const name = getEffectiveAuthor(clip, organizer.author(clip.id));
      if (!name) {
        continue;
      }
      const existing = groups.get(name);
      const watched = isClipWatched(clip.id, hub.history);
      if (!existing) {
        groups.set(name, {
          name,
          total: 1,
          unwatched: watched ? 0 : 1,
        });
      } else {
        existing.total += 1;
        if (!watched) {
          existing.unwatched += 1;
        }
      }
    }

    const queryNormalized = normalizeSearchString(hub.query);
    const pinnedSet = new Set(hub.pinned);

    return [...groups.values()]
      .filter((entry) => !queryNormalized || normalizeSearchString(entry.name).includes(queryNormalized))
      .map((entry) => {
        const avatarUrl = artwork.avatar(entry.name);
        return {
          ...entry,
          pinned: pinnedSet.has(entry.name),
          avatarUrl,
        };
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) {
          return a.pinned ? -1 : 1;
        }
        if (b.total !== a.total) {
          return b.total - a.total;
        }
        return a.name.localeCompare(b.name, 'zh-Hans-CN');
      });
  });

  const allAuthorClips = $derived.by(() => {
    if (!hub.author) {
      return [];
    }
    return hub.clips.filter(
      (clip) => !organizer.hidden(clip.id) && getEffectiveAuthor(clip, organizer.author(clip.id)) === hub.author,
    );
  });

  const platformMatchedClips = $derived.by(() => {
    if (activeSource === 'all') {
      return allAuthorClips;
    }
    return allAuthorClips.filter((clip) => clip.source === activeSource);
  });

  const watchedCount = $derived(platformMatchedClips.filter((clip) => isClipWatched(clip.id, hub.history)).length);
  const unwatchedCount = $derived(platformMatchedClips.length - watchedCount);

  const filteredClips = $derived.by(() => {
    const filtered = platformMatchedClips.filter((clip) => {
      const watched = isClipWatched(clip.id, hub.history);
      if (watchFilter === 'unwatched' && watched) {
        return false;
      }
      if (watchFilter === 'watched' && !watched) {
        return false;
      }
      return matchesClipQuery(clip, hub.query, organizer.author(clip.id));
    });
    return sortClips(filtered, sortBy);
  });

  const visibleClips = $derived(filteredClips.slice(0, visibleCount));
  const hasMore = $derived(visibleCount < filteredClips.length);
  const currentSortLabel = $derived(SORT_OPTIONS.find((option) => option.id === sortBy)?.label ?? '最新入库');

  const activeQueueIndex = $derived.by(() => {
    if (!hub.selected || continuousIds.length === 0) {
      return -1;
    }
    return continuousIds.indexOf(hub.selected.id);
  });

  const isContinuousActive = $derived(continuousIds.length > 0 && activeQueueIndex !== -1 && hub.selected !== null);
  $effect(() => {
    void hub.author;
    watchFilter = 'all';
    continuousIds = [];
    lastAutoAdvancedId = '';
    pickModalOpen = false;
  });

  $effect(() => {
    void hub.author;
    void activeSource;
    void watchFilter;
    void sortBy;
    void hub.query;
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

  $effect(() => {
    if (!hub.selected) {
      if (continuousIds.length > 0) {
        continuousIds = [];
      }
      lastAutoAdvancedId = '';
      return;
    }

    if (continuousIds.length === 0) {
      return;
    }

    const currentClip = hub.selected;
    const index = continuousIds.indexOf(currentClip.id);
    if (index === -1) {
      return;
    }

    const entry = hub.history[currentClip.id];
    const total = entry && entry.duration > 0 ? entry.duration : currentClip.duration;
    if (!entry || total <= 0 || entry.time < total - 1.5) {
      return;
    }

    if (lastAutoAdvancedId === currentClip.id) {
      return;
    }
    lastAutoAdvancedId = currentClip.id;

    const nextId = continuousIds[index + 1];
    if (!nextId) {
      continuousIds = [];
      return;
    }
    const nextClip = hub.clips.find((clip) => clip.id === nextId && !organizer.hidden(clip.id));
    if (nextClip) {
      void hub.play(nextClip);
    } else {
      continuousIds = [];
    }
  });

  function startContinuousPlay() {
    if (filteredClips.length === 0) {
      return;
    }
    const queue = filteredClips.map((clip) => clip.id);
    continuousIds = queue;
    lastAutoAdvancedId = '';
    const firstClip =
      watchFilter === 'all'
        ? (filteredClips.find((clip) => !isClipWatched(clip.id, hub.history)) ?? filteredClips[0])
        : filteredClips[0];
    if (firstClip) {
      void hub.play(firstClip);
    }
  }

  function stepContinuous(offset: -1 | 1) {
    if (activeQueueIndex === -1) {
      return;
    }
    const nextId = continuousIds[activeQueueIndex + offset];
    if (!nextId) {
      return;
    }
    const targetClip = hub.clips.find((clip) => clip.id === nextId && !organizer.hidden(clip.id));
    if (targetClip) {
      lastAutoAdvancedId = '';
      void hub.play(targetClip);
    }
  }

  function playFromList(clip: Clip) {
    if (continuousIds.length > 0 && continuousIds.includes(clip.id)) {
      lastAutoAdvancedId = '';
    }
    void hub.play(clip);
  }

  function navigateToImportForAuthor() {
    if (typeof globalThis.sessionStorage !== 'undefined' && hub.author) {
      globalThis.sessionStorage.setItem('vh-import-author', hub.author);
    }
    void hub.navigate('import');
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

<section
  class="mx-auto flex w-full max-w-[1440px] min-w-0 flex-col gap-3.5 px-2.5 py-3 sm:gap-5 sm:px-6 sm:py-5 lg:px-8"
>
  {#if !hub.author}
    <div class="flex min-w-0 items-center justify-between gap-2">
      <div class="flex min-w-0 items-center gap-2 scrollbar-hidden flex-nowrap overflow-x-auto">
        <button
          type="button"
          title="返回视频库"
          aria-label="返回视频库"
          onclick={() => void hub.navigate('library', activeSource)}
          class="flex size-8 shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#141717] text-zinc-300 transition hover:border-white/30 hover:text-white sm:size-9"
        >
          <Icon icon={mdiArrowLeft} size="1rem" aria-hidden />
        </button>

        {#each directorySources as src (src)}
          <button
            type="button"
            title={getSourceLabel(src)}
            aria-label={getSourceLabel(src)}
            aria-pressed={activeSource === src}
            onclick={() => void hub.navigate('author', src, '')}
            class={[
              'inline-flex shrink-0 items-center justify-center gap-1 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition sm:px-3.5 sm:py-1.5 sm:text-sm',
              activeSource === src
                ? 'border-white bg-white font-semibold text-black'
                : 'border-white/10 bg-[#141717] text-zinc-200 hover:border-white/25 hover:text-white',
            ]}
          >
            {#if src === 'all'}
              <span>全部</span>
            {:else}
              <LibrarySourceIcon source={src} active={activeSource === src} class="size-4" />
            {/if}
          </button>
        {/each}
      </div>

      <span
        class="shrink-0 rounded-full border border-white/10 bg-[#141717] px-2.5 py-1 text-xs text-zinc-400 tabular-nums"
      >
        {authorDirectory.length} 位作者
      </span>
    </div>

    {#if authorDirectory.length === 0}
      <div
        class="flex flex-col items-center justify-center gap-3 rounded-3xl border border-white/8 bg-[#111313] px-6 py-16 text-center"
      >
        <h2 class="text-base font-semibold text-white">暂无匹配的作者</h2>
        {#if hub.query.trim()}
          <button
            type="button"
            onclick={() => (hub.query = '')}
            class="rounded-full bg-white px-4 py-2 text-xs font-semibold text-black"
          >
            清除搜索
          </button>
        {/if}
      </div>
    {:else}
      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
        {#each authorDirectory as entry (entry.name)}
          <div
            class="flex items-center justify-between gap-3 rounded-2xl border border-white/8 bg-[#121414] p-3.5 transition hover:border-white/20 hover:bg-[#17191a] sm:p-4"
          >
            <button
              type="button"
              onclick={() => void hub.navigate('author', activeSource, entry.name)}
              class="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              {#if display.avatarMode !== 'none' && entry.avatarUrl && !failedDirectoryAvatars.has(entry.name)}
                <img
                  src={entry.avatarUrl}
                  alt={entry.name}
                  loading="lazy"
                  decoding="async"
                  onerror={() => failedDirectoryAvatars.add(entry.name)}
                  class="size-10 shrink-0 rounded-full object-cover ring-1 ring-white/15 sm:size-11"
                />
              {:else if display.avatarMode === 'all'}
                <div
                  class="flex size-10 shrink-0 items-center justify-center rounded-full border border-white/12 bg-zinc-800 text-sm font-bold text-zinc-100 sm:size-11 sm:text-base"
                >
                  {entry.name.slice(0, 1).toUpperCase()}
                </div>
              {/if}

              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2">
                  <span class="truncate text-sm font-semibold text-white sm:text-base">{entry.name}</span>
                  {#if entry.pinned}
                    <span class="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-medium text-white">
                      置顶
                    </span>
                  {/if}
                </div>
                <p class="mt-0.5 text-xs text-zinc-400 tabular-nums">
                  {entry.total} 个视频 · {entry.unwatched} 未看
                </p>
              </div>
            </button>

            <button
              type="button"
              aria-label={entry.pinned ? `取消置顶 ${entry.name}` : `置顶 ${entry.name}`}
              aria-pressed={entry.pinned}
              onclick={() => void hub.togglePin(entry.name)}
              class={[
                'shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition',
                entry.pinned
                  ? 'border-white bg-white font-semibold text-black'
                  : 'border-white/10 bg-[#191c1c] text-zinc-300 hover:border-white/25 hover:text-white',
              ]}
            >
              {entry.pinned ? '已置顶' : '置顶'}
            </button>
          </div>
        {/each}
      </div>
    {/if}
  {:else}
    <div
      class="flex flex-col gap-3 rounded-2xl border border-white/10 bg-linear-to-br from-zinc-900/90 via-[#121313] to-[#0c0d0d] p-3.5 sm:flex-row sm:items-center sm:justify-between sm:rounded-3xl sm:p-5"
    >
      <div class="flex min-w-0 items-center gap-3 sm:gap-4">
        <button
          type="button"
          title="返回视频库"
          aria-label="返回视频库"
          onclick={() => void hub.navigate('library', activeSource)}
          class="flex size-8 shrink-0 items-center justify-center rounded-full border border-white/12 bg-black/50 text-zinc-300 transition hover:border-white/30 hover:text-white sm:size-9"
        >
          <Icon icon={mdiArrowLeft} size="1rem" aria-hidden />
        </button>

        <button
          type="button"
          title="编辑作者头像"
          aria-label="编辑作者头像"
          onclick={() => artwork.editAvatar(hub.author)}
          class="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/18 bg-zinc-800 text-lg font-bold text-zinc-100 transition hover:border-white/45 sm:size-14 sm:text-xl"
        >
          {#if headerAvatarUrl && !headerAvatarFailed}
            <img
              src={headerAvatarUrl}
              alt={hub.author}
              onerror={() => {
                headerAvatarFailed = true;
              }}
              class="size-full object-cover"
            />
          {:else}
            <span>{hub.author.slice(0, 1).toUpperCase()}</span>
          {/if}
        </button>

        <div class="min-w-0 space-y-1">
          <h1 class="truncate text-lg font-bold tracking-tight text-white sm:text-2xl">{hub.author}</h1>
          <p class="text-xs text-zinc-400 tabular-nums sm:text-sm">
            {platformMatchedClips.length} 个视频 · {unwatchedCount} 未看 · {watchedCount} 已看
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onclick={() => artwork.editAvatar(hub.author)}
          class="rounded-full border border-white/15 bg-[#171919] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/35 hover:text-white"
        >
          编辑头像
        </button>

        {#if headerAvatarUrl}
          <button
            type="button"
            onclick={() => artwork.clearAvatar(hub.author)}
            class="rounded-full border border-white/15 bg-[#171919] px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-rose-400/50 hover:text-rose-200"
          >
            清头像
          </button>
        {/if}

        <button
          type="button"
          onclick={() => (pickModalOpen = true)}
          class="rounded-full border border-white/20 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/20 sm:text-sm"
        >
          添加作品
        </button>

        <button
          type="button"
          onclick={navigateToImportForAuthor}
          class="rounded-full border border-white/15 bg-[#171919] px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/35 hover:text-white sm:text-sm"
        >
          导入作品
        </button>

        <button
          type="button"
          aria-pressed={isPinned}
          onclick={() => void hub.togglePin(hub.author)}
          class={[
            'inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition sm:px-4 sm:py-2 sm:text-sm',
            isPinned
              ? 'border-white bg-white font-semibold text-black'
              : 'border-white/12 bg-[#171919] text-zinc-200 hover:border-white/30 hover:text-white',
          ]}
        >
          <svg
            class="size-3.5 sm:size-4"
            viewBox="0 0 24 24"
            fill={isPinned ? 'currentColor' : 'none'}
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="m15 4.5 4.5 4.5-3.2 3.2.8 4.8-3.6-3.6-5.5 5.5v-2l3.5-3.5-3.6-3.6 4.8.8L15 4.5Z"
            />
          </svg>
          <span>{isPinned ? '已置顶' : '置顶作者'}</span>
        </button>

        <button
          type="button"
          disabled={filteredClips.length === 0}
          onclick={startContinuousPlay}
          class="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 sm:px-4 sm:py-2 sm:text-sm"
        >
          <svg class="size-3.5 sm:size-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M7 5.5v13l10-6.5-10-6.5Zm11.5 0h2v13h-2v-13Z" />
          </svg>
          <span>连续播放</span>
        </button>
      </div>
    </div>

    {#if isContinuousActive && hub.selected}
      <div
        class="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-white/20 bg-zinc-900/95 px-3.5 py-2.5 sm:px-4 sm:py-3"
      >
        <div class="flex min-w-0 items-center gap-2">
          <span class="size-2 shrink-0 animate-pulse rounded-full bg-white"></span>
          <span class="shrink-0 text-xs font-semibold text-white tabular-nums">
            连播队列 {activeQueueIndex + 1} / {continuousIds.length}
          </span>
          <span class="truncate text-xs text-zinc-200 sm:text-sm">{hub.selected.title}</span>
        </div>

        <div class="flex items-center gap-2">
          <button
            type="button"
            disabled={activeQueueIndex <= 0}
            onclick={() => stepContinuous(-1)}
            class="rounded-full border border-white/15 bg-black/50 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:border-white/35 disabled:opacity-35"
          >
            上一集
          </button>
          <button
            type="button"
            disabled={activeQueueIndex >= continuousIds.length - 1}
            onclick={() => stepContinuous(1)}
            class="rounded-full border border-white/15 bg-black/50 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:border-white/35 disabled:opacity-35"
          >
            下一集
          </button>
          <button
            type="button"
            onclick={() => (continuousIds = [])}
            class="rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-medium text-white transition hover:bg-white/20"
          >
            停止连播
          </button>
        </div>
      </div>
    {/if}

    <div class="flex min-w-0 items-center justify-between gap-2">
      <div class="flex min-w-0 items-center gap-1.5 scrollbar-hidden flex-nowrap overflow-x-auto">
        <button
          type="button"
          aria-pressed={watchFilter === 'all'}
          onclick={() => (watchFilter = 'all')}
          class={[
            'shrink-0 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition sm:px-3.5 sm:py-1.5 sm:text-sm',
            watchFilter === 'all'
              ? 'border-white bg-white font-semibold text-black'
              : 'border-white/10 bg-[#141717] text-zinc-200 hover:border-white/25 hover:bg-[#1c2020]',
          ]}
        >
          全部 ({platformMatchedClips.length})
        </button>

        <button
          type="button"
          aria-pressed={watchFilter === 'unwatched'}
          onclick={() => (watchFilter = 'unwatched')}
          class={[
            'shrink-0 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition sm:px-3.5 sm:py-1.5 sm:text-sm',
            watchFilter === 'unwatched'
              ? 'border-white bg-white font-semibold text-black'
              : 'border-white/10 bg-[#141717] text-zinc-200 hover:border-white/25 hover:bg-[#1c2020]',
          ]}
        >
          未看 ({unwatchedCount})
        </button>

        <button
          type="button"
          aria-pressed={watchFilter === 'watched'}
          onclick={() => (watchFilter = 'watched')}
          class={[
            'shrink-0 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition sm:px-3.5 sm:py-1.5 sm:text-sm',
            watchFilter === 'watched'
              ? 'border-white bg-white font-semibold text-black'
              : 'border-white/10 bg-[#141717] text-zinc-200 hover:border-white/25 hover:bg-[#1c2020]',
          ]}
        >
          已看 ({watchedCount})
        </button>
      </div>

      <div class="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
        <div class="relative">
          <button
            type="button"
            aria-expanded={sortMenuOpen}
            aria-haspopup="listbox"
            onclick={(event) => {
              event.stopPropagation();
              sortMenuOpen = !sortMenuOpen;
            }}
            class="inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#141717] px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:border-white/25 hover:text-white sm:px-3 sm:py-1.5 sm:text-sm"
          >
            <span>{currentSortLabel}</span>
            <Icon
              icon={mdiChevronDown}
              size="0.95rem"
              class={sortMenuOpen ? 'rotate-180 transition-transform' : 'transition-transform'}
              aria-hidden
            />
          </button>

          {#if sortMenuOpen}
            <div
              role="listbox"
              aria-label="作者视频排序"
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
                    sortBy === option.id ? 'bg-white font-semibold text-black' : 'text-zinc-200 hover:bg-white/8',
                  ]}
                >
                  <span>{option.label}</span>
                  {#if sortBy === option.id}
                    <Icon icon={mdiCheck} size="0.85rem" class="text-black" aria-hidden />
                  {/if}
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <div class="flex items-center gap-0.5 rounded-full border border-white/10 bg-[#141717] p-0.5">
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
          搜索筛选：<strong class="font-medium text-white">{hub.query}</strong>（匹配 {filteredClips.length} 个视频）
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

    {#if filteredClips.length === 0}
      <div
        class="flex flex-col items-center justify-center gap-3 rounded-3xl border border-white/8 bg-[#111313] px-6 py-16 text-center"
      >
        <h2 class="text-base font-semibold text-white">
          {watchFilter === 'unwatched'
            ? '该作者的视频已全部看完'
            : watchFilter === 'watched'
              ? '暂无已看视频'
              : '暂无符合条件的视频'}
        </h2>
        <div class="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onclick={() => (pickModalOpen = true)}
            class="rounded-full bg-white px-4 py-2 text-xs font-semibold text-black"
          >
            添加作品
          </button>
          {#if activeSource !== 'all'}
            <button
              type="button"
              onclick={() => void hub.navigate('author', 'all', hub.author)}
              class="rounded-full border border-white/15 bg-white/8 px-4 py-2 text-xs font-medium text-white"
            >
              查看全部平台
            </button>
          {/if}
          {#if watchFilter !== 'all'}
            <button
              type="button"
              onclick={() => (watchFilter = 'all')}
              class="rounded-full border border-white/15 bg-white/8 px-4 py-2 text-xs font-medium text-white"
            >
              查看全部视频
            </button>
          {/if}
          {#if hub.query.trim()}
            <button
              type="button"
              onclick={() => (hub.query = '')}
              class="rounded-full border border-white/15 bg-white/8 px-4 py-2 text-xs font-medium text-white"
            >
              清除搜索
            </button>
          {/if}
        </div>
      </div>
    {:else if viewMode === 'grid'}
      <div
        class="hub-dynamic-grid grid gap-2.5 sm:gap-4"
        style:--grid-cols-mobile={gridVars.mobile}
        style:--grid-cols-sm={gridVars.sm}
        style:--grid-cols-lg={gridVars.lg}
        style:--grid-cols-xl={gridVars.xl}
      >
        {#each visibleClips as clip (clip.id)}
          <div
            class={[
              'rounded-2xl transition',
              isContinuousActive && hub.selected?.id === clip.id ? 'ring-2 ring-white' : '',
            ]}
          >
            <ClipCard {hub} {clip} />
          </div>
        {/each}
      </div>
    {:else}
      <div class="flex flex-col gap-2.5">
        {#each visibleClips as clip (clip.id)}
          <LibraryListRow
            {hub}
            {clip}
            historyEntry={hub.history[clip.id]}
            activePlaying={isContinuousActive && hub.selected?.id === clip.id}
            onPlay={playFromList}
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
  {/if}
</section>

{#if pickModalOpen && hub.author}
  <LibraryAuthorPickModal
    {hub}
    authorName={hub.author}
    onClose={() => (pickModalOpen = false)}
    onImportNew={navigateToImportForAuthor}
  />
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
