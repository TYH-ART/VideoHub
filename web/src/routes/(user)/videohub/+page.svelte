<script lang="ts">
  import { eventManager } from '#lib/managers/event-manager.svelte.ts';
  import { shortcuts } from '@immich/ui';
  import { onDestroy, onMount } from 'svelte';
  import CleanScreenIcon from '../home/CleanScreenIcon.svelte';
  import PlayerInfoPanel from '../home/PlayerInfoPanel.svelte';
  import { display } from '../home/display.svelte.ts';
  import VideoHubActionRail from './VideoHubActionRail.svelte';
  import VideoHubMetadataOverlay from './VideoHubMetadataOverlay.svelte';
  import VideoHubProgressScrubber from './VideoHubProgressScrubber.svelte';
  import VideoHubStage from './VideoHubStage.svelte';
  import VideoHubStatusOverlay from './VideoHubStatusOverlay.svelte';
  import VideoHubTopBar from './VideoHubTopBar.svelte';
  import { KEY_COOLDOWN_MS, VideoHubController } from './videohub-state.svelte.ts';
  import { isSlideshowAsset } from './videohub.ts';

  const controller = new VideoHubController();
  let stageRef = $state<VideoHubStage | undefined>(undefined);
  let isInfoDrawerOpen = $state(false);
  let isCleanScreen = $state(Boolean((display as typeof display & { cleanStart?: boolean }).cleanStart));
  let confirmRemoveOpen = $state(false);
  let undoState = $state<{ ids: string[]; previousIndex: number } | null>(null);
  let undoTimer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    void controller.currentItem?.douyinId;
    isInfoDrawerOpen = false;
  });

  onMount(() => {
    void controller.loadFeed();
    return eventManager.on({
      AssetUpdate: (asset) => controller.syncAssetUpdate(asset),
    });
  });

  onDestroy(() => {
    clearTimeout(undoTimer);
    controller.destroy();
  });

  function enterCleanScreen() {
    isInfoDrawerOpen = false;
    confirmRemoveOpen = false;
    isCleanScreen = true;
  }

  function requestTrash() {
    if (!controller.currentItem) {
      return;
    }
    const shouldConfirm = (display as typeof display & { confirmRemove?: boolean }).confirmRemove ?? true;
    if (shouldConfirm) {
      confirmRemoveOpen = true;
      return;
    }
    performRemove();
  }

  function performRemove() {
    confirmRemoveOpen = false;
    const item = controller.currentItem;
    if (!item) {
      return;
    }
    const { ids, previousIndex } = controller.removeItem(item);
    clearTimeout(undoTimer);
    undoState = { ids, previousIndex };
    undoTimer = setTimeout(() => {
      undoState = null;
    }, 6000);
  }

  function handleUndoRemove() {
    clearTimeout(undoTimer);
    const pending = undoState;
    undoState = null;
    if (!pending) {
      return;
    }
    controller.restoreRemovedItem(pending.ids, pending.previousIndex);
  }
</script>

<svelte:window
  {@attach shortcuts([
    {
      shortcut: { key: 'Escape' },
      onShortcut: () => {
        if (confirmRemoveOpen) {
          confirmRemoveOpen = false;
          return;
        }
        if (isInfoDrawerOpen) {
          isInfoDrawerOpen = false;
          return;
        }
        if (isCleanScreen) {
          isCleanScreen = false;
        }
      },
    },
    {
      shortcut: { key: 'ArrowDown' },
      ignoreInputFields: true,
      preventDefault: true,
      onShortcut: () => controller.step('next', KEY_COOLDOWN_MS),
    },
    {
      shortcut: { key: 'ArrowUp' },
      ignoreInputFields: true,
      preventDefault: true,
      onShortcut: () => controller.step('prev', KEY_COOLDOWN_MS),
    },
    {
      shortcut: { key: ' ' },
      ignoreInputFields: true,
      preventDefault: true,
      onShortcut: () => stageRef?.togglePlayPause(),
    },
    {
      shortcut: { key: 'm' },
      ignoreInputFields: true,
      onShortcut: () => stageRef?.toggleMute(),
    },
  ])}
/>

<div
  data-testid="videohub-root"
  class="fixed inset-0 z-30 flex flex-row overflow-hidden bg-black text-white select-none"
