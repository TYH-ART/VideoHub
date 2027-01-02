import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { getMyUserQuery } from '#lib/queries/user.query.ts';
import { hashKey } from '@tanstack/svelte-query';
import { browser } from '$app/env';
import type { AssetVideoHubMetadata, Clip } from './model.svelte.ts';

export const DISPLAY_STORAGE_PREFIX = 'videohub:display:';
export const DEFAULT_DISPLAY_DENSITY = 1.5;
export const MIN_DISPLAY_DENSITY = 0.75;
export const MAX_DISPLAY_DENSITY = 2;
export const DISPLAY_BATCH_BASE = 48;

export type AvatarMode = 'images' | 'all' | 'none';
export const DEFAULT_AVATAR_MODE: AvatarMode = 'images';

export const AVATAR_MODE_OPTIONS = [
  { id: 'images', label: '仅真实图片', description: '仅显示已采集或自定义的真实头像' },
  { id: 'all', label: '全部显示', description: '无真实头像时显示首字母占位头像' },
  { id: 'none', label: '不显示', description: '隐藏作品卡片与列表中的头像' },
] as const;

export const DISPLAY_CARD_FIELDS = [
  { key: 'date', label: '显示发布时间', description: '在作品卡片展示真实发布日期' },
  { key: 'author', label: '显示作者', description: '在作品卡片展示作者名称' },
  { key: 'duration', label: '显示视频时长', description: '在封面右下角展示时长标记' },
  { key: 'progress', label: '显示观看进度', description: '在封面底部展示上次播放进度条' },
] as const;

export const OPTIONAL_PLATFORM_FIELDS = [
  { id: 'x', key: 'platformX', label: 'X', description: '在顶栏平台切换中显示 X 入口' },
  { id: 'instagram', key: 'platformInstagram', label: 'Instagram', description: '在顶栏平台切换中显示 Instagram 入口' },
] as const;

export type OptionalPlatformId = (typeof OPTIONAL_PLATFORM_FIELDS)[number]['id'];
export type OptionalPlatformFieldKey = (typeof OPTIONAL_PLATFORM_FIELDS)[number]['key'];
export type DisplayCardFieldKey = (typeof DISPLAY_CARD_FIELDS)[number]['key'];
export type DisplayBooleanFieldKey =
  | DisplayCardFieldKey
  | OptionalPlatformFieldKey
  | 'cleanStart'
  | 'shuffleHome'
  | 'preferUnseen'
  | 'pauseHistory'
  | 'confirmRemove';

export type NavMode = 'text' | 'icon' | 'stacked';
export interface DisplayPrefs {
  navMode: NavMode;
  density: number;
  date: boolean;
  author: boolean;
  duration: boolean;
  progress: boolean;
  avatarMode: AvatarMode;
  cleanStart: boolean;
  shuffleHome: boolean;
  preferUnseen: boolean;
  pauseHistory: boolean;
  confirmRemove: boolean;
  platformX: boolean;
  platformInstagram: boolean;
}

type AssetWithVideoHub = Clip['asset'] & {
  videohub?: AssetVideoHubMetadata | null;
};

type CachedEntry = {
  raw: string | null;
  prefs: DisplayPrefs;
};

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const VALID_AVATAR_MODES = new Set<string>(['images', 'all', 'none']);

function createDefaultPrefs(): DisplayPrefs {
  return {
    navMode: 'stacked',
    density: DEFAULT_DISPLAY_DENSITY,
    date: true,
    author: true,
    duration: true,
    progress: true,
    avatarMode: DEFAULT_AVATAR_MODE,
    cleanStart: false,
    shuffleHome: true,
    preferUnseen: true,
    pauseHistory: false,
    confirmRemove: true,
    platformX: false,
    platformInstagram: false,
  };
}

export function clampDensity(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_DISPLAY_DENSITY;
  }
  const bounded = Math.min(MAX_DISPLAY_DENSITY, Math.max(MIN_DISPLAY_DENSITY, value));
  return Math.round(bounded * 100) / 100;
}

function normalizeAvatarMode(value: unknown): AvatarMode {
  return typeof value === 'string' && VALID_AVATAR_MODES.has(value) ? (value as AvatarMode) : DEFAULT_AVATAR_MODE;
}

