import { tick } from 'svelte';
import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import '../../../app.css';
import VideoHubTopBar from '../videohub/VideoHubTopBar.svelte';
import { VideoHubController } from '../videohub/videohub-state.svelte.ts';
import HeroShelf from './HeroShelf.svelte';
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
    const wasOpen = hub.authorsOpen;
    await mark.click();
    await expect.poll(() => hub.authorsOpen).toBe(!wasOpen);
    expect(navigate).not.toHaveBeenCalled();
    await mark.dblClick();
    expect(hub.homeRevision).toBe(1);
    expect(hub.authorsOpen).toBe(!wasOpen);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(page.getByRole('link', { name: '导入' }).element().textContent?.trim()).toBe('');
    hub.view = 'library';
    await tick();

    await mark.click();
    expect(navigate).toHaveBeenCalledWith('home');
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
test('keeps accessible names for icon-only platform filters', async () => {
  const hub = new HubModel();
  await render(HeroShelf, { hub });
  for (const [id, label] of Object.entries({ all: '综合', bilibili: '哔哩哔哩', douyin: '抖音', youtube: 'YouTube' })) {
    const button = page.getByRole('tab', { name: label, exact: true });
    expect(button.element().textContent?.trim()).toBe('');
    await button.click();
    expect(hub.source).toBe(id);
  }
  hub.destroy();
});

test('limits the author sidebar to home and previews collections and history', async () => {
  await page.viewport(1280, 800);
  const hub = new HubModel();
  hub.authorsOpen = true;
  await render(HomeShell, { hub });
  await expect.element(page.getByRole('complementary', { name: '作者侧栏' })).toBeVisible();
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
  const link = page.getByRole('link', { name: '视频库' });
  for (const mode of ['icon', 'text', 'stacked'] as const) {
    display.setNavMode(mode);
    await tick();
    expect(link.element().textContent?.trim()).toBe(mode === 'icon' ? '' : '视频库');
    expect(!!link.element().querySelector('svg')).toBe(mode !== 'text');
  }
  display.reset();
  hub.destroy();
});
