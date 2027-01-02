<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import CinemaView from './CinemaView.svelte';
  import FavoritesView from './FavoritesView.svelte';
  import HeroShelf from './HeroShelf.svelte';
  import HomeShell from './HomeShell.svelte';
  import ImportView from './ImportView.svelte';
  import LibraryView from './LibraryView.svelte';
  import OrganizerDialog from './OrganizerDialog.svelte';
  import Player from './Player.svelte';
  import SettingsView from './SettingsView.svelte';
  import TrashView from './TrashView.svelte';
  import { artwork } from './artwork.svelte.ts';
  import { HubModel } from './model.svelte.ts';

  const hub = new HubModel();

  onMount(() => {
    void artwork.init();
    void hub.load();
  });

  onDestroy(() => {
    hub.destroy();
  });
</script>

<HomeShell {hub}>
  {#if hub.view === 'home' && hub.source === 'all'}
    {#key hub.homeRevision}<HeroShelf {hub} />{/key}
  {:else if hub.view === 'cinema'}
    <CinemaView {hub} />
  {:else if hub.view === 'import'}
    <ImportView {hub} />
  {:else if hub.view === 'favorites'}
    <FavoritesView {hub} />
  {:else if hub.view === 'settings'}
    <SettingsView {hub} />
  {:else if hub.view === 'trash'}
    <TrashView {hub} />
  {:else}
    {#key hub.view === 'home' ? hub.source : hub.view}<LibraryView {hub} />{/key}
  {/if}
</HomeShell>

{#if hub.selected}
  <Player {hub} />
{/if}

<OrganizerDialog {hub} />
