<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiBookmark,
    mdiBookmarkOutline,
    mdiHeart,
    mdiHeartOutline,
    mdiInformationOutline,
    mdiTrashCanOutline,
    mdiVolumeHigh,
    mdiVolumeOff,
  } from '@mdi/js';
  import CleanScreenIcon from '../home/CleanScreenIcon.svelte';
  import type { VideoHubController } from './videohub-state.svelte.ts';
  import type { VideoHubItem } from './videohub.ts';

  interface Props {
    controller: VideoHubController;
    item: VideoHubItem;
    onToggleMute: () => void;
    onOpenInfo?: () => void;
    onCleanScreen?: () => void;
    onRequestTrash?: () => void;
  }

  let { controller, item, onToggleMute, onOpenInfo, onCleanScreen, onRequestTrash }: Props = $props();

  const isPendingFavorite = $derived(controller.isPendingFavorite(item.douyinId));
  const isLiked = $derived(controller.isItemLiked(item));
</script>

<aside
  data-no-gesture
  aria-label="作品操作栏"
  class="absolute right-[max(env(safe-area-inset-right,0px),0.625rem)] bottom-[calc(max(env(safe-area-inset-bottom,0px),0.5rem)+3.75rem)] z-20 flex flex-col items-center gap-2.5 sm:right-[max(env(safe-area-inset-right,0px),1.25rem)] sm:bottom-20 sm:gap-3"
>
  <button
    type="button"
    title={isLiked ? '取消点赞' : '点赞'}
    aria-label={isLiked ? '取消点赞' : '点赞'}
    aria-pressed={isLiked}
    data-testid="like-button"
    onclick={() => controller.toggleLike(item)}
    class="group flex flex-col items-center gap-1"
  >
    <span
      class={[
        'flex size-11 items-center justify-center rounded-full border backdrop-blur-md transition-all active:scale-95',
        isLiked
          ? 'border-rose-400/70 bg-rose-500/25 text-rose-300 shadow-[0_0_18px_rgba(244,63,94,0.34)]'
          : 'border-white/15 bg-black/55 text-white group-hover:border-white/30',
      ]}
    >
      <Icon icon={isLiked ? mdiHeart : mdiHeartOutline} size="1.3rem" aria-hidden />
    </span>
  </button>

  <button
    type="button"
    title={item.isFavorite ? '取消收藏' : '收藏作品'}
    aria-label={item.isFavorite ? '取消收藏' : '收藏作品'}
    aria-pressed={item.isFavorite}
    data-testid="favorite-button"
    disabled={isPendingFavorite}
    onclick={() => void controller.toggleFavorite(item)}
    class="group flex flex-col items-center gap-1 disabled:opacity-65"
  >
    <span
      class={[
        'flex size-11 items-center justify-center rounded-full border backdrop-blur-md transition-all active:scale-95',
        item.isFavorite
          ? 'border-white bg-white text-black shadow-lg'
          : 'border-white/15 bg-black/55 text-white group-hover:border-white/30',
      ]}
    >
      <Icon icon={item.isFavorite ? mdiBookmark : mdiBookmarkOutline} size="1.3rem" aria-hidden />
    </span>
  </button>

  {#if onCleanScreen}
    <button
      type="button"
      title="清屏"
      aria-label="清屏"
      data-testid="clean-screen-button"
      onclick={onCleanScreen}
      class="group flex flex-col items-center gap-1"
    >
      <span
        class="flex size-11 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md transition-all group-hover:border-white/35 active:scale-95"
      >
        <CleanScreenIcon class="size-5" />
      </span>
    </button>
  {/if}

  {#if onRequestTrash}
    <button
      type="button"
      title="移至回收站"
      aria-label="移至回收站"
      data-testid="trash-button"
      onclick={onRequestTrash}
      class="group flex flex-col items-center gap-1"
    >
      <span
        class="flex size-11 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md transition-all group-hover:border-rose-400/50 group-hover:text-rose-300 active:scale-95"
      >
        <Icon icon={mdiTrashCanOutline} size="1.25rem" aria-hidden />
      </span>
    </button>
  {/if}

  <button
    type="button"
    title={controller.isMuted ? '开启声音' : '静音'}
    aria-label={controller.isMuted ? '开启声音' : '静音'}
    aria-pressed={!controller.isMuted}
    data-testid="mute-button"
    onclick={onToggleMute}
    class="group flex flex-col items-center gap-1"
  >
    <span
      class={[
        'flex size-11 items-center justify-center rounded-full border backdrop-blur-md transition-all active:scale-95',
        controller.isMuted
          ? 'border-white/15 bg-black/55 text-white group-hover:border-white/30'
          : 'border-white bg-white text-black shadow-lg',
      ]}
    >
      <Icon icon={controller.isMuted ? mdiVolumeOff : mdiVolumeHigh} size="1.3rem" aria-hidden />
    </span>
  </button>

  {#if onOpenInfo}
    <button
      type="button"
      title="作品详情"
      aria-label="作品详情"
      data-testid="mobile-info-button"
      onclick={onOpenInfo}
      class="group flex flex-col items-center gap-1 md:hidden"
    >
      <span
        class="flex size-11 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md transition-all group-hover:border-white/30 active:scale-95"
      >
        <Icon icon={mdiInformationOutline} size="1.3rem" aria-hidden />
      </span>
    </button>
  {/if}
</aside>
