import { getAssetMediaUrl, getAssetUrl } from '#lib/utils.ts';
import { normalizeSearchString } from '#lib/utils/string-utils.ts';
import { AssetTypeEnum, type AssetResponseDto } from '@immich/sdk';

export const DOUYIN_PATH_PREFIX = '/videohub/douyin/';
export const DOUYIN_LIKED_PREFIX = '/videohub/douyin/liked/';
export const DOUYIN_BOOKMARKED_PREFIX = '/videohub/douyin/bookmarked/';
export const DOUYIN_FILENAME_PATTERN = /^(\d{19})\.mp4$/i;

export type VideoHubFilter = 'all' | 'liked' | 'bookmarked' | 'favorites';

export interface FilterOption {
  id: VideoHubFilter;
  label: string;
}

export const FILTER_OPTIONS: FilterOption[] = [
  { id: 'all', label: '全部' },
  { id: 'liked', label: '点赞' },
  { id: 'bookmarked', label: '收藏目录' },
  { id: 'favorites', label: '收藏夹' },
];

const FILTER_LABELS: Record<VideoHubFilter, string> = {
  all: '全部',
  liked: '点赞',
  bookmarked: '收藏目录',
  favorites: '收藏夹',
};

export type VideoLoadStatus = 'loading' | 'ready' | 'error';

export interface PlaybackErrorState {
  itemId: string;
  message: string;
}

export interface ParsedDouyinDescription {
  author: string;
  headline: string;
  body: string;
  tags: string[];
  rawText: string;
}

export interface VideoHubItem {
  douyinId: string;
  asset: AssetResponseDto;
  assets: AssetResponseDto[];
  inLiked: boolean;
  inBookmarked: boolean;
  isFavorite: boolean;
  author: string;
  headline: string;
  body: string;
  tags: string[];
  rawText: string;
  publishedAt: string;
}

export interface ReleasableVideoElement {
  pause?: () => void;
  removeAttribute: (name: string) => void;
  load?: () => void;
}

export function getFilterLabel(filter: VideoHubFilter): string {
  return FILTER_LABELS[filter];
}

export function extractDouyinId(originalPath: string): string | null {
  if (!originalPath.startsWith(DOUYIN_PATH_PREFIX)) {
    return null;
  }
  const lastSlash = originalPath.lastIndexOf('/');
  const fileName = lastSlash === -1 ? originalPath : originalPath.slice(lastSlash + 1);
  const match = DOUYIN_FILENAME_PATTERN.exec(fileName);
  return match ? match[1] : null;
}

function extractHashtags(text: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  const pattern = /#([^\s#]+)/g;
  for (const match of text.matchAll(pattern)) {
    const tag = match[1].trim();
    if (!tag || seen.has(tag)) {
      continue;
    }
    seen.add(tag);
    tags.push(tag);
  }
  return tags;
}

function stripHashtags(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) =>
      line
        .replaceAll(/(^|\s)#[^\s#]+(?=\s|$)/g, '$1')
        .replaceAll(/[ \t]{2,}/g, ' ')
        .trim(),
    )
    .filter((line) => line.length > 0);
}

export function parseDouyinDescription(description: string | null | undefined): ParsedDouyinDescription {
  const trimmed = (description ?? '').trim();
  if (!trimmed) {
    return {
      author: '',
      headline: '',
      body: '',
      tags: [],
      rawText: '',
    };
  }

  const lines = trimmed.split(/\r?\n/);
  const firstLine = (lines[0] ?? '').trim();
  let author = '';
  let rawText = trimmed;

  if (firstLine.startsWith('@')) {
    author = firstLine.slice(1).trim();
    rawText = lines.slice(1).join('\n').trim();
  }

  const tags = extractHashtags(rawText);
  const cleanLines = stripHashtags(rawText);
  const headline = cleanLines[0] ?? '';
  let bodyLines = cleanLines.slice(1);
  while (bodyLines.length > 0 && bodyLines[0] === headline) {
    bodyLines = bodyLines.slice(1);
  }

  return {
    author,
    headline,
    body: bodyLines.join('\n').trim(),
    tags,
    rawText,
  };
}

function hasRicherDescription(candidate: ParsedDouyinDescription, existing: VideoHubItem): boolean {
  const candidateScore = (candidate.author ? 1 : 0) + (candidate.rawText ? 2 : 0);
  const existingScore = (existing.author ? 1 : 0) + (existing.rawText ? 2 : 0);
  return candidateScore > existingScore;
}

