import { getDimensions } from '#lib/utils/asset-utils.ts';
import type { Clip } from './model.svelte.ts';

interface VideoHubDimensions {
  width?: number;
  height?: number;
}

function readVideoHubDimensions(asset: Clip['asset'] | undefined): VideoHubDimensions | undefined {
  if (!asset) {
    return undefined;
  }
  return (asset as Clip['asset'] & { videohub?: VideoHubDimensions | null }).videohub ?? undefined;
}

export interface FeedEntry {
  key: string;
  clipId: string;
  cycle: number;
  seq: number;
}

export interface MasonryLayoutOptions {
  containerWidth: number;
  columnCount: number;
  gap: number;
  footerHeight: number;
}

export interface MasonryItemLayout {
  entry: FeedEntry;
  column: number;
  top: number;
  left: number;
  width: number;
  height: number;
  aspectRatio: number;
}

export interface MasonryLayoutResult {
  items: MasonryItemLayout[];
  totalHeight: number;
}

const MIN_ASPECT_RATIO = 0.45;
const MAX_ASPECT_RATIO = 2.4;
const LANDSCAPE_FALLBACK_RATIO = 16 / 9;
const PORTRAIT_FALLBACK_RATIO = 9 / 16;

function shuffleInPlace<T>(items: T[], random: () => number): T[] {
  for (let index = items.length - 1; index > 0; index--) {
    const swapIndex = Math.floor(random() * (index + 1));
    const current = items[index];
    items[index] = items[swapIndex];
    items[swapIndex] = current;
  }
  return items;
}

function uniqueIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    result.push(id);
  }
  return result;
}

export class HomeFeedDeck {
  #random: () => number;
  #poolIds: string[] = [];
  #knownIds = new Set<string>();
  #remainingPool: string[] = [];
  #entries: FeedEntry[] = [];
  #cycle = 0;
  #seq = 0;

  constructor(random: () => number = Math.random) {
    this.#random = random;
  }

  get entries(): readonly FeedEntry[] {
    return this.#entries;
  }

  get remainingInCycle(): number {
    return this.#remainingPool.length;
  }

  get cycle(): number {
    return this.#cycle;
  }

  get poolSize(): number {
    return this.#poolIds.length;
  }

  reset(clipIds: readonly string[]): void {
    const deduped = uniqueIds(clipIds);
    this.#poolIds = deduped;
    this.#knownIds = new Set(deduped);
    this.#remainingPool = shuffleInPlace([...deduped], this.#random);
    this.#entries = [];
    this.#cycle = 0;
    this.#seq = 0;
  }

