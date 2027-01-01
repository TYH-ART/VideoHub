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
    mdiFilmstrip,
    mdiPlay,
    mdiPlayCircleOutline,
    mdiPlaylistPlay,
    mdiRefresh,
    mdiStar,
    mdiVideoOffOutline,
  } from '@mdi/js';
  import ClipCard from './ClipCard.svelte';
  import type { Clip, HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  const BATCH_SIZE = 48;

  let heroIndex = $state(0);
  let heroPreviewFailed = $state(false);
  let heroFallbackFailed = $state(false);
  let detectedHeroPortrait = $state<boolean | null>(null);
  let visibleCount = $state(BATCH_SIZE);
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

  function isPortraitClip(clip: Clip): boolean {
    if (clip.asset?.width && clip.asset?.height) {
      return clip.asset.height > clip.asset.width;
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

  const normalizedTerms = $derived.by(() => {
    const trimmed = hub.query.trim().toLowerCase();
    return trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
  });

  const searchableClips = $derived.by(() => {
    if (normalizedTerms.length === 0) {
      return hub.clips;
    }
    return hub.clips.filter((clip) => {
      const haystack = [clip.title, clip.author, getSourceLabel(clip.source), ...clip.tags]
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

    const withHistory: Clip[] = [];
    const withoutHistory: Clip[] = [];

    for (const clip of searchableClips) {
      const entry = hub.history[clip.id];
      if (entry && entry.time > 0) {
        withHistory.push(clip);
      } else {
        withoutHistory.push(clip);
      }
    }

    withHistory.sort((a, b) => {
      const orientationDiff = Number(isPortraitClip(a)) - Number(isPortraitClip(b));
      if (orientationDiff !== 0) {
        return orientationDiff;
      }
      return (hub.history[b.id]?.at ?? 0) - (hub.history[a.id]?.at ?? 0);
    });

    withoutHistory.sort((a, b) => {
      const blackDiff = Number(isLikelyBlackCover(a)) - Number(isLikelyBlackCover(b));
      if (blackDiff !== 0) {
        return blackDiff;
      }
      const orientationDiff = Number(isPortraitClip(a)) - Number(isPortraitClip(b));
      if (orientationDiff !== 0) {
        return orientationDiff;
      }
      const prefDiff = hub.preference(b) - hub.preference(a);
      if (prefDiff !== 0) {
        return prefDiff;
      }
      const pinDiff = Number(hub.pinned.includes(b.author)) - Number(hub.pinned.includes(a.author));
      if (pinDiff !== 0) {
        return pinDiff;
      }
      return Number(Boolean(b.cover)) - Number(Boolean(a.cover));
    });

    const limit = Math.min(5, searchableClips.length);
    return [...withHistory, ...withoutHistory].slice(0, limit);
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
      candidates = nonHeroClips.length >= 4 ? nonHeroClips : searchableClips.filter((clip) => clip.id !== currentHero?.id);
    } else {
      candidates = searchableClips.filter((clip) => clip.id !== currentHero?.id);
    }
    return [...candidates]
      .sort((a, b) => Number(isLikelyBlackCover(a)) - Number(isLikelyBlackCover(b)))
      .slice(0, 4);
  });

  const heroPreviewUrl = $derived(
    currentHero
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
    if (!heroPreviewFailed && heroPreviewUrl) {
      return heroPreviewUrl;
    }
    if (!heroFallbackFailed && currentHero.cover) {
      return currentHero.cover;
    }
    return '';
  });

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
    return sections.map((section) => ({
      ...section,
      visibleClips: section.clips.slice(0, section.portrait ? (onlyOneSection ? 10 : 5) : onlyOneSection ? 8 : 4),
    }));
  });

  const singlePlatformClips = $derived(
    hub.source === 'all' ? [] : searchableClips.filter((clip) => clip.source === hub.source),
  );
  const visibleSinglePlatformClips = $derived(singlePlatformClips.slice(0, visibleCount));
  const hasMoreSinglePlatform = $derived(visibleCount < singlePlatformClips.length);
  const activePlatformLabel = $derived(getSourceLabel(hub.source));

  $effect(() => {
    void hub.source;
    void hub.query;
    visibleCount = BATCH_SIZE;
  });

  function loadMoreSinglePlatform() {
    if (visibleCount >= singlePlatformClips.length) {
      return;
    }
    visibleCount = Math.min(singlePlatformClips.length, visibleCount + BATCH_SIZE);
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
    void currentHero?.id;
    heroPreviewFailed = false;
    heroFallbackFailed = false;
    detectedHeroPortrait = null;
  });

  function selectSourceTab(sourceId: string) {
    hub.source = sourceId;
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
      <path
        d="M7.5 4.2L10 6.8M16.5 4.2L14 6.8"
        stroke="#FB7299"
        stroke-width="2"
        stroke-linecap="round"
      />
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
  <nav aria-label="平台切换" class="border-b border-white/6">
    <div role="tablist" aria-label="视频平台" class="flex scrollbar-hidden items-center gap-6 overflow-x-auto sm:gap-8">
      {#each SOURCE_TABS as tab (tab.id)}
        <button
          type="button"
          role="tab"
          aria-selected={hub.source === tab.id}
          onclick={() => selectSourceTab(tab.id)}
          class={[
            'relative inline-flex shrink-0 items-center gap-2 pb-3 text-sm whitespace-nowrap transition-colors focus-visible:outline-none sm:text-[15px]',
            hub.source === tab.id ? 'font-semibold text-white' : 'font-medium text-zinc-400 hover:text-zinc-100',
          ]}
        >
          {#if tab.id !== 'all'}
            {@render platformIcon(tab.id, 'size-[18px]')}
          {/if}
          <span>{tab.label}</span>
          {#if hub.source === tab.id}
            <span class="absolute inset-x-0 bottom-0 h-[3px] rounded-full bg-[#49deb2]"></span>
          {/if}
        </button>
      {/each}
    </div>
  </nav>

  {#if hub.loading && hub.clips.length === 0}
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

      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {#each [0, 1, 2, 3] as index (index)}
          <div class="space-y-2">
            <div class="aspect-video animate-pulse rounded-xl bg-zinc-900/90"></div>
            <div class="h-4 w-5/6 animate-pulse rounded bg-zinc-900"></div>
            <div class="h-3 w-1/2 animate-pulse rounded bg-zinc-900"></div>
          </div>
        {/each}
      </div>
    </div>
  {:else if hub.error && hub.clips.length === 0}
    <div class="flex min-h-72 items-center justify-center rounded-2xl border border-white/8 bg-zinc-900/60 p-6 text-center">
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
          class="inline-flex items-center gap-1.5 rounded-full bg-[#49deb2] px-4 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-[#6ae8c3]"
        >
          <Icon icon={mdiRefresh} size="1rem" aria-hidden />
          <span>重新加载</span>
        </button>
      </div>
    </div>
  {:else if hub.clips.length === 0}
    <div class="flex min-h-80 items-center justify-center rounded-2xl border border-white/8 bg-zinc-900/50 p-6 text-center">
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
      <div class="flex min-h-72 items-center justify-center rounded-2xl border border-white/8 bg-zinc-900/50 p-6 text-center">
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
            class="rounded-full bg-white/10 px-4 py-1.5 text-xs font-medium text-white transition hover:bg-white/16"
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
              class="absolute inset-0 block size-full overflow-hidden text-left focus-visible:ring-2 focus-visible:ring-[#49deb2] focus-visible:outline-none"
            >
              {#if heroSrc}
                {#if isHeroPortrait}
                  <img
                    src={heroSrc}
                    alt=""
                    aria-hidden="true"
                    class="pointer-events-none absolute inset-0 size-full scale-110 object-cover opacity-50 blur-2xl brightness-75 saturate-125"
                  />
                  <div class="relative z-1 flex size-full items-center justify-center px-10 py-3 sm:px-16 sm:py-4">
                    <img
                      src={heroSrc}
                      alt={currentHero.title || currentHero.author || '焦点视频封面'}
                      onload={handleHeroImageLoad}
                      onerror={handleHeroImageError}
                      class="hero-cover max-h-full w-auto max-w-full rounded-lg object-contain shadow-[0_14px_44px_rgba(0,0,0,0.8)] ring-1 ring-white/12"
                    />
                  </div>
                {:else}
                  <img
                    src={heroSrc}
                    alt={currentHero.title || currentHero.author || '焦点视频封面'}
                    onload={handleHeroImageLoad}
                    onerror={handleHeroImageError}
                    class="hero-cover size-full object-cover"
                  />
                {/if}
              {:else}
                <div class="flex size-full items-center justify-center bg-linear-to-br from-zinc-800 via-zinc-900 to-black text-zinc-600">
                  <Icon icon={mdiFilmstrip} size="3rem" aria-hidden />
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

              <div class="pointer-events-none absolute top-3.5 left-3.5 z-3 sm:top-4 sm:left-4">
                <span
                  class="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-black/50 px-3 py-1 text-xs font-medium text-white/95 backdrop-blur-md"
                >
                  <Icon
                    icon={isContinueWatching ? mdiPlayCircleOutline : mdiStar}
                    size="0.95rem"
                    class={isContinueWatching ? 'text-white' : 'text-[#49deb2]'}
                    aria-hidden
                  />
                  <span>{isContinueWatching ? '继续观看' : '精选推荐'}</span>
                </span>
              </div>

              <div class="pointer-events-none absolute inset-x-0 bottom-0 z-3 p-4 sm:p-5">
                <h2 class="line-clamp-2 max-w-xl text-xl/tight font-bold tracking-tight text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)] sm:text-2xl/tight xl:text-[26px]/tight">
                  {currentHero.title.trim() || '未命名视频'}
                </h2>

                <div class="mt-2.5 flex flex-wrap items-center gap-2.5">
                  <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-white sm:text-sm">
                    <Icon icon={mdiPlay} size="1.05rem" class="text-[#49deb2]" aria-hidden />
                    <span>{isContinueWatching ? '继续播放' : '立即播放'}</span>
                  </span>
                  {#if currentHero.author.trim()}
                    <span class="text-xs text-white/70 drop-shadow-xs">· {currentHero.author.trim()}</span>
                  {/if}
                </div>

                <div class="mt-3 flex items-center gap-3 pr-20 sm:pr-24">
                  {#if isContinueWatching && heroProgressPercent > 0}
                    <div class="h-1 flex-1 overflow-hidden rounded-full bg-white/24">
                      <div
                        class="h-full rounded-full bg-[#49deb2] transition-[width] duration-300"
                        style:width={`${heroProgressPercent}%`}
                      ></div>
                    </div>
                    {#if heroRemainingSeconds > 0}
                      <span class="shrink-0 text-xs font-medium text-white/85 tabular-nums drop-shadow-xs">
                        剩余 {formatDuration(heroRemainingSeconds)}
                      </span>
                    {/if}
                  {:else if heroTotalDuration > 0}
                    <div class="h-1 flex-1 overflow-hidden rounded-full bg-white/18"></div>
                    <span class="shrink-0 text-xs font-medium text-white/80 tabular-nums drop-shadow-xs">
                      时长 {formatDuration(heroTotalDuration)}
                    </span>
                  {/if}
                </div>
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
                  class="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/6 px-3 py-1 text-xs font-medium text-zinc-100 transition hover:border-[#49deb2]/50 hover:bg-[#49deb2]/14 hover:text-[#7ef2cf]"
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
            class={section.portrait
              ? 'grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5'
              : 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4'}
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
        <div class="flex items-center gap-2.5">
          {@render platformIcon(hub.source, 'size-6')}
          <h2 class="text-lg font-semibold tracking-tight text-white">{activePlatformLabel}</h2>
          <span class="rounded-full bg-white/8 px-2.5 py-0.5 text-xs font-medium text-zinc-400 tabular-nums">
            {singlePlatformClips.length} 个视频
          </span>
        </div>

        <div class="flex items-center gap-3">
          {#if hub.source === 'douyin' && singlePlatformClips.length > 0}
            <a
              href={Route.videohub()}
              class="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/6 px-3.5 py-1.5 text-xs font-medium text-zinc-100 transition hover:border-[#49deb2]/50 hover:bg-[#49deb2]/14 hover:text-[#7ef2cf]"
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

      {#if singlePlatformClips.length > 0}
        <div
          class={hub.source === 'douyin'
            ? 'grid grid-cols-2 gap-3.5 sm:grid-cols-3 sm:gap-4 md:grid-cols-4 lg:grid-cols-5'
            : 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4'}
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
              class="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/6 px-5 py-2 text-xs font-medium text-zinc-200 transition hover:border-[#49deb2]/50 hover:bg-white/12 hover:text-white sm:text-sm"
            >
              <span>加载更多</span>
              <span class="text-zinc-400 tabular-nums">({visibleSinglePlatformClips.length} / {singlePlatformClips.length})</span>
            </button>
          </div>
        {/if}
      {:else}
        <div class="flex min-h-72 items-center justify-center rounded-2xl border border-white/8 bg-zinc-900/45 p-6 text-center">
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
                  class="rounded-full bg-[#49deb2] px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-[#6ae8c3]"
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

  .hero-cover {
    transition: transform 500ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .hero-card:hover .hero-cover {
    transform: scale(1.02);
  }
</style>
