<script lang="ts">
  import { Route } from '#lib/route.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import { getDimensions } from '#lib/utils/asset-utils.ts';
  import { AssetMediaSize } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import {
    mdiAlertCircleOutline,
    mdiBookmark,
    mdiBookmarkOutline,
    mdiChevronLeft,
    mdiChevronRight,
    mdiFilmstrip,
    mdiHeart,
    mdiHeartOutline,
    mdiImageMultipleOutline,
    mdiInformationOutline,
    mdiPlay,
    mdiPlayCircleOutline,
    mdiPlaylistPlay,
    mdiRefresh,
    mdiStar,
    mdiVideoOffOutline,
    mdiViewGridOutline,
  } from '@mdi/js';
  import { untrack } from 'svelte';
  import ClipCard, {
    getClipCoverUrl,
    getClipGradientStyle,
    getClipInitials,
    getClipSlideCount,
    hasClipCover,
    isSlideshowClip,
    readVideoHubMeta,
  } from './ClipCard.svelte';
  import { artwork } from './artwork.svelte.ts';
  import { display } from './display.svelte.ts';
  import type { Clip, HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  type PlatformFilter = 'all' | 'liked' | 'saved';

  let { hub }: Props = $props();

  const shuffle = $derived(display.shuffleHome || hub.homeRevision > 0);
  const ranking = new Map<string, number>();
  function rank(id: string) {
    if (!ranking.has(id)) ranking.set(id, Math.random());
    return ranking.get(id)!;
  }
  let previous = '';
  const lastKey = 'videohub:lastHero';
  try {
    previous = sessionStorage.getItem(lastKey) ?? '';
  } catch {}
  let heroIndex = $state(0);
  let heroCustomFailed = $state(false);
  let heroPreviewFailed = $state(false);
  let heroFallbackFailed = $state(false);
  let detectedHeroPortrait = $state<boolean | null>(null);
  let platformFilter = $state<PlatformFilter>('all');
  let loadedBatches = $state(1);
  let loadMoreSentinel = $state<HTMLElement | undefined>(undefined);

  const SOURCE_TABS = [
    { id: 'all', label: '综合' },
    { id: 'bilibili', label: '哔哩哔哩' },
    { id: 'douyin', label: '抖音' },
    { id: 'youtube', label: 'YouTube' },
  ];

  const PLATFORM_SECTIONS = [
    { id: 'bilibili', label: '哔哩哔哩', portrait: false },
    { id: 'douyin', label: '抖音', portrait: true },
    { id: 'youtube', label: 'YouTube', portrait: false },
    { id: 'other', label: '其他', portrait: false },
  ];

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
    return clip.source === 'douyin';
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
  const batchSize = $derived(Math.max(12, Math.round(display.batch || 72)));
  const visibleLimit = $derived(loadedBatches * batchSize);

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
    if (searchableClips.length === 0) {
      return [] as Clip[];
    }

    if (hub.assembling) return [];
    const history = untrack(() => hub.history);
    const scored = searchableClips.map((clip) => ({
      clip,
      score:
        (hasEffectiveCover(clip) && !isLikelyBlackCover(clip) ? 12 : 0) +
        (display.preferUnseen && !history[clip.id]?.time ? 6 : 0) +
        (isPortraitClip(clip) ? 0 : 3) +
        hub.preference(clip) +
        Number(hub.pinned.includes(resolveAuthor(clip))) +
        (shuffle ? rank(clip.id) * 3 : 0),
    }));
    scored.sort((a, b) => b.score - a.score);
    if (shuffle && scored.length > 1 && scored[0].clip.id === previous) {
      [scored[0], scored[1]] = [scored[1], scored[0]];
    }
    return scored.slice(0, 5).map((entry) => entry.clip);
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

  const singlePlatformClips = $derived(
    hub.source === 'all' ? [] : searchableClips.filter((clip) => clip.source === hub.source),
  );
  const platformLikedClips = $derived(singlePlatformClips.filter((clip) => hub.platformLiked(clip)));
  const platformSavedClips = $derived(singlePlatformClips.filter((clip) => hub.platformSaved(clip)));
  const filteredSinglePlatformClips = $derived.by(() => {
    if (platformFilter === 'liked') {
      return platformLikedClips;
    }
    if (platformFilter === 'saved') {
      return platformSavedClips;
    }
    return singlePlatformClips;
  });
  const visibleSinglePlatformClips = $derived(filteredSinglePlatformClips.slice(0, visibleLimit));
  const hasMoreSinglePlatform = $derived(visibleLimit < filteredSinglePlatformClips.length);
  const activePlatformLabel = $derived(getSourceLabel(hub.source));

  $effect(() => {
    void hub.source;
    platformFilter = 'all';
  });

  $effect(() => {
    void hub.source;
    void hub.query;
    void platformFilter;
    loadedBatches = 1;
  });

  function loadMoreSinglePlatform() {
    if (!hasMoreSinglePlatform) {
      return;
    }
    loadedBatches += 1;
  }

  $effect(() => {
    const sentinel = loadMoreSentinel;
    if (!sentinel || !hasMoreSinglePlatform || typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadMoreSinglePlatform();
        }
      },
      { rootMargin: '320px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  });

  $effect(() => {
    const id = currentHero?.id;
    if (id && !hub.query && hub.source === 'all') {
      try {
        sessionStorage.setItem(lastKey, id);
      } catch {}
    }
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

  function selectSourceTab(sourceId: string) {
    hub.source = sourceId;
    platformFilter = 'all';
    heroIndex = 0;
  }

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

{#snippet platformIcon(source: string, sizeClass = 'size-5')}
  {#if source === 'bilibili'}
    <svg viewBox="0 0 24 24" fill="none" class={sizeClass} aria-hidden="true">
      <path d="M7.5 4.2L10 6.8M16.5 4.2L14 6.8" stroke="#FB7299" stroke-width="2" stroke-linecap="round" />
      <rect x="3" y="6.8" width="18" height="13" rx="3.4" stroke="#FB7299" stroke-width="2" />
      <path d="M8.5 11.4V14.2M15.5 11.4V14.2" stroke="#FB7299" stroke-width="2.1" stroke-linecap="round" />
    </svg>
  {:else if source === 'douyin'}
    <svg viewBox="0 0 24 24" fill="none" class={sizeClass} aria-hidden="true">
      <path
        d="M14.2 3.5V14.2A3.6 3.6 0 1 1 10.6 10.6"
        stroke="#25F4EE"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        transform="translate(-0.8 0)"
      />
      <path
        d="M14.2 3.5C14.7 6.1 16.5 7.9 19.2 8.2"
        stroke="#25F4EE"
        stroke-width="2.2"
        stroke-linecap="round"
        transform="translate(-0.8 0)"
      />
      <path
        d="M14.2 3.5V14.2A3.6 3.6 0 1 1 10.6 10.6"
        stroke="#FE2C55"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        transform="translate(0.8 0.4)"
      />
      <path
        d="M14.2 3.5C14.7 6.1 16.5 7.9 19.2 8.2"
        stroke="#FE2C55"
        stroke-width="2.2"
        stroke-linecap="round"
        transform="translate(0.8 0.4)"
      />
      <path
        d="M14.2 3.5V14.2A3.6 3.6 0 1 1 10.6 10.6M14.2 3.5C14.7 6.1 16.5 7.9 19.2 8.2"
        stroke="#FFFFFF"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  {:else if source === 'youtube'}
    <svg viewBox="0 0 24 24" fill="none" class={sizeClass} aria-hidden="true">
      <rect x="2" y="5" width="20" height="14" rx="4" fill="#FF1A1A" />
      <path d="M10 9L15.6 12L10 15V9Z" fill="#FFFFFF" />
    </svg>
  {:else}
    <Icon icon={mdiFilmstrip} size="1.2rem" class="text-zinc-300" aria-hidden />
  {/if}
{/snippet}

<div class="space-y-6 pb-8">
  <nav aria-label="平台切换" class="flex items-center gap-2 border-b border-white/8">
    <div role="tablist" aria-label="视频平台" class="flex scrollbar-hidden items-center gap-3 overflow-x-auto sm:gap-4">
      {#each SOURCE_TABS as tab (tab.id)}
        <button
          type="button"
          role="tab"
          aria-label={tab.label}
          title={tab.label}
          aria-selected={hub.source === tab.id}
          onclick={() => selectSourceTab(tab.id)}
          class={[
            'relative inline-flex size-11 shrink-0 items-center justify-center transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white',
            hub.source === tab.id ? 'font-semibold text-white' : 'font-medium text-zinc-400 hover:text-zinc-100',
          ]}
        >
          {#if tab.id === 'all'}
            <Icon icon={mdiViewGridOutline} size="1.35rem" aria-hidden />
          {:else}
            {@render platformIcon(tab.id, 'size-6')}
          {/if}
          {#if hub.source === tab.id}
            <span class="absolute inset-x-2 bottom-0 h-[3px] rounded-full bg-white"></span>
          {/if}
        </button>
      {/each}
    </div>
  </nav>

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
  {:else if hub.source === 'all'}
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
              {@render platformIcon(section.id, 'size-5 sm:size-[22px]')}
              <h2 class="text-base font-semibold tracking-tight text-white sm:text-lg">{section.label}</h2>
              <span class="rounded-full bg-white/8 px-2 py-0.5 text-[11px] font-medium text-zinc-400 tabular-nums">
                {section.clips.length}
              </span>
            </div>

            <div class="flex items-center gap-3">
              {#if section.id === 'douyin'}
                <a
                  href={Route.videohub()}
                  class="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/6 px-3 py-1 text-xs font-medium text-zinc-100 transition hover:border-white/35 hover:bg-white/14 hover:text-white"
                >
                  <Icon icon={mdiPlaylistPlay} size="1rem" aria-hidden />
                  <span>连续播放</span>
                </a>
              {/if}

              <button
                type="button"
                onclick={() => hub.navigate('library', section.id)}
                class="inline-flex items-center gap-0.5 text-xs font-medium text-zinc-400 transition hover:text-white sm:text-sm"
              >
                <span>查看全部</span>
                <Icon icon={mdiChevronRight} size="1rem" aria-hidden />
              </button>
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
  {:else}
    <section aria-label={activePlatformLabel} class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="tablist"
          aria-label={`${activePlatformLabel}分类筛选`}
          class="flex scrollbar-hidden items-center gap-2 overflow-x-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={platformFilter === 'all'}
            onclick={() => {
              platformFilter = 'all';
            }}
            class={[
              'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs whitespace-nowrap transition sm:text-sm',
              platformFilter === 'all'
                ? 'border-white bg-white font-semibold text-zinc-950'
                : 'border-white/10 bg-white/6 font-medium text-zinc-300 hover:border-white/25 hover:bg-white/12 hover:text-white',
            ]}
          >
            <span>全部</span>
            <span
              class={[
                'rounded-full px-1.5 text-[11px]/4 tabular-nums',
                platformFilter === 'all' ? 'bg-black/15 text-zinc-950' : 'bg-white/10 text-zinc-400',
              ]}
            >
              {singlePlatformClips.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={platformFilter === 'liked'}
            title="包含平台导入点赞与本地点赞标记"
            onclick={() => {
              platformFilter = 'liked';
            }}
            class={[
              'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs whitespace-nowrap transition sm:text-sm',
              platformFilter === 'liked'
                ? 'border-white bg-white font-semibold text-zinc-950'
                : 'border-white/10 bg-white/6 font-medium text-zinc-300 hover:border-white/25 hover:bg-white/12 hover:text-white',
            ]}
          >
            <Icon
              icon={platformFilter === 'liked' ? mdiHeart : mdiHeartOutline}
              size="0.95rem"
              class={platformFilter === 'liked' ? 'text-zinc-950' : 'text-zinc-300'}
              aria-hidden
            />
            <span>点赞</span>
            <span
              class={[
                'rounded-full px-1.5 text-[11px]/4 tabular-nums',
                platformFilter === 'liked' ? 'bg-black/15 text-zinc-950' : 'bg-white/10 text-zinc-400',
              ]}
            >
              {platformLikedClips.length}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={platformFilter === 'saved'}
            title="包含平台导入收藏与本地默认收藏"
            onclick={() => {
              platformFilter = 'saved';
            }}
            class={[
              'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs whitespace-nowrap transition sm:text-sm',
              platformFilter === 'saved'
                ? 'border-white bg-white font-semibold text-zinc-950'
                : 'border-white/10 bg-white/6 font-medium text-zinc-300 hover:border-white/25 hover:bg-white/12 hover:text-white',
            ]}
          >
            <Icon
              icon={platformFilter === 'saved' ? mdiBookmark : mdiBookmarkOutline}
              size="0.95rem"
              class={platformFilter === 'saved' ? 'text-zinc-950' : 'text-zinc-300'}
              aria-hidden
            />
            <span>收藏</span>
            <span
              class={[
                'rounded-full px-1.5 text-[11px]/4 tabular-nums',
                platformFilter === 'saved' ? 'bg-black/15 text-zinc-950' : 'bg-white/10 text-zinc-400',
              ]}
            >
              {platformSavedClips.length}
            </span>
          </button>
        </div>

        <div class="flex items-center gap-3">
          {#if hub.source === 'douyin' && filteredSinglePlatformClips.length > 0}
            <a
              href={Route.videohub()}
              class="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/6 px-3.5 py-1.5 text-xs font-medium text-zinc-100 transition hover:border-white/35 hover:bg-white/14 hover:text-white"
            >
              <Icon icon={mdiPlaylistPlay} size="1rem" aria-hidden />
              <span>连续播放</span>
            </a>
          {/if}

          <button
            type="button"
            onclick={() => hub.navigate('library', hub.source)}
            class="inline-flex items-center gap-0.5 text-xs font-medium text-zinc-400 transition hover:text-white sm:text-sm"
          >
            <span>查看全部</span>
            <Icon icon={mdiChevronRight} size="1rem" aria-hidden />
          </button>
        </div>
      </div>

      {#if platformFilter !== 'all'}
        <div
          class="flex items-center gap-2 rounded-xl border border-white/8 bg-white/4 px-3 py-2 text-xs text-zinc-300"
        >
          <Icon icon={mdiInformationOutline} size="0.95rem" class="shrink-0 text-zinc-200" aria-hidden />
          <span>
            {platformFilter === 'liked'
              ? '当前「点赞」筛选包含平台导入点赞记录与本地点赞，导入记录不会自动转为个人喜好或默认收藏。'
              : '当前「收藏」筛选包含平台导入收藏记录与本地默认收藏，导入记录不会自动转为个人喜好或默认收藏。'}
          </span>
        </div>
      {/if}

      {#if filteredSinglePlatformClips.length > 0}
        <div
          class={hub.source === 'douyin' ? 'shelf-grid shelf-grid-portrait' : 'shelf-grid shelf-grid-landscape'}
          style:--cols-md={hub.source === 'douyin' ? portraitMdCols : landscapeMdCols}
          style:--cols-lg={hub.source === 'douyin' ? portraitLgCols : landscapeLgCols}
          style:--cols-xl={hub.source === 'douyin' ? portraitCols : landscapeCols}
        >
          {#each visibleSinglePlatformClips as clip (clip.id)}
            <ClipCard {hub} {clip} portrait={hub.source === 'douyin'} />
          {/each}
        </div>

        {#if hasMoreSinglePlatform}
          <div bind:this={loadMoreSentinel} class="flex items-center justify-center pt-3 pb-1">
            <button
              type="button"
              onclick={loadMoreSinglePlatform}
              class="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/6 px-5 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/35 hover:bg-white/12 hover:text-white sm:text-sm"
            >
              <span>加载更多</span>
              <span class="text-zinc-400 tabular-nums">
                ({visibleSinglePlatformClips.length} / {filteredSinglePlatformClips.length})
              </span>
            </button>
          </div>
        {/if}
      {:else if singlePlatformClips.length > 0}
        <div
          class="flex min-h-64 items-center justify-center rounded-2xl border border-white/8 bg-zinc-900/45 p-6 text-center"
        >
          <div class="flex max-w-sm flex-col items-center gap-3.5">
            <div class="flex size-12 items-center justify-center rounded-2xl border border-white/10 bg-white/5">
              <Icon
                icon={platformFilter === 'liked' ? mdiHeartOutline : mdiBookmarkOutline}
                size="1.5rem"
                class="text-zinc-200"
                aria-hidden
              />
            </div>
            <div class="space-y-1">
              <h3 class="text-base font-semibold text-white">
                暂无{activePlatformLabel}{platformFilter === 'liked' ? '点赞' : '收藏'}视频
              </h3>
              <p class="text-sm text-zinc-400">
                {platformFilter === 'liked'
                  ? '此处会聚合展示平台导入点赞与本地点赞标记，暂未发现相关视频'
                  : '此处会聚合展示平台导入收藏与本地默认收藏，暂未发现相关视频'}
              </p>
            </div>
            <button
              type="button"
              onclick={() => {
                platformFilter = 'all';
              }}
              class="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
            >
              查看全部 ({singlePlatformClips.length})
            </button>
          </div>
        </div>
      {:else}
        <div
          class="flex min-h-72 items-center justify-center rounded-2xl border border-white/8 bg-zinc-900/45 p-6 text-center"
        >
          <div class="flex max-w-sm flex-col items-center gap-3.5">
            <div class="flex size-14 items-center justify-center rounded-2xl border border-white/10 bg-white/5">
              {@render platformIcon(hub.source, 'size-7')}
            </div>
            <div class="space-y-1">
              <h3 class="text-base font-semibold text-white">
                {hub.query.trim()
                  ? `在${activePlatformLabel}中未找到匹配「${hub.query.trim()}」的视频`
                  : `暂无${activePlatformLabel}视频`}
              </h3>
              <p class="text-sm text-zinc-400">
                {hub.query.trim()
                  ? '可以尝试修改搜索关键词，或返回综合视图浏览全部内容'
                  : `当前媒体库暂无${activePlatformLabel}来源视频，导入同步后将在此展示`}
              </p>
            </div>
            <div class="flex flex-wrap items-center justify-center gap-2.5">
              {#if hub.query.trim()}
                <button
                  type="button"
                  onclick={() => {
                    hub.query = '';
                  }}
                  class="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200"
                >
                  清空搜索
                </button>
              {/if}
              <button
                type="button"
                onclick={() => selectSourceTab('all')}
                class="rounded-full border border-white/14 bg-white/8 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-white/16"
              >
                返回综合
              </button>
              <button
                type="button"
                onclick={() => hub.navigate('library', hub.source)}
                class="rounded-full border border-white/10 bg-transparent px-4 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/8 hover:text-white"
              >
                前往视频库
              </button>
            </div>
          </div>
        </div>
      {/if}
    </section>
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
