import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const TARGET_ORIGIN = 'http://127.0.0.1:18474';
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const MOBILE_VIEWPORT = { width: 390, height: 844 };

const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4AWP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
  'base64',
);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function validateTargetUrl(rawUrl) {
  if (rawUrl === undefined || rawUrl === '') {
    return TARGET_ORIGIN;
  }
  if (typeof rawUrl !== 'string' || rawUrl.trim().replace(/\/+$/, '') !== TARGET_ORIGIN) {
    throw new Error(`Invalid target URL. Only ${TARGET_ORIGIN} is allowed.`);
  }
  return TARGET_ORIGIN;
}

function resolveScreenshotsDir(rawDir) {
  if (typeof rawDir !== 'string' || !rawDir.trim()) {
    throw new Error('VH_SHOTS environment variable is required.');
  }
  const repoRoot = fs.realpathSync(path.resolve(import.meta.dirname, '..', '..'));
  const resolved = path.resolve(rawDir.trim());
  const rel = path.relative(repoRoot, resolved);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new Error('VH_SHOTS must be outside the repository.');
  }
  if (!fs.existsSync(resolved)) {
    throw new Error('VH_SHOTS directory does not exist.');
  }
  const realTarget = fs.realpathSync(resolved);
  const realRel = path.relative(repoRoot, realTarget);
  if (realRel === '' || (!realRel.startsWith('..') && !path.isAbsolute(realRel))) {
    throw new Error('VH_SHOTS resolves inside the repository.');
  }
  if (!fs.statSync(realTarget).isDirectory()) {
    throw new Error('VH_SHOTS must point to a directory.');
  }
  return realTarget;
}

function readRequiredCredentials() {
  const email = process.env.VH_EMAIL;
  const password = process.env.VH_PASSWORD;
  if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
    throw new Error('VH_EMAIL and VH_PASSWORD environment variables are required.');
  }
  return { email: email.trim(), password };
}

function isAllowedRequestUrl(requestUrl, baseUrl) {
  if (requestUrl.startsWith('blob:') || requestUrl.startsWith('data:') || requestUrl === 'about:blank') {
    return true;
  }
  try {
    return new URL(requestUrl).origin === baseUrl;
  } catch {
    return false;
  }
}

function summarizeExternalUrl(rawUrl) {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return 'invalid-url';
  }
}

async function waitForCondition(check, timeoutMs, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  let lastValue = null;
  while (Date.now() < deadline) {
    lastValue = await check();
    if (lastValue.done) {
      return lastValue;
    }
    await sleep(intervalMs);
  }
  return lastValue;
}

async function attachGuards(context, page, baseUrl, blockedOrigins, pageErrors, mutationAttempts) {
  page.setDefaultTimeout(12_000);
  page.on('pageerror', (error) => {
    pageErrors.push(String(error?.message ?? error));
  });
  page.on('websocket', (ws) => {
    if (!isAllowedRequestUrl(ws.url().replace(/^ws/, 'http'), baseUrl)) {
      blockedOrigins.push(summarizeExternalUrl(ws.url()));
    }
  });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const requestUrl = request.url();
    if (!isAllowedRequestUrl(requestUrl, baseUrl)) {
      blockedOrigins.push(summarizeExternalUrl(requestUrl));
      await route.abort('blockedbyclient');
      return;
    }
    const method = request.method();
    const pathname = new URL(requestUrl).pathname;
    const isWriteMethod = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
    const isProtectedMutationTarget =
      pathname.startsWith('/api/assets') ||
      pathname.startsWith('/api/albums') ||
      pathname.startsWith('/api/tags') ||
      pathname.startsWith('/api/user');
    if (isWriteMethod && isProtectedMutationTarget) {
      mutationAttempts.push(`${method} ${pathname}`);
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });
}

async function loginWithCredentials(context, page, baseUrl, credentials) {
  await page.goto(`${baseUrl}/auth/login`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main, form, #dashboard-navbar', { timeout: 10_000 }).catch(() => {});

  const loginTitle = await page.title();
  if (!loginTitle.includes('VideoHub')) {
    throw new Error(`Expected browser title to contain VideoHub on login page, got "${loginTitle}".`);
  }

  const emailInput = page.locator('#email');
  const passwordInput = page.locator('#password');
  const hasPasswordForm = (await emailInput.count()) > 0 && (await emailInput.isVisible());

  if (hasPasswordForm) {
    await emailInput.fill(credentials.email);
    await passwordInput.fill(credentials.password);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => !url.pathname.startsWith('/auth/login'), { timeout: 15_000 });
  } else if (new URL(page.url()).pathname.startsWith('/auth/login')) {
    const response = await context.request.post(`${baseUrl}/api/auth/login`, {
      data: {
        email: credentials.email,
        password: credentials.password,
      },
    });
    if (!response.ok()) {
      throw new Error(`API login failed with HTTP ${response.status()}.`);
    }
  }
}

