import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { adminUserId } from '#test/common/factories.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum, setBaseUrl } from '@immich/sdk';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import {
  HISTORY_STORAGE_PREFIX,
  HubModel,
  PINNED_STORAGE_PREFIX,
  PLAYBACK_STORAGE_PREFIX,
  SUPER_FAVORITE_STORAGE_PREFIX,
} from './model.svelte.ts';

function makeVideoAsset(overrides: Partial<ReturnType<typeof factory.asset>> = {}) {
  return factory.asset({
    ownerId: adminUserId,
    type: AssetTypeEnum.Video,
    duration: 120_000,
    ...overrides,
  });
}

describe('HubModel', () => {
  beforeEach(() => {
    localStorage.clear();
    setBaseUrl('/api');
  });

  afterEach(() => {
    setBaseUrl('/api');
  });

  test('renders first page immediately while paginating remaining searchAssets pages', async ({ api, router }) => {
    await router.goto('/home');
    await authManager.load();

    const page1Asset = makeVideoAsset({
      id: 'bilibili-1',
      originalPath: '/videohub/bilibili/刀哥夜谈/经济观察.mp4',
      exifInfo: { description: '当下的经济与普通人的选择 #财经 #访谈' },
      duration: 1_717_000,
    });
    const ignoredImage = factory.asset({
      id: 'img-1',
      ownerId: adminUserId,
      type: AssetTypeEnum.Image,
      originalPath: '/videohub/bilibili/刀哥夜谈/cover.jpg',
    });
    const ignoredTrashed = makeVideoAsset({
      id: 'trashed-1',
      isTrashed: true,
      originalPath: '/videohub/youtube/deleted.mp4',
    });
    const ignoredOtherUser = makeVideoAsset({
      id: 'other-user-1',
      ownerId: 'someone-else',
      originalPath: '/videohub/youtube/other.mp4',
    });
    const page2Asset = makeVideoAsset({
      id: 'youtube-1',
      originalPath: '/videohub/youtube/2025 我的相机装备与使用体验.mp4',
      exifInfo: { description: '' },
      duration: 908_000,
    });

    let resolvePage2!: (value: {
      json: {
        assets: { count: number; items: ReturnType<typeof makeVideoAsset>[]; nextPage: string | null; nextCursor: null };
      };
    }) => void;
    const page2Promise = new Promise<{
      json: {
        assets: { count: number; items: ReturnType<typeof makeVideoAsset>[]; nextPage: string | null; nextCursor: null };
      };
    }>((resolve) => {
      resolvePage2 = resolve;
    });

    api.on({
      searchAssets: ({ body }) => {
        if (body.page === 1) {
          return {
            json: {
              assets: {
                count: 4,
                items: [page1Asset, ignoredImage, ignoredTrashed, ignoredOtherUser],
                nextPage: '2',
                nextCursor: null,
              },
            },
          };
        }
        return page2Promise;
      },
    });

    const hub = new HubModel();
    const loadPromise = hub.load();

    await vi.waitFor(() => {
      expect(hub.loading).toBe(false);
      expect(hub.clips).toHaveLength(1);
    });

    expect(hub.clips[0]).toMatchObject({
      id: 'bilibili-1',
      source: 'bilibili',
      author: '刀哥夜谈',
      title: '当下的经济与普通人的选择',
      tags: ['财经', '访谈'],
      duration: 1717,
    });

    resolvePage2({
      json: {
        assets: {
          count: 1,
          items: [page2Asset],
          nextPage: null,
          nextCursor: null,
        },
      },
    });
    await loadPromise;

    expect(api.searchAssets).toHaveBeenCalledWith({
      body: expect.objectContaining({
        type: AssetTypeEnum.Video,
        withExif: true,
        page: 1,
      }),
    });
    expect(api.searchAssets).toHaveBeenCalledWith({
      body: expect.objectContaining({
        type: AssetTypeEnum.Video,
        withExif: true,
        page: 2,
      }),
    });
    expect(hub.clips).toHaveLength(2);
    expect(hub.clips[1]).toMatchObject({
      id: 'youtube-1',
      source: 'youtube',
      title: '2025 我的相机装备与使用体验',
      duration: 908,
    });
    hub.destroy();
  });

  test('supports cursor pagination, sets error on initial failure, and deduplicates douyin videos with native thumbnail and original URL', async ({
    api,
    router,
  }) => {
    await router.goto('/home');
    await authManager.load();

    const douyinLiked = makeVideoAsset({
      id: 'dy-liked',
      originalPath: '/videohub/douyin/liked/7321098765432109001.mp4',
      isFavorite: false,
      exifInfo: { description: '' },
      duration: 624_000,
    });
    const douyinBookmarked = makeVideoAsset({
      id: 'dy-bookmarked',
      originalPath: '/videohub/douyin/bookmarked/7321098765432109001.mp4',
      isFavorite: true,
      exifInfo: { description: '@九品芝麻铲屎官\n橘猫的治愈日常 #萌宠 #橘猫' },
      duration: 624_000,
    });
    const bilibiliLabeled = makeVideoAsset({
      id: 'bili-labeled',
      originalPath: '/videohub/bilibili/video.mp4',
      exifInfo: { description: 'UP主：阿七的城市日记\n在广州生活一周是什么体验 #城市' },
    });
    const otherAsset = makeVideoAsset({
      id: 'other-1',
      originalPath: '/videohub/AIGC/白昼尽头，驶向雪山.mp4',
      exifInfo: { description: '' },
    });

    api.on({
      searchAssets: ({ body }) => ({
        json:
          body.cursor === 'next-cursor'
            ? {
                assets: {
                  count: 2,
                  items: [bilibiliLabeled, otherAsset],
                  nextPage: null,
                  nextCursor: null,
                },
              }
            : {
                assets: {
                  count: 2,
                  items: [douyinLiked, douyinBookmarked],
                  nextPage: null,
                  nextCursor: 'next-cursor',
                },
              },
      }),
    });

    const hub = new HubModel();
    await hub.load();

    expect(hub.clips).toHaveLength(3);
    expect(hub.clips[0]).toMatchObject({
      source: 'douyin',
      author: '九品芝麻铲屎官',
      title: '橘猫的治愈日常',
      tags: ['萌宠', '橘猫'],
      duration: 624,
    });
    expect(hub.clips[0].cover).toContain(`/api/assets/${hub.clips[0].asset.id}/thumbnail`);
    expect(hub.clips[0].cover).toContain('size=thumbnail');
    expect(hub.clips[0].url).toContain(`/api/assets/${hub.clips[0].asset.id}/original`);
    expect(hub.preference(hub.clips[0])).toBe(1);

    expect(hub.clips[1]).toMatchObject({
      id: 'bili-labeled',
      source: 'bilibili',
      author: '阿七的城市日记',
      title: '在广州生活一周是什么体验',
      tags: ['城市'],
    });
    expect(hub.clips[2]).toMatchObject({
      id: 'other-1',
      source: 'other',
      author: '',
      title: '白昼尽头，驶向雪山',
    });

    hub.destroy();

    api.on({
      searchAssets: () => ({ status: 500, json: { message: 'Search failed', statusCode: 500 } }),
    });
    const failedHub = new HubModel();
    await failedHub.load();
    expect(failedHub.loading).toBe(false);
    expect(failedHub.error).not.toBe('');
    failedHub.destroy();
  });

  test('computes default pinned authors, fills up to three from actual authors, allows unpinning, and isolates by userId', async ({
    data,
    router,
  }) => {
    await router.goto('/home');
    await authManager.load();

    data.addAssets([
      makeVideoAsset({
        id: 'p1',
        originalPath: '/videohub/bilibili/九品芝麻铲屎官/v1.mp4',
      }),
      makeVideoAsset({
        id: 'p2',
        originalPath: '/videohub/bilibili/山野骑行记录/v2.mp4',
      }),
      makeVideoAsset({
        id: 'p3',
        originalPath: '/videohub/bilibili/山野骑行记录/v3.mp4',
      }),
      makeVideoAsset({
        id: 'p4',
        originalPath: '/videohub/bilibili/城市旅行家/v4.mp4',
      }),
      makeVideoAsset({
        id: 'p5',
        originalPath: '/videohub/bilibili/效率玩家/v5.mp4',
      }),
    ]);

    const hub = new HubModel();
    await hub.load();

    expect(hub.pinned).toEqual(['九品芝麻铲屎官', '山野骑行记录', '城市旅行家']);

    hub.togglePin('山野骑行记录');
    expect(hub.pinned).toEqual(['九品芝麻铲屎官', '城市旅行家']);

    hub.togglePin('九品芝麻铲屎官');
    hub.togglePin('城市旅行家');
    expect(hub.pinned).toEqual([]);
    expect(localStorage.getItem(`${PINNED_STORAGE_PREFIX}${adminUserId}`)).toBe('[]');
    hub.destroy();

    const reloadedHub = new HubModel();
    await reloadedHub.load();
    expect(reloadedHub.pinned).toEqual([]);
    reloadedHub.destroy();

    const secondUser = factory.user({ id: 'user-2' });
    authManager.setUser(secondUser);
    authManager.setPreferences(factory.preferences());
    const user2Hub = new HubModel();
    expect(user2Hub.pinned).toEqual([]);
    user2Hub.togglePin('刀哥夜谈');
    expect(user2Hub.pinned).toEqual(['刀哥夜谈']);
    expect(localStorage.getItem(`${PINNED_STORAGE_PREFIX}user-2`)).toBe('["刀哥夜谈"]');
    expect(localStorage.getItem(`${PINNED_STORAGE_PREFIX}${adminUserId}`)).toBe('[]');
    user2Hub.destroy();
  });

  test('syncs preference levels 0, 1, 2 with native isFavorite API and rolls back on failure', async ({
    data,
    api,
    logger,
    router,
    settle,
  }) => {
    await router.goto('/home');
    await authManager.load();

    const asset = makeVideoAsset({
      id: 'pref-asset-1',
      isFavorite: false,
      originalPath: '/videohub/bilibili/刀哥夜谈/test.mp4',
    });
    data.addAssets([asset]);

    const hub = new HubModel();
    await hub.load();
    const clip = hub.clips[0];

    expect(hub.preference(clip)).toBe(0);

    await hub.setPreference(clip, 1);
    expect(api.updateAsset).toHaveBeenCalledWith({
      params: { id: 'pref-asset-1' },
      body: { isFavorite: true },
    });
    expect(hub.preference(hub.clips[0])).toBe(1);
    expect(hub.clips[0].asset.isFavorite).toBe(true);

    await hub.setPreference(hub.clips[0], 2);
    expect(hub.preference(hub.clips[0])).toBe(2);
    expect(hub.clips[0].asset.isFavorite).toBe(true);
    expect(localStorage.getItem(`${SUPER_FAVORITE_STORAGE_PREFIX}${adminUserId}`)).toContain('pref-asset-1');

    api.on({
      updateAsset: () => ({ status: 500, json: { message: 'Server error', statusCode: 500 } }),
    });
    await hub.setPreference(hub.clips[0], 0);
    await settle();
    expect(logger.error).toHaveBeenCalledWith(/handleError/);
    expect(api.updateAsset).toHaveBeenCalledWith({
      params: { id: 'pref-asset-1' },
      body: { isFavorite: false },
    });
    expect(hub.preference(hub.clips[0])).toBe(2);
    expect(hub.clips[0].asset.isFavorite).toBe(true);
    expect(localStorage.getItem(`${SUPER_FAVORITE_STORAGE_PREFIX}${adminUserId}`)).toContain('pref-asset-1');

    const asset2 = makeVideoAsset({
      id: 'pref-asset-2',
      isFavorite: false,
      originalPath: '/videohub/youtube/clip2.mp4',
    });
    data.addAssets([asset2]);
    const hub2 = new HubModel();
    await hub2.load();
    const clip2 = hub2.clips.find((entry) => entry.id === 'pref-asset-2')!;
    await hub2.setPreference(clip2, 2);
    await settle();
    expect(logger.error).toHaveBeenCalledWith(/handleError/);
    expect(api.updateAsset).toHaveBeenCalledWith({
      params: { id: 'pref-asset-2' },
      body: { isFavorite: true },
    });
    expect(hub2.preference(hub2.clips.find((entry) => entry.id === 'pref-asset-2')!)).toBe(0);
    expect(localStorage.getItem(`${SUPER_FAVORITE_STORAGE_PREFIX}${adminUserId}`)).not.toContain('pref-asset-2');

    hub.destroy();
    hub2.destroy();
  });

  test('records and clears watch history per userId using videohub:history:<userId> keyed by asset.id', async ({
    data,
    router,
  }) => {
    await router.goto('/home');
    await authManager.load();

    const asset = makeVideoAsset({
      id: 'hist-asset-1',
      duration: 300_000,
      originalPath: '/videohub/youtube/sample.mp4',
    });
    data.addAssets([asset]);

    const hub = new HubModel();
    await hub.load();
    const clip = hub.clips[0];

    hub.record(clip, 42.5, 300);
    expect(hub.history['hist-asset-1']).toMatchObject({
      time: 42.5,
      duration: 300,
    });
    expect(typeof hub.history['hist-asset-1'].at).toBe('number');

    const stored = JSON.parse(localStorage.getItem(`${HISTORY_STORAGE_PREFIX}${adminUserId}`) ?? '{}');
    expect(stored['hist-asset-1']).toMatchObject({ time: 42.5, duration: 300 });

    const secondUser = factory.user({ id: 'user-other' });
    authManager.setUser(secondUser);
    authManager.setPreferences(factory.preferences());
    hub.record(clip, 10, 300);
    expect(localStorage.getItem(`${HISTORY_STORAGE_PREFIX}user-other`)).toContain('hist-asset-1');

    hub.clearHistory();
    expect(hub.history).toEqual({});
    expect(localStorage.getItem(`${HISTORY_STORAGE_PREFIX}user-other`)).toBeNull();
    expect(localStorage.getItem(`${HISTORY_STORAGE_PREFIX}${adminUserId}`)).toContain('hist-asset-1');

    hub.destroy();
  });

  test('handles navigate, query clearing, play/close, refresh preservation, and popstate back/forward', async ({
    data,
    router,
  }) => {
    await router.goto('/home?view=library&source=bilibili');
    await authManager.load();

    const asset = makeVideoAsset({
      id: 'nav-asset-1',
      originalPath: '/videohub/bilibili/刀哥夜谈/ep1.mp4',
    });
    data.addAssets([asset]);

    const hub = new HubModel();
    expect(hub.view).toBe('library');
    expect(hub.source).toBe('bilibili');
    expect(hub.author).toBe('');

    await hub.load();
    hub.query = '关键词';
    hub.navigate('author', undefined, '刀哥夜谈');
    expect(hub.view).toBe('author');
    expect(hub.source).toBe('all');
    expect(hub.author).toBe('刀哥夜谈');
    expect(hub.query).toBe('');
    expect(router.url.searchParams.get('view')).toBe('author');
    expect(router.url.searchParams.get('author')).toBe('刀哥夜谈');

    hub.play(hub.clips[0]);
    expect(hub.selected?.id).toBe('nav-asset-1');
    hub.close();
    expect(hub.selected).toBeNull();

    const refreshed = new HubModel();
    expect(refreshed.view).toBe('author');
    expect(refreshed.author).toBe('刀哥夜谈');
    refreshed.destroy();

    const previousUrl = globalThis.location.pathname + globalThis.location.search;
    hub.query = '待清除';
    globalThis.history.replaceState(null, '', '/home?view=history');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
    expect(hub.view).toBe('history');
    expect(hub.author).toBe('');
    expect(hub.query).toBe('');
    globalThis.history.replaceState(null, '', previousUrl);

    hub.destroy();
  });

  test('supports favorites and settings views across navigate, refresh, and popstate', async ({ router }) => {
    await router.goto('/home?view=favorites');
    await authManager.load();

    const hub = new HubModel();
    expect(hub.view).toBe('favorites');
    await hub.load();

    hub.query = '筛选';
    hub.navigate('settings');
    expect(hub.view).toBe('settings');
    expect(hub.query).toBe('');
    expect(router.url.searchParams.get('view')).toBe('settings');

    const refreshedSettings = new HubModel();
    expect(refreshedSettings.view).toBe('settings');
    refreshedSettings.destroy();

    const previousUrl = globalThis.location.pathname + globalThis.location.search;
    globalThis.history.replaceState(null, '', '/home?view=favorites');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
    expect(hub.view).toBe('favorites');

    globalThis.history.replaceState(null, '', '/home?view=settings');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
    expect(hub.view).toBe('settings');
    globalThis.history.replaceState(null, '', previousUrl);

    hub.destroy();
  });

  test('manages playback queue with playQueue, play, and close', async ({ data, router }) => {
    await router.goto('/home');
    await authManager.load();

    const asset1 = makeVideoAsset({
      id: 'queue-1',
      originalPath: '/videohub/bilibili/刀哥夜谈/q1.mp4',
    });
    const asset2 = makeVideoAsset({
      id: 'queue-2',
      originalPath: '/videohub/bilibili/刀哥夜谈/q2.mp4',
    });
    data.addAssets([asset1, asset2]);

    const hub = new HubModel();
    await hub.load();
    expect(hub.queue).toEqual([]);

    const sourceQueue = [hub.clips[0], hub.clips[1]];
    hub.playQueue(sourceQueue);
    sourceQueue.pop();
    expect(hub.queue).toHaveLength(2);
    expect(hub.selected?.id).toBe(hub.clips[0].id);

    hub.play(hub.clips[1]);
    expect(hub.queue).toEqual([]);
    expect(hub.selected?.id).toBe(hub.clips[1].id);

    hub.playQueue([hub.clips[0], hub.clips[1]]);
    expect(hub.queue).toHaveLength(2);
    hub.close();
    expect(hub.queue).toEqual([]);
    expect(hub.selected).toBeNull();

    hub.playQueue([]);
    expect(hub.queue).toEqual([]);
    expect(hub.selected).toBeNull();

    hub.destroy();
  });

  test('persists and restores autoNext and resumeEnabled per userId', async ({ router }) => {
    await router.goto('/home');
    await authManager.load();

    const hub = new HubModel();
    expect(hub.autoNext).toBe(false);
    expect(hub.resumeEnabled).toBe(true);

    hub.savePlayback(true, false);
    expect(hub.autoNext).toBe(true);
    expect(hub.resumeEnabled).toBe(false);
    expect(JSON.parse(localStorage.getItem(`${PLAYBACK_STORAGE_PREFIX}${adminUserId}`) ?? '{}')).toEqual({
      autoNext: true,
      resumeEnabled: false,
    });
    hub.destroy();

    const reloadedHub = new HubModel();
    await reloadedHub.load();
    expect(reloadedHub.autoNext).toBe(true);
    expect(reloadedHub.resumeEnabled).toBe(false);
    reloadedHub.destroy();

    const secondUser = factory.user({ id: 'user-playback-2' });
    authManager.setUser(secondUser);
    authManager.setPreferences(factory.preferences());

    const user2Hub = new HubModel();
    expect(user2Hub.autoNext).toBe(false);
    expect(user2Hub.resumeEnabled).toBe(true);
    user2Hub.savePlayback(false, false);
    expect(JSON.parse(localStorage.getItem(`${PLAYBACK_STORAGE_PREFIX}user-playback-2`) ?? '{}')).toEqual({
      autoNext: false,
      resumeEnabled: false,
    });
    expect(JSON.parse(localStorage.getItem(`${PLAYBACK_STORAGE_PREFIX}${adminUserId}`) ?? '{}')).toEqual({
      autoNext: true,
      resumeEnabled: false,
    });
    user2Hub.destroy();
  });

  test('skips library fetch on direct settings load while keeping auth, storage, and listeners ready, then loads once when leaving settings', async ({
    api,
    data,
    router,
  }) => {
    localStorage.setItem(
      `${HISTORY_STORAGE_PREFIX}${adminUserId}`,
      JSON.stringify({ 'settings-hist-1': { time: 18, duration: 120, at: 1_700_000_000_000 } }),
    );
    localStorage.setItem(
      `${PLAYBACK_STORAGE_PREFIX}${adminUserId}`,
      JSON.stringify({ autoNext: true, resumeEnabled: false }),
    );
    data.addAssets([
      makeVideoAsset({
        id: 'settings-clip-1',
        originalPath: '/videohub/bilibili/刀哥夜谈/settings-lazy.mp4',
      }),
    ]);

    await router.goto('/home?view=settings');
    const hub = new HubModel();
    await hub.load();

    expect(authManager.authenticated).toBe(true);
    expect(hub.view).toBe('settings');
    expect(hub.loading).toBe(false);
    expect(hub.error).toBe('');
    expect(hub.clips).toEqual([]);
    expect(hub.history['settings-hist-1']).toMatchObject({ time: 18, duration: 120 });
    expect(hub.autoNext).toBe(true);
    expect(hub.resumeEnabled).toBe(false);
    expect(api.searchAssets).not.toHaveBeenCalled();

    hub.savePlayback(false, true);
    expect(hub.autoNext).toBe(false);
    expect(hub.resumeEnabled).toBe(true);

    hub.navigate('library');
    hub.navigate('favorites');
    expect(hub.view).toBe('favorites');

    await vi.waitFor(() => {
      expect(hub.loading).toBe(false);
      expect(hub.clips).toHaveLength(1);
    });

    expect(hub.view).toBe('favorites');
    expect(api.searchAssets.calls).toHaveLength(1);

    hub.navigate('settings');
    hub.navigate('home');
    expect(hub.view).toBe('home');
    expect(api.searchAssets.calls).toHaveLength(1);

    hub.destroy();
  });

  test('loads library automatically when leaving direct settings view via popstate back/forward', async ({
    api,
    data,
    router,
  }) => {
    data.addAssets([
      makeVideoAsset({
        id: 'popstate-lazy-1',
        originalPath: '/videohub/youtube/back-forward.mp4',
      }),
    ]);

    await router.goto('/home?view=settings');
    await authManager.load();

    const hub = new HubModel();
    await hub.load();
    expect(hub.view).toBe('settings');
    expect(api.searchAssets).not.toHaveBeenCalled();

    const previousUrl = globalThis.location.pathname + globalThis.location.search;
    globalThis.history.replaceState(null, '', '/home?view=library');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));

    expect(hub.view).toBe('library');

    await vi.waitFor(() => {
      expect(hub.loading).toBe(false);
      expect(hub.clips).toHaveLength(1);
    });

    expect(hub.view).toBe('library');
    expect(api.searchAssets.calls).toHaveLength(1);

    globalThis.history.replaceState(null, '', '/home?view=settings');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
    expect(hub.view).toBe('settings');

    globalThis.history.replaceState(null, '', '/home?view=library');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
    expect(hub.view).toBe('library');
    expect(api.searchAssets.calls).toHaveLength(1);

    globalThis.history.replaceState(null, '', previousUrl);
    hub.destroy();
  });
});
