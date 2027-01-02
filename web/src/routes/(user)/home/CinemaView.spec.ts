import { factory } from '#test/unit/factories.ts';
import { AssetTypeEnum, type AssetResponseDto } from '@immich/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { setCinemaTestAdapters, type VideoHubAssetMeta } from './CinemaHelpers.ts';
import CinemaView from './CinemaView.svelte';
import { HubModel, type Clip } from './model.svelte.ts';

function buildClip(options: {
  id: string;
  title: string;
  duration: number;
  originalPath?: string;
  cover?: string;
  isFavorite?: boolean;
  fileCreatedAt?: string;
  videohub?: Partial<VideoHubAssetMeta>;
}): Clip {
  const base = factory.asset({
    id: options.id,
    type: AssetTypeEnum.Video,
    originalPath: options.originalPath ?? `/cinema/${options.id}.mp4`,
    originalFileName: `${options.id}.mp4`,
    isFavorite: options.isFavorite ?? false,
    fileCreatedAt: options.fileCreatedAt ?? '2026-06-01T10:00:00.000Z',
    duration: options.duration * 1000,
  });
  const asset = options.videohub ? ({ ...base, videohub: options.videohub } as AssetResponseDto) : base;
  return {
    id: options.id,
    source: 'other',
    title: options.title,
    author: '导演甲',
    tags: ['科幻'],
    duration: options.duration,
    cover: options.cover ?? `https://example.test/cover/${options.id}.jpg`,
    url: `https://example.test/video/${options.id}.mp4`,
    asset,
  };
}