async function assertNoHorizontalOverflow(page, phase) {
  const metrics = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    docScrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body ? document.body.scrollWidth : 0,
  }));
  const maxScrollWidth = Math.max(metrics.docScrollWidth, metrics.bodyScrollWidth);
  if (maxScrollWidth > metrics.innerWidth) {
    throw new Error(
      `Horizontal overflow detected (${phase}): scrollWidth=${maxScrollWidth} > innerWidth=${metrics.innerWidth}.`,
    );
  }
}

async function assertBrandLoaded(page, phase) {
  await page.locator('header [data-hub-mark] img').first().waitFor({ state: 'visible', timeout: 15_000 });
  const title = await page.title();
  if (!title.includes('VideoHub') || title.includes('Immich')) {
    throw new Error(`Unexpected document title during ${phase}: "${title}".`);
  }
}

async function waitForRealCoversLoaded(page, phase, minLoaded = 1) {
  const result = await waitForCondition(async () => {
    const stats = await page.evaluate(() => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const images = Array.from(document.querySelectorAll('img.clip-cover, img.hero-cover'));
      let visibleCount = 0;
      let loadedCount = 0;
      let brokenCount = 0;
      let pendingCount = 0;

      for (const img of images) {
        const rect = img.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          continue;
        }
        const intersectsViewport = rect.right > 0 && rect.left < vw && rect.bottom > 0 && rect.top < vh;
        if (!intersectsViewport) {
          continue;
        }
        visibleCount += 1;
        if (!img.complete) {
          pendingCount += 1;
        } else if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          loadedCount += 1;
        } else {
          brokenCount += 1;
        }
      }

      const cardCount = document.querySelectorAll('article.clip-card').length;
      return { cardCount, visibleCount, loadedCount, brokenCount, pendingCount };
    });

    const ready = stats.loadedCount >= minLoaded && stats.pendingCount === 0 && stats.brokenCount === 0;
    return { done: ready, stats };
  }, 15_000);

  if (!result?.done) {
    const s = result?.stats ?? {};
    throw new Error(
      `Real cover images did not finish loading during ${phase} (cards=${s.cardCount ?? 0}, visible=${s.visibleCount ?? 0}, loaded=${s.loadedCount ?? 0}, pending=${s.pendingCount ?? 0}, broken=${s.brokenCount ?? 0}).`,
    );
  }
  return result.stats;
}

async function navigateHubSection(page, targetView, viewport) {
  if (viewport.width < 768) {
    const mobileLabel = targetView === 'home' ? '首页' : targetView === 'library' ? '管理' : '历史';
    const navBtn = page
      .locator('nav[aria-label="手机底栏"]')
      .getByRole('link', { name: mobileLabel, exact: true })
      .first();
    await navBtn.waitFor({ state: 'visible', timeout: 8000 });
    await navBtn.click();
  } else {
    const desktopLabel = targetView === 'home' ? '首页' : targetView === 'library' ? '管理' : '历史';
    const navBtn = page
      .locator('header:has([data-hub-mark])')
      .getByRole('link', { name: desktopLabel, exact: true })
      .first();
    await navBtn.waitFor({ state: 'visible', timeout: 8000 });
    await navBtn.click();
  }

  if (targetView === 'library') {
    await page.locator('main button[aria-haspopup="listbox"]', { hasText: '来源' }).first().waitFor({ state: 'visible', timeout: 10_000 });
    await page.locator('main button[aria-haspopup="listbox"]', { hasText: '喜好' }).first().waitFor({ state: 'visible', timeout: 10_000 });
  } else if (targetView === 'history') {
    await page.locator('h1', { hasText: '历史' }).waitFor({ state: 'visible', timeout: 10_000 });
  } else {
    await page.locator('[role="tablist"][aria-label="视频平台"]').waitFor({ state: 'visible', timeout: 10_000 });
  }
}

async function readOverlayVideoState(page) {
  return page.evaluate(() => {
    const video = document.querySelector('[data-testid="home-player-overlay"] video');
    if (!video) {
      return null;
    }
    const rect = video.getBoundingClientRect();
    const sourceEl = video.querySelector('source');
    const src = video.currentSrc || video.getAttribute('src') || video.src || sourceEl?.src || '';
    return {
      visible: rect.width > 0 && rect.height > 0,
      src,
      paused: video.paused,
      currentTime: video.currentTime,
      readyState: video.readyState,
      errorCode: video.error ? video.error.code : null,
    };
  });
}

