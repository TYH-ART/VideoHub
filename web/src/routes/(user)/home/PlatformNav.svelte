<script lang="ts">
  import PlatformIcon from './PlatformIcon.svelte';
  import { display } from './display.svelte.ts';
  import type { HubModel } from './model.svelte.ts';
  import { navHop } from './nav-motion.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  const platforms = $derived.by(() => {
    const items: Array<{ id: string; label: string }> = [
      { id: 'bilibili', label: '哔哩哔哩' },
      { id: 'douyin', label: '抖音' },
      { id: 'youtube', label: 'YouTube' },
    ];
    if (display.platformX) {
      items.push({ id: 'x', label: 'X' });
    }
    if (display.platformInstagram) {
      items.push({ id: 'instagram', label: 'Instagram' });
    }
    return items;
  });
</script>

<div
  role="tablist"
  aria-label="视频平台"
  class="flex min-w-0 scrollbar-hidden items-center gap-0.5 overflow-x-auto sm:gap-1"
>
  {#each platforms as tab (tab.id)}
    {@const selected = hub.view === 'home' && hub.source === tab.id}
    <button
      type="button"
      role="tab"
      aria-label={tab.label}
      title={tab.label}
      aria-selected={selected}
      use:navHop
      onclick={() => hub.navigate('home', tab.id)}
      class={[
        'group relative inline-flex h-9 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-white transition-colors duration-200 ease-out motion-reduce:transition-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white sm:h-10 sm:w-9 lg:h-11 lg:w-11',
        selected ? 'bg-white/10 font-semibold' : 'font-medium hover:bg-white/[0.07] active:bg-white/12',
      ]}
    >
      <span data-nav-hop class="inline-flex items-center justify-center">
        <PlatformIcon source={tab.id} sizeClass="size-5 lg:size-6" />
      </span>
      <span
        aria-hidden="true"
        class={[
          'pointer-events-none absolute inset-x-1.5 bottom-0.5 h-[2.5px] origin-center rounded-full bg-white transition-all duration-200 ease-out motion-reduce:transition-none',
          selected ? 'scale-x-100 opacity-100' : 'scale-x-0 opacity-0 group-hover:scale-x-50 group-hover:opacity-35',
        ]}
      ></span>
    </button>
  {/each}
</div>
