import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { getMyUserQuery } from '#lib/queries/user.query.ts';
import { hashKey } from '@tanstack/svelte-query';
import { browser } from '$app/env';

export interface FolderItem {
  id: string;
  name: string;
  ids: string[];
}

export const FOLDERS_STORAGE_PREFIX = 'videohub:folders:';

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

function sanitizeFolders(raw: unknown): FolderItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seenIds = new Set<string>();
  const result: FolderItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    const candidate = entry as Partial<FolderItem>;
    const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    if (!id || !name || seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);
    result.push({
      id,
      name,
      ids: sanitizeIdList(candidate.ids),
    });
  }
  return result;
}

function generateFolderId(existingIds: ReadonlySet<string>): string {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate =
      typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
        ? globalThis.crypto.randomUUID()
        : `folder-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    if (!existingIds.has(candidate)) {
      return candidate;
    }
  }
  return `folder-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

class FoldersStore {
  #items = $state<FolderItem[]>([]);
  #activeUserId = $state<string | null>(null);
  #loggedOut = false;
  #trackedQueryHashes = new Set([hashKey(QueryKeys.myUser()), hashKey(QueryKeys.myPreferences())]);

  constructor() {
    this.#syncUserStorage();

    queryClient.getQueryCache().subscribe((event) => {
      if (!this.#trackedQueryHashes.has(event.query.queryHash)) {
        return;
      }
      if (event.type === 'added' || event.type === 'removed' || (event.type === 'updated' && event.action.type === 'success')) {
        if (event.query.queryHash === hashKey(QueryKeys.myUser())) {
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

  get items(): FolderItem[] {
    const userId = this.#resolveUserId();
    if (!userId || userId !== this.#activeUserId) {
      return [];
    }
    return this.#items;
  }

  create(name: string): string {
    this.#syncUserStorage();
    const userId = this.#activeUserId;
    const cleanedName = name.trim();
    if (!userId || !cleanedName) {
      return '';
    }

    const existingIds = new Set(this.#items.map((folder) => folder.id));
    const id = generateFolderId(existingIds);
    const nextItems: FolderItem[] = [{ id, name: cleanedName, ids: [] }, ...this.#items];
    this.#commit(userId, nextItems);
    return id;
  }

  rename(id: string, name: string): void {
    this.#syncUserStorage();
    const userId = this.#activeUserId;
    const cleanedId = id.trim();
    const cleanedName = name.trim();
    if (!userId || !cleanedId || !cleanedName) {
      return;
    }

    let changed = false;
    const nextItems = this.#items.map((folder) => {
      if (folder.id !== cleanedId || folder.name === cleanedName) {
        return folder;
      }
      changed = true;
      return { ...folder, name: cleanedName };
    });

    if (changed) {
      this.#commit(userId, nextItems);
    }
  }

  remove(id: string): void {
    this.#syncUserStorage();
    const userId = this.#activeUserId;
    const cleanedId = id.trim();
    if (!userId || !cleanedId) {
      return;
    }

    const nextItems = this.#items.filter((folder) => folder.id !== cleanedId);
    if (nextItems.length !== this.#items.length) {
      this.#commit(userId, nextItems);
    }
  }

  add(id: string, ids: string[]): void {
    this.#syncUserStorage();
    const userId = this.#activeUserId;
    const cleanedId = id.trim();
    const incoming = sanitizeIdList(ids);
    if (!userId || !cleanedId || incoming.length === 0) {
      return;
    }

    const incomingSet = new Set(incoming);
    let changed = false;
    const nextItems = this.#items.map((folder) => {
      if (folder.id !== cleanedId) {
        return folder;
      }
      const nextIds = [...incoming, ...folder.ids.filter((existingId) => !incomingSet.has(existingId))];
      if (
        nextIds.length === folder.ids.length &&
        nextIds.every((entry, index) => entry === folder.ids[index])
      ) {
        return folder;
      }
      changed = true;
      return { ...folder, ids: nextIds };
    });

    if (changed) {
      this.#commit(userId, nextItems);
    }
  }

  drop(id: string, ids: string[]): void {
    this.#syncUserStorage();
    const userId = this.#activeUserId;
    const cleanedId = id.trim();
    const targets = sanitizeIdList(ids);
    if (!userId || !cleanedId || targets.length === 0) {
      return;
    }

    const dropSet = new Set(targets);
    let changed = false;
    const nextItems = this.#items.map((folder) => {
      if (folder.id !== cleanedId) {
        return folder;
      }
      const nextIds = folder.ids.filter((existingId) => !dropSet.has(existingId));
      if (nextIds.length === folder.ids.length) {
        return folder;
      }
      changed = true;
      return { ...folder, ids: nextIds };
    });

    if (changed) {
      this.#commit(userId, nextItems);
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

  #storageKey(userId: string): string {
    return `${FOLDERS_STORAGE_PREFIX}${userId}`;
  }

  #clearActiveSession(): void {
    this.#loggedOut = true;
    this.#activeUserId = null;
    this.#items = [];
  }

  #syncUserStorage(): void {
    const userId = this.#resolveUserId();
    if (!userId) {
      if (this.#activeUserId !== null || this.#items.length > 0) {
        this.#activeUserId = null;
        this.#items = [];
      }
      return;
    }
    if (this.#activeUserId === userId) {
      return;
    }
    this.#activeUserId = userId;
    this.#hydrate(userId);
  }

  #hydrate(userId: string): void {
    this.#items = sanitizeFolders(readStorageJson(this.#storageKey(userId)));
  }

  #commit(userId: string, nextItems: FolderItem[]): void {
    this.#items = nextItems;
    writeStorageJson(this.#storageKey(userId), nextItems);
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

export const folders = new FoldersStore();
