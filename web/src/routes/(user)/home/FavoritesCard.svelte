<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiCheck, mdiDotsVertical, mdiFilmstrip, mdiHeart, mdiHeartOutline, mdiPlay, mdiStar, mdiStarOutline } from '@mdi/js';
  import { formatClipDate, formatDuration } from './library-helpers.ts';
  import type { Clip, HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
    clip: Clip;
    selectable?: boolean;
    selected?: boolean;
    canRemove?: boolean;
    removeLabel?: string;
    onToggleSelect?: () => void;
    onRemove?: (clip: Clip) => void;
    onAddToFolder?: (clip: Clip) => void;
  }

  let {
    hub,
    clip,
    selectable = false,
    selected = false,
    canRemove = true,
    removeLabel = '移出收藏夹',
    onToggleSelect,
    onRemove,
    onAddToFolder,
  }: Props = $props();

  let menuOpen = $state(false);
  let coverFailed = $state(false);
  let menuContainer = $state<HTMLDivElement | undefined>(undefined);

  $effect(() => {
    void clip.cover;
    coverFailed = false;
  });

  $effect(() => {
    void clip.id;
    menuOpen = false;
  });

  const displayTitle = $derived(clip.title.trim() || '未命名视频');
  const displayAuthor = $derived(clip.author.trim() || '未知UP主');
  const historyEntry = $derived(hub.history[clip.id]);
  const totalDuration = $derived(clip.duration > 0 ? clip.duration : (historyEntry?.duration ?? 0));
  const durationLabel = $derived(formatDuration(totalDuration));
  const dateLabel = $derived(formatClipDate(clip));
  const preferenceLevel = $derived(hub.preference(clip));
  const progressPercent = $derived.by(() => {
    if (!historyEntry || historyEntry.time <= 0 || totalDuration <= 0) {
      return 0;
    }
    return Math.min(100, Math.max(4, Math.round((historyEntry.time / totalDuration) * 100)));
  });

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
    if (!clip.author.trim()) {
      return;
    }
    hub.navigate('author', undefined, clip.author.trim());
  }

  function handleSelectPreference(event: MouseEvent, level: number) {
    event.stopPropagation();
    const nextLevel = level > 0 && preferenceLevel === level ? 0 : level;
    menuOpen = false;
    void hub.setPreference(clip, nextLevel);
  }
</script>

<svelte:window
  onclick={handleWindowClick}
  onkeydown={(event) => {
    if (menuOpen && event.key === 'Escape') {
      menuOpen = false;
    }
  }}
/>

