<script lang="ts">
  import { untrack } from 'svelte';
  import ClipCard from './ClipCard.svelte';
  import { display } from './display.svelte.ts';
  import {
    HOME_CARD_ASPECT_RATIO,
    HomeFeedDeck,
    computeMasonryLayout,
    getVisibleMasonryItems,
    resolveWaterfallColumns,
    type FeedEntry,
  } from './home-feed.ts';
  import type { Clip, HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
    clips: Clip[];
    queryKey: string;
  }

  let { hub, clips, queryKey }: Props = $props();

  const deck = new HomeFeedDeck();

  let containerEl = $state<HTMLDivElement | undefined>(undefined);
  let feedEntries = $state<FeedEntry[]>([]);
  let containerWidth = $state(1200);
  let scrollTop = $state(0);
  let viewportHeight = $state(900);
  let containerTop = $state(0);
  let lastQueryKey = '';
  let initialized = false;

  const clipMap = $derived(new Map(clips.map((clip) => [clip.id, clip])));
  const columnCount = $derived(resolveWaterfallColumns(containerWidth, (base) => display.columns(base)));
  const columnGap = $derived(containerWidth < 640 ? 12 : 20);
  const rowGap = $derived(containerWidth < 640 ? 18 : 24);
  const footerHeight = $derived(display.author || display.date ? 72 : 50);
  const batchSize = $derived(Math.max(columnCount * 4, 20));

  function appendMore(allowLoop: boolean): boolean {
    const appended = deck.append(batchSize, allowLoop);
    if (appended.length === 0) {
      return false;
    }
    feedEntries = [...deck.entries];
    return true;
  }

  function getScrollContainer(): HTMLElement | null {
    return containerEl?.closest('main') ?? null;
  }

  function syncViewportMetrics() {
    const container = containerEl;
    if (!container) {
      return;
    }
    const scroller = getScrollContainer();
    if (scroller) {
      scrollTop = scroller.scrollTop;
      viewportHeight = scroller.clientHeight || window.innerHeight || 900;
      const scrollerRect = scroller.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      containerTop = containerRect.top - scrollerRect.top + scroller.scrollTop;
    } else {
      scrollTop = window.scrollY || 0;
      viewportHeight = window.innerHeight || 900;
      containerTop = container.getBoundingClientRect().top + scrollTop;
    }
  }

  function maybeAppendOnScroll() {
    if (deck.poolSize === 0) {
      return;
    }
    const scroller = getScrollContainer();
    const currentScrollTop = scroller ? scroller.scrollTop : window.scrollY || 0;
    const currentClientHeight = scroller ? scroller.clientHeight : window.innerHeight || 900;
    const currentScrollHeight = scroller ? scroller.scrollHeight : document.documentElement.scrollHeight;
    const remainingDistance = currentScrollHeight - currentScrollTop - currentClientHeight;
    const threshold = Math.max(currentClientHeight, 600);

    if (remainingDistance > threshold) {
      return;
    }

    if (deck.remainingInCycle > 0) {
      const canLoop = deck.poolSize >= 2 && currentScrollTop > 0;
      appendMore(canLoop);
      return;
    }

    if (deck.poolSize >= 2 && currentScrollTop > 0) {
      appendMore(true);
    }
  }

  $effect(() => {
    const ids = clips.map((clip) => clip.id);
    const currentQueryKey = queryKey;
    const initialCount = untrack(() => batchSize);

    if (!initialized || currentQueryKey !== lastQueryKey) {
      initialized = true;
      lastQueryKey = currentQueryKey;
      deck.reset(ids);
      deck.append(Math.min(ids.length, initialCount), false);
      feedEntries = [...deck.entries];
      return;
    }

    const removedSome = deck.syncPool(ids);
    if (deck.entries.length === 0 && ids.length > 0) {
      deck.append(Math.min(ids.length, initialCount), false);
      feedEntries = [...deck.entries];
    } else if (removedSome) {
      feedEntries = [...deck.entries];
    }
  });

  const layout = $derived(
    computeMasonryLayout(feedEntries, undefined, {
      containerWidth,
      columnCount,
      gap: columnGap,
      rowGap,
      footerHeight,
    }),
  );

  const visibleItems = $derived.by(() => {
    const relativeTop = Math.max(0, scrollTop - containerTop);
    const relativeBottom = Math.max(0, scrollTop - containerTop + viewportHeight);
    const overscan = Math.max(viewportHeight * 1.5, 900);
    return getVisibleMasonryItems(layout.items, relativeTop, relativeBottom, overscan);
  });

  $effect(() => {
    const container = containerEl;
    if (!container) {
      return;
    }

    const updateWidth = () => {
      const measured = container.clientWidth;
      if (measured > 0) {
        containerWidth = measured;
      } else if (typeof window !== 'undefined' && window.innerWidth > 0) {
        containerWidth = window.innerWidth;
      }
      syncViewportMetrics();
    };

    untrack(updateWidth);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        updateWidth();
      });
      resizeObserver.observe(container);
    }

    const scroller = container.closest('main');
    const onScroll = () => {
      syncViewportMetrics();
      maybeAppendOnScroll();
    };

    if (scroller) {
      scroller.addEventListener('scroll', onScroll, { passive: true });
    } else {
      window.addEventListener('scroll', onScroll, { passive: true });
    }
    window.addEventListener('resize', updateWidth, { passive: true });

    return () => {
      resizeObserver?.disconnect();
      if (scroller) {
        scroller.removeEventListener('scroll', onScroll);
      } else {
        window.removeEventListener('scroll', onScroll);
      }
      window.removeEventListener('resize', updateWidth);
    };
  });
</script>

{#if clips.length > 0}
  <section aria-label="发现推荐" class="pt-1">
    <div
      bind:this={containerEl}
      data-testid="home-waterfall"
      class="relative w-full"
      style:height={`${layout.totalHeight}px`}
    >
      {#each visibleItems as item (item.entry.key)}
        {@const clip = clipMap.get(item.entry.clipId)}
        {#if clip}
          <div
            data-testid="waterfall-item"
            data-clip-id={clip.id}
            data-entry-key={item.entry.key}
            data-row={item.row}
            data-col={item.column}
            class="waterfall-card absolute top-0 left-0"
            style:width={`${item.width}px`}
            style:transform={`translate3d(${item.left}px, ${item.top}px, 0)`}
            style:--card-aspect={HOME_CARD_ASPECT_RATIO}
          >
            <ClipCard {hub} {clip} />
          </div>
        {/if}
      {/each}
    </div>
  </section>
{/if}

<style>
  .waterfall-card :global(.clip-thumb) {
    aspect-ratio: 16 / 9;
  }

  .waterfall-card :global(.clip-cover) {
    object-fit: cover;
    object-position: center;
  }

  .waterfall-card :global(.clip-card .line-clamp-2) {
    min-height: 2.75em;
  }
</style>
