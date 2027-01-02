import { factory } from '#test/unit/factories.ts';
import { AssetTypeEnum, type AssetResponseDto } from '@immich/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCinemaLibrary,
  classifyCinemaClip,
  filterAndSortCinemaEntries,
  formatEpisodeCode,
  getHubCinemaClips,
  getLocalPreference,
  getLocalSaved,
  getPublishedYear,
  getSeriesWatchSummary,
  hasClipCover,
  isEntrySaved,
  parseSeriesPlacement,
  resolveClipCover,
  setCinemaTestAdapters,
  setLocalSaved,
  type VideoHubAssetMeta,
} from './CinemaHelpers.ts';
import { folders } from './folders.svelte.ts';
import { collectFolderSavedIds, isClipSaved } from './library-helpers.ts';
import { HubModel, type Clip } from './model.svelte.ts';

function makeVideoClip(options: {
  id: string;
  title?: string;
  author?: string;
  duration?: number;
  cover?: string;
  originalPath?: string;
  originalFileName?: string;
  fileCreatedAt?: string;
  isFavorite?: boolean;
  tags?: string[];
  videohub?: Partial<VideoHubAssetMeta>;
}): Clip {
  const baseAsset = factory.asset({
    id: options.id,
    type: AssetTypeEnum.Video,
    originalPath: options.originalPath ?? `/cinema/${options.id}.mp4`,
    originalFileName: options.originalFileName ?? `${options.id}.mp4`,
    fileCreatedAt: options.fileCreatedAt ?? '2026-06-01T12:00:00.000Z',
    isFavorite: options.isFavorite ?? false,
    duration: options.duration !== undefined ? options.duration * 1000 : null,
  });

  const asset = options.videohub
    ? ({ ...baseAsset, videohub: options.videohub } as AssetResponseDto)
    : baseAsset;

  return {
    id: options.id,
    source: 'other',
    title: options.title ?? options.id,
    author: options.author ?? '',
    tags: options.tags ?? [],
    duration: options.duration ?? 0,
    cover: options.cover ?? `https://example.test/cover/${options.id}.jpg`,
    url: `https://example.test/video/${options.id}.mp4`,
    asset,
  };
}

