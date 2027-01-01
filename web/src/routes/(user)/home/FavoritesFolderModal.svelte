<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiClose } from '@mdi/js';

  interface Props {
    mode: 'create' | 'rename' | 'delete';
    initialName?: string;
    onClose: () => void;
    onSubmitName?: (name: string) => void;
    onConfirmDelete?: () => void;
  }

  let { mode, initialName = '', onClose, onSubmitName, onConfirmDelete }: Props = $props();

  let name = $state('');
  let inputRef = $state<HTMLInputElement | undefined>(undefined);

  $effect(() => {
    name = initialName;
    if (mode !== 'delete') {
      queueMicrotask(() => {
        inputRef?.focus();
        inputRef?.select();
      });
    }
  });

  const trimmedName = $derived(name.trim());
  const modalTitle = $derived(
    mode === 'create' ? '新建收藏夹' : mode === 'rename' ? '修改收藏夹名称' : '删除收藏夹',
  );

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (!trimmedName) {
      return;
    }
    onSubmitName?.(trimmedName);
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
    aria-labelledby="favorites-folder-modal-title"
    class="w-full max-w-sm rounded-2xl border border-white/12 bg-[#14171c] p-5 shadow-2xl"
  >
    <div class="flex items-center justify-between gap-3">
      <h2 id="favorites-folder-modal-title" class="text-base font-semibold text-white">{modalTitle}</h2>
      <button
        type="button"
        aria-label="关闭弹窗"
        onclick={onClose}
        class="flex size-7 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
      >
        <Icon icon={mdiClose} size="1rem" aria-hidden />
      </button>
    </div>

    {#if mode === 'delete'}
      <p class="mt-3 text-sm/relaxed text-zinc-400">
        确定删除自建收藏夹「<span class="font-medium text-white">{initialName}</span>」吗？该操作仅删除分组，不会删除本地或库中的视频文件。
      </p>
      <div class="mt-5 flex items-center justify-end gap-2.5">
        <button
          type="button"
          onclick={onClose}
          class="rounded-lg border border-white/12 bg-white/6 px-4 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/12 sm:text-sm"
        >
          取消
        </button>
        <button
          type="button"
          onclick={() => onConfirmDelete?.()}
          class="rounded-lg bg-rose-500 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-400 sm:text-sm"
        >
          确认删除
        </button>
      </div>
    {:else}
      <form class="mt-4 space-y-4" onsubmit={handleSubmit}>
        <div>
          <label for="favorites-folder-name-input" class="mb-1.5 block text-xs font-medium text-zinc-400">
            收藏夹名称
          </label>
          <input
            id="favorites-folder-name-input"
            bind:this={inputRef}
            type="text"
            bind:value={name}
            maxlength={40}
            placeholder="输入收藏夹名称…"
            class="w-full rounded-xl border border-white/12 bg-[#0d1014] px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:border-[#00aeec] focus:outline-none"
          />
        </div>

        <div class="flex items-center justify-end gap-2.5">
          <button
            type="button"
            onclick={onClose}
            class="rounded-lg border border-white/12 bg-white/6 px-4 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/12 sm:text-sm"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={!trimmedName}
            class="rounded-lg bg-[#00aeec] px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-[#1bbaf3] disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
          >
            {mode === 'create' ? '创建' : '保存'}
          </button>
        </div>
      </form>
    {/if}
  </div>
</div>