async function verifyHomePlaybackAndReturn(page, shotsDir) {
  const videoCardButton = page
    .locator('article.clip-card')
    .filter({ hasNot: page.locator('[title^="图文"]') })
    .locator('button.clip-thumb')
    .first();
  const fallbackButton = page.locator('article.clip-card button.clip-thumb').first();
  const playButton = (await videoCardButton.count()) > 0 ? videoCardButton : fallbackButton;
  await playButton.waitFor({ state: 'visible', timeout: 10_000 });
  await playButton.click();

  const overlay = page.locator('[data-testid="home-player-overlay"]');
  await overlay.waitFor({ state: 'visible', timeout: 10_000 });

  const playedClipTitle = (await overlay.locator('[data-testid="player-header-title"]').innerText().catch(() => '')).trim();

  const isSlideshow = (await overlay.locator('[data-testid="slideshow-stage"]').count()) > 0;
  if (isSlideshow) {
    await overlay.locator('[data-testid="slideshow-counter"]').waitFor({ state: 'visible', timeout: 8000 });
    await overlay
      .locator('[data-testid="slideshow-slide-image"], [data-testid="slideshow-slide-video"]')
      .first()
      .waitFor({ state: 'visible', timeout: 8000 });
  } else {
    const videoReady = await waitForCondition(async () => {
      const info = await readOverlayVideoState(page);
      if (info && info.errorCode !== null) {
        return { done: true, failed: true, info };
      }
      const ok = info && info.visible && Boolean(info.src) && info.readyState >= 2 && info.currentTime > 0.6;
      return { done: Boolean(ok), failed: false, info };
    }, 15_000);

    if (!videoReady?.done || videoReady.failed) {
      throw new Error(
        `Home player video did not advance past 0.6s cleanly (${JSON.stringify(videoReady?.info ?? null)}).`,
      );
    }
  }

  await overlay.locator('[data-testid="player-clean-screen"]').waitFor({ state: 'visible', timeout: 5000 });
  await overlay.locator('[data-testid="player-trash"]').waitFor({ state: 'visible', timeout: 5000 });

  await assertNoHorizontalOverflow(page, 'desktop-player');
  await page.screenshot({ path: path.join(shotsDir, 'desktop-player.png') });

  const returnButton = overlay.locator('[data-testid="player-close"]');
  await returnButton.waitFor({ state: 'visible', timeout: 5000 });
  await returnButton.click();

  await overlay.waitFor({ state: 'detached', timeout: 8000 });
  await page.locator('[role="tablist"][aria-label="视频平台"]').waitFor({ state: 'visible', timeout: 8000 });

  return playedClipTitle;
}

function getLibraryDropdownTrigger(page, triggerPattern) {
  const triggers = page.locator('main button[aria-haspopup="listbox"]');
  if (typeof triggerPattern === 'string') {
    return triggers
      .filter({ hasText: triggerPattern })
      .or(page.locator(`main button[aria-haspopup="listbox"][aria-label="${triggerPattern}"]`))
      .or(page.locator(`main button[aria-haspopup="listbox"][title="${triggerPattern}"]`))
      .first();
  }
  return triggers.filter({ hasText: triggerPattern }).first();
}

async function selectLibraryDropdownOption(page, triggerPattern, optionText, expectedTriggerText) {
  const trigger = getLibraryDropdownTrigger(page, triggerPattern);
  await trigger.waitFor({ state: 'visible', timeout: 5000 });
  await trigger.click();

  const listbox = page.locator('[role="listbox"][aria-label="筛选菜单"]');
  await listbox.waitFor({ state: 'visible', timeout: 5000 });
  const option = listbox.getByRole('option', { name: optionText, exact: true }).first();
  await option.waitFor({ state: 'visible', timeout: 5000 });
  await option.click();
  await listbox.waitFor({ state: 'detached', timeout: 5000 });

  const expectedTrigger = getLibraryDropdownTrigger(page, expectedTriggerText);
  await expectedTrigger.waitFor({ state: 'visible', timeout: 5000 });
  return expectedTrigger;
}

