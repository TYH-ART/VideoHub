<script lang="ts">
  import { Icon } from '@immich/ui';
  import { mdiAlertCircleOutline, mdiArrowLeft, mdiClose, mdiMagnify } from '@mdi/js';
  import LibraryListRow from './LibraryListRow.svelte';
  import { buildHistoryGroups } from './library-helpers.ts';
  import type { HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  let historyQuery = $state('');
  let confirmClearOpen = $state(false);
  let isClearing = $state(false);

  const combinedQuery = $derived([hub.query.trim(), historyQuery.trim()].filter(Boolean).join(' '));
  const allGroups = $derived(
    buildHistoryGroups(
      hub.clips,
      hub.history,
      '',
      undefined,
      (id) => organizer.author(id),
      (id) => organizer.hidden(id),
    ),
  );
  const filteredGroups = $derived(
    buildHistoryGroups(
      hub.clips,
      hub.history,
      combinedQuery,
      undefined,
      (id) => organizer.author(id),
      (id) => organizer.hidden(id),
    ),
  );

  const totalHistoryCount = $derived(allGroups.reduce((sum, group) => sum + group.items.length, 0));
  const filteredHistoryCount = $derived(filteredGroups.reduce((sum, group) => sum + group.items.length, 0));

  function clearAllSearch() {
    historyQuery = '';
    hub.query = '';
  }

  async function handleConfirmClear() {
    if (isClearing) {
      return;
    }
    isClearing = true;
    try {
      await Promise.resolve(hub.clearHistory());
      confirmClearOpen = false;
    } finally {
      isClearing = false;
    }
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape' && confirmClearOpen) {
      confirmClearOpen = false;
    }
  }}
/>

