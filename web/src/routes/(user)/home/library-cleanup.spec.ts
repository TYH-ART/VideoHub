import { test } from '#test/unit/fixtures.ts';
import { tick } from 'svelte';
import { expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import DouyinPlan from './DouyinPlan.svelte';
import LibraryAuthorPanel from './LibraryAuthorPanel.svelte';
import LibraryHistoryPanel from './LibraryHistoryPanel.svelte';
import LibraryView from './LibraryView.svelte';
import { HubModel } from './model.svelte.ts';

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
