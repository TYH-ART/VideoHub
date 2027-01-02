<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiArrowRight, mdiCheck, mdiMagnify, mdiMerge, mdiUndo } from '@mdi/js';
  import { onMount } from 'svelte';
  import AuthorAvatar from './AuthorAvatar.svelte';
  import { authorAliases } from './author-aliases.svelte.ts';
  import {
    AUTHOR_PLATFORMS,
    authorOrders,
    normalizeAuthorPlatform,
    type AuthorPlatform,
  } from './authors.svelte.ts';
  import type { HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
    platform: AuthorPlatform;
  }

  let { hub, platform }: Props = $props();

  let oldQuery = $state('');
  let newQuery = $state('');
  let fromAuthor = $state('');
  let toAuthor = $state('');
  let confirming = $state(false);
  let lastMerge = $state<{ recordId: string; from: string; to: string; affectedCount: number } | null>(null);
  let errorMessage = $state('');

  const platformLabel = $derived(AUTHOR_PLATFORMS.find((entry) => entry.id === platform)?.label ?? platform);
  const platformAuthors = $derived(authorOrders.getSortedAuthors(hub.clips, platform));
  const activeRules = $derived(authorAliases.getRules(platform));

  const filteredOldAuthors = $derived.by(() => {
    const q = oldQuery.trim().toLowerCase();
    if (!q) {
      return platformAuthors;
    }
    return platformAuthors.filter((entry) => entry.name.toLowerCase().includes(q));
  });

  const filteredNewAuthors = $derived.by(() => {
    const q = newQuery.trim().toLowerCase();
    return platformAuthors.filter((entry) => {
      if (entry.name === fromAuthor) {
        return false;
      }
      if (!q) {
        return true;
      }
      return entry.name.toLowerCase().includes(q);
    });
  });

  const fromEntry = $derived(platformAuthors.find((entry) => entry.name === fromAuthor) ?? null);
  const toEntry = $derived(platformAuthors.find((entry) => entry.name === toAuthor) ?? null);

  const customAffectedCount = $derived.by(() => {
    if (!fromAuthor) {
      return 0;
    }
    let count = 0;
    for (const clip of hub.clips) {
      if (organizer.hidden(clip.id) || normalizeAuthorPlatform(clip.source) !== platform) {
        continue;
      }
      if (organizer.author(clip.id).trim() === fromAuthor) {
        count += 1;
      }
    }
    return count;
  });

  const mergeCheck = $derived.by(() => {
    if (!fromAuthor || !toAuthor) {
      return null;
    }
    return authorAliases.canMerge(platform, fromAuthor, toAuthor);
  });

  const canStartConfirm = $derived(Boolean(fromEntry && toEntry && mergeCheck?.ok));

  onMount(() => {
    authorAliases.syncUser();
  });

  $effect(() => {
    void platform;
    oldQuery = '';
    newQuery = '';
    fromAuthor = '';
    toAuthor = '';
    confirming = false;
    lastMerge = null;
    errorMessage = '';
  });

  function pickFrom(name: string) {
    fromAuthor = name;
    if (toAuthor === name) {
      toAuthor = '';
    }
    confirming = false;
    errorMessage = '';
  }

  function pickTo(name: string) {
    toAuthor = name;
    confirming = false;
    errorMessage = '';
  }

  function requestConfirm() {
    if (!canStartConfirm) {
      return;
    }
    errorMessage = '';
    confirming = true;
  }

  function executeMerge() {
    if (!fromAuthor || !toAuthor) {
      return;
    }
    const result = authorAliases.mergeAuthor(platform, fromAuthor, toAuthor, hub.clips);
    if (!result.ok) {
      confirming = false;
      errorMessage =
        result.reason === 'cycle'
          ? '无法合并：该规则会形成循环引用。'
          : result.reason === 'same'
            ? '旧作者名与目标作者名不能相同。'
            : '请先选择旧作者名与目标作者名。';
      return;
    }
    lastMerge = {
      recordId: result.record.id,
      from: result.record.from,
      to: result.record.to,
      affectedCount: result.affectedCount,
    };
    fromAuthor = '';
    toAuthor = '';
    confirming = false;
    errorMessage = '';
  }

  function handleUndoLast() {
    if (!lastMerge) {
      return;
    }
    authorAliases.undoMerge(lastMerge.recordId);
    lastMerge = null;
  }

  function handleUndoRule(from: string) {
    authorAliases.undoRule(platform, from);
    if (lastMerge?.from === from) {
      lastMerge = null;
    }
  }
</script>

