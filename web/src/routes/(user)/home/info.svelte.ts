import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { browser } from '$app/env';

export const INFO_STORAGE_PREFIX = 'videohub:info-visibility:';

export const INFO_FIELDS = [
  { key: 'size', label: '分辨率与文件大小' },
  { key: 'path', label: '文件路径' },
  { key: 'stats', label: '点赞与收藏数' },
  { key: 'caption', label: '视频文案' },
  { key: 'link', label: '原视频链接' },
  { key: 'date', label: '发布时间' },
  { key: 'author', label: '作者信息' },
  { key: 'autoplay', label: '自动播放' },
] as const;

export type InfoFieldKey = (typeof INFO_FIELDS)[number]['key'];

function getStorage(): Storage | null {
  if (!browser || typeof globalThis.localStorage === 'undefined') {
    return null;
  }
  return globalThis.localStorage;
}

function sanitizeVisibilityMap(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key && typeof value === 'boolean') {
      result[key] = value;
    }
  }
  return result;
}

function readUserVisibility(userId: string): Record<string, boolean> {
  const storage = getStorage();
  if (!storage) {
    return {};
  }
  try {
    const raw = storage.getItem(`${INFO_STORAGE_PREFIX}${userId}`);
    if (raw === null) {
      return {};
    }
    return sanitizeVisibilityMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

function writeUserVisibility(userId: string, record: Record<string, boolean>): void {
  const storage = getStorage();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(`${INFO_STORAGE_PREFIX}${userId}`, JSON.stringify(record));
  } catch {
    return;
  }
}

class InfoVisibilityStore {
  #revision = $state(0);
  #cache = new Map<string, Record<string, boolean>>();
  #listenerAttached = false;

  constructor() {
    this.#attachStorageListener();
  }

  show(key: string): boolean {
    void this.#revision;
    if (!key) {
      return true;
    }
    const record = this.#getRecord(this.#resolveUserId());
    return record[key] ?? true;
  }

  toggle(key: string): void {
    if (!key) {
      return;
    }
    const userId = this.#resolveUserId();
    const current = this.#getRecord(userId);
    const next: Record<string, boolean> = {
      ...current,
      [key]: !(current[key] ?? true),
    };
    this.#cache.set(userId, next);
    writeUserVisibility(userId, next);
    this.#revision += 1;
  }

  #resolveUserId(): string {
    return authManager.authenticated ? authManager.user.id : 'anonymous';
  }

  #getRecord(userId: string): Record<string, boolean> {
    const cached = this.#cache.get(userId);
    if (cached) {
      return cached;
    }
    const loaded = readUserVisibility(userId);
    this.#cache.set(userId, loaded);
    return loaded;
  }

  #attachStorageListener(): void {
    if (this.#listenerAttached || !browser || typeof globalThis.addEventListener !== 'function') {
      return;
    }
    globalThis.addEventListener('storage', (event) => {
      if (event.key === null) {
        this.#cache.clear();
        this.#revision += 1;
        return;
      }
      if (event.key.startsWith(INFO_STORAGE_PREFIX)) {
        const userId = event.key.slice(INFO_STORAGE_PREFIX.length);
        this.#cache.delete(userId);
        this.#revision += 1;
      }
    });
    this.#listenerAttached = true;
  }
}

export const info = new InfoVisibilityStore();
