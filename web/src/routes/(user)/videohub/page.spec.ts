import '../../../app.css';
import { Route } from '#lib/route.ts';
import { adminUserId } from '#test/common/factories.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum } from '@immich/sdk';
import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

function makeDouyinAsset(overrides: Partial<ReturnType<typeof factory.asset>> = {}) {
  return factory.asset({
    ownerId: adminUserId,
    type: AssetTypeEnum.Video,
    originalPath: '/videohub/douyin/liked/7321098765432109001.mp4',
    exifInfo: {
      description: '@测试作者\n第一条测试标题 #话题一\n补充正文内容 #话题二',
    },
    ...overrides,
  });
}

test('redirects unauthenticated requests to login', async () => {
  document.cookie = 'immich_is_authenticated=; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  document.cookie = 'immich_is_authenticated=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';

  await expect(
    load({
      url: new URL('http://localhost/videohub'),
    } as never),
  ).rejects.toMatchObject({
    status: 307,
    location: Route.login({ continue: '/videohub' }),
  });
});

test('paginates searchMetadata, deduplicates douyin videos, parses description, and plays original URL', async ({
  api,
  render,
  settle,
  router,
}) => {
  await page.viewport(1280, 720);
  await router.goto('/videohub');

  const page1Assets = [
    makeDouyinAsset({
      id: 'asset-liked-1',
      originalPath: '/videohub/douyin/liked/7321098765432109001.mp4',
      exifInfo: { description: '@作者甲\n第一条视频 #日落\n傍晚微风 #海边' },
    }),
    makeDouyinAsset({
      id: 'asset-other-user',
      ownerId: 'someone-else',
      originalPath: '/videohub/douyin/liked/7321098765432109999.mp4',
    }),
    makeDouyinAsset({
      id: 'asset-not-douyin',
      originalPath: '/photos/7321098765432109888.mp4',
    }),
  ];
  const page2Assets = [
    makeDouyinAsset({
      id: 'asset-bookmarked-dup',
      originalPath: '/videohub/douyin/bookmarked/7321098765432109001.mp4',
      isFavorite: true,
      exifInfo: { description: '@作者甲\n第一条视频 #日落\n傍晚微风 #海边' },
    }),
    makeDouyinAsset({
      id: 'asset-bookmarked-2',
      originalPath: '/videohub/douyin/bookmarked/7321098765432109002.mp4',
      exifInfo: { description: '@作者乙\n第二条视频 #美食' },
    }),
  ];

  api.on({
    searchAssets: ({ body }) => ({
      json:
        body.page === 1
          ? {
              assets: {
                count: page1Assets.length,
                items: page1Assets,
                nextPage: '2',
                nextCursor: null,
              },
            }
          : {
              assets: {
                count: page2Assets.length,
                items: page2Assets,
                nextPage: null,
                nextCursor: null,
              },
            },
    }),
  });

  await render(Page, load);
  await settle();

  expect(api.searchAssets).toHaveBeenCalledWith({
    body: expect.objectContaining({
      type: AssetTypeEnum.Video,
      withExif: true,
      originalPath: '/videohub/douyin/',
      page: 1,
    }),
  });
  expect(api.searchAssets).toHaveBeenCalledWith({
    body: expect.objectContaining({
      type: AssetTypeEnum.Video,
      withExif: true,
      originalPath: '/videohub/douyin/',
      page: 2,
    }),
  });

  await expect.element(page.getByTestId('current-author')).toHaveTextContent('@作者甲');
  await expect.element(page.getByTestId('current-title')).toHaveTextContent('第一条视频');
  await expect.element(page.getByTestId('current-description')).toHaveTextContent('傍晚微风');
  await expect.element(page.getByTestId('badge-liked')).toBeVisible();
  await expect.element(page.getByTestId('badge-bookmarked')).toBeVisible();
  await expect.element(page.getByTestId('video-counter')).toHaveTextContent('1 / 2');

  const activeVideo = page.getByTestId('active-video').element() as HTMLVideoElement;
  expect(activeVideo.getAttribute('src')).toContain('/api/assets/asset-liked-1/original');

  const preloadVideo = page.getByTestId('preload-video').element() as HTMLVideoElement;
  expect(preloadVideo.getAttribute('src')).toContain('/api/assets/asset-bookmarked-2/original');
});

