import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { getMyUserQuery } from '#lib/queries/user.query.ts';
import { hashKey } from '@tanstack/svelte-query';
import { browser } from '$app/env';
import { authorAliases } from './author-aliases.svelte.ts';
import type { Clip } from './model.svelte.ts';
import { organizer } from './organizer.svelte.ts';

export type AuthorPlatform = 'bilibili' | 'douyin' | 'youtube' | 'other';
export type AuthorSortMode = 'count' | 'name' | 'manual';

export interface AuthorEntry {
  name: string;
  count: number;
  cover: string;
}

export interface PlatformAuthorPrefs {
  mode: AuthorSortMode;
  order: string[];
}

export const AUTHOR_PLATFORMS: Array<{ id: AuthorPlatform; label: string }> = [
  { id: 'bilibili', label: '哔哩哔哩' },
  { id: 'douyin', label: '抖音' },
  { id: 'youtube', label: 'YouTube' },
  { id: 'other', label: '其他' },
];

export const AUTHOR_SORT_OPTIONS: Array<{ id: AuthorSortMode; label: string }> = [
  { id: 'count', label: '作品数' },
  { id: 'name', label: '名字' },
  { id: 'manual', label: '手动排序' },
];

export const AUTHOR_SORT_STORAGE_PREFIX = 'videohub:author-sort:';

const VALID_PLATFORMS = new Set<string>(['bilibili', 'douyin', 'youtube', 'other']);
const VALID_MODES = new Set<string>(['count', 'name', 'manual']);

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

function sanitizeOrderList(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      continue;
    }
    const cleaned = item.trim();
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

function sanitizePrefsMap(raw: unknown): Record<string, PlatformAuthorPrefs> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const record = raw as Record<string, unknown>;
  const result: Record<string, PlatformAuthorPrefs> = {};
  for (const platform of VALID_PLATFORMS) {
    const entry = record[platform];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    const candidate = entry as { mode?: unknown; order?: unknown };
    const mode: AuthorSortMode =
      typeof candidate.mode === 'string' && VALID_MODES.has(candidate.mode)
        ? (candidate.mode as AuthorSortMode)
        : 'count';
    result[platform] = {
      mode,
      order: sanitizeOrderList(candidate.order),
    };
  }
  return result;
}

export function normalizeAuthorPlatform(source: string): AuthorPlatform {
  return VALID_PLATFORMS.has(source) ? (source as AuthorPlatform) : 'other';
}

export function resolveClipAuthor(clip: Clip): string {
  const override = organizer.author(clip.id).trim();
  return authorAliases.resolve(clip.source, override || clip.author.trim());
}

export function collectUnassignedClips(clips: Clip[], source: string): Clip[] {
  return clips.filter(
    (clip) =>
      !organizer.hidden(clip.id) &&
      (source === 'all' || clip.source === source) &&
      resolveClipAuthor(clip) === '',
  );
}

export function collectPlatformAuthors(clips: Clip[], source: string): AuthorEntry[] {
  if (!source) {
    return [];
  }
  const byName = new Map<string, AuthorEntry>();
  for (const clip of clips) {
    if ((source !== 'all' && clip.source !== source) || organizer.hidden(clip.id)) {
      continue;
    }
    const name = resolveClipAuthor(clip);
    if (!name) {
      continue;
    }
    const existing = byName.get(name);
    if (!existing) {
      byName.set(name, {
        name,
        count: 1,
        cover: clip.cover || '',
      });
    } else {
      existing.count += 1;
      if (!existing.cover && clip.cover) {
        existing.cover = clip.cover;
      }
    }
  }
  return [...byName.values()];
}

function compareByCountDesc(a: AuthorEntry, b: AuthorEntry): number {
  if (b.count !== a.count) {
    return b.count - a.count;
  }
  return a.name.localeCompare(b.name, 'zh-CN');
}

