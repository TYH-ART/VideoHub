import { expect, test, type Page, type Route } from '@playwright/test';
import { buildSyntheticWebmBuffer } from './synthetic-video.ts';

interface MockFeedItem {
  id: string;
  source: 'douyin' | 'bilibili' | 'youtube' | 'aigc';
  title: string | null;
  author: string | null;
  description: string | null;
  tags: string[] | null;
  published_at: string | null;
  like_count: number | null;
}

const SYNTHETIC_FEED: MockFeedItem[] = [
  {
    id: 'bilibili:bv101',
    source: 'bilibili',
    title: 'B站技术分享：前端架构拆解',
    author: '极客工坊',
    description: '深度拆解现代播放器架构与缓存设计',
    tags: ['前端', '架构'],
    published_at: '2026-12-20T08:00:00Z',
    like_count: 320,
  },
  {
    id: 'douyin:1001:main',
    source: 'douyin',
    title: '海边日落真的太治愈了 #日落 #海边',
    author: '旅拍日记',
    description:
      '海边日落真的太治愈了 #日落 #海边\n傍晚的海风特别温柔，沿着海岸线一路散步到天边泛起晚霞，记录慢下来的瞬间。\n远处的灯塔慢慢亮起，海浪声让人彻底安静下来，下周还会再来这里吹风看海。 #治愈 #Vlog',
    tags: ['日落', '海边', '治愈', 'Vlog', '风景', '周末出行'],
    published_at: '2026-12-28T18:30:00Z',
    like_count: 15800,
  },
  {
    id: 'douyin:1002:minimal',
    source: 'douyin',
    title: null,
    author: null,
    description: null,
    tags: null,
    published_at: null,
    like_count: null,
  },
  {
    id: 'douyin:1003:third',
    source: 'douyin',
    title: '城市夜景延时摄影',
    author: '夜行摄影',
    description: '高空俯瞰城市灯海，霓虹流动',
    tags: ['夜景', '延时'],
    published_at: '2026-12-30T21:00:00Z',
    like_count: 890,
  },
  {
    id: 'youtube:yt201',
    source: 'youtube',
    title: 'Ambient Modular Synth',
    author: 'SoundLab',
    description: 'Live modular performance in studio',
    tags: ['synth', 'ambient'],
    published_at: '2026-12-18T12:00:00Z',
    like_count: 45,
  },
  {
    id: 'aigc:ai301',
    source: 'aigc',
    title: '薄荷霓虹赛博流光',
    author: 'AIGC Creator',
    description: '全流程生成式短片实验',
    tags: ['AIGC', '赛博'],
    published_at: '2026-12-31T09:00:00Z',
    like_count: 660,
  },
];

let syntheticVideoBuffer: Buffer;

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route('**/api/feed', async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '[]',
    });
  });
  await page.goto('/');
  syntheticVideoBuffer = await buildSyntheticWebmBuffer(page, 4000);
  await context.close();
});

async function setupApiMocks(
  page: Page,
  options: {
    feed?: MockFeedItem[];
    feedStatus?: number;
    brokenVideoIds?: string[];
  } = {},
) {
  const feedData = options.feed ?? SYNTHETIC_FEED;
  const brokenSet = new Set(options.brokenVideoIds ?? []);
  const requestedVideoPaths: string[] = [];

  await page.route('**/api/feed', async (route: Route) => {
    if (options.feedStatus && options.feedStatus >= 400) {
      await route.fulfill({
        status: options.feedStatus,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'feed unavailable' }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(feedData),
    });
  });

  await page.route('**/api/video/**', async (route: Route) => {
    const url = new URL(route.request().url());
    requestedVideoPaths.push(url.pathname);
    const encodedId = url.pathname.replace('/api/video/', '');
    const decodedId = decodeURIComponent(encodedId);

    if (brokenSet.has(decodedId)) {
      await route.fulfill({
        status: 404,
        contentType: 'text/plain',
        body: 'not found',
      });
      return;
    }

    const rangeHeader = route.request().headers()['range'];
    const total = syntheticVideoBuffer.length;
    if (rangeHeader) {
      const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
      const start = match ? Number(match[1]) : 0;
      const end = match && match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
      const chunk = syntheticVideoBuffer.subarray(start, end + 1);
      await route.fulfill({
        status: 206,
        headers: {
          'Content-Type': 'video/webm',
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': String(chunk.length),
        },
        body: chunk,
      });
      return;
    }

    await route.fulfill({
      status: 200,
      headers: {
        'Content-Type': 'video/webm',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(total),
      },
      body: syntheticVideoBuffer,
    });
  });

  return { requestedVideoPaths };
}

