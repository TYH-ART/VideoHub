import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const TARGET_ORIGIN = 'http://127.0.0.1:18475';
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const MIN_EXPECTED_ASSETS = 4197;
const LIBRARY_BATCH_SIZE = 48;
const ASSET_ORIGINAL_PATH_RE = /^\/api\/assets\/[^/]+\/original$/;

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

function isOriginalAssetUrl(rawSrc, baseUrl) {
  if (typeof rawSrc !== 'string' || !rawSrc) {
    return false;
  }
  try {
    const parsed = new URL(rawSrc, baseUrl);
    return parsed.origin === baseUrl && ASSET_ORIGINAL_PATH_RE.test(parsed.pathname);
  } catch {
    return false;
  }
}

async function waitForCondition(check, timeoutMs, intervalMs = 200) {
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

function attachRequestTracker(page, metrics) {
  page.on('request', (request) => {
    const url = request.url();
    if (!url.startsWith(TARGET_ORIGIN)) {
      return;
    }
    const pathname = new URL(url).pathname;
    if (pathname === '/api/search/metadata') {
      metrics.searchInFlight += 1;
      metrics.searchMetadataRequests += 1;
      metrics.lastSearchActivityAt = Date.now();
    } else if (pathname.includes('/thumbnail')) {
      metrics.thumbnailRequests += 1;
    }
  });
  page.on('response', async (response) => {
    const url = response.url();
    if (!url.startsWith(TARGET_ORIGIN)) {
      return;
    }
    if (new URL(url).pathname !== '/api/search/metadata' || response.request().method() !== 'POST') {
      return;
    }
    metrics.pendingJsonReads += 1;
    try {
      const payload = await response.json();
      const items = Array.isArray(payload?.assets?.items) ? payload.assets.items : [];
      for (const item of items) {
        if (item && typeof item.id === 'string' && !item.isTrashed) {
          metrics.seenAssetIds.add(item.id);
        }
      }
    } catch {
    } finally {
      metrics.pendingJsonReads = Math.max(0, metrics.pendingJsonReads - 1);
      metrics.lastSearchActivityAt = Date.now();
    }
  });
  const finishSearch = (responseOrRequest) => {
    const url = responseOrRequest.url();
    if (!url.startsWith(TARGET_ORIGIN)) {
      return;
    }
    if (new URL(url).pathname === '/api/search/metadata') {
      metrics.searchInFlight = Math.max(0, metrics.searchInFlight - 1);
      metrics.lastSearchActivityAt = Date.now();
    }
  };
  page.on('requestfinished', finishSearch);
  page.on('requestfailed', finishSearch);
}

async function attachGuards(context, page, baseUrl, blockedOrigins, pageErrors, mutationAttempts) {
  page.setDefaultTimeout(15_000);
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
      pathname.startsWith('/api/user') ||
      pathname.startsWith('/api/api-keys');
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

async function assertBrandLoaded(page, phase) {
  await page.locator('header').filter({ hasText: 'VideoHub' }).first().waitFor({ state: 'visible', timeout: 15_000 });
  const title = await page.title();
  if (!title.includes('VideoHub') || title.includes('Immich')) {
    throw new Error(`Unexpected document title during ${phase}: "${title}".`);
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

async function waitForVisibleCoversLoaded(page, phase, minLoaded = 1) {
  const result = await waitForCondition(async () => {
    const stats = await page.evaluate(() => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const images = Array.from(document.querySelectorAll('img.clip-cover, img.hero-cover, article.clip-card img'));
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
      return { visibleCount, loadedCount, brokenCount, pendingCount };
    });
    return { done: stats.loadedCount >= minLoaded && stats.pendingCount === 0 && stats.brokenCount === 0, stats };
  }, 15_000);

  if (!result?.done) {
    const s = result?.stats ?? {};
    throw new Error(
      `Visible cover images did not load during ${phase} (visible=${s.visibleCount ?? 0}, loaded=${s.loadedCount ?? 0}, pending=${s.pendingCount ?? 0}, broken=${s.brokenCount ?? 0}).`,
    );
  }
}

async function waitForFullCatalogReady(page, metrics) {
  const ready = await waitForCondition(async () => {
    const sections = await Promise.all([
      page.locator('section[aria-label="哔哩哔哩"]').isVisible().catch(() => false),
      page.locator('section[aria-label="抖音"]').isVisible().catch(() => false),
      page.locator('section[aria-label="YouTube"]').isVisible().catch(() => false),
    ]);
    const settled =
      metrics.searchMetadataRequests > 0 &&
      metrics.searchInFlight === 0 &&
      metrics.pendingJsonReads === 0 &&
      Date.now() - metrics.lastSearchActivityAt >= 600 &&
      metrics.seenAssetIds.size >= MIN_EXPECTED_ASSETS;
    return { done: sections.every(Boolean) && settled, sections, assetCount: metrics.seenAssetIds.size };
  }, 60_000);

  if (!ready?.done) {
    throw new Error(
      `Home catalog did not finish loading >= ${MIN_EXPECTED_ASSETS} assets and all 3 sources (assetIds=${ready?.assetCount ?? 0}, bilibili/douyin/youtube=${JSON.stringify(ready?.sections ?? [])}).`,
    );
  }
  return ready.assetCount;
}

async function verifyHomeSourcesAndTabs(page, shotsDir) {
  await waitForVisibleCoversLoaded(page, 'full-home', 1);
  await assertNoHorizontalOverflow(page, 'full-home');
  await page.screenshot({ path: path.join(shotsDir, 'full-home.png') });

  const tablist = page.locator('[role="tablist"][aria-label="视频平台"]');
  for (const label of ['哔哩哔哩', '抖音', 'YouTube']) {
    const tab = tablist.getByRole('tab', { name: label, exact: true }).first();
    await tab.click();
    const switched = await waitForCondition(async () => {
      const selected = await tab.getAttribute('aria-selected');
      const sectionVisible = await page.locator(`section[aria-label="${label}"]`).isVisible().catch(() => false);
      const cardCount = await page.locator('article.clip-card').count();
      return { done: selected === 'true' && sectionVisible && cardCount > 0, cardCount };
    }, 6000);
    if (!switched?.done) {
      throw new Error(`Switching home tab to ${label} failed to render clips (count=${switched?.cardCount ?? 0}).`);
    }
  }

  const allTab = tablist.getByRole('tab', { name: '综合', exact: true }).first();
  await allTab.click();
  await page.locator('section[aria-label="哔哩哔哩"]').waitFor({ state: 'visible', timeout: 6000 });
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
      currentTime: video.currentTime,
      readyState: video.readyState,
      errorCode: video.error ? video.error.code : null,
    };
  });
}