export function sortPlatformAuthors(
  authors: AuthorEntry[],
  prefs?: PlatformAuthorPrefs,
  pinned: readonly string[] = [],
): AuthorEntry[] {
  if (authors.length <= 1) {
    return [...authors];
  }
  const pinnedRank = new Map<string, number>();
  for (const name of sanitizeOrderList(pinned)) {
    pinnedRank.set(name, pinnedRank.size);
  }
  const comparePinned = (a: AuthorEntry, b: AuthorEntry): number => {
    const rankA = pinnedRank.get(a.name);
    const rankB = pinnedRank.get(b.name);
    if (rankA !== undefined && rankB !== undefined) {
      return rankA - rankB;
    }
    if (rankA !== undefined) {
      return -1;
    }
    if (rankB !== undefined) {
      return 1;
    }
    return 0;
  };
  const mode = prefs?.mode ?? 'count';
  if (mode === 'name') {
    return [...authors].sort((a, b) => comparePinned(a, b) || a.name.localeCompare(b.name, 'zh-CN'));
  }
  if (mode === 'manual') {
    const order = prefs?.order ?? [];
    if (order.length === 0) {
      return [...authors].sort((a, b) => comparePinned(a, b) || compareByCountDesc(a, b));
    }
    const rank = new Map<string, number>();
    for (let index = 0; index < order.length; index++) {
      rank.set(order[index], index);
    }
    return [...authors].sort((a, b) => {
      const pinnedDiff = comparePinned(a, b);
      if (pinnedDiff !== 0) {
        return pinnedDiff;
      }
      const rankA = rank.get(a.name);
      const rankB = rank.get(b.name);
      if (rankA !== undefined && rankB !== undefined) {
        return rankA - rankB;
      }
      if (rankA !== undefined) {
        return -1;
      }
      if (rankB !== undefined) {
        return 1;
      }
      return compareByCountDesc(a, b);
    });
  }
  return [...authors].sort((a, b) => comparePinned(a, b) || compareByCountDesc(a, b));
}

class AuthorOrderStore {
  #prefs = $state<Record<string, PlatformAuthorPrefs>>({});
  #activeUserId = $state<string | null>(null);
  #loggedOut = false;
  #trackedQueryHashes = new Set([hashKey(QueryKeys.myUser()), hashKey(QueryKeys.myPreferences())]);

