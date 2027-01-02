import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const TARGET_ORIGIN = 'http://127.0.0.1:18474';
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const GESTURE_COOLDOWN_MS = 550;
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

async function readActiveVideo(page) {
  return page.evaluate(() => {
    const videos = Array.from(document.querySelectorAll('video'));
    if (videos.length === 0) {
      return null;
    }
    let best = null;
    let bestScore = -1;
    for (const video of videos) {
      const rect = video.getBoundingClientRect();
      const visibleWidth = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
      const visibleHeight = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
      const visibleArea = visibleWidth * visibleHeight;
      const score = visibleArea * 10 + (video.paused ? 0 : 2) + (video.readyState >= 2 ? 1 : 0);
      if (score > bestScore) {
        bestScore = score;
        const sourceElement = video.querySelector('source');
        const src = video.currentSrc || video.getAttribute('src') || video.src || sourceElement?.src || '';
        best = {
          src,
          paused: video.paused,
          ended: video.ended,
          currentTime: video.currentTime,
          duration: Number.isFinite(video.duration) ? video.duration : 0,
          readyState: video.readyState,
          networkState: video.networkState,
          videoWidth: video.videoWidth,
          videoHeight: video.videoHeight,
          rectWidth: rect.width,
          rectHeight: rect.height,
          visibleArea,
          errorCode: video.error ? video.error.code : null,
        };
      }
    }
    return best;
  });
}

function formatVideoDiagnostics(info) {
  if (!info) {
    return 'no <video> element found';
  }
  return [
    `hasSrc=${Boolean(info.src)}`,
    `paused=${info.paused}`,
    `readyState=${info.readyState}`,
    `networkState=${info.networkState}`,
    `videoSize=${info.videoWidth}x${info.videoHeight}`,
    `rectSize=${Math.round(info.rectWidth)}x${Math.round(info.rectHeight)}`,
    `currentTime=${info.currentTime.toFixed(3)}`,
    `errorCode=${info.errorCode ?? 'none'}`,
  ].join(', ');
}

async function ensurePlayableVideoActive(page, baseUrl, stepNext, maxSteps = 5) {
  for (let step = 0; step <= maxSteps; step += 1) {
    const settled = await waitForCondition(async () => {
      const info = await readActiveVideo(page);
      if (info && info.errorCode !== null) {
        return { done: true, failed: true, kind: 'video', info };
      }
      if (info && isOriginalAssetUrl(info.src, baseUrl)) {
        return { done: true, failed: false, kind: 'video', info };
      }
      const slideshowCount = await page
        .locator('[data-testid="videohub-root"] [data-testid="slideshow-stage"]')
        .count();
      if (slideshowCount > 0) {
        const counterVisible = await page
          .locator('[data-testid="videohub-root"] [data-testid="slideshow-counter"]')
          .isVisible()
          .catch(() => false);
        if (counterVisible) {
          return { done: true, failed: false, kind: 'slideshow' };
        }
      }
      return { done: false };
    }, 6000);

    if (settled?.failed) {
      throw new Error(`Media error before video playback (${formatVideoDiagnostics(settled.info)}).`);
    }
    if (settled?.kind === 'video') {
      return;
    }
    if (step < maxSteps) {
      await sleep(GESTURE_COOLDOWN_MS);
      await stepNext();
    }
  }
}

async function waitForPlayingOriginalVideo(page, baseUrl, phase) {
  const readyResult = await waitForCondition(async () => {
    const info = await readActiveVideo(page);
    if (info && info.errorCode !== null) {
      return { done: true, failed: true, info };
    }
    const ready =
      info &&
      isOriginalAssetUrl(info.src, baseUrl) &&
      info.visibleArea > 0 &&
      info.rectWidth > 0 &&
      info.rectHeight > 0 &&
      info.videoWidth > 0 &&
      info.videoHeight > 0 &&
      !info.paused &&
      info.readyState >= 2;
    return { done: Boolean(ready), failed: false, info };
  }, 15_000);

  if (!readyResult?.done || readyResult.failed) {
    throw new Error(
      `Video failed to start playing with /api/assets/.../original during ${phase} (${formatVideoDiagnostics(readyResult?.info)}).`,
    );
  }

  const initialTime = readyResult.info.currentTime;
  const advanceResult = await waitForCondition(async () => {
    const info = await readActiveVideo(page);
    if (info && info.errorCode !== null) {
      return { done: true, failed: true, info };
    }
    const advanced = info && !info.paused && info.currentTime > initialTime + 0.05;
    return { done: Boolean(advanced), failed: false, info };
  }, 5000);

  if (!advanceResult?.done || advanceResult.failed) {
    throw new Error(
      `Video currentTime did not advance during ${phase} (${formatVideoDiagnostics(advanceResult?.info)}).`,
    );
  }

  return advanceResult.info;
}