test('supports cursor pagination when nextCursor is returned', async ({ api, render, settle, router }) => {
  await page.viewport(1280, 720);
  await router.goto('/videohub');

  const item1 = makeDouyinAsset({
    id: 'cursor-1',
    originalPath: '/videohub/douyin/liked/7321098765432109101.mp4',
    exifInfo: { description: '@游标作者1\n第一条' },
  });
  const item2 = makeDouyinAsset({
    id: 'cursor-2',
    originalPath: '/videohub/douyin/liked/7321098765432109102.mp4',
    exifInfo: { description: '@游标作者2\n第二条' },
  });

  api.on({
    searchAssets: ({ body }) => ({
      json:
        body.cursor === 'cursor-token-2'
          ? { assets: { count: 1, items: [item2], nextPage: null, nextCursor: null } }
          : { assets: { count: 1, items: [item1], nextPage: null, nextCursor: 'cursor-token-2' } },
    }),
  });

  await render(Page, load);
  await settle();

  expect(api.searchAssets).toHaveBeenCalledWith({
    body: expect.objectContaining({ cursor: 'cursor-token-2', withExif: true }),
  });
  await expect.element(page.getByTestId('video-counter')).toHaveTextContent('1 / 2');
});

test('filters by liked, bookmarked, favorites, search query, and syncs favorites with updateAsset', async ({
  data,
  api,
  render,
  settle,
  router,
}) => {
  await page.viewport(1280, 720);
  await router.goto('/videohub');
  localStorage.clear();

  const likedVideo = makeDouyinAsset({
    id: 'liked-only',
    originalPath: '/videohub/douyin/liked/7321098765432109201.mp4',
    fileCreatedAt: '2026-01-02T00:00:00.000Z',
    isFavorite: false,
    exifInfo: { description: '@创作者A\n点赞目录视频 #旅行' },
  });
  const bookmarkedVideo = makeDouyinAsset({
    id: 'bookmarked-only',
    originalPath: '/videohub/douyin/bookmarked/7321098765432109202.mp4',
    fileCreatedAt: '2026-01-01T00:00:00.000Z',
    isFavorite: false,
    exifInfo: { description: '@创作者B\n收藏目录视频 #音乐' },
  });

  data.addAssets([likedVideo, bookmarkedVideo]);

  await render(Page, load);
  await settle();

  await expect.element(page.getByTestId('current-author')).toHaveTextContent('@创作者A');
  await expect.element(page.getByTestId('like-button')).toHaveAttribute('aria-pressed', 'false');
  await expect.element(page.getByTestId('favorite-button')).toHaveAttribute('aria-pressed', 'false');

  await page.getByTestId('like-button').click();
  await expect.element(page.getByTestId('like-button')).toHaveAttribute('aria-pressed', 'true');
  expect(JSON.parse(localStorage.getItem(`videohub:likes:${adminUserId}`) ?? '[]')).toEqual(['liked-only']);

  await page.getByTestId('favorite-button').click();
  await settle();

  expect(api.updateAsset).toHaveBeenCalledWith({
    params: { id: 'liked-only' },
    body: { isFavorite: true },
  });
  await expect.element(page.getByTestId('favorite-button')).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('tab', { name: /收藏目录/ }).click();
  await expect.element(page.getByTestId('current-author')).toHaveTextContent('@创作者B');
  await expect.element(page.getByTestId('like-button')).toHaveAttribute('aria-pressed', 'false');
  await expect.element(page.getByTestId('favorite-button')).toHaveAttribute('aria-pressed', 'false');

  await page.getByTestId('like-button').click();
  await expect.element(page.getByTestId('like-button')).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('tab', { name: /点赞/ }).click();
  await expect.element(page.getByTestId('video-counter')).toHaveTextContent('1 / 2');

  await page.getByRole('tab', { name: /收藏夹/ }).click();
  await expect.element(page.getByTestId('current-author')).toHaveTextContent('@创作者A');

  await page.getByRole('tab', { name: /全部/ }).click();
  await page.getByTestId('search-toggle').click();
  await userEvent.fill(page.getByTestId('search-input'), '音乐');
  await expect.element(page.getByTestId('search-result-count')).toHaveTextContent('1 条');
  await expect.element(page.getByTestId('current-author')).toHaveTextContent('@创作者B');
  localStorage.clear();
});

