<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiCheck, mdiChevronDown, mdiClose, mdiMagnify } from '@mdi/js';
  import { favoritesStore } from '../lib/favorites.svelte.ts';
  import type { FeedController } from '../lib/feed-state.svelte.ts';
  import { SOURCE_OPTIONS } from '../lib/feed.ts';

  interface Props {
    feed: FeedController;
  }

  let { feed }: Props = $props();
  let searchInput = $state<HTMLInputElement | undefined>(undefined);
  let isSourceMenuOpen = $state(false);

  const activeOption = $derived(
    SOURCE_OPTIONS.find((option) => option.id === feed.activeSource) ?? SOURCE_OPTIONS[0],
  );

  function handleSearchToggle(event: MouseEvent) {
    event.stopPropagation();
    isSourceMenuOpen = false;
    feed.toggleSearch();
    if (feed.isSearchOpen) {
      queueMicrotask(() => searchInput?.focus());
    }
  }

  function handleSearchKeydown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Escape') {
      if (feed.searchQuery) {
        feed.clearSearch();
      } else {
        feed.toggleSearch(false);
      }
    }
  }
</script>

<svelte:window
  onclick={() => {
    isSourceMenuOpen = false;
  }}
/>

<header
  data-no-gesture
  class="vh-safe-top vh-safe-left vh-safe-right pointer-events-none fixed inset-x-0 top-0 z-30 bg-gradient-to-b from-black/88 via-black/48 to-transparent pb-5"
