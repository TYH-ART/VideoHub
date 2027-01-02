import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { getMyUserQuery } from '#lib/queries/user.query.ts';
import { toastManager } from '@immich/ui';
import { hashKey } from '@tanstack/svelte-query';
import { SvelteMap } from 'svelte/reactivity';
import { browser } from '$app/env';

export type ArtworkKind = 'avatar' | 'cover';

export const ARTWORK_DB_NAME = 'videohub:artwork';
export const ARTWORK_DB_VERSION = 1;
export const ARTWORK_STORE_NAME = 'entries';
export const ARTWORK_MAX_BYTES = 10 * 1024 * 1024;
export const ARTWORK_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp';
export const ARTWORK_CAPTURE_MAX_DIMENSION = 1280;
export const ARTWORK_CAPTURE_QUALITY = 0.9;

export type CoverCaptureSource = HTMLVideoElement | HTMLImageElement;

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
]);

const ALLOWED_IMAGE_EXTENSION_PATTERN = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;

interface ArtworkRecord {
  storageKey: string;
  userId: string;
  kind: ArtworkKind;
  targetKey: string;
  blob: Blob;
  mimeType: string;
  size: number;
  updatedAt: number;
}

function buildStorageKey(userId: string, kind: ArtworkKind, targetKey: string): string {
  return `${userId}\u0000${kind}\u0000${targetKey}`;
}

function buildSlotKey(kind: ArtworkKind, targetKey: string): string {
  return `${kind}\u0000${targetKey}`;
}

function safeRevokeObjectUrl(url: string): void {
  if (!url || typeof globalThis.URL === 'undefined' || typeof globalThis.URL.revokeObjectURL !== 'function') {
    return;
  }
  try {
    globalThis.URL.revokeObjectURL(url);
  } catch {
    return;
  }
}

function safeCreateObjectUrl(blob: Blob): string {
  if (typeof globalThis.URL === 'undefined' || typeof globalThis.URL.createObjectURL !== 'function') {
    throw new Error('objectURL unavailable');
  }
  return globalThis.URL.createObjectURL(blob);
}

function validateImageBlob(file: Blob): string | null {
  if (!(file instanceof Blob) || file.size <= 0) {
    return '所选图片文件为空，请选择有效的图片文件';
  }
  if (file.size > ARTWORK_MAX_BYTES) {
    return '图片大小不能超过 10 MB';
  }
  const mimeType = file.type.trim().toLowerCase();
  if (mimeType) {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
      return '不支持的图片格式，请选择 JPG、PNG、WebP、GIF、AVIF 或 BMP 图片';
    }
    return null;
  }
  if (file instanceof File && ALLOWED_IMAGE_EXTENSION_PATTERN.test(file.name.trim())) {
    return null;
  }
  return '不支持的图片格式，请选择 JPG、PNG、WebP、GIF、AVIF 或 BMP 图片';
}

function isVideoCaptureSource(source: CoverCaptureSource): source is HTMLVideoElement {
  return typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement;
}

function isImageCaptureSource(source: CoverCaptureSource): source is HTMLImageElement {
  return typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement;
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob | null> {
  return new Promise<Blob | null>((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          resolve(blob);
        },
        mimeType,
        quality,
      );
    } catch (error) {
      reject(error);
    }
  });
}