async function verifyHomePlayback(page, baseUrl, shotsDir) {
  const playButton = page.locator('article.clip-card button.clip-thumb').first();
  await playButton.waitFor({ state: 'visible', timeout: 10_000 });
  await playButton.click();

  const overlay = page.locator('[data-testid="home-player-overlay"]');
  await overlay.waitFor({ state: 'visible', timeout: 10_000 });

  const videoReady = await waitForCondition(async () => {
    const info = await readOverlayVideoState(page);
    if (info && info.errorCode !== null) {
      return { done: true, failed: true, info };
    }
    const ok =
      info &&
      info.visible &&
      isOriginalAssetUrl(info.src, baseUrl) &&
      info.readyState >= 2 &&
      info.currentTime > 0.6;
    return { done: Boolean(ok), failed: false, info };
  }, 15_000);

  if (!videoReady?.done || videoReady.failed) {
    throw new Error(`Full-library home playback failed (${JSON.stringify(videoReady?.info ?? null)}).`);
  }

  await assertNoHorizontalOverflow(page, 'full-player');
  await page.screenshot({ path: path.join(shotsDir, 'full-player.png') });

  await overlay.locator('[data-testid="player-close"]').click();
  await overlay.waitFor({ state: 'detached', timeout: 8000 });
}

async function verifyFavorites(page, shotsDir) {
  const sidebar = page.locator('aside[aria-label="侧边导航"]');
  await sidebar.getByRole('link', { name: '收藏夹', exact: true }).first().click();
  await page.locator('aside[aria-label="收藏夹列表"]').waitFor({ state: 'visible', timeout: 10_000 });
  await page.locator('main h1').first().waitFor({ state: 'visible', timeout: 10_000 });
  await assertNoHorizontalOverflow(page, 'full-favorites');
  await page.screenshot({ path: path.join(shotsDir, 'full-favorites.png') });
}

async function verifyLibraryCount(page, shotsDir) {
  const sidebar = page.locator('aside[aria-label="侧边导航"]');
  const libraryButton = sidebar
    .locator('button[title="视频库"]')
    .or(sidebar.getByRole('button', { name: '视频库', exact: true }))
    .first();
  await libraryButton.waitFor({ state: 'visible', timeout: 8000 });
  await libraryButton.click();
  await page.locator('h1', { hasText: '视频库' }).waitFor({ state: 'visible', timeout: 10_000 });
  await page.locator('[role="group"][aria-label="喜好筛选"]').waitFor({ state: 'visible', timeout: 10_000 });

  const countResult = await waitForCondition(async () => {
    const count = await page.locator('article.clip-card').count();
    return { done: count >= LIBRARY_BATCH_SIZE, count };
  }, 15_000);

  if (!countResult?.done) {
    throw new Error(
      `Expected initial batch of ${LIBRARY_BATCH_SIZE} cards in 视频库, found ${countResult?.count ?? 0}.`,
    );
  }

  await waitForVisibleCoversLoaded(page, 'full-library', 1);
  await assertNoHorizontalOverflow(page, 'full-library');
  await page.screenshot({ path: path.join(shotsDir, 'full-library.png') });

  return countResult.count;
}