test('boots directly into douyin feed, dedupes metadata, encodes id, and maintains preload budget', async ({
  page,
}) => {
  const { requestedVideoPaths } = await setupApiMocks(page);
  await page.goto('/');

  const activeVideo = page.getByTestId('active-video');
  await expect(activeVideo).toBeVisible();
  await expect(activeVideo).toHaveAttribute('data-video-id', 'douyin:1001:main');
  await expect(activeVideo).toHaveAttribute('src', '/api/video/douyin%3A1001%3Amain');
  await expect(activeVideo).toHaveCSS('object-fit', 'contain');
  await expect(activeVideo).toHaveAttribute('playsinline', '');

  await expect(page.getByTestId('current-title')).toHaveText('海边日落真的太治愈了');
  await expect(page.getByTestId('current-description')).not.toContainText('海边日落真的太治愈了');
  await expect(page.getByTestId('current-author')).toHaveText('@旅拍日记');

  const tagsRow = page.getByTestId('current-tags');
  const tagFlexWrap = await tagsRow.evaluate((el) => getComputedStyle(el).flexWrap);
  expect(tagFlexWrap).toBe('nowrap');

  await page.getByTestId('description-toggle').click();
  const maxHeight = await page.getByTestId('current-description').evaluate((el) => getComputedStyle(el).maxHeight);
  expect(maxHeight).not.toBe('none');
  await page.getByTestId('description-toggle').click();

  const allVideos = page.locator('video');
  await expect(allVideos).toHaveCount(2);

  const preloadVideo = page.getByTestId('preload-video');
  await expect(preloadVideo).toHaveAttribute('data-preload-id', 'douyin:1002:minimal');
  await expect(preloadVideo).toHaveAttribute('preload', 'metadata');

  expect(requestedVideoPaths.some((path) => path.includes('douyin%3A1001%3Amain'))).toBe(true);

  const noHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(noHorizontalOverflow).toBe(true);
});

test('supports tap-to-unmute, single-click play/pause, circular switching, and anti-multi-skip wheel', async ({
  page,
}) => {
  await setupApiMocks(page);
  await page.goto('/');

  const activeVideo = page.getByTestId('active-video');
  await expect(activeVideo).toHaveAttribute('data-video-id', 'douyin:1001:main');

  const isMutedInitially = await activeVideo.evaluate((el: HTMLVideoElement) => el.muted);
  expect(isMutedInitially).toBe(true);

  await page.getByTestId('unmute-pill').click();
  await expect(page.getByTestId('unmute-pill')).toHaveCount(0);
  const afterUnmute = await activeVideo.evaluate((el: HTMLVideoElement) => ({
    muted: el.muted,
    currentSrc: el.currentSrc,
    paused: el.paused,
  }));
  expect(afterUnmute.muted).toBe(false);
  expect(afterUnmute.currentSrc).toContain('/api/video/douyin%3A1001%3Amain');
  expect(afterUnmute.paused).toBe(false);

  const mobileSourceTrigger = page.getByTestId('mobile-source-trigger');
  await expect(mobileSourceTrigger).toBeVisible();
  await expect(mobileSourceTrigger).toContainText('抖音');
  await expect(page.getByTestId('favorite-button')).toContainText('收藏');
  await expect(page.getByTestId('platform-like-count')).toContainText('1.6万');

  await expect
    .poll(async () => activeVideo.evaluate((el: HTMLVideoElement) => !el.paused && el.currentTime > 0))
    .toBe(true);

  await page.getByTestId('video-stage').click({ position: { x: 180, y: 360 } });
  await expect(page.getByTestId('paused-indicator')).toBeVisible();
  const pausedAfterClick = await activeVideo.evaluate((el: HTMLVideoElement) => el.paused);
  expect(pausedAfterClick).toBe(true);

  await page.getByTestId('video-stage').click({ position: { x: 180, y: 360 } });
  await expect(page.getByTestId('paused-indicator')).toHaveCount(0);

  await page.getByTestId('video-stage').dispatchEvent('wheel', { deltaY: 120 });
  await page.getByTestId('video-stage').dispatchEvent('wheel', { deltaY: 120 });
  await page.getByTestId('video-stage').dispatchEvent('wheel', { deltaY: 120 });
  await expect(page.getByTestId('active-video')).toHaveAttribute('data-video-id', 'douyin:1002:minimal');
  await expect(page.locator('video')).toHaveCount(2);

  await page.waitForTimeout(220);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('active-video')).toHaveAttribute('data-video-id', 'douyin:1003:third');

  await page.getByTestId('next-button').click();
  await expect(page.getByTestId('active-video')).toHaveAttribute('data-video-id', 'douyin:1001:main');

  await page.getByTestId('prev-button').click();
  await expect(page.getByTestId('active-video')).toHaveAttribute('data-video-id', 'douyin:1003:third');
});

