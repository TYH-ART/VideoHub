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
import { HubModel, type Clip } from './model.svelte.ts';
import { organizer } from './organizer.svelte.ts';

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
  hub.destroy();
  localStorage.clear();
});

test('supports group navigation, search filtering, playback preferences, and trash shortcut', async ({ router }) => {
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
  const autoNextSwitch = playbackSection.getByRole('switch', { name: '自动连播' });
  const resumeSwitch = playbackSection.getByRole('switch', { name: '断点续播' });

  await expect.element(cleanStartSwitch).not.toBeChecked();
  await expect.element(confirmRemoveSwitch).toBeChecked();
  await expect.element(autoNextSwitch).not.toBeChecked();
  await expect.element(resumeSwitch).toBeChecked();

  await cleanStartSwitch.click();
  await confirmRemoveSwitch.click();
  await autoNextSwitch.click();
  await resumeSwitch.click();
  expect(display.cleanStart).toBe(true);
  expect(display.confirmRemove).toBe(false);
  expect(hub.autoNext).toBe(true);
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

  hub.destroy();
  localStorage.clear();
});
