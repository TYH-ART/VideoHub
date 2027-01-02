import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getMyPreferencesQuery, getMyUserQuery } from '#lib/queries/user.query.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { afterEach, beforeEach, describe, expect } from 'vitest';
import type { Clip } from './model.svelte.ts';
import { ORGANIZER_STORAGE_PREFIX, organizer } from './organizer.svelte.ts';

function resetSession() {
  queryClient.removeQueries({ queryKey: getMyUserQuery().queryKey });
  queryClient.removeQueries({ queryKey: getMyPreferencesQuery().queryKey });
  organizer.close();
  localStorage.clear();
}

function signInUser(id: string) {
  authManager.setUser(factory.user({ id }));
  authManager.setPreferences(factory.preferences());
}

function makeClip(id: string, overrides: Partial<Clip> = {}): Clip {
  const asset = factory.asset({
    id,
    originalFileName: `${id}.mp4`,
    originalPath: `/videohub/douyin/${id}.mp4`,
  });
  return {
    id,
    source: 'douyin',
    title: `作品 ${id}`,
    author: '原作者',
    tags: [],
    duration: 30,
    cover: '',
    url: `/api/assets/${id}/original`,
    asset,
    ...overrides,
  };
}

describe('organizer store', () => {
  beforeEach(() => {
    resetSession();
  });

  afterEach(() => {
    resetSession();
  });

  test('isolates organizer state per user and clears active state on logout', () => {
    signInUser('user-alpha');
    const clipA = makeClip('clip-a', { title: '甲的视频' });
    organizer.setAuthor([clipA.id], '自定义作者甲');
    organizer.remove([clipA]);

    expect(organizer.author(clipA.id)).toBe('自定义作者甲');
    expect(organizer.hidden(clipA.id)).toBe(true);
    expect(organizer.title(clipA.id)).toBe('甲的视频');
    expect(organizer.removed).toEqual([clipA.id]);

    const storedAlpha = localStorage.getItem(`${ORGANIZER_STORAGE_PREFIX}user-alpha`);
    expect(storedAlpha).not.toBeNull();
    expect(JSON.parse(storedAlpha!)).toEqual({
      authors: { 'clip-a': '自定义作者甲' },
      removed: ['clip-a'],
      titles: { 'clip-a': '甲的视频' },
    });

    signInUser('user-beta');
    expect(organizer.author(clipA.id)).toBe('');
    expect(organizer.hidden(clipA.id)).toBe(false);
    expect(organizer.title(clipA.id)).toBe('');
    expect(organizer.removed).toEqual([]);

    const clipB = makeClip('clip-b', { title: '乙的视频' });
    organizer.setAuthor([clipB.id], '自定义作者乙');
    expect(organizer.author(clipB.id)).toBe('自定义作者乙');

    signInUser('user-alpha');
    expect(organizer.author(clipA.id)).toBe('自定义作者甲');
    expect(organizer.hidden(clipA.id)).toBe(true);
    expect(organizer.author(clipB.id)).toBe('');

    organizer.open([clipA], 'author');
    expect(organizer.isOpen).toBe(true);

    eventManager.emit('AuthLogout');
    expect(organizer.isOpen).toBe(false);
    expect(organizer.author(clipA.id)).toBe('');
    expect(organizer.hidden(clipA.id)).toBe(false);
    expect(organizer.title(clipA.id)).toBe('');
    expect(organizer.removed).toEqual([]);

    organizer.setAuthor([clipB.id], '登出后不应写入');
    organizer.remove([clipB]);
    expect(organizer.hidden(clipB.id)).toBe(false);
    expect(JSON.parse(localStorage.getItem(`${ORGANIZER_STORAGE_PREFIX}user-alpha`)!)).toEqual({
      authors: { 'clip-a': '自定义作者甲' },
      removed: ['clip-a'],
      titles: { 'clip-a': '甲的视频' },
    });

    signInUser('user-alpha');
    expect(organizer.hidden(clipA.id)).toBe(true);
    expect(organizer.author(clipA.id)).toBe('自定义作者甲');
  });

  test('supports setting, batch updating, and clearing custom authors', () => {
    signInUser('user-authors');

    organizer.setAuthor(['c1', 'c2', 'c1'], '  新作者A  ');
    expect(organizer.author('c1')).toBe('新作者A');
    expect(organizer.author('c2')).toBe('新作者A');
    expect(organizer.customAuthors).toEqual(['新作者A']);

    organizer.setAuthor(['c2'], '新作者B');
    expect(organizer.author('c2')).toBe('新作者B');
    expect(organizer.customAuthors).toEqual(['新作者A', '新作者B']);

    organizer.clearAuthor(['c1']);
    expect(organizer.author('c1')).toBe('');
    expect(organizer.author('c2')).toBe('新作者B');

    organizer.setAuthor(['c2'], '   ');
    expect(organizer.author('c2')).toBe('');
    expect(organizer.customAuthors).toEqual([]);
  });

  test('supports single and batch removal, title fallback, and restore', () => {
    signInUser('user-trash');

    const c1 = makeClip('c1', { title: '海边日落' });
    const c2 = makeClip('c2', {
      title: '   ',
      asset: factory.asset({ id: 'c2', originalFileName: 'sunset-fallback.mp4' }),
    });
    const c3 = makeClip('c3', { title: '雪山延时' });

    organizer.remove([c1]);
    organizer.remove([c2, c3]);

    expect(organizer.hidden('c1')).toBe(true);
    expect(organizer.hidden('c2')).toBe(true);
    expect(organizer.hidden('c3')).toBe(true);
    expect(organizer.removed).toEqual(['c2', 'c3', 'c1']);
    expect(organizer.title('c1')).toBe('海边日落');
    expect(organizer.title('c2')).toBe('sunset-fallback.mp4');
    expect(organizer.title('c3')).toBe('雪山延时');

    organizer.restore(['c2']);
    expect(organizer.hidden('c2')).toBe(false);
    expect(organizer.title('c2')).toBe('');
    expect(organizer.removed).toEqual(['c3', 'c1']);

    organizer.restore(['c1', 'c3']);
    expect(organizer.removed).toEqual([]);
    expect(organizer.hidden('c1')).toBe(false);
    expect(organizer.hidden('c3')).toBe(false);
    expect(organizer.title('c1')).toBe('');
    expect(organizer.title('c3')).toBe('');
  });

  test('manages dialog open and close state with clip deduplication', () => {
    const c1 = makeClip('c1');
    const c2 = makeClip('c2');

    organizer.open([], 'remove');
    expect(organizer.isOpen).toBe(false);

    organizer.open([c1, c2, c1], 'album');
    expect(organizer.isOpen).toBe(true);
    expect(organizer.action).toBe('album');
    expect(organizer.clips.map((clip) => clip.id)).toEqual(['c1', 'c2']);

    organizer.close();
    expect(organizer.isOpen).toBe(false);
    expect(organizer.clips).toEqual([]);
  });

  test('recovers safely from malformed storage and syncs across storage events', () => {
    localStorage.setItem(`${ORGANIZER_STORAGE_PREFIX}user-corrupt`, '{not-json');
    signInUser('user-corrupt');
    expect(organizer.removed).toEqual([]);
    expect(organizer.author('any')).toBe('');

    const syncedPayload = {
      authors: { 'c-sync': '同步作者' },
      removed: ['c-hidden'],
      titles: { 'c-hidden': '同步隐藏作品' },
    };
    localStorage.setItem(`${ORGANIZER_STORAGE_PREFIX}user-corrupt`, JSON.stringify(syncedPayload));
    globalThis.dispatchEvent(
      new StorageEvent('storage', {
        key: `${ORGANIZER_STORAGE_PREFIX}user-corrupt`,
        newValue: JSON.stringify(syncedPayload),
      }),
    );

    expect(organizer.author('c-sync')).toBe('同步作者');
    expect(organizer.hidden('c-hidden')).toBe(true);
    expect(organizer.title('c-hidden')).toBe('同步隐藏作品');
  });
});
