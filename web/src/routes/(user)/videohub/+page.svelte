<script lang="ts">
  import UserPageLayout from '#lib/components/layouts/UserPageLayout.svelte';
  import { eventManager } from '#lib/managers/event-manager.svelte.ts';
  import { mediaQueryManager } from '#lib/stores/media-query-manager.svelte.ts';
  import { shortcuts } from '@immich/ui';
  import { onDestroy, onMount } from 'svelte';
  import VideoHubActionRail from './VideoHubActionRail.svelte';
  import VideoHubMetadataOverlay from './VideoHubMetadataOverlay.svelte';
  import VideoHubProgressScrubber from './VideoHubProgressScrubber.svelte';
  import VideoHubStage from './VideoHubStage.svelte';
  import VideoHubStatusOverlay from './VideoHubStatusOverlay.svelte';
  import VideoHubTopBar from './VideoHubTopBar.svelte';
  import { KEY_COOLDOWN_MS, VideoHubController } from './videohub-state.svelte.ts';

  const controller = new VideoHubController();
  let stageRef = $state<VideoHubStage | undefined>(undefined);

  onMount(() => {
    void controller.loadFeed();
    return eventManager.on({
      AssetUpdate: (asset) => controller.syncAssetUpdate(asset),
    });
  });

  onDestroy(() => {
    controller.destroy();
  });
</script>

<svelte:window
  {@attach shortcuts([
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

<UserPageLayout hideNavbar={!mediaQueryManager.isFullSidebar} scrollbar={false}>
  <div
    data-testid="videohub-root"
    class="fixed inset-0 z-30 flex flex-col overflow-hidden bg-black text-white select-none sidebar:absolute sidebar:inset-0 sidebar:z-0 sidebar:size-full"
  >
    <VideoHubTopBar {controller} />

    {#if controller.status === 'ready' && controller.currentItem}
      <VideoHubStage
        bind:this={stageRef}
        {controller}
        currentItem={controller.currentItem}
        nextPreloadItem={controller.nextPreloadItem}
      />
      <VideoHubMetadataOverlay {controller} item={controller.currentItem} />
      <VideoHubActionRail {controller} item={controller.currentItem} onToggleMute={() => stageRef?.toggleMute()} />
      <VideoHubProgressScrubber {controller} onSeek={(seconds) => stageRef?.seekTo(seconds)} />
    {:else}
      <VideoHubStatusOverlay {controller} />
    {/if}
  </div>
</UserPageLayout>
