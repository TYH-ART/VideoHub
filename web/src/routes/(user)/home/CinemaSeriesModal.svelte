<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiAccountEditOutline,
    mdiBookmark,
    mdiBookmarkOutline,
    mdiCheckCircle,
    mdiClose,
    mdiFolderPlusOutline,
    mdiHeart,
    mdiHeartOutline,
    mdiImageEditOutline,
    mdiImageOffOutline,
    mdiPlay,
    mdiPlaylistPlay,
    mdiStar,
    mdiStarOutline,
    mdiTrashCanOutline,
  } from '@mdi/js';
  import {
    formatCinemaDuration,
    formatCinemaDurationWords,
    getCinemaArtwork,
    getCinemaDisplay,
    getCinemaOrganizer,
    getHistoryProgressForClip,
    getLocalPreference,
    getLocalSaved,
    getPublishedYear,
    getSeriesWatchSummary,
    hasSharedArtwork,
    hasSharedOrganizer,
    setLocalPreference,
    setLocalSaved,
    type CinemaEpisode,
    type CinemaSeries,
    type OrganizerAction,
  } from './CinemaHelpers.ts';
  import CinemaPoster from './CinemaPoster.svelte';
  import CoverFrameModal from './CoverFrameModal.svelte';
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
    series: CinemaSeries;
    onClose: () => void;
  }

  let { hub, series, onClose }: Props = $props();

  const display = $derived(getCinemaDisplay());
  const organizer = $derived(getCinemaOrganizer());
  const artwork = $derived(getCinemaArtwork());
  const showOrganizer = $derived(hasSharedOrganizer());
  const showArtwork = $derived(hasSharedArtwork());
  const summary = $derived(getSeriesWatchSummary(series, hub.history));
  let selectedSeasonNumber = $state<number | null>(null);
  let coverPickerOpen = $state(false);

  $effect(() => {
    void series.id;
    selectedSeasonNumber = summary.activeEpisode?.season ?? series.seasons[0]?.season ?? 1;
    coverPickerOpen = false;
  });

  const coverEpisodeOptions = $derived(
    series.seasons.flatMap((season) =>
      season.episodes.map((episode) => ({
        id: episode.clip.id,
        label: `${episode.codeLabel} · ${episode.title}`,
        clip: episode.clip,
      })),
    ),
  );
  const defaultCoverClip = $derived(summary.activeEpisode?.clip ?? series.orderedClips[0] ?? null);
  const defaultCoverInitialTime = $derived(
    defaultCoverClip ? (getHistoryProgressForClip(defaultCoverClip, hub.history).entry?.time ?? 0) : 0,
  );

  const resolvedSeasonNumber = $derived(
    selectedSeasonNumber ?? summary.activeEpisode?.season ?? series.seasons[0]?.season ?? 1,
  );
  const activeSeason = $derived(
    series.seasons.find((season) => season.season === resolvedSeasonNumber) ?? series.seasons[0] ?? null,
  );
  const year = $derived(display.date ? getPublishedYear(series.published) : '');

  function playFromEpisode(episode: CinemaEpisode) {
    const startIndex = series.orderedClips.findIndex((clip) => clip.id === episode.clip.id);
    const queue = startIndex >= 0 ? series.orderedClips.slice(startIndex) : [episode.clip];
    hub.playQueue(queue);
    onClose();
  }

  function playContinueOrFirst() {
    const startIndex = Math.max(0, summary.activeEpisodeIndex);
    const queue = series.orderedClips.slice(startIndex);
    if (queue.length > 0) {
      hub.playQueue(queue);
      onClose();
    }
  }

  function playSelectedSeason() {
    if (!activeSeason || activeSeason.episodes.length === 0) {
      return;
    }
    playFromEpisode(activeSeason.episodes[0]);
  }

  function openSeriesOrganizer(action: OrganizerAction) {
    if (series.orderedClips.length === 0) {
      return;
    }
    organizer.open(series.orderedClips, action);
  }

  async function toggleEpisodeLike(event: MouseEvent, episode: CinemaEpisode) {
    event.stopPropagation();
    const current = getLocalPreference(hub, episode.clip);
    await setLocalPreference(hub, episode.clip, current === 1 ? 0 : 1);
  }

  async function toggleEpisodeSuper(event: MouseEvent, episode: CinemaEpisode) {
    event.stopPropagation();
    const current = getLocalPreference(hub, episode.clip);
    await setLocalPreference(hub, episode.clip, current === 2 ? 0 : 2);
  }

  async function toggleEpisodeSaved(event: MouseEvent, episode: CinemaEpisode) {
    event.stopPropagation();
    const current = getLocalSaved(hub, episode.clip);
    await setLocalSaved(hub, episode.clip, !current);
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape' && !coverPickerOpen) {
      event.stopPropagation();
      onClose();
    }
  }}
