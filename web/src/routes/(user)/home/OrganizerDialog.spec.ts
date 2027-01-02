import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getMyPreferencesQuery, getMyUserQuery } from '#lib/queries/user.query.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import OrganizerDialog from './OrganizerDialog.svelte';
import { folders } from './folders.svelte.ts';
import { HubModel, type Clip } from './model.svelte.ts';
import { organizer } from './organizer.svelte.ts';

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

function makeClip(id: string, title: string, author: string): Clip {
  const asset = factory.asset({
    id,
    originalFileName: `${id}.mp4`,
    originalPath: `/videohub/douyin/${id}.mp4`,
  });
  return {
    id,
    source: 'douyin',
    title,
    author,
    tags: [],
    duration: 45,
    cover: '',
    url: `/api/assets/${id}/original`,
    asset,
  };
}

describe('OrganizerDialog', () => {
  beforeEach(() => {
    resetSession();
    signInUser('dialog-user');
  });

  afterEach(async () => {
    resetSession();
    await page.viewport(1280, 720);
  });

  test('supports creating an author, selecting an existing author, and clearing custom author', async () => {
    const hub = new HubModel();
    const c1 = makeClip('c1', '视频一', '原作者甲');
    const c2 = makeClip('c2', '视频二', '已有作者乙');
    hub.clips = [c1, c2];

    await render(OrganizerDialog, { hub });

    organizer.open([c1], 'author');
    await expect.element(page.getByRole('dialog')).toBeVisible();

    await page.getByLabelText('新作者名称').fill('全新作者丙');
    await page.getByRole('button', { name: '新建' }).click();
    await page.getByRole('button', { name: '确定' }).click();

    expect(organizer.isOpen).toBe(false);
    expect(organizer.author('c1')).toBe('全新作者丙');
    expect(hub.clips.find((clip) => clip.id === 'c1')?.author).toBe('全新作者丙');

    organizer.open([c1], 'author');
    await expect.element(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('radio', { name: /已有作者乙/ }).click();
    await page.getByRole('button', { name: '确定' }).click();

    expect(organizer.author('c1')).toBe('已有作者乙');
    expect(hub.clips.find((clip) => clip.id === 'c1')?.author).toBe('已有作者乙');

    organizer.open([c1], 'author');
    await expect.element(page.getByRole('button', { name: '清除自定义作者' })).toBeEnabled();
    await page.getByRole('button', { name: '清除自定义作者' }).click();

    expect(organizer.isOpen).toBe(false);
    expect(organizer.author('c1')).toBe('');
    expect(hub.clips.find((clip) => clip.id === 'c1')?.author).toBe('原作者甲');
  });

  test('supports single and batch removal to trash without deleting files and allows restore', async () => {
    const hub = new HubModel();
    const c1 = makeClip('r1', '风景短片', '作者A');
    const c2 = makeClip('r2', '美食制作', '作者B');
    const c3 = makeClip('r3', '城市夜景', '作者C');
    hub.clips = [c1, c2, c3];

    await render(OrganizerDialog, { hub });

    organizer.open([c1], 'remove');
    await expect.element(page.getByRole('alertdialog')).toBeVisible();
    await expect.element(page.getByText(/不会删除服务器或磁盘中的原始文件/)).toBeVisible();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    expect(organizer.hidden('r1')).toBe(false);

    organizer.open([c1], 'remove');
    await page.getByRole('button', { name: '确认移除' }).click();
    expect(organizer.hidden('r1')).toBe(true);
    expect(organizer.title('r1')).toBe('风景短片');
    expect(hub.clips.map((clip) => clip.id)).toEqual(['r2', 'r3']);

    organizer.open([c2, c3], 'remove');
    await expect.element(page.getByRole('alertdialog')).toBeVisible();
    await page.getByRole('button', { name: '确认移除' }).click();

    expect(organizer.removed).toEqual(['r2', 'r3', 'r1']);
    expect(organizer.title('r2')).toBe('美食制作');
    expect(organizer.title('r3')).toBe('城市夜景');
    expect(hub.clips).toEqual([]);

    organizer.restore(['r1', 'r2']);
    expect(hub.clips.map((clip) => clip.id)).toEqual(['r1', 'r2']);
  });

  test('reuses folders store to create albums, add to multiple albums, and remove from specific album', async () => {
    const hub = new HubModel();
    const c1 = makeClip('a1', '旅行一', '作者A');
    const c2 = makeClip('a2', '旅行二', '作者B');
    hub.clips = [c1, c2];

    const albumAId = folders.create('收藏夹甲');
    const albumBId = folders.create('收藏夹乙');
    folders.add(albumAId, ['a1']);

    await render(OrganizerDialog, { hub });

    organizer.open([c1], 'album');
    await expect.element(page.getByRole('dialog')).toBeVisible();
    await expect.element(page.getByRole('checkbox', { name: /收藏夹甲/ })).toHaveAttribute('aria-checked', 'true');
    await expect.element(page.getByRole('checkbox', { name: /收藏夹乙/ })).toHaveAttribute('aria-checked', 'false');

    await page.getByRole('checkbox', { name: /收藏夹乙/ }).click();
    await page.getByLabelText('新收藏夹名称').fill('新建收藏夹丙');
    await page.getByRole('button', { name: '新建' }).click();
    await page.getByRole('button', { name: '确定' }).click();

    expect(organizer.isOpen).toBe(false);
    const albumC = folders.items.find((item) => item.name === '新建收藏夹丙');
    expect(albumC).toBeDefined();
    expect(folders.items.find((item) => item.id === albumAId)?.ids).toContain('a1');
    expect(folders.items.find((item) => item.id === albumBId)?.ids).toContain('a1');
    expect(albumC?.ids).toContain('a1');

    organizer.open([c1], 'album');
    await page.getByRole('checkbox', { name: /收藏夹甲/ }).click();
    await page.getByRole('button', { name: '确定' }).click();

    expect(folders.items.find((item) => item.id === albumAId)?.ids).not.toContain('a1');
    expect(folders.items.find((item) => item.id === albumBId)?.ids).toContain('a1');
    expect(folders.items.find((item) => item.id === albumC?.id)?.ids).toContain('a1');

    organizer.open([c1, c2], 'album');
    await expect.element(page.getByRole('checkbox', { name: /收藏夹乙/ })).toHaveAttribute('aria-checked', 'mixed');
    await page.getByRole('checkbox', { name: /收藏夹甲/ }).click();
    await page.getByRole('button', { name: '确定' }).click();

    expect(folders.items.find((item) => item.id === albumAId)?.ids).toEqual(['a1', 'a2']);
    expect(folders.items.find((item) => item.id === albumBId)?.ids).toEqual(['a1']);
  });

  test('selects the default and a custom folder in the same dialog', async () => {
    const hub = new HubModel();
    const clip = makeClip('dual', '旅途', '作者');
    clip.asset.isFavorite = false;
    hub.clips = [clip];
    const save = vi.spyOn(hub, 'setSaved').mockImplementation(async (target, value) => {
      target.asset.isFavorite = value;
    });
    const id = folders.create('途中');
    await render(OrganizerDialog, { hub });
    organizer.open([hub.clips[0]], 'album');
    await page.getByRole('checkbox', { name: /默认收藏夹/ }).click();
    await page.getByRole('checkbox', { name: /途中/ }).click();
    await page.getByRole('button', { name: '确定' }).click();
    expect(save).toHaveBeenCalledOnce();
    expect(folders.items.find((folder) => folder.id === id)?.ids).toContain('dual');
    hub.destroy();
  });

  test('renders cleanly on mobile viewport and closes on Escape', async () => {
    await page.viewport(375, 812);
    const hub = new HubModel();
    const c1 = makeClip('m1', '手机端测试视频', '作者M');
    hub.clips = [c1];

    await render(OrganizerDialog, { hub });

    organizer.open([c1], 'author');
    const dialog = page.getByRole('dialog');
    await expect.element(dialog).toBeVisible();

    const box = dialog.element().getBoundingClientRect();
    expect(box.width).toBeLessThanOrEqual(375);

    await userEvent.keyboard('{Escape}');
    expect(organizer.isOpen).toBe(false);
    await expect.element(dialog).not.toBeInTheDocument();
  });
});
