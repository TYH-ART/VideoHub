import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const TARGET_ORIGIN = 'http://127.0.0.1:18474';
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const MOBILE_VIEWPORT = { width: 390, height: 844 };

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
  await page.locator('header').filter({ hasText: 'VideoHub' }).first().waitFor({ state: 'visible', timeout: 15_000 });
  const title = await page.title();
  if (!title.includes('VideoHub') || title.includes('Immich')) {
    throw new Error(`Unexpected document title during ${phase}: "${title}".`);
  }
}

async function waitForVisibleCoversIfPresent(page, phase) {
  const result = await waitForCondition(async () => {
    const stats = await page.evaluate(() => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const images = Array.from(document.querySelectorAll('img.clip-cover, img.hero-cover, main img'));
      let visibleCount = 0;
      let pendingCount = 0;
      let brokenCount = 0;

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
        } else if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
          brokenCount += 1;
        }
      }
      return { visibleCount, pendingCount, brokenCount };
    });

    return { done: stats.pendingCount === 0 && stats.brokenCount === 0, stats };
  }, 12_000);

  if (!result?.done) {
    const s = result?.stats ?? {};
    throw new Error(
      `Visible cover images failed during ${phase} (visible=${s.visibleCount ?? 0}, pending=${s.pendingCount ?? 0}, broken=${s.brokenCount ?? 0}).`,
    );
  }
}

async function fetchRealSampleSeed(context, baseUrl) {
  const meResponse = await context.request.get(`${baseUrl}/api/users/me`);
  if (!meResponse.ok()) {
    throw new Error(`Failed to fetch user profile: HTTP ${meResponse.status()}.`);
  }
  const user = await meResponse.json();
  const userId = typeof user?.id === 'string' && user.id ? user.id : 'anonymous';

  const searchResponse = await context.request.post(`${baseUrl}/api/search/metadata`, {
    data: {
      type: 'VIDEO',
      withExif: true,
      size: 20,
      page: 1,
    },
  });
  if (!searchResponse.ok()) {
    throw new Error(`Failed to fetch real video samples: HTTP ${searchResponse.status()}.`);
  }
  const payload = await searchResponse.json();
  const items = Array.isArray(payload?.assets?.items) ? payload.assets.items : [];
  const seenStems = new Set();
  const sampleIds = [];
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || item.isTrashed) {
      continue;
    }
    const stem = typeof item.originalFileName === 'string' && item.originalFileName ? item.originalFileName : item.id;
    if (seenStems.has(stem)) {
      continue;
    }
    seenStems.add(stem);
    sampleIds.push(item.id);
    if (sampleIds.length >= 3) {
      break;
    }
  }

  if (sampleIds.length === 0) {
    throw new Error('Expected at least 1 real video sample ID for compact favorite seeding.');
  }

  return { userId, sampleIds };
}

async function seedIsolatedFavoriteGroup(context, userId, sampleIds) {
  const tempFolder = {
    id: 'qa-temp-folder',
    name: 'QA临时收藏分组',
    ids: sampleIds,
  };

  await context.addInitScript(
    ({ uid, folder }) => {
      try {
        localStorage.setItem(`videohub:folders:${uid}`, JSON.stringify([folder]));
      } catch {}
    },
    { uid: userId, folder: tempFolder },
  );
}

async function assertNoGalleryOrApiKeys(page, viewport, phase) {
  const forbiddenItems = ['图库菜单', '照片时间线', 'API密钥', 'API 密钥', 'API Keys'];
  for (const label of forbiddenItems) {
    const count = await page.getByText(label, { exact: false }).count();
    if (count > 0) {
      throw new Error(`Forbidden UI item "${label}" found during ${phase}.`);
    }
  }

  const forbiddenNavLinks = await page
    .locator('aside a[href="/photos"], aside a[href="/albums"], aside a[href="/explore"], nav a[href="/photos"]')
    .count();
  if (forbiddenNavLinks > 0) {
    throw new Error(`Forbidden gallery navigation links found during ${phase}.`);
  }

  if (viewport.width >= 768) {
    const accountTrigger = page.getByRole('button', { name: '账号菜单', exact: true }).first();
    if ((await accountTrigger.count()) > 0 && (await accountTrigger.isVisible())) {
      await accountTrigger.click();
      const accountMenu = page.getByRole('menu', { name: '账号菜单', exact: true }).first();
      await accountMenu.waitFor({ state: 'visible', timeout: 5000 });
      for (const label of forbiddenItems) {
        if ((await accountMenu.getByText(label, { exact: false }).count()) > 0) {
          throw new Error(`Forbidden item "${label}" found inside account menu during ${phase}.`);
        }
      }
      if ((await accountMenu.locator('a[href="/photos"], a[href="/albums"], a[href="/explore"]').count()) > 0) {
        throw new Error(`Forbidden gallery link found inside account menu during ${phase}.`);
      }
      await page.keyboard.press('Escape');
      await accountMenu.waitFor({ state: 'detached', timeout: 5000 });
    }
  }
}

