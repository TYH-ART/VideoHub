<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiAlertCircleOutline,
    mdiCheck,
    mdiChevronDown,
    mdiChevronRight,
    mdiClose,
    mdiCloudDownloadOutline,
    mdiFilmstrip,
    mdiInformationOutline,
    mdiMagnify,
    mdiPlay,
    mdiPlaylistPlay,
    mdiRefresh,
  } from '@mdi/js';
  import CinemaCard from './CinemaCard.svelte';
  import CinemaDetailModal from './CinemaDetailModal.svelte';
  import {
    buildCinemaLibrary,
    filterAndSortCinemaEntries,
    formatCinemaDuration,
    formatCinemaDurationWords,
    getCinemaArtwork,
    getCinemaCategoryLabel,
    getCinemaDisplay,
    getCinemaOrganizer,
    getEntryCategory,
    getEntryId,
    getEntryTitle,
    getPublishedYear,
    type CinemaContinueItem,
    type CinemaEntry,
    type CinemaLocalFilter,
    type CinemaSort,
    type CinemaTab,
  } from './CinemaHelpers.ts';
  import CinemaPoster from './CinemaPoster.svelte';
  import CinemaSeriesModal from './CinemaSeriesModal.svelte';
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  const CATEGORY_TABS: Array<{ id: CinemaTab; label: string }> = [
    { id: 'all', label: '全部' },
    { id: 'movie', label: '电影' },
    { id: 'series', label: '剧集' },
  ];

  const LOCAL_FILTERS: Array<{ id: CinemaLocalFilter; label: string }> = [
    { id: 'all', label: '全部状态' },
    { id: 'unwatched', label: '未观看' },
    { id: 'saved', label: '已收藏' },
    { id: 'liked', label: '喜欢' },
    { id: 'super', label: '特别喜欢' },
  ];

  const SORT_OPTIONS: Array<{ id: CinemaSort; label: string }> = [
    { id: 'recent-added', label: '最近添加' },
    { id: 'recent-watched', label: '最近观看' },
    { id: 'title-asc', label: '标题排序' },
    { id: 'duration-desc', label: '时长最长' },
    { id: 'local-preference', label: '喜好优先' },
  ];

  const display = $derived(getCinemaDisplay());
  const organizer = $derived(getCinemaOrganizer());
  const artwork = $derived(getCinemaArtwork());
  const batchSize = $derived(Math.max(12, display.batch || 72));
  const cinemaClips = $derived(hub.cinemaClips);

  let activeTab = $state<CinemaTab>('all');
  let localFilter = $state<CinemaLocalFilter>('all');
  let sortBy = $state<CinemaSort>('recent-added');
  let localQuery = $state('');
  let sortMenuOpen = $state(false);
  let visibleCount = $state(72);
  let activeSeriesId = $state<string | null>(null);
  let activeDetailId = $state<string | null>(null);

  const library = $derived(buildCinemaLibrary(cinemaClips, hub.history, { organizer, display, artwork }));
  const effectiveQuery = $derived([hub.query.trim(), localQuery.trim()].filter(Boolean).join(' '));
  const isOverviewMode = $derived(
    activeTab === 'all' &&
      localFilter === 'all' &&
      sortBy === 'recent-added' &&
      effectiveQuery.length === 0,
  );

  const filteredEntries = $derived(
    filterAndSortCinemaEntries(library.allEntries, {
      tab: activeTab,
      query: effectiveQuery,
      localFilter,
      sortBy,
      hub,
    }),
  );

  const visibleGridEntries = $derived(filteredEntries.slice(0, visibleCount));
  const hasMoreGrid = $derived(visibleCount < filteredEntries.length);

  const colsBase = $derived(Math.max(1, display.columns(1.34)));
  const colsSm = $derived(Math.max(1, display.columns(2)));
  const colsMd = $derived(Math.max(1, display.columns(2.7)));
  const colsLg = $derived(Math.max(1, display.columns(3.4)));
  const colsXl = $derived(Math.max(1, display.columns(4)));
  const shelfWidthPx = $derived(
    Math.round(Math.min(240, Math.max(124, 176 * (1.5 / Math.max(0.75, display.density))))),
  );

  const activeSeries = $derived(
    activeSeriesId ? (library.series.find((series) => series.id === activeSeriesId) ?? null) : null,
  );
  const activeDetailItem = $derived(
    activeDetailId ? (library.movies.find((item) => item.id === activeDetailId) ?? null) : null,
  );

  const tabCounts = $derived<Record<CinemaTab, number>>({
    all: library.allEntries.length,
    movie: library.movies.length,
    series: library.series.length,
  });

  const currentSortLabel = $derived(
    SORT_OPTIONS.find((option) => option.id === sortBy)?.label ?? '最近添加',
  );

  const spotlight = $derived.by(() => {
    const topContinue = library.continueWatching[0] ?? null;
    if (topContinue) {
      return {
        entry: topContinue.entry,
        continueItem: topContinue,
      };
    }
    const withCover = library.recentlyAdded.find((entry) =>
      entry.kind === 'single' ? entry.item.hasCover : entry.series.hasCover,
    );
    const chosen = withCover ?? library.recentlyAdded[0] ?? null;
    return chosen ? { entry: chosen, continueItem: null } : null;
  });

  const spotlightMeta = $derived.by(() => {
    if (!spotlight) {
      return null;
    }
    const entry = spotlight.entry;
    const category = getEntryCategory(entry);
    const title = getEntryTitle(entry);
    const cover = entry.kind === 'single' ? entry.item.cover : entry.series.cover;
    const hasCover = entry.kind === 'single' ? entry.item.hasCover : entry.series.hasCover;
    const caption = entry.kind === 'single' ? entry.item.caption : entry.series.caption;
    const author = display.author ? (entry.kind === 'single' ? entry.item.author : entry.series.author) : '';
    const published = entry.kind === 'single' ? entry.item.published : entry.series.published;
    const year = display.date ? getPublishedYear(published) : '';
    const infoParts: string[] = [];
    if (year) {
      infoParts.push(year);
    }
    if (entry.kind === 'series') {
      infoParts.push(
        entry.series.seasonCount > 1
          ? `${entry.series.seasonCount} 季 · ${entry.series.episodeCount} 集`
          : `全 ${entry.series.episodeCount} 集`,
      );
    } else if (display.duration) {
      const durationText = formatCinemaDurationWords(entry.item.duration);
      if (durationText) {
        infoParts.push(durationText);
      }
    }
    if (author) {
      infoParts.push(author);
    }
    return {
      entry,
      continueItem: spotlight.continueItem,
      category,
      title,
      cover,
      hasCover,
      caption,
      year,
      infoLine: infoParts.join(' · '),
    };
  });

  $effect(() => {
    void activeTab;
    void localFilter;
    void sortBy;
    void effectiveQuery;
    visibleCount = batchSize;
  });

  function clearSearch() {
    localQuery = '';
    hub.query = '';
  }

  function resetAllFilters() {
    activeTab = 'all';
    localFilter = 'all';
    sortBy = 'recent-added';
    clearSearch();
  }

  function openSeriesModal(entry: Extract<CinemaEntry, { kind: 'series' }>) {
    activeSeriesId = entry.series.id;
  }

  function openDetailModal(entry: Extract<CinemaEntry, { kind: 'single' }>) {
    activeDetailId = entry.item.id;
  }

  function handleSpotlightPrimaryPlay() {
    if (!spotlightMeta) {
      return;
    }
    if (spotlightMeta.continueItem) {
      if (spotlightMeta.entry.kind === 'series') {
        hub.playQueue(spotlightMeta.continueItem.queueClips);
      } else {
        hub.playQueue([spotlightMeta.continueItem.activeClip]);
      }
      return;
    }
    if (spotlightMeta.entry.kind === 'series') {
      const queue = spotlightMeta.entry.series.orderedClips;
      if (queue.length > 0) {
        hub.playQueue(queue);
      }
      return;
    }
    hub.playQueue([spotlightMeta.entry.item.clip]);
  }

  function handleSpotlightSecondary() {
    if (!spotlightMeta) {
      return;
    }
    if (spotlightMeta.entry.kind === 'series') {
      openSeriesModal(spotlightMeta.entry);
    } else {
      openDetailModal(spotlightMeta.entry);
    }
  }

  function findContinueItem(
    items: CinemaContinueItem[] | undefined,
    entryId: string,
  ): CinemaContinueItem | undefined {
    return items?.find((item) => item.id === entryId);
  }
