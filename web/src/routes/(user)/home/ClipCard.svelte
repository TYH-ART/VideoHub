<script lang="ts" module>
  import type { AssetResponseDto } from '@immich/sdk';
  import type { Clip } from './model.svelte.ts';

  let closeActiveClipMenu: (() => void) | null = null;

  export interface VideoHubSlide {
    image: string;
    video?: string;
  }

  export interface AssetVideoHubMeta {
    liked?: boolean;
    bookmarked?: boolean;
    path?: string;
    likes?: number | null;
    collects?: number | null;
    published?: string;
    link?: string;
    hasCover?: boolean;
    width?: number;
    height?: number;
    caption?: string;
    kind?: string;
    slides?: VideoHubSlide[];
    soundtrack?: string;
  }

  const COVER_GRADIENTS = [
    'radial-gradient(circle at 18% 20%, rgba(255, 255, 255, 0.14), transparent 55%), radial-gradient(circle at 82% 82%, rgba(113, 113, 122, 0.28), transparent 58%), linear-gradient(135deg, #18181b 0%, #27272a 52%, #09090b 100%)',
    'radial-gradient(circle at 22% 18%, rgba(228, 228, 231, 0.13), transparent 55%), radial-gradient(circle at 84% 78%, rgba(82, 82, 91, 0.34), transparent 58%), linear-gradient(135deg, #141417 0%, #202026 52%, #0a0a0c 100%)',
    'radial-gradient(circle at 16% 24%, rgba(212, 212, 216, 0.14), transparent 54%), radial-gradient(circle at 80% 80%, rgba(63, 63, 70, 0.36), transparent 58%), linear-gradient(135deg, #16161a 0%, #232329 52%, #0b0b0e 100%)',
    'radial-gradient(circle at 20% 22%, rgba(244, 244, 245, 0.12), transparent 52%), radial-gradient(circle at 82% 78%, rgba(100, 116, 139, 0.26), transparent 58%), linear-gradient(135deg, #15171b 0%, #20242b 52%, #0a0b0e 100%)',
    'radial-gradient(circle at 24% 20%, rgba(161, 161, 170, 0.18), transparent 55%), radial-gradient(circle at 80% 80%, rgba(63, 63, 70, 0.32), transparent 58%), linear-gradient(135deg, #17171a 0%, #25252b 52%, #09090b 100%)',
    'radial-gradient(circle at 18% 22%, rgba(212, 212, 216, 0.15), transparent 54%), radial-gradient(circle at 84% 78%, rgba(82, 82, 91, 0.3), transparent 58%), linear-gradient(135deg, #18181c 0%, #26262c 52%, #0b0b0d 100%)',
  ];

  export function readVideoHubMeta(asset: AssetResponseDto | undefined): AssetVideoHubMeta | undefined {
    if (!asset) {
      return undefined;
    }
    return (asset as AssetResponseDto & { videohub?: AssetVideoHubMeta | null }).videohub ?? undefined;
  }

  export function getClipSlideCount(clip: Clip): number {
    const slides = readVideoHubMeta(clip.asset)?.slides;
    return Array.isArray(slides) ? slides.length : 0;
  }

  export function isSlideshowClip(clip: Clip): boolean {
    const meta = readVideoHubMeta(clip.asset);
    return meta?.kind === 'slideshow' || getClipSlideCount(clip) > 0;
  }

  export function getClipCoverUrl(clip: Clip): string {
    const meta = readVideoHubMeta(clip.asset);
    if (meta?.hasCover === false) {
      return '';
    }
    const primary = clip.cover.trim();
    if (primary) {
      return primary;
    }
    const firstSlide = meta?.slides?.[0]?.image?.trim();
    return firstSlide || '';
  }

  export function hasClipCover(clip: Clip): boolean {
    return Boolean(getClipCoverUrl(clip));
  }

  function hashSeed(text: string): number {
    let hash = 0;
    for (let index = 0; index < text.length; index++) {
      hash = (hash * 31 + (text.codePointAt(index) ?? 0)) % 9973;
    }
    return Math.abs(hash);
  }

  export function getClipGradientStyle(clip: Clip): string {
    const seed = `${clip.id}:${clip.author}:${clip.title}`;
    return COVER_GRADIENTS[hashSeed(seed) % COVER_GRADIENTS.length];
  }

  function firstGrapheme(text: string, fallback: string): string {
    const trimmed = text.trim();
    if (!trimmed) {
      return fallback;
    }
    const first = Array.from(trimmed)[0];
    return first ? first.toUpperCase() : fallback;
  }

  export function getClipInitials(clip: Clip): { titleInitial: string; authorInitial: string } {
    return {
      titleInitial: firstGrapheme(clip.title, '影'),
      authorInitial: firstGrapheme(clip.author, ''),
    };
  }
