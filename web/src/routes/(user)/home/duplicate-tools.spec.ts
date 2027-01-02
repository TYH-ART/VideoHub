import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum } from '@immich/sdk';
import { expect, vi } from 'vitest';
import { render as renderComponent } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import DuplicateTools from './DuplicateTools.svelte';
import { HubModel, type Clip } from './model.svelte.ts';
import { organizer } from './organizer.svelte.ts';

function makeClip(options: {
  id: string;
  fileName: string;
  path: string;
  author?: string;
  size: number;
  checksum?: string;
  isFavorite?: boolean;
  kind?: string;
}): Clip {
  const asset = factory.asset({
    id: options.id,
    type: AssetTypeEnum.Video,
    originalFileName: options.fileName,
    originalPath: options.path,
    checksum: options.checksum ?? 'same-fake-catalog-checksum',
    isFavorite: options.isFavorite ?? false,
    exifInfo: {
      fileSizeInByte: options.size,
    },
  });
  if (options.kind) {
    (asset as Record<string, unknown>).videohub = { kind: options.kind, path: options.path };
  }
  return {
    id: options.id,
    source: 'douyin',
    title: options.fileName,
    author: options.author ?? '作者A',
    tags: [],
    duration: 60,
    cover: '',
    url: '',
    asset,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function mockDuplicatesFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> | Response,
) {
  const originalFetch = globalThis.fetch.bind(globalThis);
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/videohub-api/duplicates')) {
      return Promise.resolve(handler(input, init));
    }
    return originalFetch(input, init);
  });
}

async function setupHub(
  router: { goto: (target: string) => Promise<void> },
  clips: Clip[],
  cinemaClips: Clip[] = [],
  options?: { stubLoadAuthors?: boolean },
) {
  localStorage.clear();
  await router.goto('/home?view=settings');
  await authManager.load();
  const hub = new HubModel();
  await hub.load();
  hub.clips = clips;
  vi.spyOn(hub, 'cinemaClips', 'get').mockReturnValue(cinemaClips);
  if (options?.stubLoadAuthors ?? true) {
    vi.spyOn(hub, 'loadAuthors').mockResolvedValue(undefined);
  }
  return hub;
}

test('does not auto-scan, ignores catalog checksum, batches candidates by size (max 8), previews, protects favorites, and moves duplicates to trash', async ({
  router,
}) => {
  const normalClips: Clip[] = [];
  for (let i = 1; i <= 9; i += 1) {
    normalClips.push(
      makeClip({
        id: `dup-${i}`,
        fileName: `video-${i}.mp4`,
        path: `/Volumes/Disk/video-${i}.mp4`,
        author: `作者${i}`,
        size: 1024 * 1024,
        checksum: `fake-checksum-${i}`,
        isFavorite: i === 2,
      }),
    );
  }
  normalClips.push(
    makeClip({
      id: 'unique-size',
      fileName: 'unique.mp4',
      path: '/Volumes/Disk/unique.mp4',
      size: 2048 * 1024,
      checksum: 'same-fake-catalog-checksum',
    }),
  );

  const cinemaClips = [
    makeClip({
      id: 'cinema-dup-1',
      fileName: 'movie-copy.mp4',
      path: '/Volumes/Cinema/movie-copy.mp4',
      author: '影视库',
      size: 1024 * 1024,
      kind: 'movie',
    }),
  ];

  const batches: string[][] = [];
  const fetchSpy = mockDuplicatesFetch((_input, init) => {
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    const body = JSON.parse(String(init?.body ?? '{}')) as { ids: string[] };
    batches.push(body.ids);
    const results = body.ids
      .filter((id) => id === 'dup-1' || id === 'dup-2' || id === 'cinema-dup-1')
      .map((id) => ({ id, sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }));
    return jsonResponse({ results, skipped: [] });
  });

  const hub = await setupHub(router, normalClips, cinemaClips);
  const playSpy = vi.spyOn(hub, 'play').mockImplementation(() => {});

  renderComponent(DuplicateTools, { hub });

  expect(batches).toHaveLength(0);
  await expect.element(page.getByText('点击「开始查重」手动检测重复视频')).toBeVisible();

  await page.getByRole('button', { name: '开始查重' }).click();

  await expect.element(page.getByText(/发现 1 组重复作品/)).toBeVisible();
  expect(batches).toHaveLength(2);
  expect(batches[0]).toHaveLength(8);
  expect(batches[1]).toHaveLength(2);
  expect(batches.flat()).not.toContain('unique-size');
  expect(batches.flat()).toContain('cinema-dup-1');

  await expect.element(page.getByText('已收藏 · 受保护')).toBeVisible();
  await expect.element(page.getByText(/SHA-256/i)).not.toBeInTheDocument();
  await expect.element(page.getByText('/Volumes/Cinema/movie-copy.mp4')).toBeVisible();

  await page.getByRole('button', { name: '预览' }).first().click();
  expect(playSpy).toHaveBeenCalledOnce();

  await page.getByRole('radio', { name: '保留 video-1.mp4' }).click();

  await page.getByRole('button', { name: /清理本组（1）/ }).click();
  const dialog = page.getByRole('alertdialog');
  await expect.element(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '确认移入回收站' }).click();

  expect(organizer.hidden('cinema-dup-1')).toBe(true);
  expect(organizer.hidden('dup-1')).toBe(false);
  expect(organizer.hidden('dup-2')).toBe(false);

  organizer.restore(['cinema-dup-1']);
  fetchSpy.mockRestore();
  hub.destroy();
  localStorage.clear();
});

