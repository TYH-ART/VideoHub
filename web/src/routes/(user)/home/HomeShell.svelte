<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import HomeSidebar from './HomeSidebar.svelte';
  import HomeTopBar from './HomeTopBar.svelte';
  import HubNav from './HubNav.svelte';
  import type { HubModel } from './model.svelte.ts';

  let { hub, children }: { hub: HubModel; children?: Snippet } = $props();
  let scroller = $state<HTMLElement>();
  const isAuthorPlatform = $derived(['bilibili', 'douyin', 'youtube'].includes(hub.source));
  const shouldKeepSidebar = $derived(isAuthorPlatform && (hub.view === 'home' || hub.view === 'author'));
  const isSidebarVisible = $derived(hub.hasAuthorPanel && hub.authorsOpen);
  let lastAuthorSource = '';
  onMount(() => {
    const desktop = window.matchMedia('(min-width: 768px)');
    const syncPanel = () => {
      hub.authorsOpen = hub.hasAuthorPanel ? desktop.matches : false;
    };
    desktop.addEventListener('change', syncPanel);
    return () => desktop.removeEventListener('change', syncPanel);
  });
  $effect(() => {
    if (hub.hasAuthorPanel) {
      if (lastAuthorSource && lastAuthorSource !== hub.source) {
        hub.authorsOpen = window.matchMedia('(min-width: 768px)').matches;
      }
      lastAuthorSource = hub.source;
    } else if (!shouldKeepSidebar) {
      lastAuthorSource = '';
    }
  });
  $effect(() => {
    void hub.view;
    void hub.source;
    void hub.homeRevision;
    void hub.favoriteFolder;
    scroller?.scrollTo(0, 0);
  });
</script>

<svelte:window
  onkeydown={(event) => {
    if (
      event.key === 'Escape' &&
      isSidebarVisible &&
      !hub.selected &&
      window.matchMedia('(max-width: 767px)').matches
    )
      hub.authorsOpen = false;
  }}
/>
<div class="flex h-dvh w-full max-w-full flex-col overflow-hidden bg-[#0a0a0a] text-zinc-100">
  <HomeTopBar {hub} />
  <div class="relative flex min-h-0 flex-1">
    {#if isSidebarVisible}
      <button
        type="button"
        class="absolute inset-0 z-10 bg-black/60 md:hidden"
        aria-label="关闭作者侧栏"
        onclick={() => (hub.authorsOpen = false)}
      ></button>
    {/if}
    {#if shouldKeepSidebar}
      <HomeSidebar {hub} hidden={!isSidebarVisible} />
    {/if}
    <main
      bind:this={scroller}
      class="min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain immich-scrollbar pt-2 pb-8 pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:px-6"
    >
      {#if hub.hasAuthorPanel}
        <button
          type="button"
          class="mb-2 rounded-full bg-white/10 px-4 py-2 text-sm md:hidden"
          aria-expanded={hub.authorsOpen}
          onclick={() => (hub.authorsOpen = true)}
        >
          全部作者
        </button>
      {/if}
      <div class="mx-auto w-full min-w-0">{@render children?.()}</div>
    </main>
  </div>
  <HubNav {hub} section="mobile" />
</div>