>
  <div class="relative flex min-w-0 flex-1 flex-col overflow-hidden">
    {#if !isCleanScreen}
      <VideoHubTopBar {controller} />
    {/if}

    {#if controller.status === 'ready' && controller.currentItem}
      <VideoHubStage
        bind:this={stageRef}
        {controller}
        currentItem={controller.currentItem}
        nextPreloadItem={controller.nextPreloadItem}
        clean={isCleanScreen}
      />
      {#if !isCleanScreen}
        <VideoHubMetadataOverlay {controller} item={controller.currentItem} />
        <VideoHubActionRail
          {controller}
          item={controller.currentItem}
          onToggleMute={() => stageRef?.toggleMute()}
          onOpenInfo={() => (isInfoDrawerOpen = true)}
          onCleanScreen={enterCleanScreen}
          onRequestTrash={requestTrash}
        />
        {#if !isSlideshowAsset(controller.currentItem.asset)}
          <VideoHubProgressScrubber {controller} onSeek={(seconds) => stageRef?.seekTo(seconds)} />
        {/if}
      {/if}
    {:else}
      <VideoHubStatusOverlay {controller} />
    {/if}

    {#if isCleanScreen}
      <button
        type="button"
        data-no-gesture
        data-testid="exit-clean-screen"
        aria-label="退出清屏"
        title="退出清屏"
        onclick={() => (isCleanScreen = false)}
        class="absolute right-4 bottom-5 z-40 flex size-10 items-center justify-center rounded-full border border-white/25 bg-black/65 text-white shadow-2xl backdrop-blur-md transition hover:border-white/50 hover:bg-black/85 active:scale-95"
      >
        <CleanScreenIcon class="size-5" active />
      </button>
    {/if}

    {#if undoState && !isCleanScreen}
      <div
        data-no-gesture
        data-testid="videohub-undo-toast"
        role="status"
        class="fixed bottom-16 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full border border-white/20 bg-zinc-950/95 px-4 py-2 text-xs text-white shadow-2xl backdrop-blur-xl"
      >
        <span>已移至回收站</span>
        <button
          type="button"
          data-testid="videohub-undo-button"
          onclick={handleUndoRemove}
          class="rounded-full bg-white px-3 py-1 font-semibold text-black transition hover:bg-zinc-200 active:scale-95"
        >
          撤销
        </button>
      </div>
    {/if}
  </div>

  {#if !isCleanScreen && controller.status === 'ready' && controller.currentItem}
    <PlayerInfoPanel
      asset={controller.currentItem.asset}
      author={controller.currentItem.author}
      title={controller.currentItem.headline}
      fallbackCaption={controller.currentItem.body || controller.currentItem.rawText}
      fallbackDate={controller.currentItem.publishedAt}
      tags={controller.currentItem.tags}
      importLiked={controller.currentItem.inLiked}
      importBookmarked={controller.currentItem.inBookmarked}
      openMobileDrawer={isInfoDrawerOpen}
      onCloseMobileDrawer={() => (isInfoDrawerOpen = false)}
      onAuthorClick={(author) => {
        controller.setSearchQuery(author);
        controller.toggleSearch(true);
        isInfoDrawerOpen = false;
      }}
      onTagClick={(tag) => {
        controller.setSearchQuery(tag);
        controller.toggleSearch(true);
        isInfoDrawerOpen = false;
      }}
    />
  {/if}

  {#if confirmRemoveOpen}
    <div
      data-no-gesture
      data-testid="videohub-remove-confirm"
      role="dialog"
      aria-modal="true"
      aria-label="确认移至回收站"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 backdrop-blur-sm"
    >
      <div class="w-full max-w-xs space-y-4 rounded-3xl border border-white/15 bg-zinc-950 p-5 text-center shadow-2xl">
        <div class="space-y-1.5">
          <h3 class="text-base font-semibold text-white">移至回收站？</h3>
          <p class="text-xs text-white/65">移除后可在回收站恢复。</p>
        </div>
        <div class="flex items-center justify-center gap-2.5">
          <button
            type="button"
            data-testid="videohub-remove-cancel"
            onclick={() => (confirmRemoveOpen = false)}
            class="rounded-full border border-white/18 bg-white/8 px-4 py-2 text-xs font-medium text-white transition hover:bg-white/15"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="videohub-remove-confirm-button"
            onclick={performRemove}
            class="rounded-full bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200"
          >
            移至回收站
          </button>
        </div>
      </div>
    </div>
  {/if}
</div>
