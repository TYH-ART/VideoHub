import '../../../app.css';
import { tick } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import HeroShelf from './HeroShelf.svelte';
import HomeWaterfall from './HomeWaterfall.svelte';
import type { Clip, HubModel, WatchHistoryEntry } from './model.svelte.ts';

function makeMixedClips(count: number): Clip[] {
  const sources = ['bilibili', 'douyin', 'youtube', 'instagram'] as const;
  const dimensions: Array<[number, number]> = [
    [1920, 1080],
    [1080, 1920],
    [1600, 900],
    [1080, 1350],
  ];
  return Array.from({ length: count }, (_, index) => {
    const id = `clip-${index + 1}`;
    const source = sources[index % sources.length];
    const [width, height] = dimensions[index % dimensions.length];
    return {
      id,
      source,
      title: `Mixed Clip ${index + 1} ${index % 2 === 0 ? 'Landscape' : 'Portrait'}`,
      author: `Author ${index % 12}`,
      tags: ['test'],
      duration: 120 + (index % 60),
      cover: '',
      url: '',
      asset: {
        id,
        width,
        height,
      } as Clip['asset'],
    };
  });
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

function createScrollableMain(width = 1200, height = 720): HTMLElement {
  const main = document.createElement('main');
  main.style.width = `${width}px`;
  main.style.height = `${height}px`;
  main.style.overflowY = 'auto';
  main.style.overflowX = 'hidden';
  main.style.position = 'relative';
  main.style.boxSizing = 'border-box';
  main.style.padding = '16px';
  document.body.append(main);
  return main;
}

async function flushLayout(): Promise<void> {
  await tick();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await tick();
}

async function scrollMainTo(main: HTMLElement, top: number): Promise<void> {
  main.scrollTop = top;
  main.dispatchEvent(new Event('scroll'));
  await flushLayout();
}

function getMountedItems(main: HTMLElement): HTMLElement[] {
  return Array.from(main.querySelectorAll<HTMLElement>('[data-testid="waterfall-item"]'));
}

function getViewportVisibleItems(main: HTMLElement): HTMLElement[] {
  const mainRect = main.getBoundingClientRect();
  return getMountedItems(main).filter((item) => {
    const rect = item.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > mainRect.top && rect.top < mainRect.bottom;
  });
}

function getEntryKeys(items: HTMLElement[]): string[] {
  return items.map((item) => item.dataset.entryKey ?? '');
}

function findOverlappingPair(items: HTMLElement[], tolerancePx = 1): [string, string] | null {
  const rects = items.map((item) => ({
    key: item.dataset.entryKey ?? item.dataset.clipId ?? 'unknown',
    rect: item.getBoundingClientRect(),
  }));

  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i].rect;
      const b = rects[j].rect;
      const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (overlapX > tolerancePx && overlapY > tolerancePx) {
        return [rects[i].key, rects[j].key];
      }
    }
  }
  return null;
}

