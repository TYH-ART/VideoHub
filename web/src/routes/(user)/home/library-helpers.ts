import { normalizeSearchString } from '#lib/utils/string-utils.ts';
import type { AssetResponseDto } from '@immich/sdk';
import { folders } from './folders.svelte.ts';
import type { Clip, HubModel } from './model.svelte.ts';

export type SourceFilter = 'all' | 'bilibili' | 'douyin' | 'youtube' | 'x' | 'instagram' | 'other';
export type PlatformRecordFilter = 'all' | 'liked' | 'saved';
export type PreferenceFilter = 'all' | '1' | '2' | '0';
export type ViewMode = 'grid' | 'list';
export type AuthorWatchFilter = 'all' | 'unwatched' | 'watched';

export interface AssetVideoHubSlide {
  image: string;
  video?: string;
}

export interface AssetVideoHubMeta {
  liked?: boolean;
  bookmarked?: boolean;
  path?: string;
  likes?: number | null;
  collects?: number | null;
  published?: string;
  link?: string;
  hasCover?: boolean;
  width?: number;
  height?: number;
  caption?: string;
  kind?: string;
  slides?: AssetVideoHubSlide[];
  soundtrack?: string;
}

export type SortOption = 'newest' | 'published-desc' | 'oldest' | 'duration-desc' | 'duration-asc' | 'title-asc';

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
  { id: 'newest', label: '最新入库' },
  { id: 'published-desc', label: '最新发布' },
  { id: 'oldest', label: '最早入库' },
  { id: 'duration-desc', label: '时长最长' },
  { id: 'duration-asc', label: '时长最短' },
  { id: 'title-asc', label: '标题排序' },
];

export function getResponsiveGridVars(
  columnsFn: (base: number) => number,
  density: number,
): {
  mobile: number;
  sm: number;
  lg: number;
  xl: number;
} {
  const mobile = density <= 0.85 ? 1 : 2;
  const sm = Math.max(2, Math.min(4, columnsFn(2)));
  const lg = Math.max(2, Math.min(6, columnsFn(3)));
  const xl = Math.max(2, Math.min(8, columnsFn(4)));
  return { mobile, sm, lg, xl };
}

export function getVideoHubMeta(clip: Clip): AssetVideoHubMeta | null {
  const asset = clip.asset as AssetResponseDto & { videohub?: AssetVideoHubMeta | null };
  return asset?.videohub ?? null;
}

export function hasClipCover(clip: Clip): boolean {
  if (!clip.cover) {
    return false;
  }
  const meta = getVideoHubMeta(clip);
  return meta?.hasCover !== false;
}

export function getCoverGradientClass(source: string): string {
  switch (source) {
    case 'bilibili': {
      return 'bg-linear-to-br from-[#2a1622] via-[#171824] to-[#0f131b]';
    }
    case 'douyin': {
      return 'bg-linear-to-br from-[#12262b] via-[#141720] to-[#1e121a]';
    }
    case 'youtube': {
      return 'bg-linear-to-br from-[#2b1416] via-[#18161a] to-[#101114]';
    }
    default: {
      return 'bg-linear-to-br from-zinc-800 via-zinc-900 to-black';
    }
  }
}

const SOURCE_LABELS: Record<string, string> = {
  all: '全部',
  bilibili: '哔哩哔哩',
  douyin: '抖音',
  youtube: 'YouTube',
  x: 'X',
  instagram: 'Instagram',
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

export function getPublishedTimestamp(clip: Clip): number {
  const meta = getVideoHubMeta(clip);
  const raw = meta?.published || clip.asset?.exifInfo?.dateTimeOriginal || '';
  if (!raw) {
    return 0;
  }
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function getClipTimestamp(clip: Clip): number {
  const meta = getVideoHubMeta(clip);
  const raw =
    meta?.published ||
    clip.asset?.exifInfo?.dateTimeOriginal ||
    clip.asset?.fileCreatedAt ||
    clip.asset?.createdAt ||
    '';
  if (!raw) {
    return 0;
  }
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function getEffectiveAuthor(clip: Clip, overrideAuthor?: string): string {
  const cleanedOverride = (overrideAuthor ?? '').trim();
  if (cleanedOverride) {
    return cleanedOverride;
  }
  return clip.author.trim();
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

export function matchesClipQuery(clip: Clip, rawQuery: string, overrideAuthor?: string): boolean {
  const normalized = normalizeSearchString(rawQuery);
  if (!normalized) {
    return true;
  }
  const terms = normalized.split(/\s+/).filter(Boolean);
  if (terms.length === 0) {
    return true;
  }
  const meta = getVideoHubMeta(clip);
  const authorName = getEffectiveAuthor(clip, overrideAuthor);
  const haystack = normalizeSearchString(
    [clip.title, authorName, meta?.caption ?? '', ...clip.tags, getSourceLabel(clip.source), clip.source, clip.id]
      .filter(Boolean)
      .join(' '),
  );
  return terms.every((term) => haystack.includes(term));
}

export function sortClips(clips: Clip[], sortBy: SortOption): Clip[] {
  return [...clips].sort((a, b) => {
    switch (sortBy) {
      case 'published-desc': {
        const pubA = getPublishedTimestamp(a);
        const pubB = getPublishedTimestamp(b);
        if (pubA !== pubB) {
          if (pubA === 0) {
            return 1;
          }
          if (pubB === 0) {
            return -1;
          }
          return pubB - pubA;
        }
        return getClipTimestamp(b) - getClipTimestamp(a);
      }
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
  resolveAuthor?: (id: string) => string,
  isHidden?: (id: string) => boolean,
): HistoryGroup[] {
  const clipById = new Map<string, Clip>();
  for (const clip of clips) {
    if (!isHidden?.(clip.id)) {
      clipById.set(clip.id, clip);
    }
  }

  const entries: HistoryItem[] = [];
  for (const [clipId, entry] of Object.entries(history)) {
    const clip = clipById.get(clipId);
    if (!clip || !matchesClipQuery(clip, query, resolveAuthor?.(clip.id))) {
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

export function collectFolderSavedIds(
  folderItems: readonly { ids: readonly string[] }[] = folders.items,
): Set<string> {
  const ids = new Set<string>();
  for (const folder of folderItems) {
    for (const id of folder.ids) {
      ids.add(id);
    }
  }
  return ids;
}

export function isClipSaved(
  hub: Partial<Pick<HubModel, 'saved' | 'platformSaved'>>,
  clip: Clip,
  folderSavedIds?: ReadonlySet<string>,
): boolean {
  const platformOrDefault =
    typeof hub.platformSaved === 'function'
      ? hub.platformSaved(clip)
      : typeof hub.saved === 'function'
        ? hub.saved(clip)
        : Boolean(clip.asset?.isFavorite);
  if (platformOrDefault) {
    return true;
  }
  if (folderSavedIds) {
    return folderSavedIds.has(clip.id);
  }
  return folders.items.some((folder) => folder.ids.includes(clip.id));
}
