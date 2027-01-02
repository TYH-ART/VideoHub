<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiAccountEditOutline,
    mdiCheck,
    mdiCloseCircleOutline,
    mdiDotsVertical,
    mdiFolderPlusOutline,
    mdiImageMultipleOutline,
    mdiPlay,
    mdiTrashCanOutline,
  } from '@mdi/js';
  import { artwork } from './artwork.svelte.ts';
  import CoverFrameModal from './CoverFrameModal.svelte';
  import { display } from './display.svelte.ts';
  import { folders } from './folders.svelte.ts';
  import { formatDuration, hasClipCover } from './library-helpers.ts';
  import type { Clip, HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  type VideoHubCardMeta = {
    hasCover?: boolean;
    kind?: string;
    slides?: Array<{ image?: string; video?: string }>;
  };

  interface Props {
    hub: HubModel;
    clip: Clip;
    selectable?: boolean;
    selected?: boolean;
    selectedClips?: Clip[];
    canRemove?: boolean;
    removeLabel?: string;
    onToggleSelect?: () => void;
    onRemove?: (clip: Clip) => void;
  }

  let {
    hub,
    clip,
    selectable = false,
    selected = false,
    selectedClips = [],
    canRemove = true,
    removeLabel = '移出收藏夹',
    onToggleSelect,
    onRemove,
  }: Props = $props();

  let menuOpen = $state(false);
  let menuMode = $state<'button' | 'context'>('button');
  let contextPos = $state({ x: 0, y: 0 });
  let coverPickerOpen = $state(false);
  let coverFailed = $state(false);
  let avatarFailedUrl = $state('');
  let cardElement = $state<HTMLElement | undefined>(undefined);
  let menuContainer = $state<HTMLDivElement | undefined>(undefined);
  let menuElement = $state<HTMLDivElement | undefined>(undefined);

  function getCardCoverUrl(target: Clip): string {
    const customCover = artwork.cover(target.id).trim();
    if (customCover) {
      return customCover;
    }
    if (hasClipCover(target)) {
      return target.cover;
    }
    const meta = (target.asset as { videohub?: VideoHubCardMeta | null })?.videohub;
    const firstSlide = meta?.slides?.[0]?.image;
    return typeof firstSlide === 'string' ? firstSlide.trim() : '';
  }

  function getSlideCount(target: Clip): number {
    const meta = (target.asset as { videohub?: VideoHubCardMeta | null })?.videohub;
    return Array.isArray(meta?.slides) ? meta.slides.length : 0;
  }

  const customCoverUrl = $derived(artwork.cover(clip.id).trim());
  const hasCustomCover = $derived(Boolean(customCoverUrl));
  const coverSrc = $derived(getCardCoverUrl(clip));
  const slideCount = $derived(getSlideCount(clip));

  $effect(() => {
    void coverSrc;
    coverFailed = false;
  });

  $effect(() => {
    void clip.id;
    menuOpen = false;
    coverPickerOpen = false;
  });

  $effect(() => {
    if (!menuOpen || menuMode !== 'context' || !menuElement) {
      return;
    }
    const rect = menuElement.getBoundingClientRect();
    const maxX = Math.max(8, window.innerWidth - rect.width - 8);
    const maxY = Math.max(8, window.innerHeight - rect.height - 8);
    const nextX = Math.max(8, Math.min(contextPos.x, maxX));
    const nextY = Math.max(8, Math.min(contextPos.y, maxY));
    if (nextX !== contextPos.x || nextY !== contextPos.y) {
      contextPos = { x: nextX, y: nextY };
    }
  });

  const dense = $derived(display.density >= 1.35);
  const displayTitle = $derived(clip.title.trim() || '未命名作品');
  const resolvedAuthor = $derived(organizer.author(clip.id).trim() || clip.author.trim());
  const displayAuthor = $derived(resolvedAuthor || '未知作者');
  const authorAvatarUrl = $derived(resolvedAuthor ? artwork.avatar(resolvedAuthor).trim() : '');
  const showAuthor = $derived(display.author);
  const showAvatarImage = $derived(
    Boolean(
      showAuthor &&
        resolvedAuthor &&
        display.avatarMode !== 'none' &&
        authorAvatarUrl &&
        avatarFailedUrl !== authorAvatarUrl,
    ),
  );
  const showAvatarInitial = $derived(
    Boolean(showAuthor && resolvedAuthor && display.avatarMode === 'all' && !showAvatarImage),
  );
  const authorInitial = $derived(Array.from(resolvedAuthor)[0]?.toUpperCase() ?? '?');
  const historyEntry = $derived(hub.history[clip.id]);
  const totalDuration = $derived(clip.duration > 0 ? clip.duration : (historyEntry?.duration ?? 0));
  const durationLabel = $derived(formatDuration(totalDuration));
  const dateLabel = $derived(display.date ? display.published(clip) : '');
  const isSaved = $derived(hub.saved(clip));
  const albumCount = $derived(folders.items.filter((folder) => folder.ids.includes(clip.id)).length);
  const showCover = $derived(Boolean(coverSrc) && !coverFailed);
  const progressPercent = $derived.by(() => {
    if (!historyEntry || historyEntry.time <= 0 || totalDuration <= 0) {
      return 0;
    }
    return Math.min(100, Math.max(4, Math.round((historyEntry.time / totalDuration) * 100)));
  });
  const contextTargets = $derived(selectable && selected && selectedClips.length > 0 ? selectedClips : [clip]);

  function portalToBody(node: HTMLElement) {
    document.body.append(node);
    return () => {
      node.remove();
    };
  }

  function clampMenuPosition(clientX: number, clientY: number): { x: number; y: number } {
    if (typeof window === 'undefined') {
      return { x: clientX, y: clientY };
    }
    const maxX = Math.max(8, window.innerWidth - 208);
    const maxY = Math.max(8, window.innerHeight - 360);
    return {
      x: Math.max(8, Math.min(clientX, maxX)),
      y: Math.max(8, Math.min(clientY, maxY)),
    };
  }

  function handleWindowClick(event: MouseEvent) {
    if (!menuOpen) {
      return;
    }
    const target = event.target as Node | null;
    if (
      target &&
      ((menuContainer && menuContainer.contains(target)) || (menuElement && menuElement.contains(target)))
    ) {
      return;
    }
    menuOpen = false;
  }

  function handleWindowContextMenu(event: MouseEvent) {
    if (!menuOpen) {
      return;
    }
    const target = event.target as Node | null;
    if (target && ((cardElement && cardElement.contains(target)) || (menuElement && menuElement.contains(target)))) {
      return;
    }
    menuOpen = false;
  }

  function handleCardContextMenu(event: MouseEvent) {
    event.preventDefault();
    contextPos = clampMenuPosition(event.clientX, event.clientY);
    menuMode = 'context';
    menuOpen = true;
  }

  function handlePrimaryClick() {
    if (selectable) {
      onToggleSelect?.();
      return;
    }
    hub.play(clip);
  }

  function handleOpenAuthor(event: MouseEvent) {
    event.stopPropagation();
    if (selectable) {
      onToggleSelect?.();
      return;
    }
    if (!resolvedAuthor) {
      return;
    }
    hub.navigate('author', undefined, resolvedAuthor);
  }

  function handleOpenOrganizer(event: MouseEvent, action: 'author' | 'remove' | 'album') {
    event.stopPropagation();
    menuOpen = false;
    organizer.open(menuMode === 'context' ? contextTargets : [clip], action);
  }
</script>

<svelte:window
  onclick={handleWindowClick}
  oncontextmenu={handleWindowContextMenu}
  onkeydown={(event) => {
    if (menuOpen && event.key === 'Escape') {
      menuOpen = false;
    }
  }}
/>

{#snippet menuItems()}
  {#if menuMode === 'context' && contextTargets.length > 1}
    <p class="px-2.5 py-1 text-[11px] font-medium text-zinc-400 tabular-nums">
      已选 {contextTargets.length} 项
    </p>
    <button
      type="button"
      role="menuitem"
      onclick={(event) => handleOpenOrganizer(event, 'album')}
      class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
    >
      <Icon icon={mdiFolderPlusOutline} size="0.9rem" class="text-zinc-200" aria-hidden />
      <span>加入收藏夹</span>
    </button>
    <button
      type="button"
      role="menuitem"
      onclick={(event) => handleOpenOrganizer(event, 'author')}
      class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
    >
      <Icon icon={mdiAccountEditOutline} size="0.9rem" class="text-zinc-300" aria-hidden />
      <span>设置作者</span>
    </button>
    <div class="my-1 border-t border-white/8"></div>
    <button
      type="button"
      role="menuitem"
      onclick={(event) => handleOpenOrganizer(event, 'remove')}
      class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/15"
    >
      <Icon icon={mdiTrashCanOutline} size="0.9rem" aria-hidden />
      <span>移除作品</span>
    </button>
  {:else}
    <button
      type="button"
      role="menuitem"
      onclick={(event) => {
        event.stopPropagation();
        menuOpen = false;
        void hub.setSaved(clip, !isSaved);
      }}
      class={[
        'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
        isSaved ? 'bg-white text-zinc-950' : 'text-zinc-200 hover:bg-white/10',
      ]}
    >
      <svg
        class={['size-3.5', isSaved ? 'text-zinc-950' : 'text-zinc-300']}
        viewBox="0 0 24 24"
        fill={isSaved ? 'currentColor' : 'none'}
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <path stroke-linecap="round" stroke-linejoin="round" d="M6 4.5h12a1 1 0 0 1 1 1v15l-7-4-7 4v-15a1 1 0 0 1 1-1Z" />
      </svg>
      <span>{isSaved ? '已默认收藏' : '加入默认收藏'}</span>
    </button>

    <button
      type="button"
      role="menuitem"
      onclick={(event) => handleOpenOrganizer(event, 'album')}
      class={[
        'mt-0.5 flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
        albumCount > 0 ? 'bg-white/12 text-white hover:bg-white/16' : 'text-zinc-200 hover:bg-white/10',
      ]}
    >
      <span class="flex items-center gap-2">
        <Icon icon={mdiFolderPlusOutline} size="0.9rem" class="text-zinc-200" aria-hidden />
        <span>加入收藏夹</span>
      </span>
      {#if albumCount > 0}
        <span class="rounded-full bg-white px-1.5 text-[10px]/4 font-semibold text-zinc-950 tabular-nums">
          {albumCount}
        </span>
      {/if}
    </button>

    <button
      type="button"
      role="menuitem"
      onclick={(event) => handleOpenOrganizer(event, 'author')}
      class="mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
    >
      <Icon icon={mdiAccountEditOutline} size="0.9rem" class="text-zinc-300" aria-hidden />
      <span>设置作者</span>
    </button>

    <div class="my-1 border-t border-white/8"></div>

    <button
      type="button"
      role="menuitem"
      onclick={(event) => {
        event.stopPropagation();
        menuOpen = false;
        coverPickerOpen = true;
      }}
      class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
    >
      <svg class="size-3.5 text-zinc-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
        <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
        <circle cx="8.5" cy="9.5" r="1.5" fill="currentColor" stroke="none" />
        <path stroke-linecap="round" stroke-linejoin="round" d="m6 17 4.2-4.2a1 1 0 0 1 1.4 0l2.4 2.4 2-2a1 1 0 0 1 1.4 0L20.5 16" />
      </svg>
      <span>{hasCustomCover ? '更换封面' : '添加封面'}</span>
    </button>

    {#if hasCustomCover}
      <button
        type="button"
        role="menuitem"
        onclick={(event) => {
          event.stopPropagation();
          menuOpen = false;
          artwork.clearCover(clip.id);
        }}
        class="mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/10 hover:text-white"
      >
        <Icon icon={mdiCloseCircleOutline} size="0.9rem" class="text-zinc-400" aria-hidden />
        <span>清除封面</span>
      </button>
    {/if}

    {#if canRemove && onRemove}
      <div class="my-1 border-t border-white/8"></div>
      <button
        type="button"
        role="menuitem"
        onclick={(event) => {
          event.stopPropagation();
          menuOpen = false;
          onRemove(clip);
        }}
        class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10"
      >
        <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path stroke-linecap="round" d="M5 12h14" />
        </svg>
        <span>{removeLabel}</span>
      </button>
    {/if}

    <button
      type="button"
      role="menuitem"
      onclick={(event) => handleOpenOrganizer(event, 'remove')}
      class="mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/15"
    >
      <Icon icon={mdiTrashCanOutline} size="0.9rem" aria-hidden />
      <span>移除作品</span>
    </button>
  {/if}
{/snippet}

<article
  bind:this={cardElement}
  oncontextmenu={handleCardContextMenu}
  class="group relative flex min-w-0 flex-col"
>
  <button
    type="button"
    onclick={handlePrimaryClick}
    aria-label={selectable ? (selected ? `取消选择 ${displayTitle}` : `选择 ${displayTitle}`) : `播放 ${displayTitle}`}
    aria-pressed={selectable ? selected : undefined}
    class={[
      'relative block aspect-video w-full overflow-hidden rounded-lg bg-zinc-900 text-left ring-1 transition duration-200 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none',
      selected ? 'ring-2 ring-white' : 'ring-white/10 group-hover:ring-white/45',
    ]}
  >
    {#if showCover}
      <img
        src={coverSrc}
        alt={displayTitle}
        loading="lazy"
        decoding="async"
        onerror={() => {
          coverFailed = true;
        }}
        class="size-full object-cover transition duration-300 group-hover:scale-[1.03]"
      />
    {:else}
      <div class="flex size-full items-center justify-center bg-linear-to-br from-zinc-800 via-zinc-900 to-zinc-950 p-2.5 text-center">
        <span class={['line-clamp-2 font-semibold text-white/90', dense ? 'text-[11px]/snug' : 'text-xs/snug']}>
          {displayTitle}
        </span>
      </div>
    {/if}

    <div
      class="pointer-events-none absolute inset-0 bg-linear-to-t from-black/70 via-transparent to-black/15 opacity-75 transition-opacity group-hover:opacity-95"
    ></div>

    {#if !selectable}
      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100"
      >
        <span
          class={[
            'flex items-center justify-center rounded-full bg-black/65 text-white shadow-lg backdrop-blur-xs',
            dense ? 'size-8' : 'size-9',
          ]}
        >
          <Icon icon={mdiPlay} size={dense ? '1rem' : '1.15rem'} aria-hidden />
        </span>
      </span>

      {#if slideCount > 0}
        <span
          class="pointer-events-none absolute top-1.5 left-1.5 inline-flex items-center gap-0.5 rounded bg-black/68 px-1.5 py-0.5 text-[10px]/3.5 font-medium text-white tabular-nums backdrop-blur-xs"
        >
          <Icon icon={mdiImageMultipleOutline} size="0.72rem" aria-hidden />
          <span>{slideCount}</span>
        </span>
      {/if}
    {:else}
      <span
        class={[
          'absolute top-2 left-2 flex size-5 items-center justify-center rounded-md border transition',
          selected ? 'border-white bg-white text-zinc-950 shadow' : 'border-white/70 bg-black/55 text-transparent',
        ]}
      >
        <Icon icon={mdiCheck} size="0.85rem" aria-hidden />
      </span>
    {/if}

    {#if display.duration && totalDuration > 0}
      <span
        class={[
          'pointer-events-none absolute right-1.5 rounded bg-black/78 px-1.5 py-0.5 font-medium text-white tabular-nums',
          dense ? 'text-[10px]/3.5' : 'text-[11px]/3.5',
          display.progress && progressPercent > 0 ? 'bottom-2' : 'bottom-1.5',
        ]}
      >
        {durationLabel}
      </span>
    {/if}

    {#if display.progress && progressPercent > 0}
      <div class="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-white/20">
        <div class="h-full bg-white" style:width={`${progressPercent}%`}></div>
      </div>
    {/if}
  </button>

  <div class={['flex items-start justify-between gap-1', dense ? 'mt-1.5' : 'mt-2']}>
    <div class="min-w-0 flex-1">
      <button
        type="button"
        onclick={handlePrimaryClick}
        class={[
          'line-clamp-2 w-full text-left font-medium text-zinc-100 transition-colors hover:text-white focus-visible:text-white focus-visible:outline-none',
          dense ? 'text-xs/snug' : 'text-[13px]/snug',
        ]}
      >
        {displayTitle}
      </button>

      {#if showAuthor || dateLabel}
        <div
          class={[
            'flex min-w-0 items-center gap-1 text-zinc-400',
            dense ? 'mt-0.5 text-[10.5px]' : 'mt-1 text-[11px]',
          ]}
        >
          {#if showAuthor}
            {#if showAvatarImage}
              <img
                src={authorAvatarUrl}
                alt={displayAuthor}
                loading="lazy"
                onerror={() => {
                  avatarFailedUrl = authorAvatarUrl;
                }}
                class="size-4 shrink-0 rounded-full bg-zinc-800 object-cover ring-1 ring-white/15"
              />
            {:else if showAvatarInitial}
              <span
                aria-hidden="true"
                class="flex size-4 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-[9px] font-semibold text-zinc-200 ring-1 ring-white/15"
              >
                {authorInitial}
              </span>
            {/if}
            {#if resolvedAuthor}
              <button
                type="button"
                onclick={handleOpenAuthor}
                class="min-w-0 truncate transition-colors hover:text-white focus-visible:outline-none"
              >
                {displayAuthor}
              </button>
            {:else}
              <span class="min-w-0 truncate text-zinc-500">{displayAuthor}</span>
            {/if}
          {/if}
          {#if dateLabel}
            {#if showAuthor}
              <span aria-hidden="true" class="shrink-0 text-zinc-600">·</span>
            {/if}
            <span class="shrink-0 text-zinc-500 tabular-nums">{dateLabel}</span>
          {/if}
        </div>
      {/if}
    </div>

    {#if !selectable}
      <div bind:this={menuContainer} class="relative shrink-0">
        <button
          type="button"
          aria-label="更多操作"
          aria-expanded={menuOpen && menuMode === 'button'}
          aria-haspopup="menu"
          onclick={(event) => {
            event.stopPropagation();
            if (menuOpen && menuMode === 'button') {
              menuOpen = false;
            } else {
              menuMode = 'button';
              menuOpen = true;
            }
          }}
          class={[
            'flex size-6 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white',
            menuOpen && menuMode === 'button'
              ? 'bg-white/10 text-white opacity-100'
              : 'opacity-85 sm:opacity-0 sm:group-hover:opacity-100',
          ]}
        >
          <Icon icon={mdiDotsVertical} size="0.95rem" aria-hidden />
        </button>

        {#if menuOpen && menuMode === 'button'}
          <div
            role="menu"
            tabindex="-1"
            aria-label="作品操作"
            class="absolute right-0 bottom-full z-30 mb-1.5 w-46 rounded-xl border border-white/12 bg-[#16171b]/98 p-1.5 shadow-[0_14px_36px_rgba(0,0,0,0.8)] backdrop-blur-xl"
          >
            {@render menuItems()}
          </div>
        {/if}
      </div>
    {/if}
  </div>
</article>

{#if menuOpen && menuMode === 'context'}
  <div
    {@attach portalToBody}
    bind:this={menuElement}
    role="menu"
    tabindex="-1"
    aria-label="作品右键菜单"
    oncontextmenu={(event) => event.preventDefault()}
    style:left={`${contextPos.x}px`}
    style:top={`${contextPos.y}px`}
    class="fixed z-50 w-48 rounded-xl border border-white/12 bg-[#16171b]/98 p-1.5 shadow-[0_14px_36px_rgba(0,0,0,0.85)] backdrop-blur-xl"
  >
    {@render menuItems()}
  </div>
{/if}

{#if coverPickerOpen}
  <CoverFrameModal
    open={coverPickerOpen}
    targetId={clip.id}
    {clip}
    initialTime={historyEntry?.time ?? 0}
    {hasCustomCover}
    onClose={() => (coverPickerOpen = false)}
  />
{/if}
