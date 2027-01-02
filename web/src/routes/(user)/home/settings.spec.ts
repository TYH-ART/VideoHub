import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum } from '@immich/sdk';
import { expect, vi } from 'vitest';
import { render as renderComponent } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import SettingsView from './SettingsView.svelte';
import { display } from './display.svelte.ts';
import { info } from './info.svelte.ts';
import { HubModel, PLAYBACK_STORAGE_PREFIX, type Clip } from './model.svelte.ts';
import { organizer } from './organizer.svelte.ts';

function mockSourcesFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> | Response,
) {
  const originalFetch = globalThis.fetch.bind(globalThis);
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/videohub-api/sources')) {
      return Promise.resolve(handler(input, init));
    }
    return originalFetch(input, init);
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function setupSettingsView(router: { goto: (target: string) => Promise<void> }) {
  localStorage.clear();
  display.reset();

  await router.goto('/home?view=settings');
  await authManager.load();

  const hub = new HubModel();
  await hub.load();

  return hub;
}

test('renders appearance controls, three-tier avatarMode, card toggles, and global reset', async ({ router }) => {
  const fetchSpy = mockSourcesFetch(() => jsonResponse({ sources: [] }));
  const hub = await setupSettingsView(router);
  const loadAuthorsSpy = vi.spyOn(hub, 'loadAuthors').mockResolvedValue();

  renderComponent(SettingsView, { hub });

  const appearanceSection = page.getByRole('region', { name: '外观与布局' });
  await expect.element(appearanceSection.getByText('1.5x', { exact: true }).first()).toBeVisible();
  await expect.element(appearanceSection.getByText('桌面 6 列 · 竖屏 8 列 · 每批 72 条')).toBeVisible();

  await appearanceSection.getByRole('button', { name: '2x', exact: true }).click();
  expect(display.density).toBe(2);
  await expect.element(appearanceSection.getByText('桌面 8 列 · 竖屏 10 列 · 每批 96 条')).toBeVisible();

  const avatarGroup = appearanceSection.getByRole('radiogroup', { name: '头像显示模式' });
  await expect.element(avatarGroup.getByRole('radio', { name: '仅真实图片' })).toBeChecked();
  await avatarGroup.getByRole('radio', { name: '全部显示' }).click();
  expect(display.avatarMode).toBe('all');
  await avatarGroup.getByRole('radio', { name: '不显示' }).click();
  expect(display.avatarMode).toBe('none');

  const dateSwitch = appearanceSection.getByRole('switch', { name: '显示发布时间' });
  await expect.element(dateSwitch).toBeChecked();
  await dateSwitch.click();
  expect(display.date).toBe(false);

  const authorSwitch = appearanceSection.getByRole('switch', { name: '显示作者' });
  await authorSwitch.click();
  expect(display.author).toBe(false);

  await page.getByRole('button', { name: '恢复默认' }).click();
  expect(display.density).toBe(1.5);
  expect(display.avatarMode).toBe('images');
  expect(display.date).toBe(true);
  expect(display.author).toBe(true);

  expect(loadAuthorsSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
  hub.destroy();
  localStorage.clear();
});

test('supports group navigation, search filtering, playback preferences, and trash shortcut', async ({ router }) => {
  const fetchSpy = mockSourcesFetch(() => jsonResponse({ sources: [] }));
  const hub = await setupSettingsView(router);
  const loadAuthorsSpy = vi.spyOn(hub, 'loadAuthors').mockResolvedValue();
  const navigateSpy = vi.spyOn(hub, 'navigate').mockImplementation(() => {});

  const sampleClip: Clip = {
    id: 'clip-history-1',
    source: 'douyin',
    title: '历史测试视频',
    author: '作者甲',
    tags: [],
    duration: 60,
    cover: '',
    url: '',
    asset: factory.asset({ id: 'clip-history-1', type: AssetTypeEnum.Video }),
  };
  hub.record(sampleClip, 15, 60);
  organizer.remove([sampleClip]);

  renderComponent(SettingsView, { hub });

  const playbackSection = page.getByRole('region', { name: '播放设置' });
  const cleanStartSwitch = playbackSection.getByRole('switch', { name: '刷视频默认清屏' });
  const confirmRemoveSwitch = playbackSection.getByRole('switch', { name: '删除前确认' });
  const resumeSwitch = playbackSection.getByRole('switch', { name: '断点续播' });

  await expect.element(cleanStartSwitch).not.toBeChecked();
  await expect.element(confirmRemoveSwitch).toBeChecked();
  await expect.element(playbackSection.getByRole('switch', { name: '自动连播' })).not.toBeInTheDocument();
  await expect.element(resumeSwitch).toBeChecked();

  await cleanStartSwitch.click();
  await confirmRemoveSwitch.click();
  await resumeSwitch.click();
  expect(display.cleanStart).toBe(true);
  expect(display.confirmRemove).toBe(false);
  expect(hub.resumeEnabled).toBe(false);

  await expect.element(playbackSection.getByText('1 条')).toBeVisible();
  await playbackSection.getByRole('button', { name: '清空' }).click();

  const dialog = page.getByRole('alertdialog');
  await expect.element(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '确认清空' }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(Object.keys(hub.history)).toHaveLength(0);

  const searchInput = page.getByRole('searchbox', { name: '搜索设置' });
  await searchInput.fill('文案');
  await expect.element(page.getByRole('region', { name: '外观与布局' })).not.toBeInTheDocument();
  const infoSection = page.getByRole('region', { name: '刷视频信息显示' });
  await expect.element(infoSection.getByRole('switch', { name: '视频文案' })).toBeVisible();
  await infoSection.getByRole('switch', { name: '视频文案' }).click();
  expect(info.show('caption')).toBe(false);

  await searchInput.fill('不存在的设置关键词');
  await expect.element(page.getByText(/未找到匹配/)).toBeVisible();
  await page.getByRole('button', { name: '清空搜索' }).click();

  const groupNav = page.getByRole('navigation', { name: '设置分组' });
  await groupNav.getByRole('button', { name: '作者排序' }).click();
  expect(loadAuthorsSpy).toHaveBeenCalledOnce();
  await expect.element(page.getByRole('region', { name: '作者管理' })).toBeVisible();
  await expect.element(page.getByRole('region', { name: '外观与布局' })).not.toBeInTheDocument();

  await page.getByRole('button', { name: /回收站/ }).click();
  expect(navigateSpy).toHaveBeenCalledWith('trash');

  fetchSpy.mockRestore();
  hub.destroy();
  localStorage.clear();
});

test('ignores removed legacy autoNext playback setting from localStorage', async ({ router }) => {
  localStorage.clear();
  await router.goto('/home?view=settings');
  await authManager.load();
  const userId = authManager.authenticated ? authManager.user.id : 'anonymous';
  localStorage.setItem(`${PLAYBACK_STORAGE_PREFIX}${userId}`, JSON.stringify({ autoNext: true, resumeEnabled: false }));

  const hub = new HubModel();
  await hub.load();

  expect(hub.autoNext).toBe(false);
  expect(hub.resumeEnabled).toBe(false);

  hub.savePlayback(true, true);
  expect(hub.autoNext).toBe(false);
  expect(hub.resumeEnabled).toBe(true);

  hub.destroy();
  localStorage.clear();
});

test('manages multi-drive video sources with primary, allowedRoots, add, scan, remove, and hub reload', async ({
  api,
  router,
}) => {
  const primary = { name: '默认主目录', path: '/Volumes/Main/VideoHub', online: true, count: 320 };
  const allowedRoots = ['/Volumes/SanDisk', '/Volumes/DriveC'];
  let sources = [
    { id: 'src-1', name: '主力硬盘', path: '/Volumes/SanDisk/Videos', online: true, count: 128 },
    { id: 'src-2', name: '归档硬盘', path: '/Volumes/Archive/Clips', online: false, count: 42 },
  ];
  const postBodies: Array<Record<string, unknown>> = [];
  let searchCallCount = 0;

  api.on({
    searchAssets: () => {
      searchCallCount += 1;
      return {
        json: {
          assets: {
            items: [
              factory.asset({
                id: `refreshed-asset-${searchCallCount}`,
                type: AssetTypeEnum.Video,
                originalPath: `/Volumes/DriveC/Movies/clip-${searchCallCount}.mp4`,
              }),
            ],
            count: 1,
            nextPage: null,
            nextCursor: null,
          },
        },
      };
    },
  });

  const fetchSpy = mockSourcesFetch((_input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'GET') {
      return jsonResponse({ primary, allowedRoots, sources });
    }
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    postBodies.push(body);

    if (body.action === 'add' && body.path === '/Volumes/Missing') {
      return jsonResponse({ error: '目录不存在或无权限访问' }, 400);
    }
    if (body.action === 'add') {
      sources = [
        ...sources,
        {
          id: 'src-3',
          name: typeof body.name === 'string' && body.name ? body.name : String(body.path),
          path: String(body.path),
          online: true,
          count: 15,
        },
      ];
      return jsonResponse({ primary, allowedRoots, sources });
    }
    if (body.action === 'scan' && body.id === 'src-1') {
      sources = sources.map((item) => (item.id === 'src-1' ? { ...item, count: 130 } : item));
      return jsonResponse({ primary, allowedRoots, sources });
    }
    if (body.action === 'remove') {
      sources = sources.filter((item) => item.id !== body.id);
      return jsonResponse({ primary, allowedRoots, sources });
    }
    return jsonResponse({ error: '未知操作' }, 400);
  });

  const hub = await setupSettingsView(router);
  expect(hub.view).toBe('settings');
  expect(searchCallCount).toBe(0);

  renderComponent(SettingsView, { hub });

  const sourcesSection = page.getByRole('region', { name: '视频来源' });
  await expect.element(sourcesSection.getByText('默认合并显示')).toBeVisible();
  await expect.element(sourcesSection.getByText(/默认已包含主目录/)).toBeVisible();
  await expect.element(sourcesSection.getByText('默认主目录')).toBeVisible();
  await expect.element(sourcesSection.getByText('/Volumes/Main/VideoHub')).toBeVisible();
  await expect.element(sourcesSection.getByText('主目录 · 只读')).toBeVisible();
  await expect.element(sourcesSection.getByText('320 个视频')).toBeVisible();
  await expect.element(sourcesSection.getByText('/Volumes/SanDisk', { exact: true })).toBeVisible();
  await expect.element(sourcesSection.getByText('/Volumes/DriveC', { exact: true })).toBeVisible();
  await expect.element(sourcesSection.getByText('/Volumes/SanDisk/Videos')).toBeVisible();
  await expect.element(sourcesSection.getByText('128 个视频')).toBeVisible();
  await expect.element(sourcesSection.getByText('/Volumes/Archive/Clips')).toBeVisible();
  await expect.element(sourcesSection.getByText('离线', { exact: true })).toBeVisible();
  await expect.element(sourcesSection.getByText('42 个视频')).toBeVisible();

  const pathInput = sourcesSection.getByRole('textbox', { name: '视频目录路径' });
  const nameInput = sourcesSection.getByRole('textbox', { name: '视频来源名称' });

  await pathInput.fill('/Volumes/Main/VideoHub');
  await sourcesSection.getByRole('button', { name: '添加目录' }).click();
  await expect
    .element(sourcesSection.getByRole('alert'))
    .toHaveTextContent('该路径已是默认主目录，已自动合并，无需重复添加或扫描');
  expect(postBodies).toHaveLength(0);

  await pathInput.fill('/Volumes/Missing');
  await sourcesSection.getByRole('button', { name: '添加目录' }).click();

  await expect.element(sourcesSection.getByRole('alert')).toHaveTextContent('目录不存在或无权限访问');
  await expect.element(pathInput).toHaveValue('/Volumes/Missing');
  await expect.element(sourcesSection.getByText('/Volumes/Missing')).not.toBeInTheDocument();
  expect(searchCallCount).toBe(0);

  await pathInput.fill('/Volumes/DriveC/Movies');
  await nameInput.fill('影视盘');
  await sourcesSection.getByRole('button', { name: '添加目录' }).click();

  await expect.element(sourcesSection.getByText('影视盘')).toBeVisible();
  await expect.element(sourcesSection.getByText('/Volumes/DriveC/Movies')).toBeVisible();
  await expect.element(sourcesSection.getByText('15 个视频')).toBeVisible();
  await expect.poll(() => searchCallCount).toBe(1);
  expect(hub.clips.map((clip) => clip.id)).toEqual(['refreshed-asset-1']);
  expect(hub.view).toBe('settings');

  const listItems = sourcesSection.getByRole('listitem');
  await listItems.first().getByRole('button', { name: '扫描', exact: true }).click();
  await expect.element(sourcesSection.getByText('130 个视频')).toBeVisible();
  await expect.poll(() => searchCallCount).toBe(2);
  expect(hub.clips.map((clip) => clip.id)).toEqual(['refreshed-asset-2']);
  expect(hub.view).toBe('settings');

  await listItems.nth(1).getByRole('button', { name: '移除' }).click();
  await expect.element(sourcesSection.getByText('仅移除此视频来源，不会删除硬盘上的任何视频文件。')).toBeVisible();
  await sourcesSection.getByRole('button', { name: '确认移除' }).click();
  await expect.element(sourcesSection.getByText('/Volumes/Archive/Clips')).not.toBeInTheDocument();
  await expect.poll(() => searchCallCount).toBe(3);
  expect(hub.clips.map((clip) => clip.id)).toEqual(['refreshed-asset-3']);
  expect(hub.view).toBe('settings');

  expect(postBodies).toEqual([
    { action: 'add', path: '/Volumes/Missing' },
    { action: 'add', path: '/Volumes/DriveC/Movies', name: '影视盘' },
    { action: 'scan', id: 'src-1' },
    { action: 'remove', id: 'src-2' },
  ]);

  fetchSpy.mockRestore();
  hub.destroy();
  localStorage.clear();
});
