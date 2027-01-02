<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiAlertCircleOutline,
    mdiCheckCircleOutline,
    mdiFolderPlusOutline,
    mdiHarddisk,
    mdiRefresh,
    mdiTrashCanOutline,
  } from '@mdi/js';

  export interface PrimarySourceInfo {
    name: string;
    path: string;
    online: boolean;
    count: number;
  }

  export interface VideoSourceItem {
    id: string;
    name: string;
    path: string;
    online: boolean;
    count: number;
  }

  interface SourcesResponse {
    primary?: unknown;
    allowedRoots?: unknown;
    sources?: unknown;
    error?: unknown;
    message?: unknown;
    ok?: unknown;
  }

  interface Props {
    onChanged?: () => void | Promise<void>;
  }

  let { onChanged }: Props = $props();

  const SOURCES_ENDPOINT = '/videohub-api/sources';

  let primarySource = $state<PrimarySourceInfo | null>(null);
  let allowedRoots = $state<string[]>([]);
  let sources = $state<VideoSourceItem[]>([]);
  let isLoading = $state(true);
  let loadError = $state('');
  let actionError = $state('');
  let actionNotice = $state('');
  let newPath = $state('');
  let newName = $state('');
  let isAdding = $state(false);
  let isScanningAll = $state(false);
  let busySourceId = $state<string | null>(null);
  let busyAction = $state<'scan' | 'remove' | null>(null);
  let pendingRemoveId = $state<string | null>(null);

  const onlineCount = $derived((primarySource?.online ? 1 : 0) + sources.filter((item) => item.online).length);
  const totalSourceCount = $derived((primarySource ? 1 : 0) + sources.length);
  const totalVideoCount = $derived((primarySource?.count ?? 0) + sources.reduce((sum, item) => sum + item.count, 0));
  const isBusy = $derived(isAdding || isScanningAll || busySourceId !== null);

  function normalizePath(path: string): string {
    return path.trim().replace(/[\\/]+$/, '');
  }

  function isPrimaryPath(path: string): boolean {
    if (!primarySource) {
      return false;
    }
    const normalized = normalizePath(path);
    return normalized.length > 0 && normalized === normalizePath(primarySource.path);
  }

  function parsePrimarySource(raw: unknown): PrimarySourceInfo | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const candidate = raw as Record<string, unknown>;
    if (typeof candidate.path !== 'string' || !candidate.path.trim()) {
      return null;
    }
    const name = typeof candidate.name === 'string' && candidate.name.trim() ? candidate.name.trim() : '主目录';
    const online = Boolean(candidate.online);
    const count =
      typeof candidate.count === 'number' && Number.isFinite(candidate.count) && candidate.count >= 0
        ? Math.floor(candidate.count)
        : 0;
    return {
      name,
      path: candidate.path.trim(),
      online,
      count,
    };
  }

  function parseAllowedRoots(raw: unknown): string[] | null {
    if (!Array.isArray(raw)) {
      return null;
    }
    const seen = new Set<string>();
    const result: string[] = [];
    for (const entry of raw) {
      if (typeof entry !== 'string') {
        continue;
      }
      const cleaned = entry.trim();
      if (cleaned && !seen.has(cleaned)) {
        seen.add(cleaned);
        result.push(cleaned);
      }
    }
    return result;
  }

  function parseSourceItem(raw: unknown): VideoSourceItem | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const candidate = raw as Record<string, unknown>;
    if (typeof candidate.id !== 'string' || !candidate.id.trim()) {
      return null;
    }
    if (typeof candidate.path !== 'string' || !candidate.path.trim()) {
      return null;
    }
    const name = typeof candidate.name === 'string' && candidate.name.trim() ? candidate.name.trim() : candidate.path;
    const online = Boolean(candidate.online);
    const count =
      typeof candidate.count === 'number' && Number.isFinite(candidate.count) && candidate.count >= 0
        ? Math.floor(candidate.count)
        : 0;
    return {
      id: candidate.id,
      name,
      path: candidate.path,
      online,
      count,
    };
  }

  function extractErrorMessage(payload: SourcesResponse | null, fallback: string): string {
    if (payload) {
      if (typeof payload.error === 'string' && payload.error.trim()) {
        return payload.error.trim();
      }
      if (typeof payload.message === 'string' && payload.message.trim()) {
        return payload.message.trim();
      }
    }
    return fallback;
  }

  function parseSourcesList(payload: SourcesResponse | null): VideoSourceItem[] | null {
    if (!payload || !Array.isArray(payload.sources)) {
      return null;
    }
    return payload.sources.map(parseSourceItem).filter((item): item is VideoSourceItem => item !== null);
  }

  async function readJsonSafely(response: Response): Promise<SourcesResponse | null> {
    try {
      const data = await response.json();
      return data && typeof data === 'object' ? (data as SourcesResponse) : null;
    } catch {
      return null;
    }
  }

  async function loadSources() {
    isLoading = true;
    loadError = '';
    try {
      const response = await fetch(SOURCES_ENDPOINT, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      const payload = await readJsonSafely(response);
      if (!response.ok || payload?.ok === false) {
        loadError = extractErrorMessage(payload, `加载视频来源失败（HTTP ${response.status}）`);
        return;
      }
      const parsed = parseSourcesList(payload);
      if (parsed === null) {
        loadError = '视频来源接口返回格式无效，未能读取目录列表';
        return;
      }
      if (payload && 'primary' in payload) {
        primarySource = parsePrimarySource(payload.primary);
      }
      if (payload && 'allowedRoots' in payload) {
        allowedRoots = parseAllowedRoots(payload.allowedRoots) ?? [];
      }
      sources = parsed;
    } catch {
      loadError = '无法连接到视频来源服务，请检查服务是否正常运行';
    } finally {
      isLoading = false;
    }
  }

  async function postSourceAction(
    body: { action: 'add' | 'scan' | 'remove'; path?: string; name?: string; id?: string },
    fallbackError: string,
  ): Promise<boolean> {
    actionError = '';
    actionNotice = '';
    try {
      const response = await fetch(SOURCES_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(body),
      });
      const payload = await readJsonSafely(response);
      if (!response.ok || payload?.ok === false) {
        actionError = extractErrorMessage(payload, `${fallbackError}（HTTP ${response.status}）`);
        return false;
      }
      if (payload && 'primary' in payload) {
        primarySource = parsePrimarySource(payload.primary);
      }
      if (payload && 'allowedRoots' in payload) {
        allowedRoots = parseAllowedRoots(payload.allowedRoots) ?? [];
      }
      const parsed = parseSourcesList(payload);
      if (parsed !== null) {
        sources = parsed;
        loadError = '';
      } else {
        await loadSources();
        if (loadError) {
          actionError = loadError;
          return false;
        }
      }
      try {
        await onChanged?.();
      } catch {
        return true;
      }
      return true;
    } catch {
      actionError = `${fallbackError}：网络请求失败`;
      return false;
    }
  }

  async function handleAddSource(event: SubmitEvent) {
    event.preventDefault();
    const trimmedPath = newPath.trim();
    const trimmedName = newName.trim();
    if (!trimmedPath) {
      actionError = '请输入要添加的本地或外接硬盘目录路径';
      actionNotice = '';
      return;
    }
    if (isPrimaryPath(trimmedPath)) {
      actionError = '该路径已是默认主目录，已自动合并，无需重复添加或扫描';
      actionNotice = '';
      return;
    }
    if (isBusy) {
      return;
    }
    isAdding = true;
    try {
      const ok = await postSourceAction(
        trimmedName
          ? { action: 'add', path: trimmedPath, name: trimmedName }
          : { action: 'add', path: trimmedPath },
        '添加视频来源失败',
      );
      if (ok) {
        newPath = '';
        newName = '';
        actionNotice = `已添加视频来源：${trimmedName || trimmedPath}`;
      }
    } finally {
      isAdding = false;
    }
  }

  async function handleScanAll() {
    if (isBusy) {
      return;
    }
    isScanningAll = true;
    try {
      const ok = await postSourceAction({ action: 'scan' }, '扫描全部来源失败');
      if (ok) {
        actionNotice = '已完成全部在线来源扫描';
      }
    } finally {
      isScanningAll = false;
    }
  }

  async function handleScanSource(source: VideoSourceItem) {
    if (isBusy) {
      return;
    }
    if (isPrimaryPath(source.path)) {
      actionError = '主目录无需重复扫描';
      actionNotice = '';
      return;
    }
    busySourceId = source.id;
    busyAction = 'scan';
    try {
      const ok = await postSourceAction({ action: 'scan', id: source.id }, `扫描「${source.name}」失败`);
      if (ok) {
        actionNotice = `已完成「${source.name}」扫描`;
      }
    } finally {
      busySourceId = null;
      busyAction = null;
    }
  }

  async function handleRemoveSource(source: VideoSourceItem) {
    if (isBusy) {
      return;
    }
    busySourceId = source.id;
    busyAction = 'remove';
    try {
      const ok = await postSourceAction({ action: 'remove', id: source.id }, `移除「${source.name}」失败`);
      if (ok) {
        pendingRemoveId = null;
        actionNotice = `已移除来源「${source.name}」（硬盘中的视频文件未删除）`;
      }
    } finally {
      busySourceId = null;
      busyAction = null;
    }
  }

  $effect(() => {
    void loadSources();
  });
