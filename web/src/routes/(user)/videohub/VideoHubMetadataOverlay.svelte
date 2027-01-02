<script lang="ts">
  import LibrarySourceIcon from '../home/LibrarySourceIcon.svelte';
  import { info } from '../home/info.svelte.ts';
  import type { VideoHubController } from './videohub-state.svelte.ts';
  import { formatPublishedDate, isSlideshowAsset, type VideoHubItem } from './videohub.ts';

  interface Props {
    controller: VideoHubController;
    item: VideoHubItem;
  }

  let { controller, item }: Props = $props();

  let expanded = $state(false);

  $effect(() => {
    void item.douyinId;
    expanded = false;
  });

  const publishedLabel = $derived(formatPublishedDate(item.publishedAt));
  const hasLongBody = $derived(item.body.length > 68 || item.body.includes('\n'));
  const isSlideshow = $derived(isSlideshowAsset(item.asset));
</script>

<section
  aria-label="作品信息"
  class="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-linear-to-t from-black/92 via-black/52 to-transparent px-3 pt-24 pb-[calc(max(env(safe-area-inset-bottom,0px),0.5rem)+3.75rem)] sm:px-5 sm:pt-28 sm:pb-20"
>
  <div class="mx-auto flex w-full max-w-5xl items-end">
    <div class="w-full max-w-[calc(100%-4.5rem)] space-y-1.5 sm:max-w-xl sm:space-y-2">
      <div class="flex flex-wrap items-center gap-2 text-xs">
        <span
          data-testid="current-source-badge"
          role="img"
          title={isSlideshow ? '抖音图文' : '抖音'}
          aria-label={isSlideshow ? '抖音图文' : '抖音'}
          class="inline-flex items-center gap-1 rounded-md border border-white/18 bg-black/55 px-2 py-0.5 font-medium text-white backdrop-blur-sm"
        >
          <LibrarySourceIcon source="douyin" class="size-3.5" />
          {#if isSlideshow}
            <span aria-hidden="true">图文</span>
          {/if}
        </span>
        {#if item.inLiked}
          <span
            data-testid="badge-liked"
            class="inline-flex items-center rounded-md border border-white/15 bg-white/10 px-2 py-0.5 font-medium text-white/85 backdrop-blur-sm"
          >
            点赞
          </span>
        {/if}
        {#if item.inBookmarked}
          <span
            data-testid="badge-bookmarked"
            class="inline-flex items-center rounded-md border border-white/15 bg-white/10 px-2 py-0.5 font-medium text-white/85 backdrop-blur-sm"
          >
            目录收藏
          </span>
        {/if}
        {#if info.show('author') && item.author}
          <span class="truncate font-semibold text-white drop-shadow-sm" data-testid="current-author">
            @{item.author}
          </span>
        {/if}
        {#if info.show('date') && publishedLabel}
          <span class="text-white/55">{publishedLabel}</span>
        {/if}
      </div>

      {#if item.headline}
        <h1
          data-testid="current-title"
          class="line-clamp-2 text-base/snug font-semibold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.85)] sm:text-lg"
        >
          {item.headline}
        </h1>
      {/if}

      {#if info.show('caption') && item.body}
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
              'text-sm/relaxed whitespace-pre-line text-white/82 drop-shadow-[0_1px_3px_rgba(0,0,0,0.85)]',
              expanded ? 'max-h-36 scrollbar-hidden overflow-y-auto overscroll-contain pr-1' : 'line-clamp-2',
            ]}
          >
            {item.body}
          </p>
          {#if hasLongBody}
            <button
              type="button"
              data-testid="description-toggle"
              onclick={(event) => {
                event.stopPropagation();
                expanded = !expanded;
              }}
              class="mt-0.5 text-xs font-medium text-white/90 hover:text-white"
            >
              {expanded ? '收起' : '展开全文'}
            </button>
          {/if}
        </div>
      {/if}

      {#if info.show('caption') && item.tags.length > 0}
        <div
          class="pointer-events-auto flex scrollbar-hidden flex-nowrap items-center gap-1.5 overflow-x-auto pt-0.5"
          data-no-gesture
          data-testid="current-tags"
          onwheel={(event) => event.stopPropagation()}
        >
          {#each item.tags as tag (tag)}
            <button
              type="button"
              onclick={(event) => {
                event.stopPropagation();
                controller.setSearchQuery(tag);
                controller.toggleSearch(true);
              }}
              class="shrink-0 rounded-full border border-white/12 bg-white/10 px-2.5 py-0.5 text-xs whitespace-nowrap text-white/85 backdrop-blur-sm transition hover:border-white/40 hover:bg-white/18 hover:text-white"
            >
              #{tag}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</section>
