<script lang="ts">
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  let confirmClearOpen = $state(false);
  let isClearing = $state(false);

  const historyCount = $derived(Object.keys(hub.history).length);

  function toggleAutoNext() {
    hub.savePlayback(!hub.autoNext, hub.resumeEnabled);
  }

  function toggleResumeEnabled() {
    hub.savePlayback(hub.autoNext, !hub.resumeEnabled);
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
    if (event.key === 'Escape' && confirmClearOpen && !isClearing) {
      confirmClearOpen = false;
    }
  }}
/>

<div class="mx-auto flex w-full max-w-xl flex-col gap-4 px-2.5 py-3 sm:px-6 sm:py-6">
  <h1 class="text-xl font-bold tracking-tight text-white sm:text-2xl">设置</h1>

  <section
    aria-label="播放设置"
    class="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/10 bg-[#141717]"
  >
    <div class="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
      <span id="setting-auto-next-label" class="text-sm font-medium text-zinc-100">自动连播</span>

      <button
        type="button"
        role="switch"
        aria-checked={hub.autoNext}
        aria-labelledby="setting-auto-next-label"
        onclick={toggleAutoNext}
        class={[
          'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:ring-2 focus-visible:ring-[#49deb2] focus-visible:outline-none',
          hub.autoNext ? 'border-[#49deb2] bg-[#49deb2]' : 'border-white/15 bg-white/10 hover:bg-white/15',
        ]}
      >
        <span
          class={[
            'pointer-events-none inline-block size-4.5 rounded-full shadow-sm transition-transform',
            hub.autoNext ? 'translate-x-5.5 bg-[#091310]' : 'translate-x-0.5 bg-zinc-300',
          ]}
        ></span>
      </button>
    </div>

    <div class="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
      <span id="setting-resume-label" class="text-sm font-medium text-zinc-100">断点续播</span>

      <button
        type="button"
        role="switch"
        aria-checked={hub.resumeEnabled}
        aria-labelledby="setting-resume-label"
        onclick={toggleResumeEnabled}
        class={[
          'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:ring-2 focus-visible:ring-[#49deb2] focus-visible:outline-none',
          hub.resumeEnabled ? 'border-[#49deb2] bg-[#49deb2]' : 'border-white/15 bg-white/10 hover:bg-white/15',
        ]}
      >
        <span
          class={[
            'pointer-events-none inline-block size-4.5 rounded-full shadow-sm transition-transform',
            hub.resumeEnabled ? 'translate-x-5.5 bg-[#091310]' : 'translate-x-0.5 bg-zinc-300',
          ]}
        ></span>
      </button>
    </div>

    <div class="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
      <div class="flex min-w-0 items-center gap-2">
        <span class="text-sm font-medium text-zinc-100">清空观看历史</span>
        <span class="text-xs text-zinc-500 tabular-nums">{historyCount} 条</span>
      </div>

      <button
        type="button"
        disabled={historyCount === 0}
        onclick={() => (confirmClearOpen = true)}
        class="shrink-0 rounded-full border border-rose-500/35 bg-rose-500/12 px-3.5 py-1.5 text-xs font-medium text-rose-200 transition hover:border-rose-400/60 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40"
      >
        清空
      </button>
    </div>
  </section>
</div>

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
      aria-labelledby="settings-clear-history-title"
      aria-describedby="settings-clear-history-desc"
      class="w-full max-w-sm rounded-2xl border border-white/12 bg-[#141717] p-5 shadow-2xl"
    >
      <h2 id="settings-clear-history-title" class="text-base font-semibold text-white">确认清空观看历史？</h2>
      <p id="settings-clear-history-desc" class="mt-1.5 text-sm/relaxed text-zinc-400">
        将清除 {historyCount} 条本地播放记录，此操作无法撤销。
      </p>

      <div class="mt-5 flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={isClearing}
          onclick={() => (confirmClearOpen = false)}
          class="rounded-full border border-white/12 bg-[#1b1f1f] px-4 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/12 disabled:opacity-50 sm:text-sm"
        >
          取消
        </button>
        <button
          type="button"
          disabled={isClearing}
          onclick={() => void handleConfirmClear()}
          class="rounded-full bg-rose-500 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-400 disabled:opacity-50 sm:text-sm"
        >
          {isClearing ? '清空中…' : '确认清空'}
        </button>
      </div>
    </div>
  </div>
{/if}
