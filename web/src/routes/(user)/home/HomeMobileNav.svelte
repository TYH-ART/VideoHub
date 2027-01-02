<script lang="ts">
  import { Route } from '#lib/route.ts';
  import { mediaQueryManager } from '#lib/stores/media-query-manager.svelte.ts';
  import { Icon } from '@immich/ui';
  import {
    mdiAccountGroupOutline,
    mdiChevronRight,
    mdiClose,
    mdiCog,
    mdiCogOutline,
    mdiDotsHorizontal,
    mdiHistory,
    mdiHome,
    mdiHomeOutline,
    mdiImageAlbum,
    mdiPlayBoxMultiple,
    mdiPlayBoxMultipleOutline,
    mdiPlayCircleOutline,
    mdiPlus,
    mdiTrashCan,
    mdiTrashCanOutline,
  } from '@mdi/js';
  import { fade, fly } from 'svelte/transition';
  import HomeClapperIcon from './HomeClapperIcon.svelte';
  import type { HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
    moreOpen?: boolean;
    onToggleMore?: () => void;
    onCloseMore?: () => void;
    onOpenSidebar?: () => void;
  }

  let { hub, moreOpen, onToggleMore, onCloseMore, onOpenSidebar }: Props = $props();

  const MORE_VIEWS = new Set(['favorites', 'history', 'import', 'settings', 'trash', 'author']);

  let localMoreOpen = $state(false);

  const isMoreOpen = $derived(moreOpen ?? localMoreOpen);
  const isMoreViewActive = $derived(MORE_VIEWS.has(hub.view));
  const isMoreHighlighted = $derived(isMoreOpen || isMoreViewActive);
  const trashCount = $derived(organizer.removed.length);

  const activeMoreLabel = $derived.by(() => {
    switch (hub.view) {
      case 'favorites': {
        return '合集';
      }
      case 'history': {
        return '观看历史';
      }
      case 'import': {
        return '导入';
      }
      case 'settings': {
        return '设置';
      }
      case 'trash': {
        return '回收站';
      }
      case 'author': {
        return hub.author || '作者';
      }
      default: {
        return '';
      }
    }
  });

  function toggleMore() {
    if (onToggleMore) {
      onToggleMore();
      return;
    }
    localMoreOpen = !localMoreOpen;
  }

  function closeMore() {
    if (onCloseMore) {
      onCloseMore();
      return;
    }
    localMoreOpen = false;
  }

  function navigateHub(view: string) {
    closeMore();
    hub.navigate(view);
  }

  function openAuthorsDrawer() {
    closeMore();
    onOpenSidebar?.();
  }
</script>

