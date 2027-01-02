import { factory } from '#test/unit/factories.ts';
import { beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import AuthorMergePanel from './AuthorMergePanel.svelte';
import {
  AUTHOR_ALIAS_STORAGE_PREFIX,
  authorAliases,
  resolveAliasName,
  wouldCreateAliasCycle,
} from './author-aliases.svelte.ts';
import { collectPlatformAuthors } from './authors.svelte.ts';
import { getEffectiveAuthor, matchesClipQuery } from './library-helpers.ts';
import { HubModel, type Clip } from './model.svelte.ts';
import { organizer } from './organizer.svelte.ts';

function makeClip(overrides: Partial<Clip> & { id: string }): Clip {
  const asset = factory.asset({
    id: overrides.id,
    originalPath: `/library/${overrides.source ?? 'bilibili'}/${overrides.author ?? 'author'}/${overrides.id}.mp4`,
    originalFileName: `${overrides.id}.mp4`,
    isFavorite: overrides.asset?.isFavorite ?? false,
  });
  return {
    id: overrides.id,
    source: overrides.source ?? 'bilibili',
    title: overrides.title ?? `Video ${overrides.id}`,
    author: overrides.author ?? '作者甲',
    tags: overrides.tags ?? [],
    duration: overrides.duration ?? 60,
    cover: overrides.cover ?? '',
    url: overrides.url ?? '',
    asset: overrides.asset ?? asset,
  };
}

describe('author-aliases store and HubModel integration', () => {
  beforeEach(() => {
    localStorage.clear();
    authorAliases.resetPlatform('bilibili');
    authorAliases.resetPlatform('douyin');
    authorAliases.resetPlatform('youtube');
    authorAliases.resetPlatform('other');
  });

  it('detects direct and transitive cycles', () => {
    expect(wouldCreateAliasCycle({}, '甲', '甲')).toBe(true);
    expect(wouldCreateAliasCycle({ 甲: '乙' }, '乙', '甲')).toBe(true);
    expect(wouldCreateAliasCycle({ 甲: '乙', 乙: '丙' }, '丙', '甲')).toBe(true);
    expect(wouldCreateAliasCycle({ 甲: '乙' }, '丙', '乙')).toBe(false);
    expect(resolveAliasName({ 甲: '乙', 乙: '丙' }, '甲')).toBe('丙');
  });

  it('merges same-platform authors, persists rules for future imports, and preserves history and favorites', () => {
    const hub = new HubModel();
    const favAsset = factory.asset({ id: 'c1', isFavorite: true });
    const c1 = makeClip({ id: 'c1', source: 'bilibili', author: '旧名A', title: '视频一', asset: favAsset });
    const c2 = makeClip({ id: 'c2', source: 'bilibili', author: '新名B', title: '视频二' });
    const c3 = makeClip({ id: 'c3', source: 'douyin', author: '旧名A', title: '抖音同名' });

    hub.clips = [c1, c2, c3];
    hub.record(c1, 25, 60);

    const result = authorAliases.mergeAuthor('bilibili', '旧名A', '新名B', hub.clips);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.affectedCount).toBe(1);

    expect(hub.clips.find((clip) => clip.id === 'c1')?.author).toBe('新名B');
    expect(hub.clips.find((clip) => clip.id === 'c2')?.author).toBe('新名B');
    expect(hub.clips.find((clip) => clip.id === 'c3')?.author).toBe('旧名A');

    expect(hub.history['c1']?.time).toBe(25);
    expect(hub.clips.find((clip) => clip.id === 'c1')?.asset.isFavorite).toBe(true);

    const biliAuthors = collectPlatformAuthors(hub.clips, 'bilibili');
    expect(biliAuthors).toEqual([expect.objectContaining({ name: '新名B', count: 2 })]);

    const futureClip = makeClip({ id: 'c4', source: 'bilibili', author: '旧名A', title: '后续导入' });
    hub.clips = [c1, c2, c3, futureClip];
    expect(hub.clips.find((clip) => clip.id === 'c4')?.author).toBe('新名B');

    const stored = localStorage.getItem(`${AUTHOR_ALIAS_STORAGE_PREFIX}anonymous`);
    expect(stored).toContain('"旧名A":"新名B"');

    expect(authorAliases.undoMerge(result.record.id)).toBe(true);
    expect(hub.clips.find((clip) => clip.id === 'c1')?.author).toBe('旧名A');
    expect(hub.clips.find((clip) => clip.id === 'c4')?.author).toBe('旧名A');
  });

  it('handles custom authors without organizer.author overwriting merged names and restores on undo', () => {
    const hub = new HubModel();
    const c1 = makeClip({ id: 'custom-1', source: 'bilibili', author: '原始名', title: '自定义作品' });
    const c2 = makeClip({ id: 'normal-2', source: 'bilibili', author: '目标作者', title: '普通作品' });
    organizer.setAuthor(['custom-1'], '自定义旧名');
    hub.clips = [c1, c2];

    const result = authorAliases.mergeAuthor('bilibili', '自定义旧名', '目标作者', hub.clips);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.customAuthorCount).toBe(1);
    expect(organizer.author('custom-1')).toBe('目标作者');

    const resolved = hub.clips.find((clip) => clip.id === 'custom-1')!;
    expect(resolved.author).toBe('目标作者');
    expect(getEffectiveAuthor(resolved, organizer.author(resolved.id))).toBe('目标作者');
    expect(matchesClipQuery(resolved, '目标作者', organizer.author(resolved.id))).toBe(true);
    expect(collectPlatformAuthors(hub.clips, 'bilibili')).toEqual([
      expect.objectContaining({ name: '目标作者', count: 2 }),
    ]);

    expect(authorAliases.undoMerge(result.record.id)).toBe(true);
    expect(organizer.author('custom-1')).toBe('自定义旧名');
    expect(hub.clips.find((clip) => clip.id === 'custom-1')?.author).toBe('自定义旧名');
  });

  it('rejects merging into a cycle', () => {
    const first = authorAliases.mergeAuthor('bilibili', '作者A', '作者B', []);
    expect(first.ok).toBe(true);
    const second = authorAliases.mergeAuthor('bilibili', '作者B', '作者A', []);
    expect(second).toEqual({ ok: false, reason: 'cycle' });
  });
});

