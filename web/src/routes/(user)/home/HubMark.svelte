<script lang="ts">
  import VideoHubLogo from '#lib/components/shared-components/VideoHubLogo.svelte';
  import { Route } from '#lib/route.ts';

  interface Props {
    label?: string;
    expanded?: boolean;
    action?: (event: MouseEvent) => void;
    testId?: string;
  }

  let { label = '返回首页', expanded, action, testId = 'hub-mark' }: Props = $props();
  const control =
    'pointer-events-auto flex touch-manipulation size-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-white';
</script>

<div
  class="flex h-14 shrink-0 items-center pl-[max(0.625rem,env(safe-area-inset-left,0px))] sm:h-16 sm:pl-[max(1rem,env(safe-area-inset-left,0px))]"
  data-hub-mark
>
  {#if action}
    <button
      type="button"
      class={control}
      title={label}
      aria-label={label}
      aria-expanded={expanded}
      data-testid={testId}
      onclick={action}
    >
      <VideoHubLogo size="tiny" />
    </button>
  {:else}
    <a
      href={Route.hub()}
      class={control}
      title={label}
      aria-label={label}
      data-testid={testId}
      onclick={(event) => event.stopPropagation()}
    >
      <VideoHubLogo size="tiny" />
    </a>
  {/if}
</div>
