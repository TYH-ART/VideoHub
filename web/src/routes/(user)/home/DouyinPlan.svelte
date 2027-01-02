<script lang="ts">
  import { planDouyin } from './douyin-plan.ts';
  import type { HubModel } from './model.svelte.ts';

  let { hub }: { hub: HubModel } = $props();
  let raw = $state('');
  const plan = $derived(planDouyin(raw, hub.douyinIds));
  const links = $derived(plan.missing.map((id) => 'https://www.douyin.com/video/' + id).join('\n'));
  function download() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([links], { type: 'text/plain;charset=utf-8' }));
    a.download = '抖音待补链接.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
</script>

<details class="min-w-0 rounded-2xl border border-white/10 bg-[#141414] p-4 text-sm text-zinc-200 sm:p-5">
  <summary class="cursor-pointer text-base font-semibold text-white">抖音点赞查重 · WXbridge</summary>
  <p class="my-3 text-xs leading-5 text-zinc-400">
    先扫描最新目录。每行粘贴一个视频长链接或 19 位作品 ID。按作品 ID 比对全库，含回收站。仅在 WXbridge
    临时目录的文件无法识别，短链接请先解析。
  </p>
  <textarea
    class="w-full rounded-xl bg-black/40 p-3 text-sm"
    rows="4"
    aria-label="抖音作品清单"
    placeholder="https://www.douyin.com/video/…"
    bind:value={raw}></textarea>
  {#if hub.assembling || hub.loading || hub.error}
    <p>等待视频列表完整加载后再查重。</p>
  {:else if raw.trim()}
    <p role="status" class="my-3">
      已入库 {plan.existing.length} · 待补 {plan.missing.length} · 清单内重复 {plan.repeated} · 未识别 {plan.invalid
        .length}
    </p>
    {#if plan.invalid.length}<details>
        <summary>查看未识别行</summary>
        <pre class="max-h-36 overflow-auto whitespace-pre-wrap break-all">{plan.invalid.join('\n')}</pre>
      </details>{/if}
    {#if plan.existing.length}<details>
        <summary>查看已入库 ID</summary>
        <pre class="max-h-36 overflow-auto">{plan.existing.join('\n')}</pre>
      </details>{/if}
    {#if links}
      <textarea aria-label="待补链接" class="my-3 w-full rounded-xl bg-black/40 p-3" readonly rows="3" value={links}
      ></textarea>
      <button type="button" onclick={download} class="rounded-full bg-white px-4 py-2 font-semibold text-black">
        导出待补链接
      </button>
    {/if}
  {/if}
</details>
