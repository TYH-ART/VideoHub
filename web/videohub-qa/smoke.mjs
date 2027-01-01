import { chromium, request as playwrightRequest } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_SOURCES = new Set(['douyin', 'bilibili', 'youtube', 'aigc']);
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const GESTURE_COOLDOWN_MS = 550;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseLocalBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('Missing target URL. Usage: node ./smoke.mjs http://127.0.0.1:<port>');
  }
  const match = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/?$/.exec(rawUrl.trim());
  if (!match) {
    throw new Error('Invalid target URL. Only http://127.0.0.1:<port> is allowed.');
  }
  const port = Number(match[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid port in target URL. Expected 1..65535.');
  }
  return `http://127.0.0.1:${port}`;
}

function resolveScreenshotDir(rawDir) {
  if (typeof rawDir !== 'string' || !rawDir.trim()) {
    return null;
  }
  const repoRoot = fs.realpathSync(path.resolve(import.meta.dirname, '..', '..'));
  const resolved = path.resolve(rawDir.trim());
  const rel = path.relative(repoRoot, resolved);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new Error('VIDEOHUB_SCREENSHOT_DIR must be outside the repository.');
  }
  if (fs.existsSync(resolved)) {
    const realTarget = fs.realpathSync(resolved);
    const realRel = path.relative(repoRoot, realTarget);
    if (realRel === '' || (!realRel.startsWith('..') && !path.isAbsolute(realRel))) {
      throw new Error('VIDEOHUB_SCREENSHOT_DIR resolves inside the repository.');
    }
  }
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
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
          errorMessage: video.error ? video.error.message : '',
        };
      }
    }
    return best;
  });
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
    info.errorMessage ? `errorMessage=${info.errorMessage}` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

async function verifyFeedAndRange(baseUrl) {
  const apiContext = await playwrightRequest.newContext({ baseURL: baseUrl });
  try {
    const feedResponse = await apiContext.get('/api/feed');
    if (feedResponse.status() !== 200) {
      throw new Error(`GET /api/feed expected HTTP 200, got ${feedResponse.status()}.`);
    }
    const feed = await feedResponse.json();
    if (!Array.isArray(feed) || feed.length === 0) {
      throw new Error('GET /api/feed returned empty or non-array payload.');
    }
    for (let i = 0; i < feed.length; i += 1) {
      const item = feed[i];
      if (!item || typeof item !== 'object') {
        throw new Error(`Feed item at index=${i} is not an object.`);
      }
      if (typeof item.id !== 'string' || !item.id.includes(':')) {
        throw new Error(`Feed item at index=${i} has invalid id format.`);
      }
      if (!ALLOWED_SOURCES.has(item.source)) {
        throw new Error(`Feed item at index=${i} has unsupported source.`);
      }
    }

    const firstItem = feed[0];
    const rangeResponse = await apiContext.get(`/api/video/${encodeURIComponent(firstItem.id)}`, {
      headers: { Range: 'bytes=0-1023' },
    });
    if (rangeResponse.status() !== 206) {
      throw new Error(
        `First video (index=0, source=${firstItem.source}) Range request expected HTTP 206, got ${rangeResponse.status()}.`,
      );
    }
    const contentRange = rangeResponse.headers()['content-range'];
    if (!contentRange) {
      throw new Error(
        `First video (index=0, source=${firstItem.source}) HTTP 206 response missing Content-Range header.`,
      );
    }
    const body = await rangeResponse.body();
    if (body.byteLength === 0) {
      throw new Error(`First video (index=0, source=${firstItem.source}) HTTP 206 response body is empty.`);
    }
    return feed;
  } finally {
    await apiContext.dispose();
  }
}

