import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { updateAssetMutation } from '#lib/queries/asset.query.ts';
import { executeMutation } from '#lib/queries/client.ts';
import { getAssetMediaUrl } from '#lib/utils.ts';
import {
  AssetMediaSize,
  AssetTypeEnum,
  searchAssets,
  type AssetResponseDto,
  type MetadataSearchDto,
} from '@immich/sdk';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { browser } from '$app/env';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import {
  extractDouyinId,
  getOriginalVideoUrl,
  mergeDouyinVideos,
  parseDouyinDescription,
  type VideoHubItem,
} from '../videohub/videohub.ts';

export type Clip = {
  id: string;
  source: string;
  title: string;
  author: string;
  tags: string[];
  duration: number;
  cover: string;
  url: string;
  asset: AssetResponseDto;
};

export type WatchHistoryEntry = {
  time: number;
  duration: number;
  at: number;
};

export const DEFAULT_PINNED_AUTHORS = ['九品芝麻铲屎官', '刀哥夜谈', '芥末姜酱'] as const;
export const HISTORY_STORAGE_PREFIX = 'videohub:history:';
export const PINNED_STORAGE_PREFIX = 'videohub:pinned:';
export const PLAYBACK_STORAGE_PREFIX = 'videohub:playback:';
export const SUPER_FAVORITE_STORAGE_PREFIX = 'videohub:super-favorites:';
export const SEARCH_PAGE_SIZE = 100;

const VALID_VIEWS = new Set(['home', 'library', 'history', 'author', 'favorites', 'settings']);
const VALID_SOURCES = new Set(['all', 'bilibili', 'douyin', 'youtube', 'other']);
const MAX_DEFAULT_PINNED = 3;
const LABELED_AUTHOR_PATTERN = /^(?:up主|作者)\s*[:：]\s*(.+)$/i;
const DURATION_HMS_PATTERN = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/;

function normalizeView(value: string | null | undefined): string {
  return value && VALID_VIEWS.has(value) ? value : 'home';
}

function normalizeSource(value: string | null | undefined): string {
  return value && VALID_SOURCES.has(value) ? value : 'all';
}

function stripExtension(filename: string): string {
  const dotIndex = filename.lastIndexOf('.');
  return dotIndex > 0 ? filename.slice(0, dotIndex) : filename;
}

function getPathSegments(originalPath: string): string[] {
  return originalPath
    .replaceAll('\\', '/')
    .split('/')
    .filter((segment) => segment.length > 0);
}

function getFileStem(asset: AssetResponseDto): string {
  const segments = getPathSegments(asset.originalPath);
  const fromPath = segments.at(-1) ?? '';
  const fileName = fromPath || asset.originalFileName || asset.id;
  return stripExtension(fileName);
}

function detectSource(originalPath: string): 'bilibili' | 'douyin' | 'youtube' | 'other' {
  if (extractDouyinId(originalPath) !== null) {
    return 'douyin';
  }
  const lowered = getPathSegments(originalPath).map((segment) => segment.toLowerCase());
  if (lowered.includes('douyin') || lowered.includes('抖音')) {
    return 'douyin';
  }
  if (lowered.includes('bilibili') || lowered.includes('b站')) {
    return 'bilibili';
  }
  if (lowered.includes('youtube')) {
    return 'youtube';
  }
  return 'other';
}

function extractBilibiliPathAuthor(originalPath: string): string {
  const segments = getPathSegments(originalPath);
  const bilibiliIndex = segments.findIndex((segment) => {
    const lowered = segment.toLowerCase();
    return lowered === 'bilibili' || lowered === 'b站';
  });
  if (bilibiliIndex === -1) {
    return '';
  }
  const remaining = segments.slice(bilibiliIndex + 1);
  if (remaining.length < 2) {
    return '';
  }
  return remaining[0].trim();
}

function parseLabeledDescription(description: string | null | undefined) {
  const trimmed = (description ?? '').trim();
  if (!trimmed || trimmed.startsWith('@')) {
    return parseDouyinDescription(trimmed);
  }
  const lines = trimmed.split(/\r?\n/);
  const firstLine = (lines[0] ?? '').trim();
  const labelMatch = LABELED_AUTHOR_PATTERN.exec(firstLine);
  if (!labelMatch) {
    return parseDouyinDescription(trimmed);
  }
  const author = labelMatch[1].trim();
  const rest = parseDouyinDescription(lines.slice(1).join('\n').trim());
  return {
    author,
    headline: rest.headline,
    body: rest.body,
    tags: rest.tags,
    rawText: rest.rawText,
  };
}