async function verifyLibraryAndPreferenceFilters(page, shotsDir) {
  await navigateHubSection(page, 'library', DESKTOP_VIEWPORT);
  await waitForRealCoversLoaded(page, 'desktop-library', 1);

  const initialCards = await waitForCondition(async () => {
    const count = await page.locator('article.clip-card').count();
    return { done: count >= 10, count };
  }, 10_000);

  if (!initialCards?.done) {
    throw new Error(`Expected at least 10 sample clips in 视频库, found ${initialCards?.count ?? 0}.`);
  }

  await page.locator('main button[aria-haspopup="listbox"]', { hasText: '来源' }).first().waitFor({ state: 'visible' });
  await page.locator('main button[aria-haspopup="listbox"]', { hasText: '喜好' }).first().waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '网格视图', exact: true }).first().waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '列表视图', exact: true }).first().waitFor({ state: 'visible' });

  const totalCount = initialCards.count;
  await assertNoHorizontalOverflow(page, 'desktop-library');
  await page.screenshot({ path: path.join(shotsDir, 'desktop-library.png') });

  await selectLibraryDropdownOption(page, /^(?:喜好|喜欢|特别喜欢|未标记)$/, '喜欢', '喜欢');
  const likedCount = await page.locator('article.clip-card').count();
  if (likedCount > totalCount) {
    throw new Error(`Preference filter 喜欢 returned more cards (${likedCount}) than total (${totalCount}).`);
  }

  await selectLibraryDropdownOption(page, '喜欢', '特别喜欢', '特别喜欢');
  const superLikedCount = await page.locator('article.clip-card').count();
  if (superLikedCount > totalCount) {
    throw new Error(`Preference filter 特别喜欢 returned more cards (${superLikedCount}) than total (${totalCount}).`);
  }

  await selectLibraryDropdownOption(page, '特别喜欢', '未标记', '未标记');
  const unmarkedCount = await page.locator('article.clip-card').count();
  if (unmarkedCount > totalCount) {
    throw new Error(`Preference filter 未标记 returned more cards (${unmarkedCount}) than total (${totalCount}).`);
  }

  await selectLibraryDropdownOption(page, '未标记', '全部喜好', '喜好');
  const restored = await waitForCondition(async () => {
    const count = await page.locator('article.clip-card').count();
    return { done: count === totalCount, count };
  }, 5000);
  if (!restored?.done) {
    throw new Error(`Restoring 全部喜好 filter expected ${totalCount} clips, got ${restored?.count ?? 0}.`);
  }

  return { totalCount, likedCount, superLikedCount, unmarkedCount };
}

async function verifyHistoryView(page, playedClipTitle, shotsDir, viewport, phase) {
  await navigateHubSection(page, 'history', viewport);

  const firstRow = page.locator('[data-testid^="library-row-"]').first();
  await firstRow.waitFor({ state: 'visible', timeout: 8000 });
  if (playedClipTitle) {
    await page
      .locator('[data-testid^="library-row-"]')
      .filter({ hasText: playedClipTitle })
      .first()
      .waitFor({ state: 'visible', timeout: 5000 });
  }

  await assertNoHorizontalOverflow(page, phase);
  if (phase === 'desktop-history') {
    await page.screenshot({ path: path.join(shotsDir, 'desktop-history.png') });
  }
}

function buildSyntheticAsset({
  id,
  ownerId,
  originalPath,
  originalFileName,
  author,
  title,
  tags,
  duration,
  fileCreatedAt,
  videohub,
}) {
  const hashLine = tags.map((tag) => `#${tag}`).join(' ');
  const description = `@${author}\n${title}${hashLine ? ` ${hashLine}` : ''}`;
  const asset = {
    id,
    ownerId,
    libraryId: null,
    type: 'VIDEO',
    originalPath,
    originalFileName,
    originalMimeType: 'video/mp4',
    thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
    checksum: `synth_${id.slice(-12)}`,
    createdAt: fileCreatedAt,
    updatedAt: fileCreatedAt,
    fileCreatedAt,
    fileModifiedAt: fileCreatedAt,
    localDateTime: fileCreatedAt,
    isFavorite: false,
    isArchived: false,
    isTrashed: false,
    isOffline: false,
    isEdited: false,
    hasMetadata: true,
    duration,
    visibility: 'timeline',
    width: 1920,
    height: 1080,
    livePhotoVideoId: null,
    duplicateId: null,
    stack: null,
    people: [],
    tags: [],
    exifInfo: {
      make: null,
      model: null,
      exifImageWidth: 1920,
      exifImageHeight: 1080,
      fileSizeInByte: 10_485_760,
      orientation: '1',
      dateTimeOriginal: fileCreatedAt,
      modifyDate: fileCreatedAt,
      timeZone: 'Asia/Shanghai',
      lensModel: null,
      fNumber: null,
      focalLength: null,
      iso: null,
      exposureTime: null,
      latitude: null,
      longitude: null,
      city: null,
      state: null,
      country: null,
      description,
      projectionType: null,
      rating: null,
    },
  };
  if (videohub) {
    asset.videohub = videohub;
  }
  return asset;
}

