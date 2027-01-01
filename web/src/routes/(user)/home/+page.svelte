<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import FavoritesView from './FavoritesView.svelte';
  import HeroShelf from './HeroShelf.svelte';
  import HomeShell from './HomeShell.svelte';
  import LibraryView from './LibraryView.svelte';
  import Player from './Player.svelte';
  import SettingsView from './SettingsView.svelte';
  import { HubModel } from './model.svelte.ts';

  const hub = new HubModel();

  onMount(() => {
    void hub.load();
  });

  onDestroy(() => {
    hub.destroy();
  });
</script>

<HomeShell {hub}>
  {#if hub.view === 'home'}
    <HeroShelf {hub} />
  {:else if hub.view === 'favorites'}
    <FavoritesView {hub} />
  {:else if hub.view === 'settings'}
    <SettingsView {hub} />
  {:else}
    <LibraryView {hub} />
  {/if}
</HomeShell>

{#if hub.selected}
  <Player {hub} />
{/if}
