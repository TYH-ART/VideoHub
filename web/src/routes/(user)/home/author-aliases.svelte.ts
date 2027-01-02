import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { getMyUserQuery } from '#lib/queries/user.query.ts';
import { hashKey } from '@tanstack/svelte-query';
import { browser } from '$app/env';
import type { AuthorPlatform } from './authors.svelte.ts';
import type { Clip } from './model.svelte.ts';
import { organizer } from './organizer.svelte.ts';

export const AUTHOR_ALIAS_STORAGE_PREFIX = 'videohub:author-aliases:';

const VALID_PLATFORMS = new Set<string>(['bilibili', 'douyin', 'youtube', 'other']);

export interface AuthorMergeRecord {
  id: string;
  platform: AuthorPlatform;
  from: string;
  to: string;
  createdAt: number;
  previousRuleTarget?: string;
  customAuthorClipIds: string[];
}

export interface AuthorAliasRule {
  platform: AuthorPlatform;
  from: string;
  to: string;
  recordId?: string;
}

export type AuthorMergeResult =
  | {
      ok: true;
      record: AuthorMergeRecord;
      affectedCount: number;
      customAuthorCount: number;
    }
  | {
      ok: false;
      reason: 'empty' | 'same' | 'cycle';
    };

interface PersistedAliasState {
  rules: Record<AuthorPlatform, Record<string, string>>;
  history: AuthorMergeRecord[];
}

function createEmptyRules(): Record<AuthorPlatform, Record<string, string>> {
  return {
    bilibili: {},
    douyin: {},
    youtube: {},
    other: {},
  };
}

function normalizePlatform(source: string): AuthorPlatform {
  return VALID_PLATFORMS.has(source) ? (source as AuthorPlatform) : 'other';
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

export function wouldCreateAliasCycle(
  platformRules: Record<string, string>,
  from: string,
  to: string,
): boolean {
  const cleanedFrom = from.trim();
  const cleanedTo = to.trim();
  if (!cleanedFrom || !cleanedTo || cleanedFrom === cleanedTo) {
    return true;
  }
  const visited = new Set<string>([cleanedFrom]);
  let current: string | undefined = cleanedTo;
  while (current) {
    if (visited.has(current)) {
      return true;
    }
    visited.add(current);
    current = platformRules[current]?.trim();
  }
  return false;
}

export function resolveAliasName(platformRules: Record<string, string> | undefined, authorName: string): string {
  const cleaned = authorName.trim();
  if (!cleaned || !platformRules) {
    return cleaned;
  }
  const visited = new Set<string>();
  let current = cleaned;
  while (Object.prototype.hasOwnProperty.call(platformRules, current)) {
    if (visited.has(current)) {
      break;
    }
    visited.add(current);
    const next = platformRules[current]?.trim();
    if (!next || next === current) {
      break;
    }
    current = next;
  }
  return current;
}

function sanitizePlatformRules(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') {
      continue;
    }
    const from = key.trim();
    const to = value.trim();
    if (!from || !to || from === to) {
      continue;
    }
    if (wouldCreateAliasCycle(result, from, to)) {
      continue;
    }
    result[from] = to;
  }
  return result;
}

function sanitizeHistory(raw: unknown): AuthorMergeRecord[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const result: AuthorMergeRecord[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    const candidate = entry as Partial<AuthorMergeRecord>;
    if (
      typeof candidate.id !== 'string' ||
      typeof candidate.platform !== 'string' ||
      !VALID_PLATFORMS.has(candidate.platform) ||
      typeof candidate.from !== 'string' ||
      typeof candidate.to !== 'string'
    ) {
      continue;
    }
    const from = candidate.from.trim();
    const to = candidate.to.trim();
    if (!from || !to || from === to) {
      continue;
    }
    const customAuthorClipIds = Array.isArray(candidate.customAuthorClipIds)
      ? candidate.customAuthorClipIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];
    result.push({
      id: candidate.id,
      platform: candidate.platform as AuthorPlatform,
      from,
      to,
      createdAt: typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt) ? candidate.createdAt : 0,
      previousRuleTarget:
        typeof candidate.previousRuleTarget === 'string' && candidate.previousRuleTarget.trim()
          ? candidate.previousRuleTarget.trim()
          : undefined,
      customAuthorClipIds,
    });
  }
  return result;
}