<section aria-label="合并作者" class="overflow-hidden rounded-2xl border border-white/10 bg-[#141416]">
  <div class="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-3.5 sm:px-5">
    <div class="flex min-w-0 items-center gap-2">
      <Icon icon={mdiMerge} size="1rem" class="shrink-0 text-zinc-300" aria-hidden />
      <h2 class="text-sm font-medium text-zinc-100">合并作者</h2>
      <span class="rounded-full bg-white/[0.06] px-2 py-0.5 text-[11px] text-zinc-400">
        {platformLabel}
      </span>
      {#if activeRules.length > 0}
        <span class="rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] text-sky-300 tabular-nums">
          {activeRules.length} 条规则
        </span>
      {/if}
    </div>
    <span class="text-xs text-zinc-500">同平台合并，不改本地文件，保留播放记录与收藏</span>
  </div>

  <div class="flex flex-col gap-4 p-4 sm:p-5">
    {#if lastMerge}
      <div
        role="status"
        class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200"
      >
        <span>
          已将「{lastMerge.from}」的 {lastMerge.affectedCount} 个作品合并到「{lastMerge.to}」，后续导入同名作品也会自动归入。
        </span>
        <button
          type="button"
          onclick={handleUndoLast}
          class="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-100 transition hover:bg-emerald-500/25"
        >
          <Icon icon={mdiUndo} size="0.85rem" aria-hidden />
          <span>撤销本次合并</span>
        </button>
      </div>
    {/if}

    {#if platformAuthors.length < 2}
      <div class="rounded-xl border border-white/[0.06] bg-black/20 px-4 py-5 text-center text-xs text-zinc-500">
        当前平台至少需要 2 位作者才可合并
      </div>
    {:else}
      <div class="grid gap-3 md:grid-cols-2">
        <div class="flex flex-col gap-2 rounded-xl border border-white/[0.08] bg-black/25 p-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-zinc-300">1. 选择旧作者名（被合并）</span>
            {#if fromAuthor}
              <span class="truncate text-xs text-sky-300">{fromAuthor}</span>
            {/if}
          </div>
          <label class="relative flex items-center">
            <Icon icon={mdiMagnify} size="0.95rem" class="pointer-events-none absolute left-2.5 text-zinc-500" aria-hidden />
            <input
              type="search"
              bind:value={oldQuery}
              placeholder="搜索旧作者"
              aria-label="搜索旧作者"
              class="h-8 w-full rounded-lg border border-white/10 bg-white/[0.04] pl-8 pr-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
            />
          </label>
          <div class="max-h-44 overflow-y-auto rounded-lg border border-white/[0.06] bg-black/20 immich-scrollbar">
            {#if filteredOldAuthors.length === 0}
              <p class="px-3 py-4 text-center text-xs text-zinc-500">暂无匹配作者</p>
            {:else}
              <ul class="divide-y divide-white/[0.05]">
                {#each filteredOldAuthors as entry (entry.name)}
                  {@const selected = fromAuthor === entry.name}
                  <li>
                    <button
                      type="button"
                      aria-pressed={selected}
                      onclick={() => pickFrom(entry.name)}
                      class={[
                        'flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition',
                        selected ? 'bg-white text-zinc-950 font-medium' : 'text-zinc-200 hover:bg-white/[0.06]',
                      ]}
                    >
                      <span class="flex min-w-0 items-center gap-2">
                        <AuthorAvatar name={entry.name} cover={entry.cover} size="sm" forceShow />
                        <span class="truncate">{entry.name}</span>
                      </span>
                      <span class={['shrink-0 tabular-nums', selected ? 'text-zinc-700' : 'text-zinc-500']}>
                        {entry.count}
                      </span>
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        </div>

        <div class="flex flex-col gap-2 rounded-xl border border-white/[0.08] bg-black/25 p-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-zinc-300">2. 选择目标作者名（保留）</span>
            {#if toAuthor}
              <span class="truncate text-xs text-emerald-300">{toAuthor}</span>
            {/if}
          </div>
          <label class="relative flex items-center">
            <Icon icon={mdiMagnify} size="0.95rem" class="pointer-events-none absolute left-2.5 text-zinc-500" aria-hidden />
            <input
              type="search"
              bind:value={newQuery}
              placeholder="搜索目标作者"
              aria-label="搜索目标作者"
              class="h-8 w-full rounded-lg border border-white/10 bg-white/[0.04] pl-8 pr-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
            />
          </label>
          <div class="max-h-44 overflow-y-auto rounded-lg border border-white/[0.06] bg-black/20 immich-scrollbar">
            {#if filteredNewAuthors.length === 0}
              <p class="px-3 py-4 text-center text-xs text-zinc-500">暂无可选目标作者</p>
            {:else}
              <ul class="divide-y divide-white/[0.05]">
                {#each filteredNewAuthors as entry (entry.name)}
                  {@const selected = toAuthor === entry.name}
                  <li>
                    <button
                      type="button"
                      aria-pressed={selected}
                      onclick={() => pickTo(entry.name)}
                      class={[
                        'flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition',
                        selected ? 'bg-white text-zinc-950 font-medium' : 'text-zinc-200 hover:bg-white/[0.06]',
                      ]}
                    >
                      <span class="flex min-w-0 items-center gap-2">
                        <AuthorAvatar name={entry.name} cover={entry.cover} size="sm" forceShow />
                        <span class="truncate">{entry.name}</span>
                      </span>
                      <span class={['shrink-0 tabular-nums', selected ? 'text-zinc-700' : 'text-zinc-500']}>
                        {entry.count}
                      </span>
                    </button>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        </div>
      </div>

      {#if fromEntry && toEntry}
        <div class="flex flex-col gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
          <div class="flex flex-wrap items-center gap-2 text-xs text-zinc-200">
            <span class="rounded-md bg-white/10 px-2 py-0.5 font-medium text-white">{fromEntry.name}</span>
            <span class="text-zinc-400 tabular-nums">({fromEntry.count} 作品)</span>
            <Icon icon={mdiArrowRight} size="0.9rem" class="text-zinc-400" aria-hidden />
            <span class="rounded-md bg-emerald-500/20 px-2 py-0.5 font-medium text-emerald-200">{toEntry.name}</span>
            <span class="text-zinc-400 tabular-nums">
              (合并后共 {fromEntry.count + toEntry.count} 作品)
            </span>
          </div>

          <p class="text-[11px] text-zinc-400">
            预计影响 {fromEntry.count} 个作品{#if customAffectedCount > 0}（含 {customAffectedCount} 个自定义作者作品）{/if}。规则将持久保存，后续导入的同名作品也会自动合并。
          </p>

          {#if mergeCheck && !mergeCheck.ok}
            <p role="alert" class="text-xs text-rose-400">
              {mergeCheck.reason === 'cycle' ? '无法合并：该规则会形成循环引用。' : '旧作者名与目标作者名不能相同。'}
            </p>
          {:else if errorMessage}
            <p role="alert" class="text-xs text-rose-400">{errorMessage}</p>
          {/if}

          <div class="flex flex-wrap items-center gap-2 pt-0.5">
            {#if !confirming}
              <button
                type="button"
                disabled={!canStartConfirm}
                onclick={requestConfirm}
                class="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon icon={mdiMerge} size="0.9rem" aria-hidden />
                <span>合并作者</span>
              </button>
            {:else}
              <button
                type="button"
                onclick={executeMerge}
                class="inline-flex items-center gap-1.5 rounded-full bg-emerald-400 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-300"
              >
                <Icon icon={mdiCheck} size="0.9rem" aria-hidden />
                <span>确认合并「{fromEntry.name}」→「{toEntry.name}」</span>
              </button>
              <button
                type="button"
                onclick={() => (confirming = false)}
                class="rounded-full border border-white/15 bg-white/[0.05] px-3 py-1.5 text-xs text-zinc-300 transition hover:bg-white/10 hover:text-white"
              >
                取消
              </button>
            {/if}
          </div>
        </div>
      {/if}
    {/if}

    {#if activeRules.length > 0}
      <div class="flex flex-col gap-2 border-t border-white/[0.06] pt-3">
        <h3 class="text-xs font-medium text-zinc-400">已保存的合并规则（{platformLabel}）</h3>
        <ul class="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-black/20">
          {#each activeRules as rule (rule.from)}
            <li class="flex items-center justify-between gap-2 px-3 py-2 text-xs">
              <div class="flex min-w-0 items-center gap-2 text-zinc-200">
                <span class="truncate text-zinc-400">{rule.from}</span>
                <Icon icon={mdiArrowRight} size="0.85rem" class="shrink-0 text-zinc-500" aria-hidden />
                <span class="truncate font-medium text-zinc-100">{rule.to}</span>
              </div>
              <button
                type="button"
                onclick={() => handleUndoRule(rule.from)}
                aria-label="撤销合并 {rule.from}"
                class="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300 transition hover:bg-white/10 hover:text-white"
              >
                <Icon icon={mdiUndo} size="0.8rem" aria-hidden />
                <span>撤销</span>
              </button>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>
</section>
