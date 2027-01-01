<script lang="ts">
  import { normalizeSearchString } from '#lib/utils/string-utils.ts';
  import { Icon } from '@immich/ui';
  import { mdiArrowLeft, mdiChevronDown } from '@mdi/js';
  import ClipCard from './ClipCard.svelte';
  import LibraryListRow from './LibraryListRow.svelte';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import {
    SORT_OPTIONS,
    getSourceLabel,
    isClipWatched,
    matchesClipQuery,
    sortClips,
    type AuthorWatchFilter,
    type SortOption,
    type ViewMode,
  } from './library-helpers.ts';
  import type { Clip, HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  let watchFilter = $state<AuthorWatchFilter>('all');
  let sortBy = $state<SortOption>('newest');
  let viewMode = $state<ViewMode>('grid');
  let sortMenuOpen = $state(false);
  let continuousIds = $state<string[]>([]);
  let lastAutoAdvancedId = $state('');

  const isPinned = $derived(Boolean(hub.author && hub.pinned.includes(hub.author)));

  const authorDirectory = $derived.by(() => {
    const groups = new Map<string, { name: string; total: number; unwatched: number; sources: string[] }>();
    for (const clip of hub.clips) {
      const name = clip.author.trim();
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
          sources: [clip.source],
        });
      } else {
        existing.total += 1;
        if (!watched) {
          existing.unwatched += 1;
        }
        if (!existing.sources.includes(clip.source)) {
          existing.sources.push(clip.source);
        }
      }
    }

    const queryNormalized = normalizeSearchString(hub.query);
    const pinnedSet = new Set(hub.pinned);

    return [...groups.values()]
      .filter((entry) => !queryNormalized || normalizeSearchString(entry.name).includes(queryNormalized))
      .map((entry) => ({
        ...entry,
        pinned: pinnedSet.has(entry.name),
      }))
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
    return hub.clips.filter((clip) => clip.author === hub.author);
  });

  const authorSources = $derived.by(() => {
    const seen: string[] = [];
    for (const clip of allAuthorClips) {
      if (!seen.includes(clip.source)) {
        seen.push(clip.source);
      }
    }
    return seen;
  });

  const watchedCount = $derived(allAuthorClips.filter((clip) => isClipWatched(clip.id, hub.history)).length);
  const unwatchedCount = $derived(allAuthorClips.length - watchedCount);

  const filteredClips = $derived.by(() => {
    const filtered = allAuthorClips.filter((clip) => {
      const watched = isClipWatched(clip.id, hub.history);
      if (watchFilter === 'unwatched' && watched) {
        return false;
      }
      if (watchFilter === 'watched' && !watched) {
        return false;
      }
      return matchesClipQuery(clip, hub.query);
    });
    return sortClips(filtered, sortBy);
  });

  const currentSortLabel = $derived(SORT_OPTIONS.find((option) => option.id === sortBy)?.label ?? '最新收藏');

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
    const nextClip = hub.clips.find((clip) => clip.id === nextId);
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
    const targetClip = hub.clips.find((clip) => clip.id === nextId);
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
</script>

<svelte:window
  onclick={() => {
    sortMenuOpen = false;
  }}
/>