</script>

<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiAccountEditOutline,
    mdiAccountOutline,
    mdiBookmark,
    mdiBookmarkOutline,
    mdiCheck,
    mdiCloseCircleOutline,
    mdiDeleteOutline,
    mdiDotsVertical,
    mdiFolderPlusOutline,
    mdiHeart,
    mdiHeartOutline,
    mdiImageAlbum,
    mdiImageMultipleOutline,
    mdiImageOutline,
    mdiPin,
    mdiPinOffOutline,
    mdiPinOutline,
    mdiPlay,
    mdiRefresh,
    mdiStar,
    mdiStarOutline,
  } from '@mdi/js';
  import CoverFrameModal from './CoverFrameModal.svelte';
  import FolderPicker from './FolderPicker.svelte';
  import { artwork } from './artwork.svelte.ts';
  import { display } from './display.svelte.ts';
  import { folders } from './folders.svelte.ts';
  import type { HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
    clip: Clip;
    compact?: boolean;
    portrait?: boolean;
  }

  interface MenuPlacement {
    left: number;
    top?: number;
    bottom?: number;
  }

  let { hub, clip, compact = false, portrait = false }: Props = $props();

  let menuOpen = $state(false);
  let menuPlacement = $state<MenuPlacement>({ left: 8, top: 8 });
  let folderPickerOpen = $state(false);
  let coverPickerOpen = $state(false);
  let coverFailed = $state(false);
  let avatarFailed = $state(false);
  let saving = $state(false);
  let menuElement = $state<HTMLDivElement | undefined>(undefined);
  let triggerElement = $state<HTMLButtonElement | undefined>(undefined);

  const AVATAR_TONES = [
    'from-zinc-600/90 to-zinc-800/95 text-zinc-100',
    'from-neutral-600/90 to-neutral-800/95 text-neutral-100',
    'from-stone-600/90 to-stone-800/95 text-stone-100',
    'from-slate-600/90 to-slate-800/95 text-slate-100',
  ];

  $effect(() => {
    void clip.id;
    closeSelfMenu();
    folderPickerOpen = false;
    coverPickerOpen = false;
  });

  $effect(() => {
    return () => {
      if (closeActiveClipMenu === closeSelfMenu) {
        closeActiveClipMenu = null;
      }
    };
  });

  function formatDuration(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return '';
    }
    const total = Math.floor(seconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const pad = (value: number) => String(value).padStart(2, '0');
    if (hours > 0) {
      return `${hours}:${pad(minutes)}:${pad(secs)}`;
    }
    return `${pad(minutes)}:${pad(secs)}`;
  }

  function getAvatarInitial(author: string): string {
    const trimmed = author.trim();
    if (!trimmed) {
      return '视';
    }
    return Array.from(trimmed)[0]?.toUpperCase() ?? '视';
  }

  function getAvatarTone(author: string): string {
    let hash = 0;
    for (let index = 0; index < author.length; index++) {
      hash = (hash * 31 + (author.codePointAt(index) ?? 0)) % 997;
    }
    return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
  }

  const isHidden = $derived(organizer.hidden(clip.id));
  const authorOverride = $derived(organizer.author(clip.id).trim());
  const authorName = $derived(authorOverride || clip.author.trim());
  const displayAuthor = $derived(authorName || '未知作者');
  const displayTitle = $derived(clip.title.trim() || '未命名视频');
  const customCoverUrl = $derived(artwork.cover(clip.id).trim());
  const hasCustomCover = $derived(Boolean(customCoverUrl));
  const fallbackCoverUrl = $derived(getClipCoverUrl(clip));
  const coverUrl = $derived(customCoverUrl || fallbackCoverUrl);
  const showCoverImage = $derived(Boolean(coverUrl) && !coverFailed);
  const customAvatarUrl = $derived(authorName ? artwork.avatar(authorName).trim() : '');
  const hasRealAvatar = $derived(Boolean(customAvatarUrl) && !avatarFailed);
  const avatarMode = $derived(display.avatarMode);
  const showAuthor = $derived(display.author);
  const showRealAvatar = $derived(showAuthor && avatarMode !== 'none' && hasRealAvatar);
  const showFallbackAvatar = $derived(showAuthor && avatarMode === 'all' && !hasRealAvatar);
  const showAvatarSlot = $derived(showRealAvatar || showFallbackAvatar);
  const coverGradient = $derived(getClipGradientStyle(clip));
  const coverInitials = $derived(getClipInitials(clip));
  const coverAuthorInitial = $derived(
    authorName ? (Array.from(authorName)[0]?.toUpperCase() ?? '') : coverInitials.authorInitial,
  );
  const slideCount = $derived(getClipSlideCount(clip));
  const isSlideshow = $derived(isSlideshowClip(clip));
  const historyEntry = $derived(hub.history[clip.id]);
  const totalDuration = $derived(clip.duration > 0 ? clip.duration : (historyEntry?.duration ?? 0));
  const durationLabel = $derived(formatDuration(totalDuration));
  const progressPercent = $derived.by(() => {
    if (!historyEntry || historyEntry.time <= 0 || totalDuration <= 0) {
      return 0;
    }
    return Math.min(100, Math.max(4, Math.round((historyEntry.time / totalDuration) * 100)));
  });
  const publishedLabel = $derived(display.date ? display.published(clip).trim() : '');
  const showDuration = $derived(display.duration && Boolean(durationLabel));
  const showProgress = $derived(display.progress && progressPercent > 0);
  const preferenceLevel = $derived(hub.preference(clip));
  const isSaved = $derived(hub.saved(clip));
  const clipFolderCount = $derived(folders.items.filter((folder) => folder.ids.includes(clip.id)).length);
  const isPinned = $derived(
    Boolean(authorName && (hub.pinned.includes(authorName) || hub.pinned.includes(clip.author))),
  );
  const avatarInitial = $derived(getAvatarInitial(displayAuthor));
  const avatarTone = $derived(getAvatarTone(displayAuthor));

  $effect(() => {
    void coverUrl;
    coverFailed = false;
  });

  $effect(() => {
    void customAvatarUrl;
    avatarFailed = false;
  });

  function portalToBody(node: HTMLElement) {
    document.body.append(node);
    return () => {
      node.remove();
    };
  }

  function closeSelfMenu() {
    menuOpen = false;
    if (closeActiveClipMenu === closeSelfMenu) {
      closeActiveClipMenu = null;
    }
  }

  function openSelfMenu(placement: MenuPlacement) {
    if (closeActiveClipMenu && closeActiveClipMenu !== closeSelfMenu) {
      closeActiveClipMenu();
    }
    closeActiveClipMenu = closeSelfMenu;
    menuPlacement = placement;
    menuOpen = true;
  }

  function computePlacement(anchorX: number, anchorY: number, alignRightEdge = false): MenuPlacement {
    const menuWidth = 208;
    const minBelowSpace = 320;
    const viewportWidth = globalThis.innerWidth || 1024;
    const viewportHeight = globalThis.innerHeight || 768;
    const rawLeft = alignRightEdge ? anchorX - menuWidth : anchorX;
    const left = Math.max(8, Math.min(rawLeft, viewportWidth - menuWidth - 8));
    const spaceBelow = viewportHeight - anchorY - 12;
    if (spaceBelow >= minBelowSpace || spaceBelow >= anchorY) {
      return { left, top: Math.max(8, Math.min(anchorY, viewportHeight - 160)) };
    }
    return { left, bottom: Math.max(8, viewportHeight - anchorY) };
  }

  function bindContextMenu(node: HTMLElement) {
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      openSelfMenu(computePlacement(event.clientX, event.clientY + 4, false));
    };
    node.addEventListener('contextmenu', onContextMenu);
    return () => {
      node.removeEventListener('contextmenu', onContextMenu);
    };
  }

  function handleWindowClick(event: MouseEvent) {
    if (!menuOpen) {
      return;
    }
    const target = event.target as Node | null;
    if (target && (menuElement?.contains(target) || triggerElement?.contains(target))) {
      return;
    }
    closeSelfMenu();
  }

  function handleWindowContextMenu(event: MouseEvent) {
    if (!menuOpen) {
      return;
    }
    const target = event.target as Node | null;
    if (target && menuElement?.contains(target)) {
      return;
    }
    closeSelfMenu();
  }

  function handleWindowKeydown(event: KeyboardEvent) {
    if (menuOpen && event.key === 'Escape') {
      closeSelfMenu();
    }
  }

  function handleToggleMenu(event: MouseEvent) {
    event.stopPropagation();
    if (menuOpen) {
      closeSelfMenu();
      return;
    }
    const button = event.currentTarget as HTMLButtonElement | null;
    if (button) {
      const rect = button.getBoundingClientRect();
      const viewportHeight = globalThis.innerHeight || 768;
      const preferBelow = viewportHeight - rect.bottom >= 320 || viewportHeight - rect.bottom >= rect.top;
      openSelfMenu(computePlacement(rect.right, preferBelow ? rect.bottom + 6 : rect.top - 6, true));
      return;
    }
    openSelfMenu(menuPlacement);
  }

  function handleSelectPreference(event: MouseEvent, level: number) {
    event.stopPropagation();
    const targetLevel = level > 0 && preferenceLevel === level ? 0 : level;
    void hub.setPreference(clip, targetLevel);
    closeSelfMenu();
  }

  async function handleToggleSaved(event: MouseEvent) {
    event.stopPropagation();
    if (saving) {
      return;
    }
    saving = true;
    closeSelfMenu();
    try {
      await hub.setSaved(clip, !isSaved);
    } finally {
      saving = false;
    }
  }

  function handleTogglePin(event: MouseEvent) {
    event.stopPropagation();
    if (!authorName) {
      return;
    }
    void hub.togglePin(authorName);
    closeSelfMenu();
  }

  function handleOpenAuthor(event: MouseEvent) {
    event.stopPropagation();
    if (!authorName) {
      return;
    }
    closeSelfMenu();
    hub.navigate('author', undefined, authorName);
  }

  function handleOpenFolderPicker(event: MouseEvent) {
    event.stopPropagation();
    closeSelfMenu();
    folderPickerOpen = true;
  }

  function handleEditCover(event: MouseEvent) {
    event.stopPropagation();
    closeSelfMenu();
    coverPickerOpen = true;
  }

  function handleClearCover(event: MouseEvent) {
    event.stopPropagation();
    closeSelfMenu();
    void artwork.clearCover(clip.id);
  }

  function handleOpenOrganizer(event: MouseEvent, action: 'author' | 'remove' | 'album') {
    event.stopPropagation();
    closeSelfMenu();
    organizer.open([clip], action);
  }
