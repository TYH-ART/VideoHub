import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum, type AssetResponseDto } from '@immich/sdk';
import { flushSync, mount, tick, unmount } from 'svelte';
import { expect, vi } from 'vitest';
import LibraryView from './LibraryView.svelte';
import Player from './Player.svelte';
import { display } from './display.svelte.ts';
import { HubModel, type AssetVideoHubMetadata, type Clip } from './model.svelte.ts';

function makeDouyinClip(
  id: string,
  title: string,
  options: { createdAt: string; videohub?: AssetVideoHubMetadata } = { createdAt: '2026-01-01T00:00:00.000Z' },
): Clip {
  const asset = factory.asset({
    id,
    type: AssetTypeEnum.Video,
    fileCreatedAt: options.createdAt,
    localDateTime: options.createdAt,
    originalPath: `/videohub/douyin/${id}.mp4`,
    originalFileName: `${id}.mp4`,
  }) as AssetResponseDto & { videohub?: AssetVideoHubMetadata };
  if (options.videohub) {
    asset.videohub = options.videohub;
  }
  return {
    id,
    source: 'douyin',
    title,
    author: '测试作者',
    tags: [],
    duration: 15,
    cover: '',
    url: '',
    asset,
  };
}

test('platform page stepping uses full filteredClips beyond pagination and cleans up on unmount', async () => {
  localStorage.clear();
  const batchSpy = vi.spyOn(display, 'batch', 'get').mockReturnValue(24);
  const nowSpy = vi.spyOn(Date, 'now');
  let now = 10_000;
  nowSpy.mockImplementation(() => {
    now += 500;
    return now;
  });

  const hub = new HubModel();
  hub.view = 'home';
  hub.source = 'douyin';

  const likedClips = Array.from({ length: 28 }, (_, index) => {
    const day = String(index + 1).padStart(2, '0');
    return makeDouyinClip(`dy-liked-${index}`, `点赞视频 ${index}`, {
      createdAt: `2026-01-${day}T00:00:00.000Z`,
      videohub: { liked: true, bookmarked: false },
    });
  });
  const unlikedClip = makeDouyinClip('dy-unliked', '未点赞视频', {
    createdAt: '2026-02-15T00:00:00.000Z',
    videohub: { liked: false, bookmarked: false },
  });
  const savedOnlyClip = makeDouyinClip('dy-saved', '仅收藏视频', {
    createdAt: '2026-02-20T00:00:00.000Z',
    videohub: { liked: false, bookmarked: true },
  });

  hub.clips = [unlikedClip, ...likedClips, savedOnlyClip];

  const main = document.createElement('main');
  main.style.height = '360px';
  main.style.width = '720px';
  main.style.overflowY = 'auto';
  main.style.position = 'relative';
  document.body.appendChild(main);

  const playerHost = document.createElement('div');
  document.body.appendChild(playerHost);

  const libraryMounted = mount(LibraryView, { target: main, props: { hub } });
  const playerMounted = mount(Player, { target: playerHost, props: { hub } });
  flushSync();

  try {
    const likedTab = [...main.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) =>
      tab.textContent?.includes('点赞'),
    )!;
    likedTab.click();
    flushSync();
    await tick();

    expect(hub.platformPool).not.toBeNull();
    expect(hub.platformPool?.length).toBe(28);
    expect(hub.platformPool?.some((clip) => clip.id === 'dy-unliked' || clip.id === 'dy-saved')).toBe(false);
    expect(main.querySelector('[data-library-clip-id="dy-liked-0"]')).toBeNull();

    const newestLiked = hub.platformPool![0];
    const secondNewestLiked = hub.platformPool![1];
    const oldestLiked = hub.platformPool![27];
    expect(newestLiked.id).toBe('dy-liked-27');
    expect(oldestLiked.id).toBe('dy-liked-0');

    hub.play(newestLiked);
    flushSync();
    await tick();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    flushSync();
    await tick();
    expect(hub.selected?.id).toBe(secondNewestLiked.id);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    flushSync();
    await tick();
    expect(hub.selected?.id).toBe(newestLiked.id);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    flushSync();
    await tick();
    expect(hub.selected?.id).toBe(oldestLiked.id);

    await vi.waitFor(() => {
      expect(main.querySelector('[data-library-clip-id="dy-liked-0"]')).not.toBeNull();
    });

    hub.playQueue([unlikedClip, savedOnlyClip]);
    flushSync();
    await tick();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    flushSync();
    await tick();
    expect(hub.selected?.id).toBe('dy-saved');

    hub.close();
    flushSync();
    await tick();

    hub.view = 'library';
    flushSync();
    await tick();
    expect(hub.platformPool).toBeNull();

    hub.view = 'home';
    hub.source = 'douyin';
    flushSync();
    await tick();
    expect(hub.platformPool?.length).toBe(30);
  } finally {
    unmount(playerMounted);
    unmount(libraryMounted);
    expect(hub.platformPool).toBeNull();
    playerHost.remove();
    main.remove();
    nowSpy.mockRestore();
    batchSpy.mockRestore();
    hub.destroy();
  }
});
