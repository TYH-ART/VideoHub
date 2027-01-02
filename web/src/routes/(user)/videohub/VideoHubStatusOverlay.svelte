<script lang="ts">
  import { Icon, LoadingSpinner } from '@immich/ui';
  import { mdiAlertCircleOutline, mdiRefresh, mdiVideoOffOutline } from '@mdi/js';
  import type { VideoHubController } from './videohub-state.svelte.ts';
  import { getFilterLabel } from './videohub.ts';

  interface Props {
    controller: VideoHubController;
  }

  let { controller }: Props = $props();

  const emptyHeadline = $derived.by(() => {
    if (controller.items.length === 0) {
      return '暂无抖音作品';
    }
    if (controller.searchQuery) {
      return `未找到匹配「${controller.searchQuery}」的作品`;
    }
    if (controller.activeFilter === 'favorites') {
      return '收藏夹中暂无作品';
    }
    return `当前「${getFilterLabel(controller.activeFilter)}」暂无作品`;
  });

  const emptySubtext = $derived.by(() => {
    if (controller.items.length === 0) {
      return '未在当前账号下发现符合 /videohub/douyin/ 规范的视频或图文作品。';
    }
    if (controller.searchQuery) {
      return '可以尝试换个关键词、作者或话题，或清空搜索条件。';
    }
    if (controller.activeFilter === 'favorites') {
      return '浏览作品时点击右侧收藏按钮，即可同步添加到收藏夹。';
    }
    return '可以切换到其他筛选目录或查看全部作品。';
  });
</script>

<div
  data-testid="status-overlay"
  class="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black px-6 text-center"
>
  {#if controller.status === 'loading'}
    <div class="flex flex-col items-center gap-3.5" data-testid="feed-loading">
      <LoadingSpinner size="giant" class="fill-white text-white/20" />
      <p class="text-sm font-medium text-white/80">正在加载 VideoHub 作品流…</p>
    </div>
  {:else if controller.status === 'error'}
    <div
      data-testid="feed-error"
      class="flex max-w-sm flex-col items-center gap-4 rounded-3xl border border-white/12 bg-white/5 p-6 backdrop-blur-xl"
    >
      <div class="flex size-12 items-center justify-center rounded-full bg-rose-500/18 text-rose-300">
        <Icon icon={mdiAlertCircleOutline} size="1.7rem" aria-hidden />
      </div>
      <div class="space-y-1.5">
        <h2 class="text-base font-semibold text-white">作品列表加载失败</h2>
        <p class="text-sm text-white/65">{controller.errorMessage || '网络请求异常，请检查连接后重试。'}</p>
      </div>
      <button
        type="button"
        data-testid="feed-retry-button"
        onclick={() => void controller.loadFeed()}
        class="inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-sm font-semibold text-black transition hover:bg-zinc-200 active:scale-95"
      >
        <Icon icon={mdiRefresh} size="1.05rem" aria-hidden />
        <span>重新加载</span>
      </button>
    </div>
  {:else if controller.filteredItems.length === 0}
    <div
      data-testid="feed-empty"
      class="flex max-w-sm flex-col items-center gap-4 rounded-3xl border border-white/12 bg-white/5 p-6 backdrop-blur-xl"
    >
      <div class="flex size-12 items-center justify-center rounded-full bg-white/10 text-white">
        <Icon icon={mdiVideoOffOutline} size="1.7rem" aria-hidden />
      </div>
      <div class="space-y-1.5">
        <h2 class="text-base font-semibold text-white">{emptyHeadline}</h2>
        <p class="text-sm text-white/65">{emptySubtext}</p>
      </div>
      <div class="flex flex-wrap items-center justify-center gap-2.5">
        {#if controller.searchQuery}
          <button
            type="button"
            data-testid="empty-clear-search"
            onclick={() => controller.clearSearch()}
            class="rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-zinc-200"
          >
            清空搜索
          </button>
        {/if}
        {#if controller.items.length === 0}
          <button
            type="button"
            data-testid="empty-refresh"
            onclick={() => void controller.loadFeed()}
            class="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-zinc-200"
          >
            <Icon icon={mdiRefresh} size="1.05rem" aria-hidden />
            <span>刷新列表</span>
          </button>
        {:else if controller.activeFilter !== 'all'}
          <button
            type="button"
            data-testid="empty-show-all"
            onclick={() => controller.selectFilter('all')}
            class="rounded-full border border-white/25 bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-zinc-200"
          >
            查看全部作品
          </button>
        {/if}
      </div>
    </div>
  {/if}
</div>
