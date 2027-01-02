import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { getMyUserQuery } from '#lib/queries/user.query.ts';
import { hashKey } from '@tanstack/svelte-query';
import { SvelteSet } from 'svelte/reactivity';
import { browser } from '$app/env';
import type { Clip } from './model.svelte.ts';

export type OrganizerAction = 'author' | 'remove' | 'album';

export const ORGANIZER_STORAGE_PREFIX = 'videohub:organizer:';

interface OrganizerPersistedState {
  authors: Record<string, string>;
  removed: string[];
  titles: Record<string, string>;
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

function sanitizeIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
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

function sanitizeStringRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') {
      continue;
    }
    const cleanedKey = key.trim();
    const cleanedValue = value.trim();
    if (cleanedKey && cleanedValue) {
      result[cleanedKey] = cleanedValue;
    }
  }
  return result;
}

function sanitizePersistedState(raw: unknown): OrganizerPersistedState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { authors: {}, removed: [], titles: {} };
  }
  const candidate = raw as Partial<OrganizerPersistedState>;
  return {
    authors: sanitizeStringRecord(candidate.authors),
    removed: sanitizeIdList(candidate.removed),
    titles: sanitizeStringRecord(candidate.titles),
  };
}

function resolveClipTitle(clip: Clip): string {
  const title = clip.title.trim();
  if (title) {
    return title;
  }
  return clip.asset?.originalFileName?.trim() ?? '';
}

class OrganizerStore {
  #authors = $state<Record<string, string>>({});
  #removedIds = $state<string[]>([]);
  #removedSet = new SvelteSet<string>();
  #titles = $state<Record<string, string>>({});
  #isOpen = $state(false);
  #action = $state<OrganizerAction>('author');
  #clips = $state<Clip[]>([]);
  #openVersion = $state(0);
  #activeUserId = $state<string | null>(null);
  #loggedOut = false;
  #trackedQueryHashes = new Set([hashKey(QueryKeys.myUser()), hashKey(QueryKeys.myPreferences())]);

