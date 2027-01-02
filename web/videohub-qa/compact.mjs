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

async function assertNavLabels(page, viewport, phase) {
  if (viewport.width < 768) {
    const mobileNav = page.locator('nav[aria-label="手机底栏"]');
    await mobileNav.waitFor({ state: 'visible', timeout: 8000 });
    const cinemaText = (await mobileNav.locator('a[href="/home?view=cinema"]').first().innerText()).trim();
    const albumText = (await mobileNav.locator('a[href="/home?view=favorites"]').first().innerText()).trim();
    if (!cinemaText.includes('影视')) {
      throw new Error(`Expected mobile cinema nav label 影视 during ${phase}, got "${cinemaText}".`);
    }
    if (!albumText.includes('合集')) {
      throw new Error(`Expected mobile collection nav label 合集 during ${phase}, got "${albumText}".`);
    }
    return;
  }

  const sidebar = page.locator('aside[aria-label="侧边导航"]');
  await sidebar.waitFor({ state: 'visible', timeout: 8000 });
  const cinemaLink = sidebar.locator('a[href="/home?view=cinema"]').first();
  const albumLink = sidebar.locator('a[href="/home?view=favorites"]').first();
  const trashLink = sidebar.locator('a[href="/home?view=trash"]').first();
  const cinemaText = ((await cinemaLink.innerText()).trim() || (await cinemaLink.getAttribute('title')) || '').trim();
  const albumText = ((await albumLink.innerText()).trim() || (await albumLink.getAttribute('title')) || '').trim();
  if (!cinemaText.includes('影视')) {
    throw new Error(`Expected sidebar cinema nav label 影视 during ${phase}, got "${cinemaText}".`);
  }
  if (!albumText.includes('合集')) {
    throw new Error(`Expected sidebar collection nav label 合集 during ${phase}, got "${albumText}".`);
  }
  await trashLink.waitFor({ state: 'visible', timeout: 5000 });
}