function buildSyntheticSearchAssets(ownerId) {
  const slideshowId = '00000000-0000-4000-8000-00000000d301';
  return [
    buildSyntheticAsset({
      id: slideshowId,
      ownerId,
      originalPath: '/videohub/douyin/slideshow/7400000000000000001.mp4',
      originalFileName: '7400000000000000001.mp4',
      author: '合成图文作者',
      title: '合成抖音图文合帖：秋日随拍精选',
      tags: ['图文', '摄影'],
      duration: '00:00:09.000',
      fileCreatedAt: '2026-12-21T10:00:00.000Z',
      videohub: {
        kind: 'slideshow',
        liked: true,
        published: '2026-12-21T10:00:00.000Z',
        slides: [
          { image: `/api/assets/${slideshowId}/thumbnail?size=preview&slide=1` },
          { image: `/api/assets/${slideshowId}/thumbnail?size=preview&slide=2` },
        ],
      },
    }),
    buildSyntheticAsset({
      id: '00000000-0000-4000-8000-00000000b101',
      ownerId,
      originalPath: '/videohub/bilibili/BV1xx411c7mD.mp4',
      originalFileName: 'BV1xx411c7mD.mp4',
      author: '合成B站作者甲',
      title: '合成B站测试视频：川西雪山航拍',
      tags: ['航拍', '风景'],
      duration: '00:08:42.000',
      fileCreatedAt: '2026-12-20T10:00:00.000Z',
    }),
    buildSyntheticAsset({
      id: '00000000-0000-4000-8000-00000000b102',
      ownerId,
      originalPath: '/videohub/bilibili/BV1yy411c8nE.mp4',
      originalFileName: 'BV1yy411c8nE.mp4',
      author: '合成B站作者乙',
      title: '合成B站测试视频：极简桌面分享',
      tags: ['桌面', '效率'],
      duration: '00:12:15.000',
      fileCreatedAt: '2026-12-19T10:00:00.000Z',
    }),
    buildSyntheticAsset({
      id: '00000000-0000-4000-8000-00000000y201',
      ownerId,
      originalPath: '/videohub/youtube/dQw4w9WgXcQ.mp4',
      originalFileName: 'dQw4w9WgXcQ.mp4',
      author: 'SynthCreatorOne',
      title: '合成YouTube测试视频：Tokyo Night Walk',
      tags: ['travel', '4k'],
      duration: '00:15:30.000',
      fileCreatedAt: '2026-12-18T10:00:00.000Z',
    }),
    buildSyntheticAsset({
      id: '00000000-0000-4000-8000-00000000y202',
      ownerId,
      originalPath: '/videohub/youtube/yt_synth_202.mp4',
      originalFileName: 'yt_synth_202.mp4',
      author: 'SynthCreatorTwo',
      title: '合成YouTube测试视频：Camera Gear Review',
      tags: ['camera', 'review'],
      duration: '00:10:05.000',
      fileCreatedAt: '2026-12-17T10:00:00.000Z',
    }),
  ];
}

