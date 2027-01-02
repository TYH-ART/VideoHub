<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiArrowLeft, mdiClose, mdiMagnify } from '@mdi/js';
  import type { Clip, HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  let searchQuery = $state('');

  const clipIndex = $derived.by(() => {
    const map = new Map<string, Clip>();
    for (const clip of hub.clips) {
      map.set(clip.id, clip);
    }
    const cinemaClips = (hub as HubModel & { cinemaClips?: Clip[] }).cinemaClips;
    if (Array.isArray(cinemaClips)) {
      for (const clip of cinemaClips) {
        if (!map.has(clip.id)) {
          map.set(clip.id, clip);
        }
      }
    }
    return map;
  });

  const removedIds = $derived(organizer.removed);

  const items = $derived(
    removedIds.map((id) => {
      const clip = clipIndex.get(id);
      const customAuthor = organizer.author(id).trim();
      const author = customAuthor || clip?.author?.trim() || '';
      const title = organizer.title(id).trim() || clip?.title?.trim() || id;
      return { id, title, author };
    }),
  );

  const normalizedQuery = $derived(searchQuery.trim().toLowerCase());

  const filteredItems = $derived.by(() => {
    if (!normalizedQuery) {
      return items;
    }
    const terms = normalizedQuery.split(/\s+/).filter(Boolean);
    return items.filter((item) => {
      const haystack = `${item.title} ${item.author} ${item.id}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  });

  const isFiltered = $derived(normalizedQuery.length > 0);
</script>

<section
  aria-label="回收站"
  class="mx-auto flex w-full max-w-4xl flex-col gap-5 px-3 py-4 sm:px-6 sm:py-6"
>
  <header class="flex flex-wrap items-center justify-between gap-3">
    <div class="flex min-w-0 items-center gap-3">
      <button
        type="button"
        aria-label="返回首页"
        onclick={() => hub.navigate('home', 'all')}
        class="flex size-9 shrink-0 items-center justify-center rounded-full border border-white/12 bg-[#141414] text-zinc-200 transition hover:border-white/30 hover:bg-white/10 hover:text-white"
      >
        <Icon icon={mdiArrowLeft} size="1.1rem" aria-hidden />
      </button>

      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <h1 class="text-xl font-bold tracking-tight text-white sm:text-2xl">回收站</h1>
          <span class="rounded-full border border-white/12 bg-[#141414] px-2.5 py-0.5 text-xs text-zinc-300 tabular-nums">
            {removedIds.length} 项
          </span>
        </div>
        <p class="text-xs text-zinc-400">仅隐藏展示，绝不删除磁盘原文件，可随时逐条或全部恢复</p>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onclick={() => hub.navigate('settings')}
        class="rounded-full border border-white/12 bg-[#141414] px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/30 hover:bg-white/10 hover:text-white"
      >
        前往设置
      </button>

      {#if isFiltered && filteredItems.length > 0 && filteredItems.length < items.length}
        <button
          type="button"
          onclick={() => organizer.restore(filteredItems.map((item) => item.id))}
          class="rounded-full border border-white/25 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/20"
        >
          恢复筛选 ({filteredItems.length})
        </button>
      {/if}

      <button
        type="button"
        disabled={removedIds.length === 0}
        onclick={() => organizer.restore([...removedIds])}
        class="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
      >
        全部恢复
      </button>
    </div>
  </header>

  <div
    class="flex items-center gap-2 rounded-2xl border border-white/10 bg-[#141414] px-3.5 py-2.5 focus-within:border-white/40"
  >
    <Icon icon={mdiMagnify} size="1.05rem" class="shrink-0 text-zinc-400" aria-hidden />
    <input
      type="search"
      bind:value={searchQuery}
      placeholder="搜索回收站作品标题、作者或 ID…"
      aria-label="搜索回收站"
      class="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
    />
    {#if searchQuery}
      <button
        type="button"
        aria-label="清空回收站搜索"
        onclick={() => (searchQuery = '')}
        class="flex size-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-zinc-300 transition hover:bg-white/20 hover:text-white"
      >
        <Icon icon={mdiClose} size="0.85rem" aria-hidden />
      </button>
    {/if}
  </div>

  {#if removedIds.length === 0}
    <div
      class="flex flex-col items-center justify-center gap-3.5 rounded-2xl border border-white/10 bg-[#141414] px-6 py-16 text-center"
    >
      <div class="flex size-12 items-center justify-center rounded-full border border-white/12 bg-white/[0.04] text-zinc-300">
        <svg class="size-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"
          />
        </svg>
      </div>
      <div class="space-y-1">
        <h2 class="text-base font-semibold text-white">回收站为空</h2>
        <p class="text-xs text-zinc-400 sm:text-sm">已移出的作品会出现在这里，原始媒体文件始终保留在磁盘上</p>
      </div>
      <button
        type="button"
        onclick={() => hub.navigate('home', 'all')}
        class="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200"
      >
        返回首页
      </button>
    </div>
  {:else if filteredItems.length === 0}
    <div
      class="flex flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-[#141414] px-6 py-14 text-center"
    >
      <p class="text-sm font-medium text-white">未找到匹配「{searchQuery.trim()}」的作品</p>
      <button
        type="button"
        onclick={() => (searchQuery = '')}
        class="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200"
      >
        清空搜索
      </button>
    </div>
  {:else}
    <div class="overflow-hidden rounded-2xl border border-white/10 bg-[#141414]">
      <div class="flex items-center justify-between gap-2 border-b border-white/[0.06] bg-white/[0.02] px-4 py-2.5 text-xs text-zinc-400 sm:px-5">
        <span class="tabular-nums">
          {isFiltered ? `匹配 ${filteredItems.length} / ${items.length} 项` : `共 ${items.length} 个已移出作品`}
        </span>
      </div>

      <ul class="divide-y divide-white/[0.06]">
        {#each filteredItems as item (item.id)}
          <li class="flex items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-white/[0.03] sm:px-5">
            <div class="min-w-0 space-y-0.5">
              <p class="truncate text-sm font-medium text-white">{item.title}</p>
              <p class="truncate text-xs text-zinc-500 tabular-nums">
                {#if item.author}
                  <span>{item.author}</span>
                  <span class="mx-1.5" aria-hidden="true">·</span>
                {/if}
                <span>{item.id}</span>
              </p>
            </div>

            <button
              type="button"
              aria-label={`恢复 ${item.title}`}
              onclick={() => organizer.restore([item.id])}
              class="shrink-0 rounded-full border border-white/15 bg-white/[0.06] px-3.5 py-1.5 text-xs font-medium text-white transition hover:border-white hover:bg-white hover:text-black"
            >
              恢复
            </button>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
</section>