function mergeTags(parsedTags: string[], assetTags: AssetResponseDto['tags']): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of parsedTags) {
    const cleaned = tag.trim();
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  for (const tag of assetTags ?? []) {
    const cleaned = tag.name.trim();
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

function parseDurationSeconds(duration: unknown): number {
  if (typeof duration === 'number') {
    return Number.isFinite(duration) && duration > 0 ? duration / 1000 : 0;
  }
  if (typeof duration === 'string') {
    const trimmed = duration.trim();
    if (!trimmed) {
      return 0;
    }
    const hmsMatch = DURATION_HMS_PATTERN.exec(trimmed);
    if (hmsMatch) {
      const hours = Number.parseInt(hmsMatch[1], 10);
      const minutes = Number.parseInt(hmsMatch[2], 10);
      const seconds = Number.parseFloat(hmsMatch[3]);
      const total = hours * 3600 + minutes * 60 + seconds;
      return Number.isFinite(total) && total > 0 ? total : 0;
    }
    const parsed = Number.parseFloat(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed / 1000 : 0;
  }
  return 0;
}

function getCoverUrl(asset: AssetResponseDto): string {
  return getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Thumbnail, cacheKey: asset.thumbhash });
}

function buildClipFromAsset(
  asset: AssetResponseDto,
  source: 'bilibili' | 'douyin' | 'youtube' | 'other',
): Clip {
  const parsed = parseLabeledDescription(asset.exifInfo?.description);
  const fileStem = getFileStem(asset);
  const tags = mergeTags(parsed.tags, asset.tags);

  let author = parsed.author;
  let title = parsed.headline || fileStem;

  if (source === 'bilibili') {
    author = parsed.author || extractBilibiliPathAuthor(asset.originalPath);
    title = parsed.headline || fileStem;
  } else if (source === 'douyin') {
    title = parsed.headline || fileStem || asset.id;
  }

  return {
    id: asset.id,
    source,
    title,
    author,
    tags,
    duration: parseDurationSeconds(asset.duration),
    cover: getCoverUrl(asset),
    url: getOriginalVideoUrl(asset),
    asset,
  };
}

function buildClipFromDouyinItem(item: VideoHubItem): Clip {
  const effectiveFavorite = item.isFavorite || item.assets.some((asset) => asset.isFavorite);
  const asset =
    item.asset.isFavorite === effectiveFavorite ? item.asset : { ...item.asset, isFavorite: effectiveFavorite };
  const title = item.headline || getFileStem(asset) || item.douyinId;

  return {
    id: asset.id,
    source: 'douyin',
    title,
    author: item.author,
    tags: mergeTags(item.tags, asset.tags),
    duration: parseDurationSeconds(asset.duration),
    cover: getCoverUrl(asset),
    url: getOriginalVideoUrl(asset),
    asset,
  };
}

function computeDefaultPinned(clips: Clip[]): string[] {
  const authorCounts = new Map<string, number>();
  for (const clip of clips) {
    const author = clip.author.trim();
    if (!author) {
      continue;
    }
    authorCounts.set(author, (authorCounts.get(author) ?? 0) + 1);
  }

  const result: string[] = [];
  for (const preferred of DEFAULT_PINNED_AUTHORS) {
    if (authorCounts.has(preferred)) {
      result.push(preferred);
    }
  }

  if (result.length < MAX_DEFAULT_PINNED) {
    const remaining = [...authorCounts.entries()]
      .filter(([author]) => !result.includes(author))
      .sort((left, right) => right[1] - left[1]);
    for (const [author] of remaining) {
      if (result.length >= MAX_DEFAULT_PINNED) {
        break;
      }
      result.push(author);
    }
  }

  return result;
}

function sanitizeHistoryRecord(raw: unknown): Record<string, WatchHistoryEntry> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, WatchHistoryEntry> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!key || !value || typeof value !== 'object' || Array.isArray(value)) {
      continue;
    }
    const candidate = value as Partial<WatchHistoryEntry>;
    if (
      typeof candidate.time === 'number' &&
      Number.isFinite(candidate.time) &&
      typeof candidate.duration === 'number' &&
      Number.isFinite(candidate.duration) &&
      typeof candidate.at === 'number' &&
      Number.isFinite(candidate.at)
    ) {
      result[key] = {
        time: Math.max(0, candidate.time),
        duration: Math.max(0, candidate.duration),
        at: candidate.at,
      };
    }
  }
  return result;
}

