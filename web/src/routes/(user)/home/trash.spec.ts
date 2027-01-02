import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum } from '@immich/sdk';
import { expect, vi } from 'vitest';
import { render as renderComponent } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import TrashView from './TrashView.svelte';
import { HubModel, type Clip } from './model.svelte.ts';
import { organizer } from './organizer.svelte.ts';

function makeClip(id: string, title: string, author: string): Clip {
  return {
    id,
    source: 'douyin',
    title,
    author,
    tags: [],
    duration: 45,
    cover: '',
    url: '',
    asset: factory.asset({ id, type: AssetTypeEnum.Video }),
  };
}

test('searches trash items, restores single and all items without physical deletion', async ({ router }) => {
  localStorage.clear();
  await router.goto('/home?view=trash');
  await authManager.load();

  const hub = new HubModel();
  const navigateSpy = vi.spyOn(hub, 'navigate').mockImplementation(() => {});

  const clip1 = makeClip('trash-1', '猫咪日常vlog', '作者甲');
  const clip2 = makeClip('trash-2', '深夜厨房美食', '作者乙');
  const clip3 = makeClip('trash-3', '城市夜景航拍', '作者丙');
  organizer.setAuthor(['trash-1'], '自定义作者甲');
  organizer.remove([clip1, clip2, clip3]);

  renderComponent(TrashView, { hub });

  const trashSection = page.getByRole('region', { name: '回收站' });
  await expect.element(trashSection.getByText('3 项')).toBeVisible();
  await expect.element(trashSection.getByText('猫咪日常vlog')).toBeVisible();
  await expect.element(trashSection.getByText('自定义作者甲')).toBeVisible();
  await expect.element(trashSection.getByText('深夜厨房美食')).toBeVisible();
  await expect.element(trashSection.getByText('城市夜景航拍')).toBeVisible();
  await expect.element(trashSection.getByRole('button', { name: /彻底删除|永久删除/ })).not.toBeInTheDocument();

  const searchInput = trashSection.getByRole('searchbox', { name: '搜索回收站' });
  await searchInput.fill('美食');
  await expect.element(trashSection.getByText('深夜厨房美食')).toBeVisible();
  await expect.element(trashSection.getByText('猫咪日常vlog')).not.toBeInTheDocument();

  await trashSection.getByRole('button', { name: '恢复 深夜厨房美食' }).click();
  expect(organizer.hidden('trash-2')).toBe(false);
  await expect.element(trashSection.getByText(/未找到匹配/)).toBeVisible();

  await trashSection.getByRole('button', { name: '清空搜索' }).click();
  await expect.element(trashSection.getByText('2 项')).toBeVisible();
  await expect.element(trashSection.getByText('猫咪日常vlog')).toBeVisible();
  await expect.element(trashSection.getByText('城市夜景航拍')).toBeVisible();

  await trashSection.getByRole('button', { name: '全部恢复' }).click();
  expect(organizer.removed).toEqual([]);
  await expect.element(trashSection.getByText('回收站为空')).toBeVisible();

  await trashSection.getByRole('button', { name: '返回首页', exact: true }).first().click();
  expect(navigateSpy).toHaveBeenCalledWith('home', 'all');

  hub.destroy();
  localStorage.clear();
});
