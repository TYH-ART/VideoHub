<script lang="ts">
  import { clickOutside } from '#lib/actions/click-outside.ts';
  import UserAvatar from '#lib/components/shared-components/UserAvatar.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { Route } from '#lib/route.ts';
  import { Icon } from '@immich/ui';
  import { mdiClose, mdiCloudUploadOutline, mdiMagnify } from '@mdi/js';
  import { tick } from 'svelte';
  import HomeAccountMenu from './HomeAccountMenu.svelte';
  import HubMark from './HubMark.svelte';
  import HubNav from './HubNav.svelte';
  import PlatformNav from './PlatformNav.svelte';
  import type { HubModel } from './model.svelte.ts';

  let { hub }: { hub: HubModel } = $props();
  let isAccountMenuOpen = $state(false);
  let isMobileSearchOpen = $state(false);
  let mobileSearchInput = $state<HTMLInputElement | undefined>(undefined);
  let previousView = hub.view;

  const canSearch = $derived(hub.view !== 'settings');
  const hasActiveQuery = $derived(hub.query.trim().length > 0);
  const isAllHome = $derived(hub.view === 'home' && hub.source === 'all');
  const hasAuthorSidebar = $derived(hub.hasAuthorPanel || isAllHome);
  const markLabel = $derived(
    isAllHome ? '切换作者侧栏（双击刷新首页）' : hub.hasAuthorPanel ? '切换作者侧栏' : '返回上一级',
  );
  let markTimer: ReturnType<typeof setTimeout> | undefined;
  let markRestoreAuthorsOpen: boolean | undefined;

  function clearMarkState() {
    if (markTimer !== undefined) {
      clearTimeout(markTimer);
      markTimer = undefined;
    }
    markRestoreAuthorsOpen = undefined;
  }

  $effect(() => {
    void hub.view;
    void hub.source;
    clearMarkState();
    return clearMarkState;
  });

  $effect(() => {
    const currentView = hub.view;
    if (currentView === 'settings') {
      isMobileSearchOpen = false;
    } else if (currentView !== previousView && currentView !== 'library') {
      isMobileSearchOpen = false;
    }
    previousView = currentView;
  });

  function focusMobileSearch() {
    void tick().then(() => {
      mobileSearchInput?.focus();
    });
  }

  function handleSearchInput(value: string) {
    if (value.trim().length > 0 && hub.view !== 'library') {
      hub.navigate('library');
    }
    hub.query = value;
  }

  function handleSearchSubmit(event: SubmitEvent) {
    event.preventDefault();
    const currentQuery = hub.query;
    if (hub.view !== 'library') {
      hub.navigate('library');
      hub.query = currentQuery;
    }
  }

  function handleMobileSearchSubmit(event: SubmitEvent) {
    handleSearchSubmit(event);
    mobileSearchInput?.blur();
  }

  function clearSearch() {
    hub.query = '';
    if (isMobileSearchOpen) {
      focusMobileSearch();
    }
  }

  function openMobileSearch() {
    isAccountMenuOpen = false;
    isMobileSearchOpen = true;
    focusMobileSearch();
  }

  function closeMobileSearch() {
    isMobileSearchOpen = false;
  }

  function handleMobileSearchKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      closeMobileSearch();
    }
  }

  function markClick(event: MouseEvent) {
    isAccountMenuOpen = false;
    isMobileSearchOpen = false;
    if (hub.hasAuthorPanel) {
      clearMarkState();
      hub.authorsOpen = !hub.authorsOpen;
      return;
    }
    if (isAllHome) {
      if (event.detail === 0) {
        clearMarkState();
        hub.authorsOpen = !hub.authorsOpen;
        return;
      }
      if (markTimer !== undefined) {
        clearMarkState();
        hub.homeRevision += 1;
        return;
      }
      if (event.detail === 2 && markRestoreAuthorsOpen !== undefined) {
        hub.authorsOpen = markRestoreAuthorsOpen;
        clearMarkState();
        hub.homeRevision += 1;
        return;
      }
      clearMarkState();
      markTimer = setTimeout(() => {
        markTimer = undefined;
        if (hub.view === 'home' && hub.source === 'all') {
          markRestoreAuthorsOpen = hub.authorsOpen;
          hub.authorsOpen = !hub.authorsOpen;
        }
      }, 260);
      return;
    }
    clearMarkState();
    hub.back();
  }

  function handleToggleAccountMenu() {
    isMobileSearchOpen = false;
    isAccountMenuOpen = !isAccountMenuOpen;
  }
</script>

<header
  class="sticky top-0 z-30 shrink-0 border-b border-white/[0.06] bg-[#0a0a0a]/95 pt-[env(safe-area-inset-top,0px)] backdrop-blur-md"
