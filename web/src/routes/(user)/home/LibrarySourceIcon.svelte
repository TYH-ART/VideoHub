<script lang="ts">
  interface Props {
    source: string;
    active?: boolean;
    class?: string;
  }

  let { source, active = false, class: className = 'size-4' }: Props = $props();
</script>

{#if source === 'bilibili'}
  <svg
    class={[className, active ? 'text-[#c42f5e]' : 'text-[#fb7299]']}
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
  >
    <path d="M7.5 4.2 10 6.8m6.5-2.6L14 6.8" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
    <rect x="3.5" y="6.8" width="17" height="12.5" rx="3.2" stroke="currentColor" stroke-width="1.9" />
    <path d="M8.7 11.8v2.2m6.6-2.2v2.2" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
  </svg>
{:else if source === 'douyin'}
  <svg
    class={[className, active ? 'text-black' : 'text-white']}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
  >
    <path
      d="M16.6 5.8A4.8 4.8 0 0 1 14 2.5h-2.8v12.2a2.7 2.7 0 1 1-1.9-2.6V9.2a5.5 5.5 0 1 0 4.7 5.5V8.6a7.3 7.3 0 0 0 4.3 1.4V7.2a4.6 4.6 0 0 1-1.7-1.4Z"
    />
  </svg>
{:else if source === 'youtube'}
  <svg
    class={[className, active ? 'text-[#b91c1c]' : 'text-[#ff1e1e]']}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
  >
    <path
      d="M21.6 7.2a2.9 2.9 0 0 0-2-2C17.8 4.7 12 4.7 12 4.7s-5.8 0-7.6.5a2.9 2.9 0 0 0-2 2C2 9 2 12 2 12s0 3 .4 4.8a2.9 2.9 0 0 0 2 2c1.8.5 7.6.5 7.6.5s5.8 0 7.6-.5a2.9 2.9 0 0 0 2-2c.4-1.8.4-4.8.4-4.8s0-3-.4-4.8ZM10 15.1V8.9l5.2 3.1-5.2 3.1Z"
    />
  </svg>
{:else if source === 'x'}
  <svg
    class={[className, active ? 'text-black' : 'text-white']}
    viewBox="0 0 24 24"
    fill="currentColor"
    aria-hidden="true"
  >
    <path
      d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
    />
  </svg>
{:else if source === 'instagram'}
  <svg
    class={[className, active ? 'text-[#be185d]' : 'text-[#e1306c]']}
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
  >
    <rect x="3" y="3" width="18" height="18" rx="5" stroke="currentColor" stroke-width="2" />
    <circle cx="12" cy="12" r="4.2" stroke="currentColor" stroke-width="2" />
    <circle cx="17.3" cy="6.7" r="1.2" fill="currentColor" />
  </svg>
{:else}
  <svg class={[className, active ? 'text-black' : 'text-zinc-300']} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <rect x="3.5" y="5.5" width="17" height="13" rx="2.5" stroke="currentColor" stroke-width="1.8" />
    <path d="M10 9.5 15 12l-5 2.5V9.5Z" fill="currentColor" />
  </svg>
{/if}
