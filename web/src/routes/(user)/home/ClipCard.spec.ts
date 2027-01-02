import type { AssetResponseDto } from '@immich/sdk';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ClipCard from './ClipCard.svelte';
import { display } from './display.svelte.ts';
import type { Clip, HubModel } from './model.svelte.ts';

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

function makeClip(id: string, duration = 600): Clip {
  const asset = {
    id,
    type: 'VIDEO',
    ownerId: 'user-1',
    originalPath: `/bilibili/UP主/${id}.mp4`,
    originalFileName: `${id}.mp4`,
    isFavorite: false,
    isTrashed: false,
    duration: '0:10:00',
    fileCreatedAt: '2026-01-01T00:00:00.000Z',
    thumbhash: null,
    tags: [],
    exifInfo: {},
  } as unknown as AssetResponseDto;

  return {
    id,
    source: 'bilibili',
    title: `测试视频 ${id}`,
    author: 'UP主',
    tags: [],
    duration,
    cover: '',
    url: `/video/${id}.mp4`,
    asset,
  };
}

function makeHub(
  history: Record<string, { time: number; duration: number; at: number }> = {},
  overrides: { pinned?: string[]; explicitPinned?: string[] } = {},
): HubModel {
  return {
    history,
    pinned: overrides.pinned ?? [],
    explicitPinned: overrides.explicitPinned ?? [],
    saved: () => false,
    setSaved: vi.fn().mockResolvedValue(undefined),
    togglePin: vi.fn().mockResolvedValue(undefined),
    navigate: vi.fn(),
    play: vi.fn(),
  } as unknown as HubModel;
}

describe('ClipCard resume progress display', () => {
  let target: HTMLDivElement;
  let mounted: Record<string, unknown> | null = null;

  beforeEach(() => {
    localStorage.clear();
    display.setField('progress', true);
    display.setField('duration', true);
    target = document.createElement('div');
    document.body.appendChild(target);
  });

  afterEach(() => {
    if (mounted) {
      unmount(mounted);
      mounted = null;
    }
    target.remove();
    vi.restoreAllMocks();
  });

  function renderCard(
    clip: Clip,
    history: Record<string, { time: number; duration: number; at: number }> = {},
    compact = false,
    overrides: { pinned?: string[]; explicitPinned?: string[] } = {},
  ) {
    mounted = mount(ClipCard, {
      target,
      props: {
        hub: makeHub(history, overrides),
        clip,
        compact,
      },
    });
    flushSync();
  }

  it('shows resume label and progress bar for unfinished video', () => {
    const clip = makeClip('clip-unfinished', 600);
    renderCard(clip, {
      'clip-unfinished': { time: 204, duration: 600, at: Date.now() },
    });

    const resumeBadge = target.querySelector('[data-testid="clip-resume-badge"]');
    const durationBadge = target.querySelector('[data-testid="clip-duration-badge"]');
    const progressBar = target.querySelector('[data-testid="clip-progress-bar"]');

    expect(resumeBadge?.textContent?.trim()).toBe('看到 03:24');
    expect(durationBadge?.textContent?.trim()).toBe('10:00');
    expect(progressBar).not.toBeNull();
    expect(resumeBadge?.parentElement).toBe(durationBadge?.parentElement);
  });

  it('hides resume label for completed video while keeping progress bar', () => {
    const clip = makeClip('clip-completed', 600);
    renderCard(clip, {
      'clip-completed': { time: 599, duration: 600, at: Date.now() },
    });

    expect(target.querySelector('[data-testid="clip-resume-badge"]')).toBeNull();
    expect(target.querySelector('[data-testid="clip-duration-badge"]')?.textContent?.trim()).toBe('10:00');
    expect(target.querySelector('[data-testid="clip-progress-bar"]')).not.toBeNull();
  });

  it('hides resume label and progress bar for unwatched video', () => {
    const clip = makeClip('clip-unwatched', 600);
    renderCard(clip, {});

    expect(target.querySelector('[data-testid="clip-resume-badge"]')).toBeNull();
    expect(target.querySelector('[data-testid="clip-progress-bar"]')).toBeNull();
    expect(target.querySelector('[data-testid="clip-duration-badge"]')?.textContent?.trim()).toBe('10:00');
  });

  it('respects display.progress and display.duration settings', () => {
    display.setField('progress', false);
    const clip = makeClip('clip-prefs', 600);
    renderCard(clip, {
      'clip-prefs': { time: 204, duration: 600, at: Date.now() },
    });

    expect(target.querySelector('[data-testid="clip-resume-badge"]')).toBeNull();
    expect(target.querySelector('[data-testid="clip-progress-bar"]')).toBeNull();
    expect(target.querySelector('[data-testid="clip-duration-badge"]')?.textContent?.trim()).toBe('10:00');

    display.setField('progress', true);
    display.setField('duration', false);
    flushSync();

    expect(target.querySelector('[data-testid="clip-resume-badge"]')?.textContent?.trim()).toBe('看到 03:24');
    expect(target.querySelector('[data-testid="clip-progress-bar"]')).not.toBeNull();
    expect(target.querySelector('[data-testid="clip-duration-badge"]')).toBeNull();
  });

  it('renders readable non-overlapping resume and duration badges in compact mode', () => {
    const clip = makeClip('clip-compact', 600);
    renderCard(
      clip,
      {
        'clip-compact': { time: 204, duration: 600, at: Date.now() },
      },
      true,
    );

    const resumeBadge = target.querySelector('[data-testid="clip-resume-badge"]');
    const durationBadge = target.querySelector('[data-testid="clip-duration-badge"]');
    expect(resumeBadge?.textContent?.trim()).toBe('看到 03:24');
    expect(durationBadge?.textContent?.trim()).toBe('10:00');
    expect(resumeBadge?.parentElement).toBe(durationBadge?.parentElement);
    expect(resumeBadge?.className).toContain('truncate');
    expect(durationBadge?.className).toContain('shrink-0');
  });

  it('uses explicitPinned rather than default pinned for pin menu action', () => {
    const clip = makeClip('clip-pin', 600);
    renderCard(clip, {}, false, {
      pinned: ['UP主'],
      explicitPinned: [],
    });

    const moreButton = target.querySelector('button[aria-label="更多操作"]') as HTMLButtonElement | null;
    moreButton?.click();
    flushSync();

    const menuItems = [...document.body.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent?.trim());
    expect(menuItems).toContain('置顶作者');
    expect(menuItems).not.toContain('取消置顶作者');
  });
});