async function verifySettings(page, shotsDir) {
  const sidebar = page.locator('aside[aria-label="侧边导航"]');
  const settingsLink = sidebar
    .locator('a[title="设置"]')
    .or(sidebar.getByRole('link', { name: '设置', exact: true }))
    .first();
  await settingsLink.waitFor({ state: 'visible', timeout: 8000 });
  await settingsLink.click();
  await page.locator('main h1', { hasText: '设置' }).waitFor({ state: 'visible', timeout: 10_000 });
  await page.locator('section[aria-label="播放设置"]').waitFor({ state: 'visible', timeout: 10_000 });

  for (const forbidden of ['图库菜单', '照片时间线', 'API密钥', 'API 密钥', 'API Keys']) {
    if ((await page.getByText(forbidden, { exact: false }).count()) > 0) {
      throw new Error(`Forbidden text "${forbidden}" found on settings view.`);
    }
  }

  await assertNoHorizontalOverflow(page, 'full-settings');
  await page.screenshot({ path: path.join(shotsDir, 'full-settings.png') });
}

async function verifyVideoHubFeed(page, baseUrl, shotsDir) {
  const sidebar = page.locator('aside[aria-label="侧边导航"]');
  await sidebar.locator('a[href="/videohub"]').first().click();
  await page.waitForURL((url) => url.pathname === '/videohub', { timeout: 15_000 });
  await page.locator('[data-testid="videohub-root"]').waitFor({ state: 'visible', timeout: 10_000 });

  if ((await page.locator('[data-testid="videohub-root"] a[href="/photos"]').count()) > 0) {
    throw new Error('Unexpected /photos link inside immersive /videohub.');
  }

  const ready = await waitForCondition(async () => {
    const info = await page.evaluate(() => {
      const video = document.querySelector('[data-testid="videohub-root"] video');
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
        videoWidth: video.videoWidth,
        videoHeight: video.videoHeight,
        errorCode: video.error ? video.error.code : null,
      };
    });
    if (info && info.errorCode !== null) {
      return { done: true, failed: true, info };
    }
    const ok =
      info &&
      info.visible &&
      isOriginalAssetUrl(info.src, baseUrl) &&
      info.videoWidth > 0 &&
      info.videoHeight > 0 &&
      !info.paused &&
      info.readyState >= 2 &&
      info.currentTime > 0.3;
    return { done: Boolean(ok), failed: false, info };
  }, 15_000);

  if (!ready?.done || ready.failed) {
    throw new Error(`VideoHub playback failed (${JSON.stringify(ready?.info ?? null)}).`);
  }

  await page.screenshot({ path: path.join(shotsDir, 'full-videohub.png') });

  const backHome = page.locator('[data-testid="videohub-root"] [data-testid="back-home"]').first();
  await backHome.waitFor({ state: 'visible', timeout: 8000 });
  await backHome.click();
  await page.waitForURL((url) => url.pathname === '/home', { timeout: 12_000 });
  await assertBrandLoaded(page, 'full-return-home');
}

async function run() {
  const args = process.argv.slice(2);
  if (args.length > 1) {
    throw new Error('Too many arguments. Usage: node ./full.mjs');
  }
  const baseUrl = validateTargetUrl(args[0] ?? process.env.VIDEOHUB_URL);
  const credentials = readRequiredCredentials();
  const shotsDir = resolveScreenshotsDir(process.env.VH_SHOTS);

  const pageErrors = [];
  const blockedOrigins = [];
  const serverMutations = [];
  const metrics = {
    searchInFlight: 0,
    pendingJsonReads: 0,
    searchMetadataRequests: 0,
    thumbnailRequests: 0,
    lastSearchActivityAt: 0,
    seenAssetIds: new Set(),
  };
  let browser;
  let context;
  let page;

  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    context = await browser.newContext({
      viewport: DESKTOP_VIEWPORT,
      locale: 'zh-CN',
      colorScheme: 'dark',
    });
    page = await context.newPage();
    attachRequestTracker(page, metrics);
    await attachGuards(context, page, baseUrl, blockedOrigins, pageErrors, serverMutations);

    await loginWithCredentials(context, page, baseUrl, credentials);

    await page.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL((url) => url.pathname === '/home', { timeout: 15_000 });
    await assertBrandLoaded(page, 'full-home');
    const totalAssetIds = await waitForFullCatalogReady(page, metrics);

    await verifyHomeSourcesAndTabs(page, shotsDir);
    await verifyHomePlayback(page, baseUrl, shotsDir);
    await verifyFavorites(page, shotsDir);
    const libraryInitialCards = await verifyLibraryCount(page, shotsDir);
    await verifySettings(page, shotsDir);
    await verifyVideoHubFeed(page, baseUrl, shotsDir);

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
        totalAssetIds,
        libraryInitialCards,
        searchMetadataRequests: metrics.searchMetadataRequests,
        thumbnailRequests: metrics.thumbnailRequests,
        screenshots: [
          'full-home.png',
          'full-player.png',
          'full-favorites.png',
          'full-library.png',
          'full-settings.png',
          'full-videohub.png',
        ],
        serverMutations: 0,
        pageErrors: 0,
      }),
    );
  } catch (error) {
    if (page && shotsDir) {
      try {
        await page.screenshot({ path: path.join(shotsDir, 'failure.png') });
      } catch {}
    }
    throw error;
  } finally {
    await context?.close();
    await browser?.close();
  }
}

try {
  await run();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