</script>

<svelte:window
  onclick={() => {
    sortMenuOpen = false;
  }}
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      sortMenuOpen = false;
    }
  }}
/>

{#snippet shelfRow(
  heading: string,
  entries: CinemaEntry[],
  options: {
    tabTarget?: CinemaTab;
    showCategoryBadge?: boolean;
    continueItems?: CinemaContinueItem[];
  },
)}
  <section aria-label={heading} class="flex flex-col gap-3">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <h2 class="text-base font-bold tracking-tight text-white sm:text-lg">{heading}</h2>
        <span class="rounded-full bg-white/8 px-2 py-0.5 text-[11px] font-medium text-zinc-400 tabular-nums">
          {entries.length}
        </span>
      </div>

      {#if options.tabTarget}
        <button
          type="button"
          onclick={() => (activeTab = options.tabTarget!)}
          class="inline-flex items-center gap-0.5 text-xs font-medium text-zinc-400 transition hover:text-white sm:text-sm"
        >
          <span>查看全部</span>
          <Icon icon={mdiChevronRight} size="1rem" aria-hidden />
        </button>
      {/if}
    </div>

    <div
      style={`--cinema-shelf-w:${shelfWidthPx}px`}
      class="flex gap-3 overflow-x-auto pb-2 scrollbar-hidden snap-x snap-mandatory sm:gap-4"
    >
      {#each entries as entry (getEntryId(entry))}
        <div class="w-[min(var(--cinema-shelf-w),42vw)] shrink-0 snap-start sm:w-[var(--cinema-shelf-w)]">
          <CinemaCard
            {hub}
            {entry}
            continueItem={findContinueItem(options.continueItems, getEntryId(entry))}
            showCategoryBadge={options.showCategoryBadge ?? false}
            onOpenSeries={openSeriesModal}
            onOpenDetail={openDetailModal}
          />
        </div>
      {/each}
    </div>
  </section>
{/snippet}

<section
  class="mx-auto flex w-full max-w-[1520px] min-w-0 flex-col gap-5 px-2.5 py-3 sm:gap-6 sm:px-6 sm:py-5 lg:px-8"
>
  <header class="flex flex-col gap-3.5 border-b border-white/[0.07] pb-4">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex flex-wrap items-center gap-2.5">
        <h1 class="text-2xl font-bold tracking-tight text-white sm:text-3xl">影视</h1>
        <span class="rounded-full border border-white/12 bg-white/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-zinc-400">
          独立影视目录
        </span>
        {#if library.allEntries.length > 0}
          <span class="text-xs font-medium text-zinc-400 tabular-nums sm:text-sm">
            电影 {library.movies.length} · 剧集 {library.series.length}
          </span>
        {/if}
      </div>

      <div class="flex flex-wrap items-center gap-2">
        {#if library.allEntries.length > 0}
          <div
            class="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-white/10 bg-zinc-900 px-3.5 py-1.5 transition focus-within:border-white/50 sm:w-68 sm:flex-initial"
          >
            <Icon icon={mdiMagnify} size="1rem" class="shrink-0 text-zinc-400" aria-hidden />
            <input
              type="search"
              bind:value={localQuery}
              placeholder="搜索电影、剧集、S01E02、标签…"
              aria-label="搜索影视库"
              class="min-w-0 flex-1 appearance-none bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none sm:text-sm [&::-webkit-search-cancel-button]:hidden"
            />
            {#if localQuery || hub.query}
              <button
                type="button"
                onclick={clearSearch}
                aria-label="清空搜索"
                class="flex size-5 shrink-0 items-center justify-center rounded-full bg-white/10 text-zinc-300 transition hover:bg-white/20 hover:text-white"
              >
                <Icon icon={mdiClose} size="0.8rem" aria-hidden />
              </button>
            {/if}
          </div>
        {/if}

        <button
          type="button"
          onclick={() => hub.navigate('import')}
          class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:border-white/35 hover:bg-white/16 sm:text-sm"
        >
          <Icon icon={mdiCloudDownloadOutline} size="1rem" aria-hidden />
          <span>导入影视</span>
        </button>
      </div>
    </div>

    {#if library.allEntries.length > 0}
      <div class="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="tablist"
          aria-label="影视分类"
          class="flex min-w-0 items-center gap-1.5 overflow-x-auto scrollbar-hidden"
        >
          {#each CATEGORY_TABS as tab (tab.id)}
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onclick={() => (activeTab = tab.id)}
              class={[
                'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition sm:text-sm',
                activeTab === tab.id
                  ? 'border-white bg-white text-zinc-950'
                  : 'border-white/10 bg-zinc-900 text-zinc-300 hover:border-white/30 hover:text-white',
              ]}
            >
              <span>{tab.label}</span>
              <span class={['text-[11px] tabular-nums', activeTab === tab.id ? 'text-zinc-950/75' : 'text-zinc-500']}>
                {tabCounts[tab.id]}
              </span>
            </button>
          {/each}
        </div>

        <div class="flex min-w-0 items-center justify-between gap-2">
          <div
            role="group"
            aria-label="状态筛选"
            class="flex min-w-0 items-center gap-1.5 overflow-x-auto scrollbar-hidden"
          >
            {#each LOCAL_FILTERS as filterOption (filterOption.id)}
              <button
                type="button"
                aria-pressed={localFilter === filterOption.id}
                onclick={() => (localFilter = filterOption.id)}
                class={[
                  'shrink-0 rounded-full border px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition',
                  localFilter === filterOption.id
                    ? 'border-white bg-white text-zinc-950'
                    : 'border-white/10 bg-zinc-900 text-zinc-400 hover:border-white/25 hover:text-zinc-200',
                ]}
              >
                {filterOption.label}
              </button>
            {/each}
          </div>

          <div class="relative shrink-0">
            <button
              type="button"
              aria-expanded={sortMenuOpen}
              aria-haspopup="listbox"
              onclick={(event) => {
                event.stopPropagation();
                sortMenuOpen = !sortMenuOpen;
              }}
              class="inline-flex items-center gap-1 rounded-full border border-white/12 bg-zinc-900 px-3 py-1 text-xs font-medium text-zinc-200 transition hover:border-white/30 hover:text-white"
            >
              <span>{currentSortLabel}</span>
              <Icon
                icon={mdiChevronDown}
                size="0.95rem"
                class={sortMenuOpen ? 'rotate-180 transition-transform' : 'transition-transform'}
                aria-hidden
              />
            </button>

            {#if sortMenuOpen}
              <div
                role="listbox"
                aria-label="影视排序方式"
                class="absolute right-0 z-30 mt-2 w-36 overflow-hidden rounded-2xl border border-white/12 bg-zinc-900 p-1.5 shadow-2xl"
              >
                {#each SORT_OPTIONS as option (option.id)}
                  <button
                    type="button"
                    role="option"
                    aria-selected={sortBy === option.id}
                    onclick={(event) => {
                      event.stopPropagation();
                      sortBy = option.id;
                      sortMenuOpen = false;
                    }}
                    class={[
                      'flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold transition',
                      sortBy === option.id ? 'bg-white text-zinc-950' : 'text-zinc-200 hover:bg-white/10',
                    ]}
                  >
                    <span>{option.label}</span>
                    {#if sortBy === option.id}
                      <Icon icon={mdiCheck} size="0.9rem" class="text-zinc-950" aria-hidden />
                    {/if}
                  </button>
                {/each}
              </div>
            {/if}
          </div>
        </div>
      </div>
    {/if}
  </header>

  {#if hub.loading && cinemaClips.length === 0}
    <div class="flex flex-col gap-6" aria-label="正在加载影视库">
      <div class="h-56 w-full animate-pulse rounded-2xl bg-zinc-900 sm:h-68"></div>
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {#each [0, 1, 2, 3, 4, 5] as skeletonId (skeletonId)}
          <div class="flex flex-col gap-2">
            <div class="aspect-2/3 w-full animate-pulse rounded-xl bg-zinc-900"></div>
            <div class="h-3.5 w-4/5 animate-pulse rounded bg-zinc-900"></div>
            <div class="h-3 w-1/2 animate-pulse rounded bg-zinc-950"></div>
          </div>
        {/each}
      </div>
    </div>
  {:else if hub.error && cinemaClips.length === 0}
    <div
      class="flex flex-col items-center justify-center gap-4 rounded-3xl border border-white/10 bg-zinc-950 px-6 py-16 text-center"
    >
      <div class="flex size-12 items-center justify-center rounded-full bg-white/10 text-zinc-200">
        <Icon icon={mdiAlertCircleOutline} size="1.5rem" aria-hidden />
      </div>
      <div class="space-y-1">
        <h2 class="text-base font-semibold text-white">影视库加载失败</h2>
        <p class="text-sm text-zinc-400">{hub.error}</p>
      </div>
      <button
        type="button"
        onclick={() => void hub.load()}
        class="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
      >
        <Icon icon={mdiRefresh} size="1rem" aria-hidden />
        <span>重试</span>
      </button>
    </div>
  {:else if library.allEntries.length === 0}
    <div
      class="flex flex-col items-center justify-center gap-4 rounded-3xl border border-white/10 bg-zinc-950/80 px-6 py-18 text-center"
    >
      <div class="flex size-14 items-center justify-center rounded-2xl border border-white/15 bg-zinc-900 text-white">
        <Icon icon={mdiFilmstrip} size="1.8rem" aria-hidden />
      </div>
      <div class="max-w-md space-y-1.5">
        <h2 class="text-lg font-semibold text-white">暂无影视内容</h2>
        <p class="text-sm text-zinc-400">
          影视使用独立的电影与剧集媒体目录（与普通短视频分开），导入后会自动整理海报、季集与观看进度。
        </p>
      </div>
      <button
        type="button"
        onclick={() => hub.navigate('import')}
        class="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-xs font-semibold text-zinc-950 shadow-lg transition hover:bg-zinc-200 active:scale-95 sm:text-sm"
      >
        <Icon icon={mdiCloudDownloadOutline} size="1.05rem" aria-hidden />
        <span>前往导入</span>
      </button>
    </div>
  {:else if isOverviewMode}
    {#if spotlightMeta}
      <section
        aria-label="影视焦点推荐"
        class="relative overflow-hidden rounded-2xl border border-white/10 bg-zinc-900 p-4 shadow-[0_22px_60px_rgba(0,0,0,0.6)] sm:p-6"
      >
        {#if spotlightMeta.hasCover && spotlightMeta.cover}
          <img
            src={spotlightMeta.cover}
            alt=""
            aria-hidden="true"
            class="pointer-events-none absolute inset-0 size-full scale-110 object-cover opacity-28 blur-2xl"
          />
        {/if}
        <div
          aria-hidden="true"
          class="pointer-events-none absolute inset-0 bg-linear-to-r from-zinc-950/96 via-zinc-950/82 to-zinc-950/60"
        ></div>

        <div class="relative z-10 flex flex-row items-center gap-4 sm:gap-6">
          <button
            type="button"
            onclick={handleSpotlightSecondary}
            aria-label={`查看 ${spotlightMeta.title}`}
            class="w-24 shrink-0 overflow-hidden rounded-xl ring-1 ring-white/18 shadow-2xl transition hover:ring-white/55 sm:w-32 md:w-36"
          >
            <CinemaPoster
              title={spotlightMeta.title}
              category={spotlightMeta.category}
              cover={spotlightMeta.cover}
              hasCover={spotlightMeta.hasCover}
              year={spotlightMeta.year}
              compact={true}
            />
          </button>

          <div class="flex min-w-0 flex-1 flex-col gap-2 sm:gap-2.5">
            <div class="flex flex-wrap items-center gap-2">
              <span class="rounded-full border border-white/20 bg-white/12 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                {spotlightMeta.continueItem ? '继续观看' : getCinemaCategoryLabel(spotlightMeta.category)}
              </span>
              {#if spotlightMeta.infoLine}
                <span class="truncate text-xs text-zinc-300 tabular-nums">{spotlightMeta.infoLine}</span>
              {/if}
            </div>

            <h2 class="line-clamp-2 text-lg/tight font-bold tracking-tight text-white sm:text-2xl/tight md:text-3xl/tight">
              {spotlightMeta.title}
            </h2>

            {#if spotlightMeta.continueItem}
              <p class="truncate text-xs font-medium text-zinc-200 sm:text-sm">
                {spotlightMeta.continueItem.subtitle}
                {#if display.duration && display.progress && spotlightMeta.continueItem.remainingSeconds > 0}
                  · 剩余 {formatCinemaDuration(spotlightMeta.continueItem.remainingSeconds)}
                {/if}
              </p>
            {:else if spotlightMeta.caption}
              <p class="line-clamp-2 max-w-2xl text-xs/relaxed text-zinc-300 sm:text-sm/relaxed">
                {spotlightMeta.caption}
              </p>
            {/if}

            {#if display.progress && spotlightMeta.continueItem && spotlightMeta.continueItem.progressPercent > 0}
              <div class="h-1.5 max-w-md overflow-hidden rounded-full bg-white/20">
                <div
                  class="h-full rounded-full bg-white"
                  style:width={`${spotlightMeta.continueItem.progressPercent}%`}
                ></div>
              </div>
            {/if}

            <div class="mt-1 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onclick={handleSpotlightPrimaryPlay}
                class="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-zinc-950 shadow-lg transition hover:bg-zinc-200 active:scale-95 sm:px-5 sm:text-sm"
              >
                <Icon icon={mdiPlay} size="1.05rem" aria-hidden />
                <span>{spotlightMeta.continueItem ? '继续播放' : '立即播放'}</span>
              </button>

              <button
                type="button"
                onclick={handleSpotlightSecondary}
                class="inline-flex items-center gap-1.5 rounded-full border border-white/18 bg-white/8 px-3.5 py-2 text-xs font-medium text-white backdrop-blur-xs transition hover:border-white/40 hover:bg-white/16 sm:text-sm"
              >
                <Icon
                  icon={spotlightMeta.entry.kind === 'series' ? mdiPlaylistPlay : mdiInformationOutline}
                  size="1rem"
                  aria-hidden
                />
                <span>{spotlightMeta.entry.kind === 'series' ? '选季 / 选集' : '影片详情'}</span>
              </button>
            </div>
          </div>
        </div>
      </section>
    {/if}

    {#if library.continueWatching.length > 0}
      {@render shelfRow(
        '继续观看',
        library.continueWatching.map((item) => item.entry),
        {
          showCategoryBadge: true,
          continueItems: library.continueWatching,
        },
      )}
    {/if}

    {#if library.recentlyAdded.length > 0}
      {@render shelfRow('最近添加', library.recentlyAdded.slice(0, 18), {
        showCategoryBadge: true,
      })}
    {/if}

    {#if library.movies.length > 0}
      {@render shelfRow(
        '电影',
        library.movies.slice(0, 18).map((item): CinemaEntry => ({ kind: 'single', item })),
        { tabTarget: 'movie' },
      )}
    {/if}

    {#if library.series.length > 0}
      {@render shelfRow(
        '剧集',
        library.series.slice(0, 18).map((series): CinemaEntry => ({ kind: 'series', series })),
        { tabTarget: 'series' },
      )}
    {/if}
  {:else}
    {#if effectiveQuery}
      <div
        class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/15 bg-zinc-900 px-4 py-2.5 text-xs text-zinc-300 sm:text-sm"
      >
        <span>
          搜索：<strong class="font-semibold text-white">「{effectiveQuery}」</strong> · 共 {filteredEntries.length} 部
        </span>
        <button
          type="button"
          onclick={clearSearch}
          class="rounded-full border border-white/15 bg-white/8 px-3 py-1 text-xs font-medium text-white transition hover:bg-white/16"
        >
          清除搜索
        </button>
      </div>
    {/if}

    {#if filteredEntries.length === 0}
      <div
        class="flex flex-col items-center justify-center gap-4 rounded-3xl border border-white/10 bg-zinc-950 px-6 py-16 text-center"
      >
        <div class="flex size-12 items-center justify-center rounded-full border border-white/12 bg-zinc-900 text-zinc-300">
          <Icon icon={mdiFilmstrip} size="1.5rem" aria-hidden />
        </div>
        <div class="space-y-1">
          <h2 class="text-base font-semibold text-white">没有找到匹配的影视内容</h2>
          <p class="text-sm text-zinc-400">尝试切换分类、状态筛选或清除搜索关键词。</p>
        </div>
        <button
          type="button"
          onclick={resetAllFilters}
          class="rounded-full bg-white px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
        >
          重置全部筛选
        </button>
      </div>
    {:else}
      <div
        class="cinema-grid gap-3 sm:gap-4"
        style={`--cols-base:${colsBase};--cols-sm:${colsSm};--cols-md:${colsMd};--cols-lg:${colsLg};--cols-xl:${colsXl};`}
      >
        {#each visibleGridEntries as entry (getEntryId(entry))}
          <CinemaCard
            {hub}
            {entry}
            showCategoryBadge={activeTab === 'all'}
            onOpenSeries={openSeriesModal}
            onOpenDetail={openDetailModal}
          />
        {/each}
      </div>

      {#if hasMoreGrid}
        <div class="flex items-center justify-center pt-2">
          <button
            type="button"
            onclick={() => (visibleCount = Math.min(filteredEntries.length, visibleCount + batchSize))}
            class="inline-flex items-center gap-2 rounded-full border border-white/12 bg-zinc-900 px-5 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/35 hover:text-white sm:text-sm"
          >
            <span>加载更多</span>
            <span class="text-zinc-400 tabular-nums">({visibleGridEntries.length} / {filteredEntries.length})</span>
          </button>
        </div>
      {/if}
    {/if}
  {/if}
</section>

{#if activeSeries}
  <CinemaSeriesModal {hub} series={activeSeries} onClose={() => (activeSeriesId = null)} />
{/if}

{#if activeDetailItem}
  <CinemaDetailModal {hub} item={activeDetailItem} onClose={() => (activeDetailId = null)} />
{/if}

<style>
  .cinema-grid {
    display: grid;
    grid-template-columns: repeat(var(--cols-base, 2), minmax(0, 1fr));
  }

  @media (min-width: 640px) {
    .cinema-grid {
      grid-template-columns: repeat(var(--cols-sm, 3), minmax(0, 1fr));
    }
  }

  @media (min-width: 768px) {
    .cinema-grid {
      grid-template-columns: repeat(var(--cols-md, 4), minmax(0, 1fr));
    }
  }

  @media (min-width: 1024px) {
    .cinema-grid {
      grid-template-columns: repeat(var(--cols-lg, 5), minmax(0, 1fr));
    }
  }

  @media (min-width: 1280px) {
    .cinema-grid {
      grid-template-columns: repeat(var(--cols-xl, 6), minmax(0, 1fr));
    }
  }
</style>