<section class="mx-auto flex w-full flex-col gap-5 px-3.5 py-4 sm:px-6 sm:py-6 lg:px-8">
  <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
    <div class="flex items-center gap-3">
      <button
        type="button"
        title="返回首页"
        aria-label="返回首页"
        onclick={() => void hub.navigate('home', 'all')}
        class="flex size-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-[#141717] text-zinc-300 transition hover:border-white/30 hover:text-white"
      >
        <Icon icon={mdiArrowLeft} size="1.1rem" aria-hidden />
      </button>
      <div>
        <div class="flex items-center gap-2.5">
          <h1 class="text-2xl font-bold tracking-tight text-white sm:text-3xl">历史</h1>
          <span
            class="rounded-full border border-white/10 bg-[#141717] px-2.5 py-0.5 text-xs text-zinc-400 tabular-nums"
          >
            {totalHistoryCount} 条记录
          </span>
        </div>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2.5">
      <div
        class="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-white/10 bg-[#141717] px-3.5 py-2 transition focus-within:border-white/45 sm:w-72 sm:flex-initial"
      >
        <Icon icon={mdiMagnify} size="1rem" class="shrink-0 text-zinc-400" aria-hidden />
        <input
          type="search"
          bind:value={historyQuery}
          placeholder="搜索历史记录、作者或标签…"
          aria-label="搜索观看历史"
          class="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
        />
        {#if historyQuery}
          <button
            type="button"
            aria-label="清空历史搜索"
            onclick={() => (historyQuery = '')}
            class="flex size-5 shrink-0 items-center justify-center rounded-full bg-white/10 text-zinc-300 transition hover:bg-white/20 hover:text-white"
          >
            <Icon icon={mdiClose} size="0.8rem" aria-hidden />
          </button>
        {/if}
      </div>

      <button
        type="button"
        disabled={totalHistoryCount === 0}
        onclick={() => (confirmClearOpen = true)}
        class="inline-flex items-center gap-1.5 rounded-full border border-rose-500/35 bg-rose-500/12 px-3.5 py-2 text-xs font-medium text-rose-200 transition hover:border-rose-400/60 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
      >
        <svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path
            stroke-linecap="round"
            d="M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"
          />
        </svg>
        <span>清空历史</span>
      </button>
    </div>
  </div>

  {#if hub.query.trim()}
    <div
      class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/15 bg-zinc-900/90 px-4 py-2.5 text-xs text-zinc-300 sm:text-sm"
    >
      <span>
        全局搜索筛选：<strong class="font-medium text-white">{hub.query}</strong>（匹配 {filteredHistoryCount} 条）
      </span>
      <button
        type="button"
        onclick={clearAllSearch}
        class="rounded-full border border-white/15 bg-white/8 px-3 py-1 text-xs font-medium text-white transition hover:bg-white/16"
      >
        清除搜索
      </button>
    </div>
  {/if}

  {#if filteredGroups.length === 0}
    <div
      class="flex flex-col items-center justify-center gap-4 rounded-3xl border border-white/8 bg-[#111313] px-6 py-16 text-center"
    >
      <div
        class="flex size-14 items-center justify-center rounded-full border border-white/10 bg-[#171a1a] text-zinc-400"
      >
        <svg class="size-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M12 7v5l3.5 2M4 12a8 8 0 1 0 2.34-5.66L4 8.5m0-4v4h4"
          />
        </svg>
      </div>
      <div class="space-y-1">
        <h2 class="text-base font-semibold text-white">
          {totalHistoryCount === 0 ? '暂无观看历史' : '未找到匹配的观看记录'}
        </h2>
        <p class="text-sm text-zinc-400">
          {totalHistoryCount === 0
            ? '观看视频后会自动记录播放进度，方便下次从断点继续。'
            : '请尝试更换关键词或清除当前搜索条件。'}
        </p>
      </div>
      {#if combinedQuery}
        <button
          type="button"
          onclick={clearAllSearch}
          class="rounded-full bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200"
        >
          清除搜索
        </button>
      {:else}
        <button
          type="button"
          onclick={() => void hub.navigate('home', 'all')}
          class="rounded-full bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-zinc-200"
        >
          去首页看看
        </button>
      {/if}
    </div>
  {:else}
    <div class="flex flex-col gap-7">
      {#each filteredGroups as group (group.id)}
        <div class="flex flex-col gap-3">
          <div class="flex items-center gap-2.5">
            <h2 class="text-sm font-semibold tracking-wide text-zinc-200 sm:text-base">{group.label}</h2>
            <span class="rounded-full bg-white/8 px-2 py-0.5 text-xs text-zinc-400 tabular-nums">
              {group.items.length}
            </span>
          </div>

          <div class="flex flex-col gap-2.5">
            {#each group.items as item (item.clip.id)}
              <LibraryListRow {hub} clip={item.clip} historyEntry={item.entry} />
            {/each}
          </div>
        </div>
      {/each}
    </div>
  {/if}
</section>

{#if confirmClearOpen}
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    role="presentation"
    onclick={(event) => {
      if (event.target === event.currentTarget && !isClearing) {
        confirmClearOpen = false;
      }
    }}
  >
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="clear-history-title"
      aria-describedby="clear-history-desc"
      class="w-full max-w-sm rounded-3xl border border-white/12 bg-[#141717] p-6 shadow-2xl"
    >
      <div class="flex items-start gap-3">
        <div class="flex size-10 shrink-0 items-center justify-center rounded-full bg-rose-500/18 text-rose-400">
          <Icon icon={mdiAlertCircleOutline} size="1.35rem" aria-hidden />
        </div>
        <div class="space-y-1.5">
          <h3 id="clear-history-title" class="text-base font-semibold text-white">确认清空观看历史？</h3>
          <p id="clear-history-desc" class="text-sm/relaxed text-zinc-400">
            将清除全部 {totalHistoryCount} 条观看记录与断点进度，此操作无法撤销。
          </p>
        </div>
      </div>

      <div class="mt-6 flex items-center justify-end gap-2.5">
        <button
          type="button"
          disabled={isClearing}
          onclick={() => (confirmClearOpen = false)}
          class="rounded-full border border-white/12 bg-[#1b1f1f] px-4 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/12 disabled:opacity-50 sm:text-sm"
        >
          取消
        </button>
        <button
          type="button"
          disabled={isClearing}
          onclick={() => void handleConfirmClear()}
          class="rounded-full bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-400 disabled:opacity-50 sm:text-sm"
        >
          {isClearing ? '清空中…' : '确认清空'}
        </button>
      </div>
    </div>
  </div>
{/if}
