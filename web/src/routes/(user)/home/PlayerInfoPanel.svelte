<script lang="ts">
  import type { AssetResponseDto } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import {
    mdiAccountOutline,
    mdiCalendar,
    mdiClose,
    mdiFolderOutline,
    mdiImageOutline,
    mdiInformationOutline,
    mdiLink,
    mdiOpenInNew,
  } from '@mdi/js';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import { info } from './info.svelte.ts';
  import { buildDouyinPanelDetails, formatPlatformCount } from './player-utils.ts';

  interface Props {
    asset: AssetResponseDto;
    author?: string;
    title?: string;
    fallbackCaption?: string;
    fallbackDate?: string;
    tags?: string[];
    importLiked?: boolean;
    importBookmarked?: boolean;
    openMobileDrawer?: boolean;
    onCloseMobileDrawer?: () => void;
    onAuthorClick?: (author: string) => void;
    onTagClick?: (tag: string) => void;
  }

  let {
    asset,
    author = '',
    title = '',
    fallbackCaption = '',
    fallbackDate = '',
    tags = [],
    importLiked = false,
    importBookmarked = false,
    openMobileDrawer = false,
    onCloseMobileDrawer,
    onAuthorClick,
    onTagClick,
  }: Props = $props();

  const details = $derived(
    buildDouyinPanelDetails({
      asset,
      author,
      fallbackCaption,
      fallbackDate,
      importLiked,
      importBookmarked,
    }),
  );

  const showAuthor = $derived(info.show('author') && Boolean(details.author));
  const showDate = $derived(info.show('date') && Boolean(details.dateText));
  const showStats = $derived(info.show('stats') && (details.likes !== null || details.collects !== null));
  const showCaption = $derived(info.show('caption') && (Boolean(details.caption) || tags.length > 0 || Boolean(title)));
  const showSize = $derived(info.show('size') && (Boolean(details.resolution) || Boolean(details.fileSize)));
  const showPath = $derived(info.show('path') && Boolean(details.path));
  const showLink = $derived(info.show('link') && Boolean(details.link));
  const hasVisibleContent = $derived(
    showAuthor ||
      showDate ||
      showStats ||
      showCaption ||
      showSize ||
      showPath ||
      showLink ||
      details.importLiked ||
      details.importBookmarked,
  );

  function stopBubble(event: Event) {
    event.stopPropagation();
  }
</script>