function mapCaptureError(error: unknown): string {
  if (error instanceof DOMException && error.name === 'SecurityError') {
    return '无法截取当前画面（跨域媒体受限）';
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return '截取当前画面失败，请重试';
}

export async function captureFrameBlob(
  source: CoverCaptureSource,
  maxDimension = ARTWORK_CAPTURE_MAX_DIMENSION,
  quality = ARTWORK_CAPTURE_QUALITY,
): Promise<Blob> {
  if (typeof document === 'undefined') {
    throw new Error('当前环境不支持画面截取');
  }

  let naturalWidth = 0;
  let naturalHeight = 0;

  if (isVideoCaptureSource(source)) {
    if (source.readyState < 2 || source.videoWidth <= 0 || source.videoHeight <= 0) {
      throw new Error('当前视频画面尚未就绪，请稍候再试');
    }
    naturalWidth = source.videoWidth;
    naturalHeight = source.videoHeight;
  } else if (isImageCaptureSource(source)) {
    if (!source.complete || source.naturalWidth <= 0 || source.naturalHeight <= 0) {
      throw new Error('当前画面尚未加载完成，请稍候再试');
    }
    naturalWidth = source.naturalWidth;
    naturalHeight = source.naturalHeight;
  } else {
    throw new Error('当前视频画面尚未就绪，请稍候再试');
  }

  const maxSide = Math.max(naturalWidth, naturalHeight);
  const scale = maxDimension > 0 && maxSide > maxDimension ? maxDimension / maxSide : 1;
  const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
  const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('当前浏览器不支持画面截取');
  }

  context.drawImage(source, 0, 0, targetWidth, targetHeight);

  const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', quality);
  if (jpegBlob && jpegBlob.size > 0) {
    return jpegBlob;
  }

  const pngBlob = await canvasToBlob(canvas, 'image/png');
  if (pngBlob && pngBlob.size > 0) {
    return pngBlob;
  }

  throw new Error('截取当前画面失败，请重试');
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.addEventListener(
      'success',
      () => {
        resolve(request.result);
      },
      { once: true },
    );
    request.addEventListener(
      'error',
      () => {
        reject(request.error ?? new Error('IndexedDB request failed'));
      },
      { once: true },
    );
  });
}

function transactionToPromise(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.addEventListener(
      'complete',
      () => {
        resolve();
      },
      { once: true },
    );
    transaction.addEventListener(
      'error',
      () => {
        reject(transaction.error ?? new Error('IndexedDB transaction failed'));
      },
      { once: true },
    );
    transaction.addEventListener(
      'abort',
      () => {
        reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
      },
      { once: true },
    );
  });
}

class ArtworkStore {
  #avatarUrls = new SvelteMap<string, string>();
  #coverUrls = new SvelteMap<string, string>();
  #lastError = $state('');
  #activeUserId: string | null = null;
  #loggedOut = false;
  #initialized = false;
  #hydrateEpoch = 0;
  #slotVersions = new Map<string, number>();
  #dbPromise: Promise<IDBDatabase> | null = null;
  #dbInstance: IDBDatabase | null = null;
  #activePickerInput: HTMLInputElement | null = null;
  #unsubscribeQueryCache: (() => void) | null = null;
  #unsubscribeEvents: (() => void) | null = null;
  #trackedQueryHashes = new Set([hashKey(QueryKeys.myUser()), hashKey(QueryKeys.myPreferences())]);

  constructor() {
    this.#attachListeners();
    this.#syncUserStorage();
  }

  get error(): string {
    return this.#lastError;
  }

  init(): void {
    this.#attachListeners();
    this.#syncUserStorage(true);
  }

  destroy(): void {
    this.#clearActivePicker();
    this.#hydrateEpoch += 1;
    this.#revokeAllUrls();
    this.#activeUserId = null;
    this.#loggedOut = false;
    this.#lastError = '';
    this.#slotVersions.clear();
    this.#initialized = false;
    this.#closeDatabaseSync();
  }

  avatar(name: string): string {
    const cleaned = name.trim();
    if (!cleaned || !this.#canReadActiveUser()) {
      return '';
    }
    return this.#avatarUrls.get(cleaned) ?? '';
  }

  cover(id: string): string {
    const cleaned = id.trim();
    if (!cleaned || !this.#canReadActiveUser()) {
      return '';
    }
    return this.#coverUrls.get(cleaned) ?? '';
  }

  editAvatar(name: string): void {
    const cleaned = name.trim();
    if (!cleaned) {
      return;
    }
    this.#openAvatarPicker(cleaned);
  }

  async captureCover(id: string, source: CoverCaptureSource | null | undefined): Promise<boolean> {
    this.#attachListeners();
    const cleaned = id.trim();
    if (!cleaned) {
      return false;
    }
    const userId = this.#resolveUserId();
    if (!userId) {
      this.#notifyFailure('请先登录后再设置自定义图片');
      return false;
    }
    if (!source) {
      this.#notifyFailure('当前视频画面尚未就绪，请稍候再试');
      return false;
    }

    let blob: Blob;
    try {
      blob = await captureFrameBlob(source);
    } catch (error) {
      this.#notifyFailure(mapCaptureError(error));
      return false;
    }

    return this.#saveEntry('cover', cleaned, blob);
  }

