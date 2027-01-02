import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const TARGET_ORIGIN = 'http://127.0.0.1:18475';
const DESKTOP_VIEWPORT = { width: 1280, height: 800 };
const MIN_EXPECTED_ASSETS = 4197;
const LIBRARY_BATCH_SIZE = 72;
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
      pathname.startsWith('/api/api-keys') ||
      pathname.startsWith('/videohub/import') ||
      pathname.startsWith('/videohub/upload');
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
  await page.locator('header [data-hub-mark] img').first().waitFor({ state: 'visible', timeout: 15_000 });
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
      const placeholders = Array.from(document.querySelectorAll('div.clip-cover'));
      let visibleCount = 0;
      let loadedCount = 0;
      let brokenCount = 0;
      let pendingCount = 0;
      let placeholderCount = 0;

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

      for (const el of placeholders) {
        const rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.left < vw && rect.bottom > 0 && rect.top < vh) {
          placeholderCount += 1;
        }
      }

      return { visibleCount, loadedCount, brokenCount, pendingCount, placeholderCount };
    });
    const hasVisualReady =
      stats.loadedCount >= minLoaded || (minLoaded === 0 && stats.placeholderCount > 0);
    return { done: hasVisualReady && stats.pendingCount === 0 && stats.brokenCount === 0, stats };
  }, 15_000);

  if (!result?.done) {
    const s = result?.stats ?? {};
    throw new Error(
      `Visible cover images did not load during ${phase} (visible=${s.visibleCount ?? 0}, loaded=${s.loadedCount ?? 0}, placeholders=${s.placeholderCount ?? 0}, pending=${s.pendingCount ?? 0}, broken=${s.brokenCount ?? 0}).`,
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

async function verifyPlatformFiltersInHome(page, sourceLabel) {
  const filterTablist = page.locator(`[role="tablist"][aria-label="${sourceLabel}分类筛选"]`);
  await filterTablist.waitFor({ state: 'visible', timeout: 6000 });

  for (const label of ['点赞', '收藏']) {
    const tab = filterTablist.getByRole('tab', { name: new RegExp(`^${label}`) }).first();
    await tab.click();
    const ready = await waitForCondition(async () => {
      const selected = await tab.getAttribute('aria-selected');
      const hasCards = (await page.locator('article.clip-card').count()) > 0;
      const hasEmpty = (await page.getByText(`暂无${sourceLabel}${label}视频`).count()) > 0;
      return { done: selected === 'true' && (hasCards || hasEmpty) };
    }, 5000);
    if (!ready?.done) {
      throw new Error(`Platform ${sourceLabel} filter tab "${label}" failed to update view.`);
    }
  }

  const allTab = filterTablist.getByRole('tab', { name: /^全部/ }).first();
  await allTab.click();
  await waitForCondition(async () => ({ done: (await allTab.getAttribute('aria-selected')) === 'true' }), 4000);
}

async function verifyPlatformAuthorsInSidebar(page, sourceLabel, requireNonEmpty) {
  const sidebar = page.locator('aside[aria-label="侧边导航"]');
  const authorSection = sidebar.locator(`section[aria-label="${sourceLabel}作者"]`);
  await authorSection.waitFor({ state: 'visible', timeout: 6000 });

  const authorReady = await waitForCondition(async () => {
    const count = await authorSection.locator('.immich-scrollbar button').filter({ hasNotText: '未知作者' }).count();
    if (count > 0) {
      return { done: true, count, empty: false };
    }
    if (!requireNonEmpty) {
      const anyButtonCount = await authorSection.locator('button').count();
      const emptyVisible = await authorSection.getByText('该平台暂无作者', { exact: true }).isVisible().catch(() => false);
      if (anyButtonCount > 0 || emptyVisible) {
        return { done: true, count: anyButtonCount, empty: emptyVisible };
      }
    }
    return { done: false, count: 0, empty: false };
  }, 6000);

  if (!authorReady?.done) {
    throw new Error(`Expected platform authors list${requireNonEmpty ? '' : ' or empty state'} for ${sourceLabel} in sidebar.`);
  }

  return authorSection;
}

async function verifyHomeSourcesAndTabs(page, shotsDir) {
  await waitForVisibleCoversLoaded(page, 'full-home', 1);
  await assertNoHorizontalOverflow(page, 'full-home');
  await page.screenshot({ path: path.join(shotsDir, 'full-home.png') });

  const sidebar = page.locator('aside[aria-label="侧边导航"]');
  await sidebar.locator('section[aria-label="置顶作者"]').waitFor({ state: 'visible', timeout: 5000 });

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

    const requireNonEmptyAuthors = label === '哔哩哔哩' || label === '抖音';
    const authorSection = await verifyPlatformAuthorsInSidebar(page, label, requireNonEmptyAuthors);
    if (label === '哔哩哔哩' || label === '抖音') {
      await verifyPlatformFiltersInHome(page, label);
    }

    if (label === '抖音') {
      const firstAuthorButton = authorSection
        .locator('.immich-scrollbar button')
        .filter({ hasNotText: '未知作者' })
        .first();
      await firstAuthorButton.waitFor({ state: 'visible', timeout: 8000 });
      await firstAuthorButton.click();
      await page.locator('main h1').first().waitFor({ state: 'visible', timeout: 8000 });
      const authorClipsReady = await waitForCondition(async () => ({
        done: (await page.locator('article.clip-card').count()) > 0,
      }), 5000);
      if (!authorClipsReady?.done) {
        throw new Error('Expected author clips to render after clicking Douyin author.');
      }
      await assertNoHorizontalOverflow(page, 'full-author-douyin');
      await page.getByRole('button', { name: '编辑头像', exact: true }).first().waitFor({ state: 'visible', timeout: 5000 });
      const addWorksBtn = page.getByRole('button', { name: '添加作品', exact: true }).first();
      await addWorksBtn.waitFor({ state: 'visible', timeout: 5000 });
      await addWorksBtn.click();
      const pickDialog = page.locator('[role="dialog"][aria-labelledby="author-pick-title"]');
      await pickDialog.waitFor({ state: 'visible', timeout: 5000 });
      await pickDialog.locator('input[aria-label="从普通库搜索作品"]').waitFor({ state: 'visible', timeout: 5000 });
      await pickDialog.getByRole('button', { name: '导入新作品', exact: true }).waitFor({ state: 'visible', timeout: 5000 });
      await pickDialog.getByRole('button', { name: '关闭弹窗', exact: true }).click();
      await pickDialog.waitFor({ state: 'detached', timeout: 5000 });

      await sidebar.getByRole('button', { name: '首页', exact: true }).first().click();
      await tablist.waitFor({ state: 'visible', timeout: 6000 });
    }
  }

  const allTab = tablist.getByRole('tab', { name: '综合', exact: true }).first();
  await allTab.click();
  await page.locator('section[aria-label="哔哩哔哩"]').waitFor({ state: 'visible', timeout: 6000 });
  await sidebar.locator('section[aria-label="置顶作者"]').waitFor({ state: 'visible', timeout: 6000 });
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
  const douyinVideoCard = page
    .locator('section[aria-label="抖音"] article.clip-card')
    .filter({ hasNot: page.locator('[title^="图文"]') })
    .locator('button.clip-thumb')
    .first();
  const douyinCard = page.locator('section[aria-label="抖音"] article.clip-card button.clip-thumb').first();
  const fallbackCard = page.locator('article.clip-card button.clip-thumb').first();
  const playButton =
    (await douyinVideoCard.count()) > 0
      ? douyinVideoCard
      : (await douyinCard.count()) > 0
        ? douyinCard
        : fallbackCard;
  await playButton.waitFor({ state: 'visible', timeout: 10_000 });
  await playButton.click();

  const overlay = page.locator('[data-testid="home-player-overlay"]');
  await overlay.waitFor({ state: 'visible', timeout: 10_000 });
  await overlay.locator('[data-testid="douyin-info-panel"]').waitFor({ state: 'visible', timeout: 8000 });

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
  }

  const playerCleanBtn = overlay.locator('[data-testid="player-clean-screen"]').first();
  const playerTrashBtn = overlay.locator('[data-testid="player-trash"]').first();
  await playerCleanBtn.waitFor({ state: 'visible', timeout: 5000 });
  await playerTrashBtn.waitFor({ state: 'visible', timeout: 5000 });

  await playerCleanBtn.click();
  const playerExitClean = overlay.locator('[data-testid="player-exit-clean-screen"]').first();
  await playerExitClean.waitFor({ state: 'visible', timeout: 5000 });
  await overlay.locator('[data-testid="douyin-info-panel"]').waitFor({ state: 'detached', timeout: 5000 });
  await playerExitClean.click();
  await overlay.locator('[data-testid="douyin-info-panel"]').waitFor({ state: 'visible', timeout: 5000 });

  await playerTrashBtn.click();
  const playerConfirm = overlay.locator('[data-testid="player-remove-confirm"]');
  await playerConfirm.waitFor({ state: 'visible', timeout: 5000 });
  await playerConfirm.locator('[data-testid="player-remove-confirm-button"]').waitFor({ state: 'visible', timeout: 5000 });
  await playerConfirm.locator('[data-testid="player-remove-cancel"]').click();
  await playerConfirm.waitFor({ state: 'detached', timeout: 5000 });

  await assertNoHorizontalOverflow(page, 'full-player');
  await page.screenshot({ path: path.join(shotsDir, 'full-player.png') });

  await overlay.locator('[data-testid="player-close"]').click();
  await overlay.waitFor({ state: 'detached', timeout: 8000 });
}

