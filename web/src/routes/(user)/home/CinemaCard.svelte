<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiBookmark,
    mdiBookmarkOutline,
    mdiHeart,
    mdiHeartOutline,
    mdiInformationOutline,
    mdiPlay,
    mdiStar,
    mdiStarOutline,
  } from '@mdi/js';
  import {
    formatCinemaDuration,
    formatCinemaDurationWords,
    getCinemaCategoryLabel,
    getCinemaDisplay,
    getEntryCategory,
    getEntryLocalPreference,
    getEntryLocalSaved,
    getEntryTitle,
    getHistoryProgressForClip,
    getPublishedYear,
    getSeriesWatchSummary,
    setLocalPreference,
    setLocalSaved,
    type CinemaContinueItem,
    type CinemaEntry,
  } from './CinemaHelpers.ts';
  import CinemaPoster from './CinemaPoster.svelte';
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
    entry: CinemaEntry;
    continueItem?: CinemaContinueItem;
    showCategoryBadge?: boolean;
    onOpenSeries?: (entry: Extract<CinemaEntry, { kind: 'series' }>) => void;
    onOpenDetail?: (entry: Extract<CinemaEntry, { kind: 'single' }>) => void;
  }

  let {
    hub,
    entry,
    continueItem,
    showCategoryBadge = false,
    onOpenSeries,
    onOpenDetail,
  }: Props = $props();

  const display = $derived(getCinemaDisplay());
  const category = $derived(getEntryCategory(entry));
  const title = $derived(getEntryTitle(entry));
  const cover = $derived(entry.kind === 'single' ? entry.item.cover : entry.series.cover);
  const hasCover = $derived(entry.kind === 'single' ? entry.item.hasCover : entry.series.hasCover);
  const published = $derived(entry.kind === 'single' ? entry.item.published : entry.series.published);
  const year = $derived(display.date ? getPublishedYear(published) : '');
  const author = $derived(display.author ? (entry.kind === 'single' ? entry.item.author : entry.series.author) : '');

  const singleProgress = $derived(
    entry.kind === 'single' ? getHistoryProgressForClip(entry.item.clip, hub.history) : null,
  );
  const seriesSummary = $derived(
    entry.kind === 'series' ? getSeriesWatchSummary(entry.series, hub.history) : null,
  );

  const progressPercent = $derived.by(() => {
    if (!display.progress) {
      return 0;
    }
    if (continueItem) {
      return continueItem.progressPercent;
    }
    if (singleProgress && singleProgress.entry && singleProgress.entry.time > 0.5 && !singleProgress.isCompleted) {
      return Math.max(4, singleProgress.progressPercent);
    }
    if (seriesSummary && seriesSummary.hasContinue && seriesSummary.progressPercent > 0) {
      return seriesSummary.progressPercent;
    }
    return 0;
  });

  const targetClip = $derived.by(() => {
    if (continueItem) {
      return continueItem.activeClip;
    }
    if (entry.kind === 'single') {
      return entry.item.clip;
    }
    return seriesSummary?.activeEpisode?.clip ?? entry.series.orderedClips[0] ?? null;
  });

  const localPreference = $derived(getEntryLocalPreference(entry, hub));
  const localSaved = $derived(getEntryLocalSaved(entry, hub));

  const subtitleText = $derived.by(() => {
    if (continueItem) {
      const rem = display.duration && display.progress ? formatCinemaDuration(continueItem.remainingSeconds) : '';
      return rem ? `${continueItem.subtitle} · 剩 ${rem}` : continueItem.subtitle;
    }
    if (entry.kind === 'series') {
      const seasonPart = entry.series.seasonCount > 1 ? `${entry.series.seasonCount} 季 · ` : '';
      const watchedPart =
        display.progress && seriesSummary && seriesSummary.watchedEpisodes > 0
          ? ` · 已看 ${seriesSummary.watchedEpisodes}/${seriesSummary.totalEpisodes}`
          : '';
      return `${seasonPart}${entry.series.episodeCount} 集${watchedPart}`;
    }
    const parts: string[] = [];
    if (year) {
      parts.push(year);
    }
    if (display.duration) {
      const durationText = formatCinemaDurationWords(entry.item.duration);
      if (durationText) {
        parts.push(durationText);
      }
    }
    if (author) {
      parts.push(author);
    }
    return parts.join(' · ') || getCinemaCategoryLabel(entry.item.category);
  });

  const badgeLabel = $derived.by(() => {
    if (entry.kind === 'series') {
      if (continueItem && seriesSummary?.activeEpisode) {
        return seriesSummary.activeEpisode.codeLabel;
      }
      return entry.series.seasonCount > 1
        ? `${entry.series.seasonCount}季 · ${entry.series.episodeCount}集`
        : `${entry.series.episodeCount}集`;
    }
    if (showCategoryBadge) {
      return getCinemaCategoryLabel(entry.item.category);
    }
    return '';
  });

  function handlePrimaryAction() {
    if (continueItem) {
      if (continueItem.queueClips.length > 0 && entry.kind === 'series') {
        hub.playQueue(continueItem.queueClips);
      } else {
        hub.playQueue([continueItem.activeClip]);
      }
      return;
    }
    if (entry.kind === 'series') {
      onOpenSeries?.(entry);
      return;
    }
    hub.playQueue([entry.item.clip]);
  }

  function handleSecondaryDetail(event: MouseEvent) {
    event.stopPropagation();
    if (entry.kind === 'series') {
      onOpenSeries?.(entry);
      return;
    }
    onOpenDetail?.(entry);
  }

  async function handleToggleLike(event: MouseEvent) {
    event.stopPropagation();
    if (!targetClip) {
      return;
    }
    const nextLevel = localPreference === 1 ? 0 : 1;
    await setLocalPreference(hub, targetClip, nextLevel);
  }

  async function handleToggleSuper(event: MouseEvent) {
    event.stopPropagation();
    if (!targetClip) {
      return;
    }
    const nextLevel = localPreference === 2 ? 0 : 2;
    await setLocalPreference(hub, targetClip, nextLevel);
  }

  async function handleToggleSaved(event: MouseEvent) {
    event.stopPropagation();
    if (!targetClip) {
      return;
    }
    await setLocalSaved(hub, targetClip, !localSaved);
  }
