import type { AssetResponseDto } from '@immich/sdk';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Player from './Player.svelte';
import { HubModel, type Clip } from './model.svelte.ts';

const hiddenIds = vi.hoisted(() => new Set<string>());
vi.mock('#lib/managers/auth-manager.svelte.ts', () => ({
  authManager: {
    authenticated: true,
    user: { id: 'user-1' },
    load: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('#lib/managers/event-manager.svelte.ts', () => ({
  eventManager: {
    on: vi.fn(() => vi.fn()),
  },
}));
vi.mock('@immich/sdk', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@immich/sdk')>();
  return {
    ...actual,
    searchAssets: vi.fn().mockResolvedValue({
      assets: { items: [], nextPage: null, nextCursor: null },
    }),
  };
});
vi.mock('@immich/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@immich/ui')>();
  return {
    ...actual,
    toastManager: {
      success: vi.fn(),
      info: vi.fn(),
      error: vi.fn(),
    },
  };
});
vi.mock('./PlayerStage.svelte', () => ({
  default: () => ({
    pause: vi.fn(),
    togglePlayPause: vi.fn(),
    toggleMute: vi.fn(),
    getCaptureSource: vi.fn(() => null),
  }),
}));
vi.mock('./organizer.svelte.ts', () => ({
  organizer: {
    isOpen: false,
    hidden: (id: string) => hiddenIds.has(id),
    author: () => '',
    open: vi.fn(),
    remove: (clips: Array<{ id: string }>) => {
      for (const clip of clips) {
        hiddenIds.add(clip.id);
      }
    },
    restore: (ids: string[]) => {
      for (const id of ids) {
        hiddenIds.delete(id);
      }
    },
  },
}));

function makeClip(id: string, overrides: Partial<Clip> = {}): Clip {
  const asset = {
    id,
    type: 'VIDEO',
    ownerId: 'user-1',
    originalPath: `/bilibili/${overrides.author ?? 'UP主A'}/${id}.mp4`,
    originalFileName: `${id}.mp4`,
    isFavorite: false,
    isTrashed: false,
    duration: '0:01:30',
    fileCreatedAt: '2026-01-01T00:00:00.000Z',
    thumbhash: null,
    tags: [],
    exifInfo: {},
  } as unknown as AssetResponseDto;

  return {
    id,
    source: 'bilibili',
    title: `视频 ${id}`,
    author: 'UP主A',
    tags: [],
    duration: 90,
    cover: `/cover/${id}.jpg`,
    url: `/video/${id}.mp4`,
    asset,
    ...overrides,
  };
}

function setCurrentUrl(path: string, state: Record<string, unknown> = {}) {
  const url = new URL(path, window.location.origin);
  window.history.replaceState(state, '', url);
}

describe('Player exit, history and HubModel popstate', () => {
  let hub: HubModel;
  let target: HTMLDivElement;
  let mounted: Record<string, unknown> | null = null;
  let scrollXValue = 0;
  let scrollYValue = 0;

  beforeEach(async () => {
    vi.clearAllMocks();
    hiddenIds.clear();
    localStorage.clear();
    scrollXValue = 0;
    scrollYValue = 0;

    if (typeof window.matchMedia !== 'function') {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: vi.fn().mockReturnValue({
          matches: false,
          media: '',
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }),
      });
    }

    Object.defineProperty(window, 'scrollX', {
      configurable: true,
      get: () => scrollXValue,
    });
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      get: () => scrollYValue,
    });
    Object.defineProperty(window, 'scrollTo', {
      configurable: true,
      writable: true,
      value: vi.fn((xOrOptions: number | ScrollToOptions, y?: number) => {
        if (typeof xOrOptions === 'number') {
          scrollXValue = xOrOptions;
          scrollYValue = y ?? 0;
        } else {
          scrollXValue = xOrOptions.left ?? scrollXValue;
          scrollYValue = xOrOptions.top ?? scrollYValue;
        }
      }),
    });

    setCurrentUrl('/home?source=bilibili');
    hub = new HubModel();
    await hub.load();
    target = document.createElement('div');
    document.body.appendChild(target);
  });

  afterEach(() => {
    if (mounted) {
      unmount(mounted);
      mounted = null;
    }
    target.remove();
    hub.destroy();
    vi.restoreAllMocks();
  });

  function openPlayer(clips: Clip[]) {
    hub.clips = clips;
    hub.play(clips[0]);
    mounted = mount(Player, { target, props: { hub } });
    flushSync();
  }

  it('keeps only save between the player title and screen controls', () => {
    openPlayer([makeClip('first'), makeClip('second')]);
    const header = target.querySelector('header')!;
    const actions = [...header.querySelectorAll<HTMLElement>('[data-testid]')].map((item) => item.dataset.testid);
    expect(actions.slice(actions.indexOf('player-save'), actions.indexOf('player-clean-screen'))).toEqual([
      'player-save',
    ]);
    for (const id of [
      'player-like',
      'player-counter',
      'player-prev',
      'player-next',
      'player-super-like',
      'player-capture-cover',
    ]) {
      expect(actions).not.toContain(id);
    }
  });

  it.each(['player-close', 'player-close-icon'])(
    'clicking %s exits playback and preserves platform, query and scroll',
    async (testId) => {
      setCurrentUrl('/home?source=douyin');
      hub.destroy();
      hub = new HubModel();
      await hub.load();
      hub.query = '猫咪';
      scrollYValue = 420;
      const clip = makeClip('clip-1', { source: 'douyin' });
      openPlayer([clip]);

      const popped = new Promise<void>((resolve) =>
        window.addEventListener('popstate', () => resolve(), { once: true }),
      );
      const resetScrollOnPop = () => {
        scrollYValue = 0;
      };
      window.addEventListener('popstate', resetScrollOnPop, { once: true });

      const backSpy = vi.spyOn(window.history, 'back');
      const button = target.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
      expect(button).not.toBeNull();
      if (testId === 'player-close') {
        expect(button?.getAttribute('aria-label')).not.toBe('返回首页');
      }

      button!.click();
      flushSync();

      expect(hub.selected).toBeNull();
      await popped;
      expect(location.search).toBe('?source=douyin');
      expect(backSpy).toHaveBeenCalledTimes(1);

      await vi.waitFor(() => {
        expect(window.scrollY).toBe(420);
      });

      expect(hub.view).toBe('home');
      expect(hub.source).toBe('douyin');
      expect(hub.query).toBe('猫咪');
    },
  );

  it('keeps query and view on same-route popstate and clears query only when route changes', async () => {
    setCurrentUrl('/home?view=author&source=douyin&author=UP主A');
    hub.destroy();
    hub = new HubModel();
    await hub.load();
    hub.query = '合集';
    scrollYValue = 300;
    openPlayer([makeClip('clip-2', { source: 'douyin', author: 'UP主A' })]);

    expect(hub.query).toBe('合集');
    const backSpy = vi.spyOn(window.history, 'back');
    window.history.back();

    await vi.waitFor(() => {
      expect(hub.selected).toBeNull();
    });

    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(hub.view).toBe('author');
    expect(hub.source).toBe('douyin');
    expect(hub.author).toBe('UP主A');
    expect(hub.query).toBe('合集');
    expect(window.scrollY).toBe(300);

    setCurrentUrl('/home');
    window.dispatchEvent(new PopStateEvent('popstate'));

    expect(hub.view).toBe('home');
    expect(hub.source).toBe('all');
    expect(hub.author).toBe('');
    expect(hub.query).toBe('');
  });

  it('jumps to author without calling history.back and replaces player history entry', () => {
    const clip = makeClip('clip-3', { author: '作者甲' });
    openPlayer([clip]);
    const backSpy = vi.spyOn(window.history, 'back');

    const authorButton = target.querySelector<HTMLButtonElement>('[data-testid="player-author-jump"]');
    expect(authorButton).not.toBeNull();
    authorButton!.click();
    flushSync();

    expect(backSpy).not.toHaveBeenCalled();
    expect(hub.selected).toBeNull();
    expect(hub.view).toBe('author');
    expect(hub.source).toBe('bilibili');
    expect(hub.author).toBe('作者甲');
    expect(new URL(location.href).searchParams.get('view')).toBe('author');
    expect(history.state.hubBack).toBe(true);
    expect((window.history.state as Record<string, unknown> | null)?.videohubPlayer).toBeUndefined();
  });

  it('jumps to trash without calling history.back and replaces player history entry', () => {
    const clip1 = makeClip('clip-4');
    const clip2 = makeClip('clip-5');
    openPlayer([clip1, clip2]);
    const backSpy = vi.spyOn(window.history, 'back');

    target.querySelector<HTMLButtonElement>('[data-testid="player-trash"]')!.click();
    flushSync();
    target.querySelector<HTMLButtonElement>('[data-testid="player-remove-confirm-button"]')!.click();
    flushSync();
    target.querySelector<HTMLButtonElement>('[data-testid="player-go-trash"]')!.click();
    flushSync();

    expect(backSpy).not.toHaveBeenCalled();
    expect(hub.selected).toBeNull();
    expect(hub.view).toBe('trash');
    expect(new URL(location.href).searchParams.get('view')).toBe('trash');
    expect(history.state.hubBack).toBe(true);
    expect((window.history.state as Record<string, unknown> | null)?.videohubPlayer).toBeUndefined();
  });

  it('does not call history.back when player did not push history or hub has no in-app back entry', () => {
    const pushSpy = vi.spyOn(window.history, 'pushState').mockImplementation(() => {
      throw new Error('blocked');
    });
    const backSpy = vi.spyOn(window.history, 'back');

    openPlayer([makeClip('clip-6')]);
    target.querySelector<HTMLButtonElement>('[data-testid="player-close"]')!.click();
    flushSync();

    expect(hub.selected).toBeNull();
    expect(backSpy).not.toHaveBeenCalled();
    pushSpy.mockRestore();

    setCurrentUrl('/home?source=bilibili', {});
    hub.back();
    expect(backSpy).not.toHaveBeenCalled();
    expect(hub.view).toBe('home');
    expect(hub.source).toBe('all');
  });

  it('does not restore initial window scroll after switching clips on close, Escape, or popstate', async () => {
    setCurrentUrl('/home?source=douyin');
    hub.destroy();
    hub = new HubModel();
    await hub.load();

    const clipA = makeClip('dy-a', { source: 'douyin' });
    const clipB = makeClip('dy-b', { source: 'douyin' });
    scrollYValue = 120;
    openPlayer([clipA, clipB]);
    vi.mocked(window.scrollTo).mockClear();

    hub.play(clipB);
    flushSync();

    const firstPopped = new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true }),
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    flushSync();
    await firstPopped;

    expect(hub.selected).toBeNull();
    expect(window.scrollTo).not.toHaveBeenCalledWith(0, 120);

    unmount(mounted!);
    mounted = null;

    scrollYValue = 150;
    openPlayer([clipA, clipB]);
    vi.mocked(window.scrollTo).mockClear();
    hub.play(clipB);
    flushSync();

    window.history.back();
    await vi.waitFor(() => {
      expect(hub.selected).toBeNull();
    });
    expect(window.scrollTo).not.toHaveBeenCalledWith(0, 150);
  });
});
