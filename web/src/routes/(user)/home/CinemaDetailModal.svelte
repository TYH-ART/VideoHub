<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiAccountEditOutline,
    mdiBookmark,
    mdiBookmarkOutline,
    mdiClose,
    mdiFolderPlusOutline,
    mdiHeart,
    mdiHeartOutline,
    mdiImageEditOutline,
    mdiImageOffOutline,
    mdiOpenInNew,
    mdiPlay,
    mdiStar,
    mdiStarOutline,
    mdiTrashCanOutline,
  } from '@mdi/js';
  import {
    formatCinemaDuration,
    formatCinemaDurationWords,
    getCinemaArtwork,
    getCinemaCategoryLabel,
    getCinemaDisplay,
    getCinemaOrganizer,
    getHistoryProgressForClip,
    getLocalPreference,
    getLocalSaved,
    getPublishedYear,
    hasSharedArtwork,
    hasSharedOrganizer,
    setLocalPreference,
    setLocalSaved,
    type CinemaSingleItem,
    type OrganizerAction,
  } from './CinemaHelpers.ts';
  import CinemaPoster from './CinemaPoster.svelte';
  import CoverFrameModal from './CoverFrameModal.svelte';
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
    item: CinemaSingleItem;
    onClose: () => void;
  }

  let { hub, item, onClose }: Props = $props();

  const display = $derived(getCinemaDisplay());
  const organizer = $derived(getCinemaOrganizer());
  const artwork = $derived(getCinemaArtwork());
  const showOrganizer = $derived(hasSharedOrganizer());
  const showArtwork = $derived(hasSharedArtwork());
  const progress = $derived(getHistoryProgressForClip(item.clip, hub.history));
  const localPref = $derived(getLocalPreference(hub, item.clip));
  const localSaved = $derived(getLocalSaved(hub, item.clip));
  const year = $derived(display.date ? getPublishedYear(item.published) : '');
  const hasResume = $derived(
    display.progress && Boolean(progress.entry && progress.entry.time > 0.5 && !progress.isCompleted),
  );
  const durationLabel = $derived(
    display.duration ? formatCinemaDurationWords(item.duration) || formatCinemaDuration(item.duration) : '',
  );

  let coverPickerOpen = $state(false);

  $effect(() => {
    void item.id;
    coverPickerOpen = false;
  });

  function handlePlay() {
    hub.playQueue([item.clip]);
    onClose();
  }

  function handleOrganizerAction(action: OrganizerAction) {
    organizer.open([item.clip], action);
  }

  async function toggleLike() {
    await setLocalPreference(hub, item.clip, localPref === 1 ? 0 : 1);
  }

  async function toggleSuper() {
    await setLocalPreference(hub, item.clip, localPref === 2 ? 0 : 2);
  }

  async function toggleSaved() {
    await setLocalSaved(hub, item.clip, !localSaved);
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key === 'Escape' && !coverPickerOpen) {
      event.stopPropagation();
      onClose();
    }
  }}
/>

<div
  role="dialog"
  aria-modal="true"
  aria-label={item.title}
  class="fixed inset-0 z-40 flex items-end justify-center bg-black/80 backdrop-blur-md sm:items-center sm:p-4 lg:p-6"