async function waitForVideoSwitchWithFrame(page, baseUrl, previousSrc, shouldMatch, timeoutMs = 12_000) {
  return waitForCondition(async () => {
    const info = await readActiveVideo(page);
    if (!shouldMatch) {
      const slideshowVisible = await page
        .locator('[data-testid="videohub-root"] [data-testid="slideshow-stage"]')
        .isVisible()
        .catch(() => false);
      if (slideshowVisible) {
        const mediaVisible = await page
          .locator(
            '[data-testid="videohub-root"] [data-testid="slideshow-slide-image"], [data-testid="videohub-root"] [data-testid="slideshow-slide-video"]',
          )
          .first()
          .isVisible()
          .catch(() => false);
        if (mediaVisible) {
          return { done: true, failed: false, isSlideshow: true, info: null };
        }
      }
    }
    if (!info || !isOriginalAssetUrl(info.src, baseUrl)) {
      return { done: false, failed: false, info };
    }
    const matched = shouldMatch ? info.src === previousSrc : info.src !== previousSrc;
    if (!matched) {
      return { done: false, failed: false, info };
    }
    if (info.errorCode !== null) {
      return { done: true, failed: true, info };
    }
    const hasFrame =
      info.visibleArea > 0 &&
      info.rectWidth > 0 &&
      info.rectHeight > 0 &&
      info.videoWidth > 0 &&
      info.videoHeight > 0 &&
      info.readyState >= 2;
    return { done: Boolean(hasFrame), failed: false, info };
  }, timeoutMs);
}

async function findVisibleLocator(locator, viewport) {
  const count = await locator.count();
  for (let i = 0; i < count; i += 1) {
    const candidate = locator.nth(i);
    const box = await candidate.boundingBox();
    if (
      box &&
      box.width > 0 &&
      box.height > 0 &&
      box.x >= 0 &&
      box.x + box.width <= viewport.width + 1 &&
      box.y >= 0 &&
      box.y + box.height <= viewport.height + 1
    ) {
      return { locator: candidate, box };
    }
  }
  return null;
}

async function cdpSwipe(cdp, startX, startY, endX, endY, steps = 12, stepDelayMs = 15) {
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: startX, y: startY, radiusX: 1, radiusY: 1, force: 1, id: 0 }],
  });
  for (let i = 1; i <= steps; i += 1) {
    const progress = i / steps;
    const x = Math.round(startX + (endX - startX) * progress);
    const y = Math.round(startY + (endY - startY) * progress);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y, radiusX: 1, radiusY: 1, force: 1, id: 0 }],
    });
    await sleep(stepDelayMs);
  }
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
}

