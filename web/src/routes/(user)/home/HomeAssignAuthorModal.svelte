<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiCheck, mdiClose, mdiMagnify, mdiPlay } from '@mdi/js';
  import { SvelteSet } from 'svelte/reactivity';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import { collectUnassignedClips } from './authors.svelte.ts';
  import { formatClipDate, formatDuration, getSourceLabel, matchesClipQuery } from './library-helpers.ts';
  import type { HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
    open: boolean;
    onClose: () => void;
  }

  let { hub, open, onClose }: Props = $props();

  const BATCH_SIZE = 36;

  let filterQuery = $state('');
  let visibleCount = $state(BATCH_SIZE);
  let failedCovers = $state<Record<string, boolean>>({});
  let scrollContainer = $state<HTMLElement | undefined>(undefined);
  let loadMoreSentinel = $state<HTMLElement | undefined>(undefined);
  const selectedIds = new SvelteSet<string>();

  const unassignedClips = $derived(collectUnassignedClips(hub.clips, hub.source));
  const filteredClips = $derived(
    filterQuery.trim() ? unassignedClips.filter((clip) => matchesClipQuery(clip, filterQuery)) : unassignedClips,
  );
  const visibleClips = $derived(filteredClips.slice(0, visibleCount));
  const hasMore = $derived(visibleCount < filteredClips.length);
  const selectedClips = $derived(unassignedClips.filter((clip) => selectedIds.has(clip.id)));
  const allFilteredSelected = $derived(
    filteredClips.length > 0 && filteredClips.every((clip) => selectedIds.has(clip.id)),
  );
  const platformTitle = $derived(hub.source === 'all' ? '全部平台' : getSourceLabel(hub.source));

  $effect(() => {
    if (!open) {
      return;
    }
    void hub.source;
    filterQuery = '';
    visibleCount = BATCH_SIZE;
    selectedIds.clear();
  });

  $effect(() => {
    void filterQuery;
    visibleCount = BATCH_SIZE;
    scrollContainer?.scrollTo({ top: 0 });
  });

  $effect(() => {
    const container = scrollContainer;
    const sentinel = loadMoreSentinel;
    if (!open || !container || !sentinel || !hasMore || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          visibleCount = Math.min(filteredClips.length, visibleCount + BATCH_SIZE);
        }
      },
      { root: container, rootMargin: '140px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  });

  function toggleClip(id: string) {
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
      return;
    }
    for (const clip of filteredClips) {
      selectedIds.add(clip.id);
    }
  }

  function handleScroll() {
    if (!scrollContainer || !hasMore) {
      return;
    }
    const { scrollTop, clientHeight, scrollHeight } = scrollContainer;
    if (scrollTop + clientHeight >= scrollHeight - 80) {
      visibleCount = Math.min(filteredClips.length, visibleCount + BATCH_SIZE);
    }
  }

  function handleProceed() {
    if (selectedClips.length === 0) {
      return;
    }
    const picked = [...selectedClips];
    onClose();
    organizer.open(picked, 'author');
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (open && event.key === 'Escape') {
      onClose();
    }
  }}
/>

