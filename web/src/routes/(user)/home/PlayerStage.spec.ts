import type { AssetResponseDto } from '@immich/sdk';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PlayerStage from './PlayerStage.svelte';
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

describe('PlayerStage resume and clip switching', () => {
  let target: HTMLDivElement;
  let mounted: Record<string, unknown> | null = null;

  beforeEach(() => {
    target = document.createElement('div');
    document.body.appendChild(target);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  });

  afterEach(() => {
    if (mounted) {
      unmount(mounted);
      mounted = null;
    }
    target.remove();
    vi.restoreAllMocks();
  });

  it('ignores pre-metadata timeupdate/pause and resumes from saved breakpoint on loadedmetadata', () => {
    const clip = makeClip('clip-a', 600);
    const hub = {
      resumeEnabled: true,
      history: {
        'clip-a': { time: 204, duration: 600, at: Date.now() },
      },
    } as unknown as HubModel;

    const onProgress = vi.fn();
    const onFlush = vi.fn();
    const onEnded = vi.fn();

    mounted = mount(PlayerStage, {
      target,
      props: {
        hub,
        clip,
        canPrev: false,
        canNext: true,
        onStep: vi.fn(),
        onProgress,
        onFlush,
        onEnded,
      },
    });
    flushSync();

    const video = target.querySelector<HTMLVideoElement>('[data-testid="player-video"]')!;
    expect(video).not.toBeNull();

    video.dispatchEvent(new Event('timeupdate'));
    video.dispatchEvent(new Event('pause'));
    expect(onProgress).not.toHaveBeenCalled();
    expect(onFlush).not.toHaveBeenCalled();

    Object.defineProperty(video, 'duration', { configurable: true, value: 600 });
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      configurable: true,
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
      },
    });

    video.dispatchEvent(new Event('loadedmetadata'));
    flushSync();

    expect(currentTimeValue).toBe(204);
    expect(onProgress).toHaveBeenCalledWith(204, 600);
    expect(target.querySelector('[data-testid="player-resume-toast"]')?.textContent?.trim()).toBe(
      '已从 03:24 继续播放',
    );

    currentTimeValue = 215;
    video.dispatchEvent(new Event('timeupdate'));
    expect(onProgress).toHaveBeenLastCalledWith(215, 600);
  });

  it('respects hub.resumeEnabled = false', () => {
    const clip = makeClip('clip-no-resume', 600);
    const hub = {
      resumeEnabled: false,
      history: {
        'clip-no-resume': { time: 204, duration: 600, at: Date.now() },
      },
    } as unknown as HubModel;

    const onProgress = vi.fn();
    mounted = mount(PlayerStage, {
      target,
      props: {
        hub,
        clip,
        canPrev: false,
        canNext: false,
        onStep: vi.fn(),
        onProgress,
        onFlush: vi.fn(),
        onEnded: vi.fn(),
      },
    });
    flushSync();

    const video = target.querySelector<HTMLVideoElement>('[data-testid="player-video"]')!;
    Object.defineProperty(video, 'duration', { configurable: true, value: 600 });
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      configurable: true,
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
      },
    });

    video.dispatchEvent(new Event('loadedmetadata'));
    flushSync();

    expect(currentTimeValue).toBe(0);
    expect(onProgress).not.toHaveBeenCalled();
    expect(target.querySelector('[data-testid="player-resume-toast"]')).toBeNull();
  });

  it('resumes the new clip cleanly when switching clips and ignores stale events from previous video', () => {
    const clipA = makeClip('clip-a', 600);
    const clipB = makeClip('clip-b', 400);
    const hub = {
      resumeEnabled: true,
      history: {
        'clip-a': { time: 90, duration: 600, at: Date.now() },
        'clip-b': { time: 150, duration: 400, at: Date.now() },
      },
    } as unknown as HubModel;

    const onProgress = vi.fn();
    const onFlush = vi.fn();

    mounted = mount(PlayerStage, {
      target,
      props: {
        hub,
        clip: clipA,
        canPrev: false,
        canNext: true,
        onStep: vi.fn(),
        onProgress,
        onFlush,
        onEnded: vi.fn(),
      },
    });
    flushSync();

    const videoA = target.querySelector<HTMLVideoElement>('[data-testid="player-video"]')!;
    Object.defineProperty(videoA, 'duration', { configurable: true, value: 600 });
    let timeA = 0;
    Object.defineProperty(videoA, 'currentTime', {
      configurable: true,
      get: () => timeA,
      set: (value: number) => {
        timeA = value;
      },
    });
    videoA.dispatchEvent(new Event('loadedmetadata'));
    flushSync();
    expect(timeA).toBe(90);

    unmount(mounted);
    mounted = mount(PlayerStage, {
      target,
      props: {
        hub,
        clip: clipB,
        canPrev: true,
        canNext: false,
        onStep: vi.fn(),
        onProgress,
        onFlush,
        onEnded: vi.fn(),
      },
    });
    flushSync();

    videoA.dispatchEvent(new Event('pause'));
    expect(onFlush).not.toHaveBeenCalled();

    const videoB = target.querySelector<HTMLVideoElement>('[data-testid="player-video"]')!;
    Object.defineProperty(videoB, 'duration', { configurable: true, value: 400 });
    let timeB = 0;
    Object.defineProperty(videoB, 'currentTime', {
      configurable: true,
      get: () => timeB,
      set: (value: number) => {
        timeB = value;
      },
    });

    videoB.dispatchEvent(new Event('loadedmetadata'));
    flushSync();

    expect(timeB).toBe(150);
    expect(onProgress).toHaveBeenLastCalledWith(150, 400);
    expect(target.querySelector('[data-testid="player-resume-toast"]')?.textContent?.trim()).toBe(
      '已从 02:30 继续播放',
    );
  });
});