</script>

<div class="flex flex-col gap-4 p-4 sm:p-5">
  <div class="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-white/10 bg-[#0d0d0d] p-3.5">
    <div class="min-w-0 space-y-1">
      <div class="flex flex-wrap items-center gap-2">
        <span class="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
          默认合并显示
        </span>
        <span class="text-xs text-zinc-400 tabular-nums">
          共 {totalSourceCount} 个来源 · {onlineCount} 个在线 · {totalVideoCount} 个视频
        </span>
      </div>
      <p class="text-xs/relaxed text-zinc-400">
        默认已包含主目录并自动合并显示。添加本机目录或外接硬盘路径后，所有在线来源的视频会与主目录合并展示；拔出硬盘时会标记为离线，移除扩展来源仅断开索引，不会删除硬盘上的任何视频文件。
      </p>
    </div>

    <div class="flex shrink-0 items-center gap-2">
      <button
        type="button"
        disabled={isLoading || isBusy}
        onclick={() => void loadSources()}
        class="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/25 hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
      >
        <Icon icon={mdiRefresh} size="0.9rem" aria-hidden />
        <span>刷新状态</span>
      </button>

      <button
        type="button"
        disabled={isLoading || isBusy || sources.length === 0}
        onclick={() => void handleScanAll()}
        class="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-45"
      >
        <span>{isScanningAll ? '扫描中…' : '全部扫描'}</span>
      </button>
    </div>
  </div>

  <form onsubmit={(event) => void handleAddSource(event)} class="grid gap-2.5 sm:grid-cols-[1fr_11rem_auto]">
    <label class="flex flex-col gap-1">
      <span class="text-xs font-medium text-zinc-300">目录路径</span>
      <input
        type="text"
        bind:value={newPath}
        placeholder="例如 /Volumes/SanDisk/Videos"
        aria-label="视频目录路径"
        disabled={isAdding}
        class="w-full rounded-xl border border-white/12 bg-[#0d0d0d] px-3 py-2 font-mono text-xs text-white placeholder:font-sans placeholder:text-zinc-500 focus:border-white/40 focus:outline-none disabled:opacity-50 sm:text-sm"
      />
    </label>

    <label class="flex flex-col gap-1">
      <span class="text-xs font-medium text-zinc-300">显示名称（可选）</span>
      <input
        type="text"
        bind:value={newName}
        placeholder="例如 移动硬盘 A"
        aria-label="视频来源名称"
        disabled={isAdding}
        class="w-full rounded-xl border border-white/12 bg-[#0d0d0d] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-white/40 focus:outline-none disabled:opacity-50 sm:text-sm"
      />
    </label>

    <div class="flex items-end">
      <button
        type="submit"
        disabled={isBusy}
        class="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto sm:text-sm"
      >
        <Icon icon={mdiFolderPlusOutline} size="1rem" aria-hidden />
        <span>{isAdding ? '添加中…' : '添加目录'}</span>
      </button>
    </div>
  </form>

  {#if allowedRoots.length > 0}
    <div class="flex flex-wrap items-center gap-1.5 rounded-xl border border-white/10 bg-[#0d0d0d] px-3.5 py-2.5 text-xs">
      <span class="text-zinc-400">允许添加的根目录：</span>
      {#each allowedRoots as root (root)}
        <span class="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-zinc-200">
          {root}
        </span>
      {/each}
    </div>
  {/if}

  {#if primarySource}
    <div
      aria-label="主目录来源"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/12 bg-[#0d0d0d] px-4 py-3.5"
    >
      <div class="flex min-w-0 flex-1 items-start gap-2.5">
        <div
          class={[
            'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border',
            primarySource.online
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-300',
          ]}
        >
          <Icon icon={mdiHarddisk} size="1rem" aria-hidden />
        </div>

        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex flex-wrap items-center gap-2">
            <span class="truncate text-sm font-semibold text-white">{primarySource.name}</span>
            <span class="rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-300">
              主目录 · 只读
            </span>
            <span
              class={[
                'rounded-full px-2 py-0.5 text-[11px] font-medium',
                primarySource.online
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300',
              ]}
            >
              {primarySource.online ? '在线' : '离线'}
            </span>
            <span class="text-xs text-zinc-400 tabular-nums">{primarySource.count} 个视频</span>
          </div>
          <p class="truncate font-mono text-xs text-zinc-400" title={primarySource.path}>{primarySource.path}</p>
        </div>
      </div>

      <span class="shrink-0 text-xs text-zinc-500">默认合并，不可移除</span>
    </div>
  {/if}

  {#if actionError}
    <div
      role="alert"
      class="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-200"
    >
      <Icon icon={mdiAlertCircleOutline} size="1rem" class="mt-0.5 shrink-0 text-rose-300" aria-hidden />
      <span class="min-w-0 flex-1">{actionError}</span>
    </div>
  {/if}

  {#if actionNotice}
    <div
      role="status"
      class="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/12 px-3.5 py-2.5 text-xs text-emerald-200"
    >
      <Icon icon={mdiCheckCircleOutline} size="1rem" class="mt-0.5 shrink-0 text-emerald-300" aria-hidden />
      <span class="min-w-0 flex-1">{actionNotice}</span>
    </div>
  {/if}

  {#if isLoading && sources.length === 0}
    <div class="rounded-xl border border-white/10 bg-[#0d0d0d] px-4 py-8 text-center text-xs text-zinc-400">
      正在读取视频来源…
    </div>
  {:else if loadError && sources.length === 0}
    <div
      role="alert"
      class="flex flex-col items-center justify-center gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-8 text-center"
    >
      <p class="text-xs font-medium text-rose-200">{loadError}</p>
      <button
        type="button"
        onclick={() => void loadSources()}
        class="rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/20"
      >
        重试
      </button>
    </div>
  {:else if sources.length === 0}
    <div class="rounded-xl border border-dashed border-white/15 bg-[#0d0d0d] px-4 py-8 text-center">
      <p class="text-sm font-medium text-zinc-200">尚未添加额外视频来源</p>
      <p class="mt-1 text-xs text-zinc-400">当前默认已合并主目录；在上方输入本机或外接硬盘目录路径可继续扩展视频库。</p>
    </div>
  {:else}
    <ul aria-label="视频来源列表" class="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/10 bg-[#0d0d0d]">
      {#each sources as source (source.id)}
        {@const isRowBusy = busySourceId === source.id}
        <li class="flex flex-col gap-3 px-4 py-3.5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div class="flex min-w-0 flex-1 items-start gap-2.5">
              <div
                class={[
                  'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border',
                  source.online
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-300',
                ]}
              >
                <Icon icon={mdiHarddisk} size="1rem" aria-hidden />
              </div>

              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="truncate text-sm font-semibold text-white">{source.name}</span>
                  <span
                    class={[
                      'rounded-full px-2 py-0.5 text-[11px] font-medium',
                      source.online
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300',
                    ]}
                  >
                    {source.online ? '在线' : '离线'}
                  </span>
                  <span class="text-xs text-zinc-400 tabular-nums">{source.count} 个视频</span>
                </div>
                <p class="truncate font-mono text-xs text-zinc-400" title={source.path}>{source.path}</p>
              </div>
            </div>

            <div class="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={isBusy}
                onclick={() => void handleScanSource(source)}
                class="rounded-full border border-white/12 bg-white/[0.04] px-3 py-1 text-xs font-medium text-zinc-200 transition hover:border-white/25 hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isRowBusy && busyAction === 'scan' ? '扫描中…' : '扫描'}
              </button>

              <button
                type="button"
                disabled={isBusy}
                onclick={() => (pendingRemoveId = pendingRemoveId === source.id ? null : source.id)}
                class="inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/10 px-3 py-1 text-xs font-medium text-rose-200 transition hover:border-rose-400/60 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Icon icon={mdiTrashCanOutline} size="0.85rem" aria-hidden />
                <span>移除</span>
              </button>
            </div>
          </div>

          {#if pendingRemoveId === source.id}
            <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs">
              <span class="text-rose-100">仅移除此视频来源，不会删除硬盘上的任何视频文件。</span>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isRowBusy}
                  onclick={() => (pendingRemoveId = null)}
                  class="rounded-full border border-white/15 bg-black/30 px-2.5 py-1 text-xs text-zinc-200 transition hover:bg-white/10 disabled:opacity-45"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={isRowBusy}
                  onclick={() => void handleRemoveSource(source)}
                  class="rounded-full bg-rose-500 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-rose-400 disabled:opacity-45"
                >
                  {isRowBusy && busyAction === 'remove' ? '移除中…' : '确认移除'}
                </button>
              </div>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>