test('supports circular keyboard, wheel, and swipe navigation without arrow buttons, plus mute toggle', async ({
  data,
  render,
  settle,
  router,
}) => {
  await page.viewport(1280, 720);
  await router.goto('/videohub');

  data.addAssets([
    makeDouyinAsset({
      id: 'nav-1',
      originalPath: '/videohub/douyin/liked/7321098765432109301.mp4',
      fileCreatedAt: '2026-01-02T00:00:00.000Z',
      exifInfo: { description: '@第一作者\n视频一' },
    }),
    makeDouyinAsset({
      id: 'nav-2',
      originalPath: '/videohub/douyin/liked/7321098765432109302.mp4',
      fileCreatedAt: '2026-01-01T00:00:00.000Z',
      exifInfo: { description: '@第二作者\n视频二' },
    }),
  ]);

  await render(Page, load);
  await settle();

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  await expect.element(page.getByTestId('prev-button')).not.toBeInTheDocument();
  await expect.element(page.getByTestId('next-button')).not.toBeInTheDocument();
  await expect.element(page.getByTestId('current-author')).toHaveTextContent('@第一作者');
  await expect.element(page.getByTestId('mute-button')).toHaveAttribute('aria-pressed', 'false');

  await page.getByTestId('mute-button').click();
  await expect.element(page.getByTestId('mute-button')).toHaveAttribute('aria-pressed', 'true');

  await userEvent.keyboard('{ArrowDown}');
  await expect.element(page.getByTestId('current-author')).toHaveTextContent('@第二作者');

  await wait(220);
  await userEvent.keyboard('{ArrowUp}');
  await expect.element(page.getByTestId('current-author')).toHaveTextContent('@第一作者');

  await wait(500);
  const stage = page.getByTestId('video-stage').element();
  stage.dispatchEvent(new WheelEvent('wheel', { deltaY: 80, bubbles: true, cancelable: true }));
  await expect.element(page.getByTestId('current-author')).toHaveTextContent('@第二作者');

  await wait(420);
  stage.dispatchEvent(
    new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 500, bubbles: true }),
  );
  stage.dispatchEvent(
    new PointerEvent('pointermove', { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 380, bubbles: true }),
  );
  stage.dispatchEvent(
    new PointerEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 380, bubbles: true }),
  );
  await expect.element(page.getByTestId('current-author')).toHaveTextContent('@第一作者');

  await userEvent.keyboard('{m}');
  await expect.element(page.getByTestId('mute-button')).toHaveAttribute('aria-pressed', 'false');
});