export function mergeDouyinVideos(
  existingItems: VideoHubItem[],
  assets: AssetResponseDto[],
  currentUserId?: string | null,
  localFavoriteOverrides?: ReadonlyMap<string, boolean>,
): VideoHubItem[] {
  const itemsById = new Map<string, VideoHubItem>();
  const orderedIds: string[] = [];

  for (const existing of existingItems) {
    orderedIds.push(existing.douyinId);
    itemsById.set(existing.douyinId, {
      ...existing,
      assets: [...existing.assets],
      tags: [...existing.tags],
    });
  }

  for (const rawAsset of assets) {
    if (rawAsset.type !== AssetTypeEnum.Video || rawAsset.isTrashed) {
      continue;
    }
    if (currentUserId && rawAsset.ownerId !== currentUserId) {
      continue;
    }
    const douyinId = extractDouyinId(rawAsset.originalPath);
    if (!douyinId) {
      continue;
    }

    const effectiveFavorite = localFavoriteOverrides?.has(rawAsset.id)
      ? localFavoriteOverrides.get(rawAsset.id)!
      : rawAsset.isFavorite;
    const asset = effectiveFavorite === rawAsset.isFavorite ? rawAsset : { ...rawAsset, isFavorite: effectiveFavorite };
    const inLiked = asset.originalPath.startsWith(DOUYIN_LIKED_PREFIX);
    const inBookmarked = asset.originalPath.startsWith(DOUYIN_BOOKMARKED_PREFIX);
    const parsed = parseDouyinDescription(asset.exifInfo?.description);
    const existing = itemsById.get(douyinId);

    if (!existing) {
      orderedIds.push(douyinId);
      itemsById.set(douyinId, {
        douyinId,
        asset,
        assets: [asset],
        inLiked,
        inBookmarked,
        isFavorite: asset.isFavorite,
        author: parsed.author,
        headline: parsed.headline,
        body: parsed.body,
        tags: parsed.tags,
        rawText: parsed.rawText,
        publishedAt: asset.exifInfo?.dateTimeOriginal ?? asset.fileCreatedAt,
      });
      continue;
    }

    if (!existing.assets.some((entry) => entry.id === asset.id)) {
      existing.assets.push(asset);
    }
    existing.inLiked ||= inLiked;
    existing.inBookmarked ||= inBookmarked;
    existing.isFavorite = existing.assets.some((entry) => entry.isFavorite);

    if (!hasRicherDescription(parsed, existing)) {
      continue;
    }

    if (existingItems.length === 0) {
      existing.asset = asset;
    }
    existing.author = parsed.author;
    existing.headline = parsed.headline;
    existing.body = parsed.body;
    existing.tags = parsed.tags;
    existing.rawText = parsed.rawText;
    existing.publishedAt = asset.exifInfo?.dateTimeOriginal ?? asset.fileCreatedAt;
  }

  return orderedIds.map((id) => itemsById.get(id)!);
}

export function collectDouyinVideos(assets: AssetResponseDto[], currentUserId?: string | null): VideoHubItem[] {
  return mergeDouyinVideos([], assets, currentUserId);
}

export function filterVideoHubItems(items: VideoHubItem[], filter: VideoHubFilter, query: string): VideoHubItem[] {
  const normalizedQuery = normalizeSearchString(query);
  const terms = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : [];

  return items.filter((item) => {
    if (filter === 'liked' && !item.inLiked) {
      return false;
    }
    if (filter === 'bookmarked' && !item.inBookmarked) {
      return false;
    }
    if (filter === 'favorites' && !item.isFavorite) {
      return false;
    }
    if (terms.length === 0) {
      return true;
    }

    const haystack = normalizeSearchString(
      [item.author, item.headline, item.body, item.rawText, ...item.tags, item.douyinId].filter(Boolean).join(' '),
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

export function getPreloadTarget(items: VideoHubItem[], currentIndex: number): VideoHubItem | null {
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

export function getOriginalVideoUrl(asset: AssetResponseDto): string {
  return (
    getAssetUrl({ asset, forceOriginal: true }) ??
    getAssetMediaUrl({ id: asset.id, size: 'original', cacheKey: asset.thumbhash })
  );
}

export function releaseVideoElement(video: ReleasableVideoElement | null | undefined): void {
  if (!video) {
    return;
  }
  try {
    video.pause?.();
  } catch (error) {
    const _ = error;
  }
  video.removeAttribute('src');
  try {
    video.load?.();
  } catch (error) {
    const _ = error;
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
