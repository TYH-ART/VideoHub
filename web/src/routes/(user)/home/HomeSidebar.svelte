<script lang="ts">
  import { Route } from '#lib/route.ts';
  import { mediaQueryManager } from '#lib/stores/media-query-manager.svelte.ts';
  import { Icon } from '@immich/ui';
  import {
    mdiAccountOutline,
    mdiArrowLeft,
    mdiClose,
    mdiCog,
    mdiCogOutline,
    mdiHistory,
    mdiHome,
    mdiHomeOutline,
    mdiImageAlbum,
    mdiPlayBoxMultiple,
    mdiPlayBoxMultipleOutline,
    mdiPlayCircleOutline,
    mdiPlus,
    mdiTrashCan,
    mdiTrashCanOutline,
  } from '@mdi/js';
  import { onMount } from 'svelte';
  import { fade, fly } from 'svelte/transition';
  import AuthorAvatar from './AuthorAvatar.svelte';
  import HomeAssignAuthorModal from './HomeAssignAuthorModal.svelte';
  import HomeClapperIcon from './HomeClapperIcon.svelte';
  import HubMark from './HubMark.svelte';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import { artwork } from './artwork.svelte.ts';
  import { authorOrders, collectUnassignedClips, resolveClipAuthor, type AuthorEntry } from './authors.svelte.ts';
  import { display } from './display.svelte.ts';
  import { getSourceLabel } from './library-helpers.ts';
  import type { HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
    collapsed?: boolean;
    mobileOpen?: boolean;
    onCloseMobile?: () => void;
  }

  let { hub, collapsed = false, mobileOpen = false, onCloseMobile }: Props = $props();

  const AUTHOR_BATCH_SIZE = 40;

  let visibleAuthorCount = $state(AUTHOR_BATCH_SIZE);
  let assignAuthorOpen = $state(false);
  let desktopAuthorScroll = $state<HTMLElement | undefined>(undefined);
  let desktopAuthorSentinel = $state<HTMLElement | undefined>(undefined);
  let mobileAuthorScroll = $state<HTMLElement | undefined>(undefined);
  let mobileAuthorSentinel = $state<HTMLElement | undefined>(undefined);

  const isPlatformAuthorsMode = $derived(hub.source !== 'all');
  const avatarMode = $derived(
    ((display as { avatarMode?: 'images' | 'all' | 'none' }).avatarMode ?? 'images') as 'images' | 'all' | 'none',
  );

  const authorCovers = $derived.by(() => {
    const map = new Map<string, string>();
    for (const clip of hub.clips) {
      if (organizer.hidden(clip.id)) {
        continue;
      }
      const authorName = resolveClipAuthor(clip);
      if (authorName && clip.cover && !map.has(authorName)) {
        map.set(authorName, clip.cover);
      }
    }
    return map;
  });

  const platformAuthors = $derived(isPlatformAuthorsMode ? authorOrders.getSortedAuthors(hub.clips, hub.source) : []);
  const unassignedClips = $derived(collectUnassignedClips(hub.clips, hub.source));

  const visiblePlatformAuthors = $derived(platformAuthors.slice(0, visibleAuthorCount));
  const hasMoreAuthors = $derived(visibleAuthorCount < platformAuthors.length);

  onMount(() => {
    authorOrders.syncUser();
  });

  $effect(() => {
    void hub.source;
    visibleAuthorCount = AUTHOR_BATCH_SIZE;
    desktopAuthorScroll?.scrollTo({ top: 0 });
    mobileAuthorScroll?.scrollTo({ top: 0 });
  });

  $effect(() => {
    if (!isPlatformAuthorsMode || hub.view !== 'author' || !hub.author) {
      return;
    }
    const selectedIndex = platformAuthors.findIndex((entry) => entry.name === hub.author);
    if (selectedIndex >= visibleAuthorCount) {
      visibleAuthorCount = selectedIndex + AUTHOR_BATCH_SIZE;
    }
  });

  $effect(() => {
    const container = desktopAuthorScroll;
    const sentinel = desktopAuthorSentinel;
    if (!container || !sentinel || !hasMoreAuthors || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          visibleAuthorCount = Math.min(platformAuthors.length, visibleAuthorCount + AUTHOR_BATCH_SIZE);
        }
      },
      { root: container, rootMargin: '120px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  });

  $effect(() => {
    const container = mobileAuthorScroll;
    const sentinel = mobileAuthorSentinel;
    if (!mobileOpen || !container || !sentinel || !hasMoreAuthors || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          visibleAuthorCount = Math.min(platformAuthors.length, visibleAuthorCount + AUTHOR_BATCH_SIZE);
        }
      },
      { root: container, rootMargin: '120px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  });

  function hasAuthorVisual(name: string, cover: string): boolean {
    if (avatarMode === 'all') {
      return true;
    }
    if (avatarMode === 'none') {
      return false;
    }
    return Boolean(artwork.avatar(name).trim() || cover.trim());
  }

  function handleAuthorScroll(container: HTMLElement | undefined) {
    if (!container || !hasMoreAuthors) {
      return;
    }
    const { scrollTop, clientHeight, scrollHeight } = container;
    if (scrollTop + clientHeight >= scrollHeight - 80) {
      visibleAuthorCount = Math.min(platformAuthors.length, visibleAuthorCount + AUTHOR_BATCH_SIZE);
    }
  }

  function navigateHub(view: string, source?: string, author?: string) {
    hub.navigate(view, source, author);
    onCloseMobile?.();
  }

  function openAssignAuthorModal() {
    onCloseMobile?.();
    assignAuthorOpen = true;
  }
</script>

{#snippet compactAuthorFallback(name: string, isActive: boolean)}
  <span
    class={[
      'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
      isActive ? 'bg-zinc-900/10 text-zinc-950' : 'bg-zinc-800 text-zinc-200 ring-1 ring-white/10',
    ]}
    aria-hidden="true"
  >
    {Array.from(name.trim())[0]?.toUpperCase() ?? '?'}
  </span>
{/snippet}

{#snippet platformAuthorRow(entry: AuthorEntry, isCompact: boolean)}
  {@const isActive = hub.view === 'author' && hub.author === entry.name}
  <button
    type="button"
    onclick={() => navigateHub('author', hub.source, entry.name)}
    title="{entry.name} ({entry.count})"
    aria-current={isActive ? 'page' : undefined}
    class={[
      'flex shrink-0 items-center rounded-full py-2 text-sm transition',
      isCompact ? 'justify-center px-2' : 'justify-between gap-2.5 px-3',
      isActive ? 'bg-white font-medium text-zinc-950' : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white',
    ]}
  >
    <span class="flex min-w-0 items-center gap-2.5">
      {#if isCompact && !hasAuthorVisual(entry.name, entry.cover)}
        {@render compactAuthorFallback(entry.name, isActive)}
      {:else}
        <AuthorAvatar name={entry.name} cover={entry.cover} />
      {/if}
      {#if !isCompact}
        <span class="min-w-0 truncate text-left">{entry.name}</span>
      {/if}
    </span>
    {#if !isCompact}
      <span class={['shrink-0 text-xs tabular-nums', isActive ? 'text-zinc-700' : 'text-zinc-500']}>
        {entry.count}
      </span>
    {/if}
  </button>
{/snippet}

{#snippet unassignedEntry(isCompact: boolean)}
  {#if unassignedClips.length > 0}
    {#if isCompact}
      <button
        type="button"
        onclick={openAssignAuthorModal}
        title="未知作者 · 新建/分配作者 ({unassignedClips.length})"
        aria-label="未知作者，新建或分配作者"
        class="mb-1 flex shrink-0 items-center justify-center rounded-full border border-dashed border-white/25 bg-white/[0.07] p-2 text-zinc-200 transition hover:border-white/50 hover:bg-white/[0.14] hover:text-white"
      >
        <Icon icon={mdiAccountOutline} size="1.15rem" aria-hidden />
      </button>
    {:else}
      <button
        type="button"
        onclick={openAssignAuthorModal}
        class="mb-1 flex shrink-0 items-center justify-between gap-2 rounded-2xl border border-dashed border-white/20 bg-white/[0.05] px-3 py-2 text-left text-xs transition hover:border-white/40 hover:bg-white/[0.1]"
      >
        <span class="flex min-w-0 items-center gap-2">
          <span class="flex size-6 shrink-0 items-center justify-center rounded-full bg-white/12 text-zinc-100">
            <Icon icon={mdiAccountOutline} size="0.95rem" aria-hidden />
          </span>
          <span class="min-w-0 truncate">
            <span class="block truncate font-medium text-zinc-100">未知作者</span>
            <span class="block truncate text-[11px] text-zinc-400">新建/分配作者</span>
          </span>
        </span>
        <span class="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-medium text-white tabular-nums">
          {unassignedClips.length}
        </span>
      </button>
    {/if}
  {/if}
{/snippet}

{#snippet sidebarContent(isCompact: boolean, isMobileDrawer: boolean)}
  <div class="flex h-full min-h-0 flex-col px-2.5 py-3">
    <nav aria-label="主导航" class="flex shrink-0 flex-col gap-1">
      <button
        type="button"
        onclick={() => navigateHub('home')}
        title={isCompact ? '首页' : undefined}
        aria-current={hub.view === 'home' ? 'page' : undefined}
        class={[
          'flex items-center rounded-full py-2.5 text-sm transition',
          isCompact ? 'justify-center px-2' : 'gap-3.5 px-3.5',
          hub.view === 'home'
            ? 'bg-white font-medium text-zinc-950'
            : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white',
        ]}
      >
        <Icon icon={hub.view === 'home' ? mdiHome : mdiHomeOutline} size="1.3rem" class="shrink-0" aria-hidden />
        {#if !isCompact}
          <span class="truncate">首页</span>
        {/if}
      </button>

      <a
        href={Route.videohub()}
        onclick={() => onCloseMobile?.()}
        title={isCompact ? '刷视频' : undefined}
        class={[
          'flex items-center rounded-full py-2.5 text-sm text-zinc-300 transition hover:bg-white/[0.08] hover:text-white',
          isCompact ? 'justify-center px-2' : 'gap-3.5 px-3.5',
        ]}
      >
        <Icon icon={mdiPlayCircleOutline} size="1.3rem" class="shrink-0" aria-hidden />
        {#if !isCompact}
          <span class="truncate">刷视频</span>
        {/if}
      </a>

      <a
        href="{Route.hub()}?view=cinema"
        onclick={(event) => {
          event.preventDefault();
          navigateHub('cinema');
        }}
        title={isCompact ? '影视' : undefined}
        aria-current={hub.view === 'cinema' ? 'page' : undefined}
        class={[
          'flex items-center rounded-full py-2.5 text-sm transition',
          isCompact ? 'justify-center px-2' : 'gap-3.5 px-3.5',
          hub.view === 'cinema'
            ? 'bg-white font-medium text-zinc-950'
            : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white',
        ]}
      >
        <HomeClapperIcon active={hub.view === 'cinema'} class="size-[1.3rem] shrink-0" />
        {#if !isCompact}
          <span class="truncate">影视</span>
        {/if}
      </a>

      <button
        type="button"
        onclick={() => navigateHub('library')}
        title={isCompact ? '视频库' : undefined}
        aria-current={hub.view === 'library' ? 'page' : undefined}
        class={[
          'flex items-center rounded-full py-2.5 text-sm transition',
          isCompact ? 'justify-center px-2' : 'gap-3.5 px-3.5',
          hub.view === 'library'
            ? 'bg-white font-medium text-zinc-950'
            : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white',
        ]}
      >
        <Icon
          icon={hub.view === 'library' ? mdiPlayBoxMultiple : mdiPlayBoxMultipleOutline}
          size="1.3rem"
          class="shrink-0"
          aria-hidden
        />
        {#if !isCompact}
          <span class="truncate">视频库</span>
        {/if}
      </button>

      <button
        type="button"
        onclick={() => navigateHub('history')}
        title={isCompact ? '观看历史' : undefined}
        aria-current={hub.view === 'history' ? 'page' : undefined}
        class={[
          'flex items-center rounded-full py-2.5 text-sm transition',
          isCompact ? 'justify-center px-2' : 'gap-3.5 px-3.5',
          hub.view === 'history'
            ? 'bg-white font-medium text-zinc-950'
            : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white',
        ]}
      >
        <Icon icon={mdiHistory} size="1.3rem" class="shrink-0" aria-hidden />
        {#if !isCompact}
          <span class="truncate">观看历史</span>
        {/if}
      </button>

      <a
        href="{Route.hub()}?view=favorites"
        onclick={(event) => {
          event.preventDefault();
          navigateHub('favorites');
        }}
        title={isCompact ? '合集' : undefined}
        aria-current={hub.view === 'favorites' ? 'page' : undefined}
        class={[
          'flex items-center rounded-full py-2.5 text-sm transition',
          isCompact ? 'justify-center px-2' : 'gap-3.5 px-3.5',
          hub.view === 'favorites'
            ? 'bg-white font-medium text-zinc-950'
            : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white',
        ]}
      >
        <Icon icon={mdiImageAlbum} size="1.3rem" class="shrink-0" aria-hidden />
        {#if !isCompact}
          <span class="truncate">合集</span>
        {/if}
      </a>
    </nav>

    <div class="mx-2 my-3 shrink-0 border-t border-white/[0.08]"></div>

    <section
      aria-label={isPlatformAuthorsMode ? `${getSourceLabel(hub.source)}作者` : '置顶作者'}
      class="flex min-h-24 flex-1 flex-col gap-1 overflow-hidden"
    >
      {#if isPlatformAuthorsMode}
        {#if isCompact}
          <button
            type="button"
            onclick={() => navigateHub(hub.view === 'author' ? 'home' : hub.view, 'all')}
            title="返回全部平台"
            aria-label="返回全部平台"
            class="mb-1 flex shrink-0 items-center justify-center rounded-full p-2 text-zinc-400 transition hover:bg-white/[0.08] hover:text-white"
          >
            <Icon icon={mdiArrowLeft} size="1.15rem" aria-hidden />
          </button>
        {:else}
          <div class="flex shrink-0 items-center justify-between gap-2 px-3 pb-1">
            <div class="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                onclick={() => navigateHub(hub.view === 'author' ? 'home' : hub.view, 'all')}
                title="返回全部平台"
                aria-label="返回全部平台"
                class="flex size-6 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
              >
                <Icon icon={mdiArrowLeft} size="0.95rem" aria-hidden />
              </button>
              <LibrarySourceIcon source={hub.source} class="size-3.5 shrink-0" />
              <h2 class="truncate text-xs font-medium text-zinc-400">{getSourceLabel(hub.source)}作者</h2>
            </div>
            <span class="shrink-0 rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] text-zinc-400 tabular-nums">
              {platformAuthors.length} 人
            </span>
          </div>
        {/if}

        {@render unassignedEntry(isCompact)}

        {#if platformAuthors.length === 0}
          {#if !isCompact && unassignedClips.length === 0}
            <p class="px-3.5 py-1.5 text-xs text-zinc-600">该平台暂无作者</p>
          {/if}
        {:else if isMobileDrawer}
          <div
            bind:this={mobileAuthorScroll}
            onscroll={() => handleAuthorScroll(mobileAuthorScroll)}
            class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-0.5 immich-scrollbar"
          >
            {#each visiblePlatformAuthors as entry (entry.name)}
              {@render platformAuthorRow(entry, isCompact)}
            {/each}

            {#if hasMoreAuthors}
              <div bind:this={mobileAuthorSentinel} class="py-1.5 text-center text-[11px] text-zinc-500">加载更多…</div>
            {/if}
          </div>
        {:else}
          <div
            bind:this={desktopAuthorScroll}
            onscroll={() => handleAuthorScroll(desktopAuthorScroll)}
            class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-0.5 immich-scrollbar"
          >
            {#each visiblePlatformAuthors as entry (entry.name)}
              {@render platformAuthorRow(entry, isCompact)}
            {/each}

            {#if hasMoreAuthors}
              <div bind:this={desktopAuthorSentinel} class="py-1.5 text-center text-[11px] text-zinc-500">
                加载更多…
              </div>
            {/if}
          </div>
        {/if}
      {:else}
        {#if !isCompact}
          <h2 class="shrink-0 px-3.5 pb-1 text-xs font-medium text-zinc-500">置顶作者</h2>
        {/if}

        <div class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pr-0.5 immich-scrollbar">
          {#if hub.pinned.length > 0}
            {#each hub.pinned as authorName (authorName)}
              {@const cover = authorCovers.get(authorName) ?? ''}
              {@const isActive = hub.view === 'author' && hub.author === authorName}
              <button
                type="button"
                onclick={() => navigateHub('author', 'all', authorName)}
                title={authorName}
                aria-current={isActive ? 'page' : undefined}
                class={[
                  'flex shrink-0 items-center rounded-full py-2 text-sm transition',
                  isCompact ? 'justify-center px-2' : 'gap-3 px-3.5',
                  isActive
                    ? 'bg-white font-medium text-zinc-950'
                    : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white',
                ]}
              >
                {#if isCompact && !hasAuthorVisual(authorName, cover)}
                  {@render compactAuthorFallback(authorName, isActive)}
                {:else}
                  <AuthorAvatar name={authorName} {cover} />
                {/if}

                {#if !isCompact}
                  <span class="min-w-0 truncate text-left">{authorName}</span>
                {/if}
              </button>
            {/each}
          {:else if !isCompact}
            <p class="px-3.5 py-1.5 text-xs text-zinc-600">暂无置顶作者</p>
          {/if}

          {@render unassignedEntry(isCompact)}
        </div>
      {/if}
    </section>

    <div class={['mt-auto shrink-0 pt-3', isMobileDrawer && 'pb-[env(safe-area-inset-bottom,0px)]']}>
      <div class="mx-2 mb-2 border-t border-white/[0.08]"></div>

      {#if isMobileDrawer}
        <div class="grid grid-cols-3 gap-1.5 px-1">
          <a
            href="{Route.hub()}?view=import"
            onclick={(event) => {
              event.preventDefault();
              navigateHub('import');
            }}
            aria-label="导入"
            aria-current={hub.view === 'import' ? 'page' : undefined}
            class={[
              'flex flex-col items-center justify-center gap-1 rounded-2xl px-2 py-2.5 text-xs transition active:scale-95',
              hub.view === 'import'
                ? 'bg-white font-medium text-zinc-950'
                : 'bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08] hover:text-white',
            ]}
          >
            <Icon icon={mdiPlus} size="1.2rem" aria-hidden />
            <span class="truncate">导入</span>
          </a>

          <a
            href="{Route.hub()}?view=settings"
            onclick={(event) => {
              event.preventDefault();
              navigateHub('settings');
            }}
            aria-label="设置"
            aria-current={hub.view === 'settings' ? 'page' : undefined}
            class={[
              'flex flex-col items-center justify-center gap-1 rounded-2xl px-2 py-2.5 text-xs transition active:scale-95',
              hub.view === 'settings'
                ? 'bg-white font-medium text-zinc-950'
                : 'bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08] hover:text-white',
            ]}
          >
            <Icon icon={hub.view === 'settings' ? mdiCog : mdiCogOutline} size="1.2rem" aria-hidden />
            <span class="truncate">设置</span>
          </a>

          <a
            href="{Route.hub()}?view=trash"
            onclick={(event) => {
              event.preventDefault();
              navigateHub('trash');
            }}
            aria-label="回收站"
            aria-current={hub.view === 'trash' ? 'page' : undefined}
            class={[
              'flex flex-col items-center justify-center gap-1 rounded-2xl px-2 py-2.5 text-xs transition active:scale-95',
              hub.view === 'trash'
                ? 'bg-white font-medium text-zinc-950'
                : 'bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08] hover:text-white',
            ]}
          >
            <Icon icon={hub.view === 'trash' ? mdiTrashCan : mdiTrashCanOutline} size="1.2rem" aria-hidden />
            <span class="truncate">回收站</span>
          </a>
        </div>
      {:else}
        <div class={['flex gap-1.5', isCompact ? 'flex-col items-center' : 'items-center px-1.5']}>
          <a
            href="{Route.hub()}?view=settings"
            onclick={(event) => {
              event.preventDefault();
              navigateHub('settings');
            }}
            title="设置"
            aria-label="设置"
            aria-current={hub.view === 'settings' ? 'page' : undefined}
            class={[
              'flex size-10 shrink-0 items-center justify-center rounded-full transition',
              hub.view === 'settings'
                ? 'bg-white text-zinc-950'
                : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white',
            ]}
          >
            <Icon icon={hub.view === 'settings' ? mdiCog : mdiCogOutline} size="1.25rem" aria-hidden />
          </a>

          <a
            href="{Route.hub()}?view=trash"
            onclick={(event) => {
              event.preventDefault();
              navigateHub('trash');
            }}
            title="回收站"
            aria-label="回收站"
            aria-current={hub.view === 'trash' ? 'page' : undefined}
            class={[
              'flex size-10 shrink-0 items-center justify-center rounded-full transition',
              hub.view === 'trash' ? 'bg-white text-zinc-950' : 'text-zinc-300 hover:bg-white/[0.08] hover:text-white',
            ]}
          >
            <Icon icon={hub.view === 'trash' ? mdiTrashCan : mdiTrashCanOutline} size="1.25rem" aria-hidden />
          </a>
        </div>
      {/if}
    </div>
  </div>
{/snippet}

<aside
  aria-label="侧边导航"
  class={[
    'hidden shrink-0 overflow-hidden bg-[#0a0a0a] transition-[width] duration-200 md:flex md:flex-col',
    collapsed ? 'w-[72px]' : 'w-56 lg:w-60',
  ]}
>
  {@render sidebarContent(collapsed, false)}
</aside>

{#if mobileOpen}
  <div
    transition:fade={{ duration: mediaQueryManager.reducedMotion ? 0 : 150 }}
    class="fixed inset-0 z-40 bg-black/75 backdrop-blur-xs md:hidden"
    role="presentation"
    onclick={() => onCloseMobile?.()}
  ></div>

  <aside
    aria-label="移动端导航"
    transition:fly={{ x: -288, duration: mediaQueryManager.reducedMotion ? 0 : 200 }}
    class="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col overscroll-contain border-r border-white/10 bg-[#0d0d10]/98 shadow-2xl backdrop-blur-xl md:hidden"
  >
    <div
      class="flex shrink-0 items-center justify-between border-b border-white/[0.08] pr-4 pt-[env(safe-area-inset-top,0px)]"
    >
      <div class="flex w-full items-center justify-between gap-2">
        <HubMark label="收起侧边栏" expanded={true} action={() => onCloseMobile?.()} />
        <button
          type="button"
          aria-label="关闭导航菜单"
          onclick={() => onCloseMobile?.()}
          class="flex size-9 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white active:scale-95"
        >
          <Icon icon={mdiClose} size="1.15rem" aria-hidden />
        </button>
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-hidden">
      {@render sidebarContent(false, true)}
    </div>
  </aside>
{/if}

<HomeAssignAuthorModal {hub} open={assignAuthorOpen} onClose={() => (assignAuthorOpen = false)} />
