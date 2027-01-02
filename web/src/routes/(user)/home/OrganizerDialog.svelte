<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiAccountOutline,
    mdiCheck,
    mdiClose,
    mdiFilmstrip,
    mdiFolder,
    mdiFolderOutline,
    mdiFolderPlusOutline,
    mdiMagnify,
    mdiPlus,
    mdiStar,
    mdiStarOutline,
  } from '@mdi/js';
  import { untrack } from 'svelte';
  import { on } from 'svelte/events';
  import { SvelteSet } from 'svelte/reactivity';
  import { authorAliases } from './author-aliases.svelte.ts';
  import { folders } from './folders.svelte.ts';
  import { getSourceLabel } from './library-helpers.ts';
  import type { Clip, HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  let authorQuery = $state('');
  let newAuthorInput = $state('');
  let selectedAuthor = $state('');
  let authorError = $state('');
  let draftCreatedAuthors = $state<string[]>([]);

  let newAlbumInput = $state('');
  let savingDefault = $state(false);
  let albumError = $state('');
  let coverFailed = $state(false);

  let newAuthorRef = $state<HTMLInputElement | undefined>(undefined);
  let newAlbumRef = $state<HTMLInputElement | undefined>(undefined);

  const draftSelectedFolders = new SvelteSet<string>();
  const draftTouchedFolders = new SvelteSet<string>();

  const titleId = `organizer-dialog-${Math.random().toString(36).slice(2, 9)}`;

  const isOpen = $derived(organizer.isOpen && organizer.clips.length > 0);
  const action = $derived(organizer.action);
  const targetClips = $derived(organizer.clips);
  const targetIds = $derived(targetClips.map((clip) => clip.id.trim()).filter(Boolean));
  const primaryClip = $derived(targetClips.length === 1 ? targetClips[0] : null);

  function resolveEffectiveAuthor(clip: Clip): string {
    return organizer.author(clip.id).trim() || clip.author.trim();
  }

  const primaryAuthor = $derived(primaryClip ? resolveEffectiveAuthor(primaryClip) : '');
  const hasCustomAuthor = $derived(targetClips.some((clip) => Boolean(organizer.author(clip.id))));
  const customAuthorCount = $derived(targetClips.filter((clip) => Boolean(organizer.author(clip.id))).length);
  const effectiveAuthorDraft = $derived(newAuthorInput.trim() || selectedAuthor.trim());

  const authorOptions = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const clip of hub.clips) {
      const name = resolveEffectiveAuthor(clip);
      if (!name) {
        continue;
      }
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    for (const custom of organizer.customAuthors) {
      if (!counts.has(custom)) {
        counts.set(custom, 0);
      }
    }
    const draftSet = new Set(draftCreatedAuthors);
    const orderedDrafts: Array<{ name: string; count: number; isDraft: boolean }> = [];
    for (const draft of draftCreatedAuthors) {
      orderedDrafts.push({ name: draft, count: counts.get(draft) ?? 0, isDraft: true });
    }

    const query = authorQuery.trim().toLowerCase();
    const existingList: Array<{ name: string; count: number; isDraft: boolean }> = [];
    for (const [name, count] of counts.entries()) {
      if (draftSet.has(name)) {
        continue;
      }
      existingList.push({ name, count, isDraft: false });
    }
    existingList.sort((a, b) => {
      if (b.count !== a.count) {
        return b.count - a.count;
      }
      return a.name.localeCompare(b.name, 'zh-Hans-CN');
    });

    const combined = [...orderedDrafts, ...existingList];
    if (!query) {
      return combined;
    }
    return combined.filter((entry) => entry.name.toLowerCase().includes(query));
  });

  const albumRows = $derived.by(() => {
    const ids = targetIds;
    const defaultFolder = {
      id: 'default',
      name: '默认收藏夹',
      ids: [...hub.clips, ...hub.cinemaClips].filter((clip) => hub.saved(clip)).map((clip) => clip.id),
    };
    return [defaultFolder, ...folders.items].map((folder) => {
      let matchCount = 0;
      for (const id of ids) {
        if (folder.ids.includes(id)) {
          matchCount += 1;
        }
      }
      const touched = draftTouchedFolders.has(folder.id);
      const checked = draftSelectedFolders.has(folder.id);
      const partial = !touched && matchCount > 0 && matchCount < ids.length;
      let status = '';
      if (partial) {
        status = `部分在内 (${matchCount}/${ids.length})`;
      } else if (checked && matchCount < ids.length) {
        status = '将加入';
      } else if (!checked && matchCount > 0) {
        status = '将移出';
      } else if (checked) {
        status = '已在收藏夹';
      }
      return {
        folder,
        matchCount,
        checked,
        partial,
        status,
      };
    });
  });

  const selectedAlbumCount = $derived(albumRows.filter((row) => row.checked).length);

  const dialogTitle = $derived.by(() => {
    if (action === 'author') {
      return targetClips.length > 1 ? '批量设置作者' : '设置作者';
    }
    if (action === 'remove') {
      return targetClips.length > 1 ? '批量移至回收站' : '移至回收站';
    }
    return targetClips.length > 1 ? '批量加入收藏夹' : '加入收藏夹';
  });

  $effect(() => {
    if (!organizer.isOpen) {
      return;
    }
    void organizer.openVersion;
    untrack(() => {
      coverFailed = false;
      authorQuery = '';
      newAuthorInput = '';
      authorError = '';
      draftCreatedAuthors = [];
      newAlbumInput = '';
      albumError = '';
      draftSelectedFolders.clear();
      draftTouchedFolders.clear();

      if (organizer.action === 'author') {
        const authors = organizer.clips.map((clip) => resolveEffectiveAuthor(clip)).filter(Boolean);
        const firstAuthor = authors[0] ?? '';
        const allSame =
          authors.length === organizer.clips.length &&
          Boolean(firstAuthor) &&
          authors.every((name) => name === firstAuthor);
        selectedAuthor = allSame ? firstAuthor : '';
      } else if (organizer.action === 'album') {
        const ids = organizer.clips.map((clip) => clip.id.trim()).filter(Boolean);
        if (ids.length > 0) {
          if (organizer.clips.every((clip) => hub.saved(clip))) draftSelectedFolders.add('default');
          for (const folder of folders.items) {
            if (ids.every((id) => folder.ids.includes(id))) {
              draftSelectedFolders.add(folder.id);
            }
          }
        }
      }
    });
  });

  $effect(() => {
    if (!isOpen) {
      return;
    }
    return on(
      window,
      'keydown',
      (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          organizer.close();
        }
      },
      { capture: true },
    );
  });

  function portalToBody(node: HTMLElement) {
    document.body.append(node);
    return () => {
      node.remove();
    };
  }

  function getInitial(name: string): string {
    const cleaned = name.trim();
    if (!cleaned) {
      return '作';
    }
    return Array.from(cleaned)[0]?.toUpperCase() ?? '作';
  }

  function handleSelectAuthor(name: string) {
    selectedAuthor = name;
    newAuthorInput = '';
    authorError = '';
  }

  function handleCreateAuthor(event: SubmitEvent) {
    event.preventDefault();
    const cleaned = newAuthorInput.trim();
    if (!cleaned) {
      authorError = '请输入作者名称';
      newAuthorRef?.focus();
      return;
    }
    if (!draftCreatedAuthors.includes(cleaned)) {
      draftCreatedAuthors = [cleaned, ...draftCreatedAuthors];
    }
    selectedAuthor = cleaned;
    newAuthorInput = '';
    authorError = '';
  }

  function handleClearCustomAuthor() {
    if (targetIds.length === 0) {
      return;
    }
    organizer.clearAuthor(targetIds);
    organizer.close();
  }

  function handleConfirmAuthor() {
    const authorToApply = effectiveAuthorDraft;
    if (!authorToApply) {
      authorError = '请选择已有作者或输入新作者名称';
      newAuthorRef?.focus();
      return;
    }
    const grouped = new Map<string, string[]>();
    for (const clip of targetClips) {
      const name = authorAliases.resolve(clip.source, authorToApply);
      const ids = grouped.get(name) ?? [];
      ids.push(clip.id);
      grouped.set(name, ids);
    }
    for (const [name, ids] of grouped) {
      organizer.setAuthor(ids, name);
    }
    organizer.close();
  }

  function handleConfirmRemove() {
    organizer.remove(targetClips);
    organizer.close();
  }

  function toggleFolder(folderId: string) {
    draftTouchedFolders.add(folderId);
    if (draftSelectedFolders.has(folderId)) {
      draftSelectedFolders.delete(folderId);
    } else {
      draftSelectedFolders.add(folderId);
    }
  }

  function handleCreateAlbum(event: SubmitEvent) {
    event.preventDefault();
    const cleaned = newAlbumInput.trim();
    if (!cleaned) {
      albumError = '请输入收藏夹名称';
      newAlbumRef?.focus();
      return;
    }
    const createdId = folders.create(cleaned);
    if (!createdId) {
      albumError = '请先登录后再创建收藏夹';
      return;
    }
    draftTouchedFolders.add(createdId);
    draftSelectedFolders.add(createdId);
    newAlbumInput = '';
    albumError = '';
  }

  async function handleConfirmAlbum() {
    if (savingDefault) return;
    const version = organizer.openVersion;
    if (draftTouchedFolders.has('default')) {
      const desired = draftSelectedFolders.has('default');
      savingDefault = true;
      try {
        for (const clip of targetClips) {
          if (organizer.openVersion !== version || !organizer.isOpen) return;
          if (hub.saved(clip) !== desired) await hub.setSaved(clip, desired);
          if (hub.saved(clip) !== desired) throw new Error();
        }
      } catch {
        albumError = '默认收藏夹更新失败，请重试';
        return;
      } finally {
        savingDefault = false;
      }
    }
    if (organizer.openVersion !== version || !organizer.isOpen) return;
    if (targetIds.length > 0) {
      for (const row of albumRows) {
        if (row.folder.id === 'default' || row.partial || !draftTouchedFolders.has(row.folder.id)) {
          continue;
        }
        if (row.checked) {
          if (row.matchCount < targetIds.length) {
            folders.add(row.folder.id, targetIds);
          }
        } else if (row.matchCount > 0) {
          folders.drop(row.folder.id, targetIds);
        }
      }
    }
    organizer.close();
  }
