<script lang="ts">
  import { getBaseUrl } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import {
    mdiAlertCircleOutline,
    mdiCheck,
    mdiCheckCircleOutline,
    mdiClose,
    mdiFilmstrip,
    mdiFolderLockOutline,
    mdiRefresh,
    mdiTelevisionClassic,
  } from '@mdi/js';
  import { onDestroy } from 'svelte';

  export type UploadKind = 'local' | 'movie' | 'series';

  export interface UploadBatchSummary {
    kind: UploadKind;
    author: string;
    seriesName: string;
    uploadedCount: number;
    conflictCount: number;
    failedCount: number;
    uploadedPaths: string[];
  }

  interface Props {
    rootName?: string;
    initialAuthor?: string;
    disabled?: boolean;
    onUploadComplete?: (summary: UploadBatchSummary) => void;
    onFilesChanged?: () => void;
  }

  type UploadItemStatus = 'pending' | 'uploading' | 'success' | 'conflict' | 'error';

  interface UploadQueueItem {
    id: string;
    file: File;
    status: UploadItemStatus;
    progress: number;
    uploadedBytes: number;
    uploadedPath: string;
    errorMessage: string;
  }

  const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024 * 1024;
  const ALLOWED_EXTENSION_PATTERN = /\.(mp4|mov)$/i;
  const INVALID_SEGMENT_PATTERN = /[\\/]|^\.\.?$/;

  const KIND_OPTIONS: Array<{
    id: UploadKind;
    label: string;
    hint: string;
    folderLabel: string;
  }> = [
    {
      id: 'local',
      label: '普通作品',
      hint: '存入 作品/ 目录，可按作者归档',
      folderLabel: '作品',
    },
    {
      id: 'movie',
      label: '电影',
      hint: '存入 电影/ 目录，自动归入影视',
      folderLabel: '电影',
    },
    {
      id: 'series',
      label: '电视剧',
      hint: '存入 电视剧/剧名/ 目录，按剧集归档',
      folderLabel: '电视剧',
    },
  ];

  let {
    rootName = '',
    initialAuthor = '',
    disabled = false,
    onUploadComplete,
    onFilesChanged,
  }: Props = $props();

  let selectedKind = $state<UploadKind>('local');
  let authorInput = $state('');
  let seriesInput = $state('');
  let appliedInitialAuthor = '';
  let items = $state<UploadQueueItem[]>([]);
  let isDragging = $state(false);
  let isUploading = $state(false);
  let selectionNotice = $state('');
  let validationError = $state('');
  let fileInput = $state<HTMLInputElement | undefined>(undefined);
  let activeXhr: XMLHttpRequest | null = null;
  let cancelRequested = false;
  let dragDepth = 0;
  let nextItemCounter = 0;

  $effect(() => {
    const cleaned = initialAuthor.trim();
    if (cleaned && cleaned !== appliedInitialAuthor) {
      appliedInitialAuthor = cleaned;
      authorInput = cleaned;
      selectedKind = 'local';
    }
  });

  const normalizedRoot = $derived(rootName.trim().replace(/[\\/]+$/, ''));
  const trimmedAuthor = $derived(authorInput.trim());
  const trimmedSeries = $derived(seriesInput.trim());

  const authorInvalid = $derived(
    selectedKind === 'local' && trimmedAuthor.length > 0 && INVALID_SEGMENT_PATTERN.test(trimmedAuthor),
  );
  const seriesMissing = $derived(selectedKind === 'series' && trimmedSeries.length === 0);
  const seriesInvalid = $derived(
    selectedKind === 'series' && trimmedSeries.length > 0 && INVALID_SEGMENT_PATTERN.test(trimmedSeries),
  );

  const relativeDirPreview = $derived.by(() => {
    if (selectedKind === 'movie') {
      return '电影';
    }
    if (selectedKind === 'series') {
      return `电视剧/${trimmedSeries || '<剧名>'}`;
    }
    return trimmedAuthor ? `作品/${trimmedAuthor}` : '作品';
  });

  const directoryPreview = $derived(
    normalizedRoot ? `${normalizedRoot}/${relativeDirPreview}` : relativeDirPreview,
  );

  const pendingItems = $derived(items.filter((item) => item.status === 'pending'));
  const retryableItems = $derived(
    items.filter((item) => item.status === 'error' && item.file.size > 0 && item.file.size <= MAX_FILE_SIZE_BYTES),
  );
  const successItems = $derived(items.filter((item) => item.status === 'success'));
  const conflictItems = $derived(items.filter((item) => item.status === 'conflict'));
  const failedItems = $derived(items.filter((item) => item.status === 'error'));

  const totalBytes = $derived(items.reduce((sum, item) => sum + item.file.size, 0));
  const uploadedTotalBytes = $derived(
    items.reduce((sum, item) => {
      if (item.status === 'success') {
        return sum + item.file.size;
      }
      if (item.status === 'uploading') {
        return sum + Math.min(item.file.size, item.uploadedBytes);
      }
      return sum;
    }, 0),
  );
  const overallProgress = $derived(
    totalBytes > 0 ? Math.min(100, Math.round((uploadedTotalBytes / totalBytes) * 100)) : 0,
  );

  const canStartUpload = $derived(
    !disabled &&
      !isUploading &&
      pendingItems.length > 0 &&
      !authorInvalid &&
      !seriesMissing &&
      !seriesInvalid,
  );

  function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) {
      return '0 B';
    }
    const kib = 1024;
    const mib = kib * 1024;
    const gib = mib * 1024;
    if (bytes >= gib) {
      return `${(bytes / gib).toFixed(2)} GiB`;
    }
    if (bytes >= mib) {
      return `${(bytes / mib).toFixed(1)} MiB`;
    }
    if (bytes >= kib) {
      return `${(bytes / kib).toFixed(1)} KiB`;
    }
    return `${bytes} B`;
  }

  function buildTargetPath(fileName: string): string {
    return `${directoryPreview}/${fileName}`;
  }

  function buildUploadUrl(fileName: string): string {
    const baseUrl = getBaseUrl().replace(/\/+$/, '');
    const authorParam =
      selectedKind === 'series' ? trimmedSeries : selectedKind === 'local' ? trimmedAuthor : '';
    const params = new URLSearchParams({
      kind: selectedKind,
      author: authorParam,
      name: fileName,
    });
    return `${baseUrl}/videohub/upload?${params.toString()}`;
  }

  function parseResponseMessage(rawText: string, fallbackStatus: number): string {
    if (!rawText) {
      return `HTTP ${fallbackStatus}`;
    }
    try {
      const payload = JSON.parse(rawText) as { message?: unknown; error?: unknown };
      if (typeof payload?.message === 'string' && payload.message.trim()) {
        return payload.message.trim();
      }
      if (typeof payload?.error === 'string' && payload.error.trim()) {
        return payload.error.trim();
      }
    } catch {
      return `HTTP ${fallbackStatus}`;
    }
    return `HTTP ${fallbackStatus}`;
  }

  function parseUploadSuccessPath(rawText: string, fallbackFileName: string): string {
    if (!rawText) {
      return `${relativeDirPreview}/${fallbackFileName}`;
    }
    try {
      const payload = JSON.parse(rawText) as { path?: unknown };
      if (typeof payload?.path === 'string' && payload.path.trim()) {
        return payload.path.trim();
      }
    } catch {
      return `${relativeDirPreview}/${fallbackFileName}`;
    }
    return `${relativeDirPreview}/${fallbackFileName}`;
  }

  function isSameFile(left: File, right: File): boolean {
    return left.name === right.name && left.size === right.size && left.lastModified === right.lastModified;
  }

  function addSelectedFiles(fileList: FileList | File[]) {
    const candidates = [...fileList];
    if (candidates.length === 0) {
      return;
    }

    const rejectedNames: string[] = [];
    const addedItems: UploadQueueItem[] = [];
    let skippedDuplicateCount = 0;

    for (const file of candidates) {
      if (!ALLOWED_EXTENSION_PATTERN.test(file.name)) {
        rejectedNames.push(file.name);
        continue;
      }

      if (items.some((existing) => isSameFile(existing.file, file))) {
        skippedDuplicateCount += 1;
        continue;
      }

      nextItemCounter += 1;
      const id = `upload-${nextItemCounter}`;

      if (file.size <= 0) {
        addedItems.push({
          id,
          file,
          status: 'error',
          progress: 0,
          uploadedBytes: 0,
          uploadedPath: '',
          errorMessage: '文件为空（0 B），无法上传',
        });
        continue;
      }

      if (file.size > MAX_FILE_SIZE_BYTES) {
        addedItems.push({
          id,
          file,
          status: 'error',
          progress: 0,
          uploadedBytes: 0,
          uploadedPath: '',
          errorMessage: `超过单个文件 20 GiB 上限（当前 ${formatBytes(file.size)}）`,
        });
        continue;
      }

      addedItems.push({
        id,
        file,
        status: 'pending',
        progress: 0,
        uploadedBytes: 0,
        uploadedPath: '',
        errorMessage: '',
      });
    }

    if (addedItems.length > 0) {
      items = [...items, ...addedItems];
      onFilesChanged?.();
    }

    const notices: string[] = [];
    if (rejectedNames.length > 0) {
      notices.push(`已跳过非 MP4 / MOV 文件：${rejectedNames.join('、')}`);
    }
    if (skippedDuplicateCount > 0) {
      notices.push(`已忽略 ${skippedDuplicateCount} 个已在列表中的重复文件`);
    }
    selectionNotice = notices.join('；');
    validationError = '';
  }

  function handleFileInputChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      addSelectedFiles(input.files);
    }
    input.value = '';
  }

  function handleDragEnter(event: DragEvent) {
    event.preventDefault();
    if (disabled || isUploading) {
      return;
    }
    dragDepth += 1;
    isDragging = true;
  }

  function handleDragOver(event: DragEvent) {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = disabled || isUploading ? 'none' : 'copy';
    }
  }

  function handleDragLeave(event: DragEvent) {
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      isDragging = false;
    }
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    dragDepth = 0;
    isDragging = false;
    if (disabled || isUploading) {
      return;
    }
    const dropped = event.dataTransfer?.files;
    if (dropped && dropped.length > 0) {
      addSelectedFiles(dropped);
    }
  }

  function updateItem(id: string, patch: Partial<UploadQueueItem>) {
    items = items.map((item) => (item.id === id ? { ...item, ...patch } : item));
  }

  function removeItem(id: string) {
    if (isUploading && items.find((item) => item.id === id)?.status === 'uploading') {
      return;
    }
    items = items.filter((item) => item.id !== id);
  }

  function clearCompletedItems() {
    items = items.filter((item) => item.status !== 'success');
  }

  function clearAllItems() {
    if (isUploading) {
      return;
    }
    items = [];
    selectionNotice = '';
    validationError = '';
  }

  function resetRetryableItems() {
    if (isUploading) {
      return;
    }
    items = items.map((item) =>
      item.status === 'error' && item.file.size > 0 && item.file.size <= MAX_FILE_SIZE_BYTES
        ? { ...item, status: 'pending', progress: 0, uploadedBytes: 0, errorMessage: '' }
        : item,
    );
  }

  function uploadSingleFile(item: UploadQueueItem): Promise<UploadItemStatus> {
    return new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      activeXhr = xhr;

      xhr.open('POST', buildUploadUrl(item.file.name));
      xhr.withCredentials = true;
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');

      xhr.upload.onprogress = (progressEvent) => {
        if (progressEvent.lengthComputable && progressEvent.total > 0) {
          const percent = Math.min(100, Math.round((progressEvent.loaded / progressEvent.total) * 100));
          updateItem(item.id, {
            uploadedBytes: progressEvent.loaded,
            progress: percent,
          });
        }
      };

      xhr.onload = () => {
        if (activeXhr === xhr) {
          activeXhr = null;
        }
        if (xhr.status === 201 || (xhr.status >= 200 && xhr.status < 300)) {
          const uploadedPath = parseUploadSuccessPath(xhr.responseText, item.file.name);
          updateItem(item.id, {
            status: 'success',
            progress: 100,
            uploadedBytes: item.file.size,
            uploadedPath,
            errorMessage: '',
          });
          resolve('success');
          return;
        }

        if (xhr.status === 409) {
          const detail = parseResponseMessage(xhr.responseText, xhr.status);
          updateItem(item.id, {
            status: 'conflict',
            progress: 0,
            uploadedBytes: 0,
            errorMessage: detail !== 'HTTP 409' ? `目标路径已存在（409）：${detail}` : '目标路径已存在（409），已跳过覆盖',
          });
          resolve('conflict');
          return;
        }

        const detail = parseResponseMessage(xhr.responseText, xhr.status);
        let message = `上传失败（${detail}）`;
        if (xhr.status === 413) {
          message = `文件超出服务端大小限制（413）：${detail}`;
        } else if (xhr.status === 401 || xhr.status === 403) {
          message = `无上传权限或登录已失效（${detail}）`;
        } else if (xhr.status === 404 || xhr.status === 405 || xhr.status === 501 || xhr.status === 503) {
          message = `上传接口当前不可用（${detail}）`;
        }
        updateItem(item.id, {
          status: 'error',
          progress: 0,
          uploadedBytes: 0,
          errorMessage: message,
        });
        resolve('error');
      };

      xhr.onerror = () => {
        if (activeXhr === xhr) {
          activeXhr = null;
        }
        updateItem(item.id, {
          status: 'error',
          progress: 0,
          uploadedBytes: 0,
          errorMessage: '网络中断或无法连接上传接口，请检查服务状态后重试',
        });
        resolve('error');
      };

      xhr.onabort = () => {
        if (activeXhr === xhr) {
          activeXhr = null;
        }
        updateItem(item.id, {
          status: 'pending',
          progress: 0,
          uploadedBytes: 0,
          errorMessage: '',
        });
        resolve('error');
      };

      xhr.send(item.file);
    });
  }

  function validateInputs(): boolean {
    if (authorInvalid) {
      validationError = '作者名不能包含 /、\\ 或 ..';
      return false;
    }
    if (seriesMissing) {
      validationError = '选择电视剧时，剧名为必填项';
      return false;
    }
    if (seriesInvalid) {
      validationError = '剧名不能包含 /、\\ 或 ..';
      return false;
    }
    validationError = '';
    return true;
  }

  async function startUpload() {
    if (isUploading || disabled) {
      return;
    }
    if (!validateInputs()) {
      return;
    }

    const queueIds = items.filter((item) => item.status === 'pending').map((item) => item.id);
    if (queueIds.length === 0) {
      validationError = '请先添加至少一个待上传的 MP4 或 MOV 文件';
      return;
    }

    cancelRequested = false;
    isUploading = true;
    selectionNotice = '';

    const uploadedPaths: string[] = [];
    let uploadedCount = 0;
    let conflictCount = 0;
    let failedCount = 0;

    try {
      for (const id of queueIds) {
        if (cancelRequested) {
          break;
        }
        const currentItem = items.find((entry) => entry.id === id);
        if (!currentItem || currentItem.status !== 'pending') {
          continue;
        }

        updateItem(id, {
          status: 'uploading',
          progress: 0,
          uploadedBytes: 0,
          errorMessage: '',
        });

        const outcome = await uploadSingleFile(currentItem);
        if (cancelRequested) {
          break;
        }
        if (outcome === 'success') {
          uploadedCount += 1;
          const updated = items.find((entry) => entry.id === id);
          if (updated?.uploadedPath) {
            uploadedPaths.push(updated.uploadedPath);
          }
        } else if (outcome === 'conflict') {
          conflictCount += 1;
        } else {
          failedCount += 1;
        }
      }
    } finally {
      isUploading = false;
      activeXhr = null;
    }

    if (cancelRequested) {
      selectionNotice = '已取消剩余文件上传';
    }

    if (uploadedCount > 0) {
      onUploadComplete?.({
        kind: selectedKind,
        author: selectedKind === 'local' ? trimmedAuthor : '',
        seriesName: selectedKind === 'series' ? trimmedSeries : '',
        uploadedCount,
        conflictCount,
        failedCount,
        uploadedPaths,
      });
    }
  }

  function handleCancelUpload() {
    if (!isUploading) {
      return;
    }
    cancelRequested = true;
    activeXhr?.abort();
  }

  function selectKind(nextKind: UploadKind) {
    if (isUploading) {
      return;
    }
    selectedKind = nextKind;
    validationError = '';
  }

  onDestroy(() => {
    cancelRequested = true;
    activeXhr?.abort();
    activeXhr = null;
  });