>
  <div class="mx-auto flex w-full max-w-5xl items-center justify-between gap-2.5">
    <div class="pointer-events-auto flex shrink-0 items-center gap-2">
      <div
        class="flex size-8 items-center justify-center rounded-xl border border-teal-400/35 bg-teal-400/15 shadow-[0_0_18px_rgba(45,212,191,0.2)] backdrop-blur-md"
        aria-hidden="true"
      >
        <svg class="size-4 text-teal-300" viewBox="0 0 24 24" fill="currentColor">
          <path d="M8 5.14v14l11-7-11-7Z" />
        </svg>
      </div>
      <span class="text-sm font-semibold tracking-tight text-white sm:text-base">VideoHub</span>
    </div>

    <div class="pointer-events-auto relative flex justify-center sm:hidden">
      <button
        type="button"
        aria-label="选择视频来源"
        aria-expanded={isSourceMenuOpen}
        aria-haspopup="listbox"
        data-testid="mobile-source-trigger"
        onclick={(event) => {
          event.stopPropagation();
          isSourceMenuOpen = !isSourceMenuOpen;
        }}
        class="inline-flex items-center gap-1.5 rounded-full border border-teal-400/55 bg-teal-400/16 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap text-teal-300 shadow-[0_0_14px_rgba(45,212,191,0.2)] backdrop-blur-md transition active:scale-95"
      >
        <span>{activeOption.label}</span>
        {#if activeOption.id === 'favorites' && favoritesStore.count > 0}
          <span class="rounded-full bg-teal-400/25 px-1.5 text-[10px] leading-4 text-teal-200">
            {favoritesStore.count}
          </span>
        {/if}
        <Icon
          icon={mdiChevronDown}
          size="0.95rem"
          class={isSourceMenuOpen ? 'rotate-180 transition-transform' : 'transition-transform'}
          aria-hidden
        />
      </button>

      {#if isSourceMenuOpen}
        <div
          role="listbox"
          aria-label="视频来源列表"
          data-testid="mobile-source-menu"
          class="absolute top-full left-1/2 mt-2 w-44 -translate-x-1/2 overflow-hidden rounded-2xl border border-white/15 bg-zinc-950/95 p-1.5 shadow-2xl backdrop-blur-xl"
        >
          {#each SOURCE_OPTIONS as option (option.id)}
            {@const isSelected = feed.activeSource === option.id}
            {@const count = option.id === 'favorites' ? favoritesStore.count : feed.sourceCounts[option.id]}
            <button
              type="button"
              role="option"
              aria-selected={isSelected}
              data-mobile-source-option={option.id}
              onclick={(event) => {
                event.stopPropagation();
                feed.selectSource(option.id);
                isSourceMenuOpen = false;
              }}
              class={[
                'flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition',
                isSelected ? 'bg-teal-400/18 text-teal-300' : 'text-white/85 hover:bg-white/10',
              ]}
            >
              <span class="flex items-center gap-2">
                <span>{option.label}</span>
                <span class="text-[11px] text-white/45">{count}</span>
              </span>
              {#if isSelected}
                <Icon icon={mdiCheck} size="0.95rem" class="text-teal-300" aria-hidden />
              {/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>

    <nav
      aria-label="视频来源切换"
      class="vh-scrollbar-hidden pointer-events-auto hidden min-w-0 flex-1 items-center justify-center gap-1.5 overflow-x-auto px-1 py-0.5 sm:flex"
      onwheel={(event) => event.stopPropagation()}
    >
      <div role="tablist" aria-label="视频来源" class="flex items-center gap-1.5">
        {#each SOURCE_OPTIONS as option (option.id)}
          {@const isActive = feed.activeSource === option.id}
          {@const count = option.id === 'favorites' ? favoritesStore.count : feed.sourceCounts[option.id]}
          <button
            type="button"
            role="tab"
            aria-selected={isActive}
            data-source-tab={option.id}
            onclick={(event) => {
              event.stopPropagation();
              feed.selectSource(option.id);
            }}
            class={[
              'inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-all duration-200',
              isActive
                ? 'border-teal-400/60 bg-teal-400/18 text-teal-300 shadow-[0_0_14px_rgba(45,212,191,0.22)] backdrop-blur-md'
                : 'border-white/10 bg-white/8 text-white/75 backdrop-blur-md hover:border-white/25 hover:bg-white/14 hover:text-white',
            ]}
          >
            <span>{option.label}</span>
            {#if option.id === 'favorites' && count > 0}
              <span class="rounded-full bg-teal-400/25 px-1.5 text-[10px] leading-4 text-teal-200">
                {count}
              </span>
            {/if}
          </button>
        {/each}
      </div>
    </nav>

    <button
      type="button"
      aria-label={feed.isSearchOpen ? '收起搜索' : '展开搜索'}
      aria-expanded={feed.isSearchOpen}
      data-testid="search-toggle"
      onclick={handleSearchToggle}
      class={[
        'pointer-events-auto relative flex size-9 shrink-0 items-center justify-center rounded-full border backdrop-blur-md transition-all',
        feed.isSearchOpen || feed.searchQuery
          ? 'border-teal-400/55 bg-teal-400/18 text-teal-300'
          : 'border-white/12 bg-black/45 text-white/90 hover:border-white/28 hover:bg-white/12',
      ]}
    >
      <Icon icon={mdiMagnify} size="1.15rem" aria-hidden />
      {#if feed.searchQuery && !feed.isSearchOpen}
        <span class="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-teal-300"></span>
      {/if}
    </button>
  </div>

  {#if feed.isSearchOpen}
    <div
      class="pointer-events-auto mx-auto mt-2.5 flex w-full max-w-2xl items-center gap-2 rounded-2xl border border-white/15 bg-black/80 px-3.5 py-2 shadow-2xl backdrop-blur-xl"
      role="search"
    >
      <Icon icon={mdiMagnify} size="1.05rem" class="shrink-0 text-teal-300" aria-hidden />
      <input
        bind:this={searchInput}
        type="search"
        value={feed.searchQuery}
        placeholder="搜索标题、文案、作者、标签…"
        aria-label="搜索视频文案、作者或标签"
        data-testid="search-input"
        oninput={(event) => feed.setSearchQuery(event.currentTarget.value)}
        onkeydown={handleSearchKeydown}
        class="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-white/45 focus:outline-none"
      />
      {#if feed.searchQuery}
        <span class="shrink-0 text-xs text-teal-300/90" data-testid="search-result-count">
          {feed.filteredItems.length} 条
        </span>
        <button
          type="button"
          aria-label="清空搜索"
          data-testid="search-clear"
          onclick={() => feed.clearSearch()}
          class="flex size-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80 transition hover:bg-white/20 hover:text-white"
        >
          <Icon icon={mdiClose} size="0.85rem" aria-hidden />
        </button>
      {/if}
      <button
        type="button"
        aria-label="关闭搜索栏"
        onclick={() => feed.toggleSearch(false)}
        class="shrink-0 rounded-lg px-2 py-1 text-xs text-white/65 transition hover:bg-white/10 hover:text-white"
      >
        收起
      </button>
    </div>
  {/if}
</header>