{#snippet infoBody()}
  <div class="space-y-4 text-sm text-white/90">
    {#if showAuthor || showDate || details.importLiked || details.importBookmarked}
      <div class="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
        {#if showAuthor}
          {#if onAuthorClick}
            <button
              type="button"
              data-testid="info-author-button"
              onclick={() => onAuthorClick(details.author)}
              class="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-3 py-1 text-xs font-medium text-white transition hover:border-white/35 hover:bg-white/14 hover:text-white"
            >
              <Icon icon={mdiAccountOutline} size="0.95rem" class="shrink-0 text-white/75" aria-hidden />
              <span class="truncate">@{details.author}</span>
            </button>
          {:else}
            <div class="flex items-center gap-1.5 text-sm font-medium text-white" data-testid="info-author">
              <Icon icon={mdiAccountOutline} size="1rem" class="shrink-0 text-white/75" aria-hidden />
              <span class="truncate">@{details.author}</span>
            </div>
          {/if}
        {/if}

        {#if showDate}
          <div class="flex items-center gap-2 text-xs text-white/65" data-testid="info-date">
            <Icon icon={mdiCalendar} size="0.95rem" class="shrink-0 text-white/45" aria-hidden />
            <span>{details.dateText}</span>
          </div>
        {/if}

        {#if details.importLiked || details.importBookmarked}
          <div class="flex flex-wrap gap-1.5 pt-0.5">
            {#if details.importLiked}
              <span
                class="inline-flex items-center rounded-md border border-white/12 bg-white/8 px-2 py-0.5 text-[11px] text-white/75"
              >
                导入点赞
              </span>
            {/if}
            {#if details.importBookmarked}
              <span
                class="inline-flex items-center rounded-md border border-white/12 bg-white/8 px-2 py-0.5 text-[11px] text-white/75"
              >
                导入收藏
              </span>
            {/if}
          </div>
        {/if}
      </div>
    {/if}

    {#if showStats}
      <div class="grid grid-cols-2 gap-2.5" data-testid="info-stats">
        {#if details.likes !== null}
          <div class="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
            <p class="text-[11px] text-white/50">原平台点赞</p>
            <p class="mt-0.5 text-base font-semibold text-white tabular-nums" title={String(details.likes)}>
              {formatPlatformCount(details.likes)}
            </p>
          </div>
        {/if}
        {#if details.collects !== null}
          <div class="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5">
            <p class="text-[11px] text-white/50">原平台收藏</p>
            <p class="mt-0.5 text-base font-semibold text-white tabular-nums" title={String(details.collects)}>
              {formatPlatformCount(details.collects)}
            </p>
          </div>
        {/if}
      </div>
    {/if}

    {#if showCaption}
      <div class="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5" data-testid="info-caption">
        <p class="text-[11px] font-medium tracking-wide text-white/45">文案与话题</p>
        {#if title && !details.caption.includes(title)}
          <p class="text-sm font-semibold text-white">{title}</p>
        {/if}
        {#if details.caption}
          <p class="text-sm/relaxed whitespace-pre-line break-words text-white/85">{details.caption}</p>
        {/if}
        {#if tags.length > 0}
          <div class="flex flex-wrap gap-1.5 pt-1">
            {#each tags as tag (tag)}
              {#if onTagClick}
                <button
                  type="button"
                  onclick={() => onTagClick(tag)}
                  class="rounded-full border border-white/12 bg-white/8 px-2.5 py-0.5 text-xs text-white/80 transition hover:border-white/35 hover:bg-white/15 hover:text-white"
                >
                  #{tag}
                </button>
              {:else}
                <span class="rounded-full border border-white/12 bg-white/8 px-2.5 py-0.5 text-xs text-white/80">
                  #{tag}
                </span>
              {/if}
            {/each}
          </div>
        {/if}
      </div>
    {/if}

    {#if showSize}
      <div class="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5" data-testid="info-size">
        <div class="flex items-center gap-1.5 text-[11px] font-medium text-white/45">
          <Icon icon={mdiImageOutline} size="0.9rem" aria-hidden />
          <span>规格信息</span>
        </div>
        <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-white/85 tabular-nums">
          {#if details.resolution}
            <span>分辨率：{details.resolution}</span>
          {/if}
          {#if details.fileSize}
            <span>大小：{details.fileSize}</span>
          {/if}
        </div>
      </div>
    {/if}

    {#if showPath}
      <div class="space-y-1.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5" data-testid="info-path">
        <div class="flex items-center gap-1.5 text-[11px] font-medium text-white/45">
          <Icon icon={mdiFolderOutline} size="0.9rem" aria-hidden />
          <span>文件路径</span>
        </div>
        <p class="font-mono text-xs/relaxed break-all text-white/75 select-text">{details.path}</p>
      </div>
    {/if}

    {#if showLink}
      <div class="space-y-1.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5" data-testid="info-link">
        <div class="flex items-center gap-1.5 text-[11px] font-medium text-white/45">
          <Icon icon={mdiLink} size="0.9rem" aria-hidden />
          <span>原平台链接</span>
        </div>
        {#if details.safeHref}
          <a
            href={details.safeHref}
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex max-w-full items-center gap-1.5 text-xs break-all text-zinc-200 underline decoration-white/35 underline-offset-2 transition hover:text-white"
          >
            <span class="break-all">{details.link}</span>
            <Icon icon={mdiOpenInNew} size="0.85rem" class="shrink-0" aria-hidden />
          </a>
        {:else}
          <p class="text-xs break-all text-white/75 select-text">{details.link}</p>
        {/if}
      </div>
    {/if}

    {#if !hasVisibleContent}
      <p class="py-8 text-center text-xs text-white/45">暂无可显示的视频详情</p>
    {/if}
  </div>
{/snippet}

<aside
  data-no-gesture
  data-testid="douyin-info-panel"
  aria-label="抖音视频信息"
  onwheel={stopBubble}
  ontouchstart={stopBubble}
  ontouchmove={stopBubble}
  ontouchend={stopBubble}
  onpointerdown={stopBubble}
  class="hidden w-80 shrink-0 flex-col border-l border-white/10 bg-[#09090d] text-white md:flex lg:w-96"
>
  <div class="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
    <div class="flex items-center gap-2">
      <Icon icon={mdiInformationOutline} size="1.05rem" class="text-white/85" aria-hidden />
      <span class="text-sm font-semibold text-white">作品信息</span>
    </div>
    <span
      role="img"
      title="抖音"
      aria-label="抖音"
      class="inline-flex items-center justify-center rounded-full border border-white/15 bg-white/8 p-1.5 text-white"
    >
      <LibrarySourceIcon source="douyin" class="size-3.5" />
    </span>
  </div>

  <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain immich-scrollbar p-4">
    {@render infoBody()}
  </div>
</aside>

{#if openMobileDrawer}
  <div
    data-no-gesture
    role="presentation"
    class="fixed inset-0 z-50 flex flex-col justify-end md:hidden"
    onwheel={stopBubble}
    ontouchstart={stopBubble}
    ontouchmove={stopBubble}
    ontouchend={stopBubble}
    onpointerdown={stopBubble}
  >
    <button
      type="button"
      aria-label="关闭视频信息抽屉"
      onclick={onCloseMobileDrawer}
      class="absolute inset-0 bg-black/68 backdrop-blur-xs"
    ></button>

    <div
      data-testid="douyin-info-drawer"
      role="dialog"
      aria-modal="true"
      aria-label="视频信息"
      class="relative z-10 flex max-h-[78dvh] flex-col rounded-t-3xl border-t border-white/14 bg-[#0b0b10] text-white shadow-2xl"
    >
      <div class="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
        <div class="flex items-center gap-2">
          <Icon icon={mdiInformationOutline} size="1.05rem" class="text-white/85" aria-hidden />
          <span class="text-sm font-semibold text-white">作品信息</span>
        </div>
        <button
          type="button"
          data-testid="douyin-info-drawer-close"
          aria-label="关闭视频信息"
          onclick={onCloseMobileDrawer}
          class="flex size-8 items-center justify-center rounded-full border border-white/12 bg-white/8 text-white/85 transition hover:bg-white/16"
        >
          <Icon icon={mdiClose} size="1rem" aria-hidden />
        </button>
      </div>

      <div
        class="min-h-0 flex-1 overflow-y-auto overscroll-contain immich-scrollbar px-4 pt-3 pb-[calc(max(env(safe-area-inset-bottom,0px),1rem)+0.5rem)]"
      >
        {@render infoBody()}
      </div>
    </div>
  </div>
{/if}