async function verifyCinema(page, shotsDir) {
  const sidebar = page.locator('aside[aria-label="侧边导航"]');
  const cinemaLink = sidebar.locator('a[href="/home?view=cinema"]').first();
  await cinemaLink.waitFor({ state: 'visible', timeout: 8000 });
  const linkLabel = ((await cinemaLink.innerText()).trim() || (await cinemaLink.getAttribute('title')) || '').trim();
  if (!linkLabel.includes('影视')) {
    throw new Error(`Expected sidebar cinema link label 影视, got "${linkLabel}".`);
  }
  await cinemaLink.click();

  await page.locator('main h1', { hasText: '影视' }).waitFor({ state: 'visible', timeout: 10_000 });
  const cinemaTabs = page.locator('[role="tablist"][aria-label="影视分类"]');
  const emptyHeading = page.locator('main h2', { hasText: '暂无影视内容' });
  const cinemaReady = await waitForCondition(async () => {
    const hasTabs = await cinemaTabs.isVisible().catch(() => false);
    const hasEmpty = await emptyHeading.isVisible().catch(() => false);
    return { done: hasTabs || hasEmpty, hasTabs, hasEmpty };
  }, 10_000);

  if (!cinemaReady?.done) {
    throw new Error('Expected 影视分类 tabs or 暂无影视内容 empty state in 影视 view.');
  }
  if ((await page.getByRole('tab', { name: /^其他长片/ }).count()) > 0) {
    throw new Error('Removed 其他长片 tab unexpectedly appeared in 影视 view.');
  }

  if (cinemaReady.hasTabs) {
    for (const label of ['电影', '剧集', '全部']) {
      const tab = cinemaTabs.getByRole('tab', { name: new RegExp(`^${label}`) }).first();
      await tab.click();
      await waitForCondition(async () => ({ done: (await tab.getAttribute('aria-selected')) === 'true' }), 4000);
    }
  } else {
    await page.getByRole('button', { name: '前往导入', exact: true }).first().waitFor({ state: 'visible', timeout: 5000 });
  }

  await assertNoHorizontalOverflow(page, 'full-cinema');
  await page.screenshot({ path: path.join(shotsDir, 'full-cinema.png') });
}

