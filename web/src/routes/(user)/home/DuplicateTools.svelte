<script lang="ts">
  import { getByteUnitString } from '#lib/utils/byte-units.ts';
  import { Icon } from '@immich/ui';
  import {
    mdiAlertCircleOutline,
    mdiCheckCircleOutline,
    mdiContentDuplicate,
    mdiLoading,
    mdiMagnify,
    mdiPlay,
    mdiRefresh,
    mdiShieldCheckOutline,
    mdiStar,
    mdiStopCircleOutline,
    mdiTrashCanOutline,
  } from '@mdi/js';
  import { onDestroy, onMount } from 'svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { getAssetVideoHubMeta } from '../videohub/videohub.ts';
  import { folders } from './folders.svelte.ts';
  import type { Clip, HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  interface DuplicateApiResultItem {
    id: string;
    sha256: string;
  }

  interface DuplicateGroup {
    sha256: string;
    size: number;
    clips: Clip[];
  }

  interface ConfirmRemoveState {
    title: string;
    clips: Clip[];
  }

  type ScanStatus = 'idle' | 'scanning' | 'done' | 'cancelled' | 'error';
  type LibraryState = 'loading' | 'ready' | 'error';

  const DUPLICATES_ENDPOINT = '/videohub-api/duplicates';
  const MAX_BATCH_SIZE = 8;

  let { hub }: Props = $props();

  let libraryState = $state<LibraryState>('loading');
  let libraryError = $state('');
  let status = $state<ScanStatus>('idle');
  let errorMessage = $state('');
  let noticeMessage = $state('');
  let totalVideosScanned = $state(0);
  let totalCandidates = $state(0);
  let completedCandidates = $state(0);
  let totalBatches = $state(0);
  let completedBatches = $state(0);
  let missingSizeCount = $state(0);
  let skippedIds = $state<string[]>([]);
  let rawGroups = $state<DuplicateGroup[]>([]);
  let confirmRemove = $state<ConfirmRemoveState | null>(null);

  const keepByHash = new SvelteMap<string, string>();

  let isDestroyed = false;
  let libraryLoadId = 0;
  let activeRunId = 0;
  let activeController: AbortController | null = null;

  const isLibraryLoading = $derived(libraryState === 'loading' || hub.loading);

  const allVideos = $derived.by(() => {
    const seen = new Set<string>();
    const result: Clip[] = [];
    for (const clip of [...hub.clips, ...hub.cinemaClips]) {
      if (!clip?.id || seen.has(clip.id) || organizer.hidden(clip.id)) {
        continue;
      }
      seen.add(clip.id);
      result.push(clip);
    }
    return result;
  });

  const canStartScan = $derived(libraryState === 'ready' && !hub.loading && allVideos.length >= 2);
  const folderFavoriteIds = $derived.by(() => {
    const ids = new Set<string>();
    for (const folder of folders.items) {
      for (const id of folder.ids) {
        ids.add(id);
      }
    }
    return ids;
  });

  const visibleGroups = $derived.by(() => {
    const groups: DuplicateGroup[] = [];
    for (const group of rawGroups) {
      const activeClips = group.clips.filter((clip) => !organizer.hidden(clip.id));
      if (activeClips.length >= 2) {
        groups.push({
          ...group,
          clips: activeClips,
        });
      }
    }
    return groups;
  });

  const progressPercent = $derived(
    totalCandidates > 0 ? Math.min(100, Math.round((completedCandidates / totalCandidates) * 100)) : 0,
  );

  const totalRemovableClips = $derived.by(() => {
    const result: Clip[] = [];
    for (const group of visibleGroups) {
      result.push(...getRemovableClipsForGroup(group));
    }
    return result;
  });

  const totalReclaimableBytes = $derived(
    totalRemovableClips.reduce((sum, clip) => sum + getClipFileSize(clip), 0),
  );

  function getClipFileSize(clip: Clip): number {
    const size = clip.asset?.exifInfo?.fileSizeInByte;
    return typeof size === 'number' && Number.isFinite(size) && size > 0 ? Math.floor(size) : 0;
  }

  function getClipFileName(clip: Clip): string {
    const fileName = clip.asset?.originalFileName?.trim() ?? '';
    if (fileName) {
      return fileName;
    }
    const title = clip.title.trim();
    return title || clip.id;
  }

  function getClipPath(clip: Clip): string {
    const metaPath = getAssetVideoHubMeta(clip.asset)?.path;
    if (typeof metaPath === 'string' && metaPath.trim()) {
      return metaPath.trim();
    }
    return (clip.asset?.originalPath ?? '').trim();
  }

  function isProtectedFavorite(clip: Clip): boolean {
    return hub.saved(clip) || Boolean(clip.asset?.isFavorite) || folderFavoriteIds.has(clip.id);
  }

  function formatSize(bytes: number): string {
    return bytes > 0 ? getByteUnitString(bytes, 'zh-CN') : '未知大小';
  }

  function getKeptClipId(group: DuplicateGroup): string {
    const selected = keepByHash.get(group.sha256);
    if (selected && group.clips.some((clip) => clip.id === selected)) {
      return selected;
    }
    const favoriteClip = group.clips.find((clip) => isProtectedFavorite(clip));
    return favoriteClip?.id ?? group.clips[0]?.id ?? '';
  }

  function getRemovableClipsForGroup(group: DuplicateGroup): Clip[] {
    const keepId = getKeptClipId(group);
    return group.clips.filter((clip) => clip.id !== keepId && !isProtectedFavorite(clip));
  }

  function selectKeepClip(sha256: string, clipId: string) {
    keepByHash.set(sha256, clipId);
  }

  function buildSizeCandidates(clips: Clip[]): { candidates: Clip[]; missingSizeCount: number } {
    const bySize = new Map<number, Clip[]>();
    let missingCount = 0;
    for (const clip of clips) {
      const size = getClipFileSize(clip);
      if (size <= 0) {
        missingCount += 1;
        continue;
      }
      const bucket = bySize.get(size);
      if (bucket) {
        bucket.push(clip);
      } else {
        bySize.set(size, [clip]);
      }
    }

    const candidates: Clip[] = [];
    for (const bucket of bySize.values()) {
      if (bucket.length >= 2) {
        candidates.push(...bucket);
      }
    }
    return { candidates, missingSizeCount: missingCount };
  }

  async function ensureLibraryLoaded() {
    const loadId = ++libraryLoadId;
    libraryState = 'loading';
    libraryError = '';
    try {
      await hub.loadAuthors();
      if (isDestroyed || loadId !== libraryLoadId) {
        return;
      }
      if (hub.error) {
        libraryError = hub.error;
        libraryState = 'error';
        return;
      }
      libraryState = 'ready';
    } catch (error) {
      if (isDestroyed || loadId !== libraryLoadId) {
        return;
      }
      libraryError = error instanceof Error && error.message ? error.message : '视频库索引加载失败，请重试';
      libraryState = 'error';
    }
  }

  function chunkIds(ids: string[], size: number): string[][] {
    const batches: string[][] = [];
    for (let index = 0; index < ids.length; index += size) {
      batches.push(ids.slice(index, index + size));
    }
    return batches;
  }

  function parseDuplicatesResponse(payload: unknown): {
    results: DuplicateApiResultItem[];
    skipped: string[];
  } {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('查重接口返回格式无效');
    }
    const record = payload as Record<string, unknown>;
    if (!Array.isArray(record.results)) {
      throw new Error('查重接口缺少 results 字段');
    }
    const results: DuplicateApiResultItem[] = [];
    for (const entry of record.results) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        continue;
      }
      const item = entry as Record<string, unknown>;
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      const sha256 = typeof item.sha256 === 'string' ? item.sha256.trim().toLowerCase() : '';
      if (id && sha256) {
        results.push({ id, sha256 });
      }
    }
    const skipped: string[] = [];
    if (Array.isArray(record.skipped)) {
      for (const entry of record.skipped) {
        if (typeof entry === 'string' && entry.trim()) {
          skipped.push(entry.trim());
        }
      }
    }
    return { results, skipped };
  }

  function isAbortError(error: unknown): boolean {
    return error instanceof Error && error.name === 'AbortError';
  }

  async function startScan() {
    if (status === 'scanning' || !canStartScan) {
      return;
    }

    activeController?.abort();
    const runId = ++activeRunId;
    const controller = new AbortController();
    activeController = controller;

    const snapshot = [...allVideos];
    const clipById = new Map(snapshot.map((clip) => [clip.id, clip]));
    const { candidates, missingSizeCount: missingCount } = buildSizeCandidates(snapshot);
    const batches = chunkIds(
      candidates.map((clip) => clip.id),
      MAX_BATCH_SIZE,
    );

    errorMessage = '';
    noticeMessage = '';
    rawGroups = [];
    skippedIds = [];
    missingSizeCount = missingCount;
    keepByHash.clear();
    totalVideosScanned = snapshot.length;
    totalCandidates = candidates.length;
    completedCandidates = 0;
    totalBatches = batches.length;
    completedBatches = 0;

    if (candidates.length === 0) {
      activeController = null;
      status = 'done';
      return;
    }

    status = 'scanning';

    const groupedByHash = new Map<string, Clip[]>();
    const allSkipped = new Set<string>();

    try {
      for (const batch of batches) {
        if (controller.signal.aborted || runId !== activeRunId) {
          return;
        }

        const response = await fetch(DUPLICATES_ENDPOINT, {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ids: batch }),
          signal: controller.signal,
        });

        if (!response.ok) {
          let detail = `查重请求失败（HTTP ${response.status}）`;
          try {
            const errorPayload = (await response.json()) as Record<string, unknown>;
            const serverMessage =
              (typeof errorPayload.error === 'string' && errorPayload.error.trim()) ||
              (typeof errorPayload.message === 'string' && errorPayload.message.trim()) ||
              '';
            if (serverMessage) {
              detail = serverMessage;
            }
          } catch {
            detail = `查重请求失败（HTTP ${response.status}）`;
          }
          throw new Error(detail);
        }

        const payload = await response.json();
        const { results, skipped } = parseDuplicatesResponse(payload);

        for (const id of skipped) {
          allSkipped.add(id);
        }

        for (const entry of results) {
          const clip = clipById.get(entry.id);
          if (!clip) {
            continue;
          }
          const list = groupedByHash.get(entry.sha256);
          if (list) {
            if (!list.some((existing) => existing.id === clip.id)) {
              list.push(clip);
            }
          } else {
            groupedByHash.set(entry.sha256, [clip]);
          }
        }

        if (runId !== activeRunId) {
          return;
        }

        completedBatches += 1;
        completedCandidates += batch.length;
      }

      if (runId !== activeRunId) {
        return;
      }

      const duplicateGroups: DuplicateGroup[] = [];
      for (const [sha256, clips] of groupedByHash.entries()) {
        if (clips.length < 2) {
          continue;
        }
        const size = getClipFileSize(clips[0]);
        duplicateGroups.push({ sha256, size, clips });
        const defaultKeep = clips.find((clip) => isProtectedFavorite(clip)) ?? clips[0];
        keepByHash.set(sha256, defaultKeep.id);
      }

      duplicateGroups.sort((left, right) => right.size * (right.clips.length - 1) - left.size * (left.clips.length - 1));

      rawGroups = duplicateGroups;
      skippedIds = [...allSkipped];
      status = 'done';
    } catch (error) {
      if (runId !== activeRunId) {
        return;
      }
      if (isAbortError(error) || controller.signal.aborted) {
        status = 'cancelled';
        return;
      }
      errorMessage = error instanceof Error && error.message ? error.message : '作品查重失败，请稍后重试';
      status = 'error';
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
    }
  }

  function cancelScan() {
    if (status !== 'scanning') {
      return;
    }
    activeRunId += 1;
    activeController?.abort();
    activeController = null;
    status = 'cancelled';
  }

  function requestRemoveGroup(group: DuplicateGroup) {
    const removable = getRemovableClipsForGroup(group);
    if (removable.length === 0) {
      return;
    }
    confirmRemove = {
      title: `确认将本组 ${removable.length} 个重复项移入回收站？`,
      clips: removable,
    };
  }

  function requestRemoveAll() {
    const removable = totalRemovableClips;
    if (removable.length === 0) {
      return;
    }
    confirmRemove = {
      title: `确认将 ${removable.length} 个重复项移入回收站？`,
      clips: removable,
    };
  }

  function confirmMoveToTrash() {
    if (!confirmRemove) {
      return;
    }
    const targets = confirmRemove.clips.filter((clip) => !isProtectedFavorite(clip) && !organizer.hidden(clip.id));
    confirmRemove = null;
    if (targets.length === 0) {
      return;
    }
    organizer.remove(targets);
    noticeMessage = `已将 ${targets.length} 个重复项移入回收站（未删除磁盘原文件，可在回收站恢复）`;
  }

  onMount(() => {
    void ensureLibraryLoaded();
  });

  onDestroy(() => {
    isDestroyed = true;
    libraryLoadId += 1;
    activeRunId += 1;
    activeController?.abort();
    activeController = null;
  });
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape' && confirmRemove) {
      confirmRemove = null;
    }
  }}
