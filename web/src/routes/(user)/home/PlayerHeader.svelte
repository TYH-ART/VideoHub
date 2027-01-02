<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiAccountOutline,
    mdiBookmark,
    mdiBookmarkOutline,
    mdiChevronDown,
    mdiChevronRight,
    mdiChevronUp,
    mdiClose,
    mdiHeart,
    mdiHeartOutline,
    mdiImageEditOutline,
    mdiInformationOutline,
    mdiStar,
    mdiStarOutline,
    mdiTrashCanOutline,
  } from '@mdi/js';
  import CleanScreenIcon from './CleanScreenIcon.svelte';
  import HubMark from './HubMark.svelte';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import type { Clip, HubModel } from './model.svelte.ts';
  import { getPlayerSourceMeta } from './player-utils.ts';

  interface Props {
    hub: HubModel;
    clip: Clip;
    index: number;
    total: number;
    isQueue: boolean;
    canPrev: boolean;
    canNext: boolean;
    isDouyin: boolean;
    hasCustomCover?: boolean;
    capturingCover?: boolean;
    onHome: () => void;
    onClose: () => void;
    onStep: (direction: 'next' | 'prev') => void;
    onJumpAuthor: (author: string) => void;
    onOpenInfo: () => void;
    onCleanScreen: () => void;
    onCaptureCover?: () => void;
    onRequestTrash: () => void;
  }

  let {
    hub,
    clip,
    index,
    total,
    isQueue,
    canPrev,
    canNext,
    isDouyin,
    hasCustomCover = false,
    capturingCover = false,
    onHome,
    onClose,
    onStep,
    onJumpAuthor,
    onOpenInfo,
    onCleanScreen,
    onCaptureCover,
    onRequestTrash,
  }: Props = $props();

  const sourceMeta = $derived(getPlayerSourceMeta(clip.source));
  const preferenceLevel = $derived(hub.preference(clip));
  const isSaved = $derived(hub.saved(clip));
  let isSaving = $state(false);

  function toggleLike() {
    hub.setPreference(clip, preferenceLevel === 1 ? 0 : 1);
  }

  function toggleSuperLike() {
    hub.setPreference(clip, preferenceLevel === 2 ? 0 : 2);
  }

  async function toggleSaved() {
    if (isSaving) {
      return;
    }
    isSaving = true;
    try {
      await hub.setSaved(clip, !isSaved);
    } finally {
      isSaving = false;
    }
  }
</script>

<header
  data-no-gesture
  class="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#09090b]/92 pr-3 pt-[env(safe-area-inset-top,0px)] backdrop-blur-xl sm:gap-3 sm:pr-5"
