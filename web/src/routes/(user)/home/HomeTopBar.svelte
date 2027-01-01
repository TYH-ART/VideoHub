<script lang="ts">
  import { clickOutside } from '#lib/actions/click-outside.ts';
  import UserAvatar from '#lib/components/shared-components/UserAvatar.svelte';
  import VideoHubLogo from '#lib/components/shared-components/VideoHubLogo.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { Route } from '#lib/route.ts';
  import { openFileUploadDialog } from '#lib/utils/file-uploader.ts';
  import { Icon } from '@immich/ui';
  import { mdiClose, mdiMagnify, mdiMenu, mdiPlus } from '@mdi/js';
  import HomeAccountMenu from './HomeAccountMenu.svelte';
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
    onToggleSidebar: () => void;
  }

  let { hub, onToggleSidebar }: Props = $props();

  let isAccountMenuOpen = $state(false);
  let isMobileSearchOpen = $state(false);
  let mobileSearchInput = $state<HTMLInputElement | undefined>(undefined);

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

  function clearSearch() {
    hub.query = '';
  }

  function toggleMobileSearch() {
    isMobileSearchOpen = !isMobileSearchOpen;
    if (isMobileSearchOpen) {
      queueMicrotask(() => mobileSearchInput?.focus());
    }
  }
</script>

<header class="sticky top-0 z-30 shrink-0 border-b border-white/[0.06] bg-[#0a0a0a]/95 backdrop-blur-md">
  <div class="flex h-16 w-full items-center justify-between gap-2 px-3 sm:gap-4 sm:px-5">
    <div class="flex shrink-0 items-center gap-2 sm:gap-3">
      <button
        type="button"
        aria-label="切换导航菜单"
        onclick={onToggleSidebar}
        class="flex size-9 shrink-0 items-center justify-center rounded-full text-zinc-300 transition hover:bg-white/10 hover:text-white active:scale-95"
      >
        <Icon icon={mdiMenu} size="1.35rem" aria-hidden />
      </button>

      <a
        href={Route.hub()}
        onclick={(event) => {
          event.preventDefault();
          hub.navigate('home');
        }}
        class="flex shrink-0 items-center gap-2 rounded-lg px-1 py-1 text-white transition hover:opacity-90"
      >
        <VideoHubLogo variant="icon" size="tiny" class="size-7 sm:size-8" />
        <span class="text-base font-semibold tracking-tight text-white sm:text-lg">VideoHub</span>
      </a>
    </div>

    {#if hub.view !== 'settings'}
      <div class="hidden min-w-0 flex-1 justify-center px-2 sm:flex">
        <form onsubmit={handleSearchSubmit} class="flex w-full max-w-[520px] items-center" role="search">
          <div
            class="flex h-10 w-full items-center rounded-full border border-white/[0.08] bg-[#18181b] pl-4 pr-1.5 transition focus-within:border-teal-400/55 focus-within:bg-[#1e1e23]"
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

    <div class="flex shrink-0 items-center gap-1.5 sm:gap-3">
      {#if hub.view !== 'settings'}
        <button
          type="button"
          aria-label={isMobileSearchOpen ? '收起搜索' : '展开搜索'}
          aria-expanded={isMobileSearchOpen}
          onclick={toggleMobileSearch}
          class={[
            'flex size-9 shrink-0 items-center justify-center rounded-full border transition sm:hidden',
            isMobileSearchOpen || hub.query
              ? 'border-teal-400/50 bg-teal-400/15 text-teal-300'
              : 'border-white/10 bg-[#1a1a1e] text-zinc-300 hover:bg-white/12 hover:text-white',
          ]}
        >
          <Icon icon={mdiMagnify} size="1.15rem" aria-hidden />
        </button>

        <button
          type="button"
          onclick={() => void openFileUploadDialog()}
          class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-[#1a1a1e] px-3 text-xs font-medium text-zinc-100 transition hover:border-white/20 hover:bg-white/14 active:scale-95 sm:px-4 sm:text-sm"
        >
          <Icon icon={mdiPlus} size="1.05rem" aria-hidden />
          <span>导入</span>
        </button>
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
            onclick={() => (isAccountMenuOpen = !isAccountMenuOpen)}
            aria-label="账号菜单"
            aria-expanded={isAccountMenuOpen}
            title="{authManager.user.name} ({authManager.user.email})"
            class="flex rounded-full ring-1 ring-white/15 transition hover:ring-teal-400/60"
          >
            {#key authManager.user}
              <UserAvatar user={authManager.user} size="md" noTitle />
            {/key}
          </button>

          {#if isAccountMenuOpen}
            <HomeAccountMenu {hub} onClose={() => (isAccountMenuOpen = false)} />
          {/if}
        </div>
      {/if}
    </div>
  </div>

  {#if isMobileSearchOpen && hub.view !== 'settings'}
    <div class="border-t border-white/[0.06] bg-[#0a0a0a] px-3 py-2 sm:hidden">
      <form onsubmit={handleSearchSubmit} class="flex items-center gap-2" role="search">
        <div
          class="flex h-9 min-w-0 flex-1 items-center rounded-full border border-white/[0.1] bg-[#18181b] pl-3.5 pr-1.5 focus-within:border-teal-400/55"
        >
          <input
            bind:this={mobileSearchInput}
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
              class="flex size-7 shrink-0 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
            >
              <Icon icon={mdiClose} size="0.95rem" aria-hidden />
            </button>
          {/if}
          <button
            type="submit"
            aria-label="搜索"
            class="flex size-7 shrink-0 items-center justify-center rounded-full text-zinc-300 hover:bg-white/10 hover:text-white"
          >
            <Icon icon={mdiMagnify} size="1.1rem" aria-hidden />
          </button>
        </div>
        <button
          type="button"
          onclick={() => (isMobileSearchOpen = false)}
          class="shrink-0 rounded-full px-2.5 py-1.5 text-xs text-zinc-400 hover:bg-white/10 hover:text-white"
        >
          收起
        </button>
      </form>
    </div>
  {/if}
</header>