function sanitizeDisplayPrefs(raw: unknown): DisplayPrefs {
  const defaults = createDefaultPrefs();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaults;
  }
  const candidate = raw as Partial<DisplayPrefs>;
  return {
    navMode: candidate.navMode === 'text' || candidate.navMode === 'icon' ? candidate.navMode : 'stacked',
    density: typeof candidate.density === 'number' ? clampDensity(candidate.density) : defaults.density,
    date: typeof candidate.date === 'boolean' ? candidate.date : defaults.date,
    author: typeof candidate.author === 'boolean' ? candidate.author : defaults.author,
    duration: typeof candidate.duration === 'boolean' ? candidate.duration : defaults.duration,
    progress: typeof candidate.progress === 'boolean' ? candidate.progress : defaults.progress,
    avatarMode: normalizeAvatarMode(candidate.avatarMode),
    cleanStart: typeof candidate.cleanStart === 'boolean' ? candidate.cleanStart : defaults.cleanStart,
    shuffleHome: typeof candidate.shuffleHome === 'boolean' ? candidate.shuffleHome : defaults.shuffleHome,
    preferUnseen: typeof candidate.preferUnseen === 'boolean' ? candidate.preferUnseen : defaults.preferUnseen,
    pauseHistory: typeof candidate.pauseHistory === 'boolean' ? candidate.pauseHistory : defaults.pauseHistory,
    confirmRemove: typeof candidate.confirmRemove === 'boolean' ? candidate.confirmRemove : defaults.confirmRemove,
    platformX: typeof candidate.platformX === 'boolean' ? candidate.platformX : defaults.platformX,
    platformInstagram:
      typeof candidate.platformInstagram === 'boolean' ? candidate.platformInstagram : defaults.platformInstagram,
  };
}

function getStorage(): Storage | null {
  if (!browser || typeof globalThis.localStorage === 'undefined') {
    return null;
  }
  return globalThis.localStorage;
}

function readRawStorage(userId: string): string | null {
  const storage = getStorage();
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(`${DISPLAY_STORAGE_PREFIX}${userId}`);
  } catch {
    return null;
  }
}

function parseRawDisplayPrefs(raw: string | null): DisplayPrefs {
  if (raw === null) {
    return createDefaultPrefs();
  }
  try {
    return sanitizeDisplayPrefs(JSON.parse(raw));
  } catch {
    return createDefaultPrefs();
  }
}

function writeRawStorage(userId: string, serialized: string): void {
  const storage = getStorage();
  if (!storage) {
    return;
  }
  try {
    storage.setItem(`${DISPLAY_STORAGE_PREFIX}${userId}`, serialized);
  } catch {
    return;
  }
}

function formatPublishedDate(raw: unknown): string {
  if (typeof raw !== 'string') {
    return '';
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }

  const dateOnly = DATE_ONLY_PATTERN.exec(trimmed);
  if (dateOnly) {
    const year = Number.parseInt(dateOnly[1], 10);
    const month = Number.parseInt(dateOnly[2], 10);
    const day = Number.parseInt(dateOnly[3], 10);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() + 1 !== month || parsed.getUTCDate() !== day) {
      return '';
    }
    return `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`;
  }

  const timestamp = Date.parse(trimmed);
  if (Number.isNaN(timestamp)) {
    return '';
  }
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

class DisplayStore {
  #revision = $state(0);
  #cache = new Map<string, CachedEntry>();
  #suppressedUserId: string | null = null;
  #trackedQueryHashes = new Set([hashKey(QueryKeys.myUser()), hashKey(QueryKeys.myPreferences())]);