</script>

<article class="group/cinema relative flex min-w-0 flex-col gap-2">
  <div
    class="relative overflow-hidden rounded-xl bg-zinc-900 ring-1 ring-white/10 shadow-[0_12px_30px_rgba(0,0,0,0.45)] transition duration-300 group-hover/cinema:-translate-y-0.5 group-hover/cinema:ring-white/45 group-hover/cinema:shadow-[0_18px_40px_rgba(0,0,0,0.65)]"
  >
    <button
      type="button"
      onclick={handlePrimaryAction}
      aria-label={entry.kind === 'series' && !continueItem ? `查看剧集 ${title}` : `播放 ${title}`}
      class="block w-full text-left focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
    >
      <CinemaPoster
        {title}
        {category}
        {cover}
        {hasCover}
        {year}
        subtitle={author}
      />

      <div
        class="pointer-events-none absolute inset-0 bg-linear-to-t from-black/75 via-transparent to-black/35 opacity-60 transition-opacity duration-300 group-hover/cinema:opacity-90"
      ></div>

      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover/cinema:opacity-100"
      >
        <span
          class="flex size-12 items-center justify-center rounded-full border border-white/25 bg-white text-zinc-950 shadow-xl backdrop-blur-xs transition-transform duration-200 group-hover/cinema:scale-105"
        >
          <Icon icon={mdiPlay} size="1.45rem" aria-hidden />
        </span>
      </span>
    </button>

    {#if badgeLabel}
      <span
        class="pointer-events-none absolute top-2 left-2 z-10 rounded-md border border-white/15 bg-black/75 px-1.5 py-0.5 text-[10px]/4 font-semibold tracking-wide text-zinc-100 backdrop-blur-md"
      >
        {badgeLabel}
      </span>
    {/if}

    <div class="absolute top-2 right-2 z-10 flex items-center gap-1">
      {#if localPreference === 2}
        <span
          title="特别喜欢"
          class="flex size-6 items-center justify-center rounded-full bg-white text-zinc-950 shadow-sm"
        >
          <Icon icon={mdiStar} size="0.85rem" aria-hidden />
        </span>
      {:else if localPreference === 1}
        <span
          title="喜欢"
          class="flex size-6 items-center justify-center rounded-full bg-white text-zinc-950 shadow-sm"
        >
          <Icon icon={mdiHeart} size="0.82rem" aria-hidden />
        </span>
      {/if}

      {#if localSaved}
        <span
          title="已收藏"
          class="flex size-6 items-center justify-center rounded-full bg-white text-zinc-950 shadow-sm"
        >
          <Icon icon={mdiBookmark} size="0.82rem" aria-hidden />
        </span>
      {/if}
    </div>

    <div
      class="absolute right-2 bottom-2.5 left-2 z-10 flex items-center justify-between gap-1 opacity-100 transition-opacity duration-200 sm:opacity-0 sm:group-hover/cinema:opacity-100 sm:focus-within:opacity-100"
    >
      <div class="flex items-center gap-1">
        <button
          type="button"
          onclick={handleToggleLike}
          aria-label={localPreference === 1 ? `取消喜欢 ${title}` : `喜欢 ${title}`}
          aria-pressed={localPreference === 1}
          class={[
            'flex size-7 items-center justify-center rounded-full border backdrop-blur-md transition',
            localPreference === 1
              ? 'border-white bg-white text-zinc-950'
              : 'border-white/15 bg-black/70 text-zinc-200 hover:border-white/40 hover:text-white',
          ]}
        >
          <Icon icon={localPreference === 1 ? mdiHeart : mdiHeartOutline} size="0.9rem" aria-hidden />
        </button>

        <button
          type="button"
          onclick={handleToggleSuper}
          aria-label={localPreference === 2 ? `取消特别喜欢 ${title}` : `特别喜欢 ${title}`}
          aria-pressed={localPreference === 2}
          class={[
            'flex size-7 items-center justify-center rounded-full border backdrop-blur-md transition',
            localPreference === 2
              ? 'border-white bg-white text-zinc-950'
              : 'border-white/15 bg-black/70 text-zinc-200 hover:border-white/40 hover:text-white',
          ]}
        >
          <Icon icon={localPreference === 2 ? mdiStar : mdiStarOutline} size="0.9rem" aria-hidden />
        </button>

        <button
          type="button"
          onclick={handleToggleSaved}
          aria-label={localSaved ? `取消收藏 ${title}` : `收藏 ${title}`}
          aria-pressed={localSaved}
          class={[
            'flex size-7 items-center justify-center rounded-full border backdrop-blur-md transition',
            localSaved
              ? 'border-white bg-white text-zinc-950'
              : 'border-white/15 bg-black/70 text-zinc-200 hover:border-white/40 hover:text-white',
          ]}
        >
          <Icon icon={localSaved ? mdiBookmark : mdiBookmarkOutline} size="0.9rem" aria-hidden />
        </button>
      </div>

      <button
        type="button"
        onclick={handleSecondaryDetail}
        aria-label={entry.kind === 'series' ? `选集 ${title}` : `详情 ${title}`}
        class="flex size-7 items-center justify-center rounded-full border border-white/15 bg-black/70 text-zinc-200 backdrop-blur-md transition hover:border-white/40 hover:text-white"
      >
        <Icon icon={mdiInformationOutline} size="0.95rem" aria-hidden />
      </button>
    </div>

    {#if progressPercent > 0}
      <div class="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-1 bg-white/20">
        <div class="h-full bg-white transition-[width] duration-300" style:width={`${progressPercent}%`}></div>
      </div>
    {/if}
  </div>

  <div class="flex min-w-0 flex-col gap-0.5 px-0.5">
    <button
      type="button"
      onclick={handleSecondaryDetail}
      class="truncate text-left text-xs/snug font-semibold text-zinc-100 transition hover:text-white sm:text-sm/snug"
    >
      {title}
    </button>
    <p class="truncate text-[11px] text-zinc-400 tabular-nums sm:text-xs">{subtitleText}</p>
  </div>
</article>
