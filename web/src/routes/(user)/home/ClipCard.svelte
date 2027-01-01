<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiAccountOutline,
    mdiCheck,
    mdiCloseCircleOutline,
    mdiDotsVertical,
    mdiFilmstrip,
    mdiFolderPlusOutline,
    mdiHeart,
    mdiHeartOutline,
    mdiPin,
    mdiPinOffOutline,
    mdiPinOutline,
    mdiPlay,
    mdiStar,
    mdiStarOutline,
  } from '@mdi/js';
  import FolderPicker from './FolderPicker.svelte';
  import { folders } from './folders.svelte.ts';
  import type { Clip, HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
    clip: Clip;
    compact?: boolean;
    portrait?: boolean;
  }

  let { hub, clip, compact = false, portrait = false }: Props = $props();

  let menuOpen = $state(false);
  let folderPickerOpen = $state(false);
  let coverFailed = $state(false);
  let menuContainer = $state<HTMLDivElement | undefined>(undefined);

  const AVATAR_TONES = [
    'from-emerald-500/80 to-teal-700/80 text-emerald-50',
    'from-sky-500/80 to-blue-700/80 text-sky-50',
    'from-rose-500/80 to-pink-700/80 text-rose-50',
    'from-amber-500/80 to-orange-700/80 text-amber-50',
    'from-violet-500/80 to-purple-700/80 text-violet-50',
    'from-cyan-500/80 to-indigo-700/80 text-cyan-50',
  ];

  $effect(() => {
    void clip.cover;
    coverFailed = false;
  });

  $effect(() => {
    void clip.id;
    menuOpen = false;
    folderPickerOpen = false;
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

  function getSourceLabel(source: string): string {
    switch (source) {
      case 'bilibili': {
        return '哔哩哔哩';
      }
      case 'douyin': {
        return '抖音';
      }
      case 'youtube': {
        return 'YouTube';
      }
      default: {
        return '其他';
      }
    }
  }

  function getAvatarInitial(author: string): string {
    const trimmed = author.trim();
    if (!trimmed) {
      return '视';
    }
    return trimmed.slice(0, 1).toUpperCase();
  }

  function getAvatarTone(author: string): string {
    let hash = 0;
    for (let index = 0; index < author.length; index++) {
      hash = (hash * 31 + (author.codePointAt(index) ?? 0)) % 997;
    }
    return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
  }

  const authorName = $derived(clip.author.trim());
  const displayAuthor = $derived(authorName || '未知作者');
  const displayTitle = $derived(clip.title.trim() || '未命名视频');
  const historyEntry = $derived(hub.history[clip.id]);
  const totalDuration = $derived(clip.duration > 0 ? clip.duration : (historyEntry?.duration ?? 0));
  const durationLabel = $derived(formatDuration(totalDuration));
  const progressPercent = $derived.by(() => {
    if (!historyEntry || historyEntry.time <= 0 || totalDuration <= 0) {
      return 0;
    }
    return Math.min(100, Math.max(4, Math.round((historyEntry.time / totalDuration) * 100)));
  });
  const preferenceLevel = $derived(hub.preference(clip));
  const clipFolderCount = $derived(folders.items.filter((folder) => folder.ids.includes(clip.id)).length);
  const isPinned = $derived(
    Boolean(authorName && (hub.pinned.includes(clip.author) || hub.pinned.includes(authorName))),
  );
  const sourceLabel = $derived(getSourceLabel(clip.source));
  const avatarInitial = $derived(getAvatarInitial(displayAuthor));
  const avatarTone = $derived(getAvatarTone(displayAuthor));

  function handleWindowClick(event: MouseEvent) {
    if (!menuOpen) {
      return;
    }
    const target = event.target as Node | null;
    if (menuContainer && target && menuContainer.contains(target)) {
      return;
    }
    menuOpen = false;
  }

  function handleWindowKeydown(event: KeyboardEvent) {
    if (menuOpen && event.key === 'Escape') {
      menuOpen = false;
    }
  }

  function handleToggleMenu(event: MouseEvent) {
    event.stopPropagation();
    menuOpen = !menuOpen;
  }

  function handleSelectPreference(event: MouseEvent, level: number) {
    event.stopPropagation();
    const targetLevel = level > 0 && preferenceLevel === level ? 0 : level;
    void hub.setPreference(clip, targetLevel);
    menuOpen = false;
  }

  function handleTogglePin(event: MouseEvent) {
    event.stopPropagation();
    if (!authorName) {
      return;
    }
    void hub.togglePin(clip.author || authorName);
    menuOpen = false;
  }

  function handleOpenAuthor(event: MouseEvent) {
    event.stopPropagation();
    if (!authorName) {
      return;
    }
    menuOpen = false;
    hub.navigate('author', undefined, clip.author || authorName);
  }

  function handleOpenFolderPicker(event: MouseEvent) {
    event.stopPropagation();
    menuOpen = false;
    folderPickerOpen = true;
  }
</script>

<svelte:window onclick={handleWindowClick} onkeydown={handleWindowKeydown} />

{#snippet actionMenu()}
  {#if menuOpen}
    <div
      role="menu"
      aria-label="视频操作菜单"
      class="absolute right-0 bottom-full z-30 mb-1.5 w-48 rounded-xl border border-white/12 bg-zinc-900/96 p-1.5 shadow-[0_14px_38px_rgba(0,0,0,0.78)] backdrop-blur-xl"
    >
      <p class="px-2.5 py-1 text-[11px] font-medium text-zinc-500">喜好标记</p>
      <button
        type="button"
        role="menuitem"
        onclick={(event) => handleSelectPreference(event, 2)}
        class={[
          'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
          preferenceLevel === 2 ? 'bg-amber-400/14 text-amber-300' : 'text-zinc-200 hover:bg-white/8',
        ]}
      >
        <span class="flex items-center gap-2">
          <Icon
            icon={preferenceLevel === 2 ? mdiStar : mdiStarOutline}
            size="0.95rem"
            class="text-amber-400"
            aria-hidden
          />
          <span>特别喜欢</span>
        </span>
        {#if preferenceLevel === 2}
          <Icon icon={mdiCheck} size="0.9rem" aria-hidden />
        {/if}
      </button>

      <button
        type="button"
        role="menuitem"
        onclick={(event) => handleSelectPreference(event, 1)}
        class={[
          'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
          preferenceLevel === 1 ? 'bg-rose-400/14 text-rose-300' : 'text-zinc-200 hover:bg-white/8',
        ]}
      >
        <span class="flex items-center gap-2">
          <Icon
            icon={preferenceLevel === 1 ? mdiHeart : mdiHeartOutline}
            size="0.95rem"
            class="text-rose-400"
            aria-hidden
          />
          <span>喜欢</span>
        </span>
        {#if preferenceLevel === 1}
          <Icon icon={mdiCheck} size="0.9rem" aria-hidden />
        {/if}
      </button>

      {#if preferenceLevel > 0}
        <button
          type="button"
          role="menuitem"
          onclick={(event) => handleSelectPreference(event, 0)}
          class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-400 transition hover:bg-white/8 hover:text-zinc-200"
        >
          <Icon icon={mdiCloseCircleOutline} size="0.95rem" aria-hidden />
          <span>取消标记</span>
        </button>
      {/if}

      <div class="my-1 border-t border-white/8"></div>
      <button
        type="button"
        role="menuitem"
        onclick={handleOpenFolderPicker}
        class={[
          'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
          clipFolderCount > 0 ? 'bg-[#49deb2]/12 text-[#6ee7c3]' : 'text-zinc-200 hover:bg-white/8',
        ]}
      >
        <span class="flex items-center gap-2">
          <Icon icon={mdiFolderPlusOutline} size="0.95rem" aria-hidden />
          <span>添加到分组</span>
        </span>
        {#if clipFolderCount > 0}
          <span class="rounded-full bg-[#49deb2]/20 px-1.5 text-[10px]/4 font-semibold text-[#7ef2cf] tabular-nums">
            {clipFolderCount}
          </span>
        {/if}
      </button>

      {#if authorName}
        <div class="my-1 border-t border-white/8"></div>
        <button
          type="button"
          role="menuitem"
          onclick={handleTogglePin}
          class={[
            'flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
            isPinned ? 'bg-[#49deb2]/12 text-[#6ee7c3]' : 'text-zinc-200 hover:bg-white/8',
          ]}
        >
          <Icon icon={isPinned ? mdiPinOffOutline : mdiPinOutline} size="0.95rem" aria-hidden />
          <span>{isPinned ? '取消置顶作者' : '置顶作者'}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          onclick={handleOpenAuthor}
          class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/8"
        >
          <Icon icon={mdiAccountOutline} size="0.95rem" aria-hidden />
          <span>查看作者</span>
        </button>
      {/if}
    </div>
  {/if}
{/snippet}

<article class="clip-card group relative flex min-w-0 flex-col">
  <button
    type="button"
    onclick={() => hub.play(clip)}
    aria-label={`播放 ${displayTitle}`}
    class={[
      'clip-thumb relative block w-full overflow-hidden rounded-xl bg-zinc-900 text-left ring-1 ring-white/8 transition duration-200 group-hover:ring-white/18 focus-visible:ring-2 focus-visible:ring-[#49deb2] focus-visible:outline-none',
      portrait ? 'clip-thumb-portrait' : 'aspect-video',
    ]}
  >
    {#if clip.cover && !coverFailed}
      <img
        src={clip.cover}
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
        class="flex size-full flex-col items-center justify-center gap-1.5 bg-linear-to-br from-zinc-800 to-zinc-950 text-zinc-500"
      >
        <Icon icon={mdiFilmstrip} size={compact ? '1.5rem' : '2rem'} aria-hidden />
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

    {#if preferenceLevel === 2}
      <span
        title="特别喜欢"
        class="pointer-events-none absolute top-2 right-2 flex size-6 items-center justify-center rounded-full bg-black/45 text-amber-400 shadow-md backdrop-blur-xs"
      >
        <Icon icon={mdiStar} size="0.95rem" aria-hidden />
      </span>
    {:else if preferenceLevel === 1}
      <span
        title="喜欢"
        class="pointer-events-none absolute top-2 right-2 flex size-6 items-center justify-center rounded-full bg-black/45 text-rose-400 shadow-md backdrop-blur-xs"
      >
        <Icon icon={mdiHeart} size="0.9rem" aria-hidden />
      </span>
    {/if}

    {#if durationLabel}
      <span
        class={[
          'pointer-events-none absolute right-2 rounded-md bg-black/78 px-1.5 py-0.5 text-[11px]/4 font-medium text-white tabular-nums backdrop-blur-xs',
          progressPercent > 0 ? 'bottom-2.5' : 'bottom-2',
        ]}
      >
        {durationLabel}
      </span>
    {/if}

    {#if progressPercent > 0}
      <div class="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-white/20">
        <div class="h-full bg-[#49deb2] transition-[width] duration-300" style:width={`${progressPercent}%`}></div>
      </div>
    {/if}
  </button>

  {#if compact}
    <div class="mt-2 flex items-start justify-between gap-1.5">
      <div class="min-w-0 flex-1">
        <button
          type="button"
          onclick={() => hub.play(clip)}
          class="block w-full truncate text-left text-[13px]/snug font-medium text-zinc-100 transition-colors hover:text-white focus-visible:text-[#49deb2] focus-visible:outline-none"
        >
          {displayTitle}
        </button>

        <div class="mt-1 flex items-center gap-1.5">
          {#if authorName}
            <button
              type="button"
              onclick={handleOpenAuthor}
              class="inline-flex min-w-0 items-center gap-1.5 text-left text-xs text-zinc-400 transition-colors hover:text-zinc-200 focus-visible:outline-none"
            >
              <span
                aria-hidden="true"
                class={`flex size-5 shrink-0 items-center justify-center rounded-full bg-linear-to-br text-[10px] font-semibold ring-1 ring-white/12 ${avatarTone}`}
              >
                {avatarInitial}
              </span>
              <span class="truncate">{displayAuthor}</span>
              {#if isPinned}
                <Icon icon={mdiPin} size="0.72rem" class="shrink-0 text-[#49deb2]" aria-hidden />
              {/if}
            </button>
          {:else}
            <span class="inline-flex min-w-0 items-center gap-1.5 text-xs text-zinc-500">
              <span
                aria-hidden="true"
                class={`flex size-5 shrink-0 items-center justify-center rounded-full bg-linear-to-br text-[10px] font-semibold ring-1 ring-white/12 ${avatarTone}`}
              >
                {avatarInitial}
              </span>
              <span class="truncate">{displayAuthor}</span>
            </span>
          {/if}
        </div>
      </div>

      <div bind:this={menuContainer} class="relative shrink-0">
        <button
          type="button"
          aria-label="更多操作"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onclick={handleToggleMenu}
          class={[
            'flex size-7 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white focus-visible:opacity-100 focus-visible:outline-none',
            menuOpen ? 'bg-white/10 text-white opacity-100' : 'opacity-80 sm:opacity-0 sm:group-hover:opacity-100',
          ]}
        >
          <Icon icon={mdiDotsVertical} size="1rem" aria-hidden />
        </button>

        {@render actionMenu()}
      </div>
    </div>
  {:else}
    <div class="mt-2.5 flex items-start gap-2.5">
      {#if authorName}
        <button
          type="button"
          onclick={handleOpenAuthor}
          aria-label={`查看作者 ${displayAuthor}`}
          class={`flex size-8 shrink-0 items-center justify-center rounded-full bg-linear-to-br text-xs font-semibold ring-1 ring-white/12 transition hover:ring-white/35 focus-visible:ring-2 focus-visible:ring-[#49deb2] focus-visible:outline-none sm:size-9 ${avatarTone}`}
        >
          {avatarInitial}
        </button>
      {:else}
        <span
          aria-hidden="true"
          class={`flex size-8 shrink-0 items-center justify-center rounded-full bg-linear-to-br text-xs font-semibold ring-1 ring-white/12 sm:size-9 ${avatarTone}`}
        >
          {avatarInitial}
        </span>
      {/if}

      <div class="min-w-0 flex-1">
        <button
          type="button"
          onclick={() => hub.play(clip)}
          class="line-clamp-2 w-full text-left text-[13.5px]/snug font-medium text-zinc-100 transition-colors hover:text-white focus-visible:text-[#49deb2] focus-visible:outline-none sm:text-sm/snug"
        >
          {displayTitle}
        </button>

        <div class="mt-1 flex items-center gap-1.5 text-xs text-zinc-400">
          {#if authorName}
            <button
              type="button"
              onclick={handleOpenAuthor}
              class="inline-flex min-w-0 items-center gap-1 truncate transition-colors hover:text-zinc-200 focus-visible:outline-none"
            >
              <span class="truncate">{displayAuthor}</span>
              {#if isPinned}
                <Icon icon={mdiPin} size="0.72rem" class="shrink-0 text-[#49deb2]" aria-hidden />
              {/if}
            </button>
          {:else}
            <span class="truncate text-zinc-500">{displayAuthor}</span>
          {/if}
          <span aria-hidden="true" class="shrink-0 text-zinc-600">·</span>
          <span class="shrink-0 text-zinc-500">{sourceLabel}</span>
        </div>
      </div>

      <div bind:this={menuContainer} class="relative shrink-0">
        <button
          type="button"
          aria-label="更多操作"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onclick={handleToggleMenu}
          class={[
            'flex size-7 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white focus-visible:outline-none',
            menuOpen ? 'bg-white/10 text-white' : '',
          ]}
        >
          <Icon icon={mdiDotsVertical} size="1.05rem" aria-hidden />
        </button>

        {@render actionMenu()}
      </div>
    </div>
  {/if}
</article>

{#if folderPickerOpen}
  <FolderPicker open={folderPickerOpen} {clip} onClose={() => (folderPickerOpen = false)} />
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
