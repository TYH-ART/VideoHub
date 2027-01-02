import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum } from '@immich/sdk';
import { expect } from 'vitest';
import {
  DEFAULT_AVATAR_MODE,
  DEFAULT_DISPLAY_DENSITY,
  DISPLAY_STORAGE_PREFIX,
  MAX_DISPLAY_DENSITY,
  MIN_DISPLAY_DENSITY,
  clampDensity,
  display,
} from './display.svelte.ts';
import type { AssetVideoHubMetadata, Clip } from './model.svelte.ts';

function makeClip(overrides?: {
  videohub?: AssetVideoHubMetadata | null;
  fileCreatedAt?: string;
  fileModifiedAt?: string;
  createdAt?: string;
  dateTimeOriginal?: string | null;
}): Clip {
  const asset = factory.asset({
    id: 'clip-1',
    type: AssetTypeEnum.Video,
    fileCreatedAt: overrides?.fileCreatedAt ?? '2025-01-10T00:00:00.000Z',
    fileModifiedAt: overrides?.fileModifiedAt ?? '2025-05-20T12:00:00.000Z',
    createdAt: overrides?.createdAt ?? '2025-01-10T00:00:00.000Z',
    exifInfo: {
      dateTimeOriginal: overrides?.dateTimeOriginal ?? '2025-02-01T00:00:00.000Z',
    },
  }) as Clip['asset'] & { videohub?: AssetVideoHubMetadata | null };

  if (overrides && 'videohub' in overrides) {
    asset.videohub = overrides.videohub;
  }

  return {
    id: asset.id,
    source: 'douyin',
    title: '测试视频',
    author: '测试作者',
    tags: [],
    duration: 30,
    cover: '',
    url: '',
    asset,
  };
}

test('provides default density, avatarMode, linkage booleans, card toggles, columns, and batch size', () => {
  localStorage.clear();
  display.reset();

  expect(display.density).toBe(DEFAULT_DISPLAY_DENSITY);
  expect(display.density).toBe(1.5);
  expect(display.avatarMode).toBe(DEFAULT_AVATAR_MODE);
  expect(display.avatarMode).toBe('images');
  expect(display.navMode).toBe('stacked');
  expect(display.cleanStart).toBe(false);
  expect(display.confirmRemove).toBe(true);
  expect(display.date).toBe(true);
  expect(display.author).toBe(true);
  expect(display.duration).toBe(true);
  expect(display.progress).toBe(true);
  expect(display.batch).toBe(72);
  expect(display.columns(4)).toBe(6);
  expect(display.columns(5)).toBe(8);
  expect(display.columns(2)).toBe(3);
  expect(display.columns(0)).toBe(1);
});

test('clamps density within 0.75~2 and computes columns and batch dynamically', () => {
  localStorage.clear();
  display.reset();

  expect(clampDensity(0.2)).toBe(MIN_DISPLAY_DENSITY);
  expect(clampDensity(3.5)).toBe(MAX_DISPLAY_DENSITY);
  expect(clampDensity(Number.NaN)).toBe(DEFAULT_DISPLAY_DENSITY);

  display.setDensity(0.5);
  expect(display.density).toBe(0.75);
  expect(display.columns(4)).toBe(3);
  expect(display.batch).toBe(36);

  display.setDensity(1);
  expect(display.density).toBe(1);
  expect(display.columns(4)).toBe(4);
  expect(display.batch).toBe(48);

  display.setDensity(3);
  expect(display.density).toBe(2);
  expect(display.columns(4)).toBe(8);
  expect(display.batch).toBe(96);

  display.reset();
});