  constructor() {
    this.#syncUserStorage();

    queryClient.getQueryCache().subscribe((event) => {
      if (!this.#trackedQueryHashes.has(event.query.queryHash)) {
        return;
      }
      if (
        event.type === 'added' ||
        event.type === 'removed' ||
        (event.type === 'updated' && event.action.type === 'success')
      ) {
        if (event.query.queryHash === hashKey(QueryKeys.myUser()) && event.type !== 'removed') {
          this.#loggedOut = false;
        }
        this.#syncUserStorage();
      }
    });

    eventManager.on({
      AuthUserLoaded: () => {
        this.#loggedOut = false;
        this.#syncUserStorage();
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

  get isOpen(): boolean {
    return this.#isOpen;
  }

  get action(): OrganizerAction {
    return this.#action;
  }

  get clips(): Clip[] {
    return this.#clips;
  }

  get openVersion(): number {
    return this.#openVersion;
  }

  get removed(): string[] {
    if (!this.#canReadActiveState()) {
      return [];
    }
    return [...this.#removedIds];
  }

  get customAuthors(): string[] {
    if (!this.#canReadActiveState()) {
      return [];
    }
    const seen = new Set<string>();
    const result: string[] = [];
    for (const name of Object.values(this.#authors)) {
      const cleaned = name.trim();
      if (cleaned && !seen.has(cleaned)) {
        seen.add(cleaned);
        result.push(cleaned);
      }
    }
    return result;
  }

  hidden(id: string): boolean {
    const cleaned = id.trim();
    if (!cleaned || !this.#canReadActiveState()) {
      return false;
    }
    return this.#removedSet.has(cleaned);
  }

  author(id: string): string {
    const cleaned = id.trim();
    if (!cleaned || !this.#canReadActiveState()) {
      return '';
    }
    return this.#authors[cleaned] ?? '';
  }

  title(id: string): string {
    const cleaned = id.trim();
    if (!cleaned || !this.#canReadActiveState()) {
      return '';
    }
    return this.#titles[cleaned] ?? '';
  }

  open(clips: Clip[], action: OrganizerAction): void {
    const seen = new Set<string>();
    const uniqueClips: Clip[] = [];
    for (const clip of clips) {
      if (!clip || typeof clip.id !== 'string') {
        continue;
      }
      const cleaned = clip.id.trim();
      if (!cleaned || seen.has(cleaned)) {
        continue;
      }
      seen.add(cleaned);
      uniqueClips.push(clip);
    }
    if (uniqueClips.length === 0) {
      return;
    }
    this.#clips = uniqueClips;
    this.#action = action;
    this.#isOpen = true;
    this.#openVersion += 1;
  }

  close(): void {
    this.#isOpen = false;
    this.#clips = [];
  }

  setAuthor(ids: string[], author: string): void {
    const cleanedAuthor = author.trim();
    if (!cleanedAuthor) {
      this.clearAuthor(ids);
      return;
    }
    const targets = sanitizeIdList(ids);
    const userId = this.#ensureWritableUserId();
    if (!userId || targets.length === 0) {
      return;
    }

    let changed = false;
    const nextAuthors = { ...this.#authors };
    for (const id of targets) {
      if (nextAuthors[id] !== cleanedAuthor) {
        nextAuthors[id] = cleanedAuthor;
        changed = true;
      }
    }
    if (changed) {
      this.#commit(userId, {
        authors: nextAuthors,
        removed: this.#removedIds,
        titles: this.#titles,
      });
    }
  }

  clearAuthor(ids: string[]): void {
    const targets = sanitizeIdList(ids);
    const userId = this.#ensureWritableUserId();
    if (!userId || targets.length === 0) {
      return;
    }

    let changed = false;
    const nextAuthors = { ...this.#authors };
    for (const id of targets) {
      if (Object.prototype.hasOwnProperty.call(nextAuthors, id)) {
        delete nextAuthors[id];
        changed = true;
      }
    }
    if (changed) {
      this.#commit(userId, {
        authors: nextAuthors,
        removed: this.#removedIds,
        titles: this.#titles,
      });
    }
  }

  remove(entries: Array<Clip | string>, titles?: Record<string, string>): void {
    const userId = this.#ensureWritableUserId();
    if (!userId || entries.length === 0) {
      return;
    }

    const incomingIds: string[] = [];
    const seen = new Set<string>();
    const incomingTitles: Record<string, string> = {};

    for (const entry of entries) {
      if (typeof entry === 'string') {
        const cleanedId = entry.trim();
        if (!cleanedId || seen.has(cleanedId)) {
          continue;
        }
        seen.add(cleanedId);
        incomingIds.push(cleanedId);
        const mappedTitle = titles?.[cleanedId]?.trim() ?? '';
        if (mappedTitle) {
          incomingTitles[cleanedId] = mappedTitle;
        }
      } else if (entry && typeof entry.id === 'string') {
        const cleanedId = entry.id.trim();
        if (!cleanedId || seen.has(cleanedId)) {
          continue;
        }
        seen.add(cleanedId);
        incomingIds.push(cleanedId);
        const resolvedTitle = resolveClipTitle(entry);
        if (resolvedTitle) {
          incomingTitles[cleanedId] = resolvedTitle;
        }
      }
    }

    if (incomingIds.length === 0) {
      return;
    }

    const incomingSet = new Set(incomingIds);
    const nextRemoved = [...incomingIds, ...this.#removedIds.filter((existingId) => !incomingSet.has(existingId))];
    const removedChanged =
      nextRemoved.length !== this.#removedIds.length ||
      nextRemoved.some((id, index) => id !== this.#removedIds[index]);

    let titlesChanged = false;
    const nextTitles = { ...this.#titles };
    for (const [id, title] of Object.entries(incomingTitles)) {
      if (nextTitles[id] !== title) {
        nextTitles[id] = title;
        titlesChanged = true;
      }
    }

    if (removedChanged || titlesChanged) {
      this.#commit(userId, {
        authors: this.#authors,
        removed: nextRemoved,
        titles: nextTitles,
      });
    }
  }

  restore(ids: string[]): void {
    const targets = sanitizeIdList(ids);
    const userId = this.#ensureWritableUserId();
    if (!userId || targets.length === 0) {
      return;
    }

    const restoreSet = new Set(targets);
    const nextRemoved = this.#removedIds.filter((id) => !restoreSet.has(id));
    const removedChanged = nextRemoved.length !== this.#removedIds.length;

    let titlesChanged = false;
    const nextTitles = { ...this.#titles };
    for (const id of targets) {
      if (Object.prototype.hasOwnProperty.call(nextTitles, id)) {
        delete nextTitles[id];
        titlesChanged = true;
      }
    }

    if (removedChanged || titlesChanged) {
      this.#commit(userId, {
        authors: this.#authors,
        removed: nextRemoved,
        titles: nextTitles,
      });
    }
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

  #canReadActiveState(): boolean {
    if (this.#loggedOut) {
      return false;
    }
    const userId = this.#resolveUserId();
    if (userId) {
      return userId === this.#activeUserId;
    }
    if (this.#activeUserId === 'anonymous') {
      const storage = getStorage();
      return storage ? storage.getItem(this.#storageKey('anonymous')) !== null : true;
    }
    return false;
  }

  #ensureWritableUserId(): string | null {
    if (this.#loggedOut) {
      return null;
    }
    this.#syncUserStorage();
    if (this.#activeUserId) {
      if (this.#activeUserId === 'anonymous' && readStorageJson(this.#storageKey('anonymous')) === undefined) {
        this.#resetState();
      }
      return this.#activeUserId;
    }
    this.#activeUserId = 'anonymous';
    this.#hydrate('anonymous');
    return 'anonymous';
  }

  #storageKey(userId: string): string {
    return `${ORGANIZER_STORAGE_PREFIX}${userId}`;
  }

  #resetState(): void {
    this.#authors = {};
    this.#removedIds = [];
    this.#removedSet.clear();
    this.#titles = {};
  }

  #clearActiveSession(): void {
    this.#loggedOut = true;
    this.#activeUserId = null;
    this.#resetState();
    this.#isOpen = false;
    this.#clips = [];
  }

  #syncUserStorage(): void {
    const userId = this.#resolveUserId();
    if (!userId) {
      if (this.#loggedOut || (this.#activeUserId !== null && this.#activeUserId !== 'anonymous')) {
        this.#activeUserId = null;
        this.#resetState();
      }
      return;
    }
    if (this.#activeUserId === userId) {
      return;
    }
    this.#activeUserId = userId;
    this.#hydrate(userId);
  }

  #applyState(state: OrganizerPersistedState): void {
    this.#authors = state.authors;
    this.#removedIds = state.removed;
    this.#removedSet.clear();
    for (const id of state.removed) {
      this.#removedSet.add(id);
    }
    this.#titles = state.titles;
  }

  #hydrate(userId: string): void {
    this.#applyState(sanitizePersistedState(readStorageJson(this.#storageKey(userId))));
  }

  #commit(userId: string, nextState: OrganizerPersistedState): void {
    this.#applyState(nextState);
    writeStorageJson(this.#storageKey(userId), nextState);
  }

  #onStorage = (event: StorageEvent): void => {
    if (this.#loggedOut) {
      return;
    }
    const userId = this.#resolveUserId() ?? (this.#activeUserId === 'anonymous' ? 'anonymous' : null);
    if (!userId) {
      return;
    }
    if (event.key === null || event.key === this.#storageKey(userId)) {
      this.#activeUserId = userId;
      this.#hydrate(userId);
    }
  };
}

export const organizer = new OrganizerStore();