describe('CinemaView', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    setCinemaTestAdapters({ organizer: null, display: null, artwork: null });
  });

  it('reads hub.cinemaClips independently from hub.clips and renders empty state with import action', async () => {
    const hub = new HubModel();
    const navigateSpy = vi.spyOn(hub, 'navigate').mockImplementation(() => {});
    hub.clips = [
      buildClip({
        id: 'short-1',
        title: '普通视频中的片段',
        duration: 10800,
        videohub: { kind: 'bilibili', hasCover: true },
      }),
    ];

    render(CinemaView, { hub });

    await expect.element(page.getByText('独立影视目录')).toBeVisible();
    await expect.element(page.getByText('暂无影视内容')).toBeVisible();
    await page.getByRole('button', { name: '前往导入', exact: true }).click();
    expect(navigateSpy).toHaveBeenCalledWith('import');
  });

  it('renders movies, merged series, typographic poster, continue watching, and independent queue playback', async () => {
    const movie = buildClip({
      id: 'movie-1',
      title: '星际穿越',
      duration: 10140,
      fileCreatedAt: '2026-06-10T00:00:00.000Z',
      videohub: { kind: 'movie', hasCover: false, published: '2014-11-07', liked: true, bookmarked: true },
    });
    const ep1 = buildClip({
      id: 'ep-1',
      title: '第一集 起源',
      duration: 2700,
      originalPath: '/cinema/series/沙丘预言/Season 01/S01E01.mp4',
      fileCreatedAt: '2026-06-08T00:00:00.000Z',
      videohub: { kind: 'series', hasCover: false },
    });
    const ep2 = buildClip({
      id: 'ep-2',
      title: '第二集 觉醒',
      duration: 2700,
      originalPath: '/cinema/series/沙丘预言/Season 01/S01E02.mp4',
      fileCreatedAt: '2026-06-08T01:00:00.000Z',
      videohub: { kind: 'series', hasCover: false },
    });
    const epS2 = buildClip({
      id: 'ep-3',
      title: '第二季首集',
      duration: 2700,
      originalPath: '/cinema/series/沙丘预言/Season 02/S02E01.mp4',
      fileCreatedAt: '2026-06-11T00:00:00.000Z',
      videohub: { kind: 'series', hasCover: false },
    });
    const regularOnly = buildClip({
      id: 'regular-only',
      title: '普通视频区条目',
      duration: 300,
      videohub: { kind: 'douyin', hasCover: true },
    });

    const hub = new HubModel();
    hub.clips = [movie, ep1, ep2, epS2, regularOnly];
    hub.history = {
      'movie-1': { time: 3600, duration: 10140, at: 1700000000000 },
    };

    const playQueueSpy = vi.spyOn(hub, 'playQueue').mockImplementation(() => {});

    render(CinemaView, { hub });

    await expect.element(page.getByText('电影 1 · 剧集 1')).toBeVisible();
    await expect.element(page.getByRole('button', { name: '导入影视', exact: true })).toBeVisible();
    await expect.element(page.getByRole('heading', { name: '继续观看' })).toBeVisible();
    await expect.element(page.getByRole('heading', { name: '最近添加' })).toBeVisible();
    await expect.element(page.getByText('普通视频区条目')).not.toBeInTheDocument();

    const textPosters = page.getByTestId('cinema-text-poster');
    expect(textPosters.elements().length).toBeGreaterThan(0);

    const movieSaveBtn = page.getByRole('button', { name: '收藏 星际穿越', exact: true }).first();
    await expect.element(movieSaveBtn).toHaveAttribute('aria-pressed', 'false');
    await expect.element(page.getByRole('button', { name: '喜欢 星际穿越', exact: true })).not.toBeInTheDocument();

    await page.getByRole('button', { name: '播放 星际穿越', exact: true }).first().click();
    expect(playQueueSpy).toHaveBeenCalledWith([movie]);

    playQueueSpy.mockClear();

    await page.getByRole('button', { name: '查看剧集 沙丘预言', exact: true }).first().click();

    await expect.element(page.getByRole('dialog', { name: '沙丘预言' })).toBeVisible();
    await page.getByRole('button', { name: /^第 1 季/ }).click();
    await page.getByRole('button', { name: /播放 S01E02 第二集 觉醒/ }).click();

    expect(playQueueSpy).toHaveBeenCalledTimes(1);
    expect(playQueueSpy.mock.calls[0][0].map((clip) => clip.id)).toEqual(['ep-2', 'ep-3']);
  });

  it('supports shared organizer (收藏夹), display, artwork cover actions, search, and mobile layout', async () => {
    await page.viewport(390, 844);
    const openSpy = vi.fn();
    const captureCoverSpy = vi.fn().mockResolvedValue(true);
    const clearCoverSpy = vi.fn();

    setCinemaTestAdapters({
      organizer: {
        hidden: (id) => id === 'hidden-m',
        author: () => '诺兰',
        open: openSpy,
      },
      display: {
        density: 1.5,
        date: false,
        author: true,
        duration: false,
        progress: true,
        batch: 72,
        avatarMode: 'images',
        columns: (base) => Math.max(1, Math.round(base * 1.5)),
        published: () => '2023-07-21',
      },
      artwork: {
        avatar: () => '',
        cover: (id) => (id === 'm-1' ? 'https://example.test/custom-oppenheimer.jpg' : ''),
        editAvatar: () => {},
        captureCover: captureCoverSpy,
        clearAvatar: () => {},
        clearCover: clearCoverSpy,
      },
    });

    const hub = new HubModel();
    hub.clips = [
      buildClip({
        id: 'hidden-m',
        title: '已隐藏影片',
        duration: 7200,
        videohub: { kind: 'movie', hasCover: false },
      }),
      buildClip({
        id: 'm-1',
        title: '奥本海默',
        duration: 10800,
        videohub: { kind: 'movie', hasCover: false, published: '2023-07-21' },
      }),
      buildClip({
        id: 's-1',
        title: '第一集',
        duration: 2400,
        originalPath: '/cinema/series/切尔诺贝利/S01E01.mp4',
        videohub: { kind: 'series', hasCover: false },
      }),
    ];

    render(CinemaView, { hub });

    await expect.element(page.getByText('已隐藏影片')).not.toBeInTheDocument();

    await page.getByRole('tab', { name: /剧集/ }).click();
    await expect.element(page.getByRole('button', { name: '查看剧集 切尔诺贝利', exact: true })).toBeVisible();
    await expect.element(page.getByRole('button', { name: '播放 奥本海默', exact: true })).not.toBeInTheDocument();

    await page.getByRole('tab', { name: /全部/ }).click();
    const searchInput = page.getByRole('searchbox', { name: '搜索影视库' });
    await searchInput.fill('奥本海默');
    await expect.element(page.getByRole('button', { name: '播放 奥本海默', exact: true })).toBeVisible();

    await page.getByRole('button', { name: '详情 奥本海默', exact: true }).click();
    await expect.element(page.getByRole('dialog', { name: '奥本海默' })).toBeVisible();

    await expect.element(page.getByRole('button', { name: '加入收藏夹', exact: true })).toBeVisible();
    await expect.element(page.getByRole('button', { name: '加入相册', exact: true })).not.toBeInTheDocument();

    await page.getByRole('button', { name: '加入收藏夹', exact: true }).click();
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(openSpy.mock.calls[0][1]).toBe('album');

    await page.getByRole('button', { name: '更换封面', exact: true }).click();
    await expect.element(page.getByTestId('cover-frame-modal')).toBeVisible();
    await expect.element(page.getByTestId('cover-frame-slider')).toBeVisible();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await expect.element(page.getByTestId('cover-frame-modal')).not.toBeInTheDocument();

    await page.getByRole('button', { name: '清除封面', exact: true }).click();
    expect(clearCoverSpy).toHaveBeenCalledWith('m-1');

    await page.viewport(1280, 720);
  });
});