async function verifyImport(page, shotsDir) {
  const importLink = page.locator('header').getByRole('link', { name: '导入', exact: true }).first();
  await importLink.waitFor({ state: 'visible', timeout: 8000 });
  await importLink.click();

  await page.locator('main h1', { hasText: '导入与同步' }).waitFor({ state: 'visible', timeout: 10_000 });
  await waitForCondition(async () => {
    const refreshBtn = page.getByRole('button', { name: /刷新统计|读取中/ }).first();
    const disabled = await refreshBtn.isDisabled().catch(() => false);
    return { done: !disabled };
  }, 10_000);

  const modeSection = page.locator('section[aria-label="导入方式选择"]');
  await modeSection.waitFor({ state: 'visible', timeout: 8000 });
  const uploadSection = page.locator('section[aria-label="添加新文件"]');
  await uploadSection.waitFor({ state: 'visible', timeout: 8000 });
  await uploadSection.locator('[role="button"][aria-label="选择或拖拽 MP4 / MOV 文件"]').waitFor({
    state: 'visible',
    timeout: 5000,
  });
  const startUploadBtn = uploadSection.getByRole('button', { name: /开始添加并复制/ }).first();
  await startUploadBtn.waitFor({ state: 'visible', timeout: 5000 });
  if (!(await startUploadBtn.isDisabled())) {
    throw new Error('Expected 开始添加并复制 button to stay disabled when queue is empty.');
  }

  await uploadSection.getByRole('button', { name: /电影/ }).first().click();
  await uploadSection.getByText('无需填写作者或剧名', { exact: false }).first().waitFor({ state: 'visible', timeout: 5000 });
  await uploadSection.getByRole('button', { name: /电视剧/ }).first().click();
  await uploadSection.getByText('剧名（必填）', { exact: false }).first().waitFor({ state: 'visible', timeout: 5000 });
  await uploadSection.getByRole('button', { name: /普通作品/ }).first().click();
  await uploadSection.getByText('作者名（可空）', { exact: false }).first().waitFor({ state: 'visible', timeout: 5000 });
  await assertNoHorizontalOverflow(page, 'full-import-upload');

  await modeSection.getByRole('button', { name: /扫描已有目录/ }).first().click();
  await page.locator('section[aria-label="目录统计"]').waitFor({ state: 'visible', timeout: 10_000 });
  await page.locator('section[aria-label="来源计数"]').waitFor({ state: 'visible', timeout: 10_000 });
  await page.locator('section[aria-label="导入规则"]').waitFor({ state: 'visible', timeout: 10_000 });
  await page.getByText('复制新文件与只更新索引的区别', { exact: false }).first().waitFor({ state: 'visible', timeout: 5000 });
  await page.getByText('平台记录不进默认收藏', { exact: false }).first().waitFor({ state: 'visible', timeout: 5000 });
  await page.getByText('原图原片 · 无转码无缩略图', { exact: false }).first().waitFor({ state: 'visible', timeout: 5000 });

  const confirmSection = page.locator('section[aria-label="预览与执行入库"]');
  await confirmSection.waitFor({ state: 'visible', timeout: 8000 });
  const previewBtn = confirmSection.getByRole('button', { name: /预览变动|预览计算中/ }).first();
  const applyBtn = confirmSection.getByRole('button', { name: /确认入库|正在入库/ }).first();
  await previewBtn.waitFor({ state: 'visible', timeout: 5000 });
  await applyBtn.waitFor({ state: 'visible', timeout: 5000 });
  if (!(await applyBtn.isDisabled())) {
    throw new Error('Expected 确认入库 button to stay disabled before preview.');
  }

  await assertNoHorizontalOverflow(page, 'full-import');
  await page.screenshot({ path: path.join(shotsDir, 'full-import.png') });
}

