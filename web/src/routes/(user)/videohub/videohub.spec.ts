import { factory } from '#test/unit/factories.ts';
import { AssetTypeEnum, setBaseUrl } from '@immich/sdk';
import { describe, expect, it, vi } from 'vitest';
import {
  collectDouyinVideos,
  extractDouyinId,
  filterVideoHubItems,
  formatDuration,
  getFilterLabel,
  getNextIndex,
  getOriginalVideoUrl,
  getPreloadTarget,
  getPrevIndex,
  getResumeTimeFromHistory,
  getVideoHistoryStorageKey,
  parseDouyinDescription,
  readVideoHistory,
  releaseVideoElement,
  wrapIndex,
  writeVideoHistoryEntry,
} from './videohub.ts';

describe('videohub utilities', () => {
  it('extracts 19-digit douyin id only for /videohub/douyin/ mp4 paths', () => {
    expect(extractDouyinId('/videohub/douyin/liked/7321098765432109876.mp4')).toBe('7321098765432109876');
    expect(extractDouyinId('/videohub/douyin/bookmarked/7321098765432109877.MP4')).toBe('7321098765432109877');
    expect(extractDouyinId('/videohub/douyin/7321098765432109878.mp4')).toBe('7321098765432109878');
    expect(extractDouyinId('/videohub/douyin/liked/12345.mp4')).toBeNull();
    expect(extractDouyinId('/videohub/douyin/liked/7321098765432109876.mov')).toBeNull();
    expect(extractDouyinId('/photos/7321098765432109876.mp4')).toBeNull();
  });

  it('parses first-line @author, remaining text, hashtags, and deduplicates repeated title line', () => {
    const parsed = parseDouyinDescription(
      '@旅拍日记\n海边日落真的太治愈了 #日落 #海边\n海边日落真的太治愈了 #日落 #海边\n傍晚的风很温柔 #治愈',
    );
    expect(parsed).toEqual({
      author: '旅拍日记',
      headline: '海边日落真的太治愈了',
      body: '傍晚的风很温柔',
      tags: ['日落', '海边', '治愈'],
      rawText: '海边日落真的太治愈了 #日落 #海边\n海边日落真的太治愈了 #日落 #海边\n傍晚的风很温柔 #治愈',
    });

    const singleLine = parseDouyinDescription('@美食小当家\n家常红烧肉教程 #美食 #教程');
    expect(singleLine).toEqual({
      author: '美食小当家',
      headline: '家常红烧肉教程',
      body: '',
      tags: ['美食', '教程'],
      rawText: '家常红烧肉教程 #美食 #教程',
    });

    const noAuthor = parseDouyinDescription('城市夜景航拍 #航拍');
    expect(noAuthor).toEqual({
      author: '',
      headline: '城市夜景航拍',
      body: '',
      tags: ['航拍'],
      rawText: '城市夜景航拍 #航拍',
    });
  });

  it('collects current user douyin videos and deduplicates across liked and bookmarked directories', () => {
    const userId = 'user-1';
    const otherUserId = 'user-2';
    const assets = [
      factory.asset({
        id: 'asset-liked',
        ownerId: userId,
        type: AssetTypeEnum.Video,
        originalPath: '/videohub/douyin/liked/7321098765432109876.mp4',
        isFavorite: false,
        exifInfo: { description: '' },
      }),
      factory.asset({
        id: 'asset-bookmarked',
        ownerId: userId,
        type: AssetTypeEnum.Video,
        originalPath: '/videohub/douyin/bookmarked/7321098765432109876.mp4',
        isFavorite: true,
        exifInfo: { description: '@作者甲\n同一视频跨目录去重 #测试' },
      }),
      factory.asset({
        id: 'asset-other-owner',
        ownerId: otherUserId,
        type: AssetTypeEnum.Video,
        originalPath: '/videohub/douyin/liked/7321098765432109879.mp4',
      }),
      factory.asset({
        id: 'asset-image',
        ownerId: userId,
        type: AssetTypeEnum.Image,
        originalPath: '/videohub/douyin/liked/7321098765432109880.mp4',
      }),
      factory.asset({
        id: 'asset-trashed',
        ownerId: userId,
        type: AssetTypeEnum.Video,
        isTrashed: true,
        originalPath: '/videohub/douyin/liked/7321098765432109881.mp4',
      }),
    ];

    const items = collectDouyinVideos(assets, userId);
    expect(items).toHaveLength(1);
    expect(items[0].douyinId).toBe('7321098765432109876');
    expect(items[0].asset.id).toBe('asset-bookmarked');
    expect(items[0].assets.map((asset) => asset.id)).toEqual(['asset-liked', 'asset-bookmarked']);
    expect(items[0].inLiked).toBe(true);
    expect(items[0].inBookmarked).toBe(true);
    expect(items[0].isFavorite).toBe(true);
    expect(items[0].author).toBe('作者甲');
    expect(items[0].headline).toBe('同一视频跨目录去重');
    expect(items[0].tags).toEqual(['测试']);
  });

  it('filters by directory, favorites, and search terms across author, caption, and tags', () => {
    const items = collectDouyinVideos(
      [
        factory.asset({
          id: 'v1',
          ownerId: 'u1',
          type: AssetTypeEnum.Video,
          originalPath: '/videohub/douyin/liked/7321098765432109001.mp4',
          isFavorite: false,
          exifInfo: { description: '@飞手小王\n城市灯光航拍 #夜景 #航拍' },
        }),
        factory.asset({
          id: 'v2',
          ownerId: 'u1',
          type: AssetTypeEnum.Video,
          originalPath: '/videohub/douyin/bookmarked/7321098765432109002.mp4',
          isFavorite: true,
          exifInfo: { description: '@厨房实验\n十分钟快手菜 #美食' },
        }),
      ],
      'u1',
    );

    expect(filterVideoHubItems(items, 'all', '').map((item) => item.douyinId)).toEqual([
      '7321098765432109001',
      '7321098765432109002',
    ]);
    expect(filterVideoHubItems(items, 'liked', '').map((item) => item.douyinId)).toEqual(['7321098765432109001']);
    expect(filterVideoHubItems(items, 'bookmarked', '').map((item) => item.douyinId)).toEqual(['7321098765432109002']);
    expect(filterVideoHubItems(items, 'favorites', '').map((item) => item.douyinId)).toEqual(['7321098765432109002']);
    expect(filterVideoHubItems(items, 'all', '飞手小王 夜景').map((item) => item.douyinId)).toEqual([
      '7321098765432109001',
    ]);
    expect(filterVideoHubItems(items, 'all', '快手菜').map((item) => item.douyinId)).toEqual(['7321098765432109002']);
  });

  it('supports circular queue indexing, single-next preloading, original URL with baseURL, and release', () => {
    expect(wrapIndex(-1, 3)).toBe(2);
    expect(wrapIndex(3, 3)).toBe(0);
    expect(getNextIndex(2, 3)).toBe(0);
    expect(getPrevIndex(0, 3)).toBe(2);

    const items = collectDouyinVideos([
      factory.asset({
        id: 'a1',
        type: AssetTypeEnum.Video,
        originalPath: '/videohub/douyin/liked/7321098765432109001.mp4',
      }),
      factory.asset({
        id: 'a2',
        type: AssetTypeEnum.Video,
        originalPath: '/videohub/douyin/liked/7321098765432109002.mp4',
      }),
    ]);

    expect(getPreloadTarget(items, 0)?.douyinId).toBe('7321098765432109002');
    expect(getPreloadTarget(items, 1)?.douyinId).toBe('7321098765432109001');
    expect(getPreloadTarget(items.slice(0, 1), 0)).toBeNull();

    setBaseUrl('/custom-api');
    const url = getOriginalVideoUrl(items[0].asset);
    expect(url).toContain('/custom-api/assets/a1/original');
    setBaseUrl('/api');

    const pause = vi.fn();
    const removeAttribute = vi.fn();
    const load = vi.fn();
    releaseVideoElement({ pause, removeAttribute, load });
    expect(pause).toHaveBeenCalledOnce();
    expect(removeAttribute).toHaveBeenCalledWith('src');
    expect(load).toHaveBeenCalledOnce();

    expect(formatDuration(65)).toBe('01:05');
    expect(getFilterLabel('all')).toBe('全部');
    expect(getFilterLabel('liked')).toBe('点赞');
    expect(getFilterLabel('bookmarked')).toBe('收藏目录');
    expect(getFilterLabel('favorites')).toBe('收藏夹');
  });

  it('persists watch history under videohub:history:<userId> and resolves resume positions safely', () => {
    localStorage.clear();
    expect(getVideoHistoryStorageKey('user-1')).toBe('videohub:history:user-1');

    const written = writeVideoHistoryEntry('user-1', 'asset-1', 24.5, 120, 1700000000000);
    expect(written['asset-1']).toEqual({ time: 24.5, duration: 120, at: 1700000000000 });
    expect(readVideoHistory('user-1')).toEqual({
      'asset-1': { time: 24.5, duration: 120, at: 1700000000000 },
    });

    const asset1 = factory.asset({
      id: 'asset-1',
      type: AssetTypeEnum.Video,
      originalPath: '/videohub/douyin/liked/7321098765432109001.mp4',
    });
    const [item1] = collectDouyinVideos([asset1]);
    expect(getResumeTimeFromHistory(readVideoHistory('user-1'), item1)).toBe(24.5);

    writeVideoHistoryEntry('user-1', 'asset-1', 119.2, 120, 1700000005000);
    expect(getResumeTimeFromHistory(readVideoHistory('user-1'), item1)).toBe(0);

    writeVideoHistoryEntry('user-1', 'asset-1', 0.3, 120, 1700000006000);
    expect(getResumeTimeFromHistory(readVideoHistory('user-1'), item1)).toBe(0);

    localStorage.setItem(getVideoHistoryStorageKey('user-bad'), 'not-json');
    expect(readVideoHistory('user-bad')).toEqual({});
    localStorage.clear();
  });
});
