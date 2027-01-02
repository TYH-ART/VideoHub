import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getMyPreferencesQuery, getMyUserQuery } from '#lib/queries/user.query.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { toastManager } from '@immich/ui';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { ARTWORK_DB_NAME, ARTWORK_MAX_BYTES, ARTWORK_STORE_NAME, artwork } from './artwork.svelte.ts';

function readStoredRecord(storageKey: string): Promise<{ blob: Blob; mimeType: string; size: number } | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(ARTWORK_DB_NAME);
    request.addEventListener(
      'success',
      () => {
        const db = request.result;
        const transaction = db.transaction(ARTWORK_STORE_NAME, 'readonly');
        const getRequest = transaction.objectStore(ARTWORK_STORE_NAME).get(storageKey);
        getRequest.addEventListener(
          'success',
          () => {
            db.close();
            resolve(getRequest.result as { blob: Blob; mimeType: string; size: number } | undefined);
          },
          { once: true },
        );
        getRequest.addEventListener(
          'error',
          () => {
            db.close();
            reject(getRequest.error ?? new Error('Failed to read IndexedDB record'));
          },
          { once: true },
        );
      },
      { once: true },
    );
    request.addEventListener(
      'error',
      () => reject(request.error ?? new Error('Failed to open IndexedDB')),
      { once: true },
    );
  });
}

function deleteArtworkDatabase(): Promise<void> {
  return new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(ARTWORK_DB_NAME);
    request.addEventListener('success', () => resolve(), { once: true });
    request.addEventListener('error', () => resolve(), { once: true });
    request.addEventListener('blocked', () => resolve(), { once: true });
  });
}

async function resetSession() {
  artwork.destroy();
  queryClient.removeQueries({ queryKey: getMyUserQuery().queryKey });
  queryClient.removeQueries({ queryKey: getMyPreferencesQuery().queryKey });
  await deleteArtworkDatabase();
}

function signInUser(id: string) {
  authManager.setUser(factory.user({ id }));
  authManager.setPreferences(factory.preferences());
}