describe('AuthorMergePanel component', () => {
  beforeEach(() => {
    localStorage.clear();
    authorAliases.resetPlatform('bilibili');
  });

  it('supports search, preview count, explicit confirmation, and undo', async () => {
    const hub = new HubModel();
    hub.clips = [
      makeClip({ id: 'b1', source: 'bilibili', author: '小号旧名' }),
      makeClip({ id: 'b2', source: 'bilibili', author: '小号旧名' }),
      makeClip({ id: 'b3', source: 'bilibili', author: '主号新名' }),
    ];

    render(AuthorMergePanel, { hub, platform: 'bilibili' });

    const oldSearch = page.getByLabelText('搜索旧作者');
    await userEvent.fill(oldSearch, '小号');
    await userEvent.click(page.getByRole('button', { name: /小号旧名/ }).first());

    const newSearch = page.getByLabelText('搜索目标作者');
    await userEvent.fill(newSearch, '主号');
    await userEvent.click(page.getByRole('button', { name: /主号新名/ }));

    await expect.element(page.getByText(/合并后共 3 作品/)).toBeVisible();
    await expect.element(page.getByText(/预计影响 2 个作品/)).toBeVisible();

    await userEvent.click(page.getByRole('button', { name: '合并作者' }));
    await userEvent.click(page.getByRole('button', { name: /确认合并「小号旧名」→「主号新名」/ }));

    await expect.element(page.getByText(/已将「小号旧名」的 2 个作品合并到「主号新名」/)).toBeVisible();
    expect(collectPlatformAuthors(hub.clips, 'bilibili')).toEqual([
      expect.objectContaining({ name: '主号新名', count: 3 }),
    ]);

    await userEvent.click(page.getByRole('button', { name: '撤销本次合并' }));
    expect(collectPlatformAuthors(hub.clips, 'bilibili')).toHaveLength(2);
  });
});