{#if isMoreOpen}
  <div
    transition:fade={{ duration: mediaQueryManager.reducedMotion ? 0 : 140 }}
    class="fixed inset-0 z-40 bg-black/65 backdrop-blur-xs md:hidden"
    role="presentation"
    onclick={closeMore}
  ></div>

  <div
    id="home-mobile-more-menu"
    role="dialog"
    aria-modal="true"
    aria-label="更多功能菜单"
    transition:fly={{ y: 28, duration: mediaQueryManager.reducedMotion ? 0 : 180 }}
    class="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[82dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-3xl border-t border-white/12 bg-[#121215]/98 pt-2.5 pb-[calc(1rem_+_env(safe-area-inset-bottom,0px))] pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] shadow-2xl backdrop-blur-xl md:hidden"
  >
    <div class="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15" aria-hidden="true"></div>

    <div class="mb-3 flex items-center justify-between gap-2 px-1">
      <div class="flex min-w-0 items-center gap-2">
        <h2 class="text-sm font-semibold tracking-tight text-white">更多功能</h2>
        {#if activeMoreLabel}
          <span class="max-w-36 truncate rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-medium text-zinc-200">
            {activeMoreLabel}
          </span>
        {/if}
      </div>

      <button
        type="button"
        onclick={closeMore}
        aria-label="关闭更多菜单"
        class="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-zinc-400 transition hover:bg-white/12 hover:text-white active:scale-95"
      >
        <Icon icon={mdiClose} size="1.05rem" aria-hidden />
      </button>
    </div>

    <div class={['mb-3 grid gap-2', onOpenSidebar ? 'grid-cols-3' : 'grid-cols-2']}>
      <a
        href="{Route.hub()}?view=favorites"
        onclick={(event) => {
          event.preventDefault();
          navigateHub('favorites');
        }}
        aria-current={hub.view === 'favorites' ? 'page' : undefined}
        class={[
          'flex flex-col items-center justify-center gap-1.5 rounded-2xl border px-2 py-3 text-xs font-medium transition active:scale-[0.98]',
          hub.view === 'favorites'
            ? 'border-white bg-white text-zinc-950'
            : 'border-white/[0.07] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08] hover:text-white',
        ]}
      >
        <Icon icon={mdiImageAlbum} size="1.35rem" aria-hidden />
        <span class="truncate">合集</span>
      </a>

      <button
        type="button"
        onclick={() => navigateHub('history')}
        aria-current={hub.view === 'history' ? 'page' : undefined}
        class={[
          'flex flex-col items-center justify-center gap-1.5 rounded-2xl border px-2 py-3 text-xs font-medium transition active:scale-[0.98]',
          hub.view === 'history'
            ? 'border-white bg-white text-zinc-950'
            : 'border-white/[0.07] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08] hover:text-white',
        ]}
      >
        <Icon icon={mdiHistory} size="1.35rem" aria-hidden />
        <span class="truncate">观看历史</span>
      </button>

      {#if onOpenSidebar}
        <button
          type="button"
          onclick={openAuthorsDrawer}
          aria-current={hub.view === 'author' ? 'page' : undefined}
          class={[
            'flex flex-col items-center justify-center gap-1.5 rounded-2xl border px-2 py-3 text-xs font-medium transition active:scale-[0.98]',
            hub.view === 'author'
              ? 'border-white bg-white text-zinc-950'
              : 'border-white/[0.07] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08] hover:text-white',
          ]}
        >
          <Icon icon={mdiAccountGroupOutline} size="1.35rem" aria-hidden />
          <span class="truncate">作者频道</span>
        </button>
      {/if}
    </div>

    <div class="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.03]">
      <a
        href="{Route.hub()}?view=import"
        onclick={(event) => {
          event.preventDefault();
          navigateHub('import');
        }}
        aria-current={hub.view === 'import' ? 'page' : undefined}
        class={[
          'flex items-center justify-between gap-3 px-3.5 py-3 transition active:bg-white/10',
          hub.view === 'import' ? 'bg-white text-zinc-950' : 'text-zinc-100 hover:bg-white/[0.06]',
        ]}
      >
        <span class="flex min-w-0 items-center gap-3">
          <span
            class={[
              'flex size-9 shrink-0 items-center justify-center rounded-full',
              hub.view === 'import' ? 'bg-zinc-950/10 text-zinc-950' : 'bg-white/[0.08] text-zinc-100',
            ]}
          >
            <Icon icon={mdiPlus} size="1.2rem" aria-hidden />
          </span>
          <span class="min-w-0">
            <span class="block truncate text-sm font-medium">导入视频</span>
            <span class={['block truncate text-xs', hub.view === 'import' ? 'text-zinc-600' : 'text-zinc-400']}>
              上传本地视频或扫描媒体库目录
            </span>
          </span>
        </span>
        <Icon
          icon={mdiChevronRight}
          size="1.1rem"
          class={hub.view === 'import' ? 'shrink-0 text-zinc-700' : 'shrink-0 text-zinc-500'}
          aria-hidden
        />
      </a>

      <a
        href="{Route.hub()}?view=trash"
        onclick={(event) => {
          event.preventDefault();
          navigateHub('trash');
        }}
        aria-current={hub.view === 'trash' ? 'page' : undefined}
        class={[
          'flex items-center justify-between gap-3 px-3.5 py-3 transition active:bg-white/10',
          hub.view === 'trash' ? 'bg-white text-zinc-950' : 'text-zinc-100 hover:bg-white/[0.06]',
        ]}
      >
        <span class="flex min-w-0 items-center gap-3">
          <span
            class={[
              'flex size-9 shrink-0 items-center justify-center rounded-full',
              hub.view === 'trash' ? 'bg-zinc-950/10 text-zinc-950' : 'bg-white/[0.08] text-zinc-100',
            ]}
          >
            <Icon icon={hub.view === 'trash' ? mdiTrashCan : mdiTrashCanOutline} size="1.15rem" aria-hidden />
          </span>
          <span class="min-w-0">
            <span class="block truncate text-sm font-medium">回收站</span>
            <span class={['block truncate text-xs', hub.view === 'trash' ? 'text-zinc-600' : 'text-zinc-400']}>
              查看与恢复已移除的作品
            </span>
          </span>
        </span>
        <span class="flex shrink-0 items-center gap-1.5">
          {#if trashCount > 0}
            <span
              class={[
                'rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums',
                hub.view === 'trash' ? 'bg-zinc-950/12 text-zinc-900' : 'bg-white/10 text-zinc-300',
              ]}
            >
              {trashCount}
            </span>
          {/if}
          <Icon
            icon={mdiChevronRight}
            size="1.1rem"
            class={hub.view === 'trash' ? 'shrink-0 text-zinc-700' : 'shrink-0 text-zinc-500'}
            aria-hidden
          />
        </span>
      </a>

      <a
        href="{Route.hub()}?view=settings"
        onclick={(event) => {
          event.preventDefault();
          navigateHub('settings');
        }}
        aria-current={hub.view === 'settings' ? 'page' : undefined}
        class={[
          'flex items-center justify-between gap-3 px-3.5 py-3 transition active:bg-white/10',
          hub.view === 'settings' ? 'bg-white text-zinc-950' : 'text-zinc-100 hover:bg-white/[0.06]',
        ]}
      >
        <span class="flex min-w-0 items-center gap-3">
          <span
            class={[
              'flex size-9 shrink-0 items-center justify-center rounded-full',
              hub.view === 'settings' ? 'bg-zinc-950/10 text-zinc-950' : 'bg-white/[0.08] text-zinc-100',
            ]}
          >
            <Icon icon={hub.view === 'settings' ? mdiCog : mdiCogOutline} size="1.15rem" aria-hidden />
          </span>
          <span class="min-w-0">
            <span class="block truncate text-sm font-medium">设置</span>
            <span class={['block truncate text-xs', hub.view === 'settings' ? 'text-zinc-600' : 'text-zinc-400']}>
              外观密度、播放交互与作者排序
            </span>
          </span>
        </span>
        <Icon
          icon={mdiChevronRight}
          size="1.1rem"
          class={hub.view === 'settings' ? 'shrink-0 text-zinc-700' : 'shrink-0 text-zinc-500'}
          aria-hidden
        />
      </a>
    </div>
  </div>
{/if}

<nav
  aria-label="手机底栏"
  class="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.08] bg-[#0a0a0a]/92 pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] backdrop-blur-xl md:hidden"
>
  <div class="mx-auto grid h-[3.75rem] w-full max-w-lg grid-cols-5 items-center gap-1 px-2">
    <button
      type="button"
      onclick={() => navigateHub('home')}
      aria-current={hub.view === 'home' ? 'page' : undefined}
      class="group flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl transition active:scale-95"
    >
      <span
        class={[
          'flex h-7 w-12 items-center justify-center rounded-full transition-colors',
          hub.view === 'home' ? 'bg-white text-zinc-950 shadow-sm' : 'text-zinc-400 group-hover:text-zinc-100',
        ]}
      >
        <Icon icon={hub.view === 'home' ? mdiHome : mdiHomeOutline} size="1.25rem" aria-hidden />
      </span>
      <span
        class={[
          'max-w-full truncate text-[11px] leading-tight tracking-tight',
          hub.view === 'home' ? 'font-medium text-white' : 'text-zinc-400',
        ]}
      >
        首页
      </span>
    </button>

    <a
      href={Route.videohub()}
      onclick={closeMore}
      class="group flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl transition active:scale-95"
    >
      <span class="flex h-7 w-12 items-center justify-center rounded-full text-zinc-400 transition-colors group-hover:text-zinc-100">
        <Icon icon={mdiPlayCircleOutline} size="1.25rem" aria-hidden />
      </span>
      <span class="max-w-full truncate text-[11px] leading-tight tracking-tight text-zinc-400">刷视频</span>
    </a>

    <a
      href="{Route.hub()}?view=cinema"
      onclick={(event) => {
        event.preventDefault();
        navigateHub('cinema');
      }}
      aria-current={hub.view === 'cinema' ? 'page' : undefined}
      class="group flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl transition active:scale-95"
    >
      <span
        class={[
          'flex h-7 w-12 items-center justify-center rounded-full transition-colors',
          hub.view === 'cinema' ? 'bg-white text-zinc-950 shadow-sm' : 'text-zinc-400 group-hover:text-zinc-100',
        ]}
      >
        <HomeClapperIcon active={hub.view === 'cinema'} class="size-[1.25rem]" />
      </span>
      <span
        class={[
          'max-w-full truncate text-[11px] leading-tight tracking-tight',
          hub.view === 'cinema' ? 'font-medium text-white' : 'text-zinc-400',
        ]}
      >
        影视
      </span>
    </a>

    <button
      type="button"
      onclick={() => navigateHub('library')}
      aria-current={hub.view === 'library' ? 'page' : undefined}
      class="group flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl transition active:scale-95"
    >
      <span
        class={[
          'flex h-7 w-12 items-center justify-center rounded-full transition-colors',
          hub.view === 'library' ? 'bg-white text-zinc-950 shadow-sm' : 'text-zinc-400 group-hover:text-zinc-100',
        ]}
      >
        <Icon
          icon={hub.view === 'library' ? mdiPlayBoxMultiple : mdiPlayBoxMultipleOutline}
          size="1.25rem"
          aria-hidden
        />
      </span>
      <span
        class={[
          'max-w-full truncate text-[11px] leading-tight tracking-tight',
          hub.view === 'library' ? 'font-medium text-white' : 'text-zinc-400',
        ]}
      >
        视频库
      </span>
    </button>

    <button
      type="button"
      onclick={toggleMore}
      aria-expanded={isMoreOpen}
      aria-haspopup="dialog"
      aria-controls="home-mobile-more-menu"
      aria-label="更多功能"
      class="group flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl transition active:scale-95"
    >
      <span
        class={[
          'flex h-7 w-12 items-center justify-center rounded-full transition-colors',
          isMoreHighlighted ? 'bg-white text-zinc-950 shadow-sm' : 'text-zinc-400 group-hover:text-zinc-100',
        ]}
      >
        <Icon icon={mdiDotsHorizontal} size="1.25rem" aria-hidden />
      </span>
      <span
        class={[
          'max-w-full truncate text-[11px] leading-tight tracking-tight',
          isMoreHighlighted ? 'font-medium text-white' : 'text-zinc-400',
        ]}
      >
        更多
      </span>
    </button>
  </div>
</nav>
