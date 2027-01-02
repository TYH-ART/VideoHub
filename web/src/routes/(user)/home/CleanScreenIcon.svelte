<script lang="ts">
  interface Props {
    class?: string;
    active?: boolean;
  }

  let { class: className = 'size-5', active = false }: Props = $props();
</script>

<svg class={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <path
    d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"
    stroke="currentColor"
    stroke-width="1.9"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  {#if !active}
    <path d="M5 19 19 5" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
  {:else}
    <path d="M5 19 19 5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-dasharray="2 2.5" />
  {/if}
</svg>
