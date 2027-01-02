<script lang="ts">
  import { mediaQueryManager } from '#lib/stores/media-query-manager.svelte.ts';
  import type { Snippet } from 'svelte';
  import HomeMobileNav from './HomeMobileNav.svelte';
  import HomeSidebar from './HomeSidebar.svelte';
  import HomeTopBar from './HomeTopBar.svelte';
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
    children?: Snippet;
  }

  let { hub, children }: Props = $props();

  let isDesktopCollapsed = $state(hub.view === 'favorites');
  let isMobileSidebarOpen = $state(false);
  let isMobileMoreOpen = $state(false);
  let previousView = hub.view;

  $effect(() => {
    const currentView = hub.view;
    if (currentView === previousView) {
      return;
    }
    if (currentView === 'favorites') {
      isDesktopCollapsed = true;
    } else if (previousView === 'favorites') {
      isDesktopCollapsed = false;
    }
    isMobileSidebarOpen = false;
    isMobileMoreOpen = false;
    previousView = currentView;
  });

  $effect(() => {
    if (!mediaQueryManager.maxMd) {
      isMobileSidebarOpen = false;
      isMobileMoreOpen = false;
    }
  });

  function handleToggleSidebar() {
    if (mediaQueryManager.maxMd) {
      isMobileMoreOpen = false;
      isMobileSidebarOpen = !isMobileSidebarOpen;
      return;
    }
    isDesktopCollapsed = !isDesktopCollapsed;
  }

  function handleOpenMobileSidebar() {
    isMobileMoreOpen = false;
    isMobileSidebarOpen = true;
  }

  function handleToggleMobileMore() {
    isMobileSidebarOpen = false;
    isMobileMoreOpen = !isMobileMoreOpen;
  }

  function handleWindowKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') {
      return;
    }
    if (isMobileMoreOpen) {
      isMobileMoreOpen = false;
      return;
    }
    if (isMobileSidebarOpen) {
      isMobileSidebarOpen = false;
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<div class="flex h-dvh w-full max-w-full flex-col overflow-hidden bg-[#0a0a0a] text-zinc-100">
  <HomeTopBar
    {hub}
    sidebarOpen={mediaQueryManager.maxMd ? isMobileSidebarOpen : !isDesktopCollapsed}
    onToggleSidebar={handleToggleSidebar}
  />

  <div class="flex min-h-0 flex-1 overflow-hidden">
    <HomeSidebar
      {hub}
      collapsed={isDesktopCollapsed}
      mobileOpen={isMobileSidebarOpen}
      onCloseMobile={() => (isMobileSidebarOpen = false)}
    />

    <main
      class="min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain immich-scrollbar pt-2 pb-[calc(5.25rem_+_env(safe-area-inset-bottom,0px))] pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:px-6 md:pb-8"
    >
      <div class="mx-auto w-full max-w-[1600px] min-w-0">
        {@render children?.()}
      </div>
    </main>
  </div>

  <HomeMobileNav
    {hub}
    moreOpen={isMobileMoreOpen}
    onToggleMore={handleToggleMobileMore}
    onCloseMore={() => (isMobileMoreOpen = false)}
    onOpenSidebar={handleOpenMobileSidebar}
  />
</div>