<article class="group relative flex min-w-0 flex-col">
  <button
    type="button"
    onclick={handlePrimaryClick}
    aria-label={selectable ? (selected ? `取消选择 ${displayTitle}` : `选择 ${displayTitle}`) : `播放 ${displayTitle}`}
    aria-pressed={selectable ? selected : undefined}
    class={[
      'relative block aspect-video w-full overflow-hidden rounded-lg bg-zinc-900 text-left ring-1 transition duration-200 focus-visible:ring-2 focus-visible:ring-[#00aeec] focus-visible:outline-none',
      selected ? 'ring-2 ring-[#00aeec]' : 'ring-white/10 group-hover:ring-[#00aeec]/55',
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
        class="size-full object-cover transition duration-300 group-hover:scale-[1.03]"
      />
    {:else}
      <div class="flex size-full items-center justify-center bg-linear-to-br from-zinc-800 to-zinc-950 text-zinc-500">
        <Icon icon={mdiFilmstrip} size="1.5rem" aria-hidden />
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
        <span class="flex size-9 items-center justify-center rounded-full bg-black/60 text-white shadow-lg backdrop-blur-xs">
          <Icon icon={mdiPlay} size="1.15rem" aria-hidden />
        </span>
      </span>
    {:else}
      <span
        class={[
          'absolute top-2 left-2 flex size-5 items-center justify-center rounded-md border transition',
          selected ? 'border-[#00aeec] bg-[#00aeec] text-white shadow' : 'border-white/70 bg-black/55 text-transparent',
        ]}
      >
        <Icon icon={mdiCheck} size="0.85rem" aria-hidden />
      </span>
    {/if}

    {#if preferenceLevel === 2}
      <span
        title="特别喜欢"
        class="pointer-events-none absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-black/55 text-amber-400 backdrop-blur-xs"
      >
        <Icon icon={mdiStar} size="0.8rem" aria-hidden />
      </span>
    {:else if preferenceLevel === 1}
      <span
        title="喜欢"
        class="pointer-events-none absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-black/55 text-rose-400 backdrop-blur-xs"
      >
        <Icon icon={mdiHeart} size="0.75rem" aria-hidden />
      </span>
    {/if}

    {#if totalDuration > 0}
      <span
        class={[
          'pointer-events-none absolute right-1.5 rounded bg-black/78 px-1.5 py-0.5 text-[11px]/3.5 font-medium text-white tabular-nums',
          progressPercent > 0 ? 'bottom-2' : 'bottom-1.5',
        ]}
      >
        {durationLabel}
      </span>
    {/if}

    {#if progressPercent > 0}
      <div class="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-white/20">
        <div class="h-full bg-[#00aeec]" style:width={`${progressPercent}%`}></div>
      </div>
    {/if}
  </button>

  <div class="mt-2 flex items-start justify-between gap-1">
    <div class="min-w-0 flex-1">
      <button
        type="button"
        onclick={handlePrimaryClick}
        class="line-clamp-2 w-full text-left text-[13px]/snug font-medium text-zinc-100 transition-colors hover:text-[#00aeec] focus-visible:text-[#00aeec] focus-visible:outline-none"
      >
        {displayTitle}
      </button>

      <div class="mt-1 flex min-w-0 items-center gap-1 text-[11px] text-zinc-400">
        <span class="shrink-0 rounded border border-zinc-600/80 px-1 py-0 text-[9px]/3.5 font-semibold text-zinc-400">
          UP
        </span>
        {#if clip.author.trim()}
          <button
            type="button"
            onclick={handleOpenAuthor}
            class="min-w-0 truncate transition-colors hover:text-[#00aeec] focus-visible:outline-none"
          >
            {displayAuthor}
          </button>
        {:else}
          <span class="min-w-0 truncate text-zinc-500">{displayAuthor}</span>
        {/if}
        {#if dateLabel}
          <span aria-hidden="true" class="shrink-0 text-zinc-600">·</span>
          <span class="hidden shrink-0 text-zinc-500 tabular-nums sm:inline">{dateLabel}</span>
        {/if}
      </div>
    </div>

    {#if !selectable}
      <div bind:this={menuContainer} class="relative shrink-0">
        <button
          type="button"
          aria-label="更多操作"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onclick={(event) => {
            event.stopPropagation();
            menuOpen = !menuOpen;
          }}
          class={[
            'flex size-6 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white',
            menuOpen ? 'bg-white/10 text-white opacity-100' : 'opacity-85 sm:opacity-0 sm:group-hover:opacity-100',
          ]}
        >
          <Icon icon={mdiDotsVertical} size="0.95rem" aria-hidden />
        </button>

        {#if menuOpen}
          <div
            role="menu"
            aria-label="收藏视频操作"
            class="absolute right-0 bottom-full z-30 mb-1.5 w-44 rounded-xl border border-white/12 bg-[#161a1f]/98 p-1.5 shadow-[0_14px_36px_rgba(0,0,0,0.8)] backdrop-blur-xl"
          >
            <button
              type="button"
              role="menuitem"
              onclick={(event) => handleSelectPreference(event, 1)}
              class={[
                'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
                preferenceLevel === 1 ? 'bg-rose-500/15 text-rose-300' : 'text-zinc-200 hover:bg-white/8',
              ]}
            >
              <span class="flex items-center gap-2">
                <Icon
                  icon={preferenceLevel === 1 ? mdiHeart : mdiHeartOutline}
                  size="0.9rem"
                  class="text-rose-400"
                  aria-hidden
                />
                <span>{preferenceLevel === 1 ? '已标记喜欢' : '设为喜欢'}</span>
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              onclick={(event) => handleSelectPreference(event, 2)}
              class={[
                'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition',
                preferenceLevel === 2 ? 'bg-amber-400/15 text-amber-300' : 'text-zinc-200 hover:bg-white/8',
              ]}
            >
              <span class="flex items-center gap-2">
                <Icon
                  icon={preferenceLevel === 2 ? mdiStar : mdiStarOutline}
                  size="0.9rem"
                  class="text-amber-400"
                  aria-hidden
                />
                <span>{preferenceLevel === 2 ? '已特别喜欢' : '特别喜欢'}</span>
              </span>
            </button>

            {#if onAddToFolder}
              <button
                type="button"
                role="menuitem"
                onclick={(event) => {
                  event.stopPropagation();
                  menuOpen = false;
                  onAddToFolder(clip);
                }}
                class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/8"
              >
                <svg class="size-3.5 text-[#00aeec]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm9 4v4m-2-2h4" />
                </svg>
                <span>添加到分组</span>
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
                class="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/15"
              >
                <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path stroke-linecap="round" d="M5 12h14" />
                </svg>
                <span>{removeLabel}</span>
              </button>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </div>
</article>