async function verifyFavorites(page, shotsDir) {
  const sidebar = page.locator('aside[aria-label="侧边导航"]');
  const albumLink = sidebar.locator('a[href="/home?view=favorites"]').first();
  await albumLink.waitFor({ state: 'visible', timeout: 8000 });
  const albumLabel = ((await albumLink.innerText()).trim() || (await albumLink.getAttribute('title')) || '').trim();
  if (!albumLabel.includes('合集')) {
    throw new Error(`Expected sidebar collection link label 合集, got "${albumLabel}".`);
  }
  await albumLink.click();
  const albumAside = page.locator('aside[aria-label="收藏与合集列表"]');
  await albumAside.waitFor({ state: 'visible', timeout: 10_000 });
  await albumAside.getByRole('button', { name: /默认收藏/ }).first().waitFor({ state: 'visible', timeout: 5000 });
  await albumAside.getByText('自建合集', { exact: true }).first().waitFor({ state: 'visible', timeout: 5000 });
  await albumAside.getByRole('button', { name: '新建合集', exact: true }).first().waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('main h1').first().waitFor({ state: 'visible', timeout: 10_000 });
  await assertNoHorizontalOverflow(page, 'full-favorites');
  await page.screenshot({ path: path.join(shotsDir, 'full-favorites.png') });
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
  await trigger.waitFor({ state: 'visible', timeout: 6000 });
  await trigger.click();

  const listbox = page.locator('[role="listbox"][aria-label="筛选菜单"]');
  await listbox.waitFor({ state: 'visible', timeout: 6000 });
  const option = listbox.getByRole('option', { name: optionText, exact: true }).first();
  await option.waitFor({ state: 'visible', timeout: 6000 });
  await option.click();
  await listbox.waitFor({ state: 'detached', timeout: 6000 });

  const expectedTrigger = getLibraryDropdownTrigger(page, expectedTriggerText);
  await expectedTrigger.waitFor({ state: 'visible', timeout: 6000 });
  return expectedTrigger;
}