test('uses immersive fullscreen layout without photos navbar or sidebar on desktop and mobile, with back-home link', async ({
  data,
  render,
  settle,
  router,
}) => {
  await page.viewport(1280, 720);
  await router.goto('/videohub');
  data.addAssets(
    makeDouyinAsset({
      id: 'layout-1',
      originalPath: '/videohub/douyin/liked/7321098765432109401.mp4',
      exifInfo: { description: '@桌面端作者\n桌面端播放' },
    }),
  );

  await render(Page, load);
  await settle();

  expect(document.querySelector('#dashboard-navbar')).toBeNull();
  expect(document.querySelector('[data-testid="sidebar-parent"]')).toBeNull();
  await expect.element(page.getByTestId('mobile-back-photos')).not.toBeInTheDocument();
  await expect.element(page.getByTestId('back-home')).toBeVisible();
  await expect.element(page.getByTestId('back-home')).toHaveAttribute('href', Route.hub());
  await expect.element(page.getByTestId('douyin-info-panel')).toBeVisible();
  await expect.element(page.getByTestId('prev-button')).not.toBeInTheDocument();
  await expect.element(page.getByTestId('next-button')).not.toBeInTheDocument();

  const desktopTrash = page.getByTestId('trash-button').element();
  const desktopMute = page.getByTestId('mute-button').element();
  expect(desktopTrash.nextElementSibling).toBe(desktopMute);
  expect(desktopMute.getBoundingClientRect().top).toBeGreaterThan(desktopTrash.getBoundingClientRect().bottom);
  expect(desktopMute.getBoundingClientRect().bottom).toBeLessThanOrEqual(720);

  await page.viewport(390, 844);
  await settle();

  expect(document.querySelector('#dashboard-navbar')).toBeNull();
  expect(document.querySelector('[data-testid="sidebar-parent"]')).toBeNull();
  await expect.element(page.getByTestId('mobile-back-photos')).not.toBeInTheDocument();
  await expect.element(page.getByTestId('prev-button')).not.toBeInTheDocument();
  await expect.element(page.getByTestId('next-button')).not.toBeInTheDocument();
  await expect.element(page.getByTestId('back-home')).toBeVisible();
  await expect.element(page.getByTestId('back-home')).toHaveAttribute('href', Route.hub());
  await expect.element(page.getByTestId('mobile-info-button')).toBeVisible();

  const mobileTrash = page.getByTestId('trash-button').element();
  const mobileMute = page.getByTestId('mute-button').element();
  const mobileInfo = page.getByTestId('mobile-info-button').element();
  expect(mobileTrash.nextElementSibling).toBe(mobileMute);
  expect(mobileMute.nextElementSibling).toBe(mobileInfo);
  expect(mobileMute.getBoundingClientRect().top).toBeGreaterThan(mobileTrash.getBoundingClientRect().bottom);
  expect(mobileInfo.getBoundingClientRect().top).toBeGreaterThan(mobileMute.getBoundingClientRect().bottom);
  expect(mobileInfo.getBoundingClientRect().bottom).toBeLessThanOrEqual(844);

  await page.getByTestId('mobile-info-button').click();
  await expect.element(page.getByTestId('douyin-info-drawer')).toBeVisible();
  await page.getByTestId('douyin-info-drawer-close').click();
  await expect.element(page.getByTestId('douyin-info-drawer')).not.toBeInTheDocument();

  await page.viewport(1280, 720);
});

