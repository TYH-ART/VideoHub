<script lang="ts">
  import { Route } from '#lib/route.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { getDimensions } from '#lib/utils/asset-utils.ts';
  import { AssetMediaSize } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import {
    mdiAlertCircleOutline,
    mdiChevronLeft,
    mdiChevronRight,
    mdiImageMultipleOutline,
    mdiPlay,
    mdiPlayCircleOutline,
    mdiPlaylistPlay,
    mdiRefresh,
    mdiStar,
    mdiVideoOffOutline,
  } from '@mdi/js';
  import { untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import ClipCard, {
    getClipCoverUrl,
    getClipGradientStyle,
    getClipInitials,
    getClipSlideCount,
    hasClipCover,
    isSlideshowClip,
    readVideoHubMeta,
  } from './ClipCard.svelte';
  import PlatformIcon from './PlatformIcon.svelte';
  import { artwork } from './artwork.svelte.ts';
  import { display } from './display.svelte.ts';
  import {
    normalizeHeroAuthor,
    rankHeroClips,
    readHeroHistory,
    recordHeroHistory,
    writeHeroHistory,
  } from './hero-ranking.ts';
  import { getSourceLabel } from './library-helpers.ts';
  import type { Clip, HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  const shuffle = $derived(display.shuffleHome || hub.homeRevision > 0);
  const ranking = new Map<string, number>();
  function rank(id: string) {
    if (!ranking.has(id)) ranking.set(id, Math.random());
    return ranking.get(id)!;
  }
  function getHeroStorage(): Storage | null {
    try {
      return typeof sessionStorage === 'undefined' ? null : sessionStorage;
    } catch {
      return null;
    }
  }
  function createHeroSeed(): number {
    return Math.floor(Math.random() * 0x100000000);
  }
  const heroVisitSeed = createHeroSeed();
  const heroVisitHistory = readHeroHistory(getHeroStorage());
  let lastHeroRecordKey = '';
  let heroIndex = $state(0);
  let heroCustomFailed = $state(false);
  let heroPreviewFailed = $state(false);
  let heroFallbackFailed = $state(false);
  let detectedHeroPortrait = $state<boolean | null>(null);

  const PLATFORM_SECTIONS = [
    { id: 'bilibili', label: '哔哩哔哩', portrait: false },
    { id: 'douyin', label: '抖音', portrait: true },
    { id: 'youtube', label: 'YouTube', portrait: false },
    { id: 'x', label: 'X', portrait: false },
    { id: 'instagram', label: 'Instagram', portrait: true },
    { id: 'other', label: '其他', portrait: false },
  ];

  function resolveAuthor(clip: Clip): string {
    return organizer.author(clip.id).trim() || clip.author.trim();
  }

  function hasEffectiveCover(clip: Clip): boolean {
    return Boolean(artwork.cover(clip.id).trim()) || hasClipCover(clip);
  }

  function isPortraitClip(clip: Clip): boolean {
    if (clip.asset?.width && clip.asset?.height) {
      return clip.asset.height > clip.asset.width;
    }
    const meta = readVideoHubMeta(clip.asset);
    if (meta?.width && meta?.height) {
      return meta.height > meta.width;
    }
    const exifInfo = clip.asset?.exifInfo;
    if (exifInfo?.exifImageWidth && exifInfo?.exifImageHeight) {
      const dimensions = getDimensions(exifInfo);
      if (dimensions.width && dimensions.height) {
        return dimensions.height > dimensions.width;
      }
    }
    return clip.source === 'douyin' || clip.source === 'instagram';
  }

  function isLikelyBlackCover(clip: Clip): boolean {
    if (artwork.cover(clip.id).trim()) {
      return false;
    }
    const thumbhash = clip.asset?.thumbhash;
    if (!thumbhash) {
      return false;
    }
    try {
      const normalized = thumbhash.replaceAll('-', '+').replaceAll('_', '/');
      const binary = atob(normalized);
      if (binary.length === 0) {
        return false;
      }
      const luminance = (binary.codePointAt(0) ?? 0) & 0x3f;
      return luminance <= 5;
    } catch {
      return false;
    }
  }

  function formatDuration(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) {
      return '00:00';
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

  const landscapeCols = $derived(Math.max(2, Math.round(display.columns(4))));
  const portraitCols = $derived(Math.max(2, Math.round(display.columns(5))));
  const landscapeMdCols = $derived(Math.min(3, landscapeCols));
  const landscapeLgCols = $derived(Math.min(4, landscapeCols));
  const portraitMdCols = $derived(Math.min(4, portraitCols));
  const portraitLgCols = $derived(Math.min(5, portraitCols));

  const visibleClips = $derived(hub.clips.filter((clip) => !organizer.hidden(clip.id)));

  const normalizedTerms = $derived.by(() => {
    const trimmed = hub.query.trim().toLowerCase();
    return trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
  });

  const searchableClips = $derived.by(() => {
    if (normalizedTerms.length === 0) {
      return shuffle && (hub.source === 'all' || hub.homeRevision > 0)
        ? [...visibleClips].sort((a, b) => rank(a.id) - rank(b.id))
        : visibleClips;
    }
    return visibleClips.filter((clip) => {
      const haystack = [clip.title, resolveAuthor(clip), getSourceLabel(clip.source), ...clip.tags]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return normalizedTerms.every((term) => haystack.includes(term));
    });
  });

  const heroClips = $derived.by(() => {
    const sourceClips = normalizedTerms.length === 0 ? visibleClips : searchableClips;
    if (sourceClips.length === 0 || hub.assembling) {
      return [] as Clip[];
    }
    const history = untrack(() => hub.history);
    const candidates = sourceClips.map((clip) => {
      const author = resolveAuthor(clip);
      return {
        item: clip,
        id: clip.id,
        author,
        hasGoodCover: hasEffectiveCover(clip) && !isLikelyBlackCover(clip),
        unseen: !history[clip.id]?.time,
        portrait: isPortraitClip(clip),
        preference: hub.preference(clip),
        pinned: hub.pinned.includes(author),
      };
    });
    return rankHeroClips(candidates, {
      limit: 5,
      preferUnseen: display.preferUnseen,
      shuffle: display.shuffleHome,
      seed: heroVisitSeed,
      recent: heroVisitHistory,
    });
  });

  const safeHeroIndex = $derived(heroClips.length > 0 ? heroIndex % heroClips.length : 0);
  const currentHero = $derived<Clip | null>(heroClips[safeHeroIndex] ?? null);

  const rightShelfClips = $derived.by(() => {
    if (searchableClips.length <= 1) {
      return [] as Clip[];
    }
    let candidates: Clip[];
    if (searchableClips.length >= 9) {
      const heroIds = new Set(heroClips.map((clip) => clip.id));
      const nonHeroClips = searchableClips.filter((clip) => !heroIds.has(clip.id));
      candidates =
        nonHeroClips.length >= 4 ? nonHeroClips : searchableClips.filter((clip) => clip.id !== currentHero?.id);
    } else {
      candidates = searchableClips.filter((clip) => clip.id !== currentHero?.id);
    }
    return [...candidates]
      .sort((a, b) => {
        const coverDiff = Number(hasEffectiveCover(b)) - Number(hasEffectiveCover(a));
        if (coverDiff !== 0) {
          return coverDiff;
        }
        return Number(isLikelyBlackCover(a)) - Number(isLikelyBlackCover(b));
      })
      .slice(0, 4);
  });

  const heroCustomCover = $derived(currentHero ? artwork.cover(currentHero.id).trim() : '');
  const heroFallbackCover = $derived(currentHero ? getClipCoverUrl(currentHero) : '');
  const heroHasCoverMeta = $derived(currentHero ? hasClipCover(currentHero) : false);

  const heroPreviewUrl = $derived(
    currentHero && heroHasCoverMeta
      ? getAssetMediaUrl({
          id: currentHero.id,
          size: AssetMediaSize.Preview,
          cacheKey: currentHero.asset?.thumbhash,
        })
      : '',
  );

  const heroSrc = $derived.by(() => {
    if (!currentHero) {
      return '';
    }
    if (heroCustomCover && !heroCustomFailed) {
      return heroCustomCover;
    }
    if (!heroHasCoverMeta) {
      return '';
    }
    if (!heroPreviewFailed && heroPreviewUrl) {
      return heroPreviewUrl;
    }
    if (!heroFallbackFailed && heroFallbackCover) {
      return heroFallbackCover;
    }
    return '';
  });

  const heroAuthor = $derived(currentHero ? resolveAuthor(currentHero) : '');
  const heroPublished = $derived(currentHero && display.date ? display.published(currentHero).trim() : '');
  const heroSlideCount = $derived(currentHero ? getClipSlideCount(currentHero) : 0);
  const isHeroSlideshow = $derived(currentHero ? isSlideshowClip(currentHero) : false);
  const heroGradient = $derived(currentHero ? getClipGradientStyle(currentHero) : '');
  const heroInitials = $derived(currentHero ? getClipInitials(currentHero) : { titleInitial: '影', authorInitial: '' });
  const heroAuthorInitial = $derived(
    heroAuthor ? (Array.from(heroAuthor)[0]?.toUpperCase() ?? '') : heroInitials.authorInitial,
  );
  const isHeroPortrait = $derived(currentHero ? (detectedHeroPortrait ?? isPortraitClip(currentHero)) : false);
  const heroHistory = $derived(currentHero ? hub.history[currentHero.id] : undefined);
  const isContinueWatching = $derived(Boolean(heroHistory && heroHistory.time > 0));
  const heroTotalDuration = $derived(
    currentHero ? (currentHero.duration > 0 ? currentHero.duration : (heroHistory?.duration ?? 0)) : 0,
  );
  const heroProgressPercent = $derived.by(() => {
    if (!heroHistory || heroHistory.time <= 0 || heroTotalDuration <= 0) {
      return 0;
    }
    return Math.min(100, Math.max(4, Math.round((heroHistory.time / heroTotalDuration) * 100)));
  });
  const heroRemainingSeconds = $derived(
    heroHistory && heroTotalDuration > heroHistory.time ? heroTotalDuration - heroHistory.time : 0,
  );

  const activePlatformSections = $derived.by(() => {
    const sections = PLATFORM_SECTIONS.map((platform) => ({
      ...platform,
      clips: searchableClips.filter((clip) => clip.source === platform.id),
    })).filter((section) => section.clips.length > 0);

    const onlyOneSection = sections.length === 1;
    return sections.map((section) => {
      const baseCols = section.portrait ? portraitCols : landscapeCols;
      const limit = onlyOneSection ? baseCols * 2 : baseCols;
      return {
        ...section,
        visibleClips: section.clips.slice(0, limit),
      };
    });
  });

  $effect(() => {
    if (hub.assembling || hub.loading || hub.query || hub.source !== 'all') {
      return;
    }
    const leadHero = heroClips[0];
    if (!leadHero) {
      return;
    }
    const author = resolveAuthor(leadHero);
    const recordKey = `${leadHero.id}:${normalizeHeroAuthor(author)}`;
    if (recordKey === lastHeroRecordKey) {
      return;
    }
    lastHeroRecordKey = recordKey;
    const nextHistory = recordHeroHistory(heroVisitHistory, {
      clipId: leadHero.id,
      author,
    });
    writeHeroHistory(getHeroStorage(), nextHistory);
  });

  $effect(() => {
    void currentHero?.id;
    void heroCustomCover;
    void heroHasCoverMeta;
    heroCustomFailed = false;
    heroPreviewFailed = false;
    heroFallbackFailed = false;
    detectedHeroPortrait = null;
  });

  function prevHero(event: MouseEvent) {
    event.stopPropagation();
    if (heroClips.length <= 1) {
      return;
    }
    heroIndex = (safeHeroIndex - 1 + heroClips.length) % heroClips.length;
  }

  function nextHero(event: MouseEvent) {
    event.stopPropagation();
    if (heroClips.length <= 1) {
      return;
    }
    heroIndex = (safeHeroIndex + 1) % heroClips.length;
  }

  function handleHeroImageLoad(event: Event) {
    const image = event.currentTarget as HTMLImageElement | null;
    if (!image || image.naturalWidth <= 0 || image.naturalHeight <= 0) {
      return;
    }
    detectedHeroPortrait = image.naturalHeight > image.naturalWidth;
  }

  function handleHeroImageError() {
    if (heroCustomCover && !heroCustomFailed) {
      heroCustomFailed = true;
      return;
    }
    if (!heroPreviewFailed) {
      heroPreviewFailed = true;
      return;
    }
    heroFallbackFailed = true;
  }
</script>

<div class="space-y-6 pb-8">
  {#if hub.assembling || (hub.loading && visibleClips.length === 0)}
    <div class="space-y-6" aria-label="正在加载首页内容">
      <div class="hero-split grid grid-cols-1 gap-4">
        <div class="aspect-video animate-pulse rounded-2xl bg-zinc-900/90 lg:aspect-auto lg:h-full lg:min-h-72"></div>
        <div class="grid grid-cols-2 gap-3.5">
          {#each [0, 1, 2, 3] as index (index)}
            <div class="space-y-2">
              <div class="aspect-video animate-pulse rounded-xl bg-zinc-900/90"></div>
              <div class="h-3.5 w-4/5 animate-pulse rounded bg-zinc-900"></div>
              <div class="h-3 w-1/2 animate-pulse rounded bg-zinc-900"></div>
            </div>
          {/each}
        </div>
      </div>

      <div
        class="shelf-grid shelf-grid-landscape"
        style:--cols-md={landscapeMdCols}
        style:--cols-lg={landscapeLgCols}
        style:--cols-xl={landscapeCols}
      >
        {#each [0, 1, 2, 3, 4, 5] as index (index)}
          <div class="space-y-2">
            <div class="aspect-video animate-pulse rounded-xl bg-zinc-900/90"></div>
            <div class="h-4 w-5/6 animate-pulse rounded bg-zinc-900"></div>
            <div class="h-3 w-1/2 animate-pulse rounded bg-zinc-900"></div>
          </div>
        {/each}
      </div>
    </div>
  {:else if hub.error && visibleClips.length === 0}
    <div
      class="flex min-h-72 items-center justify-center rounded-2xl border border-white/8 bg-zinc-900/60 p-6 text-center"
    >
      <div class="flex max-w-sm flex-col items-center gap-3.5">
        <div class="flex size-12 items-center justify-center rounded-full bg-rose-500/15 text-rose-300">
          <Icon icon={mdiAlertCircleOutline} size="1.6rem" aria-hidden />
        </div>
        <div class="space-y-1">
          <h2 class="text-base font-semibold text-white">加载视频失败</h2>
          <p class="text-sm text-zinc-400">{hub.error}</p>
        </div>
        <button
          type="button"
          onclick={() => void hub.load()}
          class="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-200"
        >
          <Icon icon={mdiRefresh} size="1rem" aria-hidden />
          <span>重新加载</span>
        </button>
      </div>
    </div>
  {:else if visibleClips.length === 0}
    <div
      class="flex min-h-80 items-center justify-center rounded-2xl border border-white/8 bg-zinc-900/50 p-6 text-center"
    >
      <div class="flex max-w-sm flex-col items-center gap-3.5">
        <div class="flex size-14 items-center justify-center rounded-full bg-white/6 text-zinc-300">
          <Icon icon={mdiVideoOffOutline} size="1.75rem" aria-hidden />
        </div>
        <div class="space-y-1">
          <h2 class="text-base font-semibold text-white">暂无视频内容</h2>
          <p class="text-sm text-zinc-400">导入视频到媒体库后，首页会自动按平台整理呈现</p>
        </div>
        <button
          type="button"
          onclick={() => void hub.load()}
          class="inline-flex items-center gap-1.5 rounded-full border border-white/14 bg-white/8 px-4 py-2 text-sm font-medium text-white transition hover:bg-white/14"
        >
          <Icon icon={mdiRefresh} size="1rem" aria-hidden />
          <span>刷新列表</span>
        </button>
      </div>
    </div>
  {:else}
    {#if searchableClips.length === 0}
      <div
        class="flex min-h-72 items-center justify-center rounded-2xl border border-white/8 bg-zinc-900/50 p-6 text-center"
      >
        <div class="flex max-w-sm flex-col items-center gap-3">
          <div class="flex size-12 items-center justify-center rounded-full bg-white/6 text-zinc-300">
            <Icon icon={mdiVideoOffOutline} size="1.6rem" aria-hidden />
          </div>
          <div class="space-y-1">
            <h2 class="text-base font-semibold text-white">未找到匹配「{hub.query.trim()}」的视频</h2>
            <p class="text-sm text-zinc-400">试试搜索其他标题、作者或标签关键词</p>
          </div>
          <button
            type="button"
            onclick={() => {
              hub.query = '';
            }}
            class="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
          >
            清空搜索
          </button>
        </div>
      </div>
    {:else}
      {#if currentHero}
        <section
          aria-label="首屏推荐"
          class={rightShelfClips.length > 0 ? 'hero-split grid grid-cols-1 gap-4' : 'max-w-4xl'}
        >
          <div
            class={[
              'hero-card relative aspect-video overflow-hidden rounded-2xl bg-zinc-950 ring-1 ring-white/10',
              rightShelfClips.length > 0 ? 'lg:aspect-auto lg:h-full lg:min-h-72' : '',
            ]}
          >
            <button
              type="button"
              onclick={() => hub.play(currentHero)}
              aria-label={`${isContinueWatching ? '继续播放' : '立即播放'} ${currentHero.title || '视频'}`}
              class="absolute inset-0 block size-full overflow-hidden text-left focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-none"
            >
              {#if heroSrc}
                {#if isHeroPortrait}
                  <img
                    src={heroSrc}
                    alt=""
                    aria-hidden="true"
                    class="pointer-events-none absolute inset-0 size-full scale-110 object-cover opacity-50 blur-2xl brightness-75"
                  />
                {/if}
                <img
                  src={heroSrc}
                  alt={currentHero.title || heroAuthor || '焦点视频封面'}
                  onload={handleHeroImageLoad}
                  onerror={handleHeroImageError}
                  class={['hero-cover relative size-full', isHeroPortrait ? 'object-contain py-3' : 'object-cover']}
                />
              {:else}
                <div class="hero-cover relative size-full overflow-hidden" style:background-image={heroGradient}>
                  <div
                    aria-hidden="true"
                    class="pointer-events-none absolute -top-12 right-8 size-48 rounded-full border border-white/8 bg-white/4"
                  ></div>
                  <div
                    aria-hidden="true"
                    class="pointer-events-none absolute right-10 bottom-14 hidden items-center gap-3 sm:flex"
                  >
                    <div
                      class="flex size-20 items-center justify-center rounded-3xl border border-white/16 bg-white/8 text-3xl font-bold text-white/90 shadow-2xl backdrop-blur-sm"
                    >
                      {heroInitials.titleInitial}
                    </div>
                    {#if heroAuthorInitial}
                      <div
                        class="flex size-12 items-center justify-center rounded-2xl border border-white/14 bg-black/35 text-lg font-semibold text-white backdrop-blur-sm"
                      >
                        {heroAuthorInitial}
                      </div>
                    {/if}
                  </div>
                  <div
                    aria-hidden="true"
                    class="pointer-events-none absolute top-4 right-4 flex items-center gap-2 sm:hidden"
                  >
                    <div
                      class="flex size-11 items-center justify-center rounded-2xl border border-white/16 bg-white/10 text-lg font-bold text-white/90 backdrop-blur-sm"
                    >
                      {heroInitials.titleInitial}
                    </div>
                  </div>
                </div>
              {/if}

              <div
                class="pointer-events-none absolute inset-0 z-2 bg-linear-to-t from-black/92 via-black/38 to-black/15"
              ></div>
              {#if isHeroPortrait}
                <div
                  class="pointer-events-none absolute inset-0 z-2 bg-linear-to-r from-black/78 via-black/28 to-transparent"
                ></div>
              {/if}

              <div class="pointer-events-none absolute top-3.5 left-3.5 z-3 flex items-center gap-2 sm:top-4 sm:left-4">
                <span
                  class="inline-flex items-center gap-1.5 rounded-full border border-white/14 bg-black/55 px-3 py-1 text-xs font-medium text-white/95 backdrop-blur-md"
                >
                  <Icon
                    icon={isContinueWatching ? mdiPlayCircleOutline : mdiStar}
                    size="0.95rem"
                    class="text-white"
                    aria-hidden
                  />
                  <span>{isContinueWatching ? '继续观看' : '精选推荐'}</span>
                </span>

                {#if isHeroSlideshow}
                  <span
                    class="inline-flex items-center gap-1 rounded-full border border-white/14 bg-black/55 px-2.5 py-1 text-xs font-medium text-white/90 tabular-nums backdrop-blur-md"
                  >
                    <Icon icon={mdiImageMultipleOutline} size="0.85rem" aria-hidden />
                    <span>{heroSlideCount > 0 ? `${heroSlideCount}图` : '图文'}</span>
                  </span>
                {/if}
              </div>

              <div class="pointer-events-none absolute inset-x-0 bottom-0 z-3 p-4 sm:p-5">
                <h2
                  class="line-clamp-2 max-w-xl text-xl/tight font-bold tracking-tight text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)] sm:text-2xl/tight xl:text-[26px]/tight"
                >
                  {currentHero.title.trim() || '未命名视频'}
                </h2>

                <div class="mt-2.5 flex flex-wrap items-center gap-2">
                  <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-white sm:text-sm">
                    <Icon icon={mdiPlay} size="1.05rem" class="text-white" aria-hidden />
                    <span>{isContinueWatching ? '继续播放' : '立即播放'}</span>
                  </span>
                  {#if display.author && heroAuthor}
                    <span class="text-xs text-white/75 drop-shadow-xs">· {heroAuthor}</span>
                  {/if}
                  {#if heroPublished}
                    <span class="text-xs text-white/60 tabular-nums drop-shadow-xs">· {heroPublished}</span>
                  {/if}
                </div>

                {#if (display.progress && isContinueWatching && heroProgressPercent > 0) || (display.duration && heroTotalDuration > 0)}
                  <div class="mt-3 flex items-center gap-3 pr-20 sm:pr-24">
                    {#if display.progress && isContinueWatching && heroProgressPercent > 0}
                      <div class="h-1 flex-1 overflow-hidden rounded-full bg-white/24">
                        <div
                          class="h-full rounded-full bg-white transition-[width] duration-300"
                          style:width={`${heroProgressPercent}%`}
                        ></div>
                      </div>
                      {#if display.duration && heroRemainingSeconds > 0}
                        <span class="shrink-0 text-xs font-medium text-white/85 tabular-nums drop-shadow-xs">
                          剩余 {formatDuration(heroRemainingSeconds)}
                        </span>
                      {/if}
                    {:else if display.duration && heroTotalDuration > 0}
                      <div class="h-1 flex-1 overflow-hidden rounded-full bg-white/18"></div>
                      <span class="shrink-0 text-xs font-medium text-white/80 tabular-nums drop-shadow-xs">
                        时长 {formatDuration(heroTotalDuration)}
                      </span>
                    {/if}
                  </div>
                {/if}
              </div>
            </button>

            {#if heroClips.length > 1}
              <div class="absolute right-3.5 bottom-3.5 z-4 flex items-center gap-2 sm:right-4 sm:bottom-4">
                <button
                  type="button"
                  aria-label="上一个焦点视频"
                  onclick={prevHero}
                  class="flex size-8 items-center justify-center rounded-full border border-white/18 bg-black/55 text-white backdrop-blur-md transition hover:border-white/38 hover:bg-white/20 active:scale-95 sm:size-9"
                >
                  <Icon icon={mdiChevronLeft} size="1.15rem" aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label="下一个焦点视频"
                  onclick={nextHero}
                  class="flex size-8 items-center justify-center rounded-full border border-white/18 bg-black/55 text-white backdrop-blur-md transition hover:border-white/38 hover:bg-white/20 active:scale-95 sm:size-9"
                >
                  <Icon icon={mdiChevronRight} size="1.15rem" aria-hidden />
                </button>
              </div>
            {/if}
          </div>

          {#if rightShelfClips.length > 0}
            <div class="grid grid-cols-2 content-start gap-3 sm:gap-3.5">
              {#each rightShelfClips as clip (clip.id)}
                <ClipCard {hub} {clip} compact={true} />
              {/each}
            </div>
          {/if}
        </section>
      {/if}

      {#each activePlatformSections as section (section.id)}
        <section aria-label={section.label} class="space-y-3.5 pt-1">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <PlatformIcon source={section.id} sizeClass="size-5 sm:size-[22px]" />
              <h2 class="text-base font-semibold tracking-tight text-white sm:text-lg">
                <button type="button" class="hover:text-sky-300" onclick={() => hub.navigate('home', section.id)}>
                  {section.label}
                </button>
              </h2>
              <span class="rounded-full bg-white/8 px-2 py-0.5 text-[11px] font-medium text-zinc-400 tabular-nums">
                {section.clips.length}
              </span>
            </div>

            <div class="flex items-center gap-3">
              {#if section.id === 'douyin'}
                <a
                  href={Route.videohub()}
                  onclick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    event.preventDefault();
                    void goto(Route.videohub(), { state: { hubBack: true } });
                  }}
                  class="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/6 px-3 py-1 text-xs font-medium text-zinc-100 transition hover:border-white/35 hover:bg-white/14 hover:text-white"
                >
                  <Icon icon={mdiPlaylistPlay} size="1rem" aria-hidden />
                  <span>连续播放</span>
                </a>
              {/if}
            </div>
          </div>

          <div
            class={section.portrait ? 'shelf-grid shelf-grid-portrait' : 'shelf-grid shelf-grid-landscape'}
            style:--cols-md={section.portrait ? portraitMdCols : landscapeMdCols}
            style:--cols-lg={section.portrait ? portraitLgCols : landscapeLgCols}
            style:--cols-xl={section.portrait ? portraitCols : landscapeCols}
          >
            {#each section.visibleClips as clip (clip.id)}
              <ClipCard {hub} {clip} portrait={section.portrait} />
            {/each}
          </div>
        </section>
      {/each}
    {/if}
  {/if}
</div>

<style>
  @media (min-width: 1024px) {
    .hero-split {
      grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr);
      align-items: stretch;
    }
  }

  .shelf-grid {
    display: grid;
    gap: 1rem;
  }

  .shelf-grid-landscape {
    grid-template-columns: repeat(1, minmax(0, 1fr));
  }

  .shelf-grid-portrait {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.75rem;
  }

  @media (min-width: 560px) {
    .shelf-grid-landscape {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .shelf-grid-portrait {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.875rem;
    }
  }

  @media (min-width: 768px) {
    .shelf-grid-landscape {
      grid-template-columns: repeat(var(--cols-md, 3), minmax(0, 1fr));
    }

    .shelf-grid-portrait {
      grid-template-columns: repeat(var(--cols-md, 4), minmax(0, 1fr));
      gap: 1rem;
    }
  }

  @media (min-width: 1024px) {
    .shelf-grid-landscape {
      grid-template-columns: repeat(var(--cols-lg, 4), minmax(0, 1fr));
    }

    .shelf-grid-portrait {
      grid-template-columns: repeat(var(--cols-lg, 5), minmax(0, 1fr));
    }
  }

  @media (min-width: 1280px) {
    .shelf-grid-landscape {
      grid-template-columns: repeat(var(--cols-xl, 6), minmax(0, 1fr));
    }

    .shelf-grid-portrait {
      grid-template-columns: repeat(var(--cols-xl, 8), minmax(0, 1fr));
    }
  }
</style>