</script>

<section aria-label="添加新文件" class="space-y-4">
  <div class="rounded-3xl border border-white/10 bg-[#141414] p-4 sm:p-6">
    <div class="space-y-4">
      <div>
        <span class="block text-xs font-medium text-zinc-400 sm:text-sm">1. 选择入库分类</span>
        <div class="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          {#each KIND_OPTIONS as option (option.id)}
            {@const isSelected = selectedKind === option.id}
            <button
              type="button"
              disabled={isUploading}
              onclick={() => selectKind(option.id)}
              class={[
                'flex flex-col items-start gap-1 rounded-2xl border px-4 py-3 text-left transition disabled:cursor-not-allowed disabled:opacity-50',
                isSelected
                  ? 'border-white bg-white text-black'
                  : 'border-white/10 bg-[#101010] text-zinc-200 hover:border-white/25 hover:bg-white/[0.04]',
              ]}
            >
              <div class="flex w-full items-center justify-between gap-2">
                <span class="text-sm font-semibold">{option.label}</span>
                {#if option.id === 'movie'}
                  <Icon icon={mdiFilmstrip} size="1rem" class={isSelected ? 'text-black' : 'text-zinc-400'} aria-hidden />
                {:else if option.id === 'series'}
                  <Icon
                    icon={mdiTelevisionClassic}
                    size="1rem"
                    class={isSelected ? 'text-black' : 'text-zinc-400'}
                    aria-hidden
                  />
                {:else}
                  <Icon
                    icon={mdiFolderLockOutline}
                    size="1rem"
                    class={isSelected ? 'text-black' : 'text-zinc-400'}
                    aria-hidden
                  />
                {/if}
              </div>
              <span class={['text-xs', isSelected ? 'text-zinc-700' : 'text-zinc-500']}>{option.hint}</span>
            </button>
          {/each}
        </div>
      </div>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {#if selectedKind === 'local'}
          <label class="block space-y-1.5 sm:col-span-2">
            <span class="text-xs font-medium text-zinc-300 sm:text-sm">作者名（可空）</span>
            <input
              type="text"
              bind:value={authorInput}
              disabled={isUploading}
              placeholder="留空则直接放入 作品/ 根目录；填写则放入 作品/作者名/"
              class="h-10 w-full rounded-xl border border-white/12 bg-[#0d0d0d] px-3.5 text-sm text-white placeholder:text-zinc-500 focus:border-white/45 focus:outline-none disabled:opacity-50"
            />
          </label>
        {:else if selectedKind === 'series'}
          <label class="block space-y-1.5 sm:col-span-2">
            <span class="text-xs font-medium text-zinc-300 sm:text-sm">
              剧名（必填）
              <span class="text-rose-400">*</span>
            </span>
            <input
              type="text"
              bind:value={seriesInput}
              disabled={isUploading}
              placeholder="输入剧集名称，例如：三体、漫长的季节"
              class={[
                'h-10 w-full rounded-xl border bg-[#0d0d0d] px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none disabled:opacity-50',
                seriesMissing || seriesInvalid
                  ? 'border-rose-400/50 focus:border-rose-400'
                  : 'border-white/12 focus:border-white/45',
              ]}
            />
          </label>
        {:else}
          <div class="rounded-2xl border border-white/8 bg-[#101010] px-4 py-3 text-xs text-zinc-400 sm:col-span-2 sm:text-sm">
            电影文件将直接复制到固定目录下的 <span class="font-medium text-zinc-200">电影/</span> 文件夹，无需填写作者或剧名。
          </div>
        {/if}
      </div>

      <div class="rounded-2xl border border-white/10 bg-[#101010] px-4 py-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-xs font-medium text-zinc-400">保存路径预览</span>
          {#if !normalizedRoot}
            <span class="text-[11px] text-zinc-500">等待服务端返回绝对根目录</span>
          {/if}
        </div>
        <p class="mt-1.5 font-mono text-xs break-all text-zinc-100 sm:text-sm">
          {buildTargetPath(items[0]?.file.name ?? '<文件名.mp4>')}
        </p>
        {#if items.length > 1}
          <p class="mt-1 text-xs text-zinc-500">共 {items.length} 个文件将统一保存至：{directoryPreview}/</p>
        {/if}
      </div>
    </div>
  </div>

  <div class="rounded-3xl border border-white/10 bg-[#141414] p-4 sm:p-6">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 class="text-sm font-semibold text-white sm:text-base">2. 选择或拖拽视频文件</h2>
        <p class="mt-0.5 text-xs text-zinc-400">支持多选与拖拽导入 MP4 / MOV 原文件，单个文件最大 20 GiB</p>
      </div>
      {#if items.length > 0 && !isUploading}
        <div class="flex flex-wrap items-center gap-2">
          {#if successItems.length > 0}
            <button
              type="button"
              onclick={clearCompletedItems}
              class="rounded-full border border-white/12 bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-300 transition hover:border-white/25 hover:text-white"
            >
              清除已完成
            </button>
          {/if}
          <button
            type="button"
            onclick={clearAllItems}
            class="rounded-full border border-white/12 bg-white/[0.04] px-3 py-1.5 text-xs text-zinc-300 transition hover:border-white/25 hover:text-white"
          >
            清空列表
          </button>
        </div>
      {/if}
    </div>

    <input
      bind:this={fileInput}
      type="file"
      multiple
      accept=".mp4,.mov,video/mp4,video/quicktime"
      onchange={handleFileInputChange}
      class="sr-only"
    />

    <div
      role="button"
      tabindex="0"
      aria-label="选择或拖拽 MP4 / MOV 文件"
      ondragenter={handleDragEnter}
      ondragover={handleDragOver}
      ondragleave={handleDragLeave}
      ondrop={handleDrop}
      onclick={() => {
        if (!disabled && !isUploading) {
          fileInput?.click();
        }
      }}
      onkeydown={(event) => {
        if ((event.key === 'Enter' || event.key === ' ') && !disabled && !isUploading) {
          event.preventDefault();
          fileInput?.click();
        }
      }}
      class={[
        'mt-4 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-8 text-center transition',
        disabled || isUploading ? 'cursor-not-allowed opacity-50' : '',
        isDragging
          ? 'border-white bg-white/10 text-white'
          : 'border-white/15 bg-[#101010] text-zinc-300 hover:border-white/35 hover:bg-white/[0.03]',
      ]}
    >
      <div class="flex size-11 items-center justify-center rounded-2xl border border-white/12 bg-white/[0.06] text-white">
        <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="M12 16V4m0 0-4 4m4-4 4 4" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </div>
      <p class="mt-3 text-sm font-medium text-white">点击选择文件，或将 MP4 / MOV 拖拽到此处</p>
      <p class="mt-1 text-xs text-zinc-500">原文件直传，保留原始画质不转码</p>
    </div>

    {#if selectionNotice}
      <div
        role="status"
        class="mt-3 flex items-center gap-2 rounded-2xl border border-white/15 bg-white/[0.05] px-4 py-2.5 text-xs text-zinc-200"
      >
        <Icon icon={mdiAlertCircleOutline} size="1rem" class="shrink-0 text-zinc-300" aria-hidden />
        <span>{selectionNotice}</span>
      </div>
    {/if}

    {#if validationError}
      <div
        role="alert"
        class="mt-3 flex items-center gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-2.5 text-xs text-rose-200"
      >
        <Icon icon={mdiAlertCircleOutline} size="1rem" class="shrink-0 text-rose-400" aria-hidden />
        <span>{validationError}</span>
      </div>
    {/if}

    {#if items.length > 0}
      <div class="mt-4 space-y-2.5">
        {#if isUploading || successItems.length > 0 || conflictItems.length > 0 || failedItems.length > 0}
          <div class="rounded-2xl border border-white/10 bg-[#101010] px-4 py-3">
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span class="font-medium text-zinc-200">
                {#if isUploading}
                  正在复制到服务端目录…
                {:else}
                  队列统计：成功 {successItems.length} · 冲突 {conflictItems.length} · 失败 {failedItems.length} · 待传 {pendingItems.length}
                {/if}
              </span>
              <span class="text-zinc-400 tabular-nums">
                {formatBytes(uploadedTotalBytes)} / {formatBytes(totalBytes)} ({overallProgress}%)
              </span>
            </div>
            <div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div class="h-full rounded-full bg-white transition-all duration-150" style:width={`${overallProgress}%`}></div>
            </div>
          </div>
        {/if}

        <ul class="space-y-2">
          {#each items as item (item.id)}
            <li class="rounded-2xl border border-white/10 bg-[#101010] px-3.5 py-3">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="truncate text-xs font-medium text-white sm:text-sm">{item.file.name}</span>
                    <span class="shrink-0 text-xs text-zinc-500 tabular-nums">{formatBytes(item.file.size)}</span>
                    {#if item.status === 'success'}
                      <span class="inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-black">
                        <Icon icon={mdiCheck} size="0.75rem" aria-hidden />
                        <span>已上传</span>
                      </span>
                    {:else if item.status === 'uploading'}
                      <span class="inline-flex items-center gap-1 rounded-full border border-white/25 bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white tabular-nums">
                        {item.progress}%
                      </span>
                    {:else if item.status === 'conflict'}
                      <span class="inline-flex items-center rounded-full border border-amber-400/35 bg-amber-400/12 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                        已存在 (409)
                      </span>
                    {:else if item.status === 'error'}
                      <span class="inline-flex items-center rounded-full border border-rose-400/35 bg-rose-500/12 px-2 py-0.5 text-[11px] font-medium text-rose-200">
                        失败
                      </span>
                    {:else}
                      <span class="inline-flex items-center rounded-full border border-white/12 bg-white/[0.04] px-2 py-0.5 text-[11px] text-zinc-400">
                        待上传
                      </span>
                    {/if}
                  </div>

                  {#if item.status === 'success' && item.uploadedPath}
                    <p class="mt-1 font-mono text-[11px] break-all text-zinc-400">
                      相对路径：{item.uploadedPath}
                    </p>
                  {:else if item.status === 'uploading'}
                    <div class="mt-2 space-y-1">
                      <div class="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div class="h-full rounded-full bg-white transition-all duration-150" style:width={`${item.progress}%`}></div>
                      </div>
                      <p class="text-[11px] text-zinc-400 tabular-nums">
                        {formatBytes(item.uploadedBytes)} / {formatBytes(item.file.size)}
                      </p>
                    </div>
                  {:else if item.errorMessage}
                    <p class={['mt-1 text-xs', item.status === 'conflict' ? 'text-amber-200' : 'text-rose-300']}>
                      {item.errorMessage}
                    </p>
                  {:else}
                    <p class="mt-1 font-mono text-[11px] break-all text-zinc-500">
                      将保存至：{buildTargetPath(item.file.name)}
                    </p>
                  {/if}
                </div>

                {#if item.status !== 'uploading'}
                  <button
                    type="button"
                    aria-label={`移除 ${item.file.name}`}
                    onclick={() => removeItem(item.id)}
                    class="flex size-7 shrink-0 items-center justify-center rounded-full text-zinc-500 transition hover:bg-white/10 hover:text-white"
                  >
                    <Icon icon={mdiClose} size="0.95rem" aria-hidden />
                  </button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      </div>
    {/if}

    <div class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-4">
      <div class="text-xs text-zinc-400">
        {#if seriesMissing}
          <span class="text-rose-300">请先填写剧名再开始上传</span>
        {:else if authorInvalid || seriesInvalid}
          <span class="text-rose-300">名称不能包含路径分隔符 /、\\ 或 ..</span>
        {:else if pendingItems.length > 0}
          <span>共 {pendingItems.length} 个文件待上传，完成后将自动预览变更</span>
        {:else if successItems.length > 0}
          <span class="inline-flex items-center gap-1.5 text-zinc-200">
            <Icon icon={mdiCheckCircleOutline} size="0.95rem" aria-hidden />
            <span>本批次文件已上传完成</span>
          </span>
        {:else}
          <span>支持同时选择多个 MP4 / MOV 文件顺序直传</span>
        {/if}
      </div>

      <div class="flex flex-wrap items-center gap-2">
        {#if retryableItems.length > 0 && !isUploading}
          <button
            type="button"
            onclick={resetRetryableItems}
            class="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-4 py-2 text-xs font-medium text-white transition hover:bg-white/12 sm:text-sm"
          >
            <Icon icon={mdiRefresh} size="0.95rem" aria-hidden />
            <span>重试失败项 ({retryableItems.length})</span>
          </button>
        {/if}

        {#if isUploading}
          <button
            type="button"
            onclick={handleCancelUpload}
            class="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white transition hover:bg-white/18 sm:text-sm"
          >
            <Icon icon={mdiClose} size="0.95rem" aria-hidden />
            <span>取消上传</span>
          </button>
        {:else}
          <button
            type="button"
            disabled={!canStartUpload}
            onclick={() => void startUpload()}
            class="inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            <span>开始添加并复制 ({pendingItems.length})</span>
          </button>
        {/if}
      </div>
    </div>
  </div>
</section>
