import { factory } from '#test/unit/factories.ts';
import type { AssetResponseDto } from '@immich/sdk';
import { tick } from 'svelte';
import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import HeroShelf from './HeroShelf.svelte';
import { display } from './display.svelte.ts';
import { planDouyin } from './douyin-plan.ts';
import { folderAuthor, saveRules } from './folder-rules.svelte.ts';
import { HERO_HISTORY_STORAGE_KEY, readHeroHistory } from './hero-ranking.ts';
import { HubModel } from './model.svelte.ts';

test('deduplicates across the library and input without losing integer precision', () => {
  const a = '7211111111111111111',
    b = '7211111111111111112';
  expect(
    planDouyin(
      [a, b, 'https://www.douyin.com/video/' + b + '?foo=bar', 'https://v.douyin.com/foo'].join('\n'),
      new Set([a]),
    ),
  ).toEqual({ existing: [a], missing: [b], repeated: 1, invalid: ['https://v.douyin.com/foo'] });
});
test('matches full directories, prioritizes nested rules and restores original attribution', () => {
  const ownerId = 'folder-test';
  const asset = { ownerId, originalPath: '/videohub/bilibili/录屏/一月/1.mp4' } as AssetResponseDto;
  saveRules(ownerId, { 'bilibili/录屏': '甲', 'bilibili/录屏/一月': '乙' });
  expect(folderAuthor(asset)).toBe('乙');
  expect(folderAuthor({ ...asset, originalPath: '/videohub/bilibili/录屏副本/1.mp4' })).toBe('');
  expect(folderAuthor({ ...asset, ownerId: 'another' })).toBe('');
  saveRules(ownerId, { 'bilibili/录屏': '甲' });
  expect(folderAuthor(asset)).toBe('甲');
  saveRules(ownerId, {});
  expect(folderAuthor(asset)).toBe('');
});

test('keeps a stable hero while recording progress and rotates on refresh', async () => {
  const hub = new HubModel();
  hub.clips = ['first', 'second', 'third'].map((id) => ({
    id,
    source: 'other',
    title: id,
    author: '作者',
    tags: [],
    duration: 100,
    cover: '',
    url: '',
    asset: factory.asset({ id, originalPath: '/videohub/test/' + id + '.mp4' }),
  }));
  const key = HERO_HISTORY_STORAGE_KEY;
  const leadId = () => readHeroHistory(sessionStorage)[0]?.clipId;
  const view = await render(HeroShelf, { hub });
  await tick();
  const first = leadId();
  expect(first).toBeTruthy();
  hub.record(
    hub.clips.find((c) => c.id === first)!,
    10,
    100,
  );
  await tick();
  expect(leadId()).toBe(first);
  await view.unmount();
  const refreshed = await render(HeroShelf, { hub });
  await tick();
  expect(leadId()).not.toBe(first);
  await refreshed.unmount();
  const shuffle = display.shuffleHome;
  try {
    display.setField('shuffleHome', false);
    const fixed = await render(HeroShelf, { hub });
    await tick();
    const beforeRefresh = leadId();
    await fixed.unmount();
    hub.homeRevision++;
    await render(HeroShelf, { hub });
    await tick();
    expect(leadId()).not.toBe(beforeRefresh);
  } finally {
    display.setField('shuffleHome', shuffle);
  }
  sessionStorage.removeItem(key);
  hub.destroy();
});
