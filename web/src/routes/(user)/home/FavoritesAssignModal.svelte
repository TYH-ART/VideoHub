<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiClose } from '@mdi/js';
  import { folders } from './folders.svelte.ts';

  interface Props {
    clipCount: number;
    excludeFolderId?: string | null;
    onClose: () => void;
    onSelectFolder: (folderId: string) => void;
  }

  let { clipCount, excludeFolderId = null, onClose, onSelectFolder }: Props = $props();

  let newFolderName = $state('');

  const availableFolders = $derived(folders.items.filter((folder) => folder.id !== excludeFolderId));

  function handleCreateAndAdd(event: SubmitEvent) {
    event.preventDefault();
    const cleaned = newFolderName.trim();
    if (!cleaned) {
      return;
    }
    const createdId = folders.create(cleaned);
    onSelectFolder(createdId);
    onClose();
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape') {
      onClose();
    }
  }}
/>

<div
  class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }}
>
  <div
    role="dialog"
    aria-modal="true"
    aria-labelledby="favorites-assign-title"
    class="w-full max-w-sm rounded-2xl border border-white/12 bg-[#14171c] p-5 shadow-2xl"
  >
    <div class="flex items-center justify-between gap-3">
      <h2 id="favorites-assign-title" class="text-base font-semibold text-white">
        将 {clipCount} 个视频添加到分组
      </h2>
      <button
        type="button"
        aria-label="关闭弹窗"
        onclick={onClose}
        class="flex size-7 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
      >
        <Icon icon={mdiClose} size="1rem" aria-hidden />
      </button>
    </div>

    <div class="immich-scrollbar mt-3.5 max-h-56 space-y-1.5 overflow-y-auto pr-0.5">
      {#if availableFolders.length === 0}
        <p class="rounded-xl border border-white/8 bg-[#0d1014] px-3 py-4 text-center text-xs text-zinc-400">
          暂无其他自建收藏夹，可在下方直接新建并加入
        </p>
      {:else}
        {#each availableFolders as folder (folder.id)}
          <button
            type="button"
            onclick={() => {
              onSelectFolder(folder.id);
              onClose();
            }}
            class="flex w-full items-center justify-between rounded-xl border border-white/8 bg-[#0d1014] px-3.5 py-2.5 text-left transition hover:border-[#00aeec]/60 hover:bg-[#00aeec]/10"
          >
            <span class="flex min-w-0 items-center gap-2.5">
              <svg class="size-4 shrink-0 text-[#00aeec]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
              </svg>
              <span class="truncate text-sm font-medium text-zinc-100">{folder.name}</span>
            </span>
            <span class="shrink-0 text-xs text-zinc-400 tabular-nums">{folder.ids.length}</span>
          </button>
        {/each}
      {/if}
    </div>

    <form class="mt-4 flex items-center gap-2 border-t border-white/8 pt-3.5" onsubmit={handleCreateAndAdd}>
      <input
        type="text"
        bind:value={newFolderName}
        maxlength={40}
        placeholder="新建收藏夹名称…"
        aria-label="新建收藏夹名称"
        class="min-w-0 flex-1 rounded-lg border border-white/12 bg-[#0d1014] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-[#00aeec] focus:outline-none sm:text-sm"
      />
      <button
        type="submit"
        disabled={!newFolderName.trim()}
        class="shrink-0 rounded-lg bg-[#00aeec] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#19b9f3] disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
      >
        新建并加入
      </button>
    </form>
  </div>
</div>