test('renders slideshow carousel without requesting asset original when videohub.slides is present', async ({
  data,
  render,
  settle,
  router,
}) => {
  await page.viewport(1280, 720);
  await router.goto('/videohub');

  const slideshowAsset = makeDouyinAsset({
    id: 'slideshow-1',
    originalPath: '/videohub/douyin/slideshow/7445566778899001122.mp4',
    exifInfo: { description: '@图文作者\n图文标题' },
  }) as ReturnType<typeof factory.asset> & { videohub?: Record<string, unknown> };
  slideshowAsset.videohub = {
    kind: 'slideshow',
    published: '',
    slides: [
      { image: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' },
      { image: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' },
    ],
  };

  data.addAssets([slideshowAsset]);

  await render(Page, load);
  await settle();

  await expect.element(page.getByTestId('active-video')).not.toBeInTheDocument();
  await expect.element(page.getByTestId('slideshow-stage')).toBeVisible();
  await expect.element(page.getByTestId('slideshow-counter')).toHaveTextContent('1 / 2');
  await expect.element(page.getByTestId('current-source-badge')).toHaveAttribute('aria-label', '抖音图文');
  await expect.element(page.getByRole('img', { name: '抖音图文' })).toBeVisible();
  await expect.element(page.getByTestId('video-counter')).toHaveTextContent('1 / 1');

  await page.getByTestId('slideshow-next').click();
  await expect.element(page.getByTestId('slideshow-counter')).toHaveTextContent('2 / 2');

  await page.getByTestId('slideshow-segment').nth(0).click();
  await expect.element(page.getByTestId('slideshow-counter')).toHaveTextContent('1 / 2');

  await userEvent.keyboard('{ArrowRight}');
  await expect.element(page.getByTestId('slideshow-counter')).toHaveTextContent('2 / 2');

  await userEvent.keyboard('{ArrowLeft}');
  await expect.element(page.getByTestId('slideshow-counter')).toHaveTextContent('1 / 2');
});

test('supports clean screen mode, trash with undo, and excludes movie and series assets', async ({
  data,
  render,
  settle,
  router,
}) => {
  localStorage.clear();
  await page.viewport(1280, 720);
  await router.goto('/videohub');

  const movieAsset = makeDouyinAsset({
    id: 'cinema-movie-1',
    originalPath: '/videohub/movie/7321098765432109500.mp4',
    fileCreatedAt: '2026-01-04T00:00:00.000Z',
  }) as ReturnType<typeof factory.asset> & { videohub?: Record<string, unknown> };
  movieAsset.videohub = { kind: 'movie' };

  const seriesAsset = makeDouyinAsset({
    id: 'cinema-series-1',
    originalPath: '/videohub/series/7321098765432109501.mp4',
    fileCreatedAt: '2026-01-03T00:00:00.000Z',
  }) as ReturnType<typeof factory.asset> & { videohub?: Record<string, unknown> };
  seriesAsset.videohub = { kind: 'series' };

  data.addAssets([
    movieAsset,
    seriesAsset,
    makeDouyinAsset({
      id: 'feed-1',
      originalPath: '/videohub/douyin/liked/7321098765432109502.mp4',
      fileCreatedAt: '2026-01-02T00:00:00.000Z',
      exifInfo: { description: '@作者一\n第一条作品' },
    }),
    makeDouyinAsset({
      id: 'feed-2',
      originalPath: '/videohub/douyin/liked/7321098765432109503.mp4',
      fileCreatedAt: '2026-01-01T00:00:00.000Z',
      exifInfo: { description: '@作者二\n第二条作品' },
    }),
  ]);

  await render(Page, load);
  await settle();

  await expect.element(page.getByTestId('video-counter')).toHaveTextContent('1 / 2');
  await expect.element(page.getByTestId('current-title')).toHaveTextContent('第一条作品');

  await page.getByTestId('clean-screen-button').click();
  await expect.element(page.getByTestId('exit-clean-screen')).toBeVisible();
  await expect.element(page.getByTestId('videohub-top-bar')).not.toBeInTheDocument();
  await expect.element(page.getByTestId('current-title')).not.toBeInTheDocument();
  await expect.element(page.getByTestId('trash-button')).not.toBeInTheDocument();

  await userEvent.keyboard('{ArrowDown}');
  await userEvent.keyboard('{Escape}');
  await expect.element(page.getByTestId('exit-clean-screen')).not.toBeInTheDocument();
  await expect.element(page.getByTestId('videohub-top-bar')).toBeVisible();
  await expect.element(page.getByTestId('video-counter')).toHaveTextContent('2 / 2');
  await expect.element(page.getByTestId('current-title')).toHaveTextContent('第二条作品');

  await page.getByTestId('trash-button').click();
  await settle();
  if (document.querySelector('[data-testid="videohub-remove-confirm-button"]')) {
    await page.getByTestId('videohub-remove-confirm-button').click();
  }

  await expect.element(page.getByTestId('video-counter')).toHaveTextContent('1 / 1');
  await expect.element(page.getByTestId('videohub-undo-toast')).toBeVisible();
  await page.getByTestId('videohub-undo-button').click();
  await expect.element(page.getByTestId('video-counter')).toHaveTextContent('2 / 2');
  await expect.element(page.getByTestId('videohub-undo-toast')).not.toBeInTheDocument();
  await expect.element(page.getByTestId('current-title')).toHaveTextContent('第二条作品');

  localStorage.clear();
});