  clearAvatar(name: string): Promise<void> {
    const cleaned = name.trim();
    if (!cleaned) {
      return Promise.resolve();
    }
    return this.#clearEntry('avatar', cleaned);
  }

  clearCover(id: string): Promise<void> {
    const cleaned = id.trim();
    if (!cleaned) {
      return Promise.resolve();
    }
    return this.#clearEntry('cover', cleaned);
  }

  setAvatarBlob(name: string, blob: Blob): Promise<boolean> {
    const cleaned = name.trim();
    if (!cleaned) {
      return Promise.resolve(false);
    }
    return this.#saveEntry('avatar', cleaned, blob);
  }

  setCoverBlob(id: string, blob: Blob): Promise<boolean> {
    const cleaned = id.trim();
    if (!cleaned) {
      return Promise.resolve(false);
    }
    return this.#saveEntry('cover', cleaned, blob);
  }

  #attachListeners(): void {
    if (!this.#unsubscribeQueryCache) {
      this.#unsubscribeQueryCache = queryClient.getQueryCache().subscribe((event) => {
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
    }

    if (!this.#unsubscribeEvents) {
      this.#unsubscribeEvents = eventManager.on({
        AuthUserLoaded: () => {
          this.#loggedOut = false;
          this.#syncUserStorage(true);
        },
        AuthLogout: () => {
          this.#clearActiveSession();
        },
        SessionDelete: () => {
          this.#clearActiveSession();
        },
      });
    }

    this.#initialized = true;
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

  #canReadActiveUser(): boolean {
    if (this.#loggedOut) {
      return false;
    }
    const userId = this.#resolveUserId();
    return Boolean(userId && userId === this.#activeUserId);
  }

  #syncUserStorage(forceReload = false): void {
    const userId = this.#resolveUserId();
    if (!userId) {
      if (this.#activeUserId !== null || this.#avatarUrls.size > 0 || this.#coverUrls.size > 0) {
        this.#hydrateEpoch += 1;
        this.#activeUserId = null;
        this.#revokeAllUrls();
      }
      return;
    }
    if (!forceReload && this.#activeUserId === userId && this.#initialized) {
      return;
    }
    if (this.#activeUserId !== userId) {
      this.#revokeAllUrls();
      this.#slotVersions.clear();
    }
    this.#activeUserId = userId;
    void this.#hydrateUser(userId);
  }

  #clearActiveSession(): void {
    this.#loggedOut = true;
    this.#hydrateEpoch += 1;
    this.#activeUserId = null;
    this.#lastError = '';
    this.#slotVersions.clear();
    this.#clearActivePicker();
    this.#revokeAllUrls();
  }

  #getUrlMap(kind: ArtworkKind): SvelteMap<string, string> {
    return kind === 'avatar' ? this.#avatarUrls : this.#coverUrls;
  }

  #bumpSlotVersion(kind: ArtworkKind, targetKey: string): number {
    const slotKey = buildSlotKey(kind, targetKey);
    const nextVersion = (this.#slotVersions.get(slotKey) ?? 0) + 1;
    this.#slotVersions.set(slotKey, nextVersion);
    return nextVersion;
  }

  #setSlotUrl(kind: ArtworkKind, targetKey: string, nextUrl: string): void {
    const map = this.#getUrlMap(kind);
    const prevUrl = map.get(targetKey);
    map.set(targetKey, nextUrl);
    if (prevUrl && prevUrl !== nextUrl) {
      safeRevokeObjectUrl(prevUrl);
    }
  }

  #deleteSlotUrl(kind: ArtworkKind, targetKey: string): void {
    const map = this.#getUrlMap(kind);
    const prevUrl = map.get(targetKey);
    if (prevUrl) {
      map.delete(targetKey);
      safeRevokeObjectUrl(prevUrl);
    }
  }

  #revokeAllUrls(): void {
    for (const url of this.#avatarUrls.values()) {
      safeRevokeObjectUrl(url);
    }
    this.#avatarUrls.clear();
    for (const url of this.#coverUrls.values()) {
      safeRevokeObjectUrl(url);
    }
    this.#coverUrls.clear();
  }

  #notifyFailure(message: string): void {
    this.#lastError = message;
    try {
      toastManager.danger(message);
    } catch {
      return;
    }
  }

  #clearActivePicker(): void {
    if (this.#activePickerInput) {
      this.#activePickerInput.remove();
      this.#activePickerInput = null;
    }
  }

  #openAvatarPicker(targetKey: string): void {
    const userId = this.#resolveUserId();
    if (!userId) {
      this.#notifyFailure('请先登录后再设置自定义图片');
      return;
    }
    if (!browser || typeof document === 'undefined') {
      this.#notifyFailure('当前环境不支持选择本地图片');
      return;
    }

    this.#clearActivePicker();

    try {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = ARTWORK_ACCEPT;
      input.multiple = false;
      input.hidden = true;

      const cleanup = () => {
        if (this.#activePickerInput === input) {
          this.#activePickerInput = null;
        }
        input.remove();
      };

      input.addEventListener(
        'change',
        () => {
          const file = input.files?.[0] ?? null;
          cleanup();
          if (file) {
            void this.#saveEntry('avatar', targetKey, file);
          }
        },
        { once: true, passive: true },
      );

      input.addEventListener(
        'cancel',
        () => {
          cleanup();
        },
        { once: true, passive: true },
      );

      this.#activePickerInput = input;
      document.body.append(input);
      input.click();
    } catch {
      this.#clearActivePicker();
      this.#notifyFailure('打开图片选择器失败');
    }
  }

  async #openDatabase(): Promise<IDBDatabase> {
    if (!browser || typeof globalThis.indexedDB === 'undefined') {
      throw new Error('IndexedDB unavailable');
    }
    if (this.#dbPromise) {
      return this.#dbPromise;
    }

    const pending = new Promise<IDBDatabase>((resolve, reject) => {
      const request = globalThis.indexedDB.open(ARTWORK_DB_NAME, ARTWORK_DB_VERSION);

      request.addEventListener('upgradeneeded', () => {
        const db = request.result;
        let store: IDBObjectStore;
        if (db.objectStoreNames.contains(ARTWORK_STORE_NAME)) {
          store = request.transaction!.objectStore(ARTWORK_STORE_NAME);
        } else {
          store = db.createObjectStore(ARTWORK_STORE_NAME, { keyPath: 'storageKey' });
        }
        if (!store.indexNames.contains('byUserId')) {
          store.createIndex('byUserId', 'userId', { unique: false });
        }
      });

      request.addEventListener(
        'success',
        () => {
          const db = request.result;
          if (this.#dbPromise !== pending) {
            db.close();
            reject(new Error('Database connection superseded'));
            return;
          }
          this.#dbInstance = db;
          db.addEventListener('versionchange', () => {
            db.close();
            if (this.#dbInstance === db) {
              this.#dbInstance = null;
            }
            if (this.#dbPromise === pending) {
              this.#dbPromise = null;
            }
          });
          resolve(db);
        },
        { once: true },
      );

      request.addEventListener(
        'error',
        () => {
          if (this.#dbPromise === pending) {
            this.#dbPromise = null;
          }
          reject(request.error ?? new Error('Failed to open IndexedDB'));
        },
        { once: true },
      );

      request.addEventListener(
        'blocked',
        () => {
          if (this.#dbPromise === pending) {
            this.#dbPromise = null;
          }
          reject(new Error('IndexedDB blocked'));
        },
        { once: true },
      );
    });

    this.#dbPromise = pending;
    return pending;
  }

  #closeDatabaseSync(): void {
    this.#dbPromise = null;
    if (this.#dbInstance) {
      try {
        this.#dbInstance.close();
      } catch {
        this.#dbInstance = null;
        return;
      }
      this.#dbInstance = null;
    }
  }

  async #hydrateUser(userId: string): Promise<void> {
    const epoch = ++this.#hydrateEpoch;
    const snapshotVersions = new Map(this.#slotVersions);

    try {
      const db = await this.#openDatabase();
      const transaction = db.transaction(ARTWORK_STORE_NAME, 'readonly');
      const store = transaction.objectStore(ARTWORK_STORE_NAME);
      const index = store.index('byUserId');
      const records = await requestToPromise(index.getAll(userId) as IDBRequest<ArtworkRecord[]>);

      if (epoch !== this.#hydrateEpoch || this.#loggedOut || this.#activeUserId !== userId) {
        return;
      }

      const loadedKeys = new Set<string>();

      for (const record of records) {
        if (
          !record ||
          (record.kind !== 'avatar' && record.kind !== 'cover') ||
          typeof record.targetKey !== 'string' ||
          !(record.blob instanceof Blob)
        ) {
          continue;
        }
        const cleanedTarget = record.targetKey.trim();
        if (!cleanedTarget) {
          continue;
        }
        const slotKey = buildSlotKey(record.kind, cleanedTarget);
        loadedKeys.add(slotKey);
        if (this.#slotVersions.get(slotKey) !== snapshotVersions.get(slotKey)) {
          continue;
        }
        try {
          const objectUrl = safeCreateObjectUrl(record.blob);
          this.#setSlotUrl(record.kind, cleanedTarget, objectUrl);
        } catch {
          continue;
        }
      }

      for (const existingName of [...this.#avatarUrls.keys()]) {
        const slotKey = buildSlotKey('avatar', existingName);
        if (!loadedKeys.has(slotKey) && this.#slotVersions.get(slotKey) === snapshotVersions.get(slotKey)) {
          this.#deleteSlotUrl('avatar', existingName);
        }
      }

      for (const existingId of [...this.#coverUrls.keys()]) {
        const slotKey = buildSlotKey('cover', existingId);
        if (!loadedKeys.has(slotKey) && this.#slotVersions.get(slotKey) === snapshotVersions.get(slotKey)) {
          this.#deleteSlotUrl('cover', existingId);
        }
      }
    } catch {
      if (epoch === this.#hydrateEpoch && !this.#loggedOut && this.#activeUserId === userId) {
        this.#notifyFailure('读取本地自定义图片失败');
      }
    }
  }

  async #saveEntry(kind: ArtworkKind, targetKey: string, blob: Blob): Promise<boolean> {
    this.#attachListeners();
    const userId = this.#resolveUserId();
    if (!userId) {
      this.#notifyFailure('请先登录后再设置自定义图片');
      return false;
    }

    const validationError = validateImageBlob(blob);
    if (validationError) {
      this.#notifyFailure(validationError);
      return false;
    }

    if (this.#activeUserId !== userId) {
      this.#revokeAllUrls();
      this.#slotVersions.clear();
      this.#activeUserId = userId;
    }

    let nextUrl = '';
    try {
      nextUrl = safeCreateObjectUrl(blob);
    } catch {
      this.#notifyFailure('无法读取所选图片文件');
      return false;
    }

    const slotVersion = this.#bumpSlotVersion(kind, targetKey);
    const record: ArtworkRecord = {
      storageKey: buildStorageKey(userId, kind, targetKey),
      userId,
      kind,
      targetKey,
      blob,
      mimeType: blob.type || '',
      size: blob.size,
      updatedAt: Date.now(),
    };

    try {
      const db = await this.#openDatabase();
      const transaction = db.transaction(ARTWORK_STORE_NAME, 'readwrite');
      transaction.objectStore(ARTWORK_STORE_NAME).put(record);
      await transactionToPromise(transaction);

      if (
        this.#loggedOut ||
        this.#activeUserId !== userId ||
        this.#slotVersions.get(buildSlotKey(kind, targetKey)) !== slotVersion
      ) {
        safeRevokeObjectUrl(nextUrl);
        return false;
      }

      this.#lastError = '';
      this.#setSlotUrl(kind, targetKey, nextUrl);
      return true;
    } catch {
      safeRevokeObjectUrl(nextUrl);
      this.#notifyFailure('保存本地图片失败，请检查浏览器存储空间');
      return false;
    }
  }

  async #clearEntry(kind: ArtworkKind, targetKey: string): Promise<void> {
    const userId = this.#resolveUserId();
    if (!userId) {
      return;
    }

    this.#bumpSlotVersion(kind, targetKey);
    this.#deleteSlotUrl(kind, targetKey);

    try {
      const db = await this.#openDatabase();
      const transaction = db.transaction(ARTWORK_STORE_NAME, 'readwrite');
      transaction.objectStore(ARTWORK_STORE_NAME).delete(buildStorageKey(userId, kind, targetKey));
      await transactionToPromise(transaction);
      this.#lastError = '';
    } catch {
      this.#notifyFailure('清除本地图片失败');
    }
  }
}

export const artwork = new ArtworkStore();