describe('CinemaHelpers', () => {
  afterEach(() => {
    setCinemaTestAdapters({ organizer: null, display: null, artwork: null });
  });

  it('reads hub.cinemaClips independently from hub.clips without falling back to regular clips', () => {
    const hub = new HubModel();
    const regularClip = makeVideoClip({
      id: 'reg-1',
      title: '普通视频',
      videohub: { kind: 'bilibili', hasCover: true },
    });
    const cinemaClip = makeVideoClip({
      id: 'cin-1',
      title: '院线电影',
      videohub: { kind: 'movie', hasCover: true },
    });

    hub.clips = [regularClip];
    expect(hub.clips.map((clip) => clip.id)).toEqual(['reg-1']);
    expect(hub.cinemaClips).toEqual([]);
    expect(getHubCinemaClips(hub)).toEqual([]);

    hub.clips = [regularClip, cinemaClip];
    expect(hub.clips.map((clip) => clip.id)).toEqual(['reg-1']);
    expect(hub.cinemaClips.map((clip) => clip.id)).toEqual(['cin-1']);
    expect(getHubCinemaClips(hub).map((clip) => clip.id)).toEqual(['cin-1']);
  });

  it('only includes exact videohub.kind movie or series and ignores long videos of any other kind', () => {
    const movie = makeVideoClip({
      id: 'm1',
      duration: 600,
      videohub: { kind: 'movie', hasCover: true },
    });
    const seriesEp = makeVideoClip({
      id: 's1',
      duration: 900,
      videohub: { kind: 'series', hasCover: true },
    });
    const longBilibili = makeVideoClip({
      id: 'l1',
      duration: 7200,
      videohub: { kind: 'bilibili', hasCover: true },
    });
    const slideshow = makeVideoClip({
      id: 'sl1',
      duration: 3600,
      videohub: {
        kind: 'slideshow',
        slides: [{ image: 'https://example.test/1.jpg' }],
      },
    });
    const noKindLong = makeVideoClip({
      id: 'nk1',
      duration: 5400,
    });

    expect(classifyCinemaClip(movie)).toBe('movie');
    expect(classifyCinemaClip(seriesEp)).toBe('series');
    expect(classifyCinemaClip(longBilibili)).toBeNull();
    expect(classifyCinemaClip(slideshow)).toBeNull();
    expect(classifyCinemaClip(noKindLong)).toBeNull();
  });

  it('treats videohub.hasCover=false or empty cover as missing cover and supports artwork.cover overrides', () => {
    const noCoverFlag = makeVideoClip({
      id: 'nc1',
      cover: 'https://example.test/should-not-use.jpg',
      videohub: { kind: 'movie', hasCover: false },
    });
    const emptyCover = makeVideoClip({
      id: 'nc2',
      cover: '',
      videohub: { kind: 'movie', hasCover: true },
    });
    const validCover = makeVideoClip({
      id: 'vc1',
      cover: 'https://example.test/poster.jpg',
      videohub: { kind: 'movie', hasCover: true },
    });

    expect(hasClipCover(noCoverFlag)).toBe(false);
    expect(hasClipCover(emptyCover)).toBe(false);
    expect(hasClipCover(validCover)).toBe(true);

    const customArtwork = {
      avatar: () => '',
      cover: (id: string) => (id === 'nc1' ? 'https://example.test/custom-cover.jpg' : ''),
      editAvatar: () => {},
      captureCover: () => Promise.resolve(true),
      clearAvatar: () => {},
      clearCover: () => {},
    };
    expect(resolveClipCover(noCoverFlag, customArtwork)).toEqual({
      cover: 'https://example.test/custom-cover.jpg',
      hasCover: true,
      hasCustomCover: true,
    });
  });

  it('keeps real published date empty when videohub.published is absent', () => {
    const withoutPublished = makeVideoClip({
      id: 'np1',
      fileCreatedAt: '2026-06-01T12:00:00.000Z',
      videohub: { kind: 'movie', hasCover: false, published: '' },
    });
    const withPublished = makeVideoClip({
      id: 'wp1',
      fileCreatedAt: '2026-06-01T12:00:00.000Z',
      videohub: { kind: 'movie', hasCover: false, published: '2014-11-07' },
    });

    const library = buildCinemaLibrary([withoutPublished, withPublished], {});
    const itemNoDate = library.movies.find((m) => m.id === 'np1')!;
    const itemWithDate = library.movies.find((m) => m.id === 'wp1')!;

    expect(itemNoDate.published).toBe('');
    expect(getPublishedYear(itemNoDate.published)).toBe('');
    expect(itemWithDate.published).toBe('2014-11-07');
    expect(getPublishedYear(itemWithDate.published)).toBe('2014');
  });

  it('groups series by folder and S01E02 or 第X集 across season folders and sorts episodes', () => {
    const ep2 = makeVideoClip({
      id: 'bb-s1e2',
      title: 'Cat in the Bag',
      duration: 2800,
      originalPath: '/cinema/series/Breaking Bad/Season 01/Breaking.Bad.S01E02.mp4',
      videohub: { kind: 'series', hasCover: true },
    });
    const ep1 = makeVideoClip({
      id: 'bb-s1e1',
      title: 'Pilot',
      duration: 3400,
      originalPath: '/cinema/series/Breaking Bad/Season 01/Breaking.Bad.S01E01.mp4',
      videohub: { kind: 'series', hasCover: true },
    });
    const s2e1 = makeVideoClip({
      id: 'bb-s2e1',
      title: 'Seven Thirty-Seven',
      duration: 2850,
      originalPath: '/cinema/series/Breaking Bad/Season 02/Breaking.Bad.S02E01.mp4',
      videohub: { kind: 'series', hasCover: true },
    });

    const zhEp12 = makeVideoClip({
      id: 'tb-12',
      title: '第十二集 古筝行动',
      duration: 2700,
      originalPath: '/cinema/series/三体/第十二集.mp4',
      videohub: { kind: 'series', hasCover: false },
    });
    const zhEp2 = makeVideoClip({
      id: 'tb-2',
      title: '第2集 射手与农场主',
      duration: 2600,
      originalPath: '/cinema/series/三体/第2集.mp4',
      videohub: { kind: 'series', hasCover: false },
    });

    expect(formatEpisodeCode(1, 2)).toBe('S01E02');
    expect(parseSeriesPlacement(zhEp12).episode).toBe(12);

    const library = buildCinemaLibrary([ep2, ep1, s2e1, zhEp12, zhEp2], {});
    expect(library.series).toHaveLength(2);

    const bb = library.series.find((item) => item.title === 'Breaking Bad')!;
    expect(bb.seasonCount).toBe(2);
    expect(bb.episodeCount).toBe(3);
    expect(bb.seasons.map((season) => season.season)).toEqual([1, 2]);
    expect(bb.seasons[0].episodes.map((ep) => ep.clip.id)).toEqual(['bb-s1e1', 'bb-s1e2']);
    expect(bb.orderedClips.map((clip) => clip.id)).toEqual(['bb-s1e1', 'bb-s1e2', 'bb-s2e1']);

    const threeBody = library.series.find((item) => item.title === '三体')!;
    expect(threeBody.hasCover).toBe(false);
    expect(threeBody.orderedClips.map((clip) => clip.id)).toEqual(['tb-2', 'tb-12']);
  });

  it('respects organizer.hidden and organizer.author when building library', () => {
    const m1 = makeVideoClip({
      id: 'm1',
      title: '隐藏电影',
      author: '原作者',
      videohub: { kind: 'movie', hasCover: false },
    });
    const m2 = makeVideoClip({
      id: 'm2',
      title: '保留电影',
      author: '原作者',
      videohub: { kind: 'movie', hasCover: false },
    });

    const library = buildCinemaLibrary([m1, m2], {}, {
      organizer: {
        hidden: (id) => id === 'm1',
        author: (id) => (id === 'm2' ? '整理后导演' : ''),
        open: () => {},
      },
    });

    expect(library.movies).toHaveLength(1);
    expect(library.movies[0].id).toBe('m2');
    expect(library.movies[0].author).toBe('整理后导演');
  });

  it('computes Plex-style continue watching and advances to next episode when current is finished', () => {
    const ep1 = makeVideoClip({
      id: 'ep-1',
      title: '第一集',
      duration: 2400,
      originalPath: '/tv/Severance/S01E01.mp4',
      videohub: { kind: 'series', hasCover: true },
    });
    const ep2 = makeVideoClip({
      id: 'ep-2',
      title: '第二集',
      duration: 2400,
      originalPath: '/tv/Severance/S01E02.mp4',
      videohub: { kind: 'series', hasCover: true },
    });

    const inProgressHistory = {
      'ep-1': { time: 1200, duration: 2400, at: 1700000001000 },
    };
    const libInProgress = buildCinemaLibrary([ep1, ep2], inProgressHistory);
    expect(libInProgress.continueWatching).toHaveLength(1);
    expect(libInProgress.continueWatching[0].activeClip.id).toBe('ep-1');
    expect(libInProgress.continueWatching[0].queueClips.map((clip) => clip.id)).toEqual(['ep-1', 'ep-2']);
    expect(libInProgress.continueWatching[0].progressPercent).toBe(50);

    const completedEp1History = {
      'ep-1': { time: 2396, duration: 2400, at: 1700000002000 },
    };
    const libUpNext = buildCinemaLibrary([ep1, ep2], completedEp1History);
    const summary = getSeriesWatchSummary(libUpNext.series[0], completedEp1History);
    expect(summary.watchedEpisodes).toBe(1);
    expect(summary.activeEpisode?.clip.id).toBe('ep-2');
    expect(libUpNext.continueWatching[0].queueClips.map((clip) => clip.id)).toEqual(['ep-2']);
  });

  it('never treats imported videohub.liked/bookmarked flags as local preference or saved state', async () => {
    localStorage.clear();
    const hub = new HubModel();
    const importedOnly = makeVideoClip({
      id: 'imp-1',
      title: 'Imported Movie',
      duration: 5400,
      isFavorite: false,
      videohub: {
        kind: 'movie',
        liked: true,
        bookmarked: true,
        hasCover: true,
      },
    });

    expect(getLocalPreference(hub, importedOnly)).toBe(0);
    expect(getLocalSaved(hub, importedOnly)).toBe(false);

    const setSavedSpy = vi.spyOn(hub, 'setSaved').mockResolvedValue();
    await setLocalSaved(hub, importedOnly, true);
    expect(setSavedSpy).toHaveBeenCalledWith(importedOnly, true);
  });

  it('filters and sorts cinema entries by category and search query including episode codes', () => {
    localStorage.clear();
    const hub = new HubModel();
    const movie = makeVideoClip({
      id: 'mv-1',
      title: '沙丘',
      duration: 9000,
      fileCreatedAt: '2026-06-10T00:00:00.000Z',
      videohub: { kind: 'movie', hasCover: true, caption: '厄拉科斯沙漠史诗' },
    });
    const ep = makeVideoClip({
      id: 'sr-1',
      title: '黑暗森林',
      duration: 2800,
      fileCreatedAt: '2026-06-05T00:00:00.000Z',
      originalPath: '/tv/三体/S01E05.mp4',
      videohub: { kind: 'series', hasCover: false },
    });

    const library = buildCinemaLibrary([movie, ep], {});

    const byEpCode = filterAndSortCinemaEntries(library.allEntries, {
      tab: 'all',
      query: 'S01E05',
      localFilter: 'all',
      sortBy: 'recent-added',
      hub,
    });
    expect(byEpCode).toHaveLength(1);
    expect(byEpCode[0].kind).toBe('series');

    const moviesOnly = filterAndSortCinemaEntries(library.allEntries, {
      tab: 'movie',
      query: '',
      localFilter: 'all',
      sortBy: 'recent-added',
      hub,
    });
    expect(moviesOnly).toHaveLength(1);
    expect(moviesOnly[0].kind).toBe('single');
    if (moviesOnly[0].kind === 'single') {
      expect(moviesOnly[0].item.id).toBe('mv-1');
    }
  });

  it('counts only default saved and custom folder members as saved, never imported platform bookmarks', () => {
    localStorage.clear();
    const hub = new HubModel();
    const importedBookmark = makeVideoClip({
      id: 'mv-imported',
      title: 'Imported Bookmark',
      duration: 5400,
      isFavorite: false,
      videohub: { kind: 'movie', bookmarked: true, hasCover: true },
    });
    const defaultSaved = makeVideoClip({
      id: 'mv-default',
      title: 'Default Saved',
      duration: 5400,
      isFavorite: true,
      videohub: { kind: 'movie', hasCover: true },
    });
    const folderMember = makeVideoClip({
      id: 'mv-folder',
      title: 'Folder Member',
      duration: 5400,
      isFavorite: false,
      videohub: { kind: 'movie', hasCover: true },
    });
    const unsaved = makeVideoClip({
      id: 'mv-unsaved',
      title: 'Unsaved',
      duration: 5400,
      isFavorite: false,
      videohub: { kind: 'movie', hasCover: true },
    });

    const folderItemsSpy = vi
      .spyOn(folders, 'items', 'get')
      .mockReturnValue([{ id: 'f1', name: 'Watchlist', ids: ['mv-folder'] }]);
    try {
      const folderIds = collectFolderSavedIds(folders.items);

      expect(hub.platformSaved(importedBookmark)).toBe(true);
      expect(isClipSaved(hub, importedBookmark, folderIds)).toBe(false);
      expect(isClipSaved(hub, defaultSaved, folderIds)).toBe(true);
      expect(isClipSaved(hub, folderMember, folderIds)).toBe(true);
      expect(isClipSaved(hub, unsaved, folderIds)).toBe(false);

      expect(getLocalSaved(hub, importedBookmark)).toBe(false);
      expect(getLocalSaved(hub, defaultSaved)).toBe(true);
      expect(getLocalSaved(hub, folderMember)).toBe(false);

      const library = buildCinemaLibrary([importedBookmark, defaultSaved, folderMember, unsaved], {});
      const savedEntries = filterAndSortCinemaEntries(library.allEntries, {
        tab: 'all',
        query: '',
        localFilter: 'saved',
        sortBy: 'recent-added',
        hub,
      });

      expect(savedEntries.every((entry) => isEntrySaved(entry, hub))).toBe(true);
      expect(savedEntries.map((entry) => (entry.kind === 'single' ? entry.item.id : entry.series.id)).sort()).toEqual([
        'mv-default',
        'mv-folder',
      ]);
    } finally {
      folderItemsSpy.mockRestore();
    }
  });

  it('keeps imported-only bookmarks at zero saved until manually added and returns to zero after removal', () => {
    localStorage.clear();
    const hub = new HubModel();
    const importedOnly = makeVideoClip({
      id: 'mv-imported-only',
      title: 'Imported Only',
      duration: 5400,
      isFavorite: false,
      videohub: { kind: 'movie', bookmarked: true, hasCover: true },
    });
    let currentFolders: { id: string; name: string; ids: string[] }[] = [];
    const folderItemsSpy = vi.spyOn(folders, 'items', 'get').mockImplementation(() => currentFolders);

    try {
      const library = buildCinemaLibrary([importedOnly], {});
      const entry = library.allEntries[0];

      expect(hub.platformSaved(importedOnly)).toBe(true);
      expect(hub.saved(importedOnly)).toBe(false);
      expect(isClipSaved(hub, importedOnly, collectFolderSavedIds(currentFolders))).toBe(false);
      expect(isEntrySaved(entry, hub)).toBe(false);
      expect(
        filterAndSortCinemaEntries(library.allEntries, {
          tab: 'all',
          query: '',
          localFilter: 'saved',
          sortBy: 'recent-added',
          hub,
        }),
      ).toEqual([]);

      importedOnly.asset.isFavorite = true;
      expect(isClipSaved(hub, importedOnly, collectFolderSavedIds(currentFolders))).toBe(true);
      expect(isEntrySaved(entry, hub)).toBe(true);
      expect(
        filterAndSortCinemaEntries(library.allEntries, {
          tab: 'all',
          query: '',
          localFilter: 'saved',
          sortBy: 'recent-added',
          hub,
        }),
      ).toHaveLength(1);

      importedOnly.asset.isFavorite = false;
      expect(isClipSaved(hub, importedOnly, collectFolderSavedIds(currentFolders))).toBe(false);
      expect(isEntrySaved(entry, hub)).toBe(false);
      expect(
        filterAndSortCinemaEntries(library.allEntries, {
          tab: 'all',
          query: '',
          localFilter: 'saved',
          sortBy: 'recent-added',
          hub,
        }),
      ).toEqual([]);

      currentFolders = [{ id: 'f1', name: 'Manual', ids: [importedOnly.id] }];
      expect(isClipSaved(hub, importedOnly, collectFolderSavedIds(currentFolders))).toBe(true);
      expect(isEntrySaved(entry, hub)).toBe(true);
      expect(
        filterAndSortCinemaEntries(library.allEntries, {
          tab: 'all',
          query: '',
          localFilter: 'saved',
          sortBy: 'recent-added',
          hub,
        }),
      ).toHaveLength(1);

      currentFolders = [{ id: 'f1', name: 'Manual', ids: [] }];
      expect(isClipSaved(hub, importedOnly, collectFolderSavedIds(currentFolders))).toBe(false);
      expect(isEntrySaved(entry, hub)).toBe(false);
      expect(
        filterAndSortCinemaEntries(library.allEntries, {
          tab: 'all',
          query: '',
          localFilter: 'saved',
          sortBy: 'recent-added',
          hub,
        }),
      ).toEqual([]);
    } finally {
      folderItemsSpy.mockRestore();
    }
  });
});