function sanitizePersistedState(raw: unknown): PersistedAliasState {
  const empty: PersistedAliasState = {
    rules: createEmptyRules(),
    history: [],
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return empty;
  }
  const candidate = raw as { rules?: unknown; history?: unknown };
  const rulesRecord =
    candidate.rules && typeof candidate.rules === 'object' && !Array.isArray(candidate.rules)
      ? (candidate.rules as Record<string, unknown>)
      : {};
  const rules = createEmptyRules();
  for (const platform of VALID_PLATFORMS) {
    rules[platform as AuthorPlatform] = sanitizePlatformRules(rulesRecord[platform]);
  }
  return {
    rules,
    history: sanitizeHistory(candidate.history),
  };
}

class AuthorAliasStore {
  #rules = $state<Record<AuthorPlatform, Record<string, string>>>(createEmptyRules());
  #history = $state<AuthorMergeRecord[]>([]);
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
        if (event.query.queryHash === hashKey(QueryKeys.myUser()) && event.type !== 'removed') {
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

  resolve(platform: string, authorName: string): string {
    const cleaned = authorName.trim();
    if (!cleaned) {
      return '';
    }
    const key = normalizePlatform(platform);
    const active = this.#readActiveRules();
    return resolveAliasName(active[key], cleaned);
  }

  getRules(platform: string): AuthorAliasRule[] {
    const key = normalizePlatform(platform);
    const active = this.#readActiveRules();
    const platformRules = active[key] ?? {};
    const activeHistory = this.#readActiveHistory();
    const latestRecordByFrom = new Map<string, string>();
    for (const record of activeHistory) {
      if (record.platform === key && !latestRecordByFrom.has(record.from)) {
        latestRecordByFrom.set(record.from, record.id);
      }
    }
    return Object.entries(platformRules)
      .map(([from, to]) => ({
        platform: key,
        from,
        to,
        recordId: latestRecordByFrom.get(from),
      }))
      .sort((a, b) => a.from.localeCompare(b.from, 'zh-CN'));
  }

  getHistory(platform?: string): AuthorMergeRecord[] {
    const activeHistory = this.#readActiveHistory();
    if (!platform) {
      return [...activeHistory];
    }
    const key = normalizePlatform(platform);
    return activeHistory.filter((entry) => entry.platform === key);
  }

  canMerge(platform: string, from: string, to: string): { ok: true } | { ok: false; reason: 'empty' | 'same' | 'cycle' } {
    const cleanedFrom = from.trim();
    const cleanedTo = to.trim();
    if (!cleanedFrom || !cleanedTo) {
      return { ok: false, reason: 'empty' };
    }
    if (cleanedFrom === cleanedTo) {
      return { ok: false, reason: 'same' };
    }
    const key = normalizePlatform(platform);
    const platformRules = this.#readActiveRules()[key] ?? {};
    if (wouldCreateAliasCycle(platformRules, cleanedFrom, cleanedTo)) {
      return { ok: false, reason: 'cycle' };
    }
    return { ok: true };
  }

  mergeAuthor(platform: string, from: string, to: string, clips: Clip[] = []): AuthorMergeResult {
    const cleanedFrom = from.trim();
    const cleanedTo = to.trim();
    const check = this.canMerge(platform, cleanedFrom, cleanedTo);
    if (!check.ok) {
      return check;
    }

    const userId = this.#ensureWritableUserId();
    const key = normalizePlatform(platform);
    const currentPlatformRules = this.#rules[key] ?? {};
    if (wouldCreateAliasCycle(currentPlatformRules, cleanedFrom, cleanedTo)) {
      return { ok: false, reason: 'cycle' };
    }

    let affectedCount = 0;
    const customAuthorClipIds: string[] = [];
    for (const clip of clips) {
      if (organizer.hidden(clip.id) || normalizePlatform(clip.source) !== key) {
        continue;
      }
      const customAuthor = organizer.author(clip.id).trim();
      const effectiveAuthor = resolveAliasName(currentPlatformRules, customAuthor || clip.author.trim());
      if (effectiveAuthor === cleanedFrom) {
        affectedCount += 1;
        if (customAuthor) {
          customAuthorClipIds.push(clip.id);
        }
      }
    }

    if (customAuthorClipIds.length > 0) {
      organizer.setAuthor(customAuthorClipIds, cleanedTo);
    }

    const previousRuleTarget = currentPlatformRules[cleanedFrom];
    const record: AuthorMergeRecord = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      platform: key,
      from: cleanedFrom,
      to: cleanedTo,
      createdAt: Date.now(),
      previousRuleTarget,
      customAuthorClipIds,
    };

    const nextRules: Record<AuthorPlatform, Record<string, string>> = {
      ...this.#rules,
      [key]: {
        ...currentPlatformRules,
        [cleanedFrom]: cleanedTo,
      },
    };
    const nextHistory = [record, ...this.#history].slice(0, 100);
    this.#commit(userId, { rules: nextRules, history: nextHistory });

    return {
      ok: true,
      record,
      affectedCount,
      customAuthorCount: customAuthorClipIds.length,
    };
  }

  undoMerge(recordId: string): boolean {
    const userId = this.#ensureWritableUserId();
    const index = this.#history.findIndex((entry) => entry.id === recordId);
    if (index === -1) {
      return false;
    }
    const record = this.#history[index];
    const key = record.platform;
    const nextPlatformRules = { ...(this.#rules[key] ?? {}) };
    if (record.previousRuleTarget && !wouldCreateAliasCycle(nextPlatformRules, record.from, record.previousRuleTarget)) {
      nextPlatformRules[record.from] = record.previousRuleTarget;
    } else {
      delete nextPlatformRules[record.from];
    }

    const toRestore = record.customAuthorClipIds.filter((id) => organizer.author(id).trim() === record.to);
    if (toRestore.length > 0) {
      organizer.setAuthor(toRestore, record.from);
    }

    const nextRules: Record<AuthorPlatform, Record<string, string>> = {
      ...this.#rules,
      [key]: nextPlatformRules,
    };
    const nextHistory = this.#history.filter((entry) => entry.id !== recordId);
    this.#commit(userId, { rules: nextRules, history: nextHistory });
    return true;
  }

  undoRule(platform: string, from: string): boolean {
    const key = normalizePlatform(platform);
    const cleanedFrom = from.trim();
    if (!cleanedFrom) {
      return false;
    }
    const userId = this.#ensureWritableUserId();
    const matchingRecord = this.#history.find((entry) => entry.platform === key && entry.from === cleanedFrom);
    if (matchingRecord) {
      return this.undoMerge(matchingRecord.id);
    }
    const currentPlatformRules = this.#rules[key] ?? {};
    if (!Object.prototype.hasOwnProperty.call(currentPlatformRules, cleanedFrom)) {
      return false;
    }
    const nextPlatformRules = { ...currentPlatformRules };
    delete nextPlatformRules[cleanedFrom];
    this.#commit(userId, {
      rules: {
        ...this.#rules,
        [key]: nextPlatformRules,
      },
      history: this.#history,
    });
    return true;
  }

  resetPlatform(platform: string): void {
    const userId = this.#ensureWritableUserId();
    const key = normalizePlatform(platform);
    const nextRules: Record<AuthorPlatform, Record<string, string>> = {
      ...this.#rules,
      [key]: {},
    };
    const nextHistory = this.#history.filter((entry) => entry.platform !== key);
    this.#commit(userId, { rules: nextRules, history: nextHistory });
  }

  #readActiveRules(): Record<AuthorPlatform, Record<string, string>> {
    if (this.#loggedOut) {
      return createEmptyRules();
    }
    const userId = this.#resolveUserId();
    if (!userId) {
      if (this.#activeUserId === 'anonymous') {
        const storage = getStorage();
        if (storage && storage.getItem(this.#storageKey('anonymous')) === null) {
          return createEmptyRules();
        }
        return this.#rules;
      }
      return createEmptyRules();
    }
    if (this.#activeUserId === userId) {
      return this.#rules;
    }
    queueMicrotask(() => this.syncUser());
    return sanitizePersistedState(readStorageJson(this.#storageKey(userId))).rules;
  }

  #readActiveHistory(): AuthorMergeRecord[] {
    if (this.#loggedOut) {
      return [];
    }
    const userId = this.#resolveUserId();
    if (!userId) {
      if (this.#activeUserId === 'anonymous') {
        const storage = getStorage();
        if (storage && storage.getItem(this.#storageKey('anonymous')) === null) {
          return [];
        }
        return this.#history;
      }
      return [];
    }
    if (this.#activeUserId === userId) {
      return this.#history;
    }
    queueMicrotask(() => this.syncUser());
    return sanitizePersistedState(readStorageJson(this.#storageKey(userId))).history;
  }

  #ensureWritableUserId(): string {
    this.#loggedOut = false;
    this.syncUser();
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
    return `${AUTHOR_ALIAS_STORAGE_PREFIX}${userId}`;
  }

  #resetState(): void {
    this.#rules = createEmptyRules();
    this.#history = [];
  }

  #clearActiveSession(): void {
    this.#loggedOut = true;
    this.#activeUserId = null;
    this.#resetState();
  }

  #hydrate(userId: string): void {
    const state = sanitizePersistedState(readStorageJson(this.#storageKey(userId)));
    this.#rules = state.rules;
    this.#history = state.history;
  }

  #commit(userId: string, nextState: PersistedAliasState): void {
    this.#rules = nextState.rules;
    this.#history = nextState.history;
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

export const authorAliases = new AuthorAliasStore();
