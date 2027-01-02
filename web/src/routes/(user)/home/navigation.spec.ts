import { test } from '#test/unit/fixtures.ts';
import { tick } from 'svelte';
import { expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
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
  expect(document.querySelector('aside')?.hasAttribute('hidden')).toBe(true);
  await mark.click();
  await expect.element(panel).toBeVisible();
  expect(hub.source).toBe('bilibili');
  expect(hub.query).toBe('保留筛选');
  hub.navigate('home', 'all');
  await tick();
  expect(document.querySelector('aside')).toBeNull();
  await mark.click();
  await tick();
  expect(hub.homeRevision).toBe(0);
  expect(document.querySelector('aside')).toBeNull();
  await mark.dblClick();
  await tick();
  expect(hub.homeRevision).toBe(1);
  expect(document.querySelector('aside')).toBeNull();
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
  hub.view = 'author';
  await tick();
  expect(document.querySelector('aside')?.hasAttribute('hidden')).toBe(true);
  for (const view of ['history', 'favorites', 'cinema', 'library', 'settings', 'import', 'trash']) {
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
  expect(document.querySelector('nav a[href*="view=library"]')).toBeNull();
  const link = page.getByRole('link', { name: '影视' });
  for (const mode of ['icon', 'text', 'stacked'] as const) {
    display.setNavMode(mode);
    await tick();
    expect(link.element().textContent?.trim()).toBe(mode === 'icon' ? '' : '影视');
    expect(!!link.element().querySelector('svg')).toBe(mode !== 'text');
  }
  display.reset();
  hub.destroy();
});

test('preserves douyin author sidebar DOM, search, and collapse state when returning from author view', async () => {
  await page.viewport(1280, 800);
  const hub = new HubModel();
  hub.source = 'douyin';
  await render(HomeShell, { hub });
  const asideBefore = document.querySelector('aside');
  expect(asideBefore).not.toBeNull();
  const searchInput = page.getByRole('searchbox', { name: '搜索作者' });
  await searchInput.fill('测试作者');
  const mark = page.getByTestId('hub-mark');
  await mark.click();
  expect(hub.authorsOpen).toBe(false);
  hub.navigate('author', 'douyin', '测试作者');
  await tick();
  expect(document.querySelector('aside')).toBe(asideBefore);
  expect(asideBefore?.hasAttribute('hidden')).toBe(true);
  hub.navigate('home', 'douyin');
  await tick();
  expect(document.querySelector('aside')).toBe(asideBefore);
  expect(hub.authorsOpen).toBe(false);
  await mark.click();
  expect(hub.authorsOpen).toBe(true);
  await expect.element(searchInput).toHaveValue('测试作者');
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

test('expands desktop search leftward next to favorites without shifting right icons and collapses on Escape, outside click, or toggle', async () => {
  await page.viewport(1280, 800);
  const hub = new HubModel();
  await render(HomeTopBar, { hub });

  const desktopSearch = page.getByTestId('desktop-search');
  const favoritesLink = page.getByRole('navigation', { name: '个人导航' }).getByRole('link', { name: '收藏' });
  const trigger = desktopSearch.getByRole('button', { name: '展开搜索' });

  await expect.element(desktopSearch).toHaveAttribute('data-open', 'false');
  await expect.element(trigger).toHaveAttribute('aria-expanded', 'false');

  const favoritesBefore = favoritesLink.element().getBoundingClientRect();
  const triggerBefore = trigger.element().getBoundingClientRect();
  expect(triggerBefore.right).toBeLessThanOrEqual(favoritesBefore.left);

  await trigger.click();
  await tick();

  await expect.element(desktopSearch).toHaveAttribute('data-open', 'true');
  const collapseTrigger = desktopSearch.getByRole('button', { name: '收起搜索' });
  await expect.element(collapseTrigger).toHaveAttribute('aria-expanded', 'true');

  const input = desktopSearch.getByRole('searchbox', { name: '搜索视频、作者、标签' });
  await expect.element(input).toHaveFocus();

  const favoritesAfter = favoritesLink.element().getBoundingClientRect();
  const triggerAfter = collapseTrigger.element().getBoundingClientRect();
  expect(Math.round(favoritesAfter.x)).toBe(Math.round(favoritesBefore.x));
  expect(Math.round(triggerAfter.x)).toBe(Math.round(triggerBefore.x));
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(1280);

  await input.fill('测试关键词');
  expect(hub.query).toBe('测试关键词');
  expect(hub.view).toBe('library');

  await desktopSearch.getByRole('button', { name: '清空搜索' }).click();
  expect(hub.query).toBe('');
  await expect.element(input).toHaveFocus();

  await userEvent.keyboard('{Escape}');
  await expect.element(desktopSearch).toHaveAttribute('data-open', 'false');

  await desktopSearch.getByRole('button', { name: '展开搜索' }).click();
  await expect.element(desktopSearch).toHaveAttribute('data-open', 'true');
  await page.getByTestId('hub-mark').click();
  await expect.element(desktopSearch).toHaveAttribute('data-open', 'false');

  await desktopSearch.getByRole('button', { name: '展开搜索' }).click();
  await expect.element(desktopSearch).toHaveAttribute('data-open', 'true');
  await desktopSearch.getByRole('button', { name: '收起搜索' }).click();
  await expect.element(desktopSearch).toHaveAttribute('data-open', 'false');

  hub.destroy();
});

test('keeps search usable without horizontal overflow on narrow desktop and mobile viewports', async () => {
  await page.viewport(834, 844);
  const hub = new HubModel();
  const view = await render(HomeTopBar, { hub });
  const desktopSearch = page.getByTestId('desktop-search');
  await desktopSearch.getByRole('button', { name: '展开搜索' }).click();
  await expect.element(desktopSearch).toHaveAttribute('data-open', 'true');
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(834);
  await view.unmount();

  await page.viewport(390, 844);
  await render(HomeTopBar, { hub });
  const mobileTrigger = page.getByRole('button', { name: '展开搜索' });
  await mobileTrigger.click();
  const mobileInput = page.getByRole('searchbox', { name: '搜索视频、作者、标签' });
  await expect.element(mobileInput).toBeVisible();
  await expect.element(mobileInput).toHaveFocus();
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  await userEvent.keyboard('{Escape}');
  await expect.element(mobileInput).not.toBeInTheDocument();

  hub.destroy();
});
