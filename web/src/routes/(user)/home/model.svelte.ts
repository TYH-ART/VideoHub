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
  DOUYIN_BOOKMARKED_PREFIX,
  DOUYIN_LIKED_PREFIX,
  extractDouyinId,
  getOriginalVideoUrl,
  mergeDouyinVideos,
  parseDouyinDescription,
  type VideoHubItem,
} from '../videohub/videohub.ts';
import { authorAliases } from './author-aliases.svelte.ts';
import { display } from './display.svelte.ts';
import { folderAuthor } from './folder-rules.svelte.ts';
import { folders } from './folders.svelte.ts';
import { organizer } from './organizer.svelte.ts';

export type VideoHubSlide = {
  image: string;
  video?: string;
};

export type AssetVideoHubMetadata = {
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
  slides?: VideoHubSlide[];
  soundtrack?: string;
  legacyIds?: string[];
};

type AssetWithVideoHub = AssetResponseDto & {
  videohub?: AssetVideoHubMetadata | null;
};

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
export const LIKES_STORAGE_PREFIX = 'videohub:likes:';
export const PINNED_STORAGE_PREFIX = 'videohub:pinned:';
export const PLAYBACK_STORAGE_PREFIX = 'videohub:playback:';
export const SUPER_FAVORITE_STORAGE_PREFIX = 'videohub:super-favorites:';
export const SEARCH_PAGE_SIZE = 100;

const VALID_VIEWS = new Set([
  'home',
  'library',
  'history',
  'author',
  'favorites',
  'settings',
  'cinema',
  'import',
  'trash',
]);
const VALID_SOURCES = new Set(['all', 'bilibili', 'douyin', 'youtube', 'x', 'instagram', 'other']);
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

function detectSource(originalPath: string): 'bilibili' | 'douyin' | 'youtube' | 'x' | 'instagram' | 'other' {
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
  if (lowered.includes('instagram') || lowered.includes('ins')) return 'instagram';
  if (lowered.includes('x') || lowered.includes('twitter')) return 'x';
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

function getAssetVideoHub(asset: AssetResponseDto): AssetVideoHubMetadata | undefined {
  return (asset as AssetWithVideoHub).videohub ?? undefined;
}

function isCinemaKind(kind: unknown): boolean {
  if (typeof kind !== 'string') {
    return false;
  }
  const normalized = kind.trim().toLowerCase();
  return normalized === 'movie' || normalized === 'series';
}

function isCinemaAsset(asset: AssetResponseDto): boolean {
  return isCinemaKind(getAssetVideoHub(asset)?.kind);
}

function collectLegacyIds(assets: AssetResponseDto[], excludeIds: ReadonlySet<string>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const asset of assets) {
    const legacyIds = getAssetVideoHub(asset)?.legacyIds;
    if (!Array.isArray(legacyIds)) {
      continue;
    }
    for (const entry of legacyIds) {
      if (typeof entry !== 'string') {
        continue;
      }
      const cleaned = entry.trim();
      if (cleaned && !excludeIds.has(cleaned) && !seen.has(cleaned)) {
        seen.add(cleaned);
        result.push(cleaned);
      }
    }
  }
  return result;
}

function getCoverUrl(asset: AssetResponseDto): string {
  const vh = getAssetVideoHub(asset);
  if (vh?.kind === 'slideshow' && vh.hasCover === false && vh.slides?.[0]?.image) {
    return vh.slides[0].image;
  }
  return getAssetMediaUrl({ id: asset.id, size: AssetMediaSize.Thumbnail, cacheKey: asset.thumbhash });
}

function buildClipFromAsset(
  asset: AssetResponseDto,
  source: 'bilibili' | 'douyin' | 'youtube' | 'x' | 'instagram' | 'other',
): Clip {
  const vh = getAssetVideoHub(asset);
  const parsed = parseLabeledDescription(asset.exifInfo?.description || vh?.caption);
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
  const vh = getAssetVideoHub(asset);
  const fallbackParsed = !item.headline && vh?.caption ? parseLabeledDescription(vh.caption) : null;
  const title = item.headline || fallbackParsed?.headline || getFileStem(asset) || item.douyinId;
  const author = item.author || fallbackParsed?.author || '';
  const tags = mergeTags(item.tags.length > 0 ? item.tags : (fallbackParsed?.tags ?? []), asset.tags);

  return {
    id: asset.id,
    source: 'douyin',
    title,
    author,
    tags,
    duration: parseDurationSeconds(asset.duration),
    cover: getCoverUrl(asset),
    url: getOriginalVideoUrl(asset),
    asset,
  };
}