async function waitForInitialPlayback(page, firstSource) {
  const readyResult = await waitForCondition(async () => {
    const info = await readActiveVideo(page);
    if (info && info.errorCode !== null) {
      return { done: true, failed: true, info };
    }
    const ready =
      info &&
      info.src &&
      info.visibleArea > 0 &&
      info.rectWidth > 0 &&
      info.rectHeight > 0 &&
      info.videoWidth > 0 &&
      info.videoHeight > 0 &&
      !info.paused &&
      info.readyState >= 2;
    return { done: Boolean(ready), failed: false, info };
  }, 10_000);

  if (!readyResult?.done || readyResult.failed) {
    throw new Error(
      `First video (index=0, source=${firstSource}) may be incompatible or failed to start playback (${formatVideoDiagnostics(readyResult?.info)}).`,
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
  }, 3500);

  if (!advanceResult?.done || advanceResult.failed) {
    throw new Error(
      `First video (index=0, source=${firstSource}) currentTime did not advance from ${initialTime.toFixed(3)} (${formatVideoDiagnostics(advanceResult?.info)}).`,
    );
  }

  return advanceResult.info;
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

async function waitForVideoSwitchWithFrame(page, previousSrc, shouldMatch, timeoutMs = 10_000) {
  const result = await waitForCondition(async () => {
    const info = await readActiveVideo(page);
    if (!info || !info.src) {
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
  return result;
}

async function findVisibleLocator(locator) {
  const count = await locator.count();
  for (let i = 0; i < count; i += 1) {
    const candidate = locator.nth(i);
    const box = await candidate.boundingBox();
    if (
      box &&
      box.width > 0 &&
      box.height > 0 &&
      box.x >= 0 &&
      box.x + box.width <= MOBILE_VIEWPORT.width + 1 &&
      box.y >= 0 &&
      box.y + box.height <= MOBILE_VIEWPORT.height + 1
    ) {
      return { locator: candidate, box };
    }
  }
  return null;
}

async function verifyTapPauseAndResume(page, expectedSrc) {
  const centerX = Math.round(MOBILE_VIEWPORT.width / 2);
  const centerY = Math.round(MOBILE_VIEWPORT.height / 2);

  await sleep(GESTURE_COOLDOWN_MS);
  await page.touchscreen.tap(centerX, centerY);

  const pauseResult = await waitForCondition(async () => {
    const info = await readActiveVideo(page);
    if (!info) {
      return { done: false, failed: false, info };
    }
    if (info.src !== expectedSrc || info.errorCode !== null) {
      return { done: true, failed: true, info };
    }
    return { done: info.paused === true, failed: false, info };
  }, 3000);

  if (!pauseResult?.done || pauseResult.failed) {
    throw new Error(`Tap center did not pause active video (${formatVideoDiagnostics(pauseResult?.info)}).`);
  }

  const pausedTime = pauseResult.info.currentTime;
  await sleep(GESTURE_COOLDOWN_MS);
  await page.touchscreen.tap(centerX, centerY);

  const resumeResult = await waitForCondition(async () => {
    const info = await readActiveVideo(page);
    if (!info) {
      return { done: false, failed: false, info };
    }
    if (info.src !== expectedSrc || info.errorCode !== null) {
      return { done: true, failed: true, info };
    }
    const resumed = !info.paused && info.currentTime > pausedTime + 0.05;
    return { done: Boolean(resumed), failed: false, info };
  }, 5000);

  if (!resumeResult?.done || resumeResult.failed) {
    throw new Error(`Second tap center did not resume active video playback (${formatVideoDiagnostics(resumeResult?.info)}).`);
  }

  return true;
}

async function verifySliderSeek(page, cdp, expectedSrc) {
  const sliderMatch = await findVisibleLocator(page.getByRole('slider'));
  if (!sliderMatch || sliderMatch.box.width <= 4) {
    return false;
  }

  const beforeInfo = await readActiveVideo(page);
  if (!beforeInfo || beforeInfo.src !== expectedSrc) {
    throw new Error(`Active video changed unexpectedly before slider seek (${formatVideoDiagnostics(beforeInfo)}).`);
  }
  if (!Number.isFinite(beforeInfo.duration) || beforeInfo.duration <= 0) {
    throw new Error(`Video duration unavailable before slider seek (${formatVideoDiagnostics(beforeInfo)}).`);
  }

  const { box } = sliderMatch;
  const duration = beforeInfo.duration;
  const targetRatio = 0.3;
  const expectedTime = duration * targetRatio;
  const currentRatio = Math.min(0.95, Math.max(0.02, beforeInfo.currentTime / duration));
  const startX = Math.round(box.x + Math.max(2, Math.min(box.width - 2, box.width * currentRatio)));
  const targetX = Math.round(box.x + Math.max(2, Math.min(box.width - 2, box.width * targetRatio)));
  const centerY = Math.round(box.y + box.height / 2);

  await sleep(GESTURE_COOLDOWN_MS);
  await cdpSwipe(cdp, startX, centerY, targetX, centerY, 10, 15);

  const requireLargeDelta = Math.abs(beforeInfo.currentTime - expectedTime) > 0.6;
  const tolerance = Math.max(2.5, duration * 0.2);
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
    return { done: jumped && nearTarget, failed: false, reason: 'time did not jump near 30%', info };
  }, 5000);

  if (!seekResult?.done || seekResult.failed) {
    throw new Error(
      `CDP slider drag to ~30% failed (${seekResult?.reason ?? 'timeout'}): before=${beforeInfo.currentTime.toFixed(3)}, expected=${expectedTime.toFixed(3)}, ${formatVideoDiagnostics(seekResult?.info)}`,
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
      `Video did not resume playback after slider seek (${formatVideoDiagnostics(resumeResult?.info)}).`,
    );
  }

  return true;
}

async function verifyFavoriteButton(page) {
  const buttonMatch = await findVisibleLocator(page.locator('[data-testid="favorite-button"]'));
  if (!buttonMatch) {
    return false;
  }

  const button = buttonMatch.locator;
  const initialPressed = await button.getAttribute('aria-pressed');
  if (initialPressed !== 'true' && initialPressed !== 'false') {
    throw new Error(`favorite-button has invalid initial aria-pressed attribute: ${String(initialPressed)}.`);
  }
  const toggledPressed = initialPressed === 'true' ? 'false' : 'true';

  await sleep(GESTURE_COOLDOWN_MS);
  await button.click();
  const toggleResult = await waitForCondition(async () => {
    const current = await button.getAttribute('aria-pressed');
    return { done: current === toggledPressed, current };
  }, 3000);
  if (!toggleResult?.done) {
    throw new Error(
      `favorite-button aria-pressed did not change from ${initialPressed} to ${toggledPressed} (got ${String(toggleResult?.current)}).`,
    );
  }

  await sleep(GESTURE_COOLDOWN_MS);
  await button.click();
  const restoreResult = await waitForCondition(async () => {
    const current = await button.getAttribute('aria-pressed');
    return { done: current === initialPressed, current };
  }, 3000);
  if (!restoreResult?.done) {
    throw new Error(
      `favorite-button aria-pressed did not restore to ${initialPressed} (got ${String(restoreResult?.current)}).`,
    );
  }

  return true;
}

async function maybeSaveScreenshot(page, screenshotDir, filename) {
  if (!screenshotDir) {
    return;
  }
  await page.screenshot({ path: path.join(screenshotDir, filename) });
}

async function run() {
  const args = process.argv.slice(2);
  if (args.length > 1) {
    throw new Error('Too many arguments. Usage: node ./smoke.mjs http://127.0.0.1:<port>');
  }
  const baseUrl = parseLocalBaseUrl(args[0] ?? process.env.VIDEOHUB_URL ?? '');
  const screenshotDir = resolveScreenshotDir(process.env.VIDEOHUB_SCREENSHOT_DIR);

  const pageErrors = [];
  const blockedOrigins = [];
  let browser;
  let context;
  let page;

  try {
    const feed = await verifyFeedAndRange(baseUrl);

    browser = await chromium.launch({ channel: 'chrome', headless: true });
    context = await browser.newContext({
      viewport: MOBILE_VIEWPORT,
      hasTouch: true,
      isMobile: true,
    });

    await context.route('**/*', async (route) => {
      const requestUrl = route.request().url();
      if (isAllowedRequestUrl(requestUrl, baseUrl)) {
        await route.continue();
        return;
      }
      blockedOrigins.push(summarizeExternalUrl(requestUrl));
      await route.abort('blockedbyclient');
    });

    page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', (error) => {
      pageErrors.push(String(error?.message ?? error));
    });
    page.on('websocket', (ws) => {
      if (!isAllowedRequestUrl(ws.url().replace(/^ws/, 'http'), baseUrl)) {
        blockedOrigins.push(summarizeExternalUrl(ws.url()));
      }
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    const initialVideo = await waitForInitialPlayback(page, feed[0].source);
    await assertNoHorizontalOverflow(page, 'initial');
    await maybeSaveScreenshot(page, screenshotDir, 'initial.png');

    const tapPauseResumeTested = await verifyTapPauseAndResume(page, initialVideo.src);
    const cdp = await context.newCDPSession(page);
    const sliderTested = await verifySliderSeek(page, cdp, initialVideo.src);
    const favoriteButtonTested = await verifyFavoriteButton(page);

    if (feed.length < 2) {
      throw new Error('Feed has fewer than 2 items; cannot verify swipe navigation.');
    }

    const centerX = Math.round(MOBILE_VIEWPORT.width / 2);
    const lowY = Math.round(MOBILE_VIEWPORT.height * 0.76);
    const highY = Math.round(MOBILE_VIEWPORT.height * 0.24);

    await sleep(GESTURE_COOLDOWN_MS);
    await cdpSwipe(cdp, centerX, lowY, centerX, highY);
    const upResult = await waitForVideoSwitchWithFrame(page, initialVideo.src, false);
    if (!upResult?.done || upResult.failed) {
      throw new Error(
        `CDP touch swipe up did not switch to a rendered video frame (${formatVideoDiagnostics(upResult?.info)}).`,
      );
    }
    await assertNoHorizontalOverflow(page, 'after-swipe-up');
    await maybeSaveScreenshot(page, screenshotDir, 'after-swipe-up.png');

    await sleep(GESTURE_COOLDOWN_MS);
    await cdpSwipe(cdp, centerX, highY, centerX, lowY);
    const downResult = await waitForVideoSwitchWithFrame(page, initialVideo.src, true);
    if (!downResult?.done || downResult.failed) {
      throw new Error(
        `CDP touch swipe down did not restore a rendered initial video frame (${formatVideoDiagnostics(downResult?.info)}).`,
      );
    }
    await assertNoHorizontalOverflow(page, 'after-swipe-down');
    await maybeSaveScreenshot(page, screenshotDir, 'after-swipe-down.png');

    let navigationMethod = 'keyboard';
    await sleep(GESTURE_COOLDOWN_MS);
    await page.keyboard.press('ArrowDown');
    let navResult = await waitForVideoSwitchWithFrame(page, initialVideo.src, false, 3000);
    if (navResult?.failed) {
      throw new Error(
        `Video switched via keyboard ArrowDown reported playback error (${formatVideoDiagnostics(navResult.info)}).`,
      );
    }
    if (!navResult?.done) {
      navigationMethod = 'wheel';
      await sleep(GESTURE_COOLDOWN_MS);
      await page.mouse.move(centerX, Math.round(MOBILE_VIEWPORT.height / 2));
      await page.mouse.wheel(0, 600);
      navResult = await waitForVideoSwitchWithFrame(page, initialVideo.src, false, 10_000);
    }
    if (!navResult?.done || navResult.failed) {
      throw new Error(
        `Neither keyboard ArrowDown nor mouse wheel switched to a rendered video frame (${formatVideoDiagnostics(navResult?.info)}).`,
      );
    }
    await assertNoHorizontalOverflow(page, `after-${navigationMethod}`);

    if (blockedOrigins.length > 0) {
      throw new Error(`Blocked unexpected external requests: ${Array.from(new Set(blockedOrigins)).join(', ')}`);
    }
    if (pageErrors.length > 0) {
      throw new Error(`Uncaught pageerror events detected (${pageErrors.length}): ${pageErrors[0]}`);
    }

    console.log(
      JSON.stringify({
        ok: true,
        feedCount: feed.length,
        rangeStatus: 206,
        initialVideoSize: `${initialVideo.videoWidth}x${initialVideo.videoHeight}`,
        tapPauseResumeTested,
        sliderTested,
        favoriteButtonTested,
        touchSwipeUpChanged: true,
        touchSwipeDownRestored: true,
        navigationMethod,
        horizontalOverflow: false,
        pageErrors: 0,
      }),
    );
  } catch (error) {
    if (page && screenshotDir) {
      try {
        await page.screenshot({ path: path.join(screenshotDir, 'failure.png') });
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