async function verifySliderSeek(page, cdp, expectedSrc) {
  const sliderMatch = await findVisibleLocator(page.getByRole('slider'), MOBILE_VIEWPORT);
  if (!sliderMatch || sliderMatch.box.width <= 4) {
    throw new Error('Visible progress slider not found on mobile VideoHub page.');
  }

  const durationReady = await waitForCondition(async () => {
    const info = await readActiveVideo(page);
    const ok = info && info.src === expectedSrc && Number.isFinite(info.duration) && info.duration > 0;
    return { done: Boolean(ok), info };
  }, 5000);

  if (!durationReady?.done) {
    throw new Error(`Video duration unavailable before slider seek (${formatVideoDiagnostics(durationReady?.info)}).`);
  }

  const beforeInfo = durationReady.info;
  const { box } = sliderMatch;
  const duration = beforeInfo.duration;
  const currentRatio = Math.min(0.95, Math.max(0.02, beforeInfo.currentTime / duration));
  const targetRatio = currentRatio > 0.5 ? 0.2 : 0.65;
  const expectedTime = duration * targetRatio;
  const startX = Math.round(box.x + Math.max(2, Math.min(box.width - 2, box.width * currentRatio)));
  const targetX = Math.round(box.x + Math.max(2, Math.min(box.width - 2, box.width * targetRatio)));
  const centerY = Math.round(box.y + box.height / 2);

  await sleep(GESTURE_COOLDOWN_MS);
  await cdpSwipe(cdp, startX, centerY, targetX, centerY, 10, 15);

  const requireLargeDelta = Math.abs(beforeInfo.currentTime - expectedTime) > 0.6;
  const tolerance = Math.max(2.5, duration * 0.22);
  const seekResult = await waitForCondition(async () => {
    const info = await readActiveVideo(page);
    if (!info) {
      return { done: false, failed: false, reason: 'missing video', info };
    }
    if (info.src !== expectedSrc) {
      return { done: true, failed: true, reason: 'src changed during slider seek', info };
    }
    if (info.errorCode !== null) {
      return { done: true, failed: true, reason: 'media error during slider seek', info };
    }
    const jumped = !requireLargeDelta || Math.abs(info.currentTime - beforeInfo.currentTime) > 0.3;
    const nearTarget = Math.abs(info.currentTime - expectedTime) <= tolerance;
    return { done: jumped && nearTarget, failed: false, reason: 'time did not jump near target', info };
  }, 5000);

  if (!seekResult?.done || seekResult.failed) {
    throw new Error(
      `Mobile progress slider drag failed (${seekResult?.reason ?? 'timeout'}): ${formatVideoDiagnostics(seekResult?.info)}`,
    );
  }

  const seekedTime = seekResult.info.currentTime;
  const resumeResult = await waitForCondition(async () => {
    const info = await readActiveVideo(page);
    if (!info) {
      return { done: false, failed: false, info };
    }
    if (info.src !== expectedSrc || info.errorCode !== null) {
      return { done: true, failed: true, info };
    }
    const resumed = !info.paused && info.currentTime > seekedTime + 0.05;
    return { done: Boolean(resumed), failed: false, info };
  }, 5000);

  if (!resumeResult?.done || resumeResult.failed) {
    throw new Error(
      `Video did not resume playback after slider drag (${formatVideoDiagnostics(resumeResult?.info)}).`,
    );
  }
}

