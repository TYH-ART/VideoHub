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
  import { navHop } from './nav-motion.ts';

  let { hub }: { hub: HubModel } = $props();
  let isAccountMenuOpen = $state(false);
  let isDesktopSearchOpen = $state(false);
  let isMobileSearchOpen = $state(false);
  let desktopSearchInput = $state<HTMLInputElement | undefined>(undefined);
  let mobileSearchInput = $state<HTMLInputElement | undefined>(undefined);
  let previousView = hub.view;

  const canSearch = $derived(hub.view !== 'settings');
  const hasActiveQuery = $derived(hub.query.trim().length > 0);
  const isAllHome = $derived(hub.view === 'home' && hub.source === 'all');
  const markLabel = $derived(
    isAllHome ? '双击刷新推荐' : hub.hasAuthorPanel ? '切换作者侧栏' : '返回上一级',
  );

  $effect(() => {
    const currentView = hub.view;
    if (currentView === 'settings') {
      isDesktopSearchOpen = false;
      isMobileSearchOpen = false;
    } else if (currentView !== previousView && currentView !== 'library') {
      isDesktopSearchOpen = false;
      isMobileSearchOpen = false;
    }
    previousView = currentView;
  });

  function focusDesktopSearch() {
    void tick().then(() => {
      desktopSearchInput?.focus();
    });
  }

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
    if (isDesktopSearchOpen) {
      focusDesktopSearch();
    } else if (isMobileSearchOpen) {
      focusMobileSearch();
    }
  }

  function openDesktopSearch() {
    isAccountMenuOpen = false;
    isDesktopSearchOpen = true;
    focusDesktopSearch();
  }

  function closeDesktopSearch() {
    isDesktopSearchOpen = false;
    desktopSearchInput?.blur();
  }

  function toggleDesktopSearch() {
    if (isDesktopSearchOpen) {
      closeDesktopSearch();
    } else {
      openDesktopSearch();
    }
  }

  function handleDesktopSearchKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      closeDesktopSearch();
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
    isDesktopSearchOpen = false;
    isMobileSearchOpen = false;
    if (hub.hasAuthorPanel) {
      hub.authorsOpen = !hub.authorsOpen;
      return;
    }
    if (isAllHome) {
      if (event.detail === 2) {
        hub.homeRevision += 1;
      }
      return;
    }
    hub.back();
  }

  function handleToggleAccountMenu() {
    isDesktopSearchOpen = false;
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
    <HubMark label={markLabel} expanded={hub.hasAuthorPanel ? hub.authorsOpen : undefined} action={markClick} />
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

    <div class="ml-auto flex shrink-0 items-center gap-2 sm:gap-3 lg:gap-4">
      {#if canSearch}
        <div
          class="desktop-search hidden items-center sm:flex"
          data-testid="desktop-search"
          data-open={isDesktopSearchOpen ? 'true' : 'false'}
          {@attach clickOutside({
            onOutclick: () => {
              if (isDesktopSearchOpen) closeDesktopSearch();
            },
            onEscape: () => {
              if (isDesktopSearchOpen) closeDesktopSearch();
            },
          })}
        >
          <form
            onsubmit={handleSearchSubmit}
            role="search"
            class="search-shell flex h-10 items-center rounded-full"
            class:open={isDesktopSearchOpen}
          >
            <div class="search-field flex min-w-0 items-center" aria-hidden={!isDesktopSearchOpen}>
              <input
                bind:this={desktopSearchInput}
                type="search"
                value={hub.query}
                tabindex={isDesktopSearchOpen ? 0 : -1}
                oninput={(event) => handleSearchInput(event.currentTarget.value)}
                onkeydown={handleDesktopSearchKeydown}
                placeholder="搜索视频、作者、标签"
                aria-label="搜索视频、作者、标签"
                class="min-w-0 flex-1 appearance-none bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {#if hub.query}
                <button
                  type="button"
                  tabindex={isDesktopSearchOpen ? 0 : -1}
                  onclick={clearSearch}
                  aria-label="清空搜索"
                  class="mr-1 flex size-7 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
                >
                  <Icon icon={mdiClose} size="1rem" aria-hidden />
                </button>
              {/if}
            </div>
            <button
              type="button"
              use:navHop
              onclick={toggleDesktopSearch}
              aria-label={isDesktopSearchOpen ? '收起搜索' : '展开搜索'}
              aria-expanded={isDesktopSearchOpen}
              title="搜索"
              class={[
                'search-trigger flex size-10 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white',
                hasActiveQuery && !isDesktopSearchOpen ? 'text-white' : 'text-[#e7e7ec] hover:text-white',
              ]}
            >
              <span class="flex" data-nav-hop>
                <Icon icon={mdiMagnify} size="1.35rem" aria-hidden />
              </span>
            </button>
          </form>
        </div>
      {/if}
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
            class="upload-link flex size-10 items-center justify-center rounded-lg text-[#e7e7ec] no-underline transition-colors hover:text-white focus-visible:text-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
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
              class="account flex rounded-full transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              {#key authManager.user}
                <UserAvatar user={authManager.user} size="sm" noTitle />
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
  .search-shell {
    border: 1px solid transparent;
    background: transparent;
    transition:
      background-color 180ms ease,
      border-color 180ms ease;
  }
  .search-shell.open {
    border-color: rgb(255 255 255 / 0.14);
    background: #18181b;
  }
  .search-shell.open:focus-within {
    border-color: rgb(255 255 255 / 0.4);
    background: #1e1e23;
  }
  .search-field {
    width: 0;
    opacity: 0;
    padding-left: 0;
    overflow: hidden;
    visibility: hidden;
    pointer-events: none;
    transition:
      width 220ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 180ms ease,
      padding-left 220ms cubic-bezier(0.22, 1, 0.36, 1),
      visibility 0s linear 220ms;
  }
  .search-shell.open .search-field {
    width: clamp(160px, 22vw, 280px);
    opacity: 1;
    padding-left: 0.875rem;
    visibility: visible;
    pointer-events: auto;
    transition:
      width 220ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 180ms ease,
      padding-left 220ms cubic-bezier(0.22, 1, 0.36, 1),
      visibility 0s linear 0s;
  }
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
    .search-shell,
    .search-field,
    .search-shell.open .search-field {
      transition: none;
    }
    .account:hover {
      scale: 1;
    }
  }
</style>
