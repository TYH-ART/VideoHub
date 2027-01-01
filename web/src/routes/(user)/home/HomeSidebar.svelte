<script lang="ts">
  import VideoHubLogo from '#lib/components/shared-components/VideoHubLogo.svelte';
  import { Route } from '#lib/route.ts';
  import { Icon } from '@immich/ui';
  import {
    mdiClose,
    mdiCog,
    mdiCogOutline,
    mdiHistory,
    mdiHome,
    mdiHomeOutline,
    mdiPlayBoxMultiple,
    mdiPlayBoxMultipleOutline,
    mdiPlayCircleOutline,
    mdiStar,
    mdiStarOutline,
  } from '@mdi/js';
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
    collapsed?: boolean;
    mobileOpen?: boolean;
    onCloseMobile?: () => void;
  }

  let { hub, collapsed = false, mobileOpen = false, onCloseMobile }: Props = $props();

  let failedCovers = $state<Record<string, boolean>>({});

  const authorCovers = $derived.by(() => {
    const map = new Map<string, string>();
    for (const clip of hub.clips) {
      if (clip.author && clip.cover && !map.has(clip.author)) {
        map.set(clip.author, clip.cover);
      }
    }
    return map;
  });

  function getAuthorCover(name: string): string | undefined {
    const cover = authorCovers.get(name);
    if (!cover || failedCovers[cover]) {
      return undefined;
    }
    return cover;
  }

  function getAuthorInitial(name: string): string {
    const trimmed = name.trim();
    const first = Array.from(trimmed)[0];
    return first ? first.toUpperCase() : '?';
  }

  function navigateHub(view: string, source?: string, author?: string) {
    hub.navigate(view, source, author);
    onCloseMobile?.();
  }
</script>

