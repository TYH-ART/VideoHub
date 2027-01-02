<script lang="ts">
  import { directory, rulesFor, saveRules } from './folder-rules.svelte.ts';
  import type { HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  let { hub }: { hub: HubModel } = $props();
  const owner = $derived(hub.clips[0]?.asset.ownerId ?? '');
  const rules = $derived(rulesFor(owner));
  let path = $state('');
  let author = $state('');
  let message = $state('');
  const options = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const clip of hub.clips) {
      const parts = directory(clip.asset).split('/');
      while (parts.length > 1) {
        const key = parts.join('/');
        counts.set(key, (counts.get(key) ?? 0) + 1);
        parts.pop();
      }
    }
    return [...counts].sort(([a], [b]) => a.localeCompare(b, 'zh'));
  });
  const authors = $derived([...new Set(hub.clips.map((c) => c.author).filter(Boolean))].sort());
  const affected = $derived(
    hub.clips.filter((c) => {
      const dir = directory(c.asset);
      return (
        path &&
        (dir === path || dir.startsWith(path + '/')) &&
        !organizer.author(c.id) &&
        !Object.keys(rules).some(
          (child) => child.startsWith(path + '/') && (dir === child || dir.startsWith(child + '/')),
        )
      );
    }),
  );
  function update(key: string, name: string) {
    const next = { ...rules };
    if (name) next[key] = name;
    else delete next[key];
    try {
      saveRules(owner, next);
      message = name ? '规则已保存，后续扫描也会自动归类。' : '已移除规则。';
      path = '';
      author = '';
    } catch {
      message = '无法保存，请检查浏览器存储空间。';
    }
  }
</script>

<section aria-label="按文件夹归类" class="min-w-0 rounded-2xl border border-white/10 bg-[#141414] p-4 sm:p-5">
  <h2 class="text-base font-semibold text-white">按文件夹归类</h2>
  <p class="mt-1 text-xs leading-5 text-zinc-400">
    先扫描入库，再将整个目录和子目录归到一位作者。单独指定的作者优先，其次是更深的目录。仅在本浏览器的当前账号生效，保留原文件和原始署名。
  </p>
  <div class="my-4 grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
    <select
      aria-label="已入库目录"
      class="min-w-0 truncate rounded-xl bg-zinc-800 p-3 text-sm text-white"
      value={path}
      onchange={(e) => {
        path = e.currentTarget.value;
        author =
          rules[path] ??
          path
            .split('/')
            .at(-1)
            ?.replace(/直播录屏$/, '') ??
          '';
        message = '';
      }}
    >
      <option value="">选择已入库目录</option>
      {#each options as [dir, count]}<option value={dir}>{dir} · {count} 部</option>{/each}
    </select>
    <input
      class="min-w-0 rounded-xl bg-zinc-800 p-3 text-sm text-white"
      aria-label="归入作者"
      placeholder="选择或输入作者"
      list="rule-authors"
      maxlength="80"
      bind:value={author}
    />
    <datalist id="rule-authors">
      {#each authors as name}<option value={name}></option>{/each}
    </datalist>
    <button
      type="button"
      class="rounded-xl bg-white px-4 py-3 text-sm font-semibold text-black disabled:opacity-40"
      disabled={!owner || !path || !author.trim() || hub.assembling}
      onclick={() => update(path, author.trim())}
    >
      保存规则
    </button>
  </div>
  {#if path}<p class="mb-2 text-sm break-all text-zinc-300">
      匹配 {affected.length} 部 · {affected
        .slice(0, 3)
        .map((c) => c.author || '未知作者')
        .join('、')} → {author.trim() || '待填写'}
    </p>{/if}
  {#each Object.entries(rules) as [dir, name]}
    <div class="flex items-center justify-between gap-3 border-t border-white/10 py-2 text-sm text-zinc-200">
      <span class="break-all">{dir} → {name}</span><button
        type="button"
        disabled={!owner}
        class="shrink-0 p-2 text-zinc-400 hover:text-white"
        onclick={() => update(dir, '')}
      >
        移除规则
      </button>
    </div>
  {/each}
  <p role="status" class="text-xs text-emerald-300">{message}</p>
</section>
