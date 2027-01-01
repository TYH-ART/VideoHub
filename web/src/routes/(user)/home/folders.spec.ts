import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getMyPreferencesQuery, getMyUserQuery } from '#lib/queries/user.query.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { FOLDERS_STORAGE_PREFIX, folders } from './folders.svelte.ts';

function resetSession() {
  queryClient.removeQueries({ queryKey: getMyUserQuery().queryKey });
  queryClient.removeQueries({ queryKey: getMyPreferencesQuery().queryKey });
  localStorage.clear();
}

function signInUser(id: string) {
  authManager.setUser(factory.user({ id }));
  authManager.setPreferences(factory.preferences());
}

describe('folders store', () => {
  beforeEach(() => {
    resetSession();
  });

  afterEach(() => {
    resetSession();
  });

  test('isolates folders per authManager user and clears data on logout for privacy', () => {
    expect(folders.items).toEqual([]);
    expect(folders.create('未登录分组')).toBe('');
    expect(localStorage.length).toBe(0);

    signInUser('user-alpha');
    const alphaFolderId = folders.create('Alpha 精选');
    expect(alphaFolderId).not.toBe('');
    folders.add(alphaFolderId, ['clip-1']);
    folders.add(alphaFolderId, ['clip-2']);
    expect(folders.items).toEqual([{ id: alphaFolderId, name: 'Alpha 精选', ids: ['clip-2', 'clip-1'] }]);

    const storedAlpha = localStorage.getItem(`${FOLDERS_STORAGE_PREFIX}user-alpha`);
    expect(storedAlpha).not.toBeNull();
    expect(JSON.parse(storedAlpha!)).toEqual([{ id: alphaFolderId, name: 'Alpha 精选', ids: ['clip-2', 'clip-1'] }]);

    signInUser('user-beta');
    expect(folders.items).toEqual([]);

    const betaFolderId = folders.create('Beta 收藏');
    folders.add(betaFolderId, ['clip-9']);
    expect(folders.items).toEqual([{ id: betaFolderId, name: 'Beta 收藏', ids: ['clip-9'] }]);

    signInUser('user-alpha');
    expect(folders.items).toEqual([{ id: alphaFolderId, name: 'Alpha 精选', ids: ['clip-2', 'clip-1'] }]);

    eventManager.emit('AuthLogout');
    expect(folders.items).toEqual([]);
    expect(folders.create('登出后不应写入')).toBe('');
    expect(JSON.parse(localStorage.getItem(`${FOLDERS_STORAGE_PREFIX}user-alpha`)!)).toEqual([
      { id: alphaFolderId, name: 'Alpha 精选', ids: ['clip-2', 'clip-1'] },
    ]);
  });

  test('supports create, rename, add with newest-first deduplication, drop, and remove', () => {
    signInUser('user-ops');

    expect(folders.create('   ')).toBe('');

    const idA = folders.create('  旅行日记  ');
    const idB = folders.create('科技评测');
    expect(idA).not.toBe('');
    expect(idB).not.toBe('');
    expect(idA).not.toBe(idB);
    expect(folders.items.map((item) => item.name)).toEqual(['科技评测', '旅行日记']);

    folders.add(idA, ['clip-1']);
    folders.add(idA, ['clip-2']);
    folders.add(idA, ['clip-3']);
    expect(folders.items.find((item) => item.id === idA)?.ids).toEqual(['clip-3', 'clip-2', 'clip-1']);

    folders.add(idA, ['clip-1', 'clip-4']);
    expect(folders.items.find((item) => item.id === idA)?.ids).toEqual(['clip-1', 'clip-4', 'clip-3', 'clip-2']);

    folders.drop(idA, ['clip-4', 'clip-missing']);
    expect(folders.items.find((item) => item.id === idA)?.ids).toEqual(['clip-1', 'clip-3', 'clip-2']);

    folders.rename(idA, '  川西旅拍  ');
    folders.rename(idA, '   ');
    expect(folders.items.find((item) => item.id === idA)?.name).toBe('川西旅拍');

    folders.remove(idB);
    expect(folders.items.map((item) => item.id)).toEqual([idA]);

    const persisted = JSON.parse(localStorage.getItem(`${FOLDERS_STORAGE_PREFIX}user-ops`)!);
    expect(persisted).toEqual([{ id: idA, name: '川西旅拍', ids: ['clip-1', 'clip-3', 'clip-2'] }]);
  });

  test('recovers safely from malformed storage and syncs on storage events', () => {
    localStorage.setItem(`${FOLDERS_STORAGE_PREFIX}user-corrupt`, '{bad-json');

    signInUser('user-corrupt');
    expect(folders.items).toEqual([]);

    const nextState = [{ id: 'f-sync', name: '跨标签同步', ids: ['c-9', 'c-8'] }];
    localStorage.setItem(`${FOLDERS_STORAGE_PREFIX}user-corrupt`, JSON.stringify(nextState));
    globalThis.dispatchEvent(
      new StorageEvent('storage', {
        key: `${FOLDERS_STORAGE_PREFIX}user-corrupt`,
        newValue: JSON.stringify(nextState),
      }),
    );

    expect(folders.items).toEqual(nextState);

    resetSession();
    expect(folders.items).toEqual([]);
  });
});