/>

<div class="flex flex-col gap-4">
  <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0d0d0d] p-3.5">
    <div class="min-w-0 space-y-1">
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-sm font-semibold text-white">重复视频查重</span>
        <span class="rounded-full bg-white/[0.08] px-2 py-0.5 text-[11px] text-zinc-300 tabular-nums">
          {#if isLibraryLoading}
            {allVideos.length > 0 ? `正在加载索引（已加载 ${allVideos.length} 部）…` : '正在加载视频索引…'}
          {:else if libraryState === 'error'}
            视频索引未就绪
          {:else}
            共 {allVideos.length} 部视频
          {/if}
        </span>
      </div>
      <p class="text-xs text-zinc-400">
        按文件内容比对重复视频；清理仅移入回收站，不会删除原文件，收藏项自动受保护。
      </p>
    </div>

    <div class="flex shrink-0 flex-wrap items-center gap-2">
      {#if status === 'scanning'}
        <button
          type="button"
          onclick={cancelScan}
          class="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/15 px-3.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25"
        >
          <Icon icon={mdiStopCircleOutline} size="0.95rem" aria-hidden />
          <span>取消扫描</span>
        </button>
      {:else if libraryState === 'error'}
        <button
          type="button"
          onclick={() => void ensureLibraryLoaded()}
          class="inline-flex items-center gap-1.5 rounded-full border border-rose-400/40 bg-rose-500/15 px-4 py-1.5 text-xs font-semibold text-rose-100 transition hover:bg-rose-500/25"
        >
          <Icon icon={mdiRefresh} size="0.95rem" aria-hidden />
          <span>重试加载</span>
        </button>
      {:else}
        <button
          type="button"
          disabled={!canStartScan}
          onclick={() => void startScan()}
          class="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Icon
            icon={isLibraryLoading ? mdiLoading : status === 'done' || status === 'error' ? mdiRefresh : mdiMagnify}
            size="0.95rem"
            class={isLibraryLoading ? 'animate-spin' : ''}
            aria-hidden
          />
          <span>
            {#if isLibraryLoading}
              索引加载中…
            {:else if status === 'done'}
              重新查重
            {:else if status === 'error'}
              重试查重
            {:else}
              开始查重
            {/if}
          </span>
        </button>
      {/if}
    </div>
  </div>

  {#if libraryState === 'error'}
    <div
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
    >
      <div class="flex min-w-0 items-center gap-2">
        <Icon icon={mdiAlertCircleOutline} size="1rem" class="shrink-0 text-rose-300" aria-hidden />
        <span>{libraryError}</span>
      </div>
      <button
        type="button"
        onclick={() => void ensureLibraryLoaded()}
        class="shrink-0 rounded-full border border-rose-400/40 bg-rose-500/15 px-3 py-1 font-medium text-rose-100 transition hover:bg-rose-500/25"
      >
        重试加载
      </button>
    </div>
  {/if}

  {#if status === 'scanning'}
    <div
      role="status"
      aria-live="polite"
      class="space-y-2.5 rounded-xl border border-white/10 bg-[#0d0d0d] p-4"
    >
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span class="font-medium text-white">正在比对重复视频…</span>
        <span class="text-zinc-400 tabular-nums">
          已完成 {completedCandidates} / {totalCandidates} 个候选（第 {completedBatches} / {totalBatches} 批，{progressPercent}%）
        </span>
      </div>
      <div class="h-2 w-full overflow-hidden rounded-full bg-white/10">
        <div
          class="h-full rounded-full bg-white transition-all duration-200"
          style={`width: ${progressPercent}%`}
        ></div>
      </div>
    </div>
  {/if}

  {#if status === 'cancelled'}
    <div
      role="status"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
    >
      <span>已取消本次查重扫描（已完成 {completedCandidates} / {totalCandidates} 个候选）。</span>
      <button
        type="button"
        onclick={() => void startScan()}
        class="rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-1 font-medium text-amber-100 transition hover:bg-amber-500/25"
      >
        重新开始
      </button>
    </div>
  {/if}

  {#if status === 'error'}
    <div
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
    >
      <div class="flex min-w-0 items-center gap-2">
        <Icon icon={mdiAlertCircleOutline} size="1rem" class="shrink-0 text-rose-300" aria-hidden />
        <span>{errorMessage}</span>
      </div>
      <button
        type="button"
        onclick={() => void startScan()}
        class="shrink-0 rounded-full border border-rose-400/40 bg-rose-500/15 px-3 py-1 font-medium text-rose-100 transition hover:bg-rose-500/25"
      >
        重试
      </button>
    </div>
  {/if}

  {#if noticeMessage}
    <div
      role="status"
      class="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200"
    >
      <Icon icon={mdiCheckCircleOutline} size="1rem" class="shrink-0 text-emerald-300" aria-hidden />
      <span>{noticeMessage}</span>
    </div>
  {/if}

  {#if status === 'idle'}
    <div class="rounded-xl border border-dashed border-white/12 bg-[#0d0d0d]/60 px-4 py-8 text-center">
      {#if isLibraryLoading}
        <Icon icon={mdiLoading} size="1.75rem" class="mx-auto animate-spin text-zinc-400" aria-hidden />
        <p class="mt-2 text-sm font-medium text-zinc-200">正在加载视频索引…</p>
        <p class="mt-1 text-xs text-zinc-500">索引加载完成后即可开始查重</p>
      {:else}
        <Icon icon={mdiContentDuplicate} size="1.75rem" class="mx-auto text-zinc-500" aria-hidden />
        <p class="mt-2 text-sm font-medium text-zinc-200">点击「开始查重」手动检测重复视频</p>
        <p class="mt-1 text-xs text-zinc-500">手动触发查重，清理仅移入回收站且自动保护收藏项</p>
      {/if}
    </div>
  {:else if status === 'done' && visibleGroups.length === 0}
    <div class="rounded-xl border border-white/10 bg-[#0d0d0d] px-4 py-8 text-center">
      <Icon icon={mdiCheckCircleOutline} size="1.75rem" class="mx-auto text-emerald-400" aria-hidden />
      <p class="mt-2 text-sm font-medium text-white">未发现内容完全相同的重复作品</p>
      <p class="mt-1 text-xs text-zinc-400 tabular-nums">
        已检查 {totalVideosScanned} 部视频，其中 {totalCandidates} 个同大小候选
        {#if missingSizeCount > 0}
          · {missingSizeCount} 部因缺少文件大小信息被跳过
        {/if}
        {#if skippedIds.length > 0}
          · {skippedIds.length} 个因离线或不可读被跳过
        {/if}
      </p>
    </div>
  {:else if status === 'done' && visibleGroups.length > 0}
    <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0d0d0d] px-4 py-3">
      <div class="space-y-0.5 text-xs">
        <p class="font-medium text-white tabular-nums">
          发现 {visibleGroups.length} 组重复作品，可清理 {totalRemovableClips.length} 项（约 {formatSize(totalReclaimableBytes)}）
        </p>
        {#if missingSizeCount > 0 || skippedIds.length > 0}
          <p class="text-zinc-400 tabular-nums">
            {#if missingSizeCount > 0}
              {missingSizeCount} 部因缺少文件大小信息被跳过
            {/if}
            {#if missingSizeCount > 0 && skippedIds.length > 0}
              ·
            {/if}
            {#if skippedIds.length > 0}
              另有 {skippedIds.length} 个候选因离线或不可读被跳过
            {/if}
          </p>
        {/if}
      </div>

      <button
        type="button"
        disabled={totalRemovableClips.length === 0}
        onclick={requestRemoveAll}
        class="inline-flex items-center gap-1.5 rounded-full border border-rose-500/35 bg-rose-500/15 px-3.5 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Icon icon={mdiTrashCanOutline} size="0.9rem" aria-hidden />
        <span>全部移入回收站（{totalRemovableClips.length}）</span>
      </button>
    </div>

    <div class="flex flex-col gap-3">
      {#each visibleGroups as group, groupIndex (group.sha256)}
        {@const keepId = getKeptClipId(group)}
        {@const groupRemovable = getRemovableClipsForGroup(group)}
        <div class="overflow-hidden rounded-xl border border-white/10 bg-[#0d0d0d]">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5">
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <span class="font-semibold text-white">重复组 #{groupIndex + 1}</span>
              <span class="rounded-full bg-white/[0.08] px-2 py-0.5 text-[11px] text-zinc-300 tabular-nums">
                {group.clips.length} 份 · {formatSize(group.size)}
              </span>
            </div>

            <button
              type="button"
              disabled={groupRemovable.length === 0}
              onclick={() => requestRemoveGroup(group)}
              class="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/12 px-3 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/22 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Icon icon={mdiTrashCanOutline} size="0.85rem" aria-hidden />
              <span>清理本组（{groupRemovable.length}）</span>
            </button>
          </div>

          <div class="divide-y divide-white/[0.06]">
            {#each group.clips as clip (clip.id)}
              {@const favorite = isProtectedFavorite(clip)}
              {@const kept = keepId === clip.id}
              {@const path = getClipPath(clip)}
              <div class="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                <label class="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5">
                  <input
                    type="radio"
                    name={`duplicate-keep-${group.sha256}`}
                    value={clip.id}
                    checked={kept}
                    onchange={() => selectKeepClip(group.sha256, clip.id)}
                    aria-label={`保留 ${getClipFileName(clip)}`}
                    class="mt-1 size-4 shrink-0 cursor-pointer accent-white"
                  />
                  <div class="min-w-0 flex-1 space-y-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="truncate text-sm font-medium text-zinc-100">{getClipFileName(clip)}</span>
                      {#if kept}
                        <span class="rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-medium text-white">
                          保留
                        </span>
                      {/if}
                      {#if favorite}
                        <span class="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                          <Icon icon={mdiStar} size="0.75rem" class="text-amber-400" aria-hidden />
                          <span>已收藏 · 受保护</span>
                        </span>
                      {/if}
                    </div>
                    <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-400">
                      <span class="tabular-nums">{formatSize(getClipFileSize(clip))}</span>
                      {#if clip.author}
                        <span>作者：{clip.author}</span>
                      {/if}
                      {#if path}
                        <span class="truncate font-mono text-[11px] text-zinc-500" title={path}>{path}</span>
                      {/if}
                    </div>
                  </div>
                </label>

                <button
                  type="button"
                  onclick={() => hub.play(clip)}
                  class="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/12 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/30 hover:bg-white/10 hover:text-white"
                >
                  <Icon icon={mdiPlay} size="0.85rem" aria-hidden />
                  <span>预览</span>
                </button>
              </div>
            {/each}
          </div>
        </div>
      {/each}
    </div>
  {/if}
</div>

{#if confirmRemove}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    role="presentation"
    onclick={(event) => {
      if (event.target === event.currentTarget) {
        confirmRemove = null;
      }
    }}
  >
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="duplicate-remove-title"
      aria-describedby="duplicate-remove-desc"
      class="w-full max-w-sm rounded-2xl border border-white/12 bg-[#141414] p-5 shadow-2xl"
    >
      <div class="flex items-center gap-2 text-white">
        <Icon icon={mdiShieldCheckOutline} size="1.15rem" class="shrink-0 text-emerald-400" aria-hidden />
        <h3 id="duplicate-remove-title" class="text-base font-semibold">{confirmRemove.title}</h3>
      </div>
      <p id="duplicate-remove-desc" class="mt-2 text-xs/relaxed text-zinc-400">
        仅移入可恢复回收站，不会删除磁盘原文件；收藏项已自动排除保护。
      </p>

      <div class="mt-5 flex items-center justify-end gap-2">
        <button
          type="button"
          onclick={() => (confirmRemove = null)}
          class="rounded-full border border-white/12 bg-[#1c1c1c] px-4 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/12"
        >
          取消
        </button>
        <button
          type="button"
          onclick={confirmMoveToTrash}
          class="rounded-full bg-rose-500 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-400"
        >
          确认移入回收站
        </button>
      </div>
    </div>
  </div>
{/if}