async function verifyRedirectAndCapture(page, baseUrl, sourcePath, expectedView, viewport, shotsDir, shotName) {
  await page.goto(`${baseUrl}${sourcePath}`, { waitUntil: 'domcontentloaded' });
  await page.waitForURL(
    (url) => url.pathname === '/home' && url.searchParams.get('view') === expectedView,
    { timeout: 15_000 },
  );

  await assertBrandLoaded(page, shotName);

  if (expectedView === 'favorites') {
    const tempFolderName = 'QA临时收藏分组';
    const folderTrigger =
      viewport.width < 768
        ? page.getByRole('button', { name: new RegExp(tempFolderName) }).first()
        : page.locator('aside[aria-label="收藏夹列表"]').getByRole('button', { name: tempFolderName, exact: true }).first();
    await folderTrigger.waitFor({ state: 'visible', timeout: 12_000 });
    await folderTrigger.click();
    await page.locator('main h1', { hasText: tempFolderName }).waitFor({ state: 'visible', timeout: 8000 });
    await waitForVisibleCoversIfPresent(page, shotName);
  } else {
    await page.locator('main h1', { hasText: '设置' }).waitFor({ state: 'visible', timeout: 10_000 });
    await page.locator('section[aria-label="播放设置"]').waitFor({ state: 'visible', timeout: 10_000 });
  }

  await assertNoGalleryOrApiKeys(page, viewport, shotName);
  await assertNoHorizontalOverflow(page, shotName);
  await page.screenshot({ path: path.join(shotsDir, shotName) });
}

async function run() {
  const args = process.argv.slice(2);
  if (args.length > 1) {
    throw new Error('Too many arguments. Usage: node ./compact.mjs');
  }
  const baseUrl = validateTargetUrl(args[0] ?? process.env.VIDEOHUB_URL);
  const credentials = readRequiredCredentials();
  const shotsDir = resolveScreenshotsDir(process.env.VH_SHOTS);

  const pageErrors = [];
  const blockedOrigins = [];
  const serverMutations = [];
  let browser;
  let authContext;
  let desktopContext;
  let mobileContext;
  let activePageForFailure;

  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });

    authContext = await browser.newContext({
      viewport: DESKTOP_VIEWPORT,
      locale: 'zh-CN',
      colorScheme: 'dark',
    });
    const authPage = await authContext.newPage();
    activePageForFailure = authPage;
    await attachGuards(authContext, authPage, baseUrl, blockedOrigins, pageErrors, serverMutations);

    await loginWithCredentials(authContext, authPage, baseUrl, credentials);
    const { userId, sampleIds } = await fetchRealSampleSeed(authContext, baseUrl);
    const baseStorageState = await authContext.storageState();
    await authContext.close();
    authContext = undefined;

    desktopContext = await browser.newContext({
      storageState: baseStorageState,
      viewport: DESKTOP_VIEWPORT,
      locale: 'zh-CN',
      colorScheme: 'dark',
    });
    await seedIsolatedFavoriteGroup(desktopContext, userId, sampleIds);
    const desktopPage = await desktopContext.newPage();
    activePageForFailure = desktopPage;
    await attachGuards(desktopContext, desktopPage, baseUrl, blockedOrigins, pageErrors, serverMutations);

    await verifyRedirectAndCapture(
      desktopPage,
      baseUrl,
      '/favorites',
      'favorites',
      DESKTOP_VIEWPORT,
      shotsDir,
      'fav-desktop.png',
    );
    await verifyRedirectAndCapture(
      desktopPage,
      baseUrl,
      '/user-settings',
      'settings',
      DESKTOP_VIEWPORT,
      shotsDir,
      'settings-desktop.png',
    );

    await desktopContext.close();
    desktopContext = undefined;

    mobileContext = await browser.newContext({
      storageState: baseStorageState,
      viewport: MOBILE_VIEWPORT,
      hasTouch: true,
      isMobile: true,
      locale: 'zh-CN',
      colorScheme: 'dark',
    });
    await seedIsolatedFavoriteGroup(mobileContext, userId, sampleIds);
    const mobilePage = await mobileContext.newPage();
    activePageForFailure = mobilePage;
    await attachGuards(mobileContext, mobilePage, baseUrl, blockedOrigins, pageErrors, serverMutations);

    await verifyRedirectAndCapture(
      mobilePage,
      baseUrl,
      '/favorites',
      'favorites',
      MOBILE_VIEWPORT,
      shotsDir,
      'fav-mobile.png',
    );
    await verifyRedirectAndCapture(
      mobilePage,
      baseUrl,
      '/user-settings',
      'settings',
      MOBILE_VIEWPORT,
      shotsDir,
      'settings-mobile.png',
    );

    await mobileContext.close();
    mobileContext = undefined;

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
        seededSampleCount: sampleIds.length,
        redirectsVerified: ['/favorites->/home?view=favorites', '/user-settings->/home?view=settings'],
        screenshots: ['fav-desktop.png', 'fav-mobile.png', 'settings-desktop.png', 'settings-mobile.png'],
        noGalleryMenu: true,
        noPhotosTimeline: true,
        noApiKeys: true,
        horizontalOverflow: false,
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
    await authContext?.close();
    await browser?.close();
  }
}

try {
  await run();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
