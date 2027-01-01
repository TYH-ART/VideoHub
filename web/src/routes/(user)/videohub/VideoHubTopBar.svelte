<script lang="ts">
  import { Route } from '#lib/route.ts';
  import { mediaQueryManager } from '#lib/stores/media-query-manager.svelte.ts';
  import { Icon } from '@immich/ui';
  import {
    mdiAlertCircleOutline,
    mdiArrowLeft,
    mdiCheck,
    mdiChevronDown,
    mdiClose,
    mdiHomeOutline,
    mdiMagnify,
    mdiRefresh,
  } from '@mdi/js';
  import type { VideoHubController } from './videohub-state.svelte.ts';
  import { FILTER_OPTIONS, type VideoHubFilter } from './videohub.ts';

  interface Props {
    controller: VideoHubController;
  }

  let { controller }: Props = $props();
  let searchInput = $state<HTMLInputElement | undefined>(undefined);
  let isFilterMenuOpen = $state(false);

  const activeOption = $derived(
    FILTER_OPTIONS.find((option) => option.id === controller.activeFilter) ?? FILTER_OPTIONS[0],
  );

  function getOptionCount(id: VideoHubFilter): number {
    return controller.filterCounts[id];
  }

  function handleSearchToggle(event: MouseEvent) {
    event.stopPropagation();
    isFilterMenuOpen = false;
    controller.toggleSearch();
    if (controller.isSearchOpen) {
      queueMicrotask(() => searchInput?.focus());
    }
  }

  function handleSearchKeydown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Escape') {
      if (controller.searchQuery) {
        controller.clearSearch();
      } else {
        controller.toggleSearch(false);
      }
    }
  }
</script>

<svelte:window
  onclick={() => {
    isFilterMenuOpen = false;
  }}
/>

<header
  data-no-gesture
  class="pointer-events-none absolute inset-x-0 top-0 z-30 bg-linear-to-b from-black/88 via-black/48 to-transparent px-3 pt-[max(env(safe-area-inset-top,0px),0.75rem)] pb-5 sm:px-5"