  constructor() {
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
          this.#suppressedUserId = null;
        }
        this.#revision += 1;
      }
    });

    eventManager.on({
      AuthUserLoaded: () => {
        this.#suppressedUserId = null;
        this.#revision += 1;
      },
      AuthLogout: () => {
        this.#suppressedUserId = this.#resolveRawUserId();
        this.#cache.clear();
        this.#revision += 1;
      },
      SessionDelete: () => {
        this.#suppressedUserId = this.#resolveRawUserId();
        this.#cache.clear();
        this.#revision += 1;
      },
    });

    if (browser && typeof globalThis.addEventListener === 'function') {
      globalThis.addEventListener('storage', this.#onStorage);
    }
  }

  get density(): number {
    return this.#getActivePrefs().density;
  }

  set density(value: number) {
    this.setDensity(value);
  }

  get date(): boolean {
    return this.#getActivePrefs().date;
  }

  set date(value: boolean) {
    this.setField('date', value);
  }

  get author(): boolean {
    return this.#getActivePrefs().author;
  }

  set author(value: boolean) {
    this.setField('author', value);
  }

  get duration(): boolean {
    return this.#getActivePrefs().duration;
  }

  set duration(value: boolean) {
    this.setField('duration', value);
  }

  get progress(): boolean {
    return this.#getActivePrefs().progress;
  }

  set progress(value: boolean) {
    this.setField('progress', value);
  }

  get avatarMode(): AvatarMode {
    return this.#getActivePrefs().avatarMode;
  }

  set avatarMode(value: AvatarMode) {
    this.setAvatarMode(value);
  }

  get cleanStart(): boolean {
    return this.#getActivePrefs().cleanStart;
  }

  set cleanStart(value: boolean) {
    this.setField('cleanStart', value);
  }

  get shuffleHome(): boolean {
    return this.#getActivePrefs().shuffleHome;
  }

  get preferUnseen(): boolean {
    return this.#getActivePrefs().preferUnseen;
  }

  get pauseHistory(): boolean {
    return this.#getActivePrefs().pauseHistory;
  }

  get confirmRemove(): boolean {
    return this.#getActivePrefs().confirmRemove;
  }

  set confirmRemove(value: boolean) {
    this.setField('confirmRemove', value);
  }

  get platformX(): boolean {
    return this.#getActivePrefs().platformX;
  }

  set platformX(value: boolean) {
    this.setField('platformX', value);
  }

  get platformInstagram(): boolean {
    return this.#getActivePrefs().platformInstagram;
  }

  set platformInstagram(value: boolean) {
    this.setField('platformInstagram', value);
  }

  get batch(): number {
    return Math.max(1, Math.round(DISPLAY_BATCH_BASE * this.density));
  }

  columns(base: number): number {
    if (!Number.isFinite(base) || base <= 0) {
      return 1;
    }
    return Math.max(1, Math.round(base * this.density));
  }

  published(clip: Clip): string {
    const asset = clip?.asset as AssetWithVideoHub | undefined;
    return formatPublishedDate(asset?.videohub?.published);
  }

  setDensity(value: number): void {
    const nextDensity = clampDensity(value);
    const userId = this.#resolveWritableUserId();
    const current = this.#getPrefsForUser(userId);
    if (current.density === nextDensity) {
      return;
    }
    this.#commit(userId, { ...current, density: nextDensity });
  }

  get navMode(): NavMode {
    return this.#getActivePrefs().navMode;
  }
  setNavMode(navMode: NavMode) {
    const id = this.#resolveWritableUserId();
    this.#commit(id, { ...this.#getPrefsForUser(id), navMode });
  }

  setAvatarMode(mode: AvatarMode): void {
    const nextMode = normalizeAvatarMode(mode);
    const userId = this.#resolveWritableUserId();
    const current = this.#getPrefsForUser(userId);
    if (current.avatarMode === nextMode) {
      return;
    }
    this.#commit(userId, { ...current, avatarMode: nextMode });
  }

  setField(key: DisplayBooleanFieldKey, value: boolean): void {
    const nextValue = Boolean(value);
    const userId = this.#resolveWritableUserId();
    const current = this.#getPrefsForUser(userId);
    if (current[key] === nextValue) {
      return;
    }
    this.#commit(userId, { ...current, [key]: nextValue });
  }

  toggle(key: DisplayBooleanFieldKey): void {
    const userId = this.#resolveWritableUserId();
    const current = this.#getPrefsForUser(userId);
    this.#commit(userId, { ...current, [key]: !current[key] });
  }

  reset(): void {
    const userId = this.#resolveWritableUserId();
    this.#commit(userId, createDefaultPrefs());
  }

  syncUser(): void {
    this.#suppressedUserId = null;
    this.#cache.clear();
    this.#revision += 1;
  }

  #resolveRawUserId(): string | null {
    if (authManager.authenticated) {
      return authManager.user.id;
    }
    const cachedUser = queryClient.getQueryData(getMyUserQuery().queryKey);
    return cachedUser?.id ?? null;
  }

  #resolveUserId(): string | null {
    const rawUserId = this.#resolveRawUserId();
    if (this.#suppressedUserId !== null && rawUserId === this.#suppressedUserId) {
      return null;
    }
    return rawUserId ?? 'anonymous';
  }

  #resolveWritableUserId(): string {
    this.#suppressedUserId = null;
    return this.#resolveUserId() ?? 'anonymous';
  }

  #getActivePrefs(): DisplayPrefs {
    void this.#revision;
    const userId = this.#resolveUserId();
    if (!userId) {
      return createDefaultPrefs();
    }
    return this.#getPrefsForUser(userId);
  }

  #getPrefsForUser(userId: string): DisplayPrefs {
    const raw = readRawStorage(userId);
    const cached = this.#cache.get(userId);
    if (cached && cached.raw === raw) {
      return cached.prefs;
    }
    const prefs = parseRawDisplayPrefs(raw);
    this.#cache.set(userId, { raw, prefs });
    return prefs;
  }

  #commit(userId: string, next: DisplayPrefs): void {
    const serialized = JSON.stringify(next);
    this.#cache.set(userId, { raw: serialized, prefs: next });
    writeRawStorage(userId, serialized);
    this.#revision += 1;
  }

  #onStorage = (event: StorageEvent): void => {
    if (event.key === null) {
      this.#cache.clear();
      this.#revision += 1;
      return;
    }
    if (event.key.startsWith(DISPLAY_STORAGE_PREFIX)) {
      const userId = event.key.slice(DISPLAY_STORAGE_PREFIX.length);
      this.#cache.delete(userId);
      this.#revision += 1;
    }
  };
}

export const display = new DisplayStore();
