<script lang="ts">
  import { artwork } from './artwork.svelte.ts';
  import { display } from './display.svelte.ts';

  interface Props {
    name: string;
    cover?: string;
    size?: 'sm' | 'md';
    forceShow?: boolean;
  }

  let { name, cover = '', size = 'sm', forceShow = false }: Props = $props();

  let failedUrl = $state('');

  const avatarMode = $derived(
    ((display as { avatarMode?: 'images' | 'all' | 'none' }).avatarMode ?? 'images') as 'images' | 'all' | 'none',
  );
  const customAvatar = $derived(name.trim() ? artwork.avatar(name).trim() : '');
  const resolvedSrc = $derived(customAvatar || cover.trim());
  const showImage = $derived(Boolean(resolvedSrc) && failedUrl !== resolvedSrc);
  const showFallback = $derived(!showImage && (forceShow || avatarMode === 'all'));
  const visible = $derived(forceShow ? showImage || showFallback : avatarMode !== 'none' && (showImage || showFallback));
  const sizeClass = $derived(size === 'md' ? 'size-8' : 'size-7');
  const initial = $derived.by(() => {
    const trimmed = name.trim();
    const first = Array.from(trimmed)[0];
    return first ? first.toUpperCase() : '?';
  });
</script>

{#if visible}
  {#if showImage}
    <img
      src={resolvedSrc}
      alt={name}
      loading="lazy"
      onerror={() => {
        failedUrl = resolvedSrc;
      }}
      class="{sizeClass} shrink-0 rounded-full bg-zinc-800 object-cover ring-1 ring-white/15"
    />
  {:else if showFallback}
    <span
      class="{sizeClass} flex shrink-0 items-center justify-center rounded-full bg-zinc-800 text-xs font-semibold text-zinc-200 ring-1 ring-white/15"
      aria-hidden="true"
    >
      {initial}
    </span>
  {/if}
{/if}