async function verifyLibraryCount(page, shotsDir) {
  const sidebar = page.locator('aside[aria-label="侧边导航"]');
  const libraryButton = sidebar
    .locator('button[title="视频库"]')
    .or(sidebar.getByRole('button', { name: '视频库', exact: true }))
    .first();
  await libraryButton.waitFor({ state: 'visible', timeout: 8000 });
  await libraryButton.click();
  await sidebar.locator('button[aria-current="page"]', { hasText: '视频库' }).waitFor({ state: 'visible', timeout: 10_000 });
  await getLibraryDropdownTrigger(page, '来源').waitFor({ state: 'visible', timeout: 10_000 });

  const countResult = await waitForCondition(async () => {
    const count = await page.locator('article.clip-card').count();
    return { done: count >= LIBRARY_BATCH_SIZE, count };
  }, 15_000);

  if (!countResult?.done) {
    throw new Error(
      `Expected initial batch of ${LIBRARY_BATCH_SIZE} cards in 视频库, found ${countResult?.count ?? 0}.`,
    );
  }

  await getLibraryDropdownTrigger(page, '来源').waitFor({ state: 'visible' });
  await getLibraryDropdownTrigger(page, '喜好').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '管理', exact: true }).first().waitFor({ state: 'visible' });
  await page.locator('main button[aria-label="回收站"]').first().waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '网格视图', exact: true }).first().waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '列表视图', exact: true }).first().waitFor({ state: 'visible' });

  await waitForVisibleCoversLoaded(page, 'full-library', 0);
  await assertNoHorizontalOverflow(page, 'full-library');
  await page.screenshot({ path: path.join(shotsDir, 'full-library.png') });

  await selectLibraryDropdownOption(page, '来源', '抖音', '抖音');
  await selectLibraryDropdownOption(page, '平台记录', '平台点赞', '平台点赞');
  await selectLibraryDropdownOption(page, '平台点赞', '平台收藏', '平台收藏');
  await selectLibraryDropdownOption(page, '平台收藏', '全部记录', '平台记录');
  await selectLibraryDropdownOption(page, '抖音', '全部来源', '来源');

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
  await page.locator('input[aria-label="搜索设置"]').waitFor({ state: 'visible', timeout: 8000 });
  await page.locator('nav[aria-label="设置分组"]').waitFor({ state: 'visible', timeout: 8000 });
  const trashHeaderBtn = page.locator('main header').getByRole('button', { name: /回收站/ }).first();
  await trashHeaderBtn.waitFor({ state: 'visible', timeout: 8000 });

  const appearanceSection = page.locator('section[aria-label="外观与布局"]');
  await appearanceSection.waitFor({ state: 'visible', timeout: 10_000 });
  const densityValue = await appearanceSection.locator('#setting-density').inputValue();
  if (densityValue !== '1.5') {
    throw new Error(`Expected default density 1.5 on settings view, got ${densityValue}.`);
  }
  await appearanceSection.getByText('1.5x', { exact: true }).first().waitFor({ state: 'visible', timeout: 5000 });
  await appearanceSection.getByText('每批 72 条', { exact: false }).first().waitFor({ state: 'visible', timeout: 5000 });

  const avatarGroup = appearanceSection.locator('[role="radiogroup"][aria-label="头像显示模式"]');
  await avatarGroup.waitFor({ state: 'visible', timeout: 5000 });
  const defaultAvatarRadio = avatarGroup.getByRole('radio', { name: '仅真实图片', exact: true }).first();
  if ((await defaultAvatarRadio.getAttribute('aria-checked')) !== 'true') {
    throw new Error('Expected default avatarMode radio 仅真实图片 to be checked.');
  }

  const playbackSection = page.locator('section[aria-label="播放设置"]');
  await playbackSection.waitFor({ state: 'visible', timeout: 10_000 });
  await playbackSection.getByText('刷视频默认清屏', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
  await playbackSection.getByText('删除前确认', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
  if ((await page.locator('section[aria-label="回收站"]').count()) > 0) {
    throw new Error('Trash section should live in independent hub.view=trash rather than inside SettingsView.');
  }

  for (const forbidden of ['图库菜单', '照片时间线', 'API密钥', 'API 密钥', 'API Keys']) {
    if ((await page.getByText(forbidden, { exact: false }).count()) > 0) {
      throw new Error(`Forbidden text "${forbidden}" found on settings view.`);
    }
  }

  await assertNoHorizontalOverflow(page, 'full-settings');
  await page.screenshot({ path: path.join(shotsDir, 'full-settings.png') });

  await trashHeaderBtn.click();
  await page.waitForURL(
    (url) => url.pathname === '/home' && url.searchParams.get('view') === 'trash',
    { timeout: 10_000 },
  );
  const trashSection = page.locator('section[aria-label="回收站"]');
  await trashSection.waitFor({ state: 'visible', timeout: 10_000 });
  await trashSection.locator('h1', { hasText: '回收站' }).waitFor({ state: 'visible', timeout: 8000 });
  await trashSection.locator('input[aria-label="搜索回收站"]').waitFor({ state: 'visible', timeout: 5000 });
  await assertNoHorizontalOverflow(page, 'full-trash');
  await page.screenshot({ path: path.join(shotsDir, 'full-trash.png') });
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
    const slideshowCount = await page.locator('[data-testid="videohub-root"] [data-testid="slideshow-stage"]').count();
    if (slideshowCount > 0) {
      const counterVisible = await page
        .locator('[data-testid="videohub-root"] [data-testid="slideshow-counter"]')
        .isVisible()
        .catch(() => false);
      const mediaVisible = await page
        .locator(
          '[data-testid="videohub-root"] [data-testid="slideshow-slide-image"], [data-testid="videohub-root"] [data-testid="slideshow-slide-video"]',
        )
        .first()
        .isVisible()
        .catch(() => false);
      return { done: counterVisible && mediaVisible, failed: false, isSlideshow: true };
    }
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

  await page.locator('[data-testid="videohub-root"] [data-testid="douyin-info-panel"]').waitFor({
    state: 'visible',
    timeout: 8000,
  });

  const cleanBtn = page.locator('[data-testid="videohub-root"] [data-testid="clean-screen-button"]').first();
  const trashBtn = page.locator('[data-testid="videohub-root"] [data-testid="trash-button"]').first();
  await cleanBtn.waitFor({ state: 'visible', timeout: 5000 });
  await trashBtn.waitFor({ state: 'visible', timeout: 5000 });

  await cleanBtn.click();
  const exitCleanBtn = page.locator('[data-testid="videohub-root"] [data-testid="exit-clean-screen"]').first();
  await exitCleanBtn.waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('[data-testid="videohub-root"] [data-testid="douyin-info-panel"]').waitFor({
    state: 'detached',
    timeout: 5000,
  });
  await exitCleanBtn.click();
  await page.locator('[data-testid="videohub-root"] [data-testid="douyin-info-panel"]').waitFor({
    state: 'visible',
    timeout: 5000,
  });

  await trashBtn.click();
  const removeConfirm = page.locator('[data-testid="videohub-remove-confirm"]');
  await removeConfirm.waitFor({ state: 'visible', timeout: 5000 });
  await removeConfirm.locator('[data-testid="videohub-remove-confirm-button"]').waitFor({ state: 'visible', timeout: 5000 });
  await removeConfirm.locator('[data-testid="videohub-remove-cancel"]').click();
  await removeConfirm.waitFor({ state: 'detached', timeout: 5000 });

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
    await verifyCinema(page, shotsDir);
    await verifyFavorites(page, shotsDir);
    const libraryInitialCards = await verifyLibraryCount(page, shotsDir);
    await verifyImport(page, shotsDir);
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
          'full-cinema.png',
          'full-favorites.png',
          'full-library.png',
          'full-import.png',
          'full-settings.png',
          'full-trash.png',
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
