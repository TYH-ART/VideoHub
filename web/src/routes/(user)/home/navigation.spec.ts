import { test } from '#test/unit/fixtures.ts';
import { tick } from 'svelte';
import { expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import '../../../app.css';
import VideoHubTopBar from '../videohub/VideoHubTopBar.svelte';
import { VideoHubController } from '../videohub/videohub-state.svelte.ts';
import HomeShell from './HomeShell.svelte';
import HomeTopBar from './HomeTopBar.svelte';
import { display } from './display.svelte.ts';
import { HubModel } from './model.svelte.ts';

for (const width of [390, 834, 1440]) {
  test('keeps the icon in place and switches navigation at ' + width, async () => {
    await page.viewport(width, 844);
    const hub = new HubModel();
    const navigate = vi.spyOn(hub, 'navigate').mockImplementation(() => {});
    const home = await render(HomeTopBar, { hub });
    const mark = page.getByTestId('hub-mark');
    const rect = () => document.querySelector('[data-hub-mark] img')!.getBoundingClientRect();
    const { x, y, width: size } = rect();
    expect(size).toBe(32);
    expect(x + size / 2).toBe(width < 640 ? 32 : 38);
    expect(y + size / 2).toBe(width < 640 ? 28 : 32);
    expect(mark.element().textContent?.trim()).toBe('');
    await mark.dblClick();
    expect(hub.homeRevision).toBe(1);
    expect(navigate).not.toHaveBeenCalled();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(page.getByRole('link', { name: '导入' }).element().textContent?.trim()).toBe('');
    hub.source = 'bilibili';
    await tick();
    const authorsOpen = hub.authorsOpen;
    await mark.click();
    expect(hub.authorsOpen).toBe(!authorsOpen);
    expect(navigate).not.toHaveBeenCalled();
    hub.view = 'library';
    await tick();

    await mark.click();
    expect(navigate).toHaveBeenCalledWith('home', 'all');
    await home.unmount();
    const feed = await render(VideoHubTopBar, { controller: new VideoHubController() });
    expect(rect().x).toBe(x);
    expect(rect().y).toBe(y);
    expect(page.getByTestId('back-home').element().textContent?.trim()).toBe('');
    expect(page.getByTestId('back-home').element().getAttribute('href')).toBe('/home');
    await feed.unmount();
    hub.destroy();
  });
}
test('V toggles the current platform author panel and refreshes recommendations once on double click', async () => {
  await page.viewport(1280, 800);
  const hub = new HubModel();
  hub.source = 'bilibili';
  hub.query = '保留筛选';
  await render(HomeShell, { hub });
  const mark = page.getByTestId('hub-mark');
  const panel = page.getByRole('complementary', { name: '作者侧栏' });
  await expect.element(panel).toBeVisible();
  await mark.click();
  await expect.element(panel).not.toBeInTheDocument();
  await mark.click();
  await expect.element(panel).toBeVisible();
  expect(hub.source).toBe('bilibili');
  expect(hub.query).toBe('保留筛选');
  hub.navigate('home', 'all');
  await tick();
  const before = Boolean(document.querySelector('aside'));
  await mark.dblClick();
  await new Promise((resolve) => setTimeout(resolve, 450));
  expect(hub.homeRevision).toBe(1);
  expect(Boolean(document.querySelector('aside'))).toBe(before);
  hub.destroy();
});

test('keeps accessible names for icon-only platform filters', async ({ router }) => {
  await router.goto('/home');
  const hub = new HubModel();
  await hub.load();
  await render(HomeTopBar, { hub });
  expect(document.querySelectorAll('header [role="tab"]')).toHaveLength(3);
  for (const [id, label] of Object.entries({ bilibili: '哔哩哔哩', douyin: '抖音', youtube: 'YouTube' })) {
    const button = page.getByRole('tab', { name: label, exact: true });
    expect(button.element().textContent?.trim()).toBe('');
    await button.click();
    expect(hub.source).toBe(id);
  }
  hub.destroy();
});

test('limits the author sidebar to the three primary platforms and previews collections and history', async () => {
  await page.viewport(1280, 800);
  const hub = new HubModel();
  hub.authorsOpen = true;
  await render(HomeShell, { hub });
  for (const source of ['all', 'x', 'instagram', 'other', 'bilibili', 'douyin', 'youtube']) {
    hub.source = source;
    await tick();
    expect(Boolean(document.querySelector('aside'))).toBe(['bilibili', 'douyin', 'youtube'].includes(source));
  }
  hub.source = 'all';
  await tick();
  expect(document.querySelector('aside')).toBeNull();
  hub.source = 'douyin';
  for (const view of ['history', 'favorites', 'cinema', 'library', 'settings', 'author', 'import', 'trash']) {
    hub.view = view;
    await tick();
    expect(document.querySelector('aside')).toBeNull();
  }
  hub.view = 'home';
  await tick();
  const nav = page.getByRole('navigation', { name: '个人导航' });
  await nav.getByRole('link', { name: '收藏' }).hover();
  await expect.element(page.getByRole('region', { name: '收藏预览' })).toBeVisible();
  await nav.getByRole('link', { name: '历史' }).hover();
  await expect.element(page.getByRole('region', { name: '历史预览' })).toBeVisible();
  hub.destroy();
});
test('switches labels and icons without changing accessible names', async () => {
  await page.viewport(1024, 768);
  const hub = new HubModel();
  await render(HomeTopBar, { hub });
  const link = page.getByRole('link', { name: '管理' });
  for (const mode of ['icon', 'text', 'stacked'] as const) {
    display.setNavMode(mode);
    await tick();
    expect(link.element().textContent?.trim()).toBe(mode === 'icon' ? '' : '管理');
    expect(!!link.element().querySelector('svg')).toBe(mode !== 'text');
  }
  display.reset();
  hub.destroy();
});

test('optional entries follow settings and reset to the three defaults', async ({ router }) => {
  await router.goto('/home');
  await page.viewport(390, 844);
  const hub = new HubModel();
  await hub.load();
  await render(HomeShell, { hub });
  display.setField('platformX', true);
  display.setField('platformInstagram', true);
  await tick();
  expect(document.querySelectorAll('header [role="tab"]')).toHaveLength(5);
  for (const label of ['X', 'Instagram']) {
    await page.getByRole('tab', { name: label, exact: true }).click();
    expect(hub.source).toBe(label.toLowerCase());
    expect(document.querySelector('aside')).toBeNull();
  }
  display.reset();
  await tick();
  expect(document.querySelectorAll('header [role="tab"]')).toHaveLength(3);
  await page.getByRole('tab', { name: '抖音', exact: true }).click();
  await page.getByRole('button', { name: '全部作者' }).click();
  await expect.element(page.getByRole('complementary', { name: '作者侧栏' })).toBeVisible();
  await page.getByRole('link', { name: '首页', exact: true }).click();
  expect(hub.source).toBe('all');
  expect(document.querySelector('aside')).toBeNull();
  hub.destroy();
});

test('platform tools are available directly in the platform grid', async ({ router }) => {
  await router.goto('/home?source=douyin');
  await page.viewport(1888, 800);
  const hub = new HubModel();
  await hub.load();
  const { default: LibraryView } = await import('./LibraryView.svelte');
  await render(LibraryView, { hub });
  const panel = page.getByRole('region', { name: '抖音', exact: true });
  expect(panel.element().getBoundingClientRect().width).toBeGreaterThan(1600);
  expect(panel.element().textContent).not.toContain('查看全部');
  for (const label of ['最新入库', '管理', '网格视图', '列表视图']) {
    await expect.element(panel.getByRole('button', { name: label, exact: true })).toBeVisible();
  }
  await expect.element(panel.getByRole('button', { name: '回收站', exact: true })).not.toBeInTheDocument();
  await panel.getByRole('button', { name: '列表视图' }).click();
  await expect.element(panel.getByRole('button', { name: '列表视图' })).toHaveAttribute('aria-pressed', 'true');
  hub.destroy();
});
