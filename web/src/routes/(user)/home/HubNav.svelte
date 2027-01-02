<script lang="ts">
  import { Route } from '#lib/route.ts';
  import { Icon } from '@immich/ui';
  import {
    mdiClockTimeFourOutline,
    mdiHomeOutline,
    mdiMovieOpenOutline,
    mdiPlayBoxMultipleOutline,
    mdiPlayCircleOutline,
    mdiStarOutline,
  } from '@mdi/js';
  import { onDestroy } from 'svelte';
  import { goto } from '$app/navigation';
  import QuickShelf from './QuickShelf.svelte';
  import { display } from './display.svelte.ts';
  import type { HubModel } from './model.svelte.ts';

  let { hub, section }: { hub: HubModel; section: 'left' | 'right' | 'mobile' } = $props();
  const links = [
    { id: 'home', label: '首页', icon: mdiHomeOutline },
    { id: 'feed', label: '刷视频', icon: mdiPlayCircleOutline },
    { id: 'cinema', label: '影视', icon: mdiMovieOpenOutline },
    { id: 'library', label: '管理', icon: mdiPlayBoxMultipleOutline },
    { id: 'favorites', label: '收藏', icon: mdiStarOutline },
    { id: 'history', label: '历史', icon: mdiClockTimeFourOutline },
  ] as const;
  const entries = $derived(section === 'left' ? links.slice(0, 4) : section === 'right' ? links.slice(4) : links);
  let open = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  function close() {
    clearTimeout(timer);
    open = '';
  }
  function preview(id: string, event: PointerEvent) {
    if (section !== 'right' || event.pointerType === 'touch') return;
    clearTimeout(timer);
    if (open !== id) timer = setTimeout(() => (open = id), 120);
  }
  function leave() {
    clearTimeout(timer);
    timer = setTimeout(close, 140);
  }
  onDestroy(() => clearTimeout(timer));
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape') close();
  }}
  onblur={close}
/>
<nav
  aria-label={section === 'mobile' ? '手机底栏' : section === 'left' ? '主导航' : '个人导航'}
  class={section === 'mobile' ? 'mobile-nav' : 'desktop-nav'}
  data-mode={display.navMode}
>
  {#each entries as entry (entry.id)}
    <div
      class="relative flex min-w-0 items-center justify-center"
      onpointerenter={(e) => preview(entry.id, e)}
      onpointerleave={leave}
      role="presentation"
    >
      <a
        class="nav-item"
        href={entry.id === 'feed'
          ? Route.videohub()
          : entry.id === 'home'
            ? Route.hub()
            : Route.hub() + '?view=' + entry.id}
        aria-label={entry.label}
        title={display.navMode === 'icon' ? entry.label : undefined}
        aria-current={hub.view === entry.id && (entry.id !== 'home' || hub.source === 'all') ? 'page' : undefined}
        onkeydown={(e) => {
          if (section === 'right' && e.key === 'ArrowDown') {
            e.preventDefault();
            clearTimeout(timer);
            open = entry.id;
          }
        }}
        onclick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          close();
          if (entry.id === 'feed') {
            void goto(Route.videohub(), { state: { hubBack: true } });
            return;
          }
          if (entry.id === 'home' && event.detail === 2) hub.homeRevision++;
          hub.navigate(entry.id);
        }}
      >
        {#if display.navMode !== 'text'}<span class="glyph">
            <Icon icon={entry.icon} size="1.28rem" aria-hidden />
          </span>{/if}
        {#if display.navMode !== 'icon'}<span>{entry.label}</span>{/if}
      </a>
      {#if section === 'right' && open === entry.id}
        <QuickShelf {hub} history={entry.id === 'history'} {close} />
      {/if}
    </div>
  {/each}
</nav>

<style>
  nav {
    align-items: center;
    flex-shrink: 0;
  }
  .desktop-nav {
    display: none;
    gap: clamp(4px, 1vw, 18px);
  }
  .mobile-nav {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    padding: 4px max(4px, env(safe-area-inset-right)) calc(4px + env(safe-area-inset-bottom))
      max(4px, env(safe-area-inset-left));
    border-top: 1px solid #ffffff12;
    background: #101012;
  }
  .nav-item {
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    gap: 4px;
    min-height: 48px;
    min-width: 42px;
    color: #e7e7ec;
    font-size: 12px;
    line-height: 1.15;
    white-space: nowrap;
    font-weight: 500;
  }
  .glyph {
    display: flex;
  }
  .nav-item:hover,
  .nav-item:focus-visible {
    color: white;
  }
  [data-mode='text'] .nav-item {
    font-size: 14px;
  }
  [data-mode='text'].mobile-nav .nav-item {
    font-size: 12px;
  }
  .mobile-nav .nav-item {
    font-size: 11px;
  }
  @media (min-width: 768px) {
    .desktop-nav {
      display: flex;
    }
    .mobile-nav {
      display: none;
    }
  }
  @media (hover: hover) and (prefers-reduced-motion: no-preference) {
    .nav-item:hover .glyph,
    [data-mode='text'] .nav-item:hover span {
      animation: hop 0.38s ease-out;
    }
  }
  @keyframes hop {
    0%,
    100% {
      transform: translateY(0);
    }
    38% {
      transform: translateY(-5px);
    }
    72% {
      transform: translateY(1px);
    }
  }
</style>