>
  <button
    type="button"
    aria-label="关闭影片详情"
    onclick={onClose}
    class="fixed inset-0 cursor-default"
  ></button>

  <div
    class="relative z-10 flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-white/12 bg-zinc-950 text-zinc-100 shadow-[0_28px_80px_rgba(0,0,0,0.85)] sm:rounded-2xl"
  >
    <div class="relative overflow-hidden bg-zinc-900 p-4 sm:p-6">
      {#if item.hasCover && item.cover}
        <img
          src={item.cover}
          alt=""
          aria-hidden="true"
          class="pointer-events-none absolute inset-0 size-full scale-110 object-cover opacity-20 blur-2xl"
        />
      {/if}
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 bg-linear-to-t from-zinc-950 via-zinc-950/82 to-zinc-950/75"
      ></div>

      <button
        type="button"
        aria-label="关闭"
        onclick={onClose}
        class="absolute top-3.5 right-3.5 z-20 flex size-9 items-center justify-center rounded-full border border-white/14 bg-black/50 text-zinc-200 transition hover:border-white/35 hover:bg-white/15 hover:text-white"
      >
        <Icon icon={mdiClose} size="1.15rem" aria-hidden />
      </button>

      <div class="relative z-10 flex flex-col gap-4 pr-2 sm:flex-row sm:items-start sm:gap-5">
        <div class="mx-auto w-32 shrink-0 overflow-hidden rounded-xl ring-1 ring-white/15 shadow-xl sm:mx-0 sm:w-36">
          <CinemaPoster
            title={item.title}
            category={item.category}
            cover={item.cover}
            hasCover={item.hasCover}
            {year}
            subtitle={display.author ? item.author : ''}
          />
        </div>

        <div class="flex min-w-0 flex-1 flex-col gap-2.5">
          <div class="flex flex-wrap items-center gap-2 pr-8">
            <span class="rounded-md border border-white/18 bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-zinc-100">
              {getCinemaCategoryLabel(item.category)}
            </span>
            {#if year}
              <span class="text-xs font-medium text-zinc-400 tabular-nums">{year}</span>
            {/if}
            {#if durationLabel}
              <span class="text-xs text-zinc-400 tabular-nums">{durationLabel}</span>
            {/if}
          </div>

          <h2 class="text-xl/tight font-bold tracking-tight text-white sm:text-2xl/tight">{item.title}</h2>

          {#if display.author && item.author}
            <p class="text-xs font-medium text-zinc-300">导演 / 作者：{item.author}</p>
          {/if}

          {#if item.caption}
            <p class="max-h-32 overflow-y-auto text-xs/relaxed text-zinc-300 sm:text-sm/relaxed">{item.caption}</p>
          {/if}

          {#if item.tags.length > 0}
            <div class="flex flex-wrap gap-1.5">
              {#each item.tags as tag (tag)}
                <span class="rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 text-[11px] text-zinc-300">
                  #{tag}
                </span>
              {/each}
            </div>
          {/if}

          {#if hasResume && progress.remainingSeconds > 0}
            <div class="mt-1 flex items-center gap-3">
              <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-white/18">
                <div class="h-full rounded-full bg-white" style:width={`${Math.max(4, progress.progressPercent)}%`}></div>
              </div>
              <span class="shrink-0 text-xs font-medium text-zinc-200 tabular-nums">
                剩余 {formatCinemaDuration(progress.remainingSeconds)}
              </span>
            </div>
          {/if}

          <div class="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onclick={handlePlay}
              class="inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2 text-xs font-semibold text-zinc-950 shadow-md transition hover:bg-zinc-200 active:scale-95 sm:text-sm"
            >
              <Icon icon={mdiPlay} size="1.05rem" aria-hidden />
              <span>{hasResume ? '继续观看' : '立即播放'}</span>
            </button>

            <button
              type="button"
              onclick={() => void toggleLike()}
              aria-pressed={localPref === 1}
              class={[
                'inline-flex items-center gap-1 rounded-full border px-3 py-2 text-xs font-semibold transition',
                localPref === 1
                  ? 'border-white bg-white text-zinc-950'
                  : 'border-white/14 bg-white/[0.05] text-zinc-200 hover:border-white/35',
              ]}
            >
              <Icon icon={localPref === 1 ? mdiHeart : mdiHeartOutline} size="0.95rem" aria-hidden />
              <span>喜欢</span>
            </button>

            <button
              type="button"
              onclick={() => void toggleSuper()}
              aria-pressed={localPref === 2}
              class={[
                'inline-flex items-center gap-1 rounded-full border px-3 py-2 text-xs font-semibold transition',
                localPref === 2
                  ? 'border-white bg-white text-zinc-950'
                  : 'border-white/14 bg-white/[0.05] text-zinc-200 hover:border-white/35',
              ]}
            >
              <Icon icon={localPref === 2 ? mdiStar : mdiStarOutline} size="0.95rem" aria-hidden />
              <span>特别喜欢</span>
            </button>

            <button
              type="button"
              onclick={() => void toggleSaved()}
              aria-pressed={localSaved}
              class={[
                'inline-flex items-center gap-1 rounded-full border px-3 py-2 text-xs font-semibold transition',
                localSaved
                  ? 'border-white bg-white text-zinc-950'
                  : 'border-white/14 bg-white/[0.05] text-zinc-200 hover:border-white/35',
              ]}
            >
              <Icon icon={localSaved ? mdiBookmark : mdiBookmarkOutline} size="0.95rem" aria-hidden />
              <span>{localSaved ? '已收藏' : '收藏'}</span>
            </button>

            {#if showArtwork}
              <button
                type="button"
                onclick={() => (coverPickerOpen = true)}
                class="inline-flex items-center gap-1 rounded-full border border-white/14 bg-white/[0.05] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/35"
              >
                <Icon icon={mdiImageEditOutline} size="0.9rem" aria-hidden />
                <span>{item.hasCustomCover ? '更换封面' : '添加封面'}</span>
              </button>
              {#if item.hasCustomCover}
                <button
                  type="button"
                  onclick={() => artwork.clearCover(item.clip.id)}
                  class="inline-flex items-center gap-1 rounded-full border border-white/14 bg-white/[0.05] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-white/35 hover:text-white"
                >
                  <Icon icon={mdiImageOffOutline} size="0.9rem" aria-hidden />
                  <span>清除封面</span>
                </button>
              {/if}
            {/if}

            {#if showOrganizer}
              <button
                type="button"
                onclick={() => handleOrganizerAction('album')}
                class="inline-flex items-center gap-1 rounded-full border border-white/14 bg-white/[0.05] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/35"
              >
                <Icon icon={mdiFolderPlusOutline} size="0.9rem" aria-hidden />
                <span>加入收藏夹</span>
              </button>
              <button
                type="button"
                onclick={() => handleOrganizerAction('author')}
                class="inline-flex items-center gap-1 rounded-full border border-white/14 bg-white/[0.05] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/35"
              >
                <Icon icon={mdiAccountEditOutline} size="0.9rem" aria-hidden />
                <span>改作者</span>
              </button>
              <button
                type="button"
                onclick={() => handleOrganizerAction('remove')}
                class="inline-flex items-center gap-1 rounded-full border border-white/14 bg-white/[0.05] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/35 hover:bg-white/14"
              >
                <Icon icon={mdiTrashCanOutline} size="0.9rem" aria-hidden />
                <span>移除</span>
              </button>
            {/if}

            {#if item.link}
              <a
                href={item.link}
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 rounded-full border border-white/14 bg-white/[0.05] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-white/35 hover:text-white"
              >
                <Icon icon={mdiOpenInNew} size="0.9rem" aria-hidden />
                <span>原链接</span>
              </a>
            {/if}
          </div>
        </div>
      </div>
    </div>
  </div>
</div>

{#if coverPickerOpen}
  <CoverFrameModal
    open={coverPickerOpen}
    targetId={item.clip.id}
    clip={item.clip}
    title={item.title}
    initialTime={progress.entry?.time ?? 0}
    hasCustomCover={item.hasCustomCover}
    onSave={(targetId, source) => artwork.captureCover(targetId, source)}
    onClear={(targetId) => artwork.clearCover(targetId)}
    onClose={() => (coverPickerOpen = false)}
  />
{/if}