test('dragging progress scrubber seeks without switching video', async ({ page }) => {
  await setupApiMocks(page);
  await page.goto('/');

  const activeVideo = page.getByTestId('active-video');
  await expect(activeVideo).toHaveAttribute('data-video-id', 'douyin:1001:main');
  await expect
    .poll(async () => activeVideo.evaluate((el: HTMLVideoElement) => el.duration))
    .toBeGreaterThan(0);

  const scrubber = page.getByTestId('progress-scrubber');
  await expect
    .poll(async () => Number((await scrubber.getAttribute('aria-valuemax')) ?? '0'))
    .toBeGreaterThan(0);
  const box = await scrubber.boundingBox();
  expect(box).not.toBeNull();

  const startX = box!.x + box!.width * 0.1;
  const endX = box!.x + box!.width * 0.75;
  const y = box!.y + box!.height / 2;

  await page.mouse.move(startX, y);
  await page.mouse.down();
  await page.mouse.move(endX, y - 90, { steps: 6 });
  await page.mouse.up();

  await expect(page.getByTestId('active-video')).toHaveAttribute('data-video-id', 'douyin:1001:main');
  const currentTime = await activeVideo.evaluate((el: HTMLVideoElement) => el.currentTime);
  expect(currentTime).toBeGreaterThan(1.5);
});

test('filters by source, searches across metadata, persists favorites, and pauses when hidden', async ({
  page,
}) => {
  await setupApiMocks(page);
  await page.goto('/');

  await page.getByTestId('favorite-button').click();
  await expect(page.getByTestId('favorite-button')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('favorite-button')).toContainText('已收藏');

  await page.getByTestId('mobile-source-trigger').click();
  await page.locator('[data-mobile-source-option="favorites"]').click();
  await expect(page.getByTestId('active-video')).toHaveAttribute('data-video-id', 'douyin:1001:main');

  await page.reload();
  await page.getByTestId('mobile-source-trigger').click();
  await page.locator('[data-mobile-source-option="favorites"]').click();
  await expect(page.getByTestId('active-video')).toHaveAttribute('data-video-id', 'douyin:1001:main');

  await page.getByTestId('mobile-source-trigger').click();
  await page.locator('[data-mobile-source-option="all"]').click();
  await page.getByTestId('search-toggle').click();
  await page.getByTestId('search-input').fill('SoundLab');
  await expect(page.getByTestId('active-video')).toHaveAttribute('data-video-id', 'youtube:yt201');
  await expect(page.getByTestId('search-result-count')).toHaveText('1 条');

  await page.getByTestId('search-input').fill('赛博');
  await expect(page.getByTestId('active-video')).toHaveAttribute('data-video-id', 'aigc:ai301');
  await expect
    .poll(async () => page.getByTestId('active-video').evaluate((el: HTMLVideoElement) => !el.paused))
    .toBe(true);

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });

  await expect(page.getByTestId('paused-indicator')).toBeVisible();
});

test('handles playback failure, empty feed, and API error states clearly', async ({ page }) => {
  await setupApiMocks(page, { brokenVideoIds: ['douyin:1001:main'] });
  await page.goto('/');

  await expect(page.getByTestId('playback-error')).toBeVisible();
  await page.getByTestId('playback-next').click();
  await expect(page.getByTestId('active-video')).toHaveAttribute('data-video-id', 'douyin:1002:minimal');

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await setupApiMocks(page, { feed: [] });
  await page.goto('/');
  await expect(page.getByTestId('feed-empty')).toBeVisible();

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await setupApiMocks(page, { feedStatus: 500 });
  await page.goto('/');
  await expect(page.getByTestId('feed-error')).toBeVisible();
});

test('adapts cleanly on desktop viewport without overflow', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setupApiMocks(page);
  await page.goto('/');

  await expect(page.getByTestId('active-video')).toHaveAttribute('data-video-id', 'douyin:1001:main');
  await expect(page.locator('[data-source-tab="youtube"]')).toBeVisible();
  await page.locator('[data-source-tab="youtube"]').click();
  await expect(page.getByTestId('active-video')).toHaveAttribute('data-video-id', 'youtube:yt201');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(overflow).toBe(true);
});
