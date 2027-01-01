import { favoritesStore } from './favorites.svelte.ts';
import {
  filterFeedItems,
  getNextIndex,
  getPreloadTarget,
  getPrevIndex,
  normalizeFeedPayload,
  wrapIndex,
} from './feed.ts';
import type { FeedFilter, FeedItem, FeedLoadStatus, PlaybackErrorState } from './types.ts';

export const SWIPE_COOLDOWN_MS = 380;
export const WHEEL_COOLDOWN_MS = 460;
export const KEY_COOLDOWN_MS = 180;

export class FeedController {
  rawItems = $state<FeedItem[]>([]);
  status = $state<FeedLoadStatus>('loading');
  errorMessage = $state('');
  activeSource = $state<FeedFilter>('douyin');
  searchQuery = $state('');
  isSearchOpen = $state(false);
  currentIndex = $state(0);

  isMuted = $state(true);
  isPlaying = $state(true);
  isBuffering = $state(false);
  isScrubbing = $state(false);
  currentTime = $state(0);
  duration = $state(0);
  bufferedEnd = $state(0);
  playbackError = $state<PlaybackErrorState | null>(null);
  lastDirection = $state<'next' | 'prev'>('next');
  transitionVersion = $state(0);
  retryVersion = $state(0);

  #abortController: AbortController | null = null;
  #lastSwitchTimestamp = 0;

  filteredItems = $derived(
    filterFeedItems(this.rawItems, this.activeSource, this.searchQuery, favoritesStore.idSet),
  );

  safeIndex = $derived(wrapIndex(this.currentIndex, this.filteredItems.length));

  currentItem = $derived<FeedItem | null>(this.filteredItems[this.safeIndex] ?? null);

  nextPreloadItem = $derived<FeedItem | null>(getPreloadTarget(this.filteredItems, this.safeIndex));

  sourceCounts = $derived.by(() => {
    const counts: Record<FeedFilter, number> = {
      douyin: 0,
      all: this.rawItems.length,
      bilibili: 0,
      youtube: 0,
      aigc: 0,
      favorites: 0,
    };
    const favoriteSet = favoritesStore.idSet;
    for (const item of this.rawItems) {
      if (item.source === 'douyin' || item.source === 'bilibili' || item.source === 'youtube' || item.source === 'aigc') {
        counts[item.source] += 1;
      }
      if (favoriteSet.has(item.id)) {
        counts.favorites += 1;
      }
    }
    return counts;
  });

  async loadFeed(): Promise<void> {
    this.#abortController?.abort();
    const controller = new AbortController();
    this.#abortController = controller;

    this.status = 'loading';
    this.errorMessage = '';

    try {
      const response = await fetch('/api/feed', {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`服务器返回状态 ${response.status}`);
      }
      const payload: unknown = await response.json();
      if (controller.signal.aborted) {
        return;
      }
      this.rawItems = normalizeFeedPayload(payload);
      this.status = 'ready';
      this.currentIndex = 0;
      this.resetPlaybackState();
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        return;
      }
      this.status = 'error';
      this.errorMessage = error instanceof Error ? error.message : '加载视频列表失败';
    }
  }

  destroy(): void {
    this.#abortController?.abort();
    this.#abortController = null;
  }

  resetPlaybackState(): void {
    this.currentTime = 0;
    this.duration = 0;
    this.bufferedEnd = 0;
    this.isBuffering = false;
    this.playbackError = null;
    this.isPlaying = true;
  }

  selectSource(source: FeedFilter): void {
    if (this.activeSource === source) {
      return;
    }
    this.activeSource = source;
    this.currentIndex = 0;
    this.resetPlaybackState();
    this.transitionVersion += 1;
  }

  setSearchQuery(query: string): void {
    this.searchQuery = query;
    this.currentIndex = 0;
    this.resetPlaybackState();
  }

  clearSearch(): void {
    this.setSearchQuery('');
  }

  toggleSearch(force?: boolean): void {
    this.isSearchOpen = force ?? !this.isSearchOpen;
  }

  step(direction: 'next' | 'prev', cooldownMs = SWIPE_COOLDOWN_MS): boolean {
    if (this.isScrubbing || this.filteredItems.length <= 1) {
      return false;
    }
    const now = Date.now();
    if (now - this.#lastSwitchTimestamp < cooldownMs) {
      return false;
    }
    this.#lastSwitchTimestamp = now;
    this.lastDirection = direction;
    this.transitionVersion += 1;
    this.currentIndex =
      direction === 'next'
        ? getNextIndex(this.safeIndex, this.filteredItems.length)
        : getPrevIndex(this.safeIndex, this.filteredItems.length);
    this.resetPlaybackState();
    return true;
  }

  unmute(): void {
    this.isMuted = false;
  }

  toggleMute(): void {
    this.isMuted = !this.isMuted;
  }

  retryCurrent(): void {
    this.playbackError = null;
    this.isBuffering = true;
    this.isPlaying = true;
    this.retryVersion += 1;
  }

  setScrubbing(active: boolean): void {
    this.isScrubbing = active;
  }
}