/>

<div
  role="dialog"
  aria-modal="true"
  aria-label={series.title}
  class="fixed inset-0 z-40 flex items-end justify-center bg-black/80 backdrop-blur-md sm:items-center sm:p-4 lg:p-6"
>
  <button
    type="button"
    aria-label="关闭剧集详情"
    onclick={onClose}
    class="fixed inset-0 cursor-default"
  ></button>

  <div
    class="relative z-10 flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl border border-white/12 bg-zinc-950 text-zinc-100 shadow-[0_28px_80px_rgba(0,0,0,0.85)] sm:rounded-2xl"
  >
    <div class="relative overflow-hidden border-b border-white/10 bg-zinc-900 px-4 py-4 sm:px-6 sm:py-5">
      {#if series.hasCover && series.cover}
        <img
          src={series.cover}
          alt=""
          aria-hidden="true"
          class="pointer-events-none absolute inset-0 size-full scale-110 object-cover opacity-20 blur-2xl"
        />
      {/if}
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 bg-linear-to-r from-zinc-950/95 via-zinc-950/82 to-zinc-950/90"
      ></div>

      <button
        type="button"
        aria-label="关闭"
        onclick={onClose}
        class="absolute top-3.5 right-3.5 z-20 flex size-9 items-center justify-center rounded-full border border-white/14 bg-black/50 text-zinc-200 transition hover:border-white/35 hover:bg-white/15 hover:text-white"
      >
        <Icon icon={mdiClose} size="1.15rem" aria-hidden />
      </button>

      <div class="relative z-10 flex flex-row items-start gap-3.5 pr-10 sm:gap-5">
        <div class="w-22 shrink-0 overflow-hidden rounded-xl ring-1 ring-white/15 shadow-lg sm:w-28">
          <CinemaPoster
            title={series.title}
            category="series"
            cover={series.cover}
            hasCover={series.hasCover}
            {year}
            compact={true}
          />
        </div>

        <div class="flex min-w-0 flex-1 flex-col gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span class="rounded-md border border-white/18 bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-zinc-100">
              剧集
            </span>
            {#if year}
              <span class="text-xs font-medium text-zinc-400 tabular-nums">{year}</span>
            {/if}
            <span class="text-xs text-zinc-400 tabular-nums">
              {series.seasonCount} 季 · {series.episodeCount} 集
            </span>
            {#if display.progress && summary.watchedEpisodes > 0}
              <span class="text-xs font-medium text-zinc-200 tabular-nums">
                已看 {summary.watchedEpisodes}/{summary.totalEpisodes}
              </span>
            {/if}
          </div>

          <h2 class="line-clamp-2 text-lg/tight font-bold tracking-tight text-white sm:text-2xl/tight">
            {series.title}
          </h2>

          {#if series.caption}
            <p class="line-clamp-2 text-xs/relaxed text-zinc-300 sm:text-sm/relaxed">{series.caption}</p>
          {/if}

          <div class="mt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onclick={playContinueOrFirst}
              disabled={series.orderedClips.length === 0}
              class="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-zinc-950 shadow-md transition hover:bg-zinc-200 active:scale-95 disabled:opacity-40 sm:text-sm"
            >
              <Icon icon={mdiPlay} size="1.05rem" aria-hidden />
              <span>
                {summary.hasContinue && summary.activeEpisode
                  ? `继续播放 ${summary.activeEpisode.codeLabel}`
                  : '从第 1 集连播'}
              </span>
            </button>

            {#if activeSeason && activeSeason.episodes.length > 0}
              <button
                type="button"
                onclick={playSelectedSeason}
                class="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3.5 py-2 text-xs font-medium text-zinc-100 transition hover:border-white/35 hover:bg-white/15 sm:text-sm"
              >
                <Icon icon={mdiPlaylistPlay} size="1.05rem" aria-hidden />
                <span>播放{activeSeason.label}</span>
              </button>
            {/if}

            {#if showArtwork}
              <button
                type="button"
                disabled={!defaultCoverClip}
                onclick={() => (coverPickerOpen = true)}
                class="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/6 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/35 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon icon={mdiImageEditOutline} size="0.95rem" aria-hidden />
                <span>{series.hasCustomCover ? '更换封面' : '添加封面'}</span>
              </button>
              {#if series.hasCustomCover}
                <button
                  type="button"
                  onclick={() => artwork.clearCover(series.id)}
                  class="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/6 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-white/35 hover:text-white"
                >
                  <Icon icon={mdiImageOffOutline} size="0.95rem" aria-hidden />
                  <span>清除封面</span>
                </button>
              {/if}
            {/if}

            {#if showOrganizer}
              <button
                type="button"
                onclick={() => openSeriesOrganizer('album')}
                class="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/6 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/35 hover:text-white"
              >
                <Icon icon={mdiFolderPlusOutline} size="0.95rem" aria-hidden />
                <span>加入收藏夹</span>
              </button>
              <button
                type="button"
                onclick={() => openSeriesOrganizer('author')}
                class="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/6 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/35 hover:text-white"
              >
                <Icon icon={mdiAccountEditOutline} size="0.95rem" aria-hidden />
                <span>改作者</span>
              </button>
              <button
                type="button"
                onclick={() => openSeriesOrganizer('remove')}
                class="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/6 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/35 hover:bg-white/14 hover:text-white"
              >
                <Icon icon={mdiTrashCanOutline} size="0.95rem" aria-hidden />
                <span>移除</span>
              </button>
            {/if}
          </div>
        </div>
      </div>
    </div>

    {#if series.seasons.length > 0}
      <div class="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-white/8 bg-[#0b0b0e] px-4 py-2.5 scrollbar-hidden sm:px-6">
        {#each series.seasons as season (season.season)}
          <button
            type="button"
            aria-pressed={activeSeason?.season === season.season}
            onclick={() => (selectedSeasonNumber = season.season)}
            class={[
              'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition sm:text-sm',
              activeSeason?.season === season.season
                ? 'border-white bg-white text-zinc-950'
                : 'border-white/12 bg-white/[0.04] text-zinc-300 hover:border-white/30 hover:text-white',
            ]}
          >
            <span>{season.label}</span>
            <span class="text-[11px] opacity-75 tabular-nums">{season.episodes.length}</span>
          </button>
        {/each}
      </div>
    {/if}

    <div class="min-h-0 flex-1 overflow-y-auto immich-scrollbar p-3 sm:p-5">
      {#if activeSeason}
        <div class="flex flex-col gap-2">
          {#each activeSeason.episodes as episode, index (episode.clip.id)}
            {@const epProgress = getHistoryProgressForClip(episode.clip, hub.history)}
            {@const epPref = getLocalPreference(hub, episode.clip)}
            {@const epSaved = getLocalSaved(hub, episode.clip)}
            {@const isResumeTarget = summary.hasContinue && summary.activeEpisode?.clip.id === episode.clip.id}

            <div
              class={[
                'group/ep relative flex items-center gap-3 rounded-xl border p-2.5 transition sm:gap-4 sm:p-3',
                isResumeTarget
                  ? 'border-white/40 bg-white/[0.08]'
                  : 'border-white/8 bg-zinc-900/70 hover:border-white/25 hover:bg-zinc-900',
              ]}
            >
              <button
                type="button"
                onclick={() => playFromEpisode(episode)}
                aria-label={`播放 ${episode.codeLabel} ${episode.title}`}
                class="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none sm:gap-4"
              >
                <div
                  class={[
                    'relative flex h-12 w-18 shrink-0 flex-col items-center justify-center overflow-hidden rounded-lg border text-center sm:h-14 sm:w-22',
                    isResumeTarget
                      ? 'border-white/50 bg-zinc-900 text-white'
                      : 'border-white/10 bg-zinc-950 text-zinc-200',
                  ]}
                >
                  {#if episode.hasCover && episode.cover}
                    <img
                      src={episode.cover}
                      alt=""
                      loading="lazy"
                      class="absolute inset-0 size-full object-cover opacity-45 transition group-hover/ep:scale-105 group-hover/ep:opacity-60"
                    />
                    <div class="absolute inset-0 bg-black/45"></div>
                  {/if}
                  <span class="relative z-1 text-xs font-bold tracking-wide tabular-nums sm:text-sm">
                    {episode.episode !== null ? `E${String(episode.episode).padStart(2, '0')}` : `#${index + 1}`}
                  </span>
                  <span class="relative z-1 text-[10px] text-white/70 tabular-nums">{episode.codeLabel}</span>

                  {#if display.progress && epProgress.progressPercent > 0 && !epProgress.isCompleted}
                    <div class="absolute inset-x-0 bottom-0 z-2 h-1 bg-white/20">
                      <div class="h-full bg-white" style:width={`${Math.max(6, epProgress.progressPercent)}%`}></div>
                    </div>
                  {/if}
                </div>

                <div class="flex min-w-0 flex-1 flex-col gap-1">
                  <div class="flex items-center gap-2">
                    <span class="truncate text-sm font-medium text-white">
                      {episode.title}
                    </span>
                    {#if isResumeTarget}
                      <span class="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-zinc-950">
                        继续
                      </span>
                    {:else if display.progress && epProgress.isCompleted}
                      <Icon icon={mdiCheckCircle} size="0.95rem" class="shrink-0 text-zinc-200" aria-hidden />
                    {/if}
                  </div>

                  <div class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-zinc-400 tabular-nums">
                    {#if display.duration && episode.duration > 0}
                      <span>{formatCinemaDurationWords(episode.duration) || formatCinemaDuration(episode.duration)}</span>
                    {/if}
                    {#if display.progress && epProgress.entry && epProgress.entry.time > 0.5 && !epProgress.isCompleted && epProgress.remainingSeconds > 0}
                      <span class="text-zinc-200">剩余 {formatCinemaDuration(epProgress.remainingSeconds)}</span>
                    {:else if display.progress && epProgress.isCompleted}
                      <span class="text-zinc-500">已看完</span>
                    {/if}
                  </div>
                </div>
              </button>

              <div class="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onclick={(event) => void toggleEpisodeLike(event, episode)}
                  aria-label={`喜欢 ${episode.codeLabel}`}
                  aria-pressed={epPref === 1}
                  class={[
                    'flex size-8 items-center justify-center rounded-full border transition',
                    epPref === 1
                      ? 'border-white bg-white text-zinc-950'
                      : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:border-white/30 hover:text-white',
                  ]}
                >
                  <Icon icon={epPref === 1 ? mdiHeart : mdiHeartOutline} size="0.95rem" aria-hidden />
                </button>

                <button
                  type="button"
                  onclick={(event) => void toggleEpisodeSuper(event, episode)}
                  aria-label={`特别喜欢 ${episode.codeLabel}`}
                  aria-pressed={epPref === 2}
                  class={[
                    'flex size-8 items-center justify-center rounded-full border transition',
                    epPref === 2
                      ? 'border-white bg-white text-zinc-950'
                      : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:border-white/30 hover:text-white',
                  ]}
                >
                  <Icon icon={epPref === 2 ? mdiStar : mdiStarOutline} size="0.95rem" aria-hidden />
                </button>

                <button
                  type="button"
                  onclick={(event) => void toggleEpisodeSaved(event, episode)}
                  aria-label={epSaved ? `取消收藏 ${episode.codeLabel}` : `收藏 ${episode.codeLabel}`}
                  aria-pressed={epSaved}
                  class={[
                    'flex size-8 items-center justify-center rounded-full border transition',
                    epSaved
                      ? 'border-white bg-white text-zinc-950'
                      : 'border-white/10 bg-white/[0.04] text-zinc-400 hover:border-white/30 hover:text-white',
                  ]}
                >
                  <Icon icon={epSaved ? mdiBookmark : mdiBookmarkOutline} size="0.95rem" aria-hidden />
                </button>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</div>

{#if coverPickerOpen && defaultCoverClip}
  <CoverFrameModal
    open={coverPickerOpen}
    targetId={series.id}
    clip={defaultCoverClip}
    title={series.title}
    initialTime={defaultCoverInitialTime}
    hasCustomCover={series.hasCustomCover}
    episodes={coverEpisodeOptions}
    onSave={(targetId, source) => artwork.captureCover(targetId, source)}
    onClear={(targetId) => artwork.clearCover(targetId)}
    onClose={() => (coverPickerOpen = false)}
  />
{/if}
