import { normalizeSearchString } from '#lib/utils/string-utils.ts';
import type { Clip } from './model.svelte.ts';

export type SourceFilter = 'all' | 'bilibili' | 'douyin' | 'youtube' | 'other';
export type PreferenceFilter = 'all' | '1' | '2' | '0';
export type SortOption = 'newest' | 'oldest' | 'duration-desc' | 'duration-asc' | 'title-asc';
export type ViewMode = 'grid' | 'list';
export type AuthorWatchFilter = 'all' | 'unwatched' | 'watched';

export interface HistoryEntry {
  time: number;
  duration: number;
  at: number;
}

export interface HistoryItem {
  clip: Clip;
  entry: HistoryEntry;
  totalDuration: number;
  progressPercent: number;
  remainingSeconds: number;
  isCompleted: boolean;
}

export interface HistoryGroup {
  id: 'today' | 'yesterday' | 'week' | 'earlier';
  label: string;
  items: HistoryItem[];
}

export const SORT_OPTIONS: Array<{ id: SortOption; label: string }> = [
  { id: 'newest', label: '最新收藏' },
  { id: 'oldest', label: '最早收藏' },
  { id: 'duration-desc', label: '时长最长' },
  { id: 'duration-asc', label: '时长最短' },
  { id: 'title-asc', label: '标题排序' },
];

const SOURCE_LABELS: Record<string, string> = {
  all: '全部',
  bilibili: '哔哩哔哩',
  douyin: '抖音',
  youtube: 'YouTube',
  other: '其他',
};

export function getSourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? SOURCE_LABELS.other;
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

export function getClipTimestamp(clip: Clip): number {
  const raw = clip.asset?.exifInfo?.dateTimeOriginal ?? clip.asset?.fileCreatedAt ?? clip.asset?.createdAt ?? '';
  if (!raw) {
    return 0;
  }
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function formatClipDate(clip: Clip): string {
  const timestamp = getClipTimestamp(clip);
  if (timestamp <= 0) {
    return '';
  }
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(timestamp));
}

export function formatWatchedAt(timestamp: number, nowMs = Date.now()): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return '';
  }
  const date = new Date(timestamp);
  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const timePart = new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);

  if (timestamp >= startOfToday) {
    return `今天 ${timePart}`;
  }
  if (timestamp >= startOfYesterday) {
    return `昨天 ${timePart}`;
  }
  if (date.getFullYear() === now.getFullYear()) {
    const datePart = new Intl.DateTimeFormat('zh-CN', {
      month: '2-digit',
      day: '2-digit',
    }).format(date);
    return `${datePart} ${timePart}`;
  }
  const fullDate = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  return `${fullDate} ${timePart}`;
}

export function matchesClipQuery(clip: Clip, rawQuery: string): boolean {
  const normalized = normalizeSearchString(rawQuery);
  if (!normalized) {
    return true;
  }
  const terms = normalized.split(/\s+/).filter(Boolean);
  if (terms.length === 0) {
    return true;
  }
  const haystack = normalizeSearchString(
    [clip.title, clip.author, ...clip.tags, getSourceLabel(clip.source), clip.source, clip.id]
      .filter(Boolean)
      .join(' '),
  );
  return terms.every((term) => haystack.includes(term));
}

export function sortClips(clips: Clip[], sortBy: SortOption): Clip[] {
  return [...clips].sort((a, b) => {
    switch (sortBy) {
      case 'oldest': {
        return getClipTimestamp(a) - getClipTimestamp(b);
      }
      case 'duration-desc': {
        return b.duration - a.duration;
      }
      case 'duration-asc': {
        return a.duration - b.duration;
      }
      case 'title-asc': {
        return a.title.localeCompare(b.title, 'zh-Hans-CN');
      }
      case 'newest': {
        return getClipTimestamp(b) - getClipTimestamp(a);
      }
    }
  });
}

export function getHistoryProgress(
  clip: Clip,
  entry: HistoryEntry,
): {
  totalDuration: number;
  progressPercent: number;
  remainingSeconds: number;
  isCompleted: boolean;
} {
  const totalDuration = entry.duration > 0 ? entry.duration : clip.duration;
  const watchedTime = Math.max(0, entry.time);
  if (totalDuration <= 0) {
    return {
      totalDuration: 0,
      progressPercent: 0,
      remainingSeconds: 0,
      isCompleted: false,
    };
  }
  const ratio = Math.min(1, Math.max(0, watchedTime / totalDuration));
  const remainingSeconds = Math.max(0, totalDuration - watchedTime);
  const isCompleted = ratio >= 0.95 || remainingSeconds <= 5;
  return {
    totalDuration,
    progressPercent: Math.round(ratio * 100),
    remainingSeconds,
    isCompleted,
  };
}

export function isClipWatched(clipId: string, history: Record<string, HistoryEntry>): boolean {
  return Object.prototype.hasOwnProperty.call(history, clipId);
}

export function buildHistoryGroups(
  clips: Clip[],
  history: Record<string, HistoryEntry>,
  query: string,
  nowMs = Date.now(),
): HistoryGroup[] {
  const clipById = new Map<string, Clip>();
  for (const clip of clips) {
    clipById.set(clip.id, clip);
  }

  const entries: HistoryItem[] = [];
  for (const [clipId, entry] of Object.entries(history)) {
    const clip = clipById.get(clipId);
    if (!clip || !matchesClipQuery(clip, query)) {
      continue;
    }
    const progress = getHistoryProgress(clip, entry);
    entries.push({
      clip,
      entry,
      ...progress,
    });
  }

  entries.sort((a, b) => b.entry.at - a.entry.at);

  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOfWeek = startOfToday - 6 * 86_400_000;

  const buckets: Record<HistoryGroup['id'], HistoryItem[]> = {
    today: [],
    yesterday: [],
    week: [],
    earlier: [],
  };

  for (const item of entries) {
    if (item.entry.at >= startOfToday) {
      buckets.today.push(item);
    } else if (item.entry.at >= startOfYesterday) {
      buckets.yesterday.push(item);
    } else if (item.entry.at >= startOfWeek) {
      buckets.week.push(item);
    } else {
      buckets.earlier.push(item);
    }
  }

  const orderedGroups: Array<{ id: HistoryGroup['id']; label: string }> = [
    { id: 'today', label: '今天' },
    { id: 'yesterday', label: '昨天' },
    { id: 'week', label: '近 7 天' },
    { id: 'earlier', label: '更早' },
  ];

  return orderedGroups
    .filter((group) => buckets[group.id].length > 0)
    .map((group) => ({
      id: group.id,
      label: group.label,
      items: buckets[group.id],
    }));
}