>
  <div class="flex min-w-0 items-center gap-2">
    <HubMark testId="player-close" action={onHome} />

    <span
      data-testid="player-source-badge"
      role="img"
      title={sourceMeta.label}
      aria-label={sourceMeta.label}
      class="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-white/14 bg-white/6"
    >
      <LibrarySourceIcon source={clip.source} class="size-4" />
    </span>

    {#if clip.author}
      <button
        type="button"
        data-testid="player-author-jump"
        aria-label={`进入作者 ${clip.author} 主页`}
        onclick={() => onJumpAuthor(clip.author)}
        class="inline-flex min-w-0 max-w-44 items-center gap-1 rounded-full border border-white/12 bg-white/6 px-2.5 py-1 text-xs font-medium text-white/90 transition hover:border-white/35 hover:bg-white/15 hover:text-white active:scale-95 sm:max-w-56"
      >
        <Icon icon={mdiAccountOutline} size="0.95rem" class="shrink-0 text-white/65" aria-hidden />
        <span class="truncate">{clip.author}</span>
        <Icon icon={mdiChevronRight} size="0.9rem" class="shrink-0 text-white/50" aria-hidden />
      </button>
    {/if}
  </div>

  {#if clip.title}
    <h2
      data-testid="player-header-title"
      class="hidden min-w-0 flex-1 truncate px-3 text-center text-sm font-medium text-white/90 lg:block"
    >
      {clip.title}
    </h2>
  {/if}

  <div class="flex shrink-0 items-center gap-1.5 sm:gap-2">
    {#if total > 0}
      <span
        data-testid="player-counter"
        class={[
          'hidden rounded-full border px-2.5 py-1 text-xs font-medium tabular-nums sm:inline-flex',
          isQueue ? 'border-white bg-white text-black' : 'border-white/10 bg-white/6 text-white/75',
        ]}
      >
        {isQueue ? `队列 ${index + 1} / ${total}` : `${index + 1} / ${total}`}
      </span>
    {/if}

    <div class="flex items-center gap-1">
      <button
        type="button"
        data-testid="player-prev"
        aria-label={isQueue ? '上一条队列视频' : '上一条同来源视频'}
        disabled={!canPrev}
        onclick={() => onStep('prev')}
        class="flex size-8 items-center justify-center rounded-full border border-white/12 bg-white/6 text-white/85 transition hover:border-white/35 hover:text-white active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
      >
        <Icon icon={mdiChevronUp} size="1.15rem" aria-hidden />
      </button>
      <button
        type="button"
        data-testid="player-next"
        aria-label={isQueue ? '下一条队列视频' : '下一条同来源视频'}
        disabled={!canNext}
        onclick={() => onStep('next')}
        class="flex size-8 items-center justify-center rounded-full border border-white/12 bg-white/6 text-white/85 transition hover:border-white/35 hover:text-white active:scale-95 disabled:cursor-not-allowed disabled:opacity-35"
      >
        <Icon icon={mdiChevronDown} size="1.15rem" aria-hidden />
      </button>
    </div>

    <button
      type="button"
      data-testid="player-like"
      aria-label={preferenceLevel === 1 ? '取消喜欢' : '喜欢'}
      aria-pressed={preferenceLevel === 1}
      onclick={toggleLike}
      class={[
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-medium transition active:scale-95',
        preferenceLevel === 1
          ? 'border-rose-400/65 bg-rose-500/20 text-rose-300 shadow-[0_0_16px_rgba(244,63,94,0.24)]'
          : 'border-white/12 bg-white/6 text-white/85 hover:border-white/25 hover:bg-white/12',
      ]}
    >
      <Icon icon={preferenceLevel === 1 ? mdiHeart : mdiHeartOutline} size="1rem" aria-hidden />
      <span class="hidden md:inline">喜欢</span>
    </button>

    <button
      type="button"
      data-testid="player-super-like"
      aria-label={preferenceLevel === 2 ? '取消特别喜欢' : '特别喜欢'}
      aria-pressed={preferenceLevel === 2}
      onclick={toggleSuperLike}
      class={[
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-medium transition active:scale-95',
        preferenceLevel === 2
          ? 'border-amber-400/70 bg-amber-400/20 text-amber-300 shadow-[0_0_16px_rgba(250,204,21,0.24)]'
          : 'border-white/12 bg-white/6 text-white/85 hover:border-white/25 hover:bg-white/12',
      ]}
    >
      <Icon icon={preferenceLevel === 2 ? mdiStar : mdiStarOutline} size="1rem" aria-hidden />
      <span class="hidden md:inline">特别喜欢</span>
    </button>

    <button
      type="button"
      data-testid="player-save"
      aria-label={isSaved ? '取消收藏' : '收藏'}
      aria-pressed={isSaved}
      disabled={isSaving}
      onclick={() => void toggleSaved()}
      class={[
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-medium transition active:scale-95 disabled:opacity-60',
        isSaved
          ? 'border-white bg-white text-black'
          : 'border-white/12 bg-white/6 text-white/85 hover:border-white/25 hover:bg-white/12',
      ]}
    >
      <Icon icon={isSaved ? mdiBookmark : mdiBookmarkOutline} size="1rem" aria-hidden />
      <span class="hidden md:inline">{isSaved ? '已收藏' : '收藏'}</span>
    </button>

    {#if onCaptureCover}
      <button
        type="button"
        data-testid="player-capture-cover"
        title={hasCustomCover ? '截取当前帧更换封面' : '截取当前帧设为封面'}
        aria-label={hasCustomCover ? '截取当前帧更换封面' : '截取当前帧设为封面'}
        disabled={capturingCover}
        onclick={onCaptureCover}
        class={[
          'inline-flex items-center gap-1 rounded-full border px-2.5 py-1.5 text-xs font-medium transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-50',
          hasCustomCover
            ? 'border-white/35 bg-white/14 text-white hover:border-white/55 hover:bg-white/20'
            : 'border-white/12 bg-white/6 text-white/85 hover:border-white/25 hover:bg-white/12',
        ]}
      >
        <Icon icon={mdiImageEditOutline} size="1rem" aria-hidden />
        <span class="hidden md:inline">{capturingCover ? '截取中…' : hasCustomCover ? '重截封面' : '设为封面'}</span>
      </button>
    {/if}

    <button
      type="button"
      data-testid="player-clean-screen"
      title="清屏"
      aria-label="清屏"
      onclick={onCleanScreen}
      class="flex size-8 items-center justify-center rounded-full border border-white/12 bg-white/6 text-white/85 transition hover:border-white/35 hover:bg-white/14 hover:text-white active:scale-95"
    >
      <CleanScreenIcon class="size-4" />
    </button>

    <button
      type="button"
      data-testid="player-trash"
      title="移至回收站"
      aria-label="移至回收站"
      onclick={onRequestTrash}
      class="flex size-8 items-center justify-center rounded-full border border-white/12 bg-white/6 text-white/85 transition hover:border-rose-400/50 hover:bg-rose-500/15 hover:text-rose-300 active:scale-95"
    >
      <Icon icon={mdiTrashCanOutline} size="1.05rem" aria-hidden />
    </button>

    {#if isDouyin}
      <button
        type="button"
        data-testid="player-info-toggle"
        aria-label="作品信息"
        title="作品信息"
        onclick={onOpenInfo}
        class="flex size-8 items-center justify-center rounded-full border border-white/12 bg-white/6 text-white/85 transition hover:border-white/35 hover:text-white active:scale-95 md:hidden"
      >
        <Icon icon={mdiInformationOutline} size="1.05rem" aria-hidden />
      </button>
    {/if}

    <button
      type="button"
      data-testid="player-close-icon"
      aria-label="关闭"
      onclick={onClose}
      class="hidden size-8 items-center justify-center rounded-full border border-white/12 bg-white/6 text-white/80 transition hover:border-white/28 hover:bg-white/14 hover:text-white active:scale-95 sm:flex"
    >
      <Icon icon={mdiClose} size="1.05rem" aria-hidden />
    </button>
  </div>
</header>