async function runSyntheticPlatformSwitchTest(
  browser,
  storageState,
  baseUrl,
  shotsDir,
  blockedOrigins,
  pageErrors,
  onActivePage,
) {
  const mockMutationAttempts = [];
  const mockContext = await browser.newContext({
    storageState,
    viewport: DESKTOP_VIEWPORT,
    locale: 'zh-CN',
    colorScheme: 'dark',
  });
  const mockPage = await mockContext.newPage();
  onActivePage?.(mockPage);

  try {
    const meResponse = await mockContext.request.get(`${baseUrl}/api/users/me`);
    if (!meResponse.ok()) {
      throw new Error(`Failed to resolve current user id for synthetic test: HTTP ${meResponse.status()}.`);
    }
    const currentUser = await meResponse.json();
    const ownerId =
      typeof currentUser?.id === 'string' && currentUser.id ? currentUser.id : '00000000-0000-4000-8000-000000000001';
    const syntheticAssets = buildSyntheticSearchAssets(ownerId);

    await attachGuards(mockContext, mockPage, baseUrl, blockedOrigins, pageErrors, mockMutationAttempts);

    await mockPage.route('**/api/assets/00000000-0000-4000-8000-00000000*/thumbnail*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: TINY_PNG_BYTES,
      });
    });

    await mockPage.route('**/api/search/metadata', async (route) => {
      const request = route.request();
      if (request.method() !== 'POST') {
        await route.continue();
        return;
      }

      let body = {};
      try {
        body = request.postDataJSON() ?? {};
      } catch {
        body = {};
      }

      const pageNumber = Number(body.page ?? 1);
      if (body.cursor || (Number.isFinite(pageNumber) && pageNumber > 1)) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            albums: { total: 0, count: 0, items: [], facets: [] },
            assets: { total: 0, count: 0, items: [], facets: [], nextPage: null },
          }),
        });
        return;
      }

      const pathFilter = typeof body.originalPath === 'string' ? body.originalPath.toLowerCase() : '';
      let items = syntheticAssets;
      if (pathFilter.includes('bilibili')) {
        items = syntheticAssets.filter((item) => item.originalPath.includes('/bilibili/'));
      } else if (pathFilter.includes('youtube')) {
        items = syntheticAssets.filter((item) => item.originalPath.includes('/youtube/'));
      } else if (pathFilter.includes('douyin')) {
        items = syntheticAssets.filter((item) => item.originalPath.includes('/douyin/'));
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          albums: { total: 0, count: 0, items: [], facets: [] },
          assets: {
            total: items.length,
            count: items.length,
            items,
            facets: [],
            nextPage: null,
          },
        }),
      });
    });

    await mockPage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' });
    await mockPage.waitForURL((url) => url.pathname === '/home', { timeout: 15_000 });
    await assertBrandLoaded(mockPage, 'mock-home');

    const biliTitle = '合成B站测试视频：川西雪山航拍';
    const ytTitle = '合成YouTube测试视频：Tokyo Night Walk';
    const slideshowTitle = '合成抖音图文合帖：秋日随拍精选';
    const biliCards = mockPage.locator('article.clip-card', { hasText: biliTitle });
    const ytCards = mockPage.locator('article.clip-card', { hasText: ytTitle });
    const slideshowCards = mockPage.locator('article.clip-card', { hasText: slideshowTitle });

    await biliCards.first().waitFor({ state: 'visible', timeout: 12_000 });
    await ytCards.first().waitFor({ state: 'visible', timeout: 12_000 });
    await slideshowCards.first().waitFor({ state: 'visible', timeout: 12_000 });
    await waitForRealCoversLoaded(mockPage, 'mock-home-all', 2);

    const tablist = mockPage.locator('[role="tablist"][aria-label="视频平台"]');

    const biliTab = tablist.getByRole('tab', { name: '哔哩哔哩', exact: true }).first();
    await biliTab.click();
    await waitForCondition(async () => {
      const selected = await biliTab.getAttribute('aria-selected');
      const hasBili = (await biliCards.count()) > 0;
      const hasYt = (await ytCards.count()) > 0;
      return { done: selected === 'true' && hasBili && !hasYt };
    }, 5000);
    if ((await biliCards.count()) === 0 || (await ytCards.count()) !== 0) {
      throw new Error('Switching to 哔哩哔哩 tab on /home did not isolate Bilibili synthetic clips.');
    }
    await assertNoHorizontalOverflow(mockPage, 'mock-home-bilibili');

    const ytTab = tablist.getByRole('tab', { name: 'YouTube', exact: true }).first();
    await ytTab.click();
    await waitForCondition(async () => {
      const selected = await ytTab.getAttribute('aria-selected');
      const hasBili = (await biliCards.count()) > 0;
      const hasYt = (await ytCards.count()) > 0;
      return { done: selected === 'true' && hasYt && !hasBili };
    }, 5000);
    if ((await ytCards.count()) === 0 || (await biliCards.count()) !== 0) {
      throw new Error('Switching to YouTube tab on /home did not isolate YouTube synthetic clips.');
    }
    await assertNoHorizontalOverflow(mockPage, 'mock-home-youtube');

    const douyinTab = tablist.getByRole('tab', { name: '抖音', exact: true }).first();
    await douyinTab.click();
    await waitForCondition(async () => {
      const selected = await douyinTab.getAttribute('aria-selected');
      const hasSlideshow = (await slideshowCards.count()) > 0;
      const hasBili = (await biliCards.count()) > 0;
      return { done: selected === 'true' && hasSlideshow && !hasBili };
    }, 5000);
    await slideshowCards.first().locator('[title="图文 · 2 页"]').waitFor({ state: 'visible', timeout: 5000 });
    await slideshowCards.first().locator('button.clip-thumb').first().click();

    const mockOverlay = mockPage.locator('[data-testid="home-player-overlay"]');
    await mockOverlay.waitFor({ state: 'visible', timeout: 8000 });
    await mockOverlay.locator('[data-testid="slideshow-stage"]').waitFor({ state: 'visible', timeout: 8000 });
    await mockOverlay.locator('[data-testid="slideshow-counter"]', { hasText: '1 / 2' }).waitFor({
      state: 'visible',
      timeout: 5000,
    });
    await mockOverlay.locator('[data-testid="slideshow-next"]').click();
    await mockOverlay.locator('[data-testid="slideshow-counter"]', { hasText: '2 / 2' }).waitFor({
      state: 'visible',
      timeout: 5000,
    });
    await mockOverlay.locator('[data-testid="player-close"]').click();
    await mockOverlay.waitFor({ state: 'detached', timeout: 5000 });

    const allTab = mockPage.locator('header').getByRole('link', { name: '首页', exact: true });
    await allTab.click();
    await waitForCondition(async () => {
      const selected = await allTab.getAttribute('aria-current');
      const hasBili = (await biliCards.count()) > 0;
      const hasYt = (await ytCards.count()) > 0;
      return { done: selected === 'page' && hasBili && hasYt };
    }, 5000);
    if ((await biliCards.count()) === 0 || (await ytCards.count()) === 0) {
      throw new Error('Switching back to 综合 tab on /home did not restore both Bilibili and YouTube clips.');
    }

    await navigateHubSection(mockPage, 'library', DESKTOP_VIEWPORT);

    await selectLibraryDropdownOption(mockPage, '来源', '哔哩哔哩', '哔哩哔哩');
    const libBiliReady = await waitForCondition(async () => {
      const count = await mockPage.locator('article.clip-card').count();
      return { done: count === 2 && (await biliCards.count()) === 1 && (await ytCards.count()) === 0, count };
    }, 5000);
    if (!libBiliReady?.done) {
      throw new Error(`Library source filter 哔哩哔哩 expected 2 Bilibili clips, got ${libBiliReady?.count ?? 0}.`);
    }

    await selectLibraryDropdownOption(mockPage, '哔哩哔哩', 'YouTube', 'YouTube');
    const libYtReady = await waitForCondition(async () => {
      const count = await mockPage.locator('article.clip-card').count();
      return { done: count === 2 && (await ytCards.count()) === 1 && (await biliCards.count()) === 0, count };
    }, 5000);
    if (!libYtReady?.done) {
      throw new Error(`Library source filter YouTube expected 2 YouTube clips, got ${libYtReady?.count ?? 0}.`);
    }

    await selectLibraryDropdownOption(mockPage, 'YouTube', '抖音', '抖音');
    const libDouyinReady = await waitForCondition(async () => {
      const count = await mockPage.locator('article.clip-card').count();
      return { done: count === 1 && (await slideshowCards.count()) === 1, count };
    }, 5000);
    if (!libDouyinReady?.done) {
      throw new Error(`Library source filter 抖音 expected 1 slideshow clip, got ${libDouyinReady?.count ?? 0}.`);
    }

    await selectLibraryDropdownOption(mockPage, '抖音', '全部来源', '来源');
    const libAllReady = await waitForCondition(async () => {
      const count = await mockPage.locator('article.clip-card').count();
      return { done: count === 5, count };
    }, 5000);
    if (!libAllReady?.done) {
      throw new Error(`Library source filter 全部来源 expected 5 synthetic clips, got ${libAllReady?.count ?? 0}.`);
    }

    await mockPage.screenshot({ path: path.join(shotsDir, 'desktop-mock-platforms.png') });

    if (mockMutationAttempts.length > 0) {
      throw new Error(`Unexpected server write attempts during synthetic test: ${mockMutationAttempts.join(', ')}`);
    }
  } finally {
    await mockContext.close();
  }
}

