import { tick } from 'svelte';
import { expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import '../../../app.css';
import VideoHubTopBar from '../videohub/VideoHubTopBar.svelte';
import { VideoHubController } from '../videohub/videohub-state.svelte.ts';
import HeroShelf from './HeroShelf.svelte';
import HomeTopBar from './HomeTopBar.svelte';
import { HubModel } from './model.svelte.ts';

for (const width of [390, 834, 1440]) {
  test('keeps the icon in place and switches navigation at ' + width, async () => {
    await page.viewport(width, 844);
    const hub = new HubModel();
    const toggle = vi.fn();
    const home = await render(HomeTopBar, { hub, onToggleSidebar: toggle });
    const mark = page.getByTestId('hub-mark');
    const rect = () => document.querySelector('[data-hub-mark] img')!.getBoundingClientRect();
    const { x, y, width: size } = rect();
    expect(size).toBe(32);
    expect(x + size / 2).toBe(width < 640 ? 32 : 38);
    expect(y + size / 2).toBe(width < 640 ? 28 : 32);
    expect(mark.element().textContent?.trim()).toBe('');
    await mark.click();
    expect(toggle).toHaveBeenCalledOnce();
    expect(page.getByRole('link', { name: '导入' }).element().textContent?.trim()).toBe('');
    hub.view = 'library';
    await tick();
    const navigate = vi.spyOn(hub, 'navigate').mockImplementation(() => {});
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
