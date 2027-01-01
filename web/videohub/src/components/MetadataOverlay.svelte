<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiHeartOutline } from '@mdi/js';
  import type { FeedController } from '../lib/feed-state.svelte.ts';
  import { deriveDisplayMetadata, formatCompactCount, formatPublishedDate, getSourceLabel } from '../lib/feed.ts';
  import type { FeedItem } from '../lib/types.ts';

  interface Props {
    feed: FeedController;
    item: FeedItem;
  }

  let { feed, item }: Props = $props();

  let expanded = $state(false);

  $effect(() => {
    void item.id;
    expanded = false;
  });

  const sourceLabel = $derived(getSourceLabel(item.source));
  const publishedLabel = $derived(formatPublishedDate(item.publishedAt));
  const likeLabel = $derived(formatCompactCount(item.likeCount));
  const display = $derived(deriveDisplayMetadata(item));
  const hasLongDescription = $derived(display.body.length > 68 || display.body.includes('\n'));
</script>

<section
  aria-label="视频信息"
  class="vh-safe-left vh-safe-right pointer-events-none fixed inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/92 via-black/52 to-transparent pt-24 pb-[calc(max(env(safe-area-inset-bottom,0px),0.5rem)+3.75rem)] sm:pt-28 sm:pb-20"
>
  <div class="mx-auto flex w-full max-w-5xl items-end">
    <div class="w-full max-w-[calc(100%-4.5rem)] space-y-1.5 sm:max-w-xl sm:space-y-2">
      <div class="flex flex-wrap items-center gap-2 text-xs">
        <span
          data-testid="current-source-badge"
          class="inline-flex items-center rounded-md border border-teal-400/45 bg-teal-400/18 px-2 py-0.5 font-medium text-teal-300 backdrop-blur-sm"
        >
          {sourceLabel}
        </span>
        {#if item.author}
          <span class="truncate font-semibold text-white drop-shadow" data-testid="current-author">
            @{item.author}
          </span>
        {/if}
        {#if likeLabel}
          <span
            data-testid="platform-like-count"
            class="inline-flex items-center gap-1 text-white/65"
          >
            <Icon icon={mdiHeartOutline} size="0.8rem" aria-hidden />
            <span>{likeLabel}</span>
          </span>
        {/if}
        {#if publishedLabel}
          <span class="text-white/55">{publishedLabel}</span>
        {/if}
      </div>

      {#if display.headline}
        <h1
          data-testid="current-title"
          class="line-clamp-2 text-base leading-snug font-semibold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] sm:text-lg"
        >
          {display.headline}
        </h1>
      {/if}

      {#if display.body}
        <div class="pointer-events-auto" data-no-gesture>
          <p
            data-testid="current-description"
            onwheel={(event) => {
              if (expanded) {
                event.stopPropagation();
              }
            }}
            ontouchmove={(event) => {
              if (expanded) {
                event.stopPropagation();
              }
            }}
            class={[
              'text-sm leading-relaxed whitespace-pre-line text-white/82 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]',
              expanded
                ? 'vh-scrollbar-hidden max-h-36 overflow-y-auto overscroll-contain pr-1'
                : 'line-clamp-2',
            ]}
          >
            {display.body}
          </p>
          {#if hasLongDescription}
            <button
              type="button"
              data-testid="description-toggle"
              onclick={(event) => {
                event.stopPropagation();
                expanded = !expanded;
              }}
              class="mt-0.5 text-xs font-medium text-teal-300 hover:text-teal-200"
            >
              {expanded ? '收起' : '展开全文'}
            </button>
          {/if}
        </div>
      {/if}

      {#if display.tags.length > 0}
        <div
          class="vh-scrollbar-hidden pointer-events-auto flex flex-nowrap items-center gap-1.5 overflow-x-auto pt-0.5"
          data-no-gesture
          data-testid="current-tags"
          onwheel={(event) => event.stopPropagation()}
        >
          {#each display.tags as tag (tag)}
            <button
              type="button"
              onclick={(event) => {
                event.stopPropagation();
                feed.setSearchQuery(tag);
                feed.toggleSearch(true);
              }}
              class="shrink-0 rounded-full border border-white/12 bg-white/10 px-2.5 py-0.5 text-xs whitespace-nowrap text-white/85 backdrop-blur-sm transition hover:border-teal-400/50 hover:bg-teal-400/18 hover:text-teal-200"
            >
              #{tag}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</section>