function sanitizeStringList(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) {
    return null;
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') {
      continue;
    }
    const cleaned = entry.trim();
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

function getStorage(): Storage | null {
  if (!browser || typeof globalThis.localStorage === 'undefined') {
    return null;
  }
  return globalThis.localStorage;
}

function readStorageJson(key: string): unknown {
  const storage = getStorage();
  if (!storage) {
    return undefined;
  }
  try {
    const raw = storage.getItem(key);
    if (raw === null) {
      return undefined;
    }
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function writeStorageJson(key: string, value: unknown): void {
  const storage = getStorage();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    return;
  }
}

function removeStorageKey(key: string): void {
  const storage = getStorage();
  if (!storage) {
    return;
  }
  try {
    storage.removeItem(key);
  } catch {
    return;
  }
}

export class HubModel {
  clips = $state<Clip[]>([]);
  loading = $state(false);
  error = $state('');
  query = $state('');
  view = $state<string>('home');
  source = $state<string>('all');
  author = $state<string>('');
  pinned = $state<string[]>([]);
  selected = $state<Clip | null>(null);
  queue = $state<Clip[]>([]);
  autoNext = $state(false);
  resumeEnabled = $state(true);
  history = $state<Record<string, WatchHistoryEntry>>({});

  #abortController: AbortController | null = null;
  #authPromise: Promise<void> | null = null;
  #loadingLibraryPromise: Promise<void> | null = null;
  #hasLoadedLibrary = false;
  #nextPage: number | undefined = 1;
  #nextCursor: string | undefined = undefined;
  #visitedTokens = new SvelteSet<string>();
  #localFavoriteOverrides = new SvelteMap<string, boolean>();
  #douyinItems: VideoHubItem[] = [];
  #orderedKeys: string[] = [];
  #orderedKeySet = new Set<string>();
  #otherClipsByKey = new Map<string, Clip>();
  #clipAssets = new Map<string, AssetResponseDto[]>();
  #pendingPreferenceIds = new Set<string>();
  #superFavoriteIds = new SvelteSet<string>();
  #hasCustomPinned = false;
  #activeUserId: string | null = null;
  #listenersAttached = false;
  #unsubscribeAssetUpdate: (() => void) | null = null;

  constructor() {
    this.#syncFromUrl(this.#readCurrentUrl(), false);
    this.#ensureUserStorage();
  }

  async load(): Promise<void> {
    this.#attachListeners();
    this.#syncFromUrl(this.#readCurrentUrl(), false);

    if (this.view === 'settings') {
      this.#abortController?.abort();
      this.#abortController = null;
      this.#loadingLibraryPromise = null;
      this.loading = false;
      this.error = '';
      await this.#ensureAuthAndStorage();
      return;
    }

    await this.#startLibraryLoad();
  }

  destroy(): void {
    this.#abortController?.abort();
    this.#abortController = null;
    this.#loadingLibraryPromise = null;
    this.#detachListeners();
  }

  navigate(view: string, source?: string, author?: string): void {
    const nextView = normalizeView(view);
    const nextSource = normalizeSource(source);
    const nextAuthor = nextView === 'author' ? (author ?? '').trim() : '';

    const changed = this.view !== nextView || this.source !== nextSource || this.author !== nextAuthor;
    this.view = nextView;
    this.source = nextSource;
    this.author = nextAuthor;
    this.query = '';

    if (changed) {
      const nextUrl = this.#buildStateUrl(nextView, nextSource, nextAuthor);
      this.#pushNavigationUrl(nextUrl);
    }

    if (nextView !== 'settings') {
      void this.#ensureLibraryLoaded();
    }
  }

  togglePin(author: string): void {
    const cleaned = author.trim();
    if (!cleaned) {
      return;
    }
    this.#ensureUserStorage();
    this.#hasCustomPinned = true;

    const nextPinned = this.pinned.includes(cleaned)
      ? this.pinned.filter((entry) => entry !== cleaned)
      : [...this.pinned, cleaned];
    this.pinned = nextPinned;
    writeStorageJson(this.#pinnedStorageKey(), nextPinned);
  }

  play(clip: Clip): void {
    this.queue = [];
    this.selected = clip;
  }

  playQueue(clips: Clip[]): void {
    this.queue = [...clips];
    this.selected = this.queue[0] ?? null;
  }

  close(): void {
    this.queue = [];
    this.selected = null;
  }

  savePlayback(autoNext: boolean, resumeEnabled: boolean): void {
    this.#ensureUserStorage();
    const nextAutoNext = Boolean(autoNext);
    const nextResumeEnabled = Boolean(resumeEnabled);
    this.autoNext = nextAutoNext;
    this.resumeEnabled = nextResumeEnabled;
    writeStorageJson(this.#playbackStorageKey(), {
      autoNext: nextAutoNext,
      resumeEnabled: nextResumeEnabled,
    });
  }

  preference(clip: Clip): number {
    this.#ensureUserStorage();
    if (!this.#isClipFavorite(clip)) {
      return 0;
    }
    if (this.#superFavoriteIds.has(clip.id) || this.#superFavoriteIds.has(clip.asset.id)) {
      return 2;
    }
    return 1;
  }

  async setPreference(clip: Clip, level: number): Promise<void> {
    this.#ensureUserStorage();
    if (this.#pendingPreferenceIds.has(clip.id)) {
      return;
    }

    const targetLevel = level >= 2 ? 2 : level <= 0 ? 0 : 1;
    const previousLevel = this.preference(clip);
    if (previousLevel === targetLevel) {
      return;
    }

    const previousFavorite = this.#isClipFavorite(clip);
    const nextFavorite = targetLevel > 0;
    const hadSuperFavorite = this.#superFavoriteIds.has(clip.id) || this.#superFavoriteIds.has(clip.asset.id);

    this.#applySuperFavoriteState(clip, targetLevel === 2);

    if (nextFavorite === previousFavorite) {
      return;
    }

    const assets = this.#clipAssets.get(clip.id) ?? [clip.asset];
    const favoritedCopies = assets.filter((asset) => asset.isFavorite);
    const targets = nextFavorite ? [clip.asset] : favoritedCopies.length > 0 ? favoritedCopies : [clip.asset];
    const originalFavorites = new Map<string, boolean>(targets.map((target) => [target.id, target.isFavorite]));

    this.#pendingPreferenceIds.add(clip.id);

    try {
      for (let index = 0; index < targets.length; index++) {
        const target = targets[index];
        const isLast = index === targets.length - 1;
        this.#setAssetFavorite(clip.id, target.id, nextFavorite);

        let failed = false;
        await executeMutation(
          () =>
            updateAssetMutation({
              success: isLast ? { toast: nextFavorite ? 'added_to_favorites' : 'removed_from_favorites' } : undefined,
              error: { toast: 'errors.unable_to_add_remove_favorites', values: { favorite: previousFavorite } },
            }),
          [{ id: target.id, updateAssetDto: { isFavorite: nextFavorite } }],
          {
            onSuccess: (updated) => {
              this.#syncAssetUpdate(updated);
            },
            onError: () => {
              failed = true;
            },
          },
        );

        if (failed) {
          this.#setAssetFavorite(clip.id, target.id, originalFavorites.get(target.id) ?? previousFavorite);
          this.#applySuperFavoriteState(clip, hadSuperFavorite);
          break;
        }
      }
    } finally {
      this.#pendingPreferenceIds.delete(clip.id);
    }
  }

  clearHistory(): void {
    this.#ensureUserStorage();
    this.history = {};
    removeStorageKey(this.#historyStorageKey());
  }

  record(clip: Clip, time: number, duration: number): void {
    this.#ensureUserStorage();
    const assetId = clip.asset?.id || clip.id;
    const safeTime = Number.isFinite(time) && time >= 0 ? time : 0;
    const fallbackDuration = clip.duration > 0 ? clip.duration : 0;
    const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : fallbackDuration;

    const nextHistory: Record<string, WatchHistoryEntry> = {
      ...this.history,
      [assetId]: {
        time: safeTime,
        duration: safeDuration,
        at: Date.now(),
      },
    };
    this.history = nextHistory;
    writeStorageJson(this.#historyStorageKey(), nextHistory);
  }

  async #ensureAuthAndStorage(): Promise<void> {
    if (!authManager.authenticated) {
      if (!this.#authPromise) {
        this.#authPromise = authManager.load().finally(() => {
          this.#authPromise = null;
        });
      }
      await this.#authPromise;
    }
    this.#ensureUserStorage();
  }

  #ensureLibraryLoaded(): Promise<void> {
    if (this.view === 'settings' || this.#hasLoadedLibrary) {
      return Promise.resolve();
    }
    if (this.#loadingLibraryPromise) {
      return this.#loadingLibraryPromise;
    }
    return this.#startLibraryLoad();
  }

  async #startLibraryLoad(): Promise<void> {
    this.#abortController?.abort();
    const controller = new AbortController();
    this.#abortController = controller;

    this.loading = true;
    this.error = '';
    this.clips = [];
    this.#hasLoadedLibrary = false;
    this.#nextPage = 1;
    this.#nextCursor = undefined;
    this.#visitedTokens.clear();
    this.#douyinItems = [];
    this.#orderedKeys = [];
    this.#orderedKeySet.clear();
    this.#otherClipsByKey.clear();
    this.#clipAssets.clear();

    const task = (async () => {
      try {
        await this.#ensureAuthAndStorage();
        if (controller.signal.aborted) {
          return;
        }
        await this.#fetchPages(controller);
      } finally {
        if (this.#abortController === controller) {
          this.#loadingLibraryPromise = null;
        }
      }
    })();

    this.#loadingLibraryPromise = task;
    await task;
  }

  async #fetchPages(controller: AbortController): Promise<void> {
    const currentUserId = authManager.authenticated ? authManager.user.id : null;

    try {
      while (true) {
        const dto: MetadataSearchDto = this.#nextCursor
          ? {
              cursor: this.#nextCursor,
              type: AssetTypeEnum.Video,
              withExif: true,
              size: SEARCH_PAGE_SIZE,
            }
          : {
              type: AssetTypeEnum.Video,
              withExif: true,
              size: SEARCH_PAGE_SIZE,
              page: this.#nextPage,
            };

        const response = await searchAssets({ metadataSearchDto: dto }, { signal: controller.signal });
        if (controller.signal.aborted) {
          return;
        }

        this.#mergePageAssets(response.assets.items, currentUserId);

        if (this.loading && this.clips.length > 0) {
          this.loading = false;
        }

        if (response.assets.nextCursor) {
          const token = `c:${response.assets.nextCursor}`;
          if (this.#visitedTokens.has(token)) {
            this.#nextCursor = undefined;
            this.#nextPage = undefined;
            break;
          }
          this.#visitedTokens.add(token);
          this.#nextCursor = response.assets.nextCursor;
          this.#nextPage = undefined;
          continue;
        }

        if (response.assets.nextPage) {
          const nextPage = Number(response.assets.nextPage);
          const token = `p:${response.assets.nextPage}`;
          if (!Number.isSafeInteger(nextPage) || nextPage <= (this.#nextPage ?? 0) || this.#visitedTokens.has(token)) {
            this.#nextCursor = undefined;
            this.#nextPage = undefined;
            break;
          }
          this.#visitedTokens.add(token);
          this.#nextPage = nextPage;
          this.#nextCursor = undefined;
          continue;
        }

        this.#nextCursor = undefined;
        this.#nextPage = undefined;
        break;
      }

      this.#hasLoadedLibrary = true;
      this.loading = false;
      this.error = '';
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        return;
      }
      const message = error instanceof Error ? error.message : '加载视频列表失败';
      this.loading = false;
      if (this.clips.length === 0) {
        this.error = message;
      } else {
        this.#hasLoadedLibrary = true;
      }
    }
  }

  #mergePageAssets(assets: AssetResponseDto[], currentUserId: string | null): void {
    const validAssets: AssetResponseDto[] = [];
    const douyinAssets: AssetResponseDto[] = [];

    for (const rawAsset of assets) {
      if (rawAsset.type !== AssetTypeEnum.Video || rawAsset.isTrashed) {
        continue;
      }
      if (currentUserId && rawAsset.ownerId !== currentUserId) {
        continue;
      }
      validAssets.push(rawAsset);
      if (extractDouyinId(rawAsset.originalPath) !== null) {
        douyinAssets.push(rawAsset);
      }
    }

    if (douyinAssets.length > 0) {
      this.#douyinItems = mergeDouyinVideos(
        this.#douyinItems,
        douyinAssets,
        currentUserId,
        this.#localFavoriteOverrides,
      );
    }

    for (const rawAsset of validAssets) {
      const douyinId = extractDouyinId(rawAsset.originalPath);
      if (douyinId !== null) {
        const key = `douyin:${douyinId}`;
        if (!this.#orderedKeySet.has(key)) {
          this.#orderedKeySet.add(key);
          this.#orderedKeys.push(key);
        }
        continue;
      }

      const effectiveFavorite = this.#localFavoriteOverrides.has(rawAsset.id)
        ? this.#localFavoriteOverrides.get(rawAsset.id)!
        : rawAsset.isFavorite;
      const asset = effectiveFavorite === rawAsset.isFavorite ? rawAsset : { ...rawAsset, isFavorite: effectiveFavorite };
      const source = detectSource(asset.originalPath);
      const key = `asset:${asset.id}`;
      if (!this.#orderedKeySet.has(key)) {
        this.#orderedKeySet.add(key);
        this.#orderedKeys.push(key);
      }
      this.#otherClipsByKey.set(key, buildClipFromAsset(asset, source));
    }

    const douyinById = new Map<string, VideoHubItem>();
    for (const item of this.#douyinItems) {
      douyinById.set(item.douyinId, item);
    }

    const nextClips: Clip[] = [];
    const nextClipAssets = new Map<string, AssetResponseDto[]>();

    for (const key of this.#orderedKeys) {
      if (key.startsWith('douyin:')) {
        const douyinId = key.slice('douyin:'.length);
        const item = douyinById.get(douyinId);
        if (!item) {
          continue;
        }
        const clip = buildClipFromDouyinItem(item);
        nextClips.push(clip);
        nextClipAssets.set(clip.id, item.assets);
      } else {
        const clip = this.#otherClipsByKey.get(key);
        if (!clip) {
          continue;
        }
        nextClips.push(clip);
        nextClipAssets.set(clip.id, [clip.asset]);
      }
    }

    this.#clipAssets = nextClipAssets;
    this.clips = nextClips;

    if (!this.#hasCustomPinned) {
      this.pinned = computeDefaultPinned(nextClips);
    }
  }

  #resolveUserId(): string {
    return authManager.authenticated ? authManager.user.id : 'anonymous';
  }

  #historyStorageKey(userId = this.#resolveUserId()): string {
    return `${HISTORY_STORAGE_PREFIX}${userId}`;
  }

  #pinnedStorageKey(userId = this.#resolveUserId()): string {
    return `${PINNED_STORAGE_PREFIX}${userId}`;
  }

  #playbackStorageKey(userId = this.#resolveUserId()): string {
    return `${PLAYBACK_STORAGE_PREFIX}${userId}`;
  }

  #superFavoriteStorageKey(userId = this.#resolveUserId()): string {
    return `${SUPER_FAVORITE_STORAGE_PREFIX}${userId}`;
  }

  #ensureUserStorage(): void {
    const userId = this.#resolveUserId();
    if (this.#activeUserId === userId) {
      return;
    }
    this.#activeUserId = userId;
    this.#hydrateHistory(userId);
    this.#hydratePinned(userId);
    this.#hydratePlayback(userId);
    this.#hydrateSuperFavorites(userId);
  }

  #hydrateHistory(userId: string): void {
    this.history = sanitizeHistoryRecord(readStorageJson(this.#historyStorageKey(userId)));
  }

  #hydratePinned(userId: string): void {
    const saved = sanitizeStringList(readStorageJson(this.#pinnedStorageKey(userId)));
    if (saved === null) {
      this.#hasCustomPinned = false;
      this.pinned = computeDefaultPinned(this.clips);
      return;
    }
    this.#hasCustomPinned = true;
    this.pinned = saved;
  }

  #hydratePlayback(userId: string): void {
    const raw = readStorageJson(this.#playbackStorageKey(userId));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      this.autoNext = false;
      this.resumeEnabled = true;
      return;
    }
    const candidate = raw as { autoNext?: unknown; resumeEnabled?: unknown };
    this.autoNext = typeof candidate.autoNext === 'boolean' ? candidate.autoNext : false;
    this.resumeEnabled = typeof candidate.resumeEnabled === 'boolean' ? candidate.resumeEnabled : true;
  }

  #hydrateSuperFavorites(userId: string): void {
    const saved = sanitizeStringList(readStorageJson(this.#superFavoriteStorageKey(userId))) ?? [];
    this.#superFavoriteIds.clear();
    for (const id of saved) {
      this.#superFavoriteIds.add(id);
    }
  }

  #applySuperFavoriteState(clip: Clip, enabled: boolean): void {
    const assets = this.#clipAssets.get(clip.id) ?? [clip.asset];
    if (enabled) {
      this.#superFavoriteIds.add(clip.id);
      this.#superFavoriteIds.add(clip.asset.id);
    } else {
      this.#superFavoriteIds.delete(clip.id);
      this.#superFavoriteIds.delete(clip.asset.id);
      for (const asset of assets) {
        this.#superFavoriteIds.delete(asset.id);
      }
    }
    writeStorageJson(this.#superFavoriteStorageKey(), [...this.#superFavoriteIds]);
  }

  #isClipFavorite(clip: Clip): boolean {
    const assets = this.#clipAssets.get(clip.id);
    if (assets && assets.length > 0) {
      return assets.some((asset) => asset.isFavorite);
    }
    if (this.#localFavoriteOverrides.has(clip.asset.id)) {
      return this.#localFavoriteOverrides.get(clip.asset.id)!;
    }
    return clip.asset.isFavorite;
  }

  #setAssetFavorite(clipId: string, assetId: string, isFavorite: boolean): void {
    this.#localFavoriteOverrides.set(assetId, isFavorite);
    this.#applyFavoriteToState(assetId, isFavorite, undefined, clipId);
  }

  #syncAssetUpdate(updated: AssetResponseDto): void {
    this.#localFavoriteOverrides.set(updated.id, updated.isFavorite);
    if (!updated.isFavorite && this.#superFavoriteIds.has(updated.id)) {
      this.#superFavoriteIds.delete(updated.id);
      writeStorageJson(this.#superFavoriteStorageKey(), [...this.#superFavoriteIds]);
    }
    this.#applyFavoriteToState(updated.id, updated.isFavorite, updated);
  }

  #applyFavoriteToState(
    assetId: string,
    isFavorite: boolean,
    updatedDto?: AssetResponseDto,
    targetClipId?: string,
  ): void {
    this.#douyinItems = this.#douyinItems.map((item) => {
      if (!item.assets.some((asset) => asset.id === assetId)) {
        return item;
      }
      const nextAssets = item.assets.map((asset) =>
        asset.id === assetId ? (updatedDto ? { ...asset, ...updatedDto } : { ...asset, isFavorite }) : asset,
      );
      const nextAsset =
        item.asset.id === assetId
          ? updatedDto
            ? { ...item.asset, ...updatedDto }
            : { ...item.asset, isFavorite }
          : item.asset;
      return {
        ...item,
        asset: nextAsset,
        assets: nextAssets,
        isFavorite: nextAssets.some((asset) => asset.isFavorite),
      };
    });

    for (const [key, clip] of this.#otherClipsByKey.entries()) {
      if (clip.asset.id !== assetId) {
        continue;
      }
      const nextAsset = updatedDto ? { ...clip.asset, ...updatedDto } : { ...clip.asset, isFavorite };
      this.#otherClipsByKey.set(key, { ...clip, asset: nextAsset });
    }

    let updatedSelected: Clip | null = this.selected;

    this.clips = this.clips.map((clip) => {
      const assets = this.#clipAssets.get(clip.id);
      const matchesClip =
        clip.id === targetClipId ||
        clip.asset.id === assetId ||
        Boolean(assets?.some((asset) => asset.id === assetId));
      if (!matchesClip) {
        return clip;
      }

      const nextAssets = (assets ?? [clip.asset]).map((asset) =>
        asset.id === assetId ? (updatedDto ? { ...asset, ...updatedDto } : { ...asset, isFavorite }) : asset,
      );
      this.#clipAssets.set(clip.id, nextAssets);
      const groupFavorite = nextAssets.some((asset) => asset.isFavorite);
      if (updatedDto && !groupFavorite && this.#superFavoriteIds.has(clip.id)) {
        this.#superFavoriteIds.delete(clip.id);
        writeStorageJson(this.#superFavoriteStorageKey(), [...this.#superFavoriteIds]);
      }
      const baseAsset =
        clip.asset.id === assetId && updatedDto ? { ...clip.asset, ...updatedDto } : { ...clip.asset };
      const nextClip: Clip = {
        ...clip,
        asset: { ...baseAsset, isFavorite: groupFavorite },
      };

      if (updatedSelected && updatedSelected.id === clip.id) {
        updatedSelected = nextClip;
      }
      return nextClip;
    });

    if (
      updatedSelected &&
      updatedSelected === this.selected &&
      (updatedSelected.id === targetClipId || updatedSelected.asset.id === assetId)
    ) {
      const baseAsset =
        updatedSelected.asset.id === assetId && updatedDto
          ? { ...updatedSelected.asset, ...updatedDto }
          : { ...updatedSelected.asset };
      updatedSelected = {
        ...updatedSelected,
        asset: { ...baseAsset, isFavorite },
      };
    }

    if (updatedSelected !== this.selected) {
      this.selected = updatedSelected;
    }

    if (this.queue.length > 0) {
      const clipsById = new Map(this.clips.map((entry) => [entry.id, entry]));
      this.queue = this.queue.map((entry) => {
        const synced = clipsById.get(entry.id);
        if (synced) {
          return synced;
        }
        if (entry.asset.id !== assetId && entry.id !== targetClipId) {
          return entry;
        }
        const baseAsset = updatedDto ? { ...entry.asset, ...updatedDto } : { ...entry.asset };
        return {
          ...entry,
          asset: { ...baseAsset, isFavorite },
        };
      });
    }
  }

  #readCurrentUrl(): URL {
    if (page.url.pathname !== '/' || page.url.search !== '') {
      return new URL(page.url.href);
    }
    if (typeof globalThis.location !== 'undefined') {
      return new URL(globalThis.location.href);
    }
    return new URL('http://localhost/home');
  }

  #buildStateUrl(view: string, source: string, author: string): URL {
    const url = this.#readCurrentUrl();
    if (view === 'home') {
      url.searchParams.delete('view');
    } else {
      url.searchParams.set('view', view);
    }
    if (source === 'all') {
      url.searchParams.delete('source');
    } else {
      url.searchParams.set('source', source);
    }
    if (author) {
      url.searchParams.set('author', author);
    } else {
      url.searchParams.delete('author');
    }
    return url;
  }

  #pushNavigationUrl(nextUrl: URL): void {
    try {
      void Promise.resolve(goto(nextUrl, { reset: false })).catch(() => {
        this.#pushBrowserHistory(nextUrl);
      });
    } catch {
      this.#pushBrowserHistory(nextUrl);
    }
  }

  #pushBrowserHistory(nextUrl: URL): void {
    if (!browser || typeof globalThis.history === 'undefined') {
      return;
    }
    globalThis.history.pushState(null, '', nextUrl);
  }

  #syncFromUrl(url: URL, clearQuery: boolean): void {
    const nextView = normalizeView(url.searchParams.get('view'));
    const nextSource = normalizeSource(url.searchParams.get('source'));
    const nextAuthor = nextView === 'author' ? (url.searchParams.get('author') ?? '').trim() : '';

    this.view = nextView;
    this.source = nextSource;
    this.author = nextAuthor;
    if (clearQuery) {
      this.query = '';
    }
  }

  #onPopState = (): void => {
    if (typeof globalThis.location === 'undefined') {
      return;
    }
    this.#syncFromUrl(new URL(globalThis.location.href), true);
    if (this.view !== 'settings') {
      void this.#ensureLibraryLoaded();
    }
  };

  #onStorage = (event: StorageEvent): void => {
    const userId = this.#resolveUserId();
    if (event.key === this.#historyStorageKey(userId)) {
      this.#hydrateHistory(userId);
    } else if (event.key === this.#pinnedStorageKey(userId)) {
      this.#hydratePinned(userId);
    } else if (event.key === this.#playbackStorageKey(userId)) {
      this.#hydratePlayback(userId);
    } else if (event.key === this.#superFavoriteStorageKey(userId)) {
      this.#hydrateSuperFavorites(userId);
    }
  };

  #attachListeners(): void {
    if (!this.#listenersAttached && browser && typeof globalThis.addEventListener === 'function') {
      globalThis.addEventListener('popstate', this.#onPopState);
      globalThis.addEventListener('storage', this.#onStorage);
      this.#listenersAttached = true;
    }
    if (!this.#unsubscribeAssetUpdate) {
      this.#unsubscribeAssetUpdate = eventManager.on({
        AssetUpdate: (asset) => {
          this.#syncAssetUpdate(asset);
        },
      });
    }
  }

  #detachListeners(): void {
    if (this.#listenersAttached && browser && typeof globalThis.removeEventListener === 'function') {
      globalThis.removeEventListener('popstate', this.#onPopState);
      globalThis.removeEventListener('storage', this.#onStorage);
      this.#listenersAttached = false;
    }
    this.#unsubscribeAssetUpdate?.();
    this.#unsubscribeAssetUpdate = null;
  }
}
