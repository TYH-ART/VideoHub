<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiFilmstrip } from '@mdi/js';

  let { source, sizeClass }: { source: string; sizeClass: string } = $props();
  const gradientId = $props.id();
</script>

{#if source === 'bilibili'}
  <svg viewBox="0 0 24 24" fill="none" class={sizeClass} aria-hidden="true">
    <path d="M7.5 4.2L10 6.8M16.5 4.2L14 6.8" stroke="#FB7299" stroke-width="2" stroke-linecap="round" />
    <rect x="3" y="6.8" width="18" height="13" rx="3.4" stroke="#FB7299" stroke-width="2" />
    <path d="M8.5 11.4V14.2M15.5 11.4V14.2" stroke="#FB7299" stroke-width="2.1" stroke-linecap="round" />
  </svg>
{:else if source === 'douyin'}
  <svg viewBox="0 0 24 24" fill="none" class={sizeClass} aria-hidden="true">
    <path
      d="M14.2 3.5V14.2A3.6 3.6 0 1 1 10.6 10.6"
      stroke="#25F4EE"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
      transform="translate(-0.8 0)"
    />
    <path
      d="M14.2 3.5C14.7 6.1 16.5 7.9 19.2 8.2"
      stroke="#25F4EE"
      stroke-width="2.2"
      stroke-linecap="round"
      transform="translate(-0.8 0)"
    />
    <path
      d="M14.2 3.5V14.2A3.6 3.6 0 1 1 10.6 10.6"
      stroke="#FE2C55"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
      transform="translate(0.8 0.4)"
    />
    <path
      d="M14.2 3.5C14.7 6.1 16.5 7.9 19.2 8.2"
      stroke="#FE2C55"
      stroke-width="2.2"
      stroke-linecap="round"
      transform="translate(0.8 0.4)"
    />
    <path
      d="M14.2 3.5V14.2A3.6 3.6 0 1 1 10.6 10.6M14.2 3.5C14.7 6.1 16.5 7.9 19.2 8.2"
      stroke="#FFFFFF"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
{:else if source === 'youtube'}
  <svg viewBox="0 0 24 24" fill="none" class={sizeClass} aria-hidden="true">
    <rect x="2" y="5" width="20" height="14" rx="4" fill="#FF1A1A" />
    <path d="M10 9L15.6 12L10 15V9Z" fill="#FFFFFF" />
  </svg>
{:else if source === 'x'}
  <svg viewBox="0 0 24 24" fill="none" class={sizeClass} aria-hidden="true">
    <path
      d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
      fill="#FFFFFF"
    />
  </svg>
{:else if source === 'instagram'}
  <svg viewBox="0 0 24 24" fill="none" class={sizeClass} aria-hidden="true">
    <defs>
      <linearGradient id={gradientId} x1="3" y1="21" x2="21" y2="3" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#FEDA75" />
        <stop offset="28%" stop-color="#FA7E1E" />
        <stop offset="58%" stop-color="#D62976" />
        <stop offset="82%" stop-color="#962FBF" />
        <stop offset="100%" stop-color="#4F5BD5" />
      </linearGradient>
    </defs>
    <rect x="3" y="3" width="18" height="18" rx="5" stroke={`url(#${gradientId})`} stroke-width="2" />
    <circle cx="12" cy="12" r="4.2" stroke={`url(#${gradientId})`} stroke-width="2" />
    <circle cx="17.3" cy="6.7" r="1.2" fill={`url(#${gradientId})`} />
  </svg>
{:else}
  <Icon icon={mdiFilmstrip} size="1.2rem" class="text-zinc-300" aria-hidden />
{/if}
