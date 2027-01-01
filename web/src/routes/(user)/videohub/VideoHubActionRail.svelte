<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiChevronDown, mdiChevronUp, mdiHeart, mdiHeartOutline, mdiVolumeHigh, mdiVolumeOff } from '@mdi/js';
  import type { VideoHubController } from './videohub-state.svelte.ts';
  import type { VideoHubItem } from './videohub.ts';

  interface Props {
    controller: VideoHubController;
    item: VideoHubItem;
    onToggleMute: () => void;
  }

  let { controller, item, onToggleMute }: Props = $props();

  const canSwitch = $derived(controller.filteredItems.length > 1);
  const isPendingFavorite = $derived(controller.isPendingFavorite(item.douyinId));
</script>

<aside
  data-no-gesture
  aria-label="视频操作栏"
  class="absolute right-2.5 bottom-[calc(max(env(safe-area-inset-bottom,0px),0.5rem)+3.75rem)] z-20 flex flex-col items-center gap-2.5 sm:right-5 sm:bottom-24 sm:gap-3"
>
  <button
    type="button"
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
          : 'border-teal-400/60 bg-teal-400/20 text-teal-300 shadow-[0_0_16px_rgba(45,212,191,0.28)]',
      ]}
    >
      <Icon icon={controller.isMuted ? mdiVolumeOff : mdiVolumeHigh} size="1.3rem" aria-hidden />
    </span>
    <span class="text-[11px] font-medium text-white/85 drop-shadow-sm">
      {controller.isMuted ? '静音' : '有声'}
    </span>
  </button>

  <button
    type="button"
    aria-label={item.isFavorite ? '取消收藏' : '收藏视频'}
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
          ? 'border-rose-400/70 bg-rose-500/25 text-rose-300 shadow-[0_0_18px_rgba(244,63,94,0.34)]'
          : 'border-white/15 bg-black/55 text-white group-hover:border-white/30',
      ]}
    >
      <Icon icon={item.isFavorite ? mdiHeart : mdiHeartOutline} size="1.3rem" aria-hidden />
    </span>
    <span class="text-[11px] font-medium text-white/85 drop-shadow-sm">
      {item.isFavorite ? '已收藏' : '收藏'}
    </span>
  </button>

  <div class="flex flex-col items-center gap-2 pt-1">
    <button
      type="button"
      aria-label="上一条"
      data-testid="prev-button"
      disabled={!canSwitch}
      onclick={() => controller.step('prev', 0)}
      class="flex size-10 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md transition-all hover:border-teal-400/50 hover:text-teal-300 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
    >
      <Icon icon={mdiChevronUp} size="1.35rem" aria-hidden />
    </button>

    <button
      type="button"
      aria-label="下一条"
      data-testid="next-button"
      disabled={!canSwitch}
      onclick={() => controller.step('next', 0)}
      class="flex size-10 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md transition-all hover:border-teal-400/50 hover:text-teal-300 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
    >
      <Icon icon={mdiChevronDown} size="1.35rem" aria-hidden />
    </button>
  </div>
</aside>
