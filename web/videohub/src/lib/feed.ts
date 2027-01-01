import { normalizeSearchString } from '#lib/utils/string-utils.ts';
import type { FeedFilter, FeedItem, SourceOption } from './types.ts';

export const SOURCE_OPTIONS: SourceOption[] = [
  { id: 'douyin', label: '抖音' },
  { id: 'all', label: '全部' },
  { id: 'bilibili', label: 'B站' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'aigc', label: 'AIGC' },
  { id: 'favorites', label: '收藏' },
];

const SOURCE_LABELS: Record<string, string> = {
  douyin: '抖音',
  bilibili: 'B站',
  youtube: 'YouTube',
  aigc: 'AIGC',
};

export function getSourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source.toUpperCase();
}

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeTags(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
      .filter((entry) => entry.length > 0);
  }
  if (typeof value === 'string') {
    return value
      .split(/[,，\s]+/)
      .map((entry) => entry.replace(/^#+/, '').trim())
      .filter((entry) => entry.length > 0);
  }
  return [];
}

function normalizeLikeCount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed);
    }
  }
  return null;
}

export function normalizeFeedItem(raw: unknown): FeedItem | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const id = asTrimmedString(record.id);
  const source = asTrimmedString(record.source).toLowerCase();
  if (!id || !source) {
    return null;
  }
  return {
    id,
    source,
    title: asTrimmedString(record.title),
    author: asTrimmedString(record.author),
    description: asTrimmedString(record.description),
    tags: normalizeTags(record.tags),
    publishedAt: asTrimmedString(record.published_at),
    likeCount: normalizeLikeCount(record.like_count),
  };
}

export function normalizeFeedPayload(payload: unknown): FeedItem[] {
  if (!Array.isArray(payload)) {
    throw new TypeError('视频流返回格式异常，预期为数组');
  }
  const items: FeedItem[] = [];
  for (const raw of payload) {
    const normalized = normalizeFeedItem(raw);
    if (normalized) {
      items.push(normalized);
    }
  }
  return items;
}

export function filterFeedItems(
  items: FeedItem[],
  sourceFilter: FeedFilter,
  query: string,
  favoriteIds: ReadonlySet<string>,
): FeedItem[] {
  const normalizedQuery = normalizeSearchString(query);
  const terms = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : [];

  return items.filter((item) => {
    if (sourceFilter === 'favorites') {
      if (!favoriteIds.has(item.id)) {
        return false;
      }
    } else if (sourceFilter !== 'all' && item.source !== sourceFilter) {
      return false;
    }

    if (terms.length === 0) {
      return true;
    }

    const haystack = normalizeSearchString(
      [item.title, item.description, item.author, ...item.tags].filter(Boolean).join(' '),
    );
    return terms.every((term) => haystack.includes(term));
  });
}

export function wrapIndex(index: number, length: number): number {
  if (length <= 0) {
    return 0;
  }
  return ((index % length) + length) % length;
}

export function getNextIndex(currentIndex: number, length: number): number {
  if (length <= 1) {
    return 0;
  }
  return wrapIndex(currentIndex + 1, length);
}

export function getPrevIndex(currentIndex: number, length: number): number {
  if (length <= 1) {
    return 0;
  }
  return wrapIndex(currentIndex - 1, length);
}

export function getPreloadTarget(items: FeedItem[], currentIndex: number): FeedItem | null {
  if (items.length <= 1) {
    return null;
  }
  const safeCurrent = wrapIndex(currentIndex, items.length);
  const nextIndex = getNextIndex(safeCurrent, items.length);
  if (nextIndex === safeCurrent) {
    return null;
  }
  return items[nextIndex] ?? null;
}

export function getVideoUrl(id: string): string {
  return `/api/video/${encodeURIComponent(id)}`;
}

export interface ReleasableVideoElement {
  pause?: () => void;
  removeAttribute: (name: string) => void;
  load?: () => void;
}

export function releaseVideoElement(video: ReleasableVideoElement | null | undefined): void {
  if (!video) {
    return;
  }
  try {
    video.pause?.();
  } catch {
    undefined;
  }
  video.removeAttribute('src');
  try {
    video.load?.();
  } catch {
    undefined;
  }
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '00:00';
  }
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(secs)}`;
  }
  return `${pad(minutes)}:${pad(secs)}`;
}

export function formatCompactCount(count: number | null): string {
  if (count === null || !Number.isFinite(count) || count < 0) {
    return '';
  }
  if (count >= 10_000) {
    return `${(count / 10_000).toFixed(1).replace(/\.0$/, '')}万`;
  }
  return String(count);
}

export interface DisplayMetadata {
  headline: string;
  body: string;
  tags: string[];
}

function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

function stripInlineHashtags(text: string, tags: string[]): string {
  if (!text || tags.length === 0) {
    return text.trim();
  }
  let cleaned = text;
  for (const tag of tags) {
    const pattern = new RegExp(String.raw`(^|\s)#${escapeRegExp(tag)}(?=\s|$)`, 'gi');
    cleaned = cleaned.replaceAll(pattern, '$1');
  }
  return cleaned
    .split('\n')
    .map((line) => line.replaceAll(/[ \t]{2,}/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
    .trim();
}

export function deriveDisplayMetadata(item: FeedItem): DisplayMetadata {
  const tags = item.tags;
  const rawTitle = item.title.trim();
  const rawDescription = item.description.trim();

  let remainingDescription = rawDescription;
  if (rawTitle && rawDescription) {
    const lines = rawDescription.split(/\r?\n/);
    const firstLine = (lines[0] ?? '').trim();
    if (firstLine === rawTitle || stripInlineHashtags(firstLine, tags) === stripInlineHashtags(rawTitle, tags)) {
      remainingDescription = lines.slice(1).join('\n').trim();
    } else if (rawDescription.startsWith(rawTitle)) {
      remainingDescription = rawDescription.slice(rawTitle.length).trim();
    }
  }

  const headline = stripInlineHashtags(rawTitle, tags) || (tags.length === 0 ? rawTitle : '');
  const body = stripInlineHashtags(remainingDescription, tags);

  return {
    headline,
    body,
    tags,
  };
}

export function formatPublishedDate(value: string): string {
  if (!value) {
    return '';
  }
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return value;
  }
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(timestamp));
}
