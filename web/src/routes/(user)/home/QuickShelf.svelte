<script lang="ts">
  import { clickOutside } from '#lib/actions/click-outside.ts';
  import { Icon } from '@immich/ui';
  import { mdiChevronRight, mdiPlayCircleOutline } from '@mdi/js';
  import { getClipCoverUrl } from './ClipCard.svelte';
  import { artwork } from './artwork.svelte.ts';
  import { folders } from './folders.svelte.ts';
  import type { HubModel } from './model.svelte.ts';

  let { hub, history, close }: { hub: HubModel; history: boolean; close: () => void } = $props();
  let selected = $state('default');
  const library = $derived([...hub.clips, ...hub.cinemaClips]);
  const map = $derived(new Map(library.map((clip) => [clip.id, clip])));
  const groups = $derived([
    { id: 'default', name: '默认收藏夹', ids: library.filter((clip) => hub.saved(clip)).map((clip) => clip.id) },
    ...folders.items.map((f) => ({ ...f, ids: f.ids.filter((id) => map.has(id)) })),
  ]);
  const folder = $derived(groups.find((f) => f.id === selected) ?? groups[0]);
  const clips = $derived(
    history
      ? library.filter((c) => hub.history[c.id]).sort((a, b) => hub.history[b.id].at - hub.history[a.id].at)
      : folder.ids.flatMap((id) => map.get(id) ?? []),
  );
  function visit() {
    if (!history) hub.favoriteFolder = folder.id;
    hub.navigate(history ? 'history' : 'favorites');
    close();
  }
</script>

<section
  aria-label={history ? '历史预览' : '收藏预览'}
  class="absolute top-full -right-3 z-50 pt-2"
  {@attach clickOutside({ onOutclick: close, onEscape: close })}
>
  <div
    class="flex overflow-hidden rounded-2xl border border-white/10 bg-[#19191d] text-sm text-zinc-100 shadow-[0_18px_60px_#0009]"
  >
    {#if !history}
      <div class="max-h-[min(460px,65dvh)] w-36 shrink-0 overflow-y-auto bg-black/20 p-2 immich-scrollbar">
        {#each groups as group (group.id)}
          <button
            type="button"
            class="flex w-full items-center justify-between gap-2 px-2 py-3 text-left text-xs hover:text-white"
            class:text-sky-300={folder.id === group.id}
            aria-pressed={folder.id === group.id}
            onpointerenter={() => (selected = group.id)}
            onfocus={() => (selected = group.id)}
            onclick={() => {
              selected = group.id;
              visit();
            }}
          >
            <span class="truncate">{group.name}</span><span class="text-zinc-500 tabular-nums">{group.ids.length}</span>
          </button>
        {/each}
      </div>
    {/if}
    <div class="flex max-h-[min(460px,65dvh)] w-[310px] shrink-0 flex-col">
      <div class="flex items-center justify-between gap-3 px-4 py-3">
        <strong class="truncate">{history ? '最近观看' : folder.name}</strong>
        {#if clips.length && !history}<button
            type="button"
            class="shrink-0 text-xs text-sky-300"
            onclick={() => {
              hub.playQueue(clips);
              close();
            }}
          >
            播放全部
          </button>{/if}
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto px-2 immich-scrollbar">
        {#each clips.slice(0, 12) as clip (clip.id)}
          {@const src = artwork.cover(clip.id) || getClipCoverUrl(clip)}
          <button
            type="button"
            class="flex w-full items-center gap-3 p-2 text-left hover:text-sky-300"
            onclick={() => {
              hub.play(clip);
              close();
            }}
          >
            <span
              class="relative flex aspect-video w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-zinc-800"
            >
              {#if src}<img {src} alt="" class="size-full object-cover" loading="lazy" />{:else}<Icon
                  icon={mdiPlayCircleOutline}
                  size="1.25rem"
                  aria-hidden
                />{/if}
              {#if history && hub.history[clip.id]?.duration}<span
                  class="absolute bottom-0 left-0 h-0.5 bg-sky-400"
                  style:width={Math.min(100, (100 * hub.history[clip.id].time) / hub.history[clip.id].duration) + '%'}
                ></span>{/if}
            </span>
            <span class="min-w-0">
              <span class="line-clamp-2 text-[13px] leading-5">{clip.title}</span><span
                class="mt-1 block truncate text-xs text-zinc-400"
              >
                {clip.author || '未知作者'}
              </span>
            </span>
          </button>
        {:else}<p class="py-12 text-center text-xs text-zinc-400">
            {hub.loading ? '正在加载…' : history ? '还没有观看记录' : '这个收藏夹还是空的'}
          </p>{/each}
      </div>
      <button
        type="button"
        class="flex items-center justify-center gap-1 border-t border-white/10 py-3 text-xs text-zinc-300 hover:text-white"
        onclick={visit}
      >
        {history ? '查看全部历史' : '查看完整收藏夹'}<Icon icon={mdiChevronRight} size="1rem" aria-hidden />
      </button>
    </div>
  </div>
</section>