describe('artwork store', () => {
  beforeEach(async () => {
    await resetSession();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await resetSession();
  });

  test('isolates local artwork blobs per logged-in user and reloads from IndexedDB on init', async () => {
    const dangerSpy = vi.spyOn(toastManager, 'danger');

    expect(artwork.avatar('作者甲')).toBe('');
    expect(artwork.cover('clip-1')).toBe('');

    const rejectedAnonymous = await artwork.setAvatarBlob(
      '作者甲',
      new File(['abc'], 'avatar.png', { type: 'image/png' }),
    );
    expect(rejectedAnonymous).toBe(false);
    expect(dangerSpy).toHaveBeenCalledWith('请先登录后再设置自定义图片');

    signInUser('user-alpha');
    artwork.init();

    const alphaAvatar = new File([new Uint8Array([1, 2, 3, 4])], 'alpha.png', { type: 'image/png' });
    const alphaCover = new File([new Uint8Array([5, 6, 7, 8])], 'cover.webp', { type: 'image/webp' });
    expect(await artwork.setAvatarBlob('作者甲', alphaAvatar)).toBe(true);
    expect(await artwork.setCoverBlob('clip-1', alphaCover)).toBe(true);

    const alphaAvatarUrl = artwork.avatar('作者甲');
    const alphaCoverUrl = artwork.cover('clip-1');
    expect(alphaAvatarUrl.startsWith('blob:')).toBe(true);
    expect(alphaCoverUrl.startsWith('blob:')).toBe(true);

    signInUser('user-beta');
    expect(artwork.avatar('作者甲')).toBe('');
    expect(artwork.cover('clip-1')).toBe('');

    const betaAvatar = new File([new Uint8Array([9, 10, 11])], 'beta.jpg', { type: 'image/jpeg' });
    expect(await artwork.setAvatarBlob('作者甲', betaAvatar)).toBe(true);
    expect(artwork.avatar('作者甲').startsWith('blob:')).toBe(true);

    artwork.destroy();
    signInUser('user-alpha');
    artwork.init();

    await expect.poll(() => artwork.avatar('作者甲')).not.toBe('');
    await expect.poll(() => artwork.cover('clip-1')).not.toBe('');

    const storedCover = await readStoredRecord('user-alpha\u0000cover\u0000clip-1');
    expect(storedCover).toBeDefined();
    expect(storedCover?.size).toBe(alphaCover.size);
    expect(storedCover?.mimeType).toBe('image/webp');
    expect(new Uint8Array(await storedCover!.blob.arrayBuffer())).toEqual(new Uint8Array([5, 6, 7, 8]));

    eventManager.emit('AuthLogout');
    expect(artwork.avatar('作者甲')).toBe('');
    expect(artwork.cover('clip-1')).toBe('');

    signInUser('user-alpha');
    await expect.poll(() => artwork.avatar('作者甲')).not.toBe('');
    await expect.poll(() => artwork.cover('clip-1')).not.toBe('');

    artwork.destroy();
    queryClient.removeQueries({ queryKey: getMyUserQuery().queryKey });
    queryClient.removeQueries({ queryKey: getMyPreferencesQuery().queryKey });
    artwork.init();
    expect(artwork.avatar('作者甲')).toBe('');

    signInUser('user-alpha');
    await expect.poll(() => artwork.avatar('作者甲')).not.toBe('');
    await expect.poll(() => artwork.cover('clip-1')).not.toBe('');
  });

  test('validates file format and size and notifies on invalid files', async () => {
    signInUser('user-validate');
    artwork.init();
    const dangerSpy = vi.spyOn(toastManager, 'danger');

    const emptyFile = new File([], 'empty.png', { type: 'image/png' });
    expect(await artwork.setAvatarBlob('作者', emptyFile)).toBe(false);
    expect(artwork.error).toContain('为空');
    expect(dangerSpy).toHaveBeenCalledTimes(1);

    const badMimeFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    expect(await artwork.setCoverBlob('clip-bad', badMimeFile)).toBe(false);
    expect(artwork.error).toContain('不支持的图片格式');

    const svgFile = new File(['<svg></svg>'], 'icon.svg', { type: 'image/svg+xml' });
    expect(await artwork.setAvatarBlob('作者', svgFile)).toBe(false);
    expect(artwork.error).toContain('不支持的图片格式');

    const oversizedBlob = new Blob([new Uint8Array(ARTWORK_MAX_BYTES + 1)], { type: 'image/png' });
    expect(await artwork.setCoverBlob('clip-big', oversizedBlob)).toBe(false);
    expect(artwork.error).toContain('10 MB');

    const extFallbackFile = new File([new Uint8Array([1, 2, 3])], 'photo.avif', { type: '' });
    expect(await artwork.setCoverBlob('clip-avif', extFallbackFile)).toBe(true);
    expect(artwork.cover('clip-avif').startsWith('blob:')).toBe(true);
  });

  test('revokes previous objectURLs when replacing, clearing, or logging out', async () => {
    signInUser('user-revoke');
    artwork.init();
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL');

    const first = new File([new Uint8Array([1, 2])], 'first.png', { type: 'image/png' });
    const second = new File([new Uint8Array([3, 4])], 'second.png', { type: 'image/png' });
    const coverFile = new File([new Uint8Array([5, 6])], 'cover.png', { type: 'image/png' });

    await artwork.setAvatarBlob('UP主', first);
    const firstUrl = artwork.avatar('UP主');
    expect(firstUrl.startsWith('blob:')).toBe(true);

    await artwork.setAvatarBlob('UP主', second);
    const secondUrl = artwork.avatar('UP主');
    expect(secondUrl).not.toBe(firstUrl);
    expect(revokeSpy).toHaveBeenCalledWith(firstUrl);

    await artwork.setCoverBlob('clip-r', coverFile);
    const coverUrl = artwork.cover('clip-r');
    await artwork.clearCover('clip-r');
    expect(artwork.cover('clip-r')).toBe('');
    expect(revokeSpy).toHaveBeenCalledWith(coverUrl);

    eventManager.emit('AuthLogout');
    expect(revokeSpy).toHaveBeenCalledWith(secondUrl);
    expect(artwork.avatar('UP主')).toBe('');
  });

  test('opens file picker on editAvatar and captures frame on captureCover', async () => {
    signInUser('user-picker');
    artwork.init();

    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});

    artwork.editAvatar('作者选图');
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const pickerInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(pickerInput).not.toBeNull();
    expect(pickerInput?.accept).toContain('image/png');

    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([7, 8, 9])], 'picked-avatar.png', { type: 'image/png' }));
    Object.defineProperty(pickerInput!, 'files', { value: transfer.files, configurable: true });
    pickerInput!.dispatchEvent(new Event('change'));

    await expect.poll(() => artwork.avatar('作者选图')).not.toBe('');
    expect(document.querySelector('input[type="file"]')).toBeNull();

    const unreadyVideo = document.createElement('video');
    expect(await artwork.captureCover('clip-unready', unreadyVideo)).toBe(false);
    expect(artwork.error).toContain('尚未就绪');

    const sourceCanvas = document.createElement('canvas');
    sourceCanvas.width = 16;
    sourceCanvas.height = 9;
    const sourceContext = sourceCanvas.getContext('2d');
    sourceContext?.fillRect(0, 0, 16, 9);

    const loadedImage = new Image();
    await new Promise<void>((resolve, reject) => {
      loadedImage.addEventListener('load', () => resolve(), { once: true });
      loadedImage.addEventListener('error', () => reject(new Error('failed to load test image')), { once: true });
      loadedImage.src = sourceCanvas.toDataURL('image/png');
    });

    expect(await artwork.captureCover('clip-captured', loadedImage)).toBe(true);
    expect(artwork.cover('clip-captured').startsWith('blob:')).toBe(true);

    const storedCaptured = await readStoredRecord('user-picker\u0000cover\u0000clip-captured');
    expect(storedCaptured).toBeDefined();
    expect(storedCaptured!.size).toBeGreaterThan(0);
  });
});