async function verifyFavoriteToggle(page) {
  const buttonMatch = await findVisibleLocator(page.locator('[data-testid="favorite-button"]'), MOBILE_VIEWPORT);
  if (!buttonMatch) {
    throw new Error('Visible favorite button not found on mobile VideoHub page.');
  }

  const button = buttonMatch.locator;
  const initialPressed = await button.getAttribute('aria-pressed');
  if (initialPressed !== 'true' && initialPressed !== 'false') {
    throw new Error(`Favorite button has unexpected aria-pressed state: ${String(initialPressed)}.`);
  }
  const toggledPressed = initialPressed === 'true' ? 'false' : 'true';

  const isAssetUpdateResponse = (response) => {
    if (response.request().method() !== 'PATCH') {
      return false;
    }
    try {
      const pathname = new URL(response.url()).pathname;
      return /^\/api\/assets\/[^/]+$/.test(pathname);
    } catch {
      return false;
    }
  };

  await sleep(GESTURE_COOLDOWN_MS);
  const [firstUpdate] = await Promise.all([
    page.waitForResponse(isAssetUpdateResponse, { timeout: 10_000 }),
    button.click(),
  ]);
  if (!firstUpdate.ok()) {
    throw new Error(`First favorite update failed with HTTP ${firstUpdate.status()}.`);
  }

  const firstState = await waitForCondition(async () => {
    const current = await button.getAttribute('aria-pressed');
    const isDisabled = await button.isDisabled();
    return { done: current === toggledPressed && !isDisabled, current };
  }, 5000);
  if (!firstState?.done) {
    throw new Error(
      `Favorite state did not change from ${initialPressed} to ${toggledPressed} (got ${String(firstState?.current)}).`,
    );
  }

  await sleep(GESTURE_COOLDOWN_MS);
  const [secondUpdate] = await Promise.all([
    page.waitForResponse(isAssetUpdateResponse, { timeout: 10_000 }),
    button.click(),
  ]);
  if (!secondUpdate.ok()) {
    throw new Error(`Second favorite update failed with HTTP ${secondUpdate.status()}.`);
  }

  const restoredState = await waitForCondition(async () => {
    const current = await button.getAttribute('aria-pressed');
    const isDisabled = await button.isDisabled();
    return { done: current === initialPressed && !isDisabled, current };
  }, 5000);
  if (!restoredState?.done) {
    throw new Error(
      `Favorite state did not restore to ${initialPressed} (got ${String(restoredState?.current)}).`,
    );
  }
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
  } else if (!new URL(page.url()).pathname.startsWith('/photos')) {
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

function attachGuards(context, page, baseUrl, blockedOrigins, pageErrors) {
  page.setDefaultTimeout(12_000);
  page.on('pageerror', (error) => {
    pageErrors.push(String(error?.message ?? error));
  });
  page.on('websocket', (ws) => {
    if (!isAllowedRequestUrl(ws.url().replace(/^ws/, 'http'), baseUrl)) {
      blockedOrigins.push(summarizeExternalUrl(ws.url()));
    }
  });
  return context.route('**/*', async (route) => {
    const requestUrl = route.request().url();
    if (isAllowedRequestUrl(requestUrl, baseUrl)) {
      await route.continue();
      return;
    }
    blockedOrigins.push(summarizeExternalUrl(requestUrl));
    await route.abort('blockedbyclient');
  });
}

async function verifyMobileInfoDrawer(page) {
  const infoBtnMatch = await findVisibleLocator(
    page.locator('[data-testid="videohub-root"] [data-testid="mobile-info-button"]'),
    MOBILE_VIEWPORT,
  );
  if (!infoBtnMatch) {
    throw new Error('Visible mobile info button not found on VideoHub page.');
  }

  await sleep(GESTURE_COOLDOWN_MS);
  await infoBtnMatch.locator.click();

  const drawer = page.locator('[data-testid="douyin-info-drawer"]');
  await drawer.waitFor({ state: 'visible', timeout: 5000 });

  const closeBtn = drawer.locator('[data-testid="douyin-info-drawer-close"]');
  await closeBtn.waitFor({ state: 'visible', timeout: 5000 });
  await closeBtn.click();
  await drawer.waitFor({ state: 'detached', timeout: 5000 });
}

async function assertHomeBrandAndTitle(page, phase) {
  await page.locator('header [data-hub-mark] img').first().waitFor({ state: 'visible', timeout: 15_000 });
  const title = await page.title();
  if (!title.includes('VideoHub') || title.includes('Immich')) {
    throw new Error(`Unexpected document title during ${phase}: "${title}".`);
  }
}

async function assertVideoHubNoPhotosNav(page, phase) {
  const photosLinkCount = await page.locator('[data-testid="videohub-root"] a[href="/photos"]').count();
  if (photosLinkCount > 0) {
    throw new Error(`Expected no /photos navigation link inside /videohub during ${phase}.`);
  }
}

async function run() {
  const args = process.argv.slice(2);
  if (args.length > 1) {
    throw new Error('Too many arguments. Usage: node ./native.mjs');
  }
  const baseUrl = validateTargetUrl(args[0] ?? process.env.VIDEOHUB_URL);
  const credentials = readRequiredCredentials();
  const shotsDir = resolveScreenshotsDir(process.env.VH_SHOTS);

  const pageErrors = [];
  const blockedOrigins = [];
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
    await attachGuards(desktopContext, desktopPage, baseUrl, blockedOrigins, pageErrors);

    await loginWithCredentials(desktopContext, desktopPage, baseUrl, credentials);

    await desktopPage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' });
    await desktopPage.waitForURL((url) => url.pathname === '/home', { timeout: 15_000 });
    await assertHomeBrandAndTitle(desktopPage, 'desktop-home');

    const desktopSidebar = desktopPage.locator('header:has([data-hub-mark])');
    await desktopSidebar.waitFor({ state: 'visible', timeout: 10_000 });

    const sidebarVideoHubLink = desktopSidebar.locator('a[href="/videohub"]').first();
    await sidebarVideoHubLink.waitFor({ state: 'visible', timeout: 8000 });
    const sidebarEntryText = (await sidebarVideoHubLink.innerText()).trim();
    if (!sidebarEntryText.includes('刷视频')) {
      throw new Error(`Expected sidebar /videohub entry text to include 刷视频, got "${sidebarEntryText}".`);
    }

    await sidebarVideoHubLink.click();
    await desktopPage.waitForURL((url) => url.pathname === '/videohub', { timeout: 15_000 });
    await desktopPage.locator('[data-testid="videohub-root"]').waitFor({ state: 'visible' });

    const desktopTitle = await desktopPage.title();
    if (!desktopTitle.includes('VideoHub') || desktopTitle.includes('Immich')) {
      throw new Error(`Unexpected document title on desktop /videohub: "${desktopTitle}".`);
    }

    await assertVideoHubNoPhotosNav(desktopPage, 'desktop-videohub');
    await ensurePlayableVideoActive(desktopPage, baseUrl, async () => {
      await desktopPage.keyboard.press('ArrowDown');
    });
    const desktopVideo = await waitForPlayingOriginalVideo(desktopPage, baseUrl, 'desktop-videohub');
    await desktopPage.locator('[data-testid="videohub-root"] [data-testid="douyin-info-panel"]').waitFor({
      state: 'visible',
      timeout: 8000,
    });

    const desktopCleanBtn = desktopPage.locator('[data-testid="videohub-root"] [data-testid="clean-screen-button"]').first();
    const desktopTrashBtn = desktopPage.locator('[data-testid="videohub-root"] [data-testid="trash-button"]').first();
    await desktopCleanBtn.waitFor({ state: 'visible', timeout: 5000 });
    await desktopTrashBtn.waitFor({ state: 'visible', timeout: 5000 });

    await desktopCleanBtn.click();
    const desktopExitClean = desktopPage.locator('[data-testid="videohub-root"] [data-testid="exit-clean-screen"]').first();
    await desktopExitClean.waitFor({ state: 'visible', timeout: 5000 });
    await desktopPage.locator('[data-testid="videohub-root"] [data-testid="douyin-info-panel"]').waitFor({
      state: 'detached',
      timeout: 5000,
    });
    await desktopExitClean.click();
    await desktopPage.locator('[data-testid="videohub-root"] [data-testid="douyin-info-panel"]').waitFor({
      state: 'visible',
      timeout: 5000,
    });

    await desktopTrashBtn.click();
    const desktopConfirmDialog = desktopPage.locator('[data-testid="videohub-remove-confirm"]');
    await desktopConfirmDialog.waitFor({ state: 'visible', timeout: 5000 });
    await desktopConfirmDialog.locator('[data-testid="videohub-remove-confirm-button"]').waitFor({
      state: 'visible',
      timeout: 5000,
    });
    await desktopConfirmDialog.locator('[data-testid="videohub-remove-cancel"]').click();
    await desktopConfirmDialog.waitFor({ state: 'detached', timeout: 5000 });

    await desktopPage.screenshot({ path: path.join(shotsDir, 'desktop-videohub.png') });

    const desktopBackHome = desktopPage.locator('[data-testid="videohub-root"] [data-testid="back-home"]').first();
    await desktopBackHome.waitFor({ state: 'visible', timeout: 8000 });
    await desktopBackHome.click();
    await desktopPage.waitForURL((url) => url.pathname === '/home', { timeout: 12_000 });
    await assertHomeBrandAndTitle(desktopPage, 'desktop-return-home');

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
    await attachGuards(mobileContext, mobilePage, baseUrl, blockedOrigins, pageErrors);

    await mobilePage.goto(`${baseUrl}/home`, { waitUntil: 'domcontentloaded' });
    await mobilePage.waitForURL((url) => url.pathname === '/home', { timeout: 15_000 });
    await assertHomeBrandAndTitle(mobilePage, 'mobile-home');

    await mobilePage.locator('nav[aria-label="手机底栏"]').waitFor({ state: 'visible', timeout: 10_000 });
    const mobileNavEntry = await findVisibleLocator(
      mobilePage.locator('nav[aria-label="手机底栏"] a[href="/videohub"]'),
      MOBILE_VIEWPORT,
    );
    if (!mobileNavEntry) {
      throw new Error('Visible mobile /videohub navigation entry not found in bottom nav.');
    }

    await mobileNavEntry.locator.click();
    await mobilePage.waitForURL((url) => url.pathname === '/videohub', { timeout: 15_000 });
    await mobilePage.locator('[data-testid="videohub-root"]').waitFor({ state: 'visible' });

    await assertVideoHubNoPhotosNav(mobilePage, 'mobile-videohub');
    const cdp = await mobileContext.newCDPSession(mobilePage);
    const centerX = Math.round(MOBILE_VIEWPORT.width / 2);
    const lowY = Math.round(MOBILE_VIEWPORT.height * 0.76);
    const highY = Math.round(MOBILE_VIEWPORT.height * 0.24);

    await ensurePlayableVideoActive(mobilePage, baseUrl, async () => {
      await cdpSwipe(cdp, centerX, lowY, centerX, highY);
    });
    const initialMobileVideo = await waitForPlayingOriginalVideo(mobilePage, baseUrl, 'mobile-videohub');
    await mobilePage.screenshot({ path: path.join(shotsDir, 'mobile-videohub.png') });

    await sleep(GESTURE_COOLDOWN_MS);
    await cdpSwipe(cdp, centerX, lowY, centerX, highY);
    const swipeUpResult = await waitForVideoSwitchWithFrame(mobilePage, baseUrl, initialMobileVideo.src, false);
    if (!swipeUpResult?.done || swipeUpResult.failed) {
      throw new Error(
        `Mobile touch swipe up did not switch to next playable video (${formatVideoDiagnostics(swipeUpResult?.info)}).`,
      );
    }
    await mobilePage.screenshot({ path: path.join(shotsDir, 'mobile-after-swipe-up.png') });

    await sleep(GESTURE_COOLDOWN_MS);
    await cdpSwipe(cdp, centerX, highY, centerX, lowY);
    const swipeDownResult = await waitForVideoSwitchWithFrame(mobilePage, baseUrl, initialMobileVideo.src, true);
    if (!swipeDownResult?.done || swipeDownResult.failed) {
      throw new Error(
        `Mobile touch swipe down did not return to first video (${formatVideoDiagnostics(swipeDownResult?.info)}).`,
      );
    }

    await verifySliderSeek(mobilePage, cdp, initialMobileVideo.src);
    await verifyFavoriteToggle(mobilePage);

    const mobileCleanMatch = await findVisibleLocator(
      mobilePage.locator('[data-testid="videohub-root"] [data-testid="clean-screen-button"]'),
      MOBILE_VIEWPORT,
    );
    if (!mobileCleanMatch) {
      throw new Error('Visible clean-screen button not found on mobile VideoHub page.');
    }
    await mobileCleanMatch.locator.click();
    const mobileExitClean = mobilePage.locator('[data-testid="videohub-root"] [data-testid="exit-clean-screen"]').first();
    await mobileExitClean.waitFor({ state: 'visible', timeout: 5000 });
    await mobilePage.locator('[data-testid="favorite-button"]').waitFor({ state: 'detached', timeout: 5000 });
    await mobileExitClean.click();
    await mobilePage.locator('[data-testid="favorite-button"]').waitFor({ state: 'visible', timeout: 5000 });

    const mobileTrashMatch = await findVisibleLocator(
      mobilePage.locator('[data-testid="videohub-root"] [data-testid="trash-button"]'),
      MOBILE_VIEWPORT,
    );
    if (!mobileTrashMatch) {
      throw new Error('Visible trash button not found on mobile VideoHub page.');
    }
    await mobileTrashMatch.locator.click();
    const mobileConfirmDialog = mobilePage.locator('[data-testid="videohub-remove-confirm"]');
    await mobileConfirmDialog.waitFor({ state: 'visible', timeout: 5000 });
    await mobileConfirmDialog.locator('[data-testid="videohub-remove-cancel"]').click();
    await mobileConfirmDialog.waitFor({ state: 'detached', timeout: 5000 });

    await verifyMobileInfoDrawer(mobilePage);

    const backHomeMatch = await findVisibleLocator(
      mobilePage.locator('[data-testid="videohub-root"] [data-testid="back-home"]'),
      MOBILE_VIEWPORT,
    );
    if (!backHomeMatch) {
      throw new Error('Visible back-home entry not found on mobile VideoHub page.');
    }
    await backHomeMatch.locator.click();
    await mobilePage.waitForURL((url) => url.pathname === '/home', { timeout: 12_000 });
    await assertHomeBrandAndTitle(mobilePage, 'mobile-return-home');

    if (blockedOrigins.length > 0) {
      throw new Error(`Blocked unexpected external requests: ${Array.from(new Set(blockedOrigins)).join(', ')}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`Uncaught pageerror events detected (${pageErrors.length}): ${pageErrors[0]}`);
    }

    console.log(
      JSON.stringify({
        ok: true,
        desktopVideoSize: `${desktopVideo.videoWidth}x${desktopVideo.videoHeight}`,
        mobileVideoSize: `${initialMobileVideo.videoWidth}x${initialMobileVideo.videoHeight}`,
        touchSwipeUpAndDownTested: true,
        sliderSeekTested: true,
        favoriteToggleTested: true,
        desktopInfoPanelVisible: true,
        mobileInfoDrawerTested: true,
        cleanScreenAndTrashDialogTested: true,
        returnedToHome: true,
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