</script>

{#if isOpen}
  <div {@attach portalToBody} class="fixed inset-0 z-60 flex items-end justify-center p-0 sm:items-center sm:p-4">
    <button
      type="button"
      aria-label="关闭弹窗"
      onclick={() => organizer.close()}
      class="absolute inset-0 bg-black/75 backdrop-blur-xs"
    ></button>

    <div
      role={action === 'remove' ? 'alertdialog' : 'dialog'}
      aria-modal="true"
      aria-labelledby={titleId}
      class="relative z-10 flex max-h-[86dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-white/12 bg-[#14171c] text-zinc-100 shadow-[0_20px_50px_rgba(0,0,0,0.85)] sm:max-w-md sm:rounded-2xl sm:border"
    >
      <div class="flex items-center justify-between gap-3 border-b border-white/8 px-4 py-3.5">
        <div class="flex min-w-0 items-center gap-2.5">
          {#if action === 'author'}
            <span class="flex size-8 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white">
              <Icon icon={mdiAccountOutline} size="1.1rem" aria-hidden />
            </span>
          {:else if action === 'remove'}
            <span class="flex size-8 shrink-0 items-center justify-center rounded-xl bg-rose-500/16 text-rose-400">
              <svg
                class="size-[1.1rem]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.9"
                aria-hidden="true"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"
                />
              </svg>
            </span>
          {:else}
            <span class="flex size-8 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white">
              <Icon icon={mdiFolderPlusOutline} size="1.1rem" aria-hidden />
            </span>
          {/if}

          <div class="min-w-0">
            <h2 id={titleId} class="truncate text-sm font-semibold text-white sm:text-base">{dialogTitle}</h2>
            {#if action === 'author'}
              <p class="truncate text-[11px] text-zinc-400">
                {targetClips.length > 1
                  ? `已选择 ${targetClips.length} 个作品`
                  : primaryAuthor
                    ? `当前作者：${primaryAuthor}`
                    : '选择已有作者或新建作者'}
              </p>
            {:else if action === 'album'}
              <p class="truncate text-[11px] text-zinc-400">
                {#if selectedAlbumCount > 0}
                  已选 {selectedAlbumCount} 个收藏夹 · 取消勾选可移出
                {:else}
                  支持多选收藏夹，取消勾选可从指定收藏夹移出
                {/if}
              </p>
            {:else}
              <p class="truncate text-[11px] text-zinc-400">仅从列表隐藏，不会删除原始文件</p>
            {/if}
          </div>
        </div>

        <button
          type="button"
          aria-label="取消并关闭"
          onclick={() => organizer.close()}
          class="flex size-8 shrink-0 items-center justify-center rounded-full text-zinc-400 transition hover:bg-white/10 hover:text-white"
        >
          <Icon icon={mdiClose} size="1.1rem" aria-hidden />
        </button>
      </div>

      {#if primaryClip}
        <div class="flex items-center gap-2.5 border-b border-white/6 bg-white/3 px-4 py-2.5">
          <div class="relative h-8 w-14 shrink-0 overflow-hidden rounded-md bg-zinc-900 ring-1 ring-white/10">
            {#if primaryClip.cover && !coverFailed}
              <img
                src={primaryClip.cover}
                alt={primaryClip.title || '作品封面'}
                onerror={() => {
                  coverFailed = true;
                }}
                class="size-full object-cover"
              />
            {:else}
              <div class="flex size-full items-center justify-center text-zinc-500">
                <Icon icon={mdiFilmstrip} size="0.95rem" aria-hidden />
              </div>
            {/if}
          </div>
          <div class="min-w-0 flex-1">
            <p class="truncate text-xs font-medium text-zinc-200">{primaryClip.title.trim() || '未命名作品'}</p>
            <p class="truncate text-[11px] text-zinc-500">
              {getSourceLabel(primaryClip.source)}
              {#if primaryAuthor}
                · {primaryAuthor}
              {/if}
            </p>
          </div>
          {#if action === 'author' && hasCustomAuthor}
            <span
              class="shrink-0 rounded-full border border-white/20 bg-white/10 px-2 py-0.5 text-[10px] font-medium text-zinc-200"
            >
              已自定义
            </span>
          {/if}
        </div>
      {:else}
        <div
          class="flex items-center justify-between gap-2 border-b border-white/6 bg-white/3 px-4 py-2 text-xs text-zinc-300"
        >
          <span class="tabular-nums">已选择 {targetClips.length} 个作品</span>
          {#if action === 'author' && customAuthorCount > 0}
            <span class="text-[11px] text-zinc-200 tabular-nums">{customAuthorCount} 个已自定义作者</span>
          {/if}
        </div>
      {/if}

      {#if action === 'author'}
        <div class="border-b border-white/6 px-4 py-2.5">
          <div
            class="flex h-9 items-center gap-2 rounded-xl border border-white/10 bg-[#0d1014] px-3 focus-within:border-white/45"
          >
            <Icon icon={mdiMagnify} size="0.95rem" class="shrink-0 text-zinc-400" aria-hidden />
            <input
              type="search"
              bind:value={authorQuery}
              placeholder="搜索已有作者…"
              aria-label="搜索已有作者"
              class="min-w-0 flex-1 appearance-none bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none sm:text-sm [&::-webkit-search-cancel-button]:hidden"
            />
            {#if authorQuery}
              <button
                type="button"
                aria-label="清空搜索"
                onclick={() => (authorQuery = '')}
                class="flex size-5 items-center justify-center rounded-full text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <Icon icon={mdiClose} size="0.75rem" aria-hidden />
              </button>
            {/if}
          </div>
        </div>

        <div
          role="radiogroup"
          aria-label="已有作者列表"
          class="min-h-24 flex-1 space-y-1 overflow-y-auto px-3 py-2.5 immich-scrollbar"
        >
          {#if authorOptions.length === 0}
            <div class="flex flex-col items-center justify-center py-6 text-center">
              <p class="text-xs font-medium text-zinc-300">
                {authorQuery.trim() ? '未找到匹配的作者' : '暂无可选已有作者'}
              </p>
              <p class="mt-1 text-[11px] text-zinc-500">在下方输入新名称即可创建并分配</p>
            </div>
          {:else}
            {#each authorOptions as entry (entry.name)}
              <button
                type="button"
                role="radio"
                aria-checked={selectedAuthor === entry.name}
                onclick={() => handleSelectAuthor(entry.name)}
                class={[
                  'flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition active:scale-[0.99]',
                  selectedAuthor === entry.name ? 'bg-white text-zinc-950' : 'text-zinc-200 hover:bg-white/6',
                ]}
              >
                <span class="flex min-w-0 flex-1 items-center gap-2.5">
                  <span
                    class={[
                      'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                      selectedAuthor === entry.name ? 'bg-zinc-950 text-white' : 'bg-white/10 text-zinc-200',
                    ]}
                    aria-hidden="true"
                  >
                    {getInitial(entry.name)}
                  </span>
                  <span class="truncate text-sm font-medium">{entry.name}</span>
                  {#if entry.isDraft}
                    <span
                      class={[
                        'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                        selectedAuthor === entry.name ? 'bg-zinc-900/12 text-zinc-900' : 'bg-white/12 text-zinc-200',
                      ]}
                    >
                      新建
                    </span>
                  {/if}
                </span>

                <span class="flex shrink-0 items-center gap-2">
                  {#if entry.count > 0}
                    <span
                      class={[
                        'text-xs tabular-nums',
                        selectedAuthor === entry.name ? 'text-zinc-600' : 'text-zinc-400',
                      ]}
                    >
                      {entry.count} 作品
                    </span>
                  {/if}
                  {#if selectedAuthor === entry.name}
                    <Icon icon={mdiCheck} size="0.95rem" class="text-zinc-950" aria-hidden />
                  {/if}
                </span>
              </button>
            {/each}
          {/if}
        </div>

        <div class="border-t border-white/8 px-4 py-2.5">
          <form onsubmit={handleCreateAuthor} class="space-y-1.5">
            <div class="flex items-center gap-2">
              <input
                bind:this={newAuthorRef}
                type="text"
                maxlength={60}
                bind:value={newAuthorInput}
                oninput={() => {
                  authorError = '';
                }}
                placeholder="输入新作者名称…"
                aria-label="新作者名称"
                class="h-9 min-w-0 flex-1 rounded-xl border border-white/14 bg-[#0d1014] px-3 text-sm text-white placeholder:text-zinc-500 focus:border-white/50 focus:outline-none"
              />
              <button
                type="submit"
                class="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-white/12 px-3 text-xs font-semibold text-white transition hover:bg-white/20"
              >
                <Icon icon={mdiPlus} size="0.95rem" aria-hidden />
                <span>新建</span>
              </button>
            </div>
            {#if authorError}
              <p class="text-[11px] text-rose-400">{authorError}</p>
            {/if}
          </form>
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-2 border-t border-white/8 bg-white/2 px-4 pt-3 pb-[max(env(safe-area-inset-bottom,0px),0.75rem)]"
        >
          <button
            type="button"
            disabled={!hasCustomAuthor}
            onclick={handleClearCustomAuthor}
            class="h-9 rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 text-xs font-medium text-rose-200 transition hover:bg-rose-500/22 disabled:cursor-not-allowed disabled:opacity-35 sm:text-sm"
          >
            清除自定义作者
          </button>

          <div class="ml-auto flex items-center gap-2">
            <button
              type="button"
              onclick={() => organizer.close()}
              class="h-9 rounded-xl border border-white/12 bg-white/6 px-4 text-xs font-medium text-zinc-200 transition hover:bg-white/12 sm:text-sm"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!effectiveAuthorDraft}
              onclick={handleConfirmAuthor}
              class="h-9 rounded-xl bg-white px-5 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
            >
              确定
            </button>
          </div>
        </div>
      {:else if action === 'remove'}
        <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 immich-scrollbar">
          <p class="text-sm/relaxed text-zinc-300">
            {#if targetClips.length > 1}
              确认将所选的 <span class="font-semibold text-white tabular-nums">{targetClips.length}</span> 个作品移至回收站吗？
            {:else}
              确认将「<span class="font-semibold text-white">
                {primaryClip?.title.trim() || '未命名作品'}
              </span>」移至回收站吗？
            {/if}
          </p>
          <p class="rounded-xl border border-white/8 bg-[#0d1014] px-3.5 py-2.5 text-xs/relaxed text-zinc-400">
            移除后仅在本地列表中隐藏，不会删除服务器或磁盘中的原始文件，可在「设置 → 回收站」中随时恢复。
          </p>

          {#if targetClips.length > 1}
            <ul
              class="max-h-44 divide-y divide-white/6 overflow-y-auto rounded-xl border border-white/8 bg-[#0d1014] immich-scrollbar"
            >
              {#each targetClips as clip (clip.id)}
                <li class="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                  <span class="min-w-0 truncate font-medium text-zinc-200">{clip.title.trim() || '未命名作品'}</span>
                  {#if resolveEffectiveAuthor(clip)}
                    <span class="shrink-0 truncate text-[11px] text-zinc-500">{resolveEffectiveAuthor(clip)}</span>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}
        </div>

        <div
          class="flex items-center justify-end gap-2 border-t border-white/8 bg-white/2 px-4 pt-3 pb-[max(env(safe-area-inset-bottom,0px),0.75rem)]"
        >
          <button
            type="button"
            onclick={() => organizer.close()}
            class="h-10 flex-1 rounded-xl border border-white/12 bg-white/6 px-4 text-sm font-medium text-zinc-200 transition hover:bg-white/12 sm:h-9 sm:flex-none"
          >
            取消
          </button>
          <button
            type="button"
            onclick={handleConfirmRemove}
            class="h-10 flex-1 rounded-xl bg-rose-500 px-5 text-sm font-semibold text-white transition hover:bg-rose-400 sm:h-9 sm:flex-none"
          >
            确认移除
          </button>
        </div>
      {:else}
        <div class="min-h-24 flex-1 space-y-1 overflow-y-auto px-3 py-2.5 immich-scrollbar">
          {#if albumRows.length === 0}
            <div class="flex flex-col items-center justify-center py-6 text-center">
              <p class="text-xs font-medium text-zinc-300">还没有自定义收藏夹</p>
              <p class="mt-1 text-[11px] text-zinc-500">在下方输入名称即可创建，同一作品可同时加入多个收藏夹</p>
            </div>
          {:else}
            {#each albumRows as row (row.folder.id)}
              <button
                type="button"
                role="checkbox"
                aria-checked={row.partial ? 'mixed' : row.checked}
                disabled={savingDefault}
                onclick={() => toggleFolder(row.folder.id)}
                class={[
                  'flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition active:scale-[0.99]',
                  row.checked
                    ? 'bg-white text-zinc-950'
                    : row.partial
                      ? 'bg-white/8 text-zinc-100'
                      : 'text-zinc-200 hover:bg-white/6',
                ]}
              >
                <span class="flex min-w-0 flex-1 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    class={[
                      'flex size-5 shrink-0 items-center justify-center rounded-md border transition',
                      row.checked
                        ? 'border-zinc-950 bg-zinc-950 text-white'
                        : row.partial
                          ? 'border-white bg-white text-zinc-950'
                          : 'border-white/25 bg-white/4 text-transparent',
                    ]}
                  >
                    {#if row.partial}
                      <svg
                        class="size-3.5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2.5"
                        aria-hidden="true"
                      >
                        <path stroke-linecap="round" d="M6 12h12" />
                      </svg>
                    {:else}
                      <Icon icon={mdiCheck} size="0.85rem" aria-hidden />
                    {/if}
                  </span>
                  <Icon
                    icon={row.folder.id === 'default'
                      ? row.checked
                        ? mdiStar
                        : mdiStarOutline
                      : row.checked
                        ? mdiFolder
                        : mdiFolderOutline}
                    size="1.05rem"
                    class={row.checked ? 'shrink-0 text-zinc-950' : 'shrink-0 text-zinc-400'}
                    aria-hidden
                  />
                  <span class="truncate text-sm font-medium">{row.folder.name}</span>
                </span>

                <span class="flex shrink-0 items-center gap-2">
                  {#if row.status}
                    <span
                      class={[
                        'rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                        row.status === '将移出'
                          ? 'bg-rose-500/18 text-rose-300'
                          : row.checked
                            ? 'bg-zinc-900/12 text-zinc-900'
                            : 'bg-white/12 text-zinc-200',
                      ]}
                    >
                      {row.status}
                    </span>
                  {/if}
                  <span class={['text-xs tabular-nums', row.checked ? 'text-zinc-600' : 'text-zinc-500']}>
                    {row.folder.ids.length}
                  </span>
                </span>
              </button>
            {/each}
          {/if}
        </div>

        <div class="border-t border-white/8 px-4 py-2.5">
          <form onsubmit={handleCreateAlbum} class="space-y-1.5">
            <div class="flex items-center gap-2">
              <input
                bind:this={newAlbumRef}
                type="text"
                maxlength={40}
                bind:value={newAlbumInput}
                oninput={() => {
                  albumError = '';
                }}
                placeholder="输入新收藏夹名称…"
                aria-label="新收藏夹名称"
                class="h-9 min-w-0 flex-1 rounded-xl border border-white/14 bg-[#0d1014] px-3 text-sm text-white placeholder:text-zinc-500 focus:border-white/50 focus:outline-none"
              />
              <button
                type="submit"
                class="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-white/12 px-3 text-xs font-semibold text-white transition hover:bg-white/20"
              >
                <Icon icon={mdiPlus} size="0.95rem" aria-hidden />
                <span>新建</span>
              </button>
            </div>
            {#if albumError}
              <p class="text-[11px] text-rose-400">{albumError}</p>
            {/if}
          </form>
        </div>

        <div
          class="flex items-center justify-end gap-2 border-t border-white/8 bg-white/2 px-4 pt-3 pb-[max(env(safe-area-inset-bottom,0px),0.75rem)]"
        >
          <button
            type="button"
            onclick={() => organizer.close()}
            class="h-10 flex-1 rounded-xl border border-white/12 bg-white/6 px-4 text-sm font-medium text-zinc-200 transition hover:bg-white/12 sm:h-9 sm:flex-none"
          >
            取消
          </button>
          <button
            type="button"
            disabled={savingDefault}
            onclick={handleConfirmAlbum}
            class="h-10 flex-1 rounded-xl bg-white px-5 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-200 sm:h-9 sm:flex-none"
          >
            确定
          </button>
        </div>
      {/if}
    </div>
  </div>
{/if}
