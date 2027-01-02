import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum, type AssetResponseDto } from '@immich/sdk';
import { tick } from 'svelte';
import { expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import DouyinPlan from './DouyinPlan.svelte';
import LibraryAuthorPanel from './LibraryAuthorPanel.svelte';
import LibraryHistoryPanel from './LibraryHistoryPanel.svelte';
import LibraryView from './LibraryView.svelte';
import { folders } from './folders.svelte.ts';
import { HubModel, type AssetVideoHubMetadata, type Clip } from './model.svelte.ts';

test('LibraryAuthorPanel returns to the active platform or home without legacy library copy', async () => {
  const hub = new HubModel();
  const navigate = vi.spyOn(hub, 'navigate').mockImplementation(() => {});
  hub.source = 'douyin';
  hub.author = '';

  const rendered = await render(LibraryAuthorPanel, { hub });
  expect(document.body.textContent).not.toContain('视频库');
  await page.getByRole('button', { name: '返回抖音', exact: true }).click();
  expect(navigate).toHaveBeenCalledWith('home', 'douyin');

  hub.author = '测试作者';
  await tick();
  await page.getByRole('button', { name: '返回抖音', exact: true }).click();
  expect(navigate).toHaveBeenCalledWith('home', 'douyin');

  hub.source = 'all';
  await tick();
  await page.getByRole('button', { name: '返回首页', exact: true }).click();
  expect(navigate).toHaveBeenCalledWith('home', 'all');

  await rendered.unmount();
  hub.destroy();
});

test('LibraryHistoryPanel returns to home without legacy library copy', async () => {
  const hub = new HubModel();
  const navigate = vi.spyOn(hub, 'navigate').mockImplementation(() => {});

  const rendered = await render(LibraryHistoryPanel, { hub });
  expect(document.body.textContent).not.toContain('视频库');
  await page.getByRole('button', { name: '返回首页', exact: true }).click();
  expect(navigate).toHaveBeenCalledWith('home', 'all');

  await page.getByRole('button', { name: '去首页看看', exact: true }).click();
  expect(navigate).toHaveBeenCalledTimes(2);
  expect(navigate).toHaveBeenLastCalledWith('home', 'all');

  await rendered.unmount();
  hub.destroy();
});

test('DouyinPlan and LibraryView avoid legacy library copy', async () => {
  const hub = new HubModel();
  hub.loading = true;

  const douyin = await render(DouyinPlan, { hub });
  expect(document.body.textContent).toContain('等待视频列表完整加载后再查重。');
  expect(document.body.textContent).not.toContain('视频库');
  await douyin.unmount();

  hub.loading = false;
  hub.error = '网络错误';
  const view = await render(LibraryView, { hub });
  expect(document.body.textContent).toContain('视频加载失败');
  expect(document.body.textContent).not.toContain('视频库');

  hub.error = '';
  await tick();
  expect(document.body.textContent).toContain('当前还没有可展示的视频。');
  expect(document.body.textContent).not.toContain('视频库');

  await view.unmount();
  hub.destroy();
});

function makePlatformClip(
  id: string,
  title: string,
  options: { isFavorite?: boolean; videohub?: AssetVideoHubMetadata } = {},
): Clip {
  const asset = factory.asset({
    id,
    type: AssetTypeEnum.Video,
    isFavorite: options.isFavorite ?? false,
    originalPath: `/videohub/douyin/${id}.mp4`,
    originalFileName: `${id}.mp4`,
  }) as AssetResponseDto & { videohub?: AssetVideoHubMetadata };
  if (options.videohub) {
    asset.videohub = options.videohub;
  }
  return {
    id,
    source: 'douyin',
    title,
    author: '测试作者',
    tags: [],
    duration: 12,
    cover: '',
    url: '',
    asset,
  };
}

test('LibraryView platform home shows imported 全部/点赞/收藏 tabs without mixing site state or legacy controls', async () => {
  localStorage.clear();
  const hub = new HubModel();
  hub.view = 'home';
  hub.source = 'douyin';

  const likedOnly = makePlatformClip('dy-liked', '仅原平台点赞', {
    videohub: { liked: true, bookmarked: false },
  });
  const bookmarkedOnly = makePlatformClip('dy-bookmarked', '仅原平台收藏', {
    videohub: { liked: false, bookmarked: true },
  });
  const bothImported = makePlatformClip('dy-both', '同时点赞和收藏', {
    videohub: { liked: true, bookmarked: true },
  });
  const localOnly = makePlatformClip('dy-local', '仅本站手动收藏', {
    isFavorite: true,
    videohub: { liked: false, bookmarked: false },
  });

  hub.clips = [likedOnly, bookmarkedOnly, bothImported, localOnly];
  hub.setPreference(localOnly, 2);

  const folderItemsSpy = vi
    .spyOn(folders, 'items', 'get')
    .mockReturnValue([{ id: 'folder-1', name: '自建夹', ids: ['dy-local'] }]);

  const rendered = await render(LibraryView, { hub });
  try {
    const allTab = page.getByRole('tab', { name: /全部\s*4/ });
    const likedTab = page.getByRole('tab', { name: /点赞\s*2/ });
    const savedTab = page.getByRole('tab', { name: /收藏\s*2/ });

    await expect.element(allTab).toBeVisible();
    await expect.element(likedTab).toBeVisible();
    await expect.element(savedTab).toBeVisible();
    await expect.element(page.getByRole('button', { name: '管理', exact: true })).toBeVisible();

    expect(document.body.textContent).not.toContain('连续播放');
    expect(document.body.textContent).not.toContain('特别喜欢');
    expect(document.body.textContent).not.toContain('全部喜好');

    await likedTab.click();
    expect(document.body.textContent).toContain('仅原平台点赞');
    expect(document.body.textContent).toContain('同时点赞和收藏');
    expect(document.body.textContent).not.toContain('仅原平台收藏');
    expect(document.body.textContent).not.toContain('仅本站手动收藏');

    await savedTab.click();
    expect(document.body.textContent).toContain('仅原平台收藏');
    expect(document.body.textContent).toContain('同时点赞和收藏');
    expect(document.body.textContent).not.toContain('仅原平台点赞');
    expect(document.body.textContent).not.toContain('仅本站手动收藏');
  } finally {
    folderItemsSpy.mockRestore();
    await rendered.unmount();
    hub.destroy();
  }
});
