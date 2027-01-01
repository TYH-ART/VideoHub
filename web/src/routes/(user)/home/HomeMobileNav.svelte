<script lang="ts">
  import { Route } from '#lib/route.ts';
  import { Icon } from '@immich/ui';
  import {
    mdiHistory,
    mdiHome,
    mdiHomeOutline,
    mdiPlayBoxMultiple,
    mdiPlayBoxMultipleOutline,
    mdiPlayCircleOutline,
    mdiStar,
    mdiStarOutline,
  } from '@mdi/js';
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();
</script>

<nav
  aria-label="手机底栏"
  class="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#0a0a0a]/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur-xl md:hidden"
>
  <div class="grid h-14 w-full grid-cols-5">
    <button
      type="button"
      onclick={() => hub.navigate('home')}
      aria-current={hub.view === 'home' ? 'page' : undefined}
      class={[
        'flex min-w-0 flex-col items-center justify-center gap-0.5 text-[11px] transition',
        hub.view === 'home' ? 'font-medium text-teal-300' : 'text-zinc-400 hover:text-white',
      ]}
    >
      <Icon icon={hub.view === 'home' ? mdiHome : mdiHomeOutline} size="1.3rem" aria-hidden />
      <span class="truncate">首页</span>
    </button>

    <a
      href={Route.videohub()}
      class="flex min-w-0 flex-col items-center justify-center gap-0.5 text-[11px] text-zinc-400 transition hover:text-white"
    >
      <Icon icon={mdiPlayCircleOutline} size="1.3rem" aria-hidden />
      <span class="truncate">刷视频</span>
    </a>

    <button
      type="button"
      onclick={() => hub.navigate('library')}
      aria-current={hub.view === 'library' ? 'page' : undefined}
      class={[
        'flex min-w-0 flex-col items-center justify-center gap-0.5 text-[11px] transition',
        hub.view === 'library' ? 'font-medium text-teal-300' : 'text-zinc-400 hover:text-white',
      ]}
    >
      <Icon
        icon={hub.view === 'library' ? mdiPlayBoxMultiple : mdiPlayBoxMultipleOutline}
        size="1.3rem"
        aria-hidden
      />
      <span class="truncate">视频库</span>
    </button>

    <button
      type="button"
      onclick={() => hub.navigate('history')}
      aria-current={hub.view === 'history' ? 'page' : undefined}
      class={[
        'flex min-w-0 flex-col items-center justify-center gap-0.5 text-[11px] transition',
        hub.view === 'history' ? 'font-medium text-teal-300' : 'text-zinc-400 hover:text-white',
      ]}
    >
      <Icon icon={mdiHistory} size="1.3rem" aria-hidden />
      <span class="truncate">历史</span>
    </button>

    <a
      href="{Route.hub()}?view=favorites"
      onclick={(event) => {
        event.preventDefault();
        hub.navigate('favorites');
      }}
      aria-current={hub.view === 'favorites' ? 'page' : undefined}
      class={[
        'flex min-w-0 flex-col items-center justify-center gap-0.5 text-[11px] transition',
        hub.view === 'favorites' ? 'font-medium text-teal-300' : 'text-zinc-400 hover:text-white',
      ]}
    >
      <Icon icon={hub.view === 'favorites' ? mdiStar : mdiStarOutline} size="1.3rem" aria-hidden />
      <span class="truncate">收藏</span>
    </a>
  </div>
</nav>
