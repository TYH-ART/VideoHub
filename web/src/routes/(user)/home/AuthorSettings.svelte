<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiChevronDown, mdiChevronUp, mdiClose, mdiPencil, mdiPinOutline, mdiRefresh } from '@mdi/js';
  import { onMount } from 'svelte';
  import AuthorAvatar from './AuthorAvatar.svelte';
  import AuthorMergePanel from './AuthorMergePanel.svelte';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import { artwork } from './artwork.svelte.ts';
  import {
    AUTHOR_PLATFORMS,
    AUTHOR_SORT_OPTIONS,
    authorOrders,
    collectPlatformAuthors,
    type AuthorPlatform,
    type AuthorSortMode,
  } from './authors.svelte.ts';
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  const BATCH_SIZE = 30;

  let selectedPlatform = $state<AuthorPlatform>('bilibili');
  let hasPickedPlatform = $state(false);
  let visibleCount = $state(BATCH_SIZE);
  let draggedIndex = $state<number | null>(null);
  let scrollContainer = $state<HTMLElement | undefined>(undefined);
  let loadMoreSentinel = $state<HTMLElement | undefined>(undefined);

  const platformCounts = $derived.by(() => {
    const counts: Record<AuthorPlatform, number> = {
      bilibili: 0,
      douyin: 0,
      youtube: 0,
      other: 0,
    };
    for (const platform of AUTHOR_PLATFORMS) {
      counts[platform.id] = collectPlatformAuthors(hub.clips, platform.id).length;
    }
    return counts;
  });

  const activeMode = $derived(authorOrders.getMode(selectedPlatform));
  const activePrefs = $derived(authorOrders.getPrefs(selectedPlatform));
  const sortedAuthors = $derived(authorOrders.getSortedAuthors(hub.clips, selectedPlatform));
  const visibleAuthors = $derived(sortedAuthors.slice(0, visibleCount));
  const hasMore = $derived(visibleCount < sortedAuthors.length);
  const orderedNames = $derived(sortedAuthors.map((entry) => entry.name));
  const canReset = $derived(activeMode !== 'count' || activePrefs.order.length > 0);

  onMount(() => {
    authorOrders.syncUser();
  });

  $effect(() => {
    if (hasPickedPlatform) {
      return;
    }
    if (hub.source !== 'all' && AUTHOR_PLATFORMS.some((entry) => entry.id === hub.source)) {
      selectedPlatform = hub.source as AuthorPlatform;
      return;
    }
    const nonEmpty = AUTHOR_PLATFORMS.find((entry) => platformCounts[entry.id] > 0);
    if (nonEmpty) {
      selectedPlatform = nonEmpty.id;
    }
  });

  $effect(() => {
    void selectedPlatform;
    visibleCount = BATCH_SIZE;
    scrollContainer?.scrollTo({ top: 0 });
  });

  $effect(() => {
    const container = scrollContainer;
    const sentinel = loadMoreSentinel;
    if (!container || !sentinel || !hasMore || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          visibleCount = Math.min(sortedAuthors.length, visibleCount + BATCH_SIZE);
        }
      },
      { root: container, rootMargin: '120px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  });

  function selectPlatform(platform: AuthorPlatform) {
    hasPickedPlatform = true;
    selectedPlatform = platform;
  }

  function selectSortMode(mode: AuthorSortMode) {
    authorOrders.setMode(selectedPlatform, mode, sortedAuthors);
  }

  function handleListScroll() {
    if (!scrollContainer || !hasMore) {
      return;
    }
    const { scrollTop, clientHeight, scrollHeight } = scrollContainer;
    if (scrollTop + clientHeight >= scrollHeight - 80) {
      visibleCount = Math.min(sortedAuthors.length, visibleCount + BATCH_SIZE);
    }
  }

  function handleDrop(targetIndex: number) {
    if (draggedIndex === null || draggedIndex === targetIndex) {
      draggedIndex = null;
      return;
    }
    authorOrders.moveAuthorToIndex(selectedPlatform, orderedNames, draggedIndex, targetIndex);
    draggedIndex = null;
  }
</script>

<div class="flex flex-col gap-4">
<section aria-label="作者排序设置" class="overflow-hidden rounded-2xl border border-white/10 bg-[#141416]">
  <div class="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-3.5 sm:px-5">
    <div class="flex min-w-0 items-center gap-2">
      <h2 class="text-sm font-medium text-zinc-100">平台作者排序与头像</h2>
      <span class="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] text-zinc-400 tabular-nums">
        {sortedAuthors.length} 人
      </span>
    </div>

    {#if canReset}
      <button
        type="button"
        onclick={() => authorOrders.resetPlatform(selectedPlatform)}
        class="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.05] px-2.5 py-1 text-xs text-zinc-300 transition hover:bg-white/10 hover:text-white"
      >
        <Icon icon={mdiRefresh} size="0.9rem" aria-hidden />
        <span>恢复默认</span>
      </button>
    {/if}
  </div>

  <div class="flex flex-col gap-3 p-4 sm:p-5">
    <div role="tablist" aria-label="选择平台" class="flex flex-wrap gap-1.5">
      {#each AUTHOR_PLATFORMS as platform (platform.id)}
        {@const isSelected = selectedPlatform === platform.id}
        <button
          type="button"
          role="tab"
          aria-selected={isSelected}
          onclick={() => selectPlatform(platform.id)}
          class={[
            'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition',
            isSelected
              ? 'border-white bg-white text-zinc-950'
              : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09] hover:text-white',
          ]}
        >
          <LibrarySourceIcon source={platform.id} active={isSelected} class="size-3.5 shrink-0" />
          <span>{platform.label}</span>
          <span
            class={[
              'rounded-full px-1.5 text-[10px]/4 tabular-nums',
              isSelected ? 'bg-zinc-900/15 text-zinc-950' : 'bg-white/10 text-zinc-400',
            ]}
          >
            {platformCounts[platform.id]}
          </span>
        </button>
      {/each}
    </div>

    <div class="flex flex-wrap items-center justify-between gap-2">
      <div role="radiogroup" aria-label="排序方式" class="flex flex-wrap items-center gap-1.5">
        {#each AUTHOR_SORT_OPTIONS as option (option.id)}
          {@const active = activeMode === option.id}
          <button
            type="button"
            role="radio"
            aria-checked={active}
            onclick={() => selectSortMode(option.id)}
            class={[
              'rounded-full border px-3 py-1 text-xs font-medium transition',
              active
                ? 'border-white bg-white text-zinc-950'
                : 'border-white/10 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08] hover:text-white',
            ]}
          >
            {option.label}
          </button>
        {/each}
      </div>

      <span class="text-xs text-zinc-500">
        {activeMode === 'manual' ? '按账号保存，可拖拽或点击按钮调整顺序' : '按账号保存各平台默认排序'}
      </span>
    </div>

    {#if sortedAuthors.length === 0}
      <div class="rounded-xl border border-white/[0.06] bg-black/20 px-4 py-6 text-center text-xs text-zinc-500">
        {hub.loading && hub.clips.length === 0 ? '正在加载作者列表…' : '当前平台暂无作者'}
      </div>
    {:else}
      <div
        bind:this={scrollContainer}
        onscroll={handleListScroll}
        class="max-h-80 overflow-y-auto rounded-xl border border-white/[0.08] bg-black/25 immich-scrollbar"
      >
        <ul class="divide-y divide-white/[0.06]">
          {#each visibleAuthors as entry, index (entry.name)}
            {@const hasCustomAvatar = Boolean(artwork.avatar(entry.name).trim())}
            <li
              draggable={activeMode === 'manual'}
              ondragstart={() => {
                draggedIndex = index;
              }}
              ondragover={(event) => {
                if (activeMode === 'manual') {
                  event.preventDefault();
                }
              }}
              ondrop={(event) => {
                event.preventDefault();
                handleDrop(index);
              }}
              ondragend={() => {
                draggedIndex = null;
              }}
              class={[
                'flex items-center justify-between gap-2 px-3 py-2 text-sm transition',
                draggedIndex === index ? 'bg-white/[0.08] opacity-60' : 'hover:bg-white/[0.04]',
              ]}
            >
              <div class="flex min-w-0 items-center gap-2.5">
                <span class="w-5 shrink-0 text-right text-xs text-zinc-500 tabular-nums">{index + 1}</span>
                <AuthorAvatar name={entry.name} cover={entry.cover} size="sm" forceShow />
                <span class="truncate text-zinc-100">{entry.name}</span>
              </div>

              <div class="flex shrink-0 items-center gap-1">
                <span class="pr-1 text-xs text-zinc-400 tabular-nums">{entry.count} 作品</span>

                <button
                  type="button"
                  title="修改头像"
                  aria-label="修改 {entry.name} 头像"
                  onclick={() => artwork.editAvatar(entry.name)}
                  class="flex size-7 items-center justify-center rounded-full text-zinc-300 transition hover:bg-white/10 hover:text-white"
                >
                  <Icon icon={mdiPencil} size="0.95rem" aria-hidden />
                </button>

                {#if hasCustomAvatar}
                  <button
                    type="button"
                    title="清除头像"
                    aria-label="清除 {entry.name} 头像"
                    onclick={() => artwork.clearAvatar(entry.name)}
                    class="flex size-7 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
                  >
                    <Icon icon={mdiClose} size="0.95rem" aria-hidden />
                  </button>
                {/if}

                {#if activeMode === 'manual'}
                  <div class="flex items-center gap-0.5 pl-0.5">
                    <button
                      type="button"
                      disabled={index === 0}
                      title="置顶"
                      aria-label="置顶 {entry.name}"
                      onclick={() => authorOrders.moveAuthorToTop(selectedPlatform, orderedNames, entry.name)}
                      class="flex size-7 items-center justify-center rounded-full text-zinc-300 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <Icon icon={mdiPinOutline} size="0.95rem" aria-hidden />
                    </button>
                    <button
                      type="button"
                      disabled={index === 0}
                      title="上移"
                      aria-label="上移 {entry.name}"
                      onclick={() => authorOrders.moveAuthor(selectedPlatform, orderedNames, entry.name, -1)}
                      class="flex size-7 items-center justify-center rounded-full text-zinc-300 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <Icon icon={mdiChevronUp} size="1.05rem" aria-hidden />
                    </button>
                    <button
                      type="button"
                      disabled={index === sortedAuthors.length - 1}
                      title="下移"
                      aria-label="下移 {entry.name}"
                      onclick={() => authorOrders.moveAuthor(selectedPlatform, orderedNames, entry.name, 1)}
                      class="flex size-7 items-center justify-center rounded-full text-zinc-300 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <Icon icon={mdiChevronDown} size="1.05rem" aria-hidden />
                    </button>
                  </div>
                {/if}
              </div>
            </li>
          {/each}
        </ul>

        {#if hasMore}
          <div bind:this={loadMoreSentinel} class="flex justify-center border-t border-white/[0.06] py-2">
            <button
              type="button"
              onclick={() => (visibleCount = Math.min(sortedAuthors.length, visibleCount + BATCH_SIZE))}
              class="rounded-full px-3 py-1 text-xs text-zinc-400 transition hover:bg-white/10 hover:text-white"
            >
              加载更多作者 ({sortedAuthors.length - visibleCount})
            </button>
          </div>
        {/if}
      </div>
    {/if}
  </div>
</section>

<AuthorMergePanel {hub} platform={selectedPlatform} />
</div>