{#snippet sidebarContent(isCompact: boolean)}
  <div class="flex min-h-full flex-col px-2.5 py-3">
    <nav aria-label="主导航" class="flex flex-col gap-1">
      <button
        type="button"
        onclick={() => navigateHub('home')}
        title={isCompact ? '首页' : undefined}
        aria-current={hub.view === 'home' ? 'page' : undefined}
        class={[
          'flex items-center rounded-full py-2.5 text-sm transition',
          isCompact ? 'justify-center px-2' : 'gap-3.5 px-3.5',
          hub.view === 'home'
            ? 'bg-white/[0.11] font-medium text-white'
            : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white',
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
          'flex items-center rounded-full py-2.5 text-sm text-zinc-300 transition hover:bg-white/[0.06] hover:text-white',
          isCompact ? 'justify-center px-2' : 'gap-3.5 px-3.5',
        ]}
      >
        <Icon icon={mdiPlayCircleOutline} size="1.3rem" class="shrink-0" aria-hidden />
        {#if !isCompact}
          <span class="truncate">刷视频</span>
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
            ? 'bg-white/[0.11] font-medium text-white'
            : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white',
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
            ? 'bg-white/[0.11] font-medium text-white'
            : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white',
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
        title={isCompact ? '收藏夹' : undefined}
        aria-current={hub.view === 'favorites' ? 'page' : undefined}
        class={[
          'flex items-center rounded-full py-2.5 text-sm transition',
          isCompact ? 'justify-center px-2' : 'gap-3.5 px-3.5',
          hub.view === 'favorites'
            ? 'bg-white/[0.11] font-medium text-white'
            : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white',
        ]}
      >
        <Icon
          icon={hub.view === 'favorites' ? mdiStar : mdiStarOutline}
          size="1.3rem"
          class="shrink-0"
          aria-hidden
        />
        {#if !isCompact}
          <span class="truncate">收藏夹</span>
        {/if}
      </a>
    </nav>

    <div class="mx-2 my-3 border-t border-white/[0.08]"></div>

    <section aria-label="置顶作者" class="flex flex-col gap-1">
      {#if !isCompact}
        <h2 class="px-3.5 pb-1 text-xs font-medium text-zinc-500">置顶作者</h2>
      {/if}

      {#if hub.pinned.length > 0}
        {#each hub.pinned as authorName (authorName)}
          {@const cover = getAuthorCover(authorName)}
          {@const isActive = hub.view === 'author' && hub.author === authorName}
          <button
            type="button"
            onclick={() => navigateHub('author', 'all', authorName)}
            title={authorName}
            aria-current={isActive ? 'page' : undefined}
            class={[
              'flex items-center rounded-full py-2 text-sm transition',
              isCompact ? 'justify-center px-2' : 'gap-3 px-3.5',
              isActive
                ? 'bg-white/[0.11] font-medium text-white'
                : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white',
            ]}
          >
            {#if cover}
              <img
                src={cover}
                alt={authorName}
                loading="lazy"
                onerror={() => {
                  failedCovers = { ...failedCovers, [cover]: true };
                }}
                class="size-7 shrink-0 rounded-full bg-zinc-800 object-cover ring-1 ring-white/10"
              />
            {:else}
              <span
                class="flex size-7 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-xs font-semibold text-teal-300 ring-1 ring-white/10"
                aria-hidden="true"
              >
                {getAuthorInitial(authorName)}
              </span>
            {/if}

            {#if !isCompact}
              <span class="min-w-0 truncate text-left">{authorName}</span>
            {/if}
          </button>
        {/each}
      {:else if !isCompact}
        <p class="px-3.5 py-1.5 text-xs text-zinc-600">暂无置顶作者</p>
      {/if}
    </section>

    <div class="mt-auto pt-4">
      <div class="mx-2 mb-2 border-t border-white/[0.08]"></div>

      <a
        href="{Route.hub()}?view=settings"
        onclick={(event) => {
          event.preventDefault();
          navigateHub('settings');
        }}
        title={isCompact ? '设置' : undefined}
        aria-current={hub.view === 'settings' ? 'page' : undefined}
        class={[
          'flex items-center rounded-full py-2.5 text-sm transition',
          isCompact ? 'justify-center px-2' : 'gap-3.5 px-3.5',
          hub.view === 'settings'
            ? 'bg-white/[0.11] font-medium text-white'
            : 'text-zinc-300 hover:bg-white/[0.06] hover:text-white',
        ]}
      >
        <Icon icon={hub.view === 'settings' ? mdiCog : mdiCogOutline} size="1.3rem" class="shrink-0" aria-hidden />
        {#if !isCompact}
          <span class="truncate">设置</span>
        {/if}
      </a>
    </div>
  </div>
{/snippet}

<aside
  aria-label="侧边导航"
  class={[
    'hidden shrink-0 overflow-x-hidden overflow-y-auto bg-[#0a0a0a] scrollbar-hidden transition-[width] duration-200 md:block',
    collapsed ? 'w-[72px]' : 'w-56 lg:w-60',
  ]}
>
  {@render sidebarContent(collapsed)}
</aside>

{#if mobileOpen}
  <div
    class="fixed inset-0 z-40 bg-black/75 backdrop-blur-xs md:hidden"
    role="presentation"
    onclick={() => onCloseMobile?.()}
  ></div>

  <aside
    aria-label="移动端导航"
    class="fixed inset-y-0 left-0 z-50 flex w-64 max-w-[82vw] flex-col border-r border-white/10 bg-[#0a0a0a] md:hidden"
  >
    <div class="flex h-16 shrink-0 items-center justify-between border-b border-white/[0.08] px-4">
      <a
        href={Route.hub()}
        onclick={(event) => {
          event.preventDefault();
          navigateHub('home');
        }}
        class="flex items-center gap-2 text-white"
      >
        <VideoHubLogo variant="icon" size="tiny" class="size-7" />
        <span class="text-base font-semibold tracking-tight">VideoHub</span>
      </a>
      <button
        type="button"
        aria-label="关闭导航菜单"
        onclick={() => onCloseMobile?.()}
        class="flex size-8 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
      >
        <Icon icon={mdiClose} size="1.15rem" aria-hidden />
      </button>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto scrollbar-hidden">
      {@render sidebarContent(false)}
    </div>
  </aside>
{/if}
