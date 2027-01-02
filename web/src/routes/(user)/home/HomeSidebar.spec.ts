import { tick } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import HomeSidebar from './HomeSidebar.svelte';
import { authorOrders, sortPlatformAuthors, type AuthorEntry } from './authors.svelte.ts';
import type { Clip, HubModel } from './model.svelte.ts';

function makeClip(id: string, source: string, author: string): Clip {
  return {
    id,
    source,
    title: `Video ${id}`,
    author,
    tags: [],
    duration: 60,
    cover: '',
    url: '',
    asset: { id } as Clip['asset'],
  };
}

function getRenderedAuthorNames(): string[] {
  const buttons = Array.from(document.querySelectorAll('aside section div button'));
  return buttons
    .map((button) => button.querySelector('span.truncate')?.textContent?.trim() ?? '')
    .filter(Boolean);
}

describe('author pinning order', () => {
  const entries: AuthorEntry[] = [
    { name: '大作者', count: 12, cover: '' },
    { name: '中作者', count: 6, cover: '' },
    { name: '少作品甲', count: 1, cover: '' },
    { name: '少作品乙', count: 2, cover: '' },
  ];

  it('places pinned authors strictly before unpinned across count, name, and manual modes in pinned order', () => {
    const pinned = ['少作品乙', '少作品甲'];

    expect(sortPlatformAuthors(entries, { mode: 'count', order: [] }, pinned).map((a) => a.name)).toEqual([
      '少作品乙',
      '少作品甲',
      '大作者',
      '中作者',
    ]);

    expect(sortPlatformAuthors(entries, { mode: 'name', order: [] }, pinned).map((a) => a.name)).toEqual([
      '少作品乙',
      '少作品甲',
      '大作者',
      '中作者',
    ]);

    expect(
      sortPlatformAuthors(
        entries,
        { mode: 'manual', order: ['中作者', '大作者', '少作品甲', '少作品乙'] },
        pinned,
      ).map((a) => a.name),
    ).toEqual(['少作品乙', '少作品甲', '中作者', '大作者']);
  });

  it('restores normal sort order after unpinning', () => {
    const pinned = ['少作品甲'];
    expect(sortPlatformAuthors(entries, { mode: 'count', order: [] }, pinned).map((a) => a.name)).toEqual([
      '少作品甲',
      '大作者',
      '中作者',
      '少作品乙',
    ]);

    expect(sortPlatformAuthors(entries, { mode: 'count', order: [] }, []).map((a) => a.name)).toEqual([
      '大作者',
      '中作者',
      '少作品乙',
      '少作品甲',
    ]);
  });
});

describe('HomeSidebar', () => {
  beforeEach(() => {
    localStorage.clear();
    authorOrders.resetPlatform('bilibili');
  });

  it('does not show fake default pins, prioritizes pinned low-count author, and restores order on unpin', async () => {
    const clips = [
      makeClip('c1', 'bilibili', '高产作者'),
      makeClip('c2', 'bilibili', '高产作者'),
      makeClip('c3', 'bilibili', '高产作者'),
      makeClip('c4', 'bilibili', '中产作者'),
      makeClip('c5', 'bilibili', '中产作者'),
      makeClip('c6', 'bilibili', '少作品作者'),
    ];

    const makeHub = (explicitPinned: string[]) =>
      ({
        source: 'bilibili',
        clips,
        pinned: ['高产作者', '中产作者', '少作品作者'],
        explicitPinned,
        navigate: vi.fn(),
      }) as unknown as HubModel;

    const screen = await render(HomeSidebar, { hub: makeHub([]) });
    await tick();

    expect(getRenderedAuthorNames()).toEqual(['高产作者', '中产作者', '少作品作者']);
    await expect.element(page.getByText('置顶', { exact: true })).not.toBeInTheDocument();

    await screen.rerender({ hub: makeHub(['少作品作者']) });
    await tick();

    expect(getRenderedAuthorNames()).toEqual(['少作品作者', '高产作者', '中产作者']);
    await expect.element(page.getByText('置顶', { exact: true })).toBeVisible();

    await screen.rerender({ hub: makeHub([]) });
    await tick();

    expect(getRenderedAuthorNames()).toEqual(['高产作者', '中产作者', '少作品作者']);
    await expect.element(page.getByText('置顶', { exact: true })).not.toBeInTheDocument();
  });
});