</script>

<svelte:window
  onclick={handleWindowClick}
  oncontextmenu={handleWindowContextMenu}
  onkeydown={handleWindowKeydown}
/>

{#if !isHidden}
  {#if menuOpen}
    <div
      bind:this={menuElement}
      {@attach portalToBody}
      role="menu"
      aria-label="视频操作菜单"
      style:left={`${menuPlacement.left}px`}
      style:top={menuPlacement.top === undefined ? undefined : `${menuPlacement.top}px`}
      style:bottom={menuPlacement.bottom === undefined ? undefined : `${menuPlacement.bottom}px`}
      class="immich-scrollbar fixed z-50 max-h-[min(78dvh,30rem)] w-52 overflow-y-auto rounded-xl border border-white/14 bg-zinc-900/96 p-1.5 shadow-[0_16px_42px_rgba(0,0,0,0.84)] backdrop-blur-xl"
    >
      <p class="px-2.5 py-1 text-[11px] font-medium text-zinc-500">本地点赞</p>
      <button
        type="button"
        role="menuitem"
        onclick={(event) => handleSelectPreference(event, 1)}
        class={[
          'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
          preferenceLevel === 1 ? 'bg-white text-zinc-950' : 'text-zinc-200 hover:bg-white/8',
        ]}
      >
        <span class="flex items-center gap-2">
          <Icon
            icon={preferenceLevel === 1 ? mdiHeart : mdiHeartOutline}
            size="0.95rem"
            class={preferenceLevel === 1 ? 'text-zinc-950' : 'text-rose-400'}
            aria-hidden
          />
          <span>点赞</span>
        </span>
        {#if preferenceLevel === 1}
          <Icon icon={mdiCheck} size="0.9rem" aria-hidden />
        {/if}
      </button>

      <button
        type="button"
        role="menuitem"
        onclick={(event) => handleSelectPreference(event, 2)}
        class={[
          'mt-0.5 flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
          preferenceLevel === 2 ? 'bg-white text-zinc-950' : 'text-zinc-200 hover:bg-white/8',
        ]}
      >
        <span class="flex items-center gap-2">
          <Icon
            icon={preferenceLevel === 2 ? mdiStar : mdiStarOutline}
            size="0.95rem"
            class={preferenceLevel === 2 ? 'text-zinc-950' : 'text-amber-400'}
            aria-hidden
          />
          <span>特别喜欢</span>
        </span>
        {#if preferenceLevel === 2}
          <Icon icon={mdiCheck} size="0.9rem" aria-hidden />
        {/if}
      </button>

      {#if preferenceLevel > 0}
        <button
          type="button"
          role="menuitem"
          onclick={(event) => handleSelectPreference(event, 0)}
          class="mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition hover:bg-white/8 hover:text-zinc-200"
        >
          <Icon icon={mdiCloseCircleOutline} size="0.95rem" aria-hidden />
          <span>取消点赞</span>
        </button>
      {/if}

      <div class="my-1 border-t border-white/8"></div>
      <p class="px-2.5 py-1 text-[11px] font-medium text-zinc-500">收藏与分组</p>
      <button
        type="button"
        role="menuitem"
        disabled={saving}
        onclick={(event) => void handleToggleSaved(event)}
        class={[
          'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-60',
          isSaved ? 'bg-white text-zinc-950' : 'text-zinc-200 hover:bg-white/8',
        ]}
      >
        <span class="flex items-center gap-2">
          <Icon
            icon={isSaved ? mdiBookmark : mdiBookmarkOutline}
            size="0.95rem"
            class={isSaved ? 'text-zinc-950' : 'text-zinc-300'}
            aria-hidden
          />
          <span>{isSaved ? '移出默认收藏' : '加入默认收藏'}</span>
        </span>
        {#if isSaved}
          <Icon icon={mdiCheck} size="0.9rem" aria-hidden />
        {/if}
      </button>

      <button
        type="button"
        role="menuitem"
        onclick={handleOpenFolderPicker}
        class={[
          'mt-0.5 flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
          clipFolderCount > 0 ? 'bg-white/14 text-white' : 'text-zinc-200 hover:bg-white/8',
        ]}
      >
        <span class="flex items-center gap-2">
          <Icon icon={mdiFolderPlusOutline} size="0.95rem" aria-hidden />
          <span>添加到分组</span>
        </span>
        {#if clipFolderCount > 0}
          <span class="rounded-full bg-white px-1.5 text-[10px]/4 font-semibold text-zinc-950 tabular-nums">
            {clipFolderCount}
          </span>
        {/if}
      </button>

      <div class="my-1 border-t border-white/8"></div>
      <p class="px-2.5 py-1 text-[11px] font-medium text-zinc-500">整理与管理</p>
      <button
        type="button"
        role="menuitem"
        onclick={handleEditCover}
        class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/8"
      >
        <Icon icon={mdiImageOutline} size="0.95rem" aria-hidden />
        <span>{hasCustomCover ? '更换封面' : '添加封面'}</span>
      </button>

      {#if hasCustomCover}
        <button
          type="button"
          role="menuitem"
          onclick={handleClearCover}
          class="mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/8 hover:text-white"
        >
          <Icon icon={mdiRefresh} size="0.95rem" aria-hidden />
          <span>恢复默认封面</span>
        </button>
      {/if}

      <button
        type="button"
        role="menuitem"
        onclick={(event) => handleOpenOrganizer(event, 'author')}
        class="mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/8"
      >
        <Icon icon={mdiAccountEditOutline} size="0.95rem" aria-hidden />
        <span>设置作者</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onclick={(event) => handleOpenOrganizer(event, 'album')}
        class="mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/8"
      >
        <Icon icon={mdiImageAlbum} size="0.95rem" aria-hidden />
        <span>加入收藏夹</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onclick={(event) => handleOpenOrganizer(event, 'remove')}
        class="mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/14"
      >
        <Icon icon={mdiDeleteOutline} size="0.95rem" aria-hidden />
        <span>移除作品</span>
      </button>

      {#if authorName}
        <div class="my-1 border-t border-white/8"></div>
        <button
          type="button"
          role="menuitem"
          onclick={handleTogglePin}
          class={[
            'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
            isPinned ? 'bg-white text-zinc-950' : 'text-zinc-200 hover:bg-white/8',
          ]}
        >
          <Icon icon={isPinned ? mdiPinOffOutline : mdiPinOutline} size="0.95rem" aria-hidden />
          <span>{isPinned ? '取消置顶作者' : '置顶作者'}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          onclick={handleOpenAuthor}
          class="mt-0.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/8"
        >
          <Icon icon={mdiAccountOutline} size="0.95rem" aria-hidden />
          <span>查看作者</span>
        </button>
      {/if}
    </div>
  {/if}

  <article {@attach bindContextMenu} class="clip-card group relative flex min-w-0 flex-col">
    <button
      type="button"
      onclick={() => hub.play(clip)}
      aria-label={`播放 ${displayTitle}`}
      class={[
        'clip-thumb relative block w-full overflow-hidden rounded-xl bg-zinc-900 text-left ring-1 ring-white/8 transition duration-200 group-hover:ring-white/22 focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-none',
        portrait ? 'clip-thumb-portrait' : 'aspect-video',
      ]}
    >
      {#if showCoverImage}
        <img
          src={coverUrl}
          alt={displayTitle}
          loading="lazy"
          decoding="async"
          onerror={() => {
            coverFailed = true;
          }}
          class="clip-cover size-full object-cover"
        />
      {:else}
        <div
          class="clip-cover relative flex size-full flex-col items-center justify-center overflow-hidden px-3"
          style:background-image={coverGradient}
        >
          <div
            aria-hidden="true"
            class="pointer-events-none absolute -top-6 -right-6 size-24 rounded-full border border-white/8 bg-white/4"
          ></div>
          <div
            aria-hidden="true"
            class={[
              'flex items-center justify-center rounded-2xl border border-white/14 bg-white/8 font-bold tracking-tight text-white/90 shadow-lg backdrop-blur-xs',
              compact ? 'size-10 text-base' : portrait ? 'size-12 text-xl sm:size-14 sm:text-2xl' : 'size-11 text-lg sm:size-12 sm:text-xl',
            ]}
          >
            <span>{coverInitials.titleInitial}</span>
          </div>
          {#if !compact && coverAuthorInitial}
            <span
              aria-hidden="true"
              class="mt-2 inline-flex max-w-full items-center gap-1 rounded-full border border-white/12 bg-black/35 px-2 py-0.5 text-[11px] font-medium text-white/80 backdrop-blur-xs"
            >
              <span class="font-semibold text-white">{coverAuthorInitial}</span>
              {#if authorName}
                <span class="truncate">{authorName}</span>
              {/if}
            </span>
          {/if}
        </div>
      {/if}

      <div
        class="pointer-events-none absolute inset-0 bg-linear-to-t from-black/65 via-transparent to-black/15 opacity-60 transition-opacity duration-200 group-hover:opacity-90"
      ></div>

      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100"
      >
        <span
          class="flex size-10 items-center justify-center rounded-full border border-white/25 bg-black/55 text-white shadow-lg backdrop-blur-sm"
        >
          <Icon icon={mdiPlay} size="1.25rem" aria-hidden />
        </span>
      </span>

      {#if isSlideshow}
        <span
          title={slideCount > 0 ? `图文 · ${slideCount} 页` : '图文'}
          class="pointer-events-none absolute top-2 left-2 inline-flex items-center gap-1 rounded-md bg-black/72 px-1.5 py-0.5 text-[11px]/4 font-medium text-white tabular-nums backdrop-blur-xs"
        >
          <Icon icon={mdiImageMultipleOutline} size="0.8rem" aria-hidden />
          <span>{slideCount > 0 ? `${slideCount}图` : '图文'}</span>
        </span>
      {/if}

      {#if preferenceLevel > 0 || isSaved}
        <div class="pointer-events-none absolute top-2 right-2 flex items-center gap-1">
          {#if isSaved}
            <span
              title="默认收藏"
              class="flex size-6 items-center justify-center rounded-full bg-black/60 text-white shadow-md backdrop-blur-xs"
            >
              <Icon icon={mdiBookmark} size="0.88rem" aria-hidden />
            </span>
          {/if}
          {#if preferenceLevel === 2}
            <span
              title="特别喜欢"
              class="flex size-6 items-center justify-center rounded-full bg-black/60 text-amber-400 shadow-md backdrop-blur-xs"
            >
              <Icon icon={mdiStar} size="0.95rem" aria-hidden />
            </span>
          {:else if preferenceLevel === 1}
            <span
              title="点赞"
              class="flex size-6 items-center justify-center rounded-full bg-black/60 text-rose-400 shadow-md backdrop-blur-xs"
            >
              <Icon icon={mdiHeart} size="0.88rem" aria-hidden />
            </span>
          {/if}
        </div>
      {/if}

      {#if showDuration}
        <span
          class={[
            'pointer-events-none absolute right-2 rounded-md bg-black/78 px-1.5 py-0.5 text-[11px]/4 font-medium text-white tabular-nums backdrop-blur-xs',
            showProgress ? 'bottom-2.5' : 'bottom-2',
          ]}
        >
          {durationLabel}
        </span>
      {/if}

      {#if showProgress}
        <div class="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-white/20">
          <div class="h-full bg-white transition-[width] duration-300" style:width={`${progressPercent}%`}></div>
        </div>
      {/if}
    </button>

    {#if compact}
      <div class="mt-2 flex items-start justify-between gap-1.5">
        <div class="min-w-0 flex-1">
          <button
            type="button"
            onclick={() => hub.play(clip)}
            class="block w-full truncate text-left text-[13px]/snug font-medium text-zinc-100 transition-colors hover:text-white focus-visible:text-white focus-visible:outline-none"
          >
            {displayTitle}
          </button>

          {#if showAuthor || publishedLabel}
            <div class="mt-1 flex items-center gap-1.5 text-xs text-zinc-400">
              {#if showAuthor}
                {#if authorName}
                  <button
                    type="button"
                    onclick={handleOpenAuthor}
                    class="inline-flex min-w-0 items-center gap-1.5 text-left transition-colors hover:text-zinc-200 focus-visible:outline-none"
                  >
                    {#if showRealAvatar}
                      <span class="size-5 shrink-0 overflow-hidden rounded-full bg-zinc-800 ring-1 ring-white/14">
                        <img
                          src={customAvatarUrl}
                          alt={displayAuthor}
                          loading="lazy"
                          decoding="async"
                          onerror={() => {
                            avatarFailed = true;
                          }}
                          class="size-full object-cover"
                        />
                      </span>
                    {:else if showFallbackAvatar}
                      <span
                        aria-hidden="true"
                        class={`flex size-5 shrink-0 items-center justify-center rounded-full bg-linear-to-br text-[10px] font-semibold ring-1 ring-white/12 ${avatarTone}`}
                      >
                        {avatarInitial}
                      </span>
                    {/if}
                    <span class="truncate">{displayAuthor}</span>
                    {#if isPinned}
                      <Icon icon={mdiPin} size="0.72rem" class="shrink-0 text-zinc-200" aria-hidden />
                    {/if}
                  </button>
                {:else}
                  <span class="inline-flex min-w-0 items-center gap-1.5 text-zinc-500">
                    {#if showFallbackAvatar}
                      <span
                        aria-hidden="true"
                        class={`flex size-5 shrink-0 items-center justify-center rounded-full bg-linear-to-br text-[10px] font-semibold ring-1 ring-white/12 ${avatarTone}`}
                      >
                        {avatarInitial}
                      </span>
                    {/if}
                    <span class="truncate">{displayAuthor}</span>
                  </span>
                {/if}
              {/if}
              {#if showAuthor && publishedLabel}
                <span aria-hidden="true" class="shrink-0 text-zinc-600">·</span>
              {/if}
              {#if publishedLabel}
                <span class="shrink-0 text-[11px] text-zinc-500 tabular-nums">{publishedLabel}</span>
              {/if}
            </div>
          {/if}
        </div>

        <button
          bind:this={triggerElement}
          type="button"
          aria-label="更多操作"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onclick={handleToggleMenu}
          class={[
            'flex size-7 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white focus-visible:opacity-100 focus-visible:outline-none',
            menuOpen ? 'bg-white/10 text-white opacity-100' : 'opacity-80 sm:opacity-0 sm:group-hover:opacity-100',
          ]}
        >
          <Icon icon={mdiDotsVertical} size="1rem" aria-hidden />
        </button>
      </div>
    {:else}
      <div class="mt-2 flex items-start gap-2">
        {#if showAvatarSlot}
          {#if authorName}
            <button
              type="button"
              onclick={handleOpenAuthor}
              aria-label={`查看作者 ${displayAuthor}`}
              class={[
                'flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full ring-1 ring-white/12 transition hover:ring-white/35 focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-none sm:size-8',
                showRealAvatar ? 'bg-zinc-800' : `bg-linear-to-br text-[11px] font-semibold sm:text-xs ${avatarTone}`,
              ]}
            >
              {#if showRealAvatar}
                <img
                  src={customAvatarUrl}
                  alt={displayAuthor}
                  loading="lazy"
                  decoding="async"
                  onerror={() => {
                    avatarFailed = true;
                  }}
                  class="size-full object-cover"
                />
              {:else}
                {avatarInitial}
              {/if}
            </button>
          {:else if showFallbackAvatar}
            <span
              aria-hidden="true"
              class={`flex size-7 shrink-0 items-center justify-center rounded-full bg-linear-to-br text-[11px] font-semibold ring-1 ring-white/12 sm:size-8 sm:text-xs ${avatarTone}`}
            >
              {avatarInitial}
            </span>
          {/if}
        {/if}

        <div class="min-w-0 flex-1">
          <button
            type="button"
            onclick={() => hub.play(clip)}
            class="line-clamp-2 w-full text-left text-[13px]/snug font-medium text-zinc-100 transition-colors hover:text-white focus-visible:text-white focus-visible:outline-none sm:text-[13.5px]/snug"
          >
            {displayTitle}
          </button>

          {#if showAuthor || publishedLabel}
            <div class="mt-1 flex items-center gap-1.5 text-xs text-zinc-400">
              {#if showAuthor}
                {#if authorName}
                  <button
                    type="button"
                    onclick={handleOpenAuthor}
                    class="inline-flex min-w-0 items-center gap-1 truncate transition-colors hover:text-zinc-200 focus-visible:outline-none"
                  >
                    <span class="truncate">{displayAuthor}</span>
                    {#if isPinned}
                      <Icon icon={mdiPin} size="0.72rem" class="shrink-0 text-zinc-200" aria-hidden />
                    {/if}
                  </button>
                {:else}
                  <span class="truncate text-zinc-500">{displayAuthor}</span>
                {/if}
              {/if}
              {#if showAuthor && publishedLabel}
                <span aria-hidden="true" class="shrink-0 text-zinc-600">·</span>
              {/if}
              {#if publishedLabel}
                <span class="shrink-0 text-zinc-500 tabular-nums">{publishedLabel}</span>
              {/if}
            </div>
          {/if}
        </div>

        <button
          bind:this={triggerElement}
          type="button"
          aria-label="更多操作"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onclick={handleToggleMenu}
          class={[
            'flex size-7 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none',
            menuOpen ? 'bg-white/10 text-white' : '',
          ]}
        >
          <Icon icon={mdiDotsVertical} size="1rem" aria-hidden />
        </button>
      </div>
    {/if}
  </article>

  {#if folderPickerOpen}
    <FolderPicker open={folderPickerOpen} {clip} onClose={() => (folderPickerOpen = false)} />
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
{/if}

<style>
  .clip-thumb-portrait {
    aspect-ratio: 9 / 16;
  }

  .clip-cover {
    transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .clip-card:hover .clip-cover {
    transform: scale(1.03);
  }
</style>
