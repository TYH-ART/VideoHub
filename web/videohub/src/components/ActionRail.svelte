<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiBookmark, mdiBookmarkOutline, mdiChevronDown, mdiChevronUp, mdiVolumeHigh, mdiVolumeOff } from '@mdi/js';
  import { favoritesStore } from '../lib/favorites.svelte.ts';
  import type { FeedController } from '../lib/feed-state.svelte.ts';
  import type { FeedItem } from '../lib/types.ts';

  interface Props {
    feed: FeedController;
    item: FeedItem;
    onToggleMute: () => void;
  }

  let { feed, item, onToggleMute }: Props = $props();

  const isFavorite = $derived(favoritesStore.has(item.id));
  const canSwitch = $derived(feed.filteredItems.length > 1);
</script>

<aside
  data-no-gesture
  aria-label="视频操作栏"
  class="vh-safe-right fixed right-2.5 bottom-[calc(max(env(safe-area-inset-bottom,0px),0.5rem)+3.75rem)] z-20 flex flex-col items-center gap-2.5 sm:right-5 sm:bottom-24 sm:gap-3"
>
  <button
    type="button"
    aria-label={feed.isMuted ? '开启声音' : '静音'}
    aria-pressed={!feed.isMuted}
    data-testid="mute-button"
    onclick={onToggleMute}
    class="group flex flex-col items-center gap-1"
  >
    <span
      class={[
        'flex size-11 items-center justify-center rounded-full border backdrop-blur-md transition-all active:scale-95',
        feed.isMuted
          ? 'border-white/15 bg-black/55 text-white group-hover:border-white/30'
          : 'border-teal-400/60 bg-teal-400/20 text-teal-300 shadow-[0_0_16px_rgba(45,212,191,0.28)]',
      ]}
    >
      <Icon icon={feed.isMuted ? mdiVolumeOff : mdiVolumeHigh} size="1.3rem" aria-hidden />
    </span>
    <span class="text-[11px] font-medium text-white/85 drop-shadow">
      {feed.isMuted ? '静音' : '有声'}
    </span>
  </button>

  <button
    type="button"
    aria-label={isFavorite ? '取消收藏' : '收藏视频'}
    aria-pressed={isFavorite}
    data-testid="favorite-button"
    onclick={() => favoritesStore.toggle(item.id)}
    class="group flex flex-col items-center gap-1"
  >
    <span
      class={[
        'flex size-11 items-center justify-center rounded-full border backdrop-blur-md transition-all active:scale-95',
        isFavorite
          ? 'border-teal-400/65 bg-teal-400/22 text-teal-300 shadow-[0_0_18px_rgba(45,212,191,0.34)]'
          : 'border-white/15 bg-black/55 text-white group-hover:border-white/30',
      ]}
    >
      <Icon icon={isFavorite ? mdiBookmark : mdiBookmarkOutline} size="1.3rem" aria-hidden />
    </span>
    <span class="text-[11px] font-medium text-white/85 drop-shadow">
      {isFavorite ? '已收藏' : '收藏'}
    </span>
  </button>

  <div class="flex flex-col items-center gap-2 pt-1">
    <button
      type="button"
      aria-label="上一条"
      data-testid="prev-button"
      disabled={!canSwitch}
      onclick={() => feed.step('prev', 0)}
      class="flex size-10 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md transition-all hover:border-teal-400/50 hover:text-teal-300 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
    >
      <Icon icon={mdiChevronUp} size="1.35rem" aria-hidden />
    </button>

    <button
      type="button"
      aria-label="下一条"
      data-testid="next-button"
      disabled={!canSwitch}
      onclick={() => feed.step('next', 0)}
      class="flex size-10 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md transition-all hover:border-teal-400/50 hover:text-teal-300 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
    >
      <Icon icon={mdiChevronDown} size="1.35rem" aria-hidden />
    </button>
  </div>
</aside>