>
  <div class="mx-auto flex w-full max-w-5xl items-center justify-between gap-2.5">
    <div class="pointer-events-auto flex shrink-0 items-center gap-2">
      {#if !mediaQueryManager.isFullSidebar}
        <a
          href={Route.photos()}
          data-testid="mobile-back-photos"
          aria-label="返回照片"
          onclick={(event) => event.stopPropagation()}
          class="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/15 bg-black/55 px-2.5 py-1.5 text-xs font-medium text-white/95 backdrop-blur-md transition hover:border-white/30 hover:bg-white/15 active:scale-95"
        >
          <Icon icon={mdiArrowLeft} size="1rem" aria-hidden />
          <span>照片</span>
        </a>
      {/if}

      <a
        href={Route.hub()}
        data-testid="back-home"
        aria-label="返回首页"
        onclick={(event) => event.stopPropagation()}
        class="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/15 bg-black/55 px-2.5 py-1.5 text-xs font-medium text-white/95 backdrop-blur-md transition hover:border-teal-400/50 hover:bg-teal-400/15 hover:text-teal-200 active:scale-95"
      >
        <Icon icon={mdiHomeOutline} size="1rem" aria-hidden />
        <span>首页</span>
      </a>

      <div class="flex items-center gap-2">
        <div
          class="flex size-8 items-center justify-center rounded-xl border border-teal-400/35 bg-teal-400/15 shadow-[0_0_18px_rgba(45,212,191,0.2)] backdrop-blur-md"
          aria-hidden="true"
        >
          <svg class="size-4 text-teal-300" viewBox="0 0 24 24" fill="currentColor">
            <path d="M8 5.14v14l11-7-11-7Z" />
          </svg>
        </div>
        <span class="text-sm font-semibold tracking-tight text-white max-sm:hidden sm:text-base">刷视频</span>
      </div>
    </div>

    <div class="pointer-events-auto relative flex justify-center sm:hidden">
      <button
        type="button"
        aria-label="筛选视频目录"
        aria-expanded={isFilterMenuOpen}
        aria-haspopup="listbox"
        data-testid="mobile-filter-trigger"
        onclick={(event) => {
          event.stopPropagation();
          isFilterMenuOpen = !isFilterMenuOpen;
        }}
        class="inline-flex items-center gap-1.5 rounded-full border border-teal-400/55 bg-teal-400/16 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap text-teal-300 shadow-[0_0_14px_rgba(45,212,191,0.2)] backdrop-blur-md transition active:scale-95"
      >
        <span>{activeOption.label}</span>
        {#if getOptionCount(activeOption.id) > 0}
          <span class="rounded-full bg-teal-400/25 px-1.5 text-[10px]/4 text-teal-200 tabular-nums">
            {getOptionCount(activeOption.id)}
          </span>
        {/if}
        <Icon
          icon={mdiChevronDown}
          size="0.95rem"
          class={isFilterMenuOpen ? 'rotate-180 transition-transform' : 'transition-transform'}
          aria-hidden
        />
      </button>

      {#if isFilterMenuOpen}
        <div
          role="listbox"
          aria-label="视频筛选列表"
          data-testid="mobile-filter-menu"
          class="absolute top-full left-1/2 mt-2 w-44 -translate-x-1/2 overflow-hidden rounded-2xl border border-white/15 bg-zinc-950/95 p-1.5 shadow-2xl backdrop-blur-xl"
        >
          {#each FILTER_OPTIONS as option (option.id)}
            <button
              type="button"
              role="option"
              aria-selected={controller.activeFilter === option.id}
              data-mobile-filter-option={option.id}
              onclick={(event) => {
                event.stopPropagation();
                controller.selectFilter(option.id);
                isFilterMenuOpen = false;
              }}
              class={[
                'flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-medium transition',
                controller.activeFilter === option.id
                  ? 'bg-teal-400/18 text-teal-300'
                  : 'text-white/85 hover:bg-white/10',
              ]}
            >
              <span class="flex items-center gap-2">
                <span>{option.label}</span>
                <span class="text-[11px] text-white/45 tabular-nums">{getOptionCount(option.id)}</span>
              </span>
              {#if controller.activeFilter === option.id}
                <Icon icon={mdiCheck} size="0.95rem" class="text-teal-300" aria-hidden />
              {/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>

    <nav
      aria-label="视频筛选切换"
      class="pointer-events-auto hidden min-w-0 flex-1 scrollbar-hidden items-center justify-center gap-1.5 overflow-x-auto px-1 py-0.5 sm:flex"
      onwheel={(event) => event.stopPropagation()}
    >
      <div role="tablist" aria-label="视频筛选" class="flex items-center gap-1.5">
        {#each FILTER_OPTIONS as option (option.id)}
          <button
            type="button"
            role="tab"
            aria-selected={controller.activeFilter === option.id}
            data-filter-tab={option.id}
            onclick={(event) => {
              event.stopPropagation();
              controller.selectFilter(option.id);
            }}
            class={[
              'inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-all duration-200',
              controller.activeFilter === option.id
                ? 'border-teal-400/60 bg-teal-400/18 text-teal-300 shadow-[0_0_14px_rgba(45,212,191,0.22)] backdrop-blur-md'
                : 'border-white/10 bg-white/8 text-white/75 backdrop-blur-md hover:border-white/25 hover:bg-white/14 hover:text-white',
            ]}
          >
            <span>{option.label}</span>
            <span class="rounded-full bg-white/10 px-1.5 text-[10px]/4 text-white/75 tabular-nums">
              {getOptionCount(option.id)}
            </span>
          </button>
        {/each}
      </div>
    </nav>

    <div class="pointer-events-auto flex shrink-0 items-center gap-1.5">
      {#if controller.status === 'ready' && controller.filteredItems.length > 0}
        <span
          data-testid="video-counter"
          class="hidden rounded-full border border-white/12 bg-black/45 px-2.5 py-1 text-xs font-medium text-white/75 tabular-nums backdrop-blur-md md:inline-flex"
        >
          {controller.safeIndex + 1} / {controller.filteredItems.length}
        </span>
      {/if}

      <button
        type="button"
        aria-label="刷新视频列表"
        data-testid="refresh-feed-button"
        onclick={(event) => {
          event.stopPropagation();
          void controller.loadFeed();
        }}
        class="hidden size-9 shrink-0 items-center justify-center rounded-full border border-white/12 bg-black/45 text-white/90 backdrop-blur-md transition-all hover:border-white/28 hover:bg-white/12 sm:flex"
      >
        <Icon icon={mdiRefresh} size="1.05rem" aria-hidden />
      </button>

      <button
        type="button"
        aria-label={controller.isSearchOpen ? '收起搜索' : '展开搜索'}
        aria-expanded={controller.isSearchOpen}
        data-testid="search-toggle"
        onclick={handleSearchToggle}
        class={[
          'relative flex size-9 shrink-0 items-center justify-center rounded-full border backdrop-blur-md transition-all',
          controller.isSearchOpen || controller.searchQuery
            ? 'border-teal-400/55 bg-teal-400/18 text-teal-300'
            : 'border-white/12 bg-black/45 text-white/90 hover:border-white/28 hover:bg-white/12',
        ]}
      >
        <Icon icon={mdiMagnify} size="1.15rem" aria-hidden />
        {#if controller.searchQuery && !controller.isSearchOpen}
          <span class="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-teal-300"></span>
        {/if}
      </button>
    </div>
  </div>

  {#if controller.isSearchOpen}
    <div
      class="pointer-events-auto mx-auto mt-2.5 flex w-full max-w-2xl items-center gap-2 rounded-2xl border border-white/15 bg-black/80 px-3.5 py-2 shadow-2xl backdrop-blur-xl"
      role="search"
    >
      <Icon icon={mdiMagnify} size="1.05rem" class="shrink-0 text-teal-300" aria-hidden />
      <input
        bind:this={searchInput}
        type="search"
        value={controller.searchQuery}
        placeholder="搜索文案、作者或话题…"
        aria-label="搜索视频文案、作者或话题"
        data-testid="search-input"
        oninput={(event) => controller.setSearchQuery(event.currentTarget.value)}
        onkeydown={handleSearchKeydown}
        class="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-white/45 focus:outline-none"
      />
      {#if controller.searchQuery}
        <span class="shrink-0 text-xs text-teal-300/90 tabular-nums" data-testid="search-result-count">
          {controller.filteredItems.length} 条
        </span>
        <button
          type="button"
          aria-label="清空搜索"
          data-testid="search-clear"
          onclick={() => controller.clearSearch()}
          class="flex size-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80 transition hover:bg-white/20 hover:text-white"
        >
          <Icon icon={mdiClose} size="0.85rem" aria-hidden />
        </button>
      {/if}
      <button
        type="button"
        aria-label="关闭搜索栏"
        onclick={() => controller.toggleSearch(false)}
        class="shrink-0 rounded-lg px-2 py-1 text-xs text-white/65 transition hover:bg-white/10 hover:text-white"
      >
        收起
      </button>
    </div>
  {/if}

  {#if controller.status === 'ready' && controller.paginationError}
    <div
      data-testid="load-more-error"
      role="status"
      class="pointer-events-auto mx-auto mt-2 flex w-fit items-center gap-2 rounded-full border border-rose-400/35 bg-black/78 px-3 py-1.5 text-xs text-rose-200 shadow-lg backdrop-blur-md"
    >
      <Icon icon={mdiAlertCircleOutline} size="0.95rem" class="shrink-0 text-rose-300" aria-hidden />
      <span>部分视频加载失败</span>
      <button
        type="button"
        data-testid="load-more-retry"
        onclick={(event) => {
          event.stopPropagation();
          void controller.retryLoadMore();
        }}
        class="rounded-full bg-rose-400/20 px-2.5 py-0.5 font-medium text-rose-100 transition hover:bg-rose-400/35 active:scale-95"
      >
        重试
      </button>
    </div>
  {:else if controller.status === 'ready' && controller.isLoadingMore}
    <div
      data-testid="load-more-indicator"
      class="pointer-events-none mx-auto mt-2 flex w-fit items-center gap-1.5 rounded-full border border-white/10 bg-black/55 px-3 py-1 text-[11px] text-white/70 backdrop-blur-md"
    >
      <span>继续加载更多中…</span>
    </div>
  {/if}
</header>
