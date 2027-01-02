import { describe, expect, it } from 'vitest';
import {
  HomeFeedDeck,
  computeMasonryLayout,
  getVisibleMasonryItems,
  resolveClipAspectRatio,
  resolveWaterfallColumns,
} from './home-feed.ts';
import type { Clip } from './model.svelte.ts';

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makeClip(id: string, source: string, width?: number, height?: number): Clip {
  return {
    id,
    source,
    title: `Clip ${id}`,
    author: 'Author',
    tags: [],
    duration: 60,
    cover: '',
    url: '',
    asset: {
      id,
      width,
      height,
    } as Clip['asset'],
  };
}

describe('HomeFeedDeck', () => {
  it('emits every clip once before starting a new cycle without adjacent duplicates or duplicate keys', () => {
    const deck = new HomeFeedDeck(createSeededRandom(42));
    const ids = ['a', 'b', 'c', 'd', 'e'];
    deck.reset(ids);

    const firstCycle = deck.append(5, true);
    expect(firstCycle).toHaveLength(5);
    expect(new Set(firstCycle.map((entry) => entry.clipId))).toEqual(new Set(ids));
    expect(deck.cycle).toBe(0);

    const more = deck.append(20, true);
    expect(more).toHaveLength(20);
    expect(deck.entries).toHaveLength(25);

    const allKeys = deck.entries.map((entry) => entry.key);
    expect(new Set(allKeys).size).toBe(allKeys.length);

    for (let index = 1; index < deck.entries.length; index++) {
      expect(deck.entries[index].clipId).not.toBe(deck.entries[index - 1].clipId);
    }
  });

  it('avoids adjacent duplicates even with only 2 clips across many cycles', () => {
    const deck = new HomeFeedDeck(createSeededRandom(7));
    deck.reset(['x', 'y']);
    deck.append(30, true);

    expect(deck.entries).toHaveLength(30);
    for (let index = 1; index < deck.entries.length; index++) {
      expect(deck.entries[index].clipId).not.toBe(deck.entries[index - 1].clipId);
    }
  });

  it('does not loop when pool is empty or has only 1 clip', () => {
    const emptyDeck = new HomeFeedDeck(createSeededRandom(1));
    emptyDeck.reset([]);
    expect(emptyDeck.append(10, true)).toEqual([]);

    const singleDeck = new HomeFeedDeck(createSeededRandom(1));
    singleDeck.reset(['only']);
    expect(singleDeck.append(10, true).map((entry) => entry.clipId)).toEqual(['only']);
    expect(singleDeck.append(10, true)).toEqual([]);
  });

  it('preserves emitted order when paginated clips are added via syncPool', () => {
    const deck = new HomeFeedDeck(createSeededRandom(99));
    deck.reset(['c1', 'c2', 'c3', 'c4']);
    deck.append(2, false);
    const beforeKeys = deck.entries.map((entry) => entry.key);

    deck.syncPool(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
    expect(deck.entries.map((entry) => entry.key)).toEqual(beforeKeys);

    const rest = deck.append(4, false);
    const allCycleZeroIds = [...deck.entries].map((entry) => entry.clipId);
    expect(rest).toHaveLength(4);
    expect(new Set(allCycleZeroIds)).toEqual(new Set(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']));
  });

  it('removes hidden clips from emitted entries and remaining pool', () => {
    const deck = new HomeFeedDeck(createSeededRandom(11));
    deck.reset(['c1', 'c2', 'c3']);
    deck.append(3, false);

    const changed = deck.syncPool(['c1', 'c3']);
    expect(changed).toBe(true);
    expect(deck.entries.map((entry) => entry.clipId).sort()).toEqual(['c1', 'c3']);
  });
});

describe('masonry layout and virtualization', () => {
  it('resolves natural aspect ratios for landscape, portrait, and fallback clips', () => {
    expect(resolveClipAspectRatio(makeClip('1', 'bilibili', 1920, 1080))).toBeCloseTo(16 / 9, 2);
    expect(resolveClipAspectRatio(makeClip('2', 'douyin', 1080, 1920))).toBeCloseTo(9 / 16, 2);
    expect(resolveClipAspectRatio(makeClip('3', 'douyin'))).toBeCloseTo(9 / 16, 2);
    expect(resolveClipAspectRatio(makeClip('4', 'youtube'))).toBeCloseTo(16 / 9, 2);
  });

  it('adapts column count for mobile, tablet, 1904px default 5 columns, and custom density', () => {
    const defaultDensity = (base: number) => Math.max(1, Math.round(base * 1.5));
    expect(resolveWaterfallColumns(390, defaultDensity)).toBe(2);
    expect(resolveWaterfallColumns(768, defaultDensity)).toBe(3);
    expect(resolveWaterfallColumns(1100, defaultDensity)).toBe(4);
    expect(resolveWaterfallColumns(1440, defaultDensity)).toBe(5);
    expect(resolveWaterfallColumns(1904, defaultDensity)).toBe(5);
    expect(resolveWaterfallColumns(1904, (base) => Math.max(1, Math.round(base * 1.25)))).toBe(4);
    expect(resolveWaterfallColumns(1904, (base) => Math.max(1, Math.round(base * 1.0)))).toBe(3);
    expect(resolveWaterfallColumns(1904, (base) => Math.max(1, Math.round(base * 1.75)))).toBe(6);
  });

  it('lays out uniform 16:9 aligned rows and virtualizes visible window with scroll-back restoration', () => {
    const deck = new HomeFeedDeck(createSeededRandom(3));
    const ids = Array.from({ length: 120 }, (_, index) => `clip-${index}`);
    deck.reset(ids);
    deck.append(120, false);

    const layout = computeMasonryLayout(deck.entries, undefined, {
      containerWidth: 1904,
      columnCount: 5,
      gap: 20,
      rowGap: 24,
      footerHeight: 72,
    });

    expect(layout.items).toHaveLength(120);
    expect(layout.totalHeight).toBeGreaterThan(3000);

    for (let col = 0; col < 5; col++) {
      expect(layout.items[col].row).toBe(0);
      expect(layout.items[col].column).toBe(col);
      expect(layout.items[col].top).toBe(0);
      expect(layout.items[col].aspectRatio).toBeCloseTo(16 / 9, 4);
      expect(layout.items[col + 5].row).toBe(1);
      expect(layout.items[col + 5].left).toBeCloseTo(layout.items[col].left, 2);
      expect(layout.items[col + 5].top).toBe(layout.items[5].top);
    }

    const topVisible = getVisibleMasonryItems(layout.items, 0, 800, 400);
    expect(topVisible.length).toBeGreaterThan(0);
    expect(topVisible.length).toBeLessThan(60);

    const midVisible = getVisibleMasonryItems(layout.items, 2000, 2800, 400);
    expect(midVisible.length).toBeGreaterThan(0);
    expect(midVisible.length).toBeLessThan(60);
    expect(midVisible[0].entry.key).not.toBe(topVisible[0].entry.key);

    const restoredTop = getVisibleMasonryItems(layout.items, 0, 800, 400);
    expect(restoredTop.map((item) => item.entry.key)).toEqual(topVisible.map((item) => item.entry.key));
  });
});
