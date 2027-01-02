import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { adminUserId } from '#test/common/factories.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum, setBaseUrl } from '@immich/sdk';
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { folders } from './folders.svelte.ts';
import {
  HISTORY_STORAGE_PREFIX,
  HubModel,
  LIKES_STORAGE_PREFIX,
  PINNED_STORAGE_PREFIX,
  PLAYBACK_STORAGE_PREFIX,
  SUPER_FAVORITE_STORAGE_PREFIX,
  type AssetVideoHubMetadata,
} from './model.svelte.ts';

const organizerState = vi.hoisted(() => ({
  hiddenIds: null as unknown as Set<string>,
  customAuthors: null as unknown as Map<string, string>,
  open: vi.fn(),
}));

vi.mock('./organizer.svelte.ts', async () => {
  const { SvelteMap, SvelteSet } = await import('svelte/reactivity');
  organizerState.hiddenIds = new SvelteSet<string>();
  organizerState.customAuthors = new SvelteMap<string, string>();
  return {
    organizer: {
      hidden: (id: string) => organizerState.hiddenIds.has(id),
      author: (id: string) => organizerState.customAuthors.get(id) ?? '',
      open: organizerState.open,
    },
  };
});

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
    organizerState.hiddenIds?.clear();
    organizerState.customAuthors?.clear();
    organizerState.open.mockReset();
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
        assets: {
          count: number;
          items: ReturnType<typeof makeVideoAsset>[];
          nextPage: string | null;
          nextCursor: null;
        };
      };
    }) => void;
    const page2Promise = new Promise<{
      json: {
        assets: {
          count: number;
          items: ReturnType<typeof makeVideoAsset>[];
          nextPage: string | null;
          nextCursor: null;
        };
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
    expect(hub.saved(hub.clips[0])).toBe(true);
    expect(hub.preference(hub.clips[0])).toBe(0);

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
    expect(hub.explicitPinned).toEqual([]);

    hub.togglePin('效率玩家');
    expect(hub.pinned).toEqual(['效率玩家']);
    expect(hub.explicitPinned).toEqual(['效率玩家']);

    hub.togglePin('山野骑行记录');
    expect(hub.pinned).toEqual(['山野骑行记录', '效率玩家']);
    expect(hub.explicitPinned).toEqual(['山野骑行记录', '效率玩家']);

    hub.togglePin('效率玩家');
    expect(hub.pinned).toEqual(['山野骑行记录']);
    expect(hub.explicitPinned).toEqual(['山野骑行记录']);

    hub.togglePin('山野骑行记录');
    expect(hub.pinned).toEqual([]);
    expect(hub.explicitPinned).toEqual([]);
    expect(localStorage.getItem(`${PINNED_STORAGE_PREFIX}${adminUserId}`)).toBe('[]');
    hub.destroy();

    const reloadedHub = new HubModel();
    await reloadedHub.load();
    expect(reloadedHub.pinned).toEqual([]);
    expect(reloadedHub.explicitPinned).toEqual([]);
    reloadedHub.destroy();

    localStorage.setItem(`${PINNED_STORAGE_PREFIX}${adminUserId}`, JSON.stringify(['城市旅行家', '九品芝麻铲屎官']));
    const legacyHub = new HubModel();
    await legacyHub.load();
    expect(legacyHub.explicitPinned).toEqual(['城市旅行家', '九品芝麻铲屎官']);
    expect(legacyHub.pinned).toEqual(['城市旅行家', '九品芝麻铲屎官']);
    legacyHub.togglePin('效率玩家');
    expect(legacyHub.explicitPinned).toEqual(['效率玩家', '城市旅行家', '九品芝麻铲屎官']);
    legacyHub.togglePin('城市旅行家');
    expect(legacyHub.explicitPinned).toEqual(['效率玩家', '九品芝麻铲屎官']);
    legacyHub.destroy();
    localStorage.setItem(`${PINNED_STORAGE_PREFIX}${adminUserId}`, '[]');

    const secondUser = factory.user({ id: 'user-2' });
    authManager.setUser(secondUser);
    authManager.setPreferences(factory.preferences());
    const user2Hub = new HubModel();
    expect(user2Hub.pinned).toEqual([]);
    expect(user2Hub.explicitPinned).toEqual([]);
    user2Hub.togglePin('刀哥夜谈');
    expect(user2Hub.pinned).toEqual(['刀哥夜谈']);
    expect(user2Hub.explicitPinned).toEqual(['刀哥夜谈']);
    expect(localStorage.getItem(`${PINNED_STORAGE_PREFIX}user-2`)).toBe('["刀哥夜谈"]');
    expect(localStorage.getItem(`${PINNED_STORAGE_PREFIX}${adminUserId}`)).toBe('[]');
    user2Hub.destroy();
  });

  test('manages local preference levels 0, 1, 2 in userId localStorage without touching saved or API', async ({
    api,
    data,
    router,
  }) => {
    localStorage.setItem(`${SUPER_FAVORITE_STORAGE_PREFIX}${adminUserId}`, JSON.stringify(['legacy-super-1']));

    const legacyAsset = makeVideoAsset({
      id: 'legacy-super-1',
      isFavorite: false,
      originalPath: '/videohub/bilibili/九品芝麻铲屎官/legacy.mp4',
    });
    const localAsset = makeVideoAsset({
      id: 'local-like-1',
      isFavorite: false,
      originalPath: '/videohub/youtube/local-like.mp4',
    });
    data.addAssets([legacyAsset, localAsset]);

    await router.goto('/home');
    await authManager.load();

    const hub = new HubModel();
    await hub.load();

    const legacyClip = hub.clips.find((entry) => entry.id === 'legacy-super-1')!;
    const localClip = hub.clips.find((entry) => entry.id === 'local-like-1')!;

    expect(hub.preference(legacyClip)).toBe(2);
    expect(hub.saved(legacyClip)).toBe(false);

    hub.setPreference(localClip, 1);
    expect(hub.preference(localClip)).toBe(1);
    expect(hub.saved(localClip)).toBe(false);
    expect(JSON.parse(localStorage.getItem(`${LIKES_STORAGE_PREFIX}${adminUserId}`) ?? '[]')).toEqual(['local-like-1']);
    expect(api.updateAsset).not.toHaveBeenCalled();

    hub.setPreference(localClip, 2);
    expect(hub.preference(localClip)).toBe(2);
    expect(hub.saved(localClip)).toBe(false);
    expect(JSON.parse(localStorage.getItem(`${LIKES_STORAGE_PREFIX}${adminUserId}`) ?? '[]')).toContain('local-like-1');
    expect(JSON.parse(localStorage.getItem(`${SUPER_FAVORITE_STORAGE_PREFIX}${adminUserId}`) ?? '[]')).toContain(
      'local-like-1',
    );

    hub.setPreference(localClip, 1);
    expect(hub.preference(localClip)).toBe(1);
    expect(JSON.parse(localStorage.getItem(`${LIKES_STORAGE_PREFIX}${adminUserId}`) ?? '[]')).toContain('local-like-1');
    expect(JSON.parse(localStorage.getItem(`${SUPER_FAVORITE_STORAGE_PREFIX}${adminUserId}`) ?? '[]')).not.toContain(
      'local-like-1',
    );

    hub.setPreference(localClip, 0);
    expect(hub.preference(localClip)).toBe(0);
    expect(JSON.parse(localStorage.getItem(`${LIKES_STORAGE_PREFIX}${adminUserId}`) ?? '[]')).not.toContain(
      'local-like-1',
    );
    expect(api.updateAsset).not.toHaveBeenCalled();

    const secondUser = factory.user({ id: 'user-likes-2' });
    authManager.setUser(secondUser);
    authManager.setPreferences(factory.preferences());
    expect(hub.preference(legacyClip)).toBe(0);
    hub.setPreference(localClip, 1);
    expect(JSON.parse(localStorage.getItem(`${LIKES_STORAGE_PREFIX}user-likes-2`) ?? '[]')).toEqual(['local-like-1']);
    expect(JSON.parse(localStorage.getItem(`${LIKES_STORAGE_PREFIX}${adminUserId}`) ?? '[]')).not.toContain(
      'local-like-1',
    );

    hub.destroy();
  });

  test('syncs saved state with native isFavorite API independently of preference and rolls back on failure', async ({
    data,
    api,
    logger,
    router,
    settle,
  }) => {
    await router.goto('/home');
    await authManager.load();

    const asset = makeVideoAsset({
      id: 'saved-asset-1',
      isFavorite: false,
      originalPath: '/videohub/bilibili/刀哥夜谈/test.mp4',
    });
    data.addAssets([asset]);

    const hub = new HubModel();
    await hub.load();
    const clip = hub.clips[0];

    expect(hub.saved(clip)).toBe(false);
    expect(hub.preference(clip)).toBe(0);

    await hub.setSaved(clip, true);
    expect(api.updateAsset).toHaveBeenCalledWith({
      params: { id: 'saved-asset-1' },
      body: { isFavorite: true },
    });
    expect(hub.saved(hub.clips[0])).toBe(true);
    expect(hub.clips[0].asset.isFavorite).toBe(true);
    expect(hub.preference(hub.clips[0])).toBe(0);
    expect(localStorage.getItem(`${LIKES_STORAGE_PREFIX}${adminUserId}`)).toBeNull();

    hub.setPreference(hub.clips[0], 2);
    expect(hub.preference(hub.clips[0])).toBe(2);

    api.on({
      updateAsset: () => ({ status: 500, json: { message: 'Server error', statusCode: 500 } }),
    });
    await hub.setSaved(hub.clips[0], false);
    await settle();
    expect(logger.error).toHaveBeenCalledWith(/handleError/);
    expect(api.updateAsset).toHaveBeenCalledWith({
      params: { id: 'saved-asset-1' },
      body: { isFavorite: false },
    });
    expect(hub.saved(hub.clips[0])).toBe(true);
    expect(hub.clips[0].asset.isFavorite).toBe(true);
    expect(hub.preference(hub.clips[0])).toBe(2);

    const asset2 = makeVideoAsset({
      id: 'saved-asset-2',
      isFavorite: false,
      originalPath: '/videohub/youtube/clip2.mp4',
    });
    data.addAssets([asset2]);
    const hub2 = new HubModel();
    await hub2.load();
    const clip2 = hub2.clips.find((entry) => entry.id === 'saved-asset-2')!;
    await hub2.setSaved(clip2, true);
    await settle();
    expect(logger.error).toHaveBeenCalledWith(/handleError/);
    expect(api.updateAsset).toHaveBeenCalledWith({
      params: { id: 'saved-asset-2' },
      body: { isFavorite: true },
    });
    expect(hub2.saved(hub2.clips.find((entry) => entry.id === 'saved-asset-2')!)).toBe(false);

    hub.destroy();
    hub2.destroy();
  });

  test('computes platformLiked and platformSaved strictly from videohub import flags without mixing local state', async ({
    api,
    data,
    router,
  }) => {
    const importedLikedAsset = makeVideoAsset({
      id: 'vh-liked-1',
      isFavorite: false,
      originalPath: '/videohub/douyin/7321098765432109501.mp4',
      exifInfo: { description: '' },
    }) as ReturnType<typeof makeVideoAsset> & { videohub?: AssetVideoHubMetadata };
    importedLikedAsset.videohub = {
      liked: true,
      bookmarked: false,
      path: '/videohub/douyin/7321098765432109501.mp4',
      likes: 120,
      collects: 15,
      published: '2026-01-01T00:00:00.000Z',
      link: 'https://example.com/1',
      hasCover: true,
      width: 1080,
      height: 1920,
      caption: '@测试UP\n视频号导入标题 #导入标签',
      kind: 'douyin',
    };

    const importedBookmarkedAsset = makeVideoAsset({
      id: 'vh-bookmarked-1',
      isFavorite: false,
      originalPath: '/videohub/bilibili/刀哥夜谈/imported-bookmark.mp4',
      exifInfo: { description: '' },
    }) as ReturnType<typeof makeVideoAsset> & { videohub?: AssetVideoHubMetadata };
    importedBookmarkedAsset.videohub = {
      liked: false,
      bookmarked: true,
      path: '/videohub/bilibili/刀哥夜谈/imported-bookmark.mp4',
      likes: null,
      collects: null,
      published: '',
      link: '',
      hasCover: false,
      width: 1920,
      height: 1080,
      caption: '',
      kind: 'bilibili',
    };

    const importedBothAsset = makeVideoAsset({
      id: 'vh-both-1',
      isFavorite: false,
      originalPath: '/videohub/douyin/7321098765432109502.mp4',
      exifInfo: { description: '' },
    }) as ReturnType<typeof makeVideoAsset> & { videohub?: AssetVideoHubMetadata };
    importedBothAsset.videohub = {
      liked: true,
      bookmarked: true,
      path: '/videohub/douyin/7321098765432109502.mp4',
      kind: 'douyin',
    };

    const plainAsset = makeVideoAsset({
      id: 'vh-plain-1',
      isFavorite: false,
      originalPath: '/videohub/youtube/plain.mp4',
    });

    data.addAssets([importedLikedAsset, importedBookmarkedAsset, importedBothAsset, plainAsset]);

    await router.goto('/home');
    await authManager.load();

    const hub = new HubModel();
    await hub.load();

    const likedClip = hub.clips.find((entry) => entry.id === 'vh-liked-1')!;
    const bookmarkedClip = hub.clips.find((entry) => entry.id === 'vh-bookmarked-1')!;
    const bothClip = hub.clips.find((entry) => entry.id === 'vh-both-1')!;
    const plainClip = hub.clips.find((entry) => entry.id === 'vh-plain-1')!;

    expect(likedClip.title).toBe('视频号导入标题');
    expect(likedClip.author).toBe('测试UP');
    expect(likedClip.tags).toEqual(['导入标签']);
    expect(hub.preference(likedClip)).toBe(0);
    expect(hub.saved(likedClip)).toBe(false);
    expect(hub.platformLiked(likedClip)).toBe(true);
    expect(hub.platformSaved(likedClip)).toBe(false);

    expect(hub.preference(bookmarkedClip)).toBe(0);
    expect(hub.saved(bookmarkedClip)).toBe(false);
    expect(hub.platformLiked(bookmarkedClip)).toBe(false);
    expect(hub.platformSaved(bookmarkedClip)).toBe(true);

    expect(hub.platformLiked(bothClip)).toBe(true);
    expect(hub.platformSaved(bothClip)).toBe(true);
    expect(hub.saved(bothClip)).toBe(false);

    expect(hub.platformLiked(plainClip)).toBe(false);
    expect(hub.platformSaved(plainClip)).toBe(false);
    hub.setPreference(plainClip, 2);
    expect(hub.platformLiked(plainClip)).toBe(false);
    expect(hub.platformSaved(plainClip)).toBe(false);
    await hub.setSaved(plainClip, true);
    expect(api.updateAsset).toHaveBeenCalledWith({
      params: { id: 'vh-plain-1' },
      body: { isFavorite: true },
    });
    expect(hub.saved(plainClip)).toBe(true);
    expect(hub.platformLiked(plainClip)).toBe(false);
    expect(hub.platformSaved(plainClip)).toBe(false);

    hub.destroy();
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
    expect(hub.source).toBe('bilibili');
    expect(hub.author).toBe('刀哥夜谈');
    expect(hub.query).toBe('');
    expect(router.url.searchParams.get('view')).toBe('author');
    expect(router.url.searchParams.get('source')).toBe('bilibili');
    expect(router.url.searchParams.get('author')).toBe('刀哥夜谈');

    hub.navigate('author', 'douyin');
    expect(hub.view).toBe('author');
    expect(hub.source).toBe('douyin');
    expect(hub.author).toBe('刀哥夜谈');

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

  test('returns to a linked author’s platform and recognizes optional source folders', async ({ router, data }) => {
    await router.goto('/home?view=author&source=bilibili&author=example');
    await authManager.load();
    data.addAssets([
      makeVideoAsset({ id: 'x-example', originalPath: '/videohub/twitter/demo/example.mp4' }),
      makeVideoAsset({ id: 'ig-example', originalPath: '/videohub/Instagram/demo/example.mp4' }),
    ]);
    const hub = new HubModel();
    await hub.load();
    expect(hub.clips.map((clip) => clip.source).sort()).toEqual(['instagram', 'x']);
    hub.back();
    expect(hub.view).toBe('home');
    expect(hub.source).toBe('bilibili');
    expect(hub.hasAuthorPanel).toBe(true);
    hub.navigate('home');
    expect(hub.hasAuthorPanel).toBe(false);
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

  test('keeps autoNext disabled even with legacy config while persisting resumeEnabled per userId', async ({
    router,
  }) => {
    await router.goto('/home');
    await authManager.load();

    localStorage.setItem(
      `${PLAYBACK_STORAGE_PREFIX}${adminUserId}`,
      JSON.stringify({ autoNext: true, resumeEnabled: false }),
    );

    const legacyHub = new HubModel();
    await legacyHub.load();
    expect(legacyHub.autoNext).toBe(false);
    expect(legacyHub.resumeEnabled).toBe(false);
    legacyHub.destroy();

    localStorage.removeItem(`${PLAYBACK_STORAGE_PREFIX}${adminUserId}`);

    const hub = new HubModel();
    expect(hub.autoNext).toBe(false);
    expect(hub.resumeEnabled).toBe(true);

    hub.savePlayback(true, false);
    expect(hub.autoNext).toBe(false);
    expect(hub.resumeEnabled).toBe(false);
    expect(JSON.parse(localStorage.getItem(`${PLAYBACK_STORAGE_PREFIX}${adminUserId}`) ?? '{}')).toEqual({
      autoNext: false,
      resumeEnabled: false,
    });
    hub.destroy();

    const reloadedHub = new HubModel();
    await reloadedHub.load();
    expect(reloadedHub.autoNext).toBe(false);
    expect(reloadedHub.resumeEnabled).toBe(false);
    reloadedHub.destroy();

    const secondUser = factory.user({ id: 'user-playback-2' });
    authManager.setUser(secondUser);
    authManager.setPreferences(factory.preferences());

    const user2Hub = new HubModel();
    expect(user2Hub.autoNext).toBe(false);
    expect(user2Hub.resumeEnabled).toBe(true);
    user2Hub.savePlayback(true, false);
    expect(user2Hub.autoNext).toBe(false);
    expect(user2Hub.resumeEnabled).toBe(false);
    expect(JSON.parse(localStorage.getItem(`${PLAYBACK_STORAGE_PREFIX}user-playback-2`) ?? '{}')).toEqual({
      autoNext: false,
      resumeEnabled: false,
    });
    expect(JSON.parse(localStorage.getItem(`${PLAYBACK_STORAGE_PREFIX}${adminUserId}`) ?? '{}')).toEqual({
      autoNext: false,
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
    expect(hub.autoNext).toBe(false);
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

  test('supports cinema and import views across navigate, refresh, and popstate', async ({ router }) => {
    await router.goto('/home?view=cinema');
    await authManager.load();

    const hub = new HubModel();
    expect(hub.view).toBe('cinema');
    await hub.load();

    hub.query = '影院';
    hub.navigate('import');
    expect(hub.view).toBe('import');
    expect(hub.query).toBe('');
    expect(router.url.searchParams.get('view')).toBe('import');

    const refreshedImport = new HubModel();
    expect(refreshedImport.view).toBe('import');
    refreshedImport.destroy();

    const previousUrl = globalThis.location.pathname + globalThis.location.search;
    globalThis.history.replaceState(null, '', '/home?view=cinema');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
    expect(hub.view).toBe('cinema');

    globalThis.history.replaceState(null, '', '/home?view=import');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
    expect(hub.view).toBe('import');
    globalThis.history.replaceState(null, '', previousUrl);

    hub.destroy();
  });

  test('lazily loads library and authors on loadAuthors even when view is settings without duplicate requests', async ({
    api,
    data,
    router,
  }) => {
    data.addAssets([
      makeVideoAsset({
        id: 'authors-lazy-1',
        originalPath: '/videohub/bilibili/刀哥夜谈/authors-lazy.mp4',
      }),
    ]);

    await router.goto('/home?view=settings');
    await authManager.load();

    const hub = new HubModel();
    await hub.load();
    expect(hub.view).toBe('settings');
    expect(hub.clips).toEqual([]);
    expect(api.searchAssets).not.toHaveBeenCalled();

    await Promise.all([hub.loadAuthors(), hub.loadAuthors()]);
    expect(hub.view).toBe('settings');
    expect(hub.clips).toHaveLength(1);
    expect(hub.pinned).toEqual(['刀哥夜谈']);
    expect(api.searchAssets.calls).toHaveLength(1);

    await hub.loadAuthors();
    hub.navigate('home');
    expect(api.searchAssets.calls).toHaveLength(1);

    hub.destroy();
  });

  test('reacts to organizer hidden and custom author without breaking pagination and closes removed playback', async ({
    api,
    router,
  }) => {
    await router.goto('/home');
    await authManager.load();

    const asset1 = makeVideoAsset({
      id: 'org-1',
      originalPath: '/videohub/bilibili/原作者甲/clip1.mp4',
    });
    const asset2 = makeVideoAsset({
      id: 'org-2',
      originalPath: '/videohub/bilibili/原作者乙/clip2.mp4',
    });
    const asset3 = makeVideoAsset({
      id: 'org-3',
      originalPath: '/videohub/bilibili/九品芝麻铲屎官/clip3.mp4',
    });

    organizerState.hiddenIds.add('org-1');

    api.on({
      searchAssets: ({ body }) => ({
        json:
          body.page === 1
            ? {
                assets: {
                  count: 1,
                  items: [asset1],
                  nextPage: '2',
                  nextCursor: null,
                },
              }
            : {
                assets: {
                  count: 2,
                  items: [asset2, asset3],
                  nextPage: null,
                  nextCursor: null,
                },
              },
      }),
    });

    const hub = new HubModel();
    await hub.load();

    expect(api.searchAssets.calls).toHaveLength(2);
    expect(hub.clips.map((clip) => clip.id)).toEqual(['org-2', 'org-3']);
    expect(hub.pinned).toEqual(['九品芝麻铲屎官', '原作者乙']);

    organizerState.customAuthors.set('org-2', '自定义作者');
    expect(hub.clips[0].author).toBe('自定义作者');
    expect(hub.pinned).toEqual(['九品芝麻铲屎官', '自定义作者']);

    hub.playQueue(hub.clips);
    expect(hub.selected?.id).toBe('org-2');
    expect(hub.selected?.author).toBe('自定义作者');
    expect(hub.queue.map((clip) => clip.id)).toEqual(['org-2', 'org-3']);

    organizerState.hiddenIds.add('org-2');
    expect(hub.clips.map((clip) => clip.id)).toEqual(['org-3']);
    expect(hub.selected).toBeNull();
    expect(hub.queue.map((clip) => clip.id)).toEqual(['org-3']);
    expect(hub.pinned).toEqual(['九品芝麻铲屎官']);

    organizerState.hiddenIds.delete('org-1');
    expect(hub.clips.map((clip) => clip.id)).toEqual(['org-1', 'org-3']);

    hub.destroy();
  });

  test('handles slideshow assets and merges legacyIds for likes, superFavorites, history, and folders', async ({
    data,
    router,
  }) => {
    await router.goto('/home');
    await authManager.load();

    localStorage.setItem(`${LIKES_STORAGE_PREFIX}${adminUserId}`, JSON.stringify(['old-seg-1', 'keep-like']));
    localStorage.setItem(`${SUPER_FAVORITE_STORAGE_PREFIX}${adminUserId}`, JSON.stringify(['old-seg-2']));
    localStorage.setItem(
      `${HISTORY_STORAGE_PREFIX}${adminUserId}`,
      JSON.stringify({
        'old-seg-1': { time: 4, duration: 20, at: 1000 },
        'old-seg-2': { time: 15, duration: 20, at: 2000 },
        'other-clip': { time: 8, duration: 30, at: 1500 },
      }),
    );

    const folderA = folders.create('图文收藏夹');
    folders.add(folderA, ['old-seg-1', 'keep-folder-item']);
    const folderB = folders.create('无旧片段');
    folders.add(folderB, ['keep-folder-item']);

    const slideshowAsset = makeVideoAsset({
      id: 'slideshow-post-1',
      duration: null,
      thumbhash: null,
      originalPath: '/videohub/douyin/slideshow/7321098765432109888.mp4',
      exifInfo: { description: '@图文作者\n春日街头随拍 #街拍 #图文' },
    }) as ReturnType<typeof makeVideoAsset> & { videohub?: AssetVideoHubMetadata };
    slideshowAsset.videohub = {
      kind: 'slideshow',
      liked: false,
      bookmarked: true,
      hasCover: false,
      published: '2026-03-15T10:00:00.000Z',
      slides: [
        { image: '/api/assets/slide-img-1/original' },
        { image: '/api/assets/slide-img-2/original', video: '/api/assets/slide-vid-2/original' },
      ],
      soundtrack: '/api/assets/bgm-1/original',
      legacyIds: ['old-seg-1', 'old-seg-2'],
    };

    data.addAssets([slideshowAsset]);

    const hub = new HubModel();
    await hub.load();

    expect(hub.clips).toHaveLength(1);
    const clip = hub.clips[0];
    expect(clip).toMatchObject({
      id: 'slideshow-post-1',
      source: 'douyin',
      title: '春日街头随拍',
      author: '图文作者',
      tags: ['街拍', '图文'],
      duration: 0,
      cover: '/api/assets/slide-img-1/original',
    });

    expect(hub.preference(clip)).toBe(2);
    expect(hub.platformLiked(clip)).toBe(false);
    expect(hub.platformSaved(clip)).toBe(true);
    expect(hub.saved(clip)).toBe(false);

    const savedLikes = JSON.parse(localStorage.getItem(`${LIKES_STORAGE_PREFIX}${adminUserId}`) ?? '[]') as string[];
    expect(savedLikes).toContain('slideshow-post-1');
    expect(savedLikes).toContain('keep-like');
    expect(savedLikes).not.toContain('old-seg-1');

    const savedSupers = JSON.parse(
      localStorage.getItem(`${SUPER_FAVORITE_STORAGE_PREFIX}${adminUserId}`) ?? '[]',
    ) as string[];
    expect(savedSupers).toEqual(['slideshow-post-1']);

    expect(hub.history['slideshow-post-1']).toEqual({ time: 15, duration: 20, at: 2000 });
    expect(hub.history['old-seg-1']).toBeUndefined();
    expect(hub.history['old-seg-2']).toBeUndefined();
    expect(hub.history['other-clip']).toEqual({ time: 8, duration: 30, at: 1500 });

    const migratedFolderA = folders.items.find((entry) => entry.id === folderA)!;
    expect(migratedFolderA.ids).toContain('slideshow-post-1');
    expect(migratedFolderA.ids).toContain('keep-folder-item');
    expect(migratedFolderA.ids).not.toContain('old-seg-1');

    const untouchedFolderB = folders.items.find((entry) => entry.id === folderB)!;
    expect(untouchedFolderB.ids).toEqual(['keep-folder-item']);

    hub.destroy();
  });

  test('supports trash view across navigate, refresh, and popstate', async ({ router }) => {
    await router.goto('/home?view=trash');
    await authManager.load();

    const hub = new HubModel();
    expect(hub.view).toBe('trash');
    await hub.load();

    hub.query = '清理';
    hub.navigate('home');
    expect(hub.view).toBe('home');
    expect(hub.query).toBe('');

    hub.navigate('trash');
    expect(hub.view).toBe('trash');
    expect(router.url.searchParams.get('view')).toBe('trash');

    const refreshedTrash = new HubModel();
    expect(refreshedTrash.view).toBe('trash');
    refreshedTrash.destroy();

    const previousUrl = globalThis.location.pathname + globalThis.location.search;
    globalThis.history.replaceState(null, '', '/home?view=library');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
    expect(hub.view).toBe('library');

    globalThis.history.replaceState(null, '', '/home?view=trash');
    globalThis.dispatchEvent(new PopStateEvent('popstate'));
    expect(hub.view).toBe('trash');
    globalThis.history.replaceState(null, '', previousUrl);

    hub.destroy();
  });

  test('isolates movie and series clips into cinemaClips while keeping standalone playback, progress, and organizer reactivity', async ({
    data,
    router,
  }) => {
    const ordinaryAsset = makeVideoAsset({
      id: 'ordinary-1',
      originalPath: '/videohub/bilibili/刀哥夜谈/normal.mp4',
    });
    const movieAsset = makeVideoAsset({
      id: 'cinema-movie-1',
      fileCreatedAt: '2026-03-02T00:00:00.000Z',
      originalPath: '/videohub/cinema/盗梦空间.mp4',
      duration: 8_880_000,
      exifInfo: { description: '@克里斯托弗·诺兰\n盗梦空间 #科幻' },
    }) as ReturnType<typeof makeVideoAsset> & { videohub?: AssetVideoHubMetadata };
    movieAsset.videohub = {
      kind: 'movie',
      published: '2010-07-16',
    };

    const seriesAsset = makeVideoAsset({
      id: 'cinema-series-1',
      fileCreatedAt: '2026-03-01T00:00:00.000Z',
      originalPath: '/videohub/cinema/三体/S01E01.mp4',
      duration: 2_700_000,
      exifInfo: { description: '@剧集导演\n三体 第1集' },
    }) as ReturnType<typeof makeVideoAsset> & { videohub?: AssetVideoHubMetadata };
    seriesAsset.videohub = {
      kind: 'series',
      published: '2023-01-15',
    };

    data.addAssets([ordinaryAsset, movieAsset, seriesAsset]);

    await router.goto('/home');
    await authManager.load();

    const hub = new HubModel();
    await hub.load();

    expect(hub.clips.map((clip) => clip.id)).toEqual(['ordinary-1']);
    expect(hub.cinemaClips.map((clip) => clip.id)).toEqual(['cinema-movie-1', 'cinema-series-1']);
    expect(hub.pinned).toEqual(['刀哥夜谈']);

    const movieClip = hub.cinemaClips[0];
    const seriesClip = hub.cinemaClips[1];

    hub.play(movieClip);
    expect(hub.selected?.id).toBe('cinema-movie-1');

    hub.record(movieClip, 1200, 8880);
    expect(hub.history['cinema-movie-1']).toMatchObject({ time: 1200, duration: 8880 });

    hub.playQueue([movieClip, seriesClip]);
    expect(hub.selected?.id).toBe('cinema-movie-1');
    expect(hub.queue.map((clip) => clip.id)).toEqual(['cinema-movie-1', 'cinema-series-1']);

    organizerState.customAuthors.set('cinema-series-1', '修订导演');
    expect(hub.cinemaClips[1].author).toBe('修订导演');
    expect(hub.queue[1].author).toBe('修订导演');

    organizerState.hiddenIds.add('cinema-movie-1');
    expect(hub.cinemaClips.map((clip) => clip.id)).toEqual(['cinema-series-1']);
    expect(hub.selected).toBeNull();
    expect(hub.queue.map((clip) => clip.id)).toEqual(['cinema-series-1']);

    hub.destroy();
  });
});