{#if open}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-5"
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
      aria-labelledby="assign-author-modal-title"
      class="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#141717] text-zinc-100 shadow-2xl"
    >
      <div class="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3.5 sm:px-5">
        <div class="flex min-w-0 items-center gap-2">
          {#if hub.source !== 'all'}
            <LibrarySourceIcon source={hub.source} class="size-4 shrink-0" />
          {/if}
          <div class="min-w-0">
            <h2 id="assign-author-modal-title" class="truncate text-base font-semibold text-white">
              选择未归属作品 · {platformTitle}
            </h2>
            <p class="truncate text-xs text-zinc-400">先多选作品，再新建或分配到作者</p>
          </div>
        </div>

        <button
          type="button"
          aria-label="关闭窗口"
          onclick={onClose}
          class="flex size-8 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
        >
          <Icon icon={mdiClose} size="1.15rem" aria-hidden />
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-2 border-b border-white/[0.06] px-4 py-2.5 sm:px-5">
        <div
          class="flex h-9 min-w-44 flex-1 items-center gap-2 rounded-full border border-white/10 bg-black/35 px-3 focus-within:border-white/40"
        >
          <Icon icon={mdiMagnify} size="1rem" class="shrink-0 text-zinc-400" aria-hidden />
          <input
            type="search"
            bind:value={filterQuery}
            placeholder="筛选标题或标签…"
            aria-label="筛选未归属作品"
            class="min-w-0 flex-1 appearance-none bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none sm:text-sm [&::-webkit-search-cancel-button]:hidden"
          />
          {#if filterQuery}
            <button
              type="button"
              aria-label="清空筛选"
              onclick={() => (filterQuery = '')}
              class="flex size-5 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <Icon icon={mdiClose} size="0.8rem" aria-hidden />
            </button>
          {/if}
        </div>

        <div class="flex items-center gap-1.5">
          <button
            type="button"
            disabled={filteredClips.length === 0}
            onclick={toggleSelectAllFiltered}
            class="rounded-full border border-white/12 bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-200 transition hover:bg-white/10 disabled:opacity-40"
          >
            {allFilteredSelected ? '取消全选' : '全选当前'}
          </button>

          {#if selectedIds.size > 0}
            <button
              type="button"
              onclick={() => selectedIds.clear()}
              class="rounded-full border border-white/12 bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-300 transition hover:bg-white/10"
            >
              清空
            </button>
          {/if}
        </div>
      </div>

      <div
        bind:this={scrollContainer}
        onscroll={handleScroll}
        class="min-h-48 flex-1 overflow-y-auto p-3 immich-scrollbar sm:p-4"
      >
        {#if unassignedClips.length === 0}
          <div class="py-12 text-center text-sm text-zinc-500">当前平台暂无未归属作品</div>
        {:else if filteredClips.length === 0}
          <div class="py-12 text-center text-sm text-zinc-500">没有匹配的未归属作品</div>
        {:else}
          <ul class="flex flex-col gap-1.5">
            {#each visibleClips as clip (clip.id)}
              {@const checked = selectedIds.has(clip.id)}
              {@const hasCover = Boolean(clip.cover) && !failedCovers[clip.cover]}
              {@const publishedDate = formatClipDate(clip)}
              <li>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  onclick={() => toggleClip(clip.id)}
                  class={[
                    'flex w-full items-center gap-3 rounded-xl border p-2 text-left transition',
                    checked
                      ? 'border-white/60 bg-white/[0.12]'
                      : 'border-white/[0.06] bg-black/25 hover:border-white/15 hover:bg-white/[0.05]',
                  ]}
                >
                  <span
                    class={[
                      'flex size-5 shrink-0 items-center justify-center rounded-md border transition',
                      checked ? 'border-white bg-white text-zinc-950' : 'border-white/25 bg-black/40',
                    ]}
                    aria-hidden="true"
                  >
                    {#if checked}
                      <Icon icon={mdiCheck} size="0.85rem" aria-hidden />
                    {/if}
                  </span>

                  <div class="relative h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                    {#if hasCover}
                      <img
                        src={clip.cover}
                        alt={clip.title || '作品封面'}
                        loading="lazy"
                        onerror={() => {
                          failedCovers = { ...failedCovers, [clip.cover]: true };
                        }}
                        class="size-full object-cover"
                      />
                    {:else}
                      <div class="flex size-full items-center justify-center text-zinc-500">
                        <Icon icon={mdiPlay} size="1.15rem" aria-hidden />
                      </div>
                    {/if}
                    {#if clip.duration > 0}
                      <span
                        class="absolute right-1 bottom-1 rounded bg-black/75 px-1 py-0.5 text-[10px]/3 font-medium text-white tabular-nums"
                      >
                        {formatDuration(clip.duration)}
                      </span>
                    {/if}
                  </div>

                  <div class="min-w-0 flex-1">
                    <p class="truncate text-sm font-medium text-zinc-100">{clip.title || '未命名作品'}</p>
                    <div class="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                      <span>{getSourceLabel(clip.source)}</span>
                      {#if publishedDate}
                        <span class="tabular-nums">{publishedDate}</span>
                      {/if}
                    </div>
                  </div>
                </button>
              </li>
            {/each}
          </ul>

          {#if hasMore}
            <div bind:this={loadMoreSentinel} class="flex justify-center pt-3">
              <button
                type="button"
                onclick={() => (visibleCount = Math.min(filteredClips.length, visibleCount + BATCH_SIZE))}
                class="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs text-zinc-400 transition hover:bg-white/10 hover:text-white"
              >
                加载更多 ({filteredClips.length - visibleCount})
              </button>
            </div>
          {/if}
        {/if}
      </div>

      <div class="flex items-center justify-between gap-3 border-t border-white/[0.08] px-4 py-3 sm:px-5">
        <span class="text-xs text-zinc-400 tabular-nums">
          已选 {selectedIds.size} / {unassignedClips.length} 个未归属作品
        </span>

        <div class="flex items-center gap-2">
          <button
            type="button"
            onclick={onClose}
            class="rounded-full border border-white/12 bg-white/[0.05] px-4 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10 sm:text-sm"
          >
            取消
          </button>
          <button
            type="button"
            disabled={selectedClips.length === 0}
            onclick={handleProceed}
            class="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            新建/分配作者 ({selectedClips.length})
          </button>
        </div>
      </div>
    </div>
  </div>
{/if}
