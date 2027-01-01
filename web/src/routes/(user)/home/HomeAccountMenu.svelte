<script lang="ts">
  import { focusTrap } from '#lib/actions/focus-trap.ts';
  import UserAvatar from '#lib/components/shared-components/UserAvatar.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import AvatarEditModal from '#lib/modals/AvatarEditModal.svelte';
  import HelpAndFeedbackModal from '#lib/modals/HelpAndFeedbackModal.svelte';
  import { createQuery } from '#lib/queries/client.ts';
  import { getAboutInfoQuery } from '#lib/queries/server-info.query.ts';
  import { Route } from '#lib/route.ts';
  import { Icon, modalManager } from '@immich/ui';
  import {
    mdiCogOutline,
    mdiImageAlbum,
    mdiImageMultipleOutline,
    mdiLogout,
    mdiPencil,
    mdiPlayCircleOutline,
    mdiStarOutline,
    mdiWrench,
  } from '@mdi/js';
  import { fade } from 'svelte/transition';

  interface Props {
    onClose?: () => void;
  }

  let { onClose }: Props = $props();

  const query = createQuery(getAboutInfoQuery);
  const info = $derived(query.data);
</script>

<div
  in:fade={{ duration: 100 }}
  out:fade={{ duration: 100 }}
  role="menu"
  aria-label="账号菜单"
  class="absolute inset-e-0 top-12 z-50 w-[min(320px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-white/10 bg-[#141418] text-zinc-100 shadow-2xl"
  {@attach focusTrap()}
>
  <div class="flex flex-col items-center gap-3 border-b border-white/[0.08] bg-white/[0.03] px-4 py-4">
    <div class="relative">
      <UserAvatar user={authManager.user} size="xl" />
      <button
        type="button"
        aria-label="编辑头像"
        onclick={async () => {
          onClose?.();
          await modalManager.show(AvatarEditModal);
        }}
        class="absolute inset-e-0 bottom-0 flex size-6 items-center justify-center rounded-full bg-teal-400 text-zinc-950 shadow-md transition hover:bg-teal-300"
      >
        <Icon icon={mdiPencil} size="0.85rem" aria-hidden />
      </button>
    </div>

    <div class="min-w-0 text-center">
      <p class="truncate text-base font-semibold text-white">{authManager.user.name}</p>
      <p class="truncate text-xs text-zinc-400">{authManager.user.email}</p>
    </div>
  </div>

  <div class="flex flex-col gap-0.5 p-2">
    <a
      href={Route.photos()}
      onclick={() => onClose?.()}
      class="flex items-center gap-3 rounded-xl px-3 py-2 text-sm text-zinc-200 transition hover:bg-white/[0.08] hover:text-white"
    >
      <Icon icon={mdiImageMultipleOutline} size="1.15rem" class="shrink-0 text-zinc-400" aria-hidden />
      <span>照片时间线</span>
    </a>

    <a
      href={Route.albums()}
      onclick={() => onClose?.()}
      class="flex items-center gap-3 rounded-xl px-3 py-2 text-sm text-zinc-200 transition hover:bg-white/[0.08] hover:text-white"
    >
      <Icon icon={mdiImageAlbum} size="1.15rem" class="shrink-0 text-zinc-400" aria-hidden />
      <span>相册</span>
    </a>

    <a
      href={Route.favorites()}
      onclick={() => onClose?.()}
      class="flex items-center gap-3 rounded-xl px-3 py-2 text-sm text-zinc-200 transition hover:bg-white/[0.08] hover:text-white"
    >
      <Icon icon={mdiStarOutline} size="1.15rem" class="shrink-0 text-zinc-400" aria-hidden />
      <span>收藏夹</span>
    </a>

    <a
      href={Route.videohub()}
      onclick={() => onClose?.()}
      class="flex items-center gap-3 rounded-xl px-3 py-2 text-sm text-zinc-200 transition hover:bg-white/[0.08] hover:text-white"
    >
      <Icon icon={mdiPlayCircleOutline} size="1.15rem" class="shrink-0 text-zinc-400" aria-hidden />
      <span>刷视频</span>
    </a>
  </div>

  <div class="flex flex-col gap-0.5 border-t border-white/[0.08] p-2">
    <a
      href={Route.userSettings()}
      onclick={() => onClose?.()}
      class="flex items-center gap-3 rounded-xl px-3 py-2 text-sm text-zinc-200 transition hover:bg-white/[0.08] hover:text-white"
    >
      <Icon icon={mdiCogOutline} size="1.15rem" class="shrink-0 text-zinc-400" aria-hidden />
      <span>账号设置</span>
    </a>

    {#if authManager.user.isAdmin}
      <a
        href={Route.systemSettings()}
        onclick={() => onClose?.()}
        class="flex items-center gap-3 rounded-xl px-3 py-2 text-sm text-zinc-200 transition hover:bg-white/[0.08] hover:text-white"
      >
        <Icon icon={mdiWrench} size="1.15rem" class="shrink-0 text-zinc-400" aria-hidden />
        <span>管理后台</span>
      </a>
    {/if}

    <a
      href={Route.logout()}
      onclick={() => onClose?.()}
      class="flex items-center gap-3 rounded-xl px-3 py-2 text-sm text-rose-300 transition hover:bg-rose-500/15 hover:text-rose-200"
    >
      <Icon icon={mdiLogout} size="1.15rem" class="shrink-0" aria-hidden />
      <span>退出登录</span>
    </a>
  </div>

  {#if info}
    <div class="border-t border-white/[0.08] px-3 py-2 text-center">
      <button
        type="button"
        class="text-xs text-teal-300 transition hover:text-teal-200 hover:underline"
        onclick={async () => {
          onClose?.();
          await modalManager.show(HelpAndFeedbackModal, { info });
        }}
      >
        支持与反馈
      </button>
    </div>
  {/if}
</div>