describe('waterfall scroll acceptance', () => {
  it('appends on bottom scroll, stays non-blank across multiple scrolls, restores order on scroll up, loops to cycle 1, keeps order on progress update, and has no overlapping cards', async () => {
    const clips = makeMixedClips(120);
    const hub = createMockHub(clips);
    const main = createScrollableMain(1200, 720);

    try {
      const screen = await render(HomeWaterfall, {
        target: main,
        props: { hub, clips, queryKey: '' },
      });
      await flushLayout();

      const waterfall = main.querySelector<HTMLElement>('[data-testid="home-waterfall"]');
      expect(waterfall).not.toBeNull();

      const initialHeight = waterfall!.getBoundingClientRect().height;
      const initialVisible = getViewportVisibleItems(main);
      const initialKeys = getEntryKeys(initialVisible);
      expect(initialHeight).toBeGreaterThan(0);
      expect(initialVisible.length).toBeGreaterThan(0);
      expect(findOverlappingPair(initialVisible)).toBeNull();

      const seenKeys = new Set<string>(getEntryKeys(getMountedItems(main)));
      const initialSeenCount = seenKeys.size;

      await scrollMainTo(main, main.scrollHeight);
      const afterFirstAppendHeight = waterfall!.getBoundingClientRect().height;
      for (const key of getEntryKeys(getMountedItems(main))) {
        seenKeys.add(key);
      }
      expect(afterFirstAppendHeight).toBeGreaterThan(initialHeight);
      expect(seenKeys.size).toBeGreaterThan(initialSeenCount);

      let reachedSecondCycle = false;
      for (let step = 0; step < 30; step++) {
        const nextTop = Math.min(main.scrollHeight, main.scrollTop + Math.floor(main.clientHeight * 0.85));
        await scrollMainTo(main, nextTop);

        const visibleNow = getViewportVisibleItems(main);
        expect(visibleNow.length).toBeGreaterThan(0);
        expect(findOverlappingPair(visibleNow)).toBeNull();

        for (const key of getEntryKeys(getMountedItems(main))) {
          seenKeys.add(key);
          if (key.startsWith('1:')) {
            reachedSecondCycle = true;
          }
        }

        if (main.scrollTop + main.clientHeight >= main.scrollHeight - 20) {
          await scrollMainTo(main, main.scrollHeight);
          for (const key of getEntryKeys(getMountedItems(main))) {
            seenKeys.add(key);
            if (key.startsWith('1:')) {
              reachedSecondCycle = true;
            }
          }
        }

        if (reachedSecondCycle) {
          break;
        }
      }

      expect(reachedSecondCycle).toBe(true);
      expect(seenKeys.size).toBeGreaterThan(clips.length);

      await scrollMainTo(main, 0);
      const restoredVisible = getViewportVisibleItems(main);
      const restoredKeys = getEntryKeys(restoredVisible);
      expect(restoredKeys).toEqual(initialKeys);
      expect(findOverlappingPair(restoredVisible)).toBeNull();

      const updatedHistory: Record<string, WatchHistoryEntry> = {
        ...hub.history,
        [clips[0].id]: { time: 45, duration: clips[0].duration, at: Date.now() },
        [clips[1].id]: { time: 80, duration: clips[1].duration, at: Date.now() },
      };
      const updatedHub = {
        ...(hub as unknown as Record<string, unknown>),
        history: updatedHistory,
      } as unknown as HubModel;

      await screen.rerender({ hub: updatedHub, clips, queryKey: '' });
      await flushLayout();

      const afterProgressKeys = getEntryKeys(getViewportVisibleItems(main));
      expect(afterProgressKeys).toEqual(initialKeys);
      expect(findOverlappingPair(getViewportVisibleItems(main))).toBeNull();
    } finally {
      main.remove();
    }
  });

  it('supports async loading from empty clips in HomeWaterfall and still appends on scroll without blanking', async () => {
    const clips = makeMixedClips(120);
    const hub = createMockHub([]);
    const main = createScrollableMain(1200, 720);

    try {
      const screen = await render(HomeWaterfall, {
        target: main,
        props: { hub, clips: [], queryKey: '' },
      });
      await flushLayout();
      expect(getMountedItems(main).length).toBe(0);

      const loadedHub = createMockHub(clips);
      await screen.rerender({ hub: loadedHub, clips, queryKey: '' });
      await flushLayout();

      const waterfall = main.querySelector<HTMLElement>('[data-testid="home-waterfall"]');
      expect(waterfall).not.toBeNull();
      const initialHeight = waterfall!.getBoundingClientRect().height;
      const initialVisible = getViewportVisibleItems(main);
      expect(initialHeight).toBeGreaterThan(0);
      expect(initialVisible.length).toBeGreaterThan(0);
      expect(findOverlappingPair(initialVisible)).toBeNull();

      await scrollMainTo(main, main.scrollHeight);
      const afterScrollHeight = waterfall!.getBoundingClientRect().height;
      const afterScrollVisible = getViewportVisibleItems(main);

      expect(afterScrollHeight).toBeGreaterThan(initialHeight);
      expect(afterScrollVisible.length).toBeGreaterThan(0);
      expect(findOverlappingPair(afterScrollVisible)).toBeNull();
    } finally {
      main.remove();
    }
  });

  it('supports async loading from empty clips in HeroShelf and still appends on scroll without blanking', async () => {
    const clips = makeMixedClips(120);
    const emptyHub = createMockHub([]);
    const main = createScrollableMain(1200, 720);

    try {
      const screen = await render(HeroShelf, {
        target: main,
        props: { hub: emptyHub },
      });
      await flushLayout();
      expect(getMountedItems(main).length).toBe(0);

      const loadedHub = createMockHub(clips);
      await screen.rerender({ hub: loadedHub });
      await flushLayout();

      const waterfall = main.querySelector<HTMLElement>('[data-testid="home-waterfall"]');
      expect(waterfall).not.toBeNull();
      const initialHeight = waterfall!.getBoundingClientRect().height;
      expect(initialHeight).toBeGreaterThan(0);

      await scrollMainTo(main, main.scrollHeight);
      const afterScrollHeight = waterfall!.getBoundingClientRect().height;
      const afterScrollVisible = getViewportVisibleItems(main);

      expect(afterScrollHeight).toBeGreaterThan(initialHeight);
      expect(afterScrollVisible.length).toBeGreaterThan(0);
      expect(findOverlappingPair(afterScrollVisible)).toBeNull();
    } finally {
      main.remove();
    }
  });

  it('renders a 5-column aligned 16:9 grid at 1904px width and appends on scroll without blanking', async () => {
    const clips = makeMixedClips(120);
    const hub = createMockHub(clips);
    const main = createScrollableMain(1936, 900);

    try {
      await render(HomeWaterfall, {
        target: main,
        props: { hub, clips, queryKey: '' },
      });
      await flushLayout();

      const waterfall = main.querySelector<HTMLElement>('[data-testid="home-waterfall"]');
      expect(waterfall).not.toBeNull();
      const initialHeight = waterfall!.getBoundingClientRect().height;

      const row0 = getMountedItems(main).filter((item) => item.dataset.row === '0');
      const row1 = getMountedItems(main).filter((item) => item.dataset.row === '1');
      expect(row0).toHaveLength(5);
      expect(row1).toHaveLength(5);

      const row0Tops = row0.map((item) => item.getBoundingClientRect().top);
      for (const top of row0Tops) {
        expect(Math.abs(top - row0Tops[0])).toBeLessThanOrEqual(1);
      }

      for (let col = 0; col < 5; col++) {
        const topItem = row0[col].getBoundingClientRect();
        const nextItem = row1[col].getBoundingClientRect();
        expect(Math.abs(nextItem.left - topItem.left)).toBeLessThanOrEqual(1);

        if (col > 0) {
          const prevItem = row0[col - 1].getBoundingClientRect();
          const gap = topItem.left - prevItem.right;
          expect(Math.abs(gap - 20)).toBeLessThanOrEqual(1.5);
        }

        const thumb = row0[col].querySelector<HTMLElement>('.clip-thumb');
        expect(thumb).not.toBeNull();
        const thumbRect = thumb!.getBoundingClientRect();
        expect(Math.abs(thumbRect.width / thumbRect.height - 16 / 9)).toBeLessThan(0.05);
      }

      expect(findOverlappingPair(getViewportVisibleItems(main))).toBeNull();

      await scrollMainTo(main, main.scrollHeight);
      const afterScrollHeight = waterfall!.getBoundingClientRect().height;
      const afterScrollVisible = getViewportVisibleItems(main);
      expect(afterScrollHeight).toBeGreaterThan(initialHeight);
      expect(afterScrollVisible.length).toBeGreaterThan(0);
      expect(findOverlappingPair(afterScrollVisible)).toBeNull();
    } finally {
      main.remove();
    }
  });
});
