<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiCheck, mdiClose, mdiFilmstrip, mdiFolder, mdiFolderOutline, mdiFolderPlusOutline, mdiPlus } from '@mdi/js';
  import { untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { artwork } from './artwork.svelte.ts';
  import { folders } from './folders.svelte.ts';
  import { hasClipCover } from './library-helpers.ts';
  import type { Clip } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    open: boolean;
    clip?: Clip;
    clipIds?: string[];
    onClose: () => void;
  }

  let { open, clip, clipIds, onClose }: Props = $props();

  let creating = $state(false);
  let newName = $state('');
  let createError = $state('');
  let coverFailed = $state(false);
  let nameInput = $state<HTMLInputElement | undefined>(undefined);
  const draftSelected = new SvelteSet<string>();

  const titleId = `folder-picker-${Math.random().toString(36).slice(2, 9)}`;

  const targetIds = $derived.by(() => {
    if (clipIds && clipIds.length > 0) {
      return clipIds.map((id) => id.trim()).filter(Boolean);
    }
    return clip?.id ? [clip.id] : [];
  });

  const selectedCount = $derived(draftSelected.size);

  function getPreviewCover(target: Clip): string {
    const customCover = artwork.cover(target.id).trim();
    if (customCover) {
      return customCover;
    }
    if (hasClipCover(target)) {
      return target.cover;
    }
    const meta = (target.asset as { videohub?: { slides?: Array<{ image?: string }> } | null })?.videohub;
    const firstSlide = meta?.slides?.[0]?.image;
    return typeof firstSlide === 'string' ? firstSlide.trim() : '';
  }

  const clipCoverUrl = $derived(clip ? getPreviewCover(clip) : '');

  function getVisibleCount(ids: string[]): number {
    return ids.filter((id) => !organizer.hidden(id)).length;
  }

  $effect(() => {
    if (!open) {
      return;
    }
    untrack(() => {
      draftSelected.clear();
      if (targetIds.length > 0) {
        for (const folder of folders.items) {
          if (targetIds.every((id) => folder.ids.includes(id))) {
            draftSelected.add(folder.id);
          }
        }
      }
      newName = '';
      createError = '';
      coverFailed = false;
      creating = folders.items.length === 0;
    });
  });

  $effect(() => {
    if (open && creating) {
      queueMicrotask(() => nameInput?.focus());
    }
  });

  function portalToBody(node: HTMLElement) {
    document.body.append(node);
    return () => {
      node.remove();
    };
  }

  function handleWindowKeydown(event: KeyboardEvent) {
    if (open && event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
  }

  function toggleFolder(folderId: string) {
    if (draftSelected.has(folderId)) {
      draftSelected.delete(folderId);
    } else {
      draftSelected.add(folderId);
    }
  }

  function startCreate() {
    creating = true;
    createError = '';
    queueMicrotask(() => nameInput?.focus());
  }

  function cancelCreate() {
    creating = false;
    newName = '';
    createError = '';
  }

  function handleCreateSubmit(event: SubmitEvent) {
    event.preventDefault();
    const cleaned = newName.trim();
    if (!cleaned) {
      createError = '请输入收藏夹名称';
      nameInput?.focus();
      return;
    }
    const createdId = folders.create(cleaned);
    if (!createdId) {
      createError = '请先登录后再创建收藏夹';
      return;
    }
    draftSelected.add(createdId);
    newName = '';
    createError = '';
    creating = false;
  }

  function handleConfirm() {
    if (targetIds.length > 0) {
      for (const folder of folders.items) {
        const shouldContain = draftSelected.has(folder.id);
        const hasAll = targetIds.every((id) => folder.ids.includes(id));
        const hasAny = targetIds.some((id) => folder.ids.includes(id));
        if (shouldContain && !hasAll) {
          folders.add(folder.id, targetIds);
        } else if (!shouldContain && hasAny) {
          folders.drop(folder.id, targetIds);
        }
      }
    }
    onClose();
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

{#if open}
  <div
    {@attach portalToBody}
    class="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4"
  >
    <button
      type="button"
      aria-label="关闭收藏夹选择弹窗"
      onclick={onClose}
      class="absolute inset-0 bg-black/72 backdrop-blur-xs"
    ></button>

    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      class="relative z-10 flex max-h-[82dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-white/12 bg-[#141418] text-zinc-100 shadow-[0_20px_50px_rgba(0,0,0,0.85)] sm:max-w-sm sm:rounded-2xl sm:border"
    >
      <div class="flex items-center justify-between gap-3 border-b border-white/8 px-4 py-3">
        <div class="flex min-w-0 items-center gap-2">
          <span class="flex size-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-zinc-100">
            <Icon icon={mdiFolderPlusOutline} size="1.05rem" aria-hidden />
          </span>
          <div class="min-w-0">
            <h2 id={titleId} class="text-sm font-semibold text-white">加入收藏夹</h2>
            {#if selectedCount > 0}
              <p class="text-[11px] text-zinc-400">已选 {selectedCount} 个收藏夹</p>
            {/if}
          </div>
        </div>

        <button
          type="button"
          aria-label="取消并关闭"
          onclick={onClose}
          class="flex size-8 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
        >
          <Icon icon={mdiClose} size="1.1rem" aria-hidden />
        </button>
      </div>

      {#if clip}
        <div class="flex items-center gap-2.5 border-b border-white/6 bg-white/3 px-4 py-2">
          <div class="relative h-7 w-12 shrink-0 overflow-hidden rounded-md bg-zinc-900 ring-1 ring-white/10">
            {#if clipCoverUrl && !coverFailed}
              <img
                src={clipCoverUrl}
                alt={clip.title || '作品封面'}
                onerror={() => {
                  coverFailed = true;
                }}
                class="size-full object-cover"
              />
            {:else}
              <div class="flex size-full items-center justify-center text-zinc-500">
                <Icon icon={mdiFilmstrip} size="0.9rem" aria-hidden />
              </div>
            {/if}
          </div>
          <p class="min-w-0 flex-1 truncate text-xs text-zinc-300">{clip.title.trim() || '未命名作品'}</p>
        </div>
      {:else if targetIds.length > 1}
        <div class="border-b border-white/6 bg-white/3 px-4 py-2 text-xs text-zinc-400">
          已选择 {targetIds.length} 个作品
        </div>
      {/if}

      <div class="immich-scrollbar min-h-24 flex-1 space-y-1 overflow-y-auto px-3 py-2.5">
        {#if folders.items.length === 0}
          <div class="flex flex-col items-center justify-center py-6 text-center">
            <p class="text-xs font-medium text-zinc-300">还没有自建收藏夹</p>
            <p class="mt-1 text-[11px] text-zinc-500">在下方输入名称即可创建，与默认收藏相互独立</p>
          </div>
        {:else}
          {#each folders.items as folder (folder.id)}
            <button
              type="button"
              role="checkbox"
              aria-checked={draftSelected.has(folder.id)}
              onclick={() => toggleFolder(folder.id)}
              class={[
                'flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition active:scale-[0.99]',
                draftSelected.has(folder.id) ? 'bg-white/12 text-white' : 'text-zinc-200 hover:bg-white/6',
              ]}
            >
              <span class="flex min-w-0 flex-1 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  class={[
                    'flex size-5 shrink-0 items-center justify-center rounded-md border transition',
                    draftSelected.has(folder.id)
                      ? 'border-white bg-white text-zinc-950'
                      : 'border-white/25 bg-white/4 text-transparent',
                  ]}
                >
                  <Icon icon={mdiCheck} size="0.85rem" aria-hidden />
                </span>
                <Icon
                  icon={draftSelected.has(folder.id) ? mdiFolder : mdiFolderOutline}
                  size="1.05rem"
                  class={draftSelected.has(folder.id) ? 'shrink-0 text-white' : 'shrink-0 text-zinc-400'}
                  aria-hidden
                />
                <span class="truncate text-sm font-medium">{folder.name}</span>
              </span>

              <span class="shrink-0 text-xs text-zinc-500 tabular-nums">{getVisibleCount(folder.ids)}</span>
            </button>
          {/each}
        {/if}
      </div>

      <div class="border-t border-white/8 px-4 py-2.5">
        {#if creating}
          <form onsubmit={handleCreateSubmit} class="space-y-1.5">
            <div class="flex items-center gap-2">
              <input
                bind:this={nameInput}
                type="text"
                maxlength="40"
                bind:value={newName}
                oninput={() => {
                  createError = '';
                }}
                placeholder="输入新收藏夹名称"
                aria-label="新收藏夹名称"
                class="h-9 min-w-0 flex-1 rounded-lg border border-white/14 bg-zinc-900 px-3 text-sm text-white placeholder:text-zinc-500 focus:border-white/50 focus:outline-none"
              />
              <button
                type="submit"
                class="h-9 shrink-0 rounded-lg bg-white/12 px-3 text-xs font-semibold text-white transition hover:bg-white/20"
              >
                创建
              </button>
              {#if folders.items.length > 0}
                <button
                  type="button"
                  onclick={cancelCreate}
                  class="h-9 shrink-0 rounded-lg px-2.5 text-xs font-medium text-zinc-400 transition hover:bg-white/8 hover:text-zinc-200"
                >
                  取消
                </button>
              {/if}
            </div>
            {#if createError}
              <p class="text-[11px] text-rose-400">{createError}</p>
            {/if}
          </form>
        {:else}
          <button
            type="button"
            onclick={startCreate}
            class="inline-flex h-8 items-center gap-1.5 rounded-lg px-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10 hover:text-white"
          >
            <Icon icon={mdiPlus} size="1rem" aria-hidden />
            <span>新建收藏夹</span>
          </button>
        {/if}
      </div>

      <div
        class="flex items-center justify-end gap-2 border-t border-white/8 bg-white/2 px-4 pt-3 pb-[max(env(safe-area-inset-bottom,0px),0.75rem)]"
      >
        <button
          type="button"
          onclick={onClose}
          class="h-9 flex-1 rounded-xl border border-white/12 bg-white/6 px-4 text-sm font-medium text-zinc-200 transition hover:bg-white/12 sm:flex-none"
        >
          取消
        </button>
        <button
          type="button"
          onclick={handleConfirm}
          class="h-9 flex-1 rounded-xl bg-white px-5 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-200 sm:flex-none"
        >
          确定
        </button>
      </div>
    </div>
  </div>
{/if}