<section class="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-3.5 py-4 sm:px-6 sm:py-6 lg:px-8">
  {#if !hub.author}
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-center gap-3">
        <button
          type="button"
          aria-label="返回视频库"
          onclick={() => void hub.navigate('library')}
          class="flex size-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#141717] text-zinc-300 transition hover:border-white/25 hover:text-white"
        >
          <Icon icon={mdiArrowLeft} size="1.1rem" aria-hidden />
        </button>
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-white sm:text-3xl">全部作者</h1>
        </div>
      </div>
      <span class="rounded-full border border-white/10 bg-[#141717] px-3 py-1 text-xs text-zinc-400 tabular-nums">
        共 {authorDirectory.length} 位作者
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
            class="rounded-full bg-[#8ce9c7] px-4 py-2 text-xs font-semibold text-[#091310]"
          >
            清除搜索
          </button>
        {/if}
      </div>
    {:else}
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {#each authorDirectory as entry (entry.name)}
          <div
            class="flex items-center justify-between gap-3 rounded-2xl border border-white/8 bg-[#121414] p-4 transition hover:border-white/20 hover:bg-[#171a1a]"
          >
            <button
              type="button"
              onclick={() => void hub.navigate('author', undefined, entry.name)}
              class="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <div
                class="flex size-11 shrink-0 items-center justify-center rounded-full border border-white/12 bg-linear-to-br from-[#23322d] to-[#131717] text-base font-bold text-[#8ce9c7]"
              >
                {entry.name.slice(0, 1).toUpperCase()}
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2">
                  <span class="truncate text-sm font-semibold text-white sm:text-base">{entry.name}</span>
                  {#if entry.pinned}
                    <span class="shrink-0 rounded-full bg-[#8ce9c7]/18 px-2 py-0.5 text-[10px] font-medium text-[#8ce9c7]">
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
                  ? 'border-[#8ce9c7]/60 bg-[#8ce9c7]/16 text-[#8ce9c7]'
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
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onclick={() => void hub.navigate('library')}
        class="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#141717] px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-white/25 hover:text-white"
      >
        <Icon icon={mdiArrowLeft} size="0.95rem" aria-hidden />
        <span>返回视频库</span>
      </button>
      <button
        type="button"
        onclick={() => void hub.navigate('author', undefined, '')}
        class="rounded-full border border-white/10 bg-[#141717] px-3 py-1.5 text-xs font-medium text-zinc-400 transition hover:border-white/25 hover:text-white"
      >
        全部作者
      </button>
    </div>

    <div
      class="flex flex-col gap-4 rounded-3xl border border-white/10 bg-linear-to-br from-[#151a19] via-[#111313] to-[#0e1010] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6"
    >
      <div class="flex min-w-0 items-center gap-4">
        <div
          class="flex size-14 shrink-0 items-center justify-center rounded-full border border-[#8ce9c7]/35 bg-[#1b2924] text-xl font-bold text-[#8ce9c7] sm:size-16 sm:text-2xl"
        >
          {hub.author.slice(0, 1).toUpperCase()}
        </div>
        <div class="min-w-0 space-y-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <h1 class="truncate text-xl font-bold tracking-tight text-white sm:text-2xl">{hub.author}</h1>
            {#each authorSources as src (src)}
              <span
                class="inline-flex items-center gap-1 rounded-full border border-white/10 bg-black/40 px-2.5 py-0.5 text-[11px] text-zinc-300"
              >
                <LibrarySourceIcon source={src} class="size-3.5" />
                <span>{getSourceLabel(src)}</span>
              </span>
            {/each}
          </div>
          <p class="text-xs text-zinc-400 tabular-nums sm:text-sm">
            共 {allAuthorClips.length} 个视频 · {unwatchedCount} 个未看 · {watchedCount} 个已看
          </p>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          aria-pressed={isPinned}
          onclick={() => void hub.togglePin(hub.author)}
          class={[
            'inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-medium transition sm:text-sm',
            isPinned
              ? 'border-[#8ce9c7]/65 bg-[#8ce9c7]/16 text-[#8ce9c7]'
              : 'border-white/12 bg-[#171a1a] text-zinc-200 hover:border-white/25 hover:text-white',
          ]}
        >
          <svg
            class="size-4"
            viewBox="0 0 24 24"
            fill={isPinned ? 'currentColor' : 'none'}
            stroke="currentColor"
            stroke-width="1.8"
            aria-hidden="true"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="m15 4.5 4.5 4.5-3.2 3.2.8 4.8-3.6-3.6-5.5 5.5v-2l3.5-3.5-3.6-3.6 4.8.8L15 4.5Z" />
          </svg>
          <span>{isPinned ? '已置顶' : '置顶作者'}</span>
        </button>

        <button
          type="button"
          disabled={filteredClips.length === 0}
          onclick={startContinuousPlay}
          class="inline-flex items-center gap-1.5 rounded-full bg-[#8ce9c7] px-4 py-2 text-xs font-semibold text-[#091310] transition hover:bg-[#a3f0d4] active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
        >
          <svg class="size-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M7 5.5v13l10-6.5-10-6.5Zm11.5 0h2v13h-2v-13Z" />
          </svg>
          <span>连续播放</span>
        </button>
      </div>
    </div>

    {#if isContinuousActive && hub.selected}
      <div
        class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#8ce9c7]/35 bg-[#121c18] px-4 py-3"
      >
        <div class="flex min-w-0 items-center gap-2.5">
          <span class="size-2 shrink-0 animate-pulse rounded-full bg-[#8ce9c7]"></span>
          <span class="shrink-0 text-xs font-semibold text-[#8ce9c7] tabular-nums">
            连播队列 {activeQueueIndex + 1} / {continuousIds.length}
          </span>
          <span class="truncate text-xs text-white sm:text-sm">{hub.selected.title}</span>
        </div>

        <div class="flex items-center gap-2">
          <button
            type="button"
            disabled={activeQueueIndex <= 0}
            onclick={() => stepContinuous(-1)}
            class="rounded-full border border-white/12 bg-black/40 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:border-white/30 disabled:opacity-35"
          >
            上一集
          </button>
          <button
            type="button"
            disabled={activeQueueIndex >= continuousIds.length - 1}
            onclick={() => stepContinuous(1)}
            class="rounded-full border border-white/12 bg-black/40 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:border-white/30 disabled:opacity-35"
          >
            下一集
          </button>
          <button
            type="button"
            onclick={() => (continuousIds = [])}
            class="rounded-full border border-white/12 bg-white/8 px-3 py-1 text-xs font-medium text-zinc-300 transition hover:bg-white/16 hover:text-white"
          >
            停止连播
          </button>
        </div>
      </div>
    {/if}

    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={watchFilter === 'all'}
          onclick={() => (watchFilter = 'all')}
          class={[
            'rounded-full border px-3.5 py-1.5 text-xs font-medium transition sm:text-sm',
            watchFilter === 'all'
              ? 'border-[#8ce9c7] bg-[#8ce9c7] font-semibold text-[#091310]'
              : 'border-white/10 bg-[#141717] text-zinc-200 hover:border-white/25 hover:bg-[#1c2020]',
          ]}
        >
          全部 ({allAuthorClips.length})
        </button>

        <button
          type="button"
          aria-pressed={watchFilter === 'unwatched'}
          onclick={() => (watchFilter = 'unwatched')}
          class={[
            'rounded-full border px-3.5 py-1.5 text-xs font-medium transition sm:text-sm',
            watchFilter === 'unwatched'
              ? 'border-[#8ce9c7] bg-[#8ce9c7] font-semibold text-[#091310]'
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
            'rounded-full border px-3.5 py-1.5 text-xs font-medium transition sm:text-sm',
            watchFilter === 'watched'
              ? 'border-[#8ce9c7] bg-[#8ce9c7] font-semibold text-[#091310]'
              : 'border-white/10 bg-[#141717] text-zinc-200 hover:border-white/25 hover:bg-[#1c2020]',
          ]}
        >
          已看 ({watchedCount})
        </button>
      </div>

      <div class="flex items-center gap-2.5">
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
                    sortBy === option.id ? 'bg-[#8ce9c7]/18 text-[#8ce9c7]' : 'text-zinc-200 hover:bg-white/8',
                  ]}
                >
                  <span>{option.label}</span>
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

    {#if hub.query.trim()}
      <div
        class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#8ce9c7]/25 bg-[#111715] px-4 py-2.5 text-xs text-zinc-300 sm:text-sm"
      >
        <span>
          搜索筛选：<strong class="font-medium text-[#8ce9c7]">{hub.query}</strong>（匹配 {filteredClips.length} 个视频）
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
        <div class="flex flex-wrap items-center gap-2">
          {#if watchFilter !== 'all'}
            <button
              type="button"
              onclick={() => (watchFilter = 'all')}
              class="rounded-full bg-[#8ce9c7] px-4 py-2 text-xs font-semibold text-[#091310]"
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
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4">
        {#each filteredClips as clip (clip.id)}
          <div
            class={[
              'rounded-2xl transition',
              isContinuousActive && hub.selected?.id === clip.id ? 'ring-2 ring-[#8ce9c7]' : '',
            ]}
          >
            <ClipCard {hub} {clip} />
          </div>
        {/each}
      </div>
    {:else}
      <div class="flex flex-col gap-2.5">
        {#each filteredClips as clip (clip.id)}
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
  {/if}
</section>