test('persists display settings including avatarMode, cleanStart, and confirmRemove per account', async ({
  data,
}) => {
  localStorage.clear();
  await authManager.load();

  const userA = { ...data.user, id: 'user-display-a' };
  const userB = { ...data.user, id: 'user-display-b' };

  authManager.setUser(userA);
  display.setDensity(1);
  display.setAvatarMode('all');
  display.setNavMode('icon');
  display.setField('cleanStart', true);
  display.setField('confirmRemove', false);
  display.setField('date', false);
  display.setField('author', false);
  display.toggle('duration');

  expect(display.density).toBe(1);
  expect(display.avatarMode).toBe('all');
  expect(display.navMode).toBe('icon');
  expect(display.cleanStart).toBe(true);
  expect(display.confirmRemove).toBe(false);
  expect(display.date).toBe(false);
  expect(display.author).toBe(false);
  expect(display.duration).toBe(false);
  expect(display.progress).toBe(true);
  expect(localStorage.getItem(`${DISPLAY_STORAGE_PREFIX}user-display-a`)).toContain('"avatarMode":"all"');

  authManager.setUser(userB);
  expect(display.density).toBe(1.5);
  expect(display.avatarMode).toBe('images');
  expect(display.navMode).toBe('stacked');
  expect(display.cleanStart).toBe(false);
  expect(display.confirmRemove).toBe(true);
  expect(display.date).toBe(true);
  expect(display.author).toBe(true);
  expect(display.duration).toBe(true);
  expect(display.progress).toBe(true);

  display.setDensity(2);
  display.setAvatarMode('none');
  display.setField('progress', false);

  authManager.setUser(userA);
  expect(display.density).toBe(1);
  expect(display.avatarMode).toBe('all');
  expect(display.navMode).toBe('icon');
  expect(display.cleanStart).toBe(true);
  expect(display.confirmRemove).toBe(false);
  expect(display.date).toBe(false);
  expect(display.author).toBe(false);
  expect(display.duration).toBe(false);
  expect(display.progress).toBe(true);

  display.reset();
  expect(display.density).toBe(1.5);
  expect(display.avatarMode).toBe('images');
  expect(display.navMode).toBe('stacked');
  expect(display.cleanStart).toBe(false);
  expect(display.confirmRemove).toBe(true);

  eventManager.emit('AuthLogout');
  expect(display.density).toBe(1.5);
  expect(display.avatarMode).toBe('images');
  expect(display.navMode).toBe('stacked');

  localStorage.clear();
});

test('sanitizes invalid avatarMode in localStorage back to images', () => {
  localStorage.clear();
  localStorage.setItem(
    `${DISPLAY_STORAGE_PREFIX}anonymous`,
    JSON.stringify({ density: 1.25, avatarMode: 'invalid-mode', cleanStart: 'yes' }),
  );
  display.syncUser();

  expect(display.density).toBe(1.25);
  expect(display.avatarMode).toBe('images');
  expect(display.navMode).toBe('stacked');
  expect(display.cleanStart).toBe(false);
  expect(display.confirmRemove).toBe(true);

  localStorage.clear();
  display.reset();
});

test('reads published date strictly from asset.videohub.published and never falls back to mtime', () => {
  const withIso = makeClip({ videohub: { published: '2026-02-01T00:00:00.000Z' } });
  expect(display.published(withIso)).toBe('2026-02-01');

  const withDateOnly = makeClip({ videohub: { published: '2026-03-15' } });
  expect(display.published(withDateOnly)).toBe('2026-03-15');

  const withoutPublished = makeClip({
    videohub: { published: '' },
    fileModifiedAt: '2026-06-01T10:00:00.000Z',
    fileCreatedAt: '2026-06-01T10:00:00.000Z',
    dateTimeOriginal: '2026-06-01T10:00:00.000Z',
  });
  expect(display.published(withoutPublished)).toBe('');

  const withoutVideoHub = makeClip({
    fileModifiedAt: '2026-06-01T10:00:00.000Z',
  });
  expect(display.published(withoutVideoHub)).toBe('');

  const withInvalidDate = makeClip({ videohub: { published: '2026-02-30' } });
  expect(display.published(withInvalidDate)).toBe('');
});