  syncPool(clipIds: readonly string[]): boolean {
    const deduped = uniqueIds(clipIds);
    const nextSet = new Set(deduped);
    let entriesChanged = false;

    const addedIds: string[] = [];
    for (const id of deduped) {
      if (!this.#knownIds.has(id)) {
        addedIds.push(id);
      }
    }

    if (this.#entries.length > 0) {
      const filteredEntries = this.#entries.filter((entry) => nextSet.has(entry.clipId));
      if (filteredEntries.length !== this.#entries.length) {
        this.#entries = filteredEntries;
        entriesChanged = true;
      }
    }

    this.#remainingPool = this.#remainingPool.filter((id) => nextSet.has(id));

    if (addedIds.length > 0) {
      const shuffledAdded = shuffleInPlace(addedIds, this.#random);
      for (const id of shuffledAdded) {
        const insertAt = Math.floor(this.#random() * (this.#remainingPool.length + 1));
        this.#remainingPool.splice(insertAt, 0, id);
      }
    }

    this.#poolIds = deduped;
    this.#knownIds = nextSet;
    return entriesChanged;
  }

  append(count: number, allowLoop: boolean): FeedEntry[] {
    if (count <= 0 || this.#poolIds.length === 0) {
      return [];
    }

    const appended: FeedEntry[] = [];
    while (appended.length < count) {
      if (this.#remainingPool.length === 0) {
        if (!allowLoop || this.#poolIds.length < 2) {
          break;
        }
        this.#startNextCycle();
      }

      const nextId = this.#remainingPool.shift();
      if (!nextId) {
        break;
      }

      const seq = this.#seq++;
      const entry: FeedEntry = {
        key: `${this.#cycle}:${seq}:${nextId}`,
        clipId: nextId,
        cycle: this.#cycle,
        seq,
      };
      this.#entries.push(entry);
      appended.push(entry);
    }

    return appended;
  }

  #startNextCycle(): void {
    this.#cycle += 1;
    const nextPool = shuffleInPlace([...this.#poolIds], this.#random);
    const lastId = this.#entries.at(-1)?.clipId;
    if (lastId && nextPool.length > 1 && nextPool[0] === lastId) {
      const swapIndex = 1 + Math.floor(this.#random() * (nextPool.length - 1));
      nextPool[0] = nextPool[swapIndex];
      nextPool[swapIndex] = lastId;
    }
    this.#remainingPool = nextPool;
  }
}

export function clampAspectRatio(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return LANDSCAPE_FALLBACK_RATIO;
  }
  return Math.min(MAX_ASPECT_RATIO, Math.max(MIN_ASPECT_RATIO, ratio));
}

export function resolveClipAspectRatio(clip: Clip): number {
  if (clip.asset?.width && clip.asset?.height && clip.asset.width > 0 && clip.asset.height > 0) {
    return clampAspectRatio(clip.asset.width / clip.asset.height);
  }
  const meta = readVideoHubDimensions(clip.asset);
  if (meta?.width && meta?.height && meta.width > 0 && meta.height > 0) {
    return clampAspectRatio(meta.width / meta.height);
  }
  const exifInfo = clip.asset?.exifInfo;
  if (exifInfo?.exifImageWidth && exifInfo?.exifImageHeight) {
    const dimensions = getDimensions(exifInfo);
    if (dimensions.width && dimensions.height) {
      return clampAspectRatio(dimensions.width / dimensions.height);
    }
  }
  return clip.source === 'douyin' || clip.source === 'instagram'
    ? PORTRAIT_FALLBACK_RATIO
    : LANDSCAPE_FALLBACK_RATIO;
}

export function resolveWaterfallColumns(containerWidth: number, getColumns: (base: number) => number): number {
  const xlCols = Math.max(2, Math.round(getColumns(4)));
  if (containerWidth < 640) {
    return 2;
  }
  if (containerWidth < 768) {
    return Math.max(2, Math.min(3, xlCols));
  }
  if (containerWidth < 1024) {
    return Math.max(2, Math.min(4, xlCols));
  }
  if (containerWidth < 1280) {
    return Math.max(2, Math.min(5, xlCols));
  }
  return xlCols;
}

export function computeMasonryLayout(
  entries: readonly FeedEntry[],
  getAspectRatio: (clipId: string) => number,
  options: MasonryLayoutOptions,
): MasonryLayoutResult {
  const columnCount = Math.max(1, Math.floor(options.columnCount));
  const gap = Math.max(0, options.gap);
  const safeWidth = Math.max(columnCount * 80, options.containerWidth);
  const columnWidth = (safeWidth - gap * (columnCount - 1)) / columnCount;
  const columnHeights = Array.from({ length: columnCount }, () => 0);
  const items: MasonryItemLayout[] = [];

  for (const entry of entries) {
    let targetColumn = 0;
    let minHeight = columnHeights[0];
    for (let col = 1; col < columnCount; col++) {
      if (columnHeights[col] < minHeight) {
        minHeight = columnHeights[col];
        targetColumn = col;
      }
    }

    const aspectRatio = clampAspectRatio(getAspectRatio(entry.clipId));
    const coverHeight = columnWidth / aspectRatio;
    const height = Math.round(coverHeight + options.footerHeight);
    const top = columnHeights[targetColumn];
    const left = targetColumn * (columnWidth + gap);

    items.push({
      entry,
      column: targetColumn,
      top,
      left,
      width: columnWidth,
      height,
      aspectRatio,
    });

    columnHeights[targetColumn] = top + height + gap;
  }

  const maxColumnHeight = columnHeights.reduce((max, value) => Math.max(max, value), 0);
  const totalHeight = maxColumnHeight > 0 ? Math.max(0, maxColumnHeight - gap) : 0;

  return { items, totalHeight };
}

export function getVisibleMasonryItems(
  items: readonly MasonryItemLayout[],
  viewportTop: number,
  viewportBottom: number,
  overscan: number,
): MasonryItemLayout[] {
  const minY = viewportTop - overscan;
  const maxY = viewportBottom + overscan;
  return items.filter((item) => item.top + item.height >= minY && item.top <= maxY);
}