test('supports cancelling an in-flight scan and handles API errors and empty state', async ({ router }) => {
  const clips = [
    makeClip({ id: 'a1', fileName: 'a1.mp4', path: '/a1.mp4', size: 5000 }),
    makeClip({ id: 'a2', fileName: 'a2.mp4', path: '/a2.mp4', size: 5000 }),
  ];

  let mode: 'hang' | 'error' | 'empty' = 'hang';
  const fetchSpy = mockDuplicatesFetch((_input, init) => {
    if (mode === 'hang') {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    }
    if (mode === 'error') {
      return jsonResponse({ error: '磁盘离线' }, 503);
    }
    return jsonResponse({ results: [], skipped: ['a2'] });
  });

  const hub = await setupHub(router, clips);
  renderComponent(DuplicateTools, { hub });

  await page.getByRole('button', { name: '开始查重' }).click();
  await expect.element(page.getByText(/正在比对重复视频/)).toBeVisible();
  await page.getByRole('button', { name: '取消扫描' }).click();
  await expect.element(page.getByText(/已取消本次查重扫描/)).toBeVisible();

  mode = 'error';
  await page.getByRole('button', { name: '重新开始' }).click();
  await expect.element(page.getByText('磁盘离线')).toBeVisible();

  mode = 'empty';
  await page.getByRole('button', { name: '重试' }).click();
  await expect.element(page.getByText('未发现内容完全相同的重复作品')).toBeVisible();
  await expect.element(page.getByText(/1 个因离线或不可读被跳过/)).toBeVisible();

  fetchSpy.mockRestore();
  hub.destroy();
  localStorage.clear();
});

test('loads library via hub.loadAuthors on mount, waits for indexing, and supports retry on load failure', async ({
  router,
}) => {
  const loadedClips = [
    makeClip({ id: 'l1', fileName: 'l1.mp4', path: '/l1.mp4', size: 4096 }),
    makeClip({ id: 'l2', fileName: 'l2.mp4', path: '/l2.mp4', size: 4096 }),
  ];

  const hub = await setupHub(router, [], [], { stubLoadAuthors: false });
  let resolveFirstLoad!: () => void;
  let attempt = 0;

  const loadAuthorsSpy = vi.spyOn(hub, 'loadAuthors').mockImplementation(() => {
    attempt += 1;
    if (attempt === 1) {
      return new Promise<void>((resolve) => {
        resolveFirstLoad = () => {
          hub.error = '索引服务暂时不可用';
          resolve();
        };
      });
    }
    hub.error = '';
    hub.clips = loadedClips;
    return Promise.resolve();
  });

  renderComponent(DuplicateTools, { hub });

  expect(loadAuthorsSpy).toHaveBeenCalledTimes(1);
  await expect.element(page.getByText('正在加载视频索引…').first()).toBeVisible();
  await expect.element(page.getByRole('button', { name: '索引加载中…' })).toBeDisabled();

  resolveFirstLoad();

  await expect.element(page.getByText('索引服务暂时不可用')).toBeVisible();
  await page.getByRole('button', { name: '重试加载' }).first().click();

  expect(loadAuthorsSpy).toHaveBeenCalledTimes(2);
  await expect.element(page.getByText('共 2 部视频')).toBeVisible();
  await expect.element(page.getByRole('button', { name: '开始查重' })).toBeEnabled();

  hub.destroy();
  localStorage.clear();
});

test('reports skipped count for clips without file size information', async ({ router }) => {
  const clips = [
    makeClip({ id: 'no-size-1', fileName: 'missing-1.mp4', path: '/missing-1.mp4', size: 0 }),
    makeClip({ id: 'no-size-2', fileName: 'missing-2.mp4', path: '/missing-2.mp4', size: 0 }),
    makeClip({ id: 'ok-1', fileName: 'ok-1.mp4', path: '/ok-1.mp4', size: 8192 }),
    makeClip({ id: 'ok-2', fileName: 'ok-2.mp4', path: '/ok-2.mp4', size: 8192 }),
  ];

  const fetchSpy = mockDuplicatesFetch(() =>
    jsonResponse({
      results: [
        { id: 'ok-1', sha256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
        { id: 'ok-2', sha256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' },
      ],
      skipped: [],
    }),
  );

  const hub = await setupHub(router, clips);
  renderComponent(DuplicateTools, { hub });

  await page.getByRole('button', { name: '开始查重' }).click();

  await expect.element(page.getByText(/发现 1 组重复作品/)).toBeVisible();
  await expect.element(page.getByText(/2 部因缺少文件大小信息被跳过/)).toBeVisible();

  fetchSpy.mockRestore();
  hub.destroy();
  localStorage.clear();
});
