<script lang="ts">
  import { focusTrap } from '#lib/actions/focus-trap.ts';
  import UserAvatar from '#lib/components/shared-components/UserAvatar.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import AvatarEditModal from '#lib/modals/AvatarEditModal.svelte';
  import { Route } from '#lib/route.ts';
  import { Icon, modalManager } from '@immich/ui';
  import { mdiCog, mdiCogOutline, mdiLogout, mdiPencil, mdiTrashCan, mdiTrashCanOutline } from '@mdi/js';
  import { fade } from 'svelte/transition';
  import type { HubModel } from './model.svelte.ts';

  interface Props {
    hub: HubModel;
    onClose?: () => void;
  }

  let { hub, onClose }: Props = $props();

  function navigateHub(view: string) {
    hub.navigate(view);
    onClose?.();
  }
</script>

<div
  in:fade={{ duration: 100 }}
  out:fade={{ duration: 100 }}
  role="menu"
  aria-label="账号菜单"
  class="absolute inset-e-0 top-12 z-50 w-[min(300px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-white/10 bg-[#141416] text-zinc-100 shadow-2xl"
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
        class="absolute inset-e-0 bottom-0 flex size-6 items-center justify-center rounded-full bg-white text-zinc-950 shadow-md transition hover:bg-zinc-200"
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
      href="{Route.hub()}?view=trash"
      onclick={(event) => {
        event.preventDefault();
        navigateHub('trash');
      }}
      aria-current={hub.view === 'trash' ? 'page' : undefined}
      class={[
        'flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition',
        hub.view === 'trash'
          ? 'bg-white font-medium text-zinc-950'
          : 'text-zinc-200 hover:bg-white/[0.08] hover:text-white',
      ]}
    >
      <Icon
        icon={hub.view === 'trash' ? mdiTrashCan : mdiTrashCanOutline}
        size="1.15rem"
        class={hub.view === 'trash' ? 'shrink-0 text-zinc-950' : 'shrink-0 text-zinc-400'}
        aria-hidden
      />
      <span>回收站</span>
    </a>

    <a
      href="{Route.hub()}?view=settings"
      onclick={(event) => {
        event.preventDefault();
        navigateHub('settings');
      }}
      aria-current={hub.view === 'settings' ? 'page' : undefined}
      class={[
        'flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition',
        hub.view === 'settings'
          ? 'bg-white font-medium text-zinc-950'
          : 'text-zinc-200 hover:bg-white/[0.08] hover:text-white',
      ]}
    >
      <Icon
        icon={hub.view === 'settings' ? mdiCog : mdiCogOutline}
        size="1.15rem"
        class={hub.view === 'settings' ? 'shrink-0 text-zinc-950' : 'shrink-0 text-zinc-400'}
        aria-hidden
      />
      <span>设置</span>
    </a>

    <a
      href={Route.logout()}
      onclick={() => onClose?.()}
      class="flex items-center gap-3 rounded-xl px-3 py-2 text-sm text-zinc-300 transition hover:bg-white/[0.08] hover:text-white"
    >
      <Icon icon={mdiLogout} size="1.15rem" class="shrink-0 text-zinc-400" aria-hidden />
      <span>退出登录</span>
    </a>
  </div>
</div>