async function run() {
  const args = process.argv.slice(2);
  if (args.length > 1) {
    throw new Error('Too many arguments. Usage: node ./home.mjs');
  }
  const baseUrl = validateTargetUrl(args[0] ?? process.env.VIDEOHUB_URL);
  const credentials = readRequiredCredentials();
  const shotsDir = resolveScreenshotsDir(process.env.VH_SHOTS);

  const pageErrors = [];
  const blockedOrigins = [];
  const serverMutations = [];
  let browser;
  let desktopContext;
  let desktopPage;
  let mobileContext;
  let mobilePage;
  let activePageForFailure;

  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });

    desktopContext = await browser.newContext({
      viewport: DESKTOP_VIEWPORT,
      locale: 'zh-CN',
      colorScheme: 'dark',
    });
    desktopPage = await desktopContext.newPage();
    activePageForFailure = desktopPage;
    await attachGuards(desktopContext, desktopPage, baseUrl, blockedOrigins, pageErrors, serverMutations);

    await loginWithCredentials(desktopContext, desktopPage, baseUrl, credentials);

    await desktopPage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' });
    await desktopPage.waitForURL((url) => url.pathname === '/home', { timeout: 15_000 });
    await assertBrandLoaded(desktopPage, 'desktop-home');
    const desktopAlbumText = (
      await desktopPage.locator('header:has([data-hub-mark]) a[href="/home?view=favorites"]').first().innerText()
    ).trim();
    if (!desktopAlbumText.includes('收藏')) {
      throw new Error(`Expected desktop sidebar label 收藏, got "${desktopAlbumText}".`);
    }
    await waitForRealCoversLoaded(desktopPage, 'desktop-home', 1);
    await assertNoHorizontalOverflow(desktopPage, 'desktop-home');
    await desktopPage.screenshot({ path: path.join(shotsDir, 'desktop-home.png') });

    const playedClipTitle = await verifyHomePlaybackAndReturn(desktopPage, shotsDir);
    await assertNoHorizontalOverflow(desktopPage, 'desktop-home-after-return');

    const libraryStats = await verifyLibraryAndPreferenceFilters(desktopPage, shotsDir);

    await verifyHistoryView(desktopPage, playedClipTitle, shotsDir, DESKTOP_VIEWPORT, 'desktop-history');

    await navigateHubSection(desktopPage, 'home', DESKTOP_VIEWPORT);
    await assertNoHorizontalOverflow(desktopPage, 'desktop-home-revisit');

    const storageState = await desktopContext.storageState();
    await desktopContext.close();
    desktopContext = undefined;
    desktopPage = undefined;

    mobileContext = await browser.newContext({
      storageState,
      viewport: MOBILE_VIEWPORT,
      hasTouch: true,
      isMobile: true,
      locale: 'zh-CN',
      colorScheme: 'dark',
    });
    mobilePage = await mobileContext.newPage();
    activePageForFailure = mobilePage;
    await attachGuards(mobileContext, mobilePage, baseUrl, blockedOrigins, pageErrors, serverMutations);

    await mobilePage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' });
    await mobilePage.waitForURL((url) => url.pathname === '/home', { timeout: 15_000 });
    await assertBrandLoaded(mobilePage, 'mobile-home');
    const mobileCollectionText = (
      await mobilePage.locator('nav[aria-label="手机底栏"] a[href="/home?view=favorites"]').first().innerText()
    ).trim();
    if (!mobileCollectionText.includes('收藏')) {
      throw new Error(`Expected mobile bottom nav label 收藏, got "${mobileCollectionText}".`);
    }
    await waitForRealCoversLoaded(mobilePage, 'mobile-home', 1);
    await assertNoHorizontalOverflow(mobilePage, 'mobile-home');
    await mobilePage.screenshot({ path: path.join(shotsDir, 'mobile-home.png') });

    await navigateHubSection(mobilePage, 'library', MOBILE_VIEWPORT);
    await waitForRealCoversLoaded(mobilePage, 'mobile-library', 1);
    await assertNoHorizontalOverflow(mobilePage, 'mobile-library');
    await mobilePage.screenshot({ path: path.join(shotsDir, 'mobile-library.png') });

    await verifyHistoryView(mobilePage, playedClipTitle, shotsDir, MOBILE_VIEWPORT, 'mobile-history');

    await mobileContext.close();
    mobileContext = undefined;
    mobilePage = undefined;

    await runSyntheticPlatformSwitchTest(browser, storageState, baseUrl, shotsDir, blockedOrigins, pageErrors, (page) => {
      activePageForFailure = page;
    });

    if (serverMutations.length > 0) {
      throw new Error(`Unexpected server write requests detected: ${serverMutations.join(', ')}`);
    }
    if (blockedOrigins.length > 0) {
      throw new Error(`Blocked unexpected external requests: ${Array.from(new Set(blockedOrigins)).join(', ')}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`Uncaught pageerror events detected (${pageErrors.length}): ${pageErrors[0]}`);
    }

    console.log(
      JSON.stringify({
        ok: true,
        sampleClipCount: libraryStats.totalCount,
        preferenceFilters: {
          liked: libraryStats.likedCount,
          superLiked: libraryStats.superLikedCount,
          unmarked: libraryStats.unmarkedCount,
        },
        desktopScreenshots: [
          'desktop-home.png',
          'desktop-player.png',
          'desktop-library.png',
          'desktop-history.png',
          'desktop-mock-platforms.png',
        ],
        mobileScreenshots: ['mobile-home.png', 'mobile-library.png'],
        horizontalOverflow: false,
        syntheticPlatformSwitchTested: true,
        syntheticSlideshowTested: true,
        serverMutations: 0,
        pageErrors: 0,
      }),
    );
  } catch (error) {
    if (activePageForFailure && shotsDir) {
      try {
        await activePageForFailure.screenshot({ path: path.join(shotsDir, 'failure.png') });
      } catch {}
    }
    throw error;
  } finally {
    await mobileContext?.close();
    await desktopContext?.close();
    await browser?.close();
  }
}

try {
  await run();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