  constructor() {
    this.syncUser();

    queryClient.getQueryCache().subscribe((event) => {
      if (!this.#trackedQueryHashes.has(event.query.queryHash)) {
        return;
      }
      if (
        event.type === 'added' ||
        event.type === 'removed' ||
        (event.type === 'updated' && event.action.type === 'success')
      ) {
        if (event.query.queryHash === hashKey(QueryKeys.myUser())) {
          this.#loggedOut = false;
        }
        this.syncUser();
      }
    });

    eventManager.on({
      AuthUserLoaded: () => {
        this.#loggedOut = false;
        this.syncUser();
      },
      AuthLogout: () => {
        this.#clearActiveSession();
      },
      SessionDelete: () => {
        this.#clearActiveSession();
      },
    });

    if (browser && typeof globalThis.addEventListener === 'function') {
      globalThis.addEventListener('storage', this.#onStorage);
    }
  }

  syncUser(): void {
    const userId = this.#resolveUserId();
    if (!userId) {
      if (this.#activeUserId !== null) {
        this.#activeUserId = null;
        this.#prefs = {};
      }
      return;
    }
    if (this.#activeUserId === userId) {
      return;
    }
    this.#activeUserId = userId;
    this.#hydrate(userId);
  }

  getPrefs(platform: string): PlatformAuthorPrefs {
    const key = normalizeAuthorPlatform(platform);
    const map = this.#readActivePrefs();
    return map[key] ?? { mode: 'count', order: [] };
  }

  getMode(platform: string): AuthorSortMode {
    return this.getPrefs(platform).mode;
  }

  getSortedAuthors(clips: Clip[], platform: string, pinned: readonly string[] = []): AuthorEntry[] {
    if (!platform) {
      return [];
    }
    const authors = collectPlatformAuthors(clips, platform);
    if (platform === 'all') {
      return sortPlatformAuthors(authors, undefined, pinned);
    }
    return sortPlatformAuthors(authors, this.getPrefs(platform), pinned);
  }

  setMode(platform: string, mode: AuthorSortMode, currentAuthors: AuthorEntry[] = []): void {
    const userId = this.#ensureWritableUserId();
    const key = normalizeAuthorPlatform(platform);
    const existing = this.#prefs[key] ?? { mode: 'count', order: [] };
    let nextOrder = existing.order;
    if (mode === 'manual' && nextOrder.length === 0 && currentAuthors.length > 0) {
      nextOrder = sanitizeOrderList(currentAuthors.map((entry) => entry.name));
    }
    this.#commit(userId, {
      ...this.#prefs,
      [key]: {
        mode,
        order: nextOrder,
      },
    });
  }

  moveAuthor(platform: string, orderedNames: string[], authorName: string, delta: -1 | 1): void {
    const baseOrder = sanitizeOrderList(orderedNames);
    const currentIndex = baseOrder.indexOf(authorName);
    if (currentIndex === -1) {
      return;
    }
    const targetIndex = currentIndex + delta;
    if (targetIndex < 0 || targetIndex >= baseOrder.length) {
      return;
    }
    this.moveAuthorToIndex(platform, baseOrder, currentIndex, targetIndex);
  }

  moveAuthorToTop(platform: string, orderedNames: string[], authorName: string): void {
    const baseOrder = sanitizeOrderList(orderedNames);
    const currentIndex = baseOrder.indexOf(authorName);
    if (currentIndex <= 0) {
      return;
    }
    this.moveAuthorToIndex(platform, baseOrder, currentIndex, 0);
  }

  moveAuthorToIndex(platform: string, orderedNames: string[], fromIndex: number, toIndex: number): void {
    const userId = this.#ensureWritableUserId();
    const key = normalizeAuthorPlatform(platform);
    const baseOrder = sanitizeOrderList(orderedNames);
    if (
      fromIndex < 0 ||
      fromIndex >= baseOrder.length ||
      toIndex < 0 ||
      toIndex >= baseOrder.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const nextOrder = [...baseOrder];
    const [moved] = nextOrder.splice(fromIndex, 1);
    nextOrder.splice(toIndex, 0, moved);
    this.#commit(userId, {
      ...this.#prefs,
      [key]: {
        mode: 'manual',
        order: nextOrder,
      },
    });
  }

  resetPlatform(platform: string): void {
    const userId = this.#ensureWritableUserId();
    const key = normalizeAuthorPlatform(platform);
    const next = { ...this.#prefs };
    delete next[key];
    this.#commit(userId, next);
  }

  #readActivePrefs(): Record<string, PlatformAuthorPrefs> {
    const userId = this.#resolveUserId();
    if (!userId) {
      return this.#prefs;
    }
    if (this.#activeUserId === userId) {
      return this.#prefs;
    }
    queueMicrotask(() => this.syncUser());
    return sanitizePrefsMap(readStorageJson(this.#storageKey(userId)));
  }

  #ensureWritableUserId(): string {
    this.#loggedOut = false;
    this.syncUser();
    if (this.#activeUserId) {
      return this.#activeUserId;
    }
    this.#activeUserId = 'anonymous';
    this.#hydrate('anonymous');
    return 'anonymous';
  }

  #resolveUserId(): string | null {
    if (this.#loggedOut) {
      return null;
    }
    if (authManager.authenticated) {
      return authManager.user.id;
    }
    const cachedUser = queryClient.getQueryData(getMyUserQuery().queryKey);
    return cachedUser?.id ?? null;
  }

  #storageKey(userId: string): string {
    return `${AUTHOR_SORT_STORAGE_PREFIX}${userId}`;
  }

  #clearActiveSession(): void {
    this.#loggedOut = true;
    this.#activeUserId = null;
    this.#prefs = {};
  }

  #hydrate(userId: string): void {
    this.#prefs = sanitizePrefsMap(readStorageJson(this.#storageKey(userId)));
  }

  #commit(userId: string, nextPrefs: Record<string, PlatformAuthorPrefs>): void {
    this.#prefs = nextPrefs;
    writeStorageJson(this.#storageKey(userId), nextPrefs);
  }

  #onStorage = (event: StorageEvent): void => {
    const userId = this.#resolveUserId();
    if (!userId) {
      return;
    }
    if (event.key === null || event.key === this.#storageKey(userId)) {
      this.#activeUserId = userId;
      this.#hydrate(userId);
    }
  };
}

export const authorOrders = new AuthorOrderStore();
