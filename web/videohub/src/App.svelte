<script lang="ts">
  import { shortcuts } from '@immich/ui';
  import { onDestroy, onMount } from 'svelte';
  import ActionRail from './components/ActionRail.svelte';
  import MetadataOverlay from './components/MetadataOverlay.svelte';
  import ProgressScrubber from './components/ProgressScrubber.svelte';
  import StatusOverlay from './components/StatusOverlay.svelte';
  import TopBar from './components/TopBar.svelte';
  import VideoStage from './components/VideoStage.svelte';
  import { FeedController, KEY_COOLDOWN_MS } from './lib/feed-state.svelte.ts';

  const feed = new FeedController();
  let stageRef = $state<VideoStage | undefined>(undefined);

  onMount(() => {
    void feed.loadFeed();
  });

  onDestroy(() => {
    feed.destroy();
  });
</script>

<svelte:window
  {@attach shortcuts([
    {
      shortcut: { key: 'ArrowDown' },
      ignoreInputFields: true,
      preventDefault: true,
      onShortcut: () => feed.step('next', KEY_COOLDOWN_MS),
    },
    {
      shortcut: { key: 'ArrowUp' },
      ignoreInputFields: true,
      preventDefault: true,
      onShortcut: () => feed.step('prev', KEY_COOLDOWN_MS),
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

<div class="relative h-dvh w-full overflow-hidden bg-black text-white">
  <TopBar {feed} />

  {#if feed.status === 'ready' && feed.currentItem}
    <VideoStage
      bind:this={stageRef}
      {feed}
      currentItem={feed.currentItem}
      nextPreloadItem={feed.nextPreloadItem}
    />
    <MetadataOverlay {feed} item={feed.currentItem} />
    <ActionRail
      {feed}
      item={feed.currentItem}
      onToggleMute={() => stageRef?.toggleMute()}
    />
    <ProgressScrubber {feed} onSeek={(seconds) => stageRef?.seekTo(seconds)} />
  {:else}
    <StatusOverlay {feed} />
  {/if}
</div>
