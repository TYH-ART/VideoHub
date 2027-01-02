<script lang="ts">
  import { Icon } from '@immich/ui';
  import {
    mdiAccountGroupOutline,
    mdiChevronDown,
    mdiClose,
    mdiCogOutline,
    mdiContentDuplicate,
    mdiHarddisk,
    mdiMagnify,
    mdiPlayCircleOutline,
    mdiRefresh,
  } from '@mdi/js';
  import AuthorSettings from './AuthorSettings.svelte';
  import DuplicateTools from './DuplicateTools.svelte';
  import LibrarySourceIcon from './LibrarySourceIcon.svelte';
  import VideoSourcesSettings from './VideoSourcesSettings.svelte';
  import {
    AVATAR_MODE_OPTIONS,
    DEFAULT_AVATAR_MODE,
    DEFAULT_DISPLAY_DENSITY,
    DISPLAY_CARD_FIELDS,
    MAX_DISPLAY_DENSITY,
    MIN_DISPLAY_DENSITY,
    OPTIONAL_PLATFORM_FIELDS,
    display,
  } from './display.svelte.ts';
  import { INFO_FIELDS, info } from './info.svelte.ts';
  import type { HubModel } from './model.svelte.ts';
  import { organizer } from './organizer.svelte.ts';

  type SettingsGroup = 'all' | 'sources' | 'appearance' | 'playback' | 'info' | 'authors' | 'duplicates';

  interface Props {
    hub: HubModel;
  }

  let { hub }: Props = $props();

  let activeGroup = $state<SettingsGroup>('all');
  let searchQuery = $state('');
  let confirmClearOpen = $state(false);
  let isClearing = $state(false);
  let authorOpen = $state(false);
  let duplicatesOpen = $state(false);
  let infoOpen = $state(false);

  const DENSITY_PRESETS = [0.75, 1, 1.5, 2] as const;

  const GROUP_TABS: Array<{ id: SettingsGroup; label: string }> = [
    { id: 'all', label: '全部' },
    { id: 'sources', label: '视频来源' },
    { id: 'appearance', label: '外观布局' },
    { id: 'playback', label: '播放与历史' },
    { id: 'info', label: '刷视频信息' },
    { id: 'authors', label: '作者排序' },
    { id: 'duplicates', label: '作品查重' },
  ];

  const DISPLAY_INFO_FIELDS = INFO_FIELDS.filter((field) => field.key !== 'autoplay');

  const normalizedQuery = $derived(searchQuery.trim().toLowerCase());
  const isSearching = $derived(normalizedQuery.length > 0);
  const historyCount = $derived(Object.keys(hub.history).length);
  const removedCount = $derived(organizer.removed.length);
  const enabledInfoCount = $derived(DISPLAY_INFO_FIELDS.filter((field) => info.show(field.key)).length);
  const densityLabel = $derived(`${Number(display.density.toFixed(2))}x`);

  const hasCustomDisplay = $derived(
    display.navMode !== 'stacked' ||
      display.platformX ||
      display.platformInstagram ||
      display.density !== DEFAULT_DISPLAY_DENSITY ||
      display.avatarMode !== DEFAULT_AVATAR_MODE ||
      !display.date ||
      !display.author ||
      !display.duration ||
      !display.progress ||
      display.cleanStart ||
      !display.shuffleHome ||
      !display.preferUnseen ||
      display.pauseHistory ||
      !display.confirmRemove,
  );

  function matchesKeywords(...texts: string[]): boolean {
    if (!normalizedQuery) {
      return true;
    }
    const haystack = texts.join(' ').toLowerCase();
    return normalizedQuery
      .split(/\s+/)
      .filter(Boolean)
      .every((term) => haystack.includes(term));
  }

  const showSourcesGroup = $derived(
    (isSearching || activeGroup === 'all' || activeGroup === 'sources') &&
      matchesKeywords('视频来源 多硬盘 硬盘 外接硬盘 目录 路径 扫描 移除 在线 离线 合并 sources'),
  );

  const navOptions = [
    { id: 'text', name: '仅文字' },
    { id: 'icon', name: '仅图标' },
    { id: 'stacked', name: '上图下字' },
  ] as const;
  const showNavMode = $derived(matchesKeywords('外观布局 导航样式 顶栏 底栏 仅文字 名字 仅图标 上图下字'));
  const visiblePlatformFields = $derived(
    OPTIONAL_PLATFORM_FIELDS.filter((field) =>
      matchesKeywords(
        '外观布局 顶栏 平台 导航 可选平台 开关',
        field.id === 'x' ? 'twitter' : 'ins',
        field.id,
        field.label,
        field.description,
      ),
    ),
  );
  const showDensityRow = $derived(matchesKeywords('外观布局 布局密度 缩放 列数 每批 加载数量 density'));
  const showAvatarModeRow = $derived(matchesKeywords('外观布局 头像模式 仅真实图片 全部显示 不显示 avatar 头像'));
  const visibleCardFields = $derived(
    DISPLAY_CARD_FIELDS.filter((field) =>
      matchesKeywords('外观布局 作品卡片', field.label, field.description, field.key),
    ),
  );
  const showAppearanceGroup = $derived(
    (isSearching || activeGroup === 'all' || activeGroup === 'appearance') &&
      (showNavMode ||
        visiblePlatformFields.length > 0 ||
        showDensityRow ||
        showAvatarModeRow ||
        visibleCardFields.length > 0),
  );

  const discoveryOptions = [
    { key: 'shuffleHome', label: '刷新时更换推荐', detail: '综合页重新排列作品，有其他候选时首图不重复' },
    { key: 'preferUnseen', label: '优先推荐未看作品', detail: '首屏优先选择还没有观看进度的作品' },
    { key: 'pauseHistory', label: '暂停记录观看历史', detail: '点播和刷视频均不再写入进度，保留原有记录' },
  ] as const;
  const discoveryRows = $derived(
    discoveryOptions.filter((row) => matchesKeywords('播放交互 首页 推荐', row.label, row.detail)),
  );
  const showCleanStartRow = $derived(matchesKeywords('播放交互 播放与历史 刷视频默认清屏 清屏 隐藏信息 cleanStart'));
  const showConfirmRemoveRow = $derived(matchesKeywords('播放交互 播放与历史 删除前确认 移入回收站 确认 confirmRemove'));
  const showResumeRow = $derived(matchesKeywords('播放交互 播放与历史 播放设置 断点续播 续播 resume'));
  const showClearHistoryRow = $derived(matchesKeywords('播放交互 播放与历史 清空观看历史 观看历史 进度 history'));
  const showPlaybackGroup = $derived(
    (isSearching || activeGroup === 'all' || activeGroup === 'playback') &&
      (discoveryRows.length > 0 ||
        showCleanStartRow ||
        showConfirmRemoveRow ||
        showResumeRow ||
        showClearHistoryRow),
  );

  const visibleInfoFields = $derived(
    DISPLAY_INFO_FIELDS.filter((field) => matchesKeywords('刷视频信息字段 信息显示', field.label, field.key)),
  );
  const showInfoGroup = $derived(
    (isSearching || activeGroup === 'all' || activeGroup === 'info') && visibleInfoFields.length > 0,
  );
  const isInfoExpanded = $derived(isSearching || activeGroup === 'info' || infoOpen);

  const showAuthorsGroup = $derived(
    (isSearching || activeGroup === 'all' || activeGroup === 'authors') &&
      matchesKeywords('作者管理 作者设置 作者排序 置顶 哔哩哔哩 抖音 YouTube authors'),
  );
  const isAuthorsExpanded = $derived(isSearching || activeGroup === 'authors' || authorOpen);

  const showDuplicatesGroup = $derived(
    (isSearching || activeGroup === 'all' || activeGroup === 'duplicates') &&
      matchesKeywords('作品查重 查重 重复 视频 去重 sha256 duplicates'),
  );
  const isDuplicatesExpanded = $derived(isSearching || activeGroup === 'duplicates' || duplicatesOpen);

  const hasAnyVisibleSection = $derived(
    showSourcesGroup ||
      showAppearanceGroup ||
      showPlaybackGroup ||
      showInfoGroup ||
      showAuthorsGroup ||
      showDuplicatesGroup,
  );

  function selectGroup(group: SettingsGroup) {
    activeGroup = group;
    if (group === 'authors') {
      authorOpen = true;
      void hub.loadAuthors();
    } else if (group === 'duplicates') {
      duplicatesOpen = true;
    } else if (group === 'info') {
      infoOpen = true;
    }
  }

  function toggleResumeEnabled() {
    hub.savePlayback(false, !hub.resumeEnabled);
  }

  function toggleAuthorSection() {
    if (activeGroup === 'authors') {
      return;
    }
    authorOpen = !authorOpen;
    if (authorOpen) {
      void hub.loadAuthors();
    }
  }

  function toggleDuplicatesSection() {
    if (activeGroup === 'duplicates') {
      return;
    }
    duplicatesOpen = !duplicatesOpen;
  }

  function toggleInfoSection() {
    if (activeGroup === 'info') {
      return;
    }
    infoOpen = !infoOpen;
  }

  function handleDensityInput(event: Event) {
    const target = event.currentTarget as HTMLInputElement;
    display.setDensity(Number.parseFloat(target.value));
  }

  function chevronClass(open: boolean): string {
    return open
      ? 'shrink-0 rotate-180 text-zinc-400 transition-transform'
      : 'shrink-0 text-zinc-400 transition-transform';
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

{#snippet toggleSwitch(checked: boolean, labelledBy: string, onToggle: () => void)}
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-labelledby={labelledBy}
    onclick={onToggle}
    class={[
      'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none',
      checked ? 'border-white bg-white' : 'border-white/15 bg-white/10 hover:bg-white/16',
    ]}
  >
    <span
      class={[
        'pointer-events-none inline-block size-4.5 rounded-full shadow-sm transition-transform',
        checked ? 'translate-x-5.5 bg-black' : 'translate-x-0.5 bg-zinc-400',
      ]}
    ></span>
  </button>
{/snippet}

<div class="mx-auto flex w-full max-w-4xl flex-col gap-5 px-3 py-4 sm:px-6 sm:py-6">
  <header class="flex flex-wrap items-center justify-between gap-3">
    <div class="flex min-w-0 items-center gap-3">
      <div
        class="flex size-10 shrink-0 items-center justify-center rounded-2xl border border-white/12 bg-[#141414] text-white"
      >
        <Icon icon={mdiCogOutline} size="1.25rem" aria-hidden />
      </div>
      <div class="min-w-0">
        <h1 class="text-xl font-bold tracking-tight text-white sm:text-2xl">设置</h1>
        <p class="text-xs text-zinc-400 sm:text-sm">多硬盘视频来源、外观布局、播放与历史、作者排序</p>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onclick={() => hub.navigate('trash')}
        class="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-[#141414] px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/30 hover:bg-white/10 hover:text-white"
      >
        <span>回收站</span>
        <span class="rounded-full bg-white/10 px-1.5 py-0.5 text-[11px] text-zinc-300 tabular-nums">
          {removedCount}
        </span>
      </button>

      <button
        type="button"
        disabled={!hasCustomDisplay}
        onclick={() => display.reset()}
        class="inline-flex items-center gap-1 rounded-full border border-white/12 bg-[#141414] px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/30 hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Icon icon={mdiRefresh} size="0.9rem" aria-hidden />
        <span>恢复默认</span>
      </button>
    </div>
  </header>

  <div class="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#141414] p-3 sm:p-4">
    <div
      class="flex items-center gap-2 rounded-xl border border-white/10 bg-[#0d0d0d] px-3 py-2 focus-within:border-white/40"
    >
      <Icon icon={mdiMagnify} size="1.05rem" class="shrink-0 text-zinc-400" aria-hidden />
      <input
        type="search"
        bind:value={searchQuery}
        placeholder="搜索设置项（如 视频来源、硬盘、密度、头像、清屏、续播、文案）…"
        aria-label="搜索设置"
        class="min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
      />
      {#if searchQuery}
        <button
          type="button"
          aria-label="清空设置搜索"
          onclick={() => (searchQuery = '')}
          class="flex size-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-zinc-300 transition hover:bg-white/20 hover:text-white"
        >
          <Icon icon={mdiClose} size="0.85rem" aria-hidden />
        </button>
      {/if}
    </div>

    <nav aria-label="设置分组" class="flex scrollbar-hidden items-center gap-1.5 overflow-x-auto">
      {#each GROUP_TABS as tab (tab.id)}
        <button
          type="button"
          aria-pressed={!isSearching && activeGroup === tab.id}
          onclick={() => {
            searchQuery = '';
            selectGroup(tab.id);
          }}
          class={[
            'shrink-0 rounded-full border px-3.5 py-1.5 text-xs whitespace-nowrap transition sm:text-sm',
            !isSearching && activeGroup === tab.id
              ? 'border-white bg-white font-semibold text-black'
              : 'border-white/10 bg-white/[0.04] font-medium text-zinc-300 hover:border-white/25 hover:bg-white/[0.08] hover:text-white',
          ]}
        >
          {tab.label}
        </button>
      {/each}
    </nav>
  </div>

  {#if !hasAnyVisibleSection}
    <div
      class="flex flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-[#141414] px-6 py-12 text-center"
    >
      <p class="text-sm font-medium text-white">未找到匹配「{searchQuery.trim()}」的设置项</p>
      <button
        type="button"
        onclick={() => (searchQuery = '')}
        class="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-black transition hover:bg-zinc-200"
      >
        清空搜索
      </button>
    </div>
  {:else}
    <div class="flex flex-col gap-5">
      {#if showSourcesGroup}
        <section aria-label="视频来源" class="overflow-hidden rounded-2xl border border-white/10 bg-[#141414]">
          <div class="flex items-center gap-2 border-b border-white/[0.06] bg-white/[0.02] px-4 py-3 sm:px-5">
            <Icon icon={mdiHarddisk} size="1.1rem" class="shrink-0 text-white" aria-hidden />
            <h2 class="text-sm font-semibold text-white">多硬盘视频来源</h2>
          </div>
          <VideoSourcesSettings onChanged={() => hub.reloadLibrary()} />
        </section>
      {/if}

      {#if showAppearanceGroup}
        <section aria-label="外观与布局" class="overflow-hidden rounded-2xl border border-white/10 bg-[#141414]">
          <div
            class="flex items-center justify-between gap-3 border-b border-white/[0.06] bg-white/[0.02] px-4 py-3 sm:px-5"
          >
            <div class="flex items-center gap-2">
              <svg class="size-[1.1rem] shrink-0 text-white" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="3" y="3" width="8" height="8" rx="2" />
                <rect x="13" y="3" width="8" height="8" rx="2" />
                <rect x="3" y="13" width="8" height="8" rx="2" />
                <rect x="13" y="13" width="8" height="8" rx="2" />
              </svg>
              <h2 class="text-sm font-semibold text-white">外观与布局</h2>
            </div>

            {#if display.density !== DEFAULT_DISPLAY_DENSITY}
              <button
                type="button"
                onclick={() => display.setDensity(DEFAULT_DISPLAY_DENSITY)}
                class="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-white/10 hover:text-white"
              >
                <Icon icon={mdiRefresh} size="0.85rem" aria-hidden />
                <span>重置密度</span>
              </button>
            {/if}
          </div>

          <div class="divide-y divide-white/[0.06]">
            {#if showNavMode}
              <div class="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5">
                <span class="text-sm font-medium">导航样式</span>
                <div role="group" aria-label="导航样式" class="flex gap-4">
                  {#each navOptions as opt (opt.id)}
                    <button
                      type="button"
                      aria-pressed={display.navMode === opt.id}
                      onclick={() => display.setNavMode(opt.id)}
                      class="border-b-2 py-2 text-sm {display.navMode === opt.id
                        ? 'border-sky-400 text-sky-300'
                        : 'border-transparent text-zinc-400 hover:text-white'}"
                    >
                      {opt.name}
                    </button>
                  {/each}
                </div>
              </div>
            {/if}
            {#if visiblePlatformFields.length > 0}
              <div class="space-y-2.5 px-4 py-4 sm:px-5">
                <div class="space-y-0.5">
                  <p class="text-sm font-medium text-zinc-100">顶栏平台入口</p>
                  <p class="text-xs text-zinc-400">默认显示哔哩哔哩、抖音、YouTube，可按需开启更多平台</p>
                </div>
                <div class="divide-y divide-white/[0.06] rounded-xl border border-white/10 bg-[#0d0d0d]">
                  {#each visiblePlatformFields as field (field.id)}
                    <div class="flex items-center justify-between gap-4 px-3.5 py-2.5">
                      <div class="flex min-w-0 items-center gap-2.5">
                        <LibrarySourceIcon source={field.id} class="size-4.5 shrink-0" />
                        <div class="min-w-0">
                          <span id={`display-platform-${field.id}`} class="block text-sm font-medium text-zinc-100">
                            {field.label}
                          </span>
                          <span class="block text-xs text-zinc-500">{field.description}</span>
                        </div>
                      </div>
                      {@render toggleSwitch(display[field.key], `display-platform-${field.id}`, () =>
                        display.toggle(field.key),
                      )}
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
            {#if showDensityRow}
              <div class="space-y-3 px-4 py-4 sm:px-5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="min-w-0">
                    <label for="setting-density" class="text-sm font-medium text-zinc-100">布局密度</label>
                    <p class="text-xs text-zinc-400 tabular-nums">
                      桌面 {display.columns(4)} 列 · 竖屏 {display.columns(5)} 列 · 每批 {display.batch} 条
                    </p>
                  </div>
                  <span
                    class="rounded-full border border-white/20 bg-white/10 px-2.5 py-0.5 text-xs font-semibold text-white tabular-nums"
                  >
                    {densityLabel}
                  </span>
                </div>

                <input
                  id="setting-density"
                  type="range"
                  min={MIN_DISPLAY_DENSITY}
                  max={MAX_DISPLAY_DENSITY}
                  step={0.05}
                  value={display.density}
                  oninput={handleDensityInput}
                  aria-label="布局密度"
                  class="h-2 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-white"
                />

                <div class="flex items-center justify-between gap-2">
                  {#each DENSITY_PRESETS as preset (preset)}
                    <button
                      type="button"
                      onclick={() => display.setDensity(preset)}
                      class={[
                        'rounded-full border px-2.5 py-0.5 text-[11px] font-medium tabular-nums transition',
                        display.density === preset
                          ? 'border-white bg-white font-semibold text-black'
                          : 'border-white/12 bg-white/[0.03] text-zinc-400 hover:border-white/25 hover:text-white',
                      ]}
                    >
                      {preset}x
                    </button>
                  {/each}
                </div>
              </div>
            {/if}

            {#if showAvatarModeRow}
              <div class="space-y-2.5 px-4 py-4 sm:px-5">
                <div class="space-y-0.5">
                  <p class="text-sm font-medium text-zinc-100">头像显示模式</p>
                  <p class="text-xs text-zinc-400">
                    {AVATAR_MODE_OPTIONS.find((option) => option.id === display.avatarMode)?.description}
                  </p>
                </div>

                <div
                  role="radiogroup"
                  aria-label="头像显示模式"
                  class="grid grid-cols-3 gap-1.5 rounded-xl border border-white/10 bg-[#0d0d0d] p-1"
                >
                  {#each AVATAR_MODE_OPTIONS as option (option.id)}
                    <button
                      type="button"
                      role="radio"
                      aria-checked={display.avatarMode === option.id}
                      onclick={() => display.setAvatarMode(option.id)}
                      class={[
                        'rounded-lg px-2 py-1.5 text-xs font-medium transition sm:text-sm',
                        display.avatarMode === option.id
                          ? 'bg-white font-semibold text-black shadow-xs'
                          : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white',
                      ]}
                    >
                      {option.label}
                    </button>
                  {/each}
                </div>
              </div>
            {/if}

            {#each visibleCardFields as field (field.key)}
              <div class="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
                <div class="min-w-0 space-y-0.5">
                  <span id={`display-field-${field.key}`} class="block text-sm font-medium text-zinc-100">
                    {field.label}
                  </span>
                  <span class="block text-xs text-zinc-500">{field.description}</span>
                </div>
                {@render toggleSwitch(display[field.key], `display-field-${field.key}`, () =>
                  display.toggle(field.key),
                )}
              </div>
            {/each}
          </div>
        </section>
      {/if}

      {#if showPlaybackGroup}
        <section aria-label="播放设置" class="overflow-hidden rounded-2xl border border-white/10 bg-[#141414]">
          <div class="flex items-center gap-2 border-b border-white/[0.06] bg-white/[0.02] px-4 py-3 sm:px-5">
            <Icon icon={mdiPlayCircleOutline} size="1.1rem" class="shrink-0 text-white" aria-hidden />
            <h2 class="text-sm font-semibold text-white">播放与交互</h2>
          </div>

          <div class="divide-y divide-white/[0.06]">
            {#each discoveryRows as row (row.key)}
              <div class="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
                <div>
                  <span id={row.key} class="block text-sm font-medium text-zinc-100">{row.label}</span>
                  <p class="mt-1 text-xs text-zinc-400">{row.detail}</p>
                </div>
                {@render toggleSwitch(display[row.key], row.key, () => display.toggle(row.key))}
              </div>
            {/each}
            {#if showCleanStartRow}
              <div class="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
                <div class="min-w-0 space-y-0.5">
                  <span id="setting-clean-start-label" class="block text-sm font-medium text-zinc-100">
                    刷视频默认清屏
                  </span>
                  <span class="block text-xs text-zinc-500">进入刷视频时默认隐藏信息浮层，减少画面遮挡</span>
                </div>
                {@render toggleSwitch(display.cleanStart, 'setting-clean-start-label', () =>
                  display.toggle('cleanStart'),
                )}
              </div>
            {/if}

            {#if showConfirmRemoveRow}
              <div class="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
                <div class="min-w-0 space-y-0.5">
                  <span id="setting-confirm-remove-label" class="block text-sm font-medium text-zinc-100">
                    删除前确认
                  </span>
                  <span class="block text-xs text-zinc-500">将作品移入回收站前弹出确认提示（不会删除磁盘原文件）</span>
                </div>
                {@render toggleSwitch(display.confirmRemove, 'setting-confirm-remove-label', () =>
                  display.toggle('confirmRemove'),
                )}
              </div>
            {/if}

            {#if showResumeRow}
              <div class="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
                <span id="setting-resume-label" class="text-sm font-medium text-zinc-100">断点续播</span>
                {@render toggleSwitch(hub.resumeEnabled, 'setting-resume-label', toggleResumeEnabled)}
              </div>
            {/if}

            {#if showClearHistoryRow}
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
            {/if}
          </div>
        </section>
      {/if}

      {#if showInfoGroup}
        <section aria-label="刷视频信息显示" class="overflow-hidden rounded-2xl border border-white/10 bg-[#141414]">
          <button
            type="button"
            aria-expanded={isInfoExpanded}
            onclick={toggleInfoSection}
            class="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-white/[0.03] sm:px-5"
          >
            <div class="flex min-w-0 items-center gap-2">
              <svg
                class="size-[1.1rem] shrink-0 text-white"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.9"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path stroke-linecap="round" d="M12 10.5v5.5M12 7.5h.01" />
              </svg>
              <span class="text-sm font-semibold text-zinc-100">刷视频信息字段</span>
              <span class="rounded-full bg-white/[0.08] px-2 py-0.5 text-[11px] text-zinc-300 tabular-nums">
                {enabledInfoCount} / {DISPLAY_INFO_FIELDS.length}
              </span>
            </div>
            <Icon icon={mdiChevronDown} size="1.15rem" class={chevronClass(isInfoExpanded)} aria-hidden />
          </button>

          {#if isInfoExpanded}
            <div class="divide-y divide-white/[0.06] border-t border-white/[0.06]">
              {#each visibleInfoFields as field (field.key)}
                <div class="flex items-center justify-between gap-4 px-4 py-3 sm:px-5">
                  <span id={`info-field-${field.key}`} class="text-sm text-zinc-200">{field.label}</span>
                  {@render toggleSwitch(info.show(field.key), `info-field-${field.key}`, () => info.toggle(field.key))}
                </div>
              {/each}
            </div>
          {/if}
        </section>
      {/if}

      {#if showAuthorsGroup}
        <section aria-label="作者管理" class="overflow-hidden rounded-2xl border border-white/10 bg-[#141414]">
          <button
            type="button"
            aria-expanded={isAuthorsExpanded}
            onclick={toggleAuthorSection}
            class="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-white/[0.03] sm:px-5"
          >
            <div class="flex min-w-0 items-center gap-2">
              <Icon icon={mdiAccountGroupOutline} size="1.1rem" class="shrink-0 text-white" aria-hidden />
              <span class="text-sm font-semibold text-zinc-100">作者设置</span>
            </div>
            <Icon icon={mdiChevronDown} size="1.15rem" class={chevronClass(isAuthorsExpanded)} aria-hidden />
          </button>

          {#if isAuthorsExpanded}
            <div class="border-t border-white/[0.06] p-3 sm:p-4">
              <AuthorSettings {hub} />
            </div>
          {/if}
        </section>
      {/if}


      {#if showDuplicatesGroup}
        <section aria-label="作品查重" class="overflow-hidden rounded-2xl border border-white/10 bg-[#141414]">
          <button
            type="button"
            aria-expanded={isDuplicatesExpanded}
            onclick={toggleDuplicatesSection}
            class="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-white/[0.03] sm:px-5"
          >
            <div class="flex min-w-0 items-center gap-2">
              <Icon icon={mdiContentDuplicate} size="1.1rem" class="shrink-0 text-white" aria-hidden />
              <span class="text-sm font-semibold text-zinc-100">作品查重</span>
            </div>
            <Icon icon={mdiChevronDown} size="1.15rem" class={chevronClass(isDuplicatesExpanded)} aria-hidden />
          </button>

          {#if isDuplicatesExpanded}
            <div class="border-t border-white/[0.06] p-3 sm:p-4">
              <DuplicateTools {hub} />
            </div>
          {/if}
        </section>
      {/if}
    </div>
  {/if}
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
      class="w-full max-w-sm rounded-2xl border border-white/12 bg-[#141414] p-5 shadow-2xl"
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
          class="rounded-full border border-white/12 bg-[#1c1c1c] px-4 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/12 disabled:opacity-50 sm:text-sm"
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
