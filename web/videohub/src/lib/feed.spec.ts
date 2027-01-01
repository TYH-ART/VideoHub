import { describe, expect, it, vi } from 'vitest';
import {
  deriveDisplayMetadata,
  filterFeedItems,
  formatCompactCount,
  formatDuration,
  getNextIndex,
  getPreloadTarget,
  getPrevIndex,
  getSourceLabel,
  getVideoUrl,
  normalizeFeedItem,
  normalizeFeedPayload,
  releaseVideoElement,
  wrapIndex,
} from './feed.ts';

describe('feed utilities', () => {
  it('normalizes nullable fields and rejects invalid entries', () => {
    const payload = [
      {
        id: 'douyin:1001',
        source: 'douyin',
        title: null,
        author: undefined,
        description: null,
        tags: null,
        published_at: null,
        like_count: null,
      },
      {
        id: 'bilibili:bv1xx',
        source: 'BILIBILI',
        title: ' 演示标题 ',
        author: ' 作者A ',
        description: ' 简介内容 ',
        tags: ['科普', '', ' 测试 '],
        published_at: '2026-12-01T10:00:00Z',
        like_count: 12_500,
      },
      { id: '', source: 'douyin' },
      { id: 'youtube:abc', source: '' },
      null,
    ];

    const items = normalizeFeedPayload(payload);
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      id: 'douyin:1001',
      source: 'douyin',
      title: '',
      author: '',
      description: '',
      tags: [],
      publishedAt: '',
      likeCount: null,
    });
    expect(items[1]).toEqual({
      id: 'bilibili:bv1xx',
      source: 'bilibili',
      title: '演示标题',
      author: '作者A',
      description: '简介内容',
      tags: ['科普', '测试'],
      publishedAt: '2026-12-01T10:00:00Z',
      likeCount: 12_500,
    });
    expect(() => normalizeFeedPayload({ items: [] })).toThrow();
    expect(normalizeFeedItem('invalid')).toBeNull();
  });

  it('deduplicates douyin first-line title and hashtags without losing searchability', () => {
    const item = normalizeFeedItem({
      id: 'douyin:dup1',
      source: 'douyin',
      title: '海边日落真的太治愈了 #日落 #海边',
      author: '旅拍日记',
      description: '海边日落真的太治愈了 #日落 #海边\n傍晚的风很温柔，下周再来一次 #治愈',
      tags: ['日落', '海边', '治愈'],
    });
    expect(item).not.toBeNull();
    const display = deriveDisplayMetadata(item!);
    expect(display.headline).toBe('海边日落真的太治愈了');
    expect(display.body).toBe('傍晚的风很温柔，下周再来一次');
    expect(display.tags).toEqual(['日落', '海边', '治愈']);

    const exactSame = normalizeFeedItem({
      id: 'douyin:dup2',
      source: 'douyin',
      title: '只有一行标题 #标签A',
      description: '只有一行标题 #标签A',
      tags: ['标签A'],
    });
    expect(deriveDisplayMetadata(exactSame!)).toEqual({
      headline: '只有一行标题',
      body: '',
      tags: ['标签A'],
    });
  });

  it('filters by source, favorites, and search across title, description, author, and tags', () => {
    const items = normalizeFeedPayload([
      {
        id: 'douyin:1',
        source: 'douyin',
        title: '夜景航拍',
        author: '飞手小王',
        description: '城市灯光秀',
        tags: ['航拍', '夜景'],
      },
      {
        id: 'bilibili:2',
        source: 'bilibili',
        title: 'Svelte 教程',
        author: '前端工坊',
        description: 'Runes 响应式实战',
        tags: ['前端', 'Svelte'],
      },
      {
        id: 'youtube:3',
        source: 'youtube',
        title: 'Synth Music',
        author: 'WaveLab',
        description: 'Analog ambient session',
        tags: ['music', 'ambient'],
      },
      {
        id: 'aigc:4',
        source: 'aigc',
        title: '赛博霓虹短片',
        author: 'AI Studio',
        description: '生成式视觉实验',
        tags: ['AIGC', '霓虹'],
      },
    ]);

    const favorites = new Set(['bilibili:2', 'aigc:4']);

    expect(filterFeedItems(items, 'douyin', '', favorites).map((item) => item.id)).toEqual(['douyin:1']);
    expect(filterFeedItems(items, 'favorites', '', favorites).map((item) => item.id)).toEqual([
      'bilibili:2',
      'aigc:4',
    ]);
    expect(filterFeedItems(items, 'all', '前端工坊', favorites).map((item) => item.id)).toEqual(['bilibili:2']);
    expect(filterFeedItems(items, 'all', '灯光秀', favorites).map((item) => item.id)).toEqual(['douyin:1']);
    expect(filterFeedItems(items, 'all', 'ambient', favorites).map((item) => item.id)).toEqual(['youtube:3']);
    expect(filterFeedItems(items, 'favorites', '霓虹', favorites).map((item) => item.id)).toEqual(['aigc:4']);
  });

  it('implements circular queue and single-next-item preload target', () => {
    expect(wrapIndex(-1, 3)).toBe(2);
    expect(wrapIndex(3, 3)).toBe(0);
    expect(wrapIndex(0, 0)).toBe(0);
    expect(getNextIndex(2, 3)).toBe(0);
    expect(getPrevIndex(0, 3)).toBe(2);
    expect(getNextIndex(0, 1)).toBe(0);
    expect(getPrevIndex(0, 1)).toBe(0);

    const items = normalizeFeedPayload([
      { id: 'douyin:1', source: 'douyin' },
      { id: 'douyin:2', source: 'douyin' },
      { id: 'douyin:3', source: 'douyin' },
    ]);

    expect(getPreloadTarget(items, 0)?.id).toBe('douyin:2');
    expect(getPreloadTarget(items, 2)?.id).toBe('douyin:1');
    expect(getPreloadTarget(items.slice(0, 1), 0)).toBeNull();
  });

  it('encodes video id with colons and releases video element resources', () => {
    expect(getVideoUrl('douyin:2027:01/ab')).toBe('/api/video/douyin%3A2027%3A01%2Fab');

    const pause = vi.fn();
    const removeAttribute = vi.fn();
    const load = vi.fn();
    releaseVideoElement({ pause, removeAttribute, load });

    expect(pause).toHaveBeenCalledOnce();
    expect(removeAttribute).toHaveBeenCalledWith('src');
    expect(load).toHaveBeenCalledOnce();
  });

  it('formats durations, counts, and source labels', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(65)).toBe('01:05');
    expect(formatDuration(3661)).toBe('1:01:01');
    expect(formatDuration(Number.NaN)).toBe('00:00');
    expect(formatCompactCount(null)).toBe('');
    expect(formatCompactCount(12_500)).toBe('1.3万');
    expect(formatCompactCount(820)).toBe('820');
    expect(getSourceLabel('douyin')).toBe('抖音');
    expect(getSourceLabel('bilibili')).toBe('B站');
    expect(getSourceLabel('youtube')).toBe('YouTube');
    expect(getSourceLabel('aigc')).toBe('AIGC');
  });
});
