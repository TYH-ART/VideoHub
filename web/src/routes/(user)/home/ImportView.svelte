<script lang="ts">
  import { getBaseUrl } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import {
    mdiAccountGroupOutline,
    mdiAlertCircleOutline,
    mdiCheckCircleOutline,
    mdiCloudDownloadOutline,
    mdiEyeOutline,
    mdiFilmstrip,
    mdiFolderLockOutline,
    mdiImageOffOutline,
    mdiPlaylistCheck,
    mdiRefresh,
    mdiShieldCheckOutline,
    mdiTelevisionClassic,
  } from '@mdi/js';
  import { onDestroy, onMount } from 'svelte';
  import DouyinPlan from './DouyinPlan.svelte';
  import FolderRules from './FolderRules.svelte';
  import ImportUpload, { type UploadBatchSummary } from './ImportUpload.svelte';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  type ImportMode = 'upload' | 'scan';

  interface ImportSummary {
    total: number;
    missingCovers: number;
    sources: Record<string, number>;
    rootName: string;
  }

  interface ImportDiffResult extends ImportSummary {
    added: number;
    removed: number;
  }

  let { hub }: Props = $props();

  const IMPORT_AUTHOR_STORAGE_KEY = 'vh-import-author';

  const SOURCE_META: Record<string, { label: string; order: number; iconSource?: string; unit?: string }> = {
    bilibili: { label: '哔哩哔哩', order: 1 },
    douyin: { label: '抖音', order: 2 },
    douyin_live: { label: '抖音图文', order: 3, iconSource: 'douyin', unit: '作品' },
    slideshow: { label: '抖音图文', order: 3, iconSource: 'douyin', unit: '作品' },
    youtube: { label: 'YouTube', order: 4 },
    movie: { label: '电影', order: 5 },
    movies: { label: '电影', order: 5 },
    tv: { label: '电视剧', order: 6 },
    series: { label: '电视剧', order: 6 },
    cinema: { label: '影视', order: 7 },
    other: { label: '其他', order: 99 },
  };

  const IMPORT_RULES = [
    {
      title: '复制新文件与只更新索引的区别',
      description: '「添加文件」会把本地 MP4 / MOV 复制到服务端固定目录；「扫描已有目录」不复制文件，仅重新扫描并更新媒体库索引。',
    },
    {
      title: '固定根目录分类存放',
      description: '新添加文件按 作品/作者名/文件名、电影/文件名、电视剧/剧名/文件名 存入固定根目录，并支持目录扫描自动归类。',
    },
    {
      title: '平台记录不进默认收藏',
      description: '平台点赞与收藏标记仅用于来源筛选与展示，不会自动写入默认收藏夹或本地个人喜好（喜欢 / 特别喜欢）。',
    },
    {
      title: '原图原片 · 无转码无缩略图',
      description: '直接引用原始视频与原始封面文件，不执行后台转码，也不生成额外缩略图。',
    },
  ] as const;

  let activeMode = $state<ImportMode>('upload');
  let prefilledAuthor = $state('');
  let summary = $state<ImportSummary | null>(null);
  let previewResult = $state<ImportDiffResult | null>(null);
  let applyResult = $state<ImportDiffResult | null>(null);
  let lastUploadSummary = $state<UploadBatchSummary | null>(null);
  let autoPreviewPrompt = $state(false);
  let loadingSummary = $state(false);
  let previewing = $state(false);
  let applying = $state(false);
  let unavailableMessage = $state('');
  let actionError = $state('');
  let confirmSection = $state<HTMLElement | undefined>(undefined);

  let requestController: AbortController | null = null;

  const isBusy = $derived(loadingSummary || previewing || applying);
  const activeSummary = $derived(previewResult ?? summary);
  const rootName = $derived(activeSummary?.rootName ?? '');
  const showConfirmPanel = $derived(
    activeMode === 'scan' ||
      previewing ||
      applying ||
      previewResult !== null ||
      applyResult !== null ||
      actionError.length > 0 ||
      autoPreviewPrompt,
  );
  const jumpAuthorName = $derived.by(() => {
    if (lastUploadSummary) {
      return lastUploadSummary.kind === 'local' ? lastUploadSummary.author : '';
    }
    return prefilledAuthor;
  });

  const sourceEntries = $derived.by(() => {
    const rawSources = activeSummary?.sources ?? {};
    return Object.entries(rawSources)
      .map(([key, count]) => {
        const normalized = key.trim().toLowerCase();
        const meta = SOURCE_META[normalized];
        return {
          key,
          normalized,
          label: meta?.label ?? key,
          order: meta?.order ?? 50,
          iconSource: meta?.iconSource ?? normalized,
          unit: meta?.unit ?? '',
          count: Number.isFinite(count) ? count : 0,
        };
      })
      .sort((left, right) => {
        if (left.order !== right.order) {
          return left.order - right.order;
        }
        return right.count - left.count;
      });
  });

  function getImportEndpoint(): string {
    const baseUrl = getBaseUrl().replace(/\/+$/, '');
    return `${baseUrl}/videohub/import`;
  }

  function parseCount(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
  }

  function parseSummaryPayload(raw: unknown): ImportSummary | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const candidate = raw as Record<string, unknown>;
    if (typeof candidate.total !== 'number' || typeof candidate.missingCovers !== 'number') {
      return null;
    }
    const sources: Record<string, number> = {};
    if (candidate.sources && typeof candidate.sources === 'object' && !Array.isArray(candidate.sources)) {
      for (const [key, value] of Object.entries(candidate.sources as Record<string, unknown>)) {
        sources[key] = parseCount(value);
      }
    }
    return {
      total: parseCount(candidate.total),
      missingCovers: parseCount(candidate.missingCovers),
      sources,
      rootName: typeof candidate.rootName === 'string' ? candidate.rootName.trim() : '',
    };
  }

  function parseDiffPayload(raw: unknown): ImportDiffResult | null {
    const baseSummary = parseSummaryPayload(raw);
    if (!baseSummary) {
      return null;
    }
    const candidate = raw as Record<string, unknown>;
    if (typeof candidate.added !== 'number' || typeof candidate.removed !== 'number') {
      return null;
    }
    return {
      ...baseSummary,
      added: parseCount(candidate.added),
      removed: parseCount(candidate.removed),
    };
  }

  async function extractErrorDetail(response: Response): Promise<string> {
    try {
      const payload = (await response.json()) as { message?: unknown; error?: unknown };
      if (typeof payload?.message === 'string' && payload.message.trim()) {
        return payload.message.trim();
      }
      if (typeof payload?.error === 'string' && payload.error.trim()) {
        return payload.error.trim();
      }
    } catch {
      return `HTTP ${response.status}`;
    }
    return `HTTP ${response.status}`;
  }

  function isUnavailableStatus(status: number): boolean {
    return status === 404 || status === 405 || status === 501 || status === 503;
  }

  function isAbortError(error: unknown): boolean {
    return error instanceof DOMException && error.name === 'AbortError';
  }

  async function loadImportSummary() {
    requestController?.abort();
    const controller = new AbortController();
    requestController = controller;

    loadingSummary = true;
    unavailableMessage = '';
    actionError = '';

    try {
      const response = await fetch(getImportEndpoint(), {
        method: 'GET',
        credentials: 'include',
        signal: controller.signal,
      });

      if (!response.ok) {
        const detail = await extractErrorDetail(response);
        if (isUnavailableStatus(response.status)) {
          unavailableMessage = `导入接口当前不可用（${detail}），请确认服务端已启用目录扫描与同步功能。`;
        } else {
          unavailableMessage = `读取导入状态失败（${detail}）。`;
        }
        return;
      }

      const parsed = parseSummaryPayload(await response.json());
      if (!parsed) {
        unavailableMessage = '导入接口返回数据格式异常，当前不可用。';
        return;
      }
      summary = parsed;
    } catch (error) {
      if (isAbortError(error)) {
        return;
      }
      unavailableMessage = '无法连接导入接口，请检查本地服务是否已启动或接口是否开放。';
    } finally {
      if (requestController === controller) {
        loadingSummary = false;
      }
    }
  }

  async function postImportAction(apply: boolean): Promise<ImportDiffResult | null> {
    requestController?.abort();
    const controller = new AbortController();
    requestController = controller;

    if (apply) {
      applying = true;
    } else {
      previewing = true;
      previewResult = null;
      applyResult = null;
    }
    actionError = '';

    try {
      const response = await fetch(getImportEndpoint(), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apply }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const detail = await extractErrorDetail(response);
        if (isUnavailableStatus(response.status)) {
          unavailableMessage = apply
            ? `应用导入接口当前不可用（${detail}），未对媒体库产生变动。`
            : `导入预览接口当前不可用（${detail}），请确认服务端支持固定目录同步。`;
        } else {
          actionError = apply ? `确认入库失败（${detail}）。` : `预览变动失败（${detail}）。`;
        }
        return null;
      }

      const parsed = parseDiffPayload(await response.json());
      if (!parsed) {
        actionError = apply
          ? '确认入库返回格式异常，请刷新确认最新库状态。'
          : '预览接口返回格式异常，无法解析新增与移除数量。';
        return null;
      }

      unavailableMessage = '';
      summary = {
        total: parsed.total,
        missingCovers: parsed.missingCovers,
        sources: parsed.sources,
        rootName: parsed.rootName || summary?.rootName || '',
      };
      return parsed;
    } catch (error) {
      if (isAbortError(error)) {
        return null;
      }
      actionError = apply
        ? '确认入库请求失败，请稍后重试。'
        : '预览变动请求失败，请检查网络连接或服务端状态。';
      return null;
    } finally {
      if (requestController === controller) {
        if (apply) {
          applying = false;
        } else {
          previewing = false;
        }
      }
    }
  }

  async function handlePreview() {
    if (isBusy) {
      return;
    }
    const parsed = await postImportAction(false);
    if (parsed) {
      previewResult = parsed;
    }
  }

  async function handleConfirmApply() {
    if (isBusy || !previewResult) {
      return;
    }
    const parsed = await postImportAction(true);
    if (!parsed) {
      return;
    }
    previewResult = null;
    autoPreviewPrompt = false;
    applyResult = parsed;
    await hub.load();
  }

  async function handleUploadComplete(batch: UploadBatchSummary) {
    lastUploadSummary = batch;
    autoPreviewPrompt = true;
    applyResult = null;
    const parsed = await postImportAction(false);
    if (parsed) {
      previewResult = parsed;
    }
    queueMicrotask(() => {
      confirmSection?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }

  function handleUploadFilesChanged() {
    if (applyResult) {
      applyResult = null;
    }
    if (autoPreviewPrompt) {
      autoPreviewPrompt = false;
    }
  }

  function consumePrefilledAuthor() {
    if (typeof sessionStorage === 'undefined') {
      return;
    }
    try {
      const value = sessionStorage.getItem(IMPORT_AUTHOR_STORAGE_KEY);
      if (value !== null) {
        sessionStorage.removeItem(IMPORT_AUTHOR_STORAGE_KEY);
        const trimmed = value.trim();
        if (trimmed) {
          prefilledAuthor = trimmed;
          activeMode = 'upload';
        }
      }
    } catch {
      prefilledAuthor = '';
    }
  }

  onMount(() => {
    consumePrefilledAuthor();
    void loadImportSummary();
  });

  onDestroy(() => {
    requestController?.abort();
    requestController = null;
  });
</script>

<section class="mx-auto flex w-full max-w-4xl flex-col gap-5 px-2.5 py-3 sm:px-6 sm:py-6">
  <header class="flex flex-wrap items-center justify-between gap-3">
    <div class="flex items-center gap-3">
      <div
        class="flex size-10 shrink-0 items-center justify-center rounded-2xl border border-white/12 bg-[#141414] text-white"
      >
        <Icon icon={mdiCloudDownloadOutline} size="1.3rem" aria-hidden />
      </div>
      <div class="min-w-0">
        <h1 class="text-xl font-bold tracking-tight text-white sm:text-2xl">导入与同步</h1>
        <p class="text-xs text-zinc-400 sm:text-sm">添加新视频到固定目录，或扫描已有目录更新媒体库索引</p>
      </div>
    </div>

    <button
      type="button"
      disabled={isBusy}
      onclick={() => void loadImportSummary()}
      class="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-[#141414] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/25 hover:text-white disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
    >
      <Icon icon={mdiRefresh} size="1rem" class={loadingSummary ? 'animate-spin' : ''} aria-hidden />
      <span>{loadingSummary ? '读取中…' : '刷新统计'}</span>
    </button>
  </header>

  {#if rootName}
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#141414] px-4 py-2.5 text-xs">
      <div class="flex min-w-0 items-center gap-2">
        <Icon icon={mdiFolderLockOutline} size="0.95rem" class="shrink-0 text-zinc-400" aria-hidden />
        <span class="shrink-0 text-zinc-400">固定根目录</span>
        <span class="truncate font-mono text-zinc-100">{rootName}</span>
      </div>
      {#if activeSummary}
        <span class="shrink-0 text-zinc-500 tabular-nums">已索引 {activeSummary.total} 条</span>
      {/if}
    </div>
  {/if}

  {#if unavailableMessage}
    <div
      role="alert"
      class="flex flex-col gap-3 rounded-3xl border border-white/20 bg-[#181818] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
    >
      <div class="flex items-start gap-3">
        <div class="flex size-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white">
          <Icon icon={mdiAlertCircleOutline} size="1.25rem" aria-hidden />
        </div>
        <div class="space-y-1">
          <h2 class="text-sm font-semibold text-white">导入接口当前不可用</h2>
          <p class="text-xs/relaxed text-zinc-300 sm:text-sm">{unavailableMessage}</p>
        </div>
      </div>

      <button
        type="button"
        disabled={isBusy}
        onclick={() => void loadImportSummary()}
        class="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200 disabled:opacity-45 sm:text-sm"
      >
        <Icon icon={mdiRefresh} size="0.95rem" aria-hidden />
        <span>重新检测</span>
      </button>
    </div>
  {/if}

  <section aria-label="导入方式选择" class="grid grid-cols-1 gap-3 sm:grid-cols-2">
    <button
      type="button"
      onclick={() => (activeMode = 'upload')}
      class={[
        'flex flex-col items-start gap-2 rounded-3xl border p-4 text-left transition sm:p-5',
        activeMode === 'upload'
          ? 'border-white bg-white text-black'
          : 'border-white/10 bg-[#141414] text-zinc-200 hover:border-white/25 hover:bg-white/[0.04]',
      ]}
    >
      <div class="flex w-full items-center justify-between gap-2">
        <span class="text-base font-bold">添加文件</span>
        <span
          class={[
            'rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
            activeMode === 'upload' ? 'bg-black text-white' : 'bg-white/10 text-zinc-200',
          ]}
        >
          复制新文件
        </span>
      </div>
      <p class={['text-xs/relaxed', activeMode === 'upload' ? 'text-zinc-700' : 'text-zinc-400']}>
        把本地 MP4 / MOV 复制上传到固定根目录，随后自动预览扫描并写入媒体库。
      </p>
    </button>

    <button
      type="button"
      onclick={() => (activeMode = 'scan')}
      class={[
        'flex flex-col items-start gap-2 rounded-3xl border p-4 text-left transition sm:p-5',
        activeMode === 'scan'
          ? 'border-white bg-white text-black'
          : 'border-white/10 bg-[#141414] text-zinc-200 hover:border-white/25 hover:bg-white/[0.04]',
      ]}
    >
      <div class="flex w-full items-center justify-between gap-2">
        <span class="text-base font-bold">扫描已有目录</span>
        <span
          class={[
            'rounded-full px-2.5 py-0.5 text-[11px] font-semibold',
            activeMode === 'scan' ? 'bg-black text-white' : 'bg-white/10 text-zinc-200',
          ]}
        >
          只更新索引
        </span>
      </div>
      <p class={['text-xs/relaxed', activeMode === 'scan' ? 'text-zinc-700' : 'text-zinc-400']}>
        不复制或移动任何文件，仅扫描固定根目录里已有的视频与封面并同步索引变动。
      </p>
    </button>
  </section>

  <DouyinPlan {hub} />
  {#if activeMode === 'upload'}
    {#if prefilledAuthor}
      <div class="flex items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#141414] px-4 py-2.5 text-xs text-zinc-200">
        <div class="flex items-center gap-2">
          <Icon icon={mdiAccountGroupOutline} size="1rem" class="shrink-0 text-white" aria-hidden />
          <span>已从作者页预填作者：<strong class="font-semibold text-white">{prefilledAuthor}</strong></span>
        </div>
        <button
          type="button"
          onclick={() => hub.navigate('author', 'all', prefilledAuthor)}
          class="shrink-0 rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-white/12 hover:text-white"
        >
          返回作者页
        </button>
      </div>
    {/if}

    <ImportUpload
      {rootName}
      initialAuthor={prefilledAuthor}
      disabled={applying}
      onUploadComplete={handleUploadComplete}
      onFilesChanged={handleUploadFilesChanged}
    />
  {/if}

  {#if activeMode === 'scan'}
    <FolderRules {hub} />
    <section aria-label="目录统计" class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div class="rounded-3xl border border-white/10 bg-[#141414] p-4 sm:p-5">
        <div class="flex items-center justify-between gap-3">
          <span class="text-xs font-medium text-zinc-400 sm:text-sm">目录条目总数</span>
          <span class="flex size-8 items-center justify-center rounded-full bg-white/10 text-white">
            <Icon icon={mdiFilmstrip} size="1.05rem" aria-hidden />
          </span>
        </div>
        {#if loadingSummary && !activeSummary}
          <div class="mt-3 h-8 w-24 animate-pulse rounded-lg bg-white/8"></div>
        {:else}
          <p class="mt-2 text-2xl font-bold tracking-tight text-white tabular-nums sm:text-3xl">
            {activeSummary ? activeSummary.total : '--'}
          </p>
        {/if}
        <p class="mt-1 text-xs text-zinc-500">统计固定目录中可识别的视频与影剧条目</p>
      </div>

      <div class="rounded-3xl border border-white/10 bg-[#141414] p-4 sm:p-5">
        <div class="flex items-center justify-between gap-3">
          <span class="text-xs font-medium text-zinc-400 sm:text-sm">缺少封面条目</span>
          <span class="flex size-8 items-center justify-center rounded-full bg-white/10 text-zinc-300">
            <Icon icon={mdiImageOffOutline} size="1.05rem" aria-hidden />
          </span>
        </div>
        {#if loadingSummary && !activeSummary}
          <div class="mt-3 h-8 w-20 animate-pulse rounded-lg bg-white/8"></div>
        {:else}
          <p
            class={[
              'mt-2 text-2xl font-bold tracking-tight tabular-nums sm:text-3xl',
              (activeSummary?.missingCovers ?? 0) > 0 ? 'text-zinc-200' : 'text-white',
            ]}
          >
            {activeSummary ? activeSummary.missingCovers : '--'}
          </p>
        {/if}
        <p class="mt-1 text-xs text-zinc-500">无原图封面时将保留占位样式，不自动生成缩略图</p>
      </div>
    </section>

    <section aria-label="来源计数" class="overflow-hidden rounded-3xl border border-white/10 bg-[#141414]">
      <div class="flex items-center justify-between gap-2 border-b border-white/[0.07] bg-white/[0.02] px-4 py-3.5 sm:px-6">
        <div class="flex items-center gap-2">
          <Icon icon={mdiPlaylistCheck} size="1.15rem" class="shrink-0 text-white" aria-hidden />
          <h2 class="text-sm font-semibold text-white sm:text-base">来源分布计数</h2>
        </div>
        {#if activeSummary}
          <span class="rounded-full bg-white/8 px-2.5 py-0.5 text-xs text-zinc-400 tabular-nums">
            {sourceEntries.length} 类来源
          </span>
        {/if}
      </div>

      <div class="p-4 sm:p-6">
        {#if loadingSummary && !activeSummary}
          <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {#each [0, 1, 2] as skeletonId (skeletonId)}
              <div class="h-16 animate-pulse rounded-2xl bg-white/6"></div>
            {/each}
          </div>
        {:else if sourceEntries.length === 0}
          <p class="py-3 text-center text-xs text-zinc-500 sm:text-sm">
            {activeSummary ? '当前未检测到来源分类条目' : '暂无来源计数数据'}
          </p>
        {:else}
          <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3">
            {#each sourceEntries as item (item.key)}
              <div class="flex items-center justify-between gap-2 rounded-2xl border border-white/8 bg-[#101010] px-3.5 py-3">
                <div class="flex min-w-0 items-center gap-2.5">
                  {#if item.normalized === 'movie' || item.normalized === 'movies'}
                    <Icon icon={mdiFilmstrip} size="1.05rem" class="shrink-0 text-white" aria-hidden />
                  {:else if item.normalized === 'tv' || item.normalized === 'series'}
                    <Icon icon={mdiTelevisionClassic} size="1.05rem" class="shrink-0 text-zinc-300" aria-hidden />
                  {:else}
                    <LibrarySourceIcon source={item.iconSource} class="size-4.5 shrink-0" />
                  {/if}
                  <span class="truncate text-xs font-medium text-zinc-200 sm:text-sm">{item.label}</span>
                </div>
                <span class="shrink-0 text-sm font-semibold text-white tabular-nums">
                  {item.count}{item.unit ? ` ${item.unit}` : ''}
                </span>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </section>

    <section aria-label="导入规则" class="overflow-hidden rounded-3xl border border-white/10 bg-[#141414]">
      <div class="flex items-center gap-2.5 border-b border-white/[0.07] bg-white/[0.02] px-4 py-3.5 sm:px-6">
        <Icon icon={mdiShieldCheckOutline} size="1.15rem" class="shrink-0 text-white" aria-hidden />
        <h2 class="text-sm font-semibold text-white sm:text-base">导入规则说明</h2>
      </div>

      <div class="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 sm:p-6">
        {#each IMPORT_RULES as rule (rule.title)}
          <div class="flex items-start gap-3 rounded-2xl border border-white/8 bg-[#101010] p-3.5">
            <span class="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-white">
              <Icon icon={mdiFolderLockOutline} size="0.9rem" aria-hidden />
            </span>
            <div class="min-w-0 space-y-1">
              <h3 class="text-xs font-semibold text-zinc-100 sm:text-sm">{rule.title}</h3>
              <p class="text-xs/relaxed text-zinc-400">{rule.description}</p>
            </div>
          </div>
        {/each}
      </div>
    </section>
  {/if}

  {#if showConfirmPanel}
    <section
      bind:this={confirmSection}
      aria-label="预览与执行入库"
      class={[
        'overflow-hidden rounded-3xl border p-4 sm:p-6',
        autoPreviewPrompt && previewResult
          ? 'border-white/45 bg-[#181818] shadow-[0_0_0_1px_rgba(255,255,255,0.2)]'
          : 'border-white/10 bg-[#141414]',
      ]}
    >
      {#if autoPreviewPrompt && lastUploadSummary}
        <div class="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/20 bg-white/[0.06] px-4 py-3 text-xs text-zinc-100 sm:text-sm">
          <span>
            已成功复制 {lastUploadSummary.uploadedCount} 个文件到固定目录
            {#if previewing}
              ，正在自动扫描预览变动…
            {:else if previewResult}
              ，已完成扫描预览，请点击下方「确认入库」完成索引写入。
            {/if}
          </span>
        </div>
      {/if}

      <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div class="space-y-1">
          <h2 class="text-sm font-semibold text-white sm:text-base">
            {activeMode === 'upload' ? '自动预览与确认入库' : '变更预览与确认'}
          </h2>
          <p class="text-xs text-zinc-400 sm:text-sm">
            {activeMode === 'upload'
              ? '复制完成后必须确认入库，媒体库索引才会正式生效'
              : '先预览待新增与待移除条目，确认无误后再写入媒体库索引'}
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={isBusy}
            onclick={() => void handlePreview()}
            class="inline-flex items-center justify-center gap-1.5 rounded-full border border-white/16 bg-white/8 px-4 py-2 text-xs font-semibold text-white transition hover:border-white/30 hover:bg-white/14 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
          >
            <Icon icon={mdiEyeOutline} size="1rem" aria-hidden />
            <span>{previewing ? '预览计算中…' : '预览变动'}</span>
          </button>

          <button
            type="button"
            disabled={isBusy || !previewResult}
            onclick={() => void handleConfirmApply()}
            class={[
              'inline-flex items-center justify-center gap-1.5 rounded-full bg-white px-5 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm',
              autoPreviewPrompt && previewResult ? 'ring-2 ring-white/45 ring-offset-2 ring-offset-[#181818]' : '',
            ]}
          >
            <Icon icon={mdiCloudDownloadOutline} size="1rem" aria-hidden />
            <span>{applying ? '正在入库…' : '确认入库'}</span>
          </button>
        </div>
      </div>

      {#if actionError}
        <div
          role="alert"
          class="mt-4 flex items-center gap-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/12 px-4 py-3 text-xs text-rose-200 sm:text-sm"
        >
          <Icon icon={mdiAlertCircleOutline} size="1.1rem" class="shrink-0 text-rose-400" aria-hidden />
          <span>{actionError}</span>
        </div>
      {/if}

      {#if previewResult}
        <div class="mt-4 rounded-2xl border border-white/25 bg-[#101010] p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-semibold text-white sm:text-sm">变动预览结果（尚未写入索引）</span>
            <span class="text-xs text-zinc-400 tabular-nums">
              预览后总计 {previewResult.total} 条 · 缺封面 {previewResult.missingCovers} 条
            </span>
          </div>

          <div class="mt-3 grid grid-cols-2 gap-3">
            <div class="rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5">
              <span class="text-xs text-zinc-400">预计新增</span>
              <p class="mt-1 text-lg font-bold text-white tabular-nums">+{previewResult.added}</p>
            </div>
            <div class="rounded-xl border border-white/10 bg-black/45 px-3.5 py-2.5">
              <span class="text-xs text-zinc-400">预计移除</span>
              <p class="mt-1 text-lg font-bold text-rose-300 tabular-nums">-{previewResult.removed}</p>
            </div>
          </div>
        </div>
      {/if}

      {#if applyResult}
        <div class="mt-4 flex flex-col gap-3 rounded-2xl border border-white/25 bg-[#101010] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div class="flex items-start gap-2.5">
            <Icon icon={mdiCheckCircleOutline} size="1.2rem" class="mt-0.5 shrink-0 text-white" aria-hidden />
            <div class="space-y-0.5">
              <p class="text-xs font-semibold text-white sm:text-sm">已入库并刷新媒体库</p>
              <p class="text-xs text-zinc-300 tabular-nums">
                新增 {applyResult.added} 条 · 移除 {applyResult.removed} 条 · 当前总计 {applyResult.total} 条
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            {#if lastUploadSummary?.kind === 'movie' || lastUploadSummary?.kind === 'series'}
              <button
                type="button"
                onclick={() => hub.navigate('cinema')}
                class="rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200"
              >
                前往影视
              </button>
              <button
                type="button"
                onclick={() => hub.navigate('library')}
                class="rounded-full border border-white/15 bg-white/8 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/14"
              >
                前往作品库
              </button>
            {:else if jumpAuthorName}
              <button
                type="button"
                onclick={() => hub.navigate('author', 'all', jumpAuthorName)}
                class="rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200"
              >
                前往作者页（{jumpAuthorName}）
              </button>
              <button
                type="button"
                onclick={() => hub.navigate('cinema')}
                class="rounded-full border border-white/15 bg-white/8 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/14"
              >
                前往影视
              </button>
            {:else}
              <button
                type="button"
                onclick={() => hub.navigate('library')}
                class="rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200"
              >
                前往作品库
              </button>
              <button
                type="button"
                onclick={() => hub.navigate('cinema')}
                class="rounded-full border border-white/15 bg-white/8 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/14"
              >
                前往影视
              </button>
            {/if}
            <button
              type="button"
              onclick={() => hub.navigate('home')}
              class="rounded-full border border-white/15 bg-white/8 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/14"
            >
              返回首页
            </button>
          </div>
        </div>
      {/if}
    </section>
  {/if}
</section>