async function verifyRedirectAndCapture(page, baseUrl, sourcePath, expectedView, viewport, shotsDir, shotName) {
  await page.goto(`${baseUrl}${sourcePath}`, { waitUntil: 'domcontentloaded' });
  await page.waitForURL(
    (url) => url.pathname === '/home' && url.searchParams.get('view') === expectedView,
    { timeout: 15_000 },
  );

  await assertBrandLoaded(page, shotName);
  await assertNavLabels(page, viewport, shotName);

  if (expectedView === 'favorites') {
    const tempFolderName = 'QA临时收藏分组';
    if (viewport.width < 768) {
      await page.getByRole('button', { name: '新建合集', exact: true }).first().waitFor({ state: 'visible', timeout: 12_000 });
      await page.getByRole('button', { name: /^默认收藏/ }).first().waitFor({ state: 'visible', timeout: 12_000 });
    } else {
      const albumAside = page.locator('aside[aria-label="收藏与合集列表"]');
      await albumAside.waitFor({ state: 'visible', timeout: 12_000 });
      await albumAside.getByRole('button', { name: /^默认收藏/ }).first().waitFor({ state: 'visible', timeout: 8000 });
      await albumAside.getByRole('button', { name: '新建合集', exact: true }).first().waitFor({ state: 'visible', timeout: 8000 });
    }
    const folderTrigger =
      viewport.width < 768
        ? page.getByRole('button', { name: new RegExp(tempFolderName) }).first()
        : page.locator('aside[aria-label="收藏与合集列表"]').getByRole('button', { name: tempFolderName, exact: true }).first();
    await folderTrigger.waitFor({ state: 'visible', timeout: 12_000 });
    await folderTrigger.click();
    await page.locator('main h1', { hasText: tempFolderName }).waitFor({ state: 'visible', timeout: 8000 });
    await waitForVisibleCoversIfPresent(page, shotName);
  } else if (expectedView === 'cinema') {
    await page.locator('main h1', { hasText: '影视' }).waitFor({ state: 'visible', timeout: 10_000 });
    const cinemaReady = await waitForCondition(async () => {
      const hasTabs = await page
        .locator('[role="tablist"][aria-label="影视分类"]')
        .isVisible()
        .catch(() => false);
      const hasEmpty = await page
        .locator('main h2', { hasText: '暂无影视内容' })
        .isVisible()
        .catch(() => false);
      return { done: hasTabs || hasEmpty, hasTabs, hasEmpty };
    }, 10_000);
    if (!cinemaReady?.done) {
      throw new Error('Cinema view rendered neither 影视分类 tabs nor 暂无影视内容 empty state.');
    }
    if ((await page.getByRole('tab', { name: /^其他长片/ }).count()) > 0) {
      throw new Error('Removed 其他长片 tab unexpectedly appeared in 影视 view.');
    }
  } else if (expectedView === 'import') {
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
    await assertNoHorizontalOverflow(page, `${shotName}-upload`);

    await modeSection.getByRole('button', { name: /扫描已有目录/ }).first().click();
    await page.locator('section[aria-label="目录统计"]').waitFor({ state: 'visible', timeout: 10_000 });
    await page.locator('section[aria-label="来源计数"]').waitFor({ state: 'visible', timeout: 10_000 });
    await page.locator('section[aria-label="导入规则"]').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('复制新文件与只更新索引的区别', { exact: false }).first().waitFor({
      state: 'visible',
      timeout: 5000,
    });
    await page.getByText('平台记录不进默认收藏', { exact: false }).first().waitFor({ state: 'visible', timeout: 5000 });
    await page.getByText('原图原片 · 无转码无缩略图', { exact: false }).first().waitFor({
      state: 'visible',
      timeout: 5000,
    });

    const confirmSection = page.locator('section[aria-label="预览与执行入库"]');
    await confirmSection.waitFor({ state: 'visible', timeout: 8000 });
    await confirmSection.getByRole('button', { name: /预览变动|预览计算中/ }).first().waitFor({
      state: 'visible',
      timeout: 5000,
    });
    const applyBtn = confirmSection.getByRole('button', { name: /确认入库|正在入库/ }).first();
    await applyBtn.waitFor({ state: 'visible', timeout: 5000 });
    if (!(await applyBtn.isDisabled())) {
      throw new Error('Expected 确认入库 button to stay disabled before preview.');
    }
  } else if (expectedView === 'trash') {
    const trashSection = page.locator('section[aria-label="回收站"]');
    await trashSection.waitFor({ state: 'visible', timeout: 10_000 });
    await trashSection.locator('h1', { hasText: '回收站' }).waitFor({ state: 'visible', timeout: 8000 });
    await trashSection.locator('input[aria-label="搜索回收站"]').waitFor({ state: 'visible', timeout: 5000 });
    await trashSection.getByRole('button', { name: '前往设置', exact: true }).waitFor({ state: 'visible', timeout: 5000 });
  } else {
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

    await trashHeaderBtn.click();
    await page.waitForURL(
      (url) => url.pathname === '/home' && url.searchParams.get('view') === 'trash',
      { timeout: 10_000 },
    );
    await page.locator('section[aria-label="回收站"] h1', { hasText: '回收站' }).waitFor({
      state: 'visible',
      timeout: 8000,
    });
    await page.locator('section[aria-label="回收站"]').getByRole('button', { name: '前往设置', exact: true }).click();
    await page.waitForURL(
      (url) => url.pathname === '/home' && url.searchParams.get('view') === 'settings',
      { timeout: 10_000 },
    );
    await page.locator('main h1', { hasText: '设置' }).waitFor({ state: 'visible', timeout: 8000 });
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
    await verifyRedirectAndCapture(
      desktopPage,
      baseUrl,
      '/home?view=cinema',
      'cinema',
      DESKTOP_VIEWPORT,
      shotsDir,
      'cinema-desktop.png',
    );
    await verifyRedirectAndCapture(
      desktopPage,
      baseUrl,
      '/home?view=import',
      'import',
      DESKTOP_VIEWPORT,
      shotsDir,
      'import-desktop.png',
    );
    await verifyRedirectAndCapture(
      desktopPage,
      baseUrl,
      '/home?view=trash',
      'trash',
      DESKTOP_VIEWPORT,
      shotsDir,
      'trash-desktop.png',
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
        compactViewsVerified: ['favorites', 'settings', 'cinema', 'import', 'trash'],
        screenshots: [
          'fav-desktop.png',
          'fav-mobile.png',
          'settings-desktop.png',
          'settings-mobile.png',
          'cinema-desktop.png',
          'import-desktop.png',
          'trash-desktop.png',
        ],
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
