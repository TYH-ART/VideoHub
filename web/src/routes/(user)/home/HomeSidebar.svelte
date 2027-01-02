<script lang="ts">
  import AuthorAvatar from './AuthorAvatar.svelte';
  import HomeAssignAuthorModal from './HomeAssignAuthorModal.svelte';
  import { authorOrders, collectUnassignedClips } from './authors.svelte.ts';
  import { getSourceLabel } from './library-helpers.ts';
  import type { HubModel } from './model.svelte.ts';

  let { hub, hidden = false }: { hub: HubModel; hidden?: boolean } = $props();

  let assigning = $state(false);
  let query = $state('');
  let limit = $state(40);
  let listEl = $state<HTMLElement>();
  let lastSource = hub.source;
  const unassigned = $derived(collectUnassignedClips(hub.clips, hub.source).length);
  const pinnedAuthors = $derived(hub.explicitPinned);
  const entries = $derived(authorOrders.getSortedAuthors(hub.clips, hub.source, pinnedAuthors));
  const filtered = $derived(entries.filter((a) => a.name.toLowerCase().includes(query.trim().toLowerCase())));
  $effect(() => {
    const currentSource = hub.source;
    if (currentSource !== lastSource) {
      lastSource = currentSource;
      query = '';
      limit = 40;
      listEl?.scrollTo(0, 0);
    }
  });
</script>

<aside
  aria-label="作者侧栏"
  {hidden}
  class={[
    'absolute inset-y-0 left-0 z-20 w-[min(264px,85vw)] shrink-0 flex-col gap-2 border-r border-white/[0.06] bg-[#0d0d10] px-3 py-4 pl-[max(.75rem,env(safe-area-inset-left))] md:static md:w-48 md:bg-transparent lg:w-56',
    hidden ? 'hidden' : 'flex',
  ]}
>
  <section aria-label={getSourceLabel(hub.source) + '作者'} class="flex h-full min-h-0 flex-col gap-2">
    <h2 class="px-2 text-xs font-semibold tracking-wide text-zinc-400">
      {getSourceLabel(hub.source) + '作者'}
    </h2>
    <input
      type="search"
      placeholder="搜索作者"
      aria-label="搜索作者"
      bind:value={query}
      oninput={() => (limit = 40)}
      class="mb-2 h-9 shrink-0 w-full rounded-xl bg-white/5 px-3 text-sm"
    />
    <div bind:this={listEl} class="min-h-0 flex-1 overflow-y-auto overscroll-contain immich-scrollbar">
      {#each filtered.slice(0, limit) as author (author.name)}
        <button
          type="button"
          class="flex w-full items-center gap-2 p-2 text-sm hover:text-sky-300"
          onclick={() => {
            hub.navigate('author', hub.source, author.name);
          }}
        >
          <AuthorAvatar name={author.name} cover={author.cover} /><span class="truncate">{author.name}</span>
          {#if pinnedAuthors.includes(author.name)}<span class="shrink-0 text-[10px] text-sky-300">置顶</span>{/if}
          <span class="ml-auto text-xs text-zinc-500">{author.count}</span>
        </button>
      {:else}<p class="py-5 text-center text-xs text-zinc-400">暂无匹配作者</p>{/each}
      {#if limit < filtered.length}<button
          class="w-full p-2 text-xs text-zinc-400"
          type="button"
          onclick={() => (limit += 40)}
        >
          显示更多
        </button>{/if}
    </div>
    <button
      type="button"
      class="mt-2 flex w-full shrink-0 justify-between border-t border-white/10 px-2 pt-3 text-xs text-zinc-300"
      onclick={() => {
        assigning = true;
      }}
    >
      未知作者 · 新建或分配<span>{unassigned}</span>
    </button>
  </section>
</aside>
<HomeAssignAuthorModal {hub} open={assigning} onClose={() => (assigning = false)} />