function resolveClipView(clip: Clip): Clip {
  const customAuthor = organizer.author(clip.id).trim() || folderAuthor(clip.asset);
  const rawAuthor = customAuthor || clip.author.trim();
  const resolvedAuthor = authorAliases.resolve(clip.source, rawAuthor);
  if (resolvedAuthor !== clip.author) {
    return { ...clip, author: resolvedAuthor };
  }
  return clip;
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
  loading = $state(false);
  error = $state('');
  query = $state('');
  view = $state<string>('home');
  authorsOpen = $state(typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches);
  homeRevision = $state(0);
  favoriteFolder = $state('default');
  source = $state<string>('all');
  author = $state<string>('');
  autoNext = $state(false);
  resumeEnabled = $state(true);
  history = $state<Record<string, WatchHistoryEntry>>({});

  #rawClips = $state<Clip[]>([]);
  #customPinned = $state<string[] | null>(null);
  #selected = $state<Clip | null>(null);
  #queue = $state<Clip[]>([]);
  #platformPool = $state<Clip[] | null>(null);

  #visibleClips = $derived.by(() => {
    const result: Clip[] = [];
    for (const clip of this.#rawClips) {
      if (this.#isCinemaClip(clip) || organizer.hidden(clip.id)) {
        continue;
      }
      result.push(resolveClipView(clip));
    }
    return result;
  });

  #visibleCinemaClips = $derived.by(() => {
    const result: Clip[] = [];
    for (const clip of this.#rawClips) {
      if (!this.#isCinemaClip(clip) || organizer.hidden(clip.id)) {
        continue;
      }
      result.push(resolveClipView(clip));
    }
    return result;
  });

  #defaultPinned = $derived(computeDefaultPinned(this.#visibleClips));

  #visibleSelected = $derived.by(() => {
    const current = this.#selected;
    if (!current || organizer.hidden(current.id)) {
      return null;
    }
    return resolveClipView(current);
  });

  #visibleQueue = $derived.by(() => {
    const result: Clip[] = [];
    for (const clip of this.#queue) {
      if (organizer.hidden(clip.id)) {
        continue;
      }
      result.push(resolveClipView(clip));
    }
    return result;
  });

  #visiblePlatformPool = $derived.by(() => {
    const pool = this.#platformPool;
    if (!pool) {
      return null;
    }
    const result: Clip[] = [];
    for (const clip of pool) {
      if (organizer.hidden(clip.id)) {
        continue;
      }
      result.push(resolveClipView(clip));
    }
    return result;
  });

  #abortController: AbortController | null = null;
  #authPromise: Promise<void> | null = null;
  #loadingLibraryPromise: Promise<void> | null = null;
  #hasLoadedLibrary = $state(false);
  get assembling() {
    return !this.#hasLoadedLibrary && !this.error && this.#abortController !== null;
  }
  #nextPage: number | undefined = 1;
  #nextCursor: string | undefined = undefined;
  #visitedTokens = new SvelteSet<string>();
  #localFavoriteOverrides = new SvelteMap<string, boolean>();
  #douyinItems: VideoHubItem[] = [];
  #orderedKeys: string[] = [];
  #orderedKeySet = new Set<string>();
  #otherClipsByKey = new Map<string, Clip>();
  #clipAssets = new Map<string, AssetResponseDto[]>();
  #legacyIdsByPostId = new Map<string, string[]>();
  #pendingSavedIds = new Set<string>();
  #likeIds = new SvelteSet<string>();
  #superFavoriteIds = new SvelteSet<string>();
  #activeUserId: string | null = null;
  #listenersAttached = false;
  #unsubscribeAssetUpdate: (() => void) | null = null;

  douyinIds = $derived.by(() => {
    const ids = new Set<string>();
    for (const clip of this.#rawClips) {
      const id = extractDouyinId(clip.asset.originalPath);
      if (id) ids.add(id);
    }
    return ids;
  });

  get clips(): Clip[] {
    return this.#visibleClips;
  }

  set clips(value: Clip[]) {
    this.#rawClips = value;
  }

  get cinemaClips(): Clip[] {
    return this.#visibleCinemaClips;
  }

  get pinned(): string[] {
    return this.#customPinned ?? this.#defaultPinned;
  }

  get explicitPinned(): string[] {
    return this.#customPinned ?? [];
  }

  set pinned(value: string[]) {
    this.#customPinned = value;
  }

  get selected(): Clip | null {
    return this.#visibleSelected;
  }

  set selected(value: Clip | null) {
    this.#selected = value;
  }

  get queue(): Clip[] {
    return this.#visibleQueue;
  }

  set queue(value: Clip[]) {
    this.#queue = value;
  }

  get platformPool(): Clip[] | null {
    return this.#visiblePlatformPool;
  }

  set platformPool(value: Clip[] | null) {
    this.#platformPool = value;
  }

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

  loadAuthors(): Promise<void> {
    if (this.#hasLoadedLibrary) {
      return Promise.resolve();
    }
    if (this.#loadingLibraryPromise) {
      return this.#loadingLibraryPromise;
    }
    return this.#startLibraryLoad();
  }

  async reloadLibrary(): Promise<void> {
    this.#hasLoadedLibrary = false;
    await this.#startLibraryLoad();
  }

  destroy(): void {
    this.#abortController?.abort();
    this.#abortController = null;
    this.#loadingLibraryPromise = null;
    this.#platformPool = null;
    this.#detachListeners();
  }

  get hasAuthorPanel(): boolean {
    return this.view === 'home' && ['bilibili', 'douyin', 'youtube'].includes(this.source);
  }

  back(): void {
    if (this.view === 'home' && this.source === 'all') return;
    const historyState =
      browser &&
      typeof globalThis.history !== 'undefined' &&
      globalThis.history.state &&
      typeof globalThis.history.state === 'object'
        ? (globalThis.history.state as Record<string, unknown>)
        : null;
    const hasHubBack = Boolean((page.state && 'hubBack' in page.state && page.state.hubBack) || historyState?.hubBack);
    if (browser && typeof globalThis.history !== 'undefined' && globalThis.history.length > 1 && hasHubBack) {
      globalThis.history.back();
      return;
    }
    this.navigate('home', this.view === 'author' ? this.source : 'all');
  }

  navigate(view: string, source?: string, author?: string): void {
    const nextView = normalizeView(view);
    if (nextView !== 'home') this.homeRevision = 0;
    if (browser && window.matchMedia('(max-width: 767px)').matches) this.authorsOpen = false;
    const nextSource = source === undefined ? (nextView === 'author' ? this.source : 'all') : normalizeSource(source);
    const nextAuthor = nextView === 'author' ? (author === undefined ? this.author : author.trim()) : '';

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

    const currentPinned = this.explicitPinned;
    const nextPinned = currentPinned.includes(cleaned)
      ? currentPinned.filter((entry) => entry !== cleaned)
      : [cleaned, ...currentPinned];
    this.#customPinned = nextPinned;
    writeStorageJson(this.#pinnedStorageKey(), nextPinned);
  }

  play(clip: Clip): void {
    this.#queue = [];
    this.#selected = organizer.hidden(clip.id) ? null : clip;
  }

  playQueue(clips: Clip[]): void {
    const visible = clips.filter((clip) => !organizer.hidden(clip.id));
    this.#queue = visible;
    this.#selected = visible[0] ?? null;
  }

  close(): void {
    this.#queue = [];
    this.#selected = null;
  }

  savePlayback(_autoNext: boolean, resumeEnabled: boolean): void {
    this.#ensureUserStorage();
    const nextResumeEnabled = Boolean(resumeEnabled);
    this.autoNext = false;
    this.resumeEnabled = nextResumeEnabled;
    writeStorageJson(this.#playbackStorageKey(), {
      autoNext: false,
      resumeEnabled: nextResumeEnabled,
    });
  }

  preference(clip: Clip): number {
    this.#ensureUserStorage();
    if (this.#hasClipIdInSet(clip, this.#superFavoriteIds)) {
      return 2;
    }
    if (this.#hasClipIdInSet(clip, this.#likeIds)) {
      return 1;
    }
    return 0;
  }

  setPreference(clip: Clip, level: number): void {
    this.#ensureUserStorage();
    const targetLevel = level >= 2 ? 2 : level <= 0 ? 0 : 1;
    if (this.preference(clip) === targetLevel) {
      return;
    }
    if (targetLevel === 0) {
      this.#applyLikeState(clip, false);
      this.#applySuperFavoriteState(clip, false);
    } else if (targetLevel === 1) {
      this.#applyLikeState(clip, true);
      this.#applySuperFavoriteState(clip, false);
    } else {
      this.#applyLikeState(clip, true);
      this.#applySuperFavoriteState(clip, true);
    }
  }

  saved(clip: Clip): boolean {
    return this.#isClipFavorite(clip);
  }

  async setSaved(clip: Clip, value: boolean): Promise<void> {
    this.#ensureUserStorage();
    if (this.#pendingSavedIds.has(clip.id)) {
      return;
    }

    const previousSaved = this.#isClipFavorite(clip);
    const nextSaved = Boolean(value);
    if (previousSaved === nextSaved) {
      return;
    }

    const assets = this.#getClipAssets(clip);
    const favoritedCopies = assets.filter((asset) => asset.isFavorite);
    const targets = nextSaved ? [clip.asset] : favoritedCopies.length > 0 ? favoritedCopies : [clip.asset];
    const originalFavorites = new Map<string, boolean>(targets.map((target) => [target.id, target.isFavorite]));

    this.#pendingSavedIds.add(clip.id);

    try {
      for (let index = 0; index < targets.length; index++) {
        const target = targets[index];
        const isLast = index === targets.length - 1;
        this.#setAssetFavorite(clip.id, target.id, nextSaved);

        let failed = false;
        await executeMutation(
          () =>
            updateAssetMutation({
              success: isLast ? { toast: nextSaved ? 'added_to_favorites' : 'removed_from_favorites' } : undefined,
              error: { toast: 'errors.unable_to_add_remove_favorites', values: { favorite: previousSaved } },
            }),
          [{ id: target.id, updateAssetDto: { isFavorite: nextSaved } }],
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
          this.#setAssetFavorite(clip.id, target.id, originalFavorites.get(target.id) ?? previousSaved);
          break;
        }
      }
    } finally {
      this.#pendingSavedIds.delete(clip.id);
    }
  }

  platformLiked(clip: Clip): boolean {
    return this.#hasImportedLike(clip);
  }

  platformSaved(clip: Clip): boolean {
    return this.#hasImportedBookmark(clip);
  }

  clearHistory(): void {
    this.#ensureUserStorage();
    this.history = {};
    removeStorageKey(this.#historyStorageKey());
  }

  record(clip: Clip, time: number, duration: number): void {
    if (display.pauseHistory) return;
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
    if (this.view === 'settings') {
      return Promise.resolve();
    }
    return this.loadAuthors();
  }

  async #startLibraryLoad(): Promise<void> {
    this.#abortController?.abort();
    const controller = new AbortController();
    this.#abortController = controller;

    this.loading = true;
    this.error = '';
    this.#rawClips = [];
    this.#hasLoadedLibrary = false;
    this.#nextPage = 1;
    this.#nextCursor = undefined;
    this.#visitedTokens.clear();
    this.#douyinItems = [];
    this.#orderedKeys = [];
    this.#orderedKeySet.clear();
    this.#otherClipsByKey.clear();
    this.#clipAssets.clear();
    this.#legacyIdsByPostId.clear();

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

        if (this.loading && (this.clips.length > 0 || this.cinemaClips.length > 0)) {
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
      if (this.#rawClips.length === 0) {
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
      const asset =
        effectiveFavorite === rawAsset.isFavorite ? rawAsset : { ...rawAsset, isFavorite: effectiveFavorite };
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
    const nextLegacyIds = new Map<string, string[]>();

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
        const excludeIds = new Set([clip.id, ...item.assets.map((asset) => asset.id)]);
        const legacyIds = item.assets.some(isCinemaAsset) ? [] : collectLegacyIds(item.assets, excludeIds);
        if (legacyIds.length > 0) {
          nextLegacyIds.set(clip.id, legacyIds);
        }
      } else {
        const clip = this.#otherClipsByKey.get(key);
        if (!clip) {
          continue;
        }
        nextClips.push(clip);
        nextClipAssets.set(clip.id, [clip.asset]);
        const legacyIds = isCinemaAsset(clip.asset) ? [] : collectLegacyIds([clip.asset], new Set([clip.id]));
        if (legacyIds.length > 0) {
          nextLegacyIds.set(clip.id, legacyIds);
        }
      }
    }

    this.#clipAssets = nextClipAssets;
    this.#legacyIdsByPostId = nextLegacyIds;
    this.#mergeLegacyIdsForUser(nextLegacyIds);
    this.#rawClips = nextClips;
  }

  #resolveUserId(): string {
    return authManager.authenticated ? authManager.user.id : 'anonymous';
  }

  #historyStorageKey(userId = this.#resolveUserId()): string {
    return `${HISTORY_STORAGE_PREFIX}${userId}`;
  }

  #likesStorageKey(userId = this.#resolveUserId()): string {
    return `${LIKES_STORAGE_PREFIX}${userId}`;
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
    authorAliases.syncUser();
    const userId = this.#resolveUserId();
    if (this.#activeUserId === userId) {
      return;
    }
    this.#activeUserId = userId;
    this.#hydrateHistory(userId);
    this.#hydrateLikes(userId);
    this.#hydratePinned(userId);
    this.#hydratePlayback(userId);
    this.#hydrateSuperFavorites(userId);
    if (this.#legacyIdsByPostId.size > 0) {
      this.#mergeLegacyIdsForUser(this.#legacyIdsByPostId);
    }
  }

  #mergeLegacyIdsForUser(legacyByPostId: ReadonlyMap<string, string[]>): void {
    if (legacyByPostId.size === 0) {
      return;
    }

    let likesChanged = false;
    let superChanged = false;
    let nextHistory: Record<string, WatchHistoryEntry> | null = null;

    for (const [postId, legacyIds] of legacyByPostId.entries()) {
      let matchedLike = false;
      let matchedSuper = false;
      let bestEntry = (nextHistory ?? this.history)[postId];
      const matchedHistoryIds: string[] = [];

      for (const legacyId of legacyIds) {
        if (this.#likeIds.delete(legacyId)) {
          matchedLike = true;
          likesChanged = true;
        }
        if (this.#superFavoriteIds.delete(legacyId)) {
          matchedSuper = true;
          superChanged = true;
        }
        const entry = (nextHistory ?? this.history)[legacyId];
        if (entry) {
          matchedHistoryIds.push(legacyId);
          if (!bestEntry || entry.at > bestEntry.at) {
            bestEntry = entry;
          }
        }
      }

      if (matchedLike && !this.#likeIds.has(postId)) {
        this.#likeIds.add(postId);
        likesChanged = true;
      }
      if (matchedSuper && !this.#superFavoriteIds.has(postId)) {
        this.#superFavoriteIds.add(postId);
        superChanged = true;
      }
      if (matchedHistoryIds.length > 0) {
        if (!nextHistory) {
          nextHistory = { ...this.history };
        }
        for (const legacyId of matchedHistoryIds) {
          delete nextHistory[legacyId];
        }
        if (bestEntry) {
          nextHistory[postId] = bestEntry;
        }
      }
    }

    if (likesChanged) {
      writeStorageJson(this.#likesStorageKey(), [...this.#likeIds]);
    }
    if (superChanged) {
      writeStorageJson(this.#superFavoriteStorageKey(), [...this.#superFavoriteIds]);
    }
    if (nextHistory) {
      this.history = nextHistory;
      writeStorageJson(this.#historyStorageKey(), nextHistory);
    }

    const currentFolders = folders.items;
    if (currentFolders.length > 0) {
      for (const folder of currentFolders) {
        const folderIdSet = new Set(folder.ids);
        const toAdd: string[] = [];
        const toDrop: string[] = [];
        for (const [postId, legacyIds] of legacyByPostId.entries()) {
          let matchedAny = false;
          for (const legacyId of legacyIds) {
            if (folderIdSet.has(legacyId)) {
              toDrop.push(legacyId);
              matchedAny = true;
            }
          }
          if (matchedAny && !folderIdSet.has(postId) && !toAdd.includes(postId)) {
            toAdd.push(postId);
          }
        }
        if (toAdd.length > 0) {
          folders.add(folder.id, toAdd);
        }
        if (toDrop.length > 0) {
          folders.drop(folder.id, toDrop);
        }
      }
    }
  }

  #hydrateHistory(userId: string): void {
    this.history = sanitizeHistoryRecord(readStorageJson(this.#historyStorageKey(userId)));
  }

  #hydrateLikes(userId: string): void {
    const saved = sanitizeStringList(readStorageJson(this.#likesStorageKey(userId))) ?? [];
    this.#likeIds.clear();
    for (const id of saved) {
      this.#likeIds.add(id);
    }
  }

  #hydratePinned(userId: string): void {
    const saved = sanitizeStringList(readStorageJson(this.#pinnedStorageKey(userId)));
    this.#customPinned = saved;
  }

  #hydratePlayback(userId: string): void {
    this.autoNext = false;
    const raw = readStorageJson(this.#playbackStorageKey(userId));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      this.resumeEnabled = true;
      return;
    }
    const candidate = raw as { resumeEnabled?: unknown };
    this.resumeEnabled = typeof candidate.resumeEnabled === 'boolean' ? candidate.resumeEnabled : true;
  }

  #hydrateSuperFavorites(userId: string): void {
    const saved = sanitizeStringList(readStorageJson(this.#superFavoriteStorageKey(userId))) ?? [];
    this.#superFavoriteIds.clear();
    for (const id of saved) {
      this.#superFavoriteIds.add(id);
    }
  }

  #getClipAssets(clip: Clip): AssetResponseDto[] {
    return this.#clipAssets.get(clip.id) ?? [clip.asset];
  }

  #isCinemaClip(clip: Clip): boolean {
    if (isCinemaAsset(clip.asset)) {
      return true;
    }
    const assets = this.#clipAssets.get(clip.id);
    return Boolean(assets?.some(isCinemaAsset));
  }

  #hasClipIdInSet(clip: Clip, idSet: SvelteSet<string>): boolean {
    if (idSet.has(clip.id) || idSet.has(clip.asset.id)) {
      return true;
    }
    for (const asset of this.#getClipAssets(clip)) {
      if (idSet.has(asset.id)) {
        return true;
      }
    }
    return false;
  }

  #hasImportedLike(clip: Clip): boolean {
    for (const asset of this.#getClipAssets(clip)) {
      const vh = getAssetVideoHub(asset);
      if (vh?.liked !== undefined) {
        if (vh.liked) {
          return true;
        }
      } else if (asset.originalPath.startsWith(DOUYIN_LIKED_PREFIX)) {
        return true;
      }
    }
    return false;
  }

  #hasImportedBookmark(clip: Clip): boolean {
    for (const asset of this.#getClipAssets(clip)) {
      const vh = getAssetVideoHub(asset);
      if (vh?.bookmarked !== undefined) {
        if (vh.bookmarked) {
          return true;
        }
      } else if (asset.originalPath.startsWith(DOUYIN_BOOKMARKED_PREFIX)) {
        return true;
      }
    }
    return false;
  }

  #applyLikeState(clip: Clip, enabled: boolean): void {
    const assets = this.#getClipAssets(clip);
    const primaryId = clip.asset?.id || clip.id;
    if (enabled) {
      this.#likeIds.add(primaryId);
    } else {
      this.#likeIds.delete(clip.id);
      this.#likeIds.delete(clip.asset.id);
      for (const asset of assets) {
        this.#likeIds.delete(asset.id);
      }
    }
    writeStorageJson(this.#likesStorageKey(), [...this.#likeIds]);
  }

  #applySuperFavoriteState(clip: Clip, enabled: boolean): void {
    const assets = this.#getClipAssets(clip);
    const primaryId = clip.asset?.id || clip.id;
    if (enabled) {
      this.#superFavoriteIds.add(primaryId);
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

    let updatedSelected: Clip | null = this.#selected;

    this.#rawClips = this.#rawClips.map((clip) => {
      const assets = this.#clipAssets.get(clip.id);
      const matchesClip =
        clip.id === targetClipId || clip.asset.id === assetId || Boolean(assets?.some((asset) => asset.id === assetId));
      if (!matchesClip) {
        return clip;
      }

      const nextAssets = (assets ?? [clip.asset]).map((asset) =>
        asset.id === assetId ? (updatedDto ? { ...asset, ...updatedDto } : { ...asset, isFavorite }) : asset,
      );
      this.#clipAssets.set(clip.id, nextAssets);
      const groupFavorite = nextAssets.some((asset) => asset.isFavorite);
      const baseAsset = clip.asset.id === assetId && updatedDto ? { ...clip.asset, ...updatedDto } : { ...clip.asset };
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
      updatedSelected === this.#selected &&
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

    if (updatedSelected !== this.#selected) {
      this.#selected = updatedSelected;
    }

    if (this.#queue.length > 0) {
      const clipsById = new Map(this.#rawClips.map((entry) => [entry.id, entry]));
      this.#queue = this.#queue.map((entry) => {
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

  #isPlayerHistoryState(): boolean {
    if (!browser || typeof globalThis.history === 'undefined') {
      return false;
    }
    const state = globalThis.history.state as Record<string, unknown> | null;
    return Boolean(state?.videohubPlayer);
  }

  #pushNavigationUrl(nextUrl: URL): void {
    const replace = this.#isPlayerHistoryState();
    const options = replace
      ? { reset: false, replaceState: true, state: { hubBack: true } }
      : { reset: false, state: { hubBack: true } };
    try {
      void Promise.resolve(goto(nextUrl, options)).catch(() => {
        this.#pushBrowserHistory(nextUrl, replace);
      });
    } catch {
      this.#pushBrowserHistory(nextUrl, replace);
    }
  }

  #pushBrowserHistory(nextUrl: URL, replace = false): void {
    if (!browser || typeof globalThis.history === 'undefined') {
      return;
    }
    if (replace) {
      globalThis.history.replaceState({ hubBack: true }, '', nextUrl);
      return;
    }
    globalThis.history.pushState({ hubBack: true }, '', nextUrl);
  }

  #syncFromUrl(url: URL, clearQuery: boolean): boolean {
    const nextView = normalizeView(url.searchParams.get('view'));
    const nextSource = normalizeSource(url.searchParams.get('source'));
    const nextAuthor = nextView === 'author' ? (url.searchParams.get('author') ?? '').trim() : '';
    const changed = this.view !== nextView || this.source !== nextSource || this.author !== nextAuthor;

    if (!changed) {
      return false;
    }

    if (browser && window.matchMedia('(max-width: 767px)').matches) this.authorsOpen = false;
    this.view = nextView;
    this.source = nextSource;
    this.author = nextAuthor;
    if (clearQuery) {
      this.query = '';
    }
    return true;
  }

  #onPopState = (): void => {
    if (typeof globalThis.location === 'undefined') {
      return;
    }
    const changed = this.#syncFromUrl(new URL(globalThis.location.href), true);
    if (changed && this.view !== 'settings') {
      void this.#ensureLibraryLoaded();
    }
  };

  #onStorage = (event: StorageEvent): void => {
    const userId = this.#resolveUserId();
    if (event.key === this.#historyStorageKey(userId)) {
      this.#hydrateHistory(userId);
    } else if (event.key === this.#likesStorageKey(userId)) {
      this.#hydrateLikes(userId);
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
