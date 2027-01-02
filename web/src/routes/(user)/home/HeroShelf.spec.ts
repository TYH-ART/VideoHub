import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import HeroShelf from './HeroShelf.svelte';
import type { Clip, HubModel, WatchHistoryEntry } from './model.svelte.ts';

function makeClip(index: number, source: string, width: number, height: number): Clip {
  const id = `clip-${index}`;
  return {
    id,
    source,
    title: `Video ${index}`,
    author: `Author ${index % 5}`,
    tags: [],
    duration: 120,
    cover: '',
    url: '',
    asset: {
      id,
      width,
      height,
    } as Clip['asset'],
  };
}

function createMockHub(initialClips: Clip[]): HubModel {
  const hub = {
    loading: false,
    assembling: false,
    error: '',
    query: '',
    view: 'home',
    source: 'all',
    homeRevision: 0,
    clips: initialClips,
    pinned: [] as string[],
    explicitPinned: [] as string[],
    history: {} as Record<string, WatchHistoryEntry>,
    play: vi.fn(),
    load: vi.fn(async () => {}),
    navigate: vi.fn(),
    saved: vi.fn(() => false),
    setSaved: vi.fn(async () => {}),
    togglePin: vi.fn(async () => {}),
  };
  return hub as unknown as HubModel;
}

describe('HeroShelf', () => {
  it('keeps the hero above a mixed grid with uniform landscape frames', async () => {
    const clips = [
      makeClip(1, 'bilibili', 1920, 1080),
      makeClip(2, 'douyin', 1080, 1920),
      makeClip(3, 'youtube', 1920, 1080),
      makeClip(4, 'instagram', 1080, 1350),
      makeClip(5, 'bilibili', 1920, 1080),
      makeClip(6, 'douyin', 1080, 1920),
    ];
    const hub = createMockHub(clips);

    await render(HeroShelf, { hub });
    await tick();

    await expect.element(page.getByRole('region', { name: '首屏推荐' })).toBeVisible();
    await expect.element(page.getByRole('region', { name: '发现推荐' })).toBeVisible();
    await expect.element(page.getByRole('region', { name: '哔哩哔哩' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('region', { name: '抖音' })).not.toBeInTheDocument();

    const items = document.querySelectorAll<HTMLElement>('[data-testid="waterfall-item"]');
    expect(items.length).toBe(6);

    const renderedIds = new Set(Array.from(items, (node) => node.dataset.clipId));
    expect(renderedIds).toEqual(new Set(clips.map((clip) => clip.id)));

    const portraitNode = Array.from(items).find((node) => node.dataset.clipId === 'clip-2');
    const landscapeNode = Array.from(items).find((node) => node.dataset.clipId === 'clip-1');
    expect(Number(portraitNode?.style.getPropertyValue('--card-aspect'))).toBeCloseTo(16 / 9, 2);
    expect(Number(landscapeNode?.style.getPropertyValue('--card-aspect'))).toBeCloseTo(16 / 9, 2);
  });

  it('does not trigger infinite loading on empty library', async () => {
    const emptyHub = createMockHub([]);
    await render(HeroShelf, { hub: emptyHub });
    await tick();
    expect(document.querySelectorAll('[data-testid="waterfall-item"]').length).toBe(0);
  });

  it('does not trigger infinite loading on small library', async () => {
    const smallHub = createMockHub([makeClip(1, 'bilibili', 1920, 1080), makeClip(2, 'douyin', 1080, 1920)]);
    await render(HeroShelf, { hub: smallHub });
    await tick();
    expect(document.querySelectorAll('[data-testid="waterfall-item"]').length).toBe(2);
  });

  it('appends more items when HomeShell main container scrolls to bottom and limits mounted DOM', async () => {
    const clips = Array.from({ length: 60 }, (_, index) =>
      makeClip(index + 1, index % 2 === 0 ? 'bilibili' : 'douyin', index % 2 === 0 ? 1920 : 1080, index % 2 === 0 ? 1080 : 1920),
    );
    const hub = createMockHub(clips);
    const main = document.createElement('main');
    main.style.height = '600px';
    main.style.overflowY = 'auto';
    document.body.append(main);

    try {
      await render(HeroShelf, { target: main, props: { hub } });
      await tick();

      const initialCount = main.querySelectorAll('[data-testid="waterfall-item"]').length;
      expect(initialCount).toBeGreaterThan(0);
      expect(initialCount).toBeLessThan(60);

      main.scrollTop = main.scrollHeight;
      main.dispatchEvent(new Event('scroll'));
      await tick();

      const afterScrollNodes = main.querySelectorAll<HTMLElement>('[data-testid="waterfall-item"]');
      expect(afterScrollNodes.length).toBeGreaterThan(0);
      expect(afterScrollNodes.length).toBeLessThan(60);
    } finally {
      main.remove();
    }
  });
});