>
  <div
    class="flex h-14 w-full items-center justify-between gap-2 pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:h-16 sm:gap-2 sm:pr-5 lg:gap-4 xl:gap-6"
  >
    <HubMark label={markLabel} expanded={hasAuthorSidebar ? hub.authorsOpen : undefined} action={markClick} />
    <HubNav {hub} section="left" />
    <div
      class={[
        isMobileSearchOpen && canSearch ? 'hidden sm:block' : 'block',
        'min-w-0 overflow-x-auto scrollbar-hidden',
      ]}
    >
      <PlatformNav {hub} />
    </div>
    {#if isMobileSearchOpen && canSearch}
      <form
        onsubmit={handleMobileSearchSubmit}
        class="flex min-w-0 flex-1 items-center gap-1.5 sm:hidden"
        role="search"
      >
        <div
          class="flex h-10 min-w-0 flex-1 items-center rounded-full border border-white/15 bg-[#18181b] pl-3.5 pr-1.5 transition focus-within:border-white/40 focus-within:bg-[#1e1e23]"
        >
          <Icon icon={mdiMagnify} size="1.1rem" class="mr-2 shrink-0 text-zinc-500" aria-hidden />
          <input
            bind:this={mobileSearchInput}
            type="search"
            enterkeyhint="search"
            value={hub.query}
            oninput={(event) => handleSearchInput(event.currentTarget.value)}
            onkeydown={handleMobileSearchKeydown}
            placeholder="搜索视频、作者、标签"
            aria-label="搜索视频、作者、标签"
            class="min-w-0 flex-1 appearance-none bg-transparent text-base text-white placeholder:text-zinc-500 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {#if hub.query}
            <button
              type="button"
              onclick={clearSearch}
              aria-label="清空搜索"
              class="flex size-8 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white active:scale-95"
            >
              <Icon icon={mdiClose} size="1rem" aria-hidden />
            </button>
          {/if}
        </div>

        <button
          type="button"
          onclick={closeMobileSearch}
          aria-label="收起搜索"
          class="flex size-10 shrink-0 items-center justify-center rounded-full text-white hover:bg-white/10"
        >
          <Icon icon={mdiClose} size="1.25rem" aria-hidden />
        </button>
      </form>
    {/if}

    {#if canSearch}
      <div class="hidden min-w-0 flex-1 justify-center sm:flex">
        <form onsubmit={handleSearchSubmit} class="flex w-full max-w-[520px] items-center" role="search">
          <div
            class="flex h-10 w-full items-center rounded-full border border-white/[0.08] bg-[#18181b] pl-4 pr-1.5 transition focus-within:border-white/40 focus-within:bg-[#1e1e23]"
          >
            <input
              type="search"
              value={hub.query}
              oninput={(event) => handleSearchInput(event.currentTarget.value)}
              placeholder="搜索视频、作者、标签"
              aria-label="搜索视频、作者、标签"
              class="min-w-0 flex-1 appearance-none bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {#if hub.query}
              <button
                type="button"
                onclick={clearSearch}
                aria-label="清空搜索"
                class="mr-1 flex size-7 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
              >
                <Icon icon={mdiClose} size="1rem" aria-hidden />
              </button>
            {/if}
            <button
              type="submit"
              aria-label="搜索"
              class="flex size-8 shrink-0 items-center justify-center rounded-full text-zinc-300 transition hover:bg-white/10 hover:text-white"
            >
              <Icon icon={mdiMagnify} size="1.2rem" aria-hidden />
            </button>
          </div>
        </form>
      </div>
    {/if}

    <div class="ml-auto flex shrink-0 items-center gap-3 lg:gap-5">
      <HubNav {hub} section="right" />
      <div
        class={[isMobileSearchOpen && canSearch ? 'hidden sm:flex' : 'flex', 'shrink-0 items-center gap-1 sm:gap-3']}
      >
        {#if canSearch}
          <button
            type="button"
            aria-label="展开搜索"
            aria-expanded={isMobileSearchOpen}
            onclick={openMobileSearch}
            class={[
              'flex size-9 shrink-0 items-center justify-center rounded-full border transition active:scale-95 sm:hidden',
              hasActiveQuery
                ? 'border-white bg-white text-zinc-950'
                : 'border-white/10 bg-[#1a1a1e] text-zinc-300 hover:bg-white/12 hover:text-white',
            ]}
          >
            <Icon icon={mdiMagnify} size="1.15rem" aria-hidden />
          </button>

          <a
            href="{Route.hub()}?view=import"
            aria-label="导入"
            title="导入"
            onclick={(event) => {
              event.preventDefault();
              hub.navigate('import');
            }}
            aria-current={hub.view === 'import' ? 'page' : undefined}
            class="upload-link flex size-10 items-center justify-center text-sky-300 transition-colors hover:text-sky-200"
          >
            <Icon icon={mdiCloudUploadOutline} size="1.58rem" aria-hidden />
          </a>
        {/if}

        {#if authManager.authenticated}
          <div
            class="relative shrink-0"
            {@attach clickOutside({
              onOutclick: () => (isAccountMenuOpen = false),
              onEscape: () => (isAccountMenuOpen = false),
            })}
          >
            <button
              type="button"
              onclick={handleToggleAccountMenu}
              aria-label="账号菜单"
              aria-expanded={isAccountMenuOpen}
              title="{authManager.user.name} ({authManager.user.email})"
              class="account flex rounded-full bg-linear-to-tr from-cyan-400 via-blue-500 to-pink-400 p-[1.5px] transition-transform hover:scale-105"
            >
              {#key authManager.user}
                <span class="flex rounded-full bg-[#101014] p-0.5">
                  <UserAvatar user={authManager.user} size="sm" noTitle />
                </span>
              {/key}
            </button>

            {#if isAccountMenuOpen}
              <HomeAccountMenu {hub} onClose={() => (isAccountMenuOpen = false)} />
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </div>
</header>

<style>
  @media (hover: hover) and (prefers-reduced-motion: no-preference) {
    .upload-link:hover :global(svg) {
      animation: hop 0.38s ease-out;
    }
  }
  @keyframes hop {
    0%,
    100% {
      transform: translateY(0);
    }
    38% {
      transform: translateY(-5px);
    }
    72% {
      transform: translateY(1px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .account:hover {
      scale: 1;
    }
  }
</style>
