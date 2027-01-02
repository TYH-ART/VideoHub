import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { updateAssetMutation } from '#lib/queries/asset.query.ts';
import { executeMutation } from '#lib/queries/client.ts';
import { AssetTypeEnum, searchAssets, type AssetResponseDto, type MetadataSearchDto } from '@immich/sdk';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { display } from '../home/display.svelte.ts';
import { folderAuthor } from '../home/folder-rules.svelte.ts';
import { organizer } from '../home/organizer.svelte.ts';
import {
  DOUYIN_PATH_PREFIX,
  filterVideoHubItems,
  getNextIndex,
  getPreloadTarget,
  getPrevIndex,
  getResumeTimeFromHistory,
  isCinemaVideoHubAsset,
  mergeDouyinVideos,
  normalizeVideoHubFilter,
  readVideoHistory,
  readVideoLikes,
  wrapIndex,
  writeVideoHistoryEntry,
  writeVideoLikes,
  type PlaybackErrorState,
  type VideoHistoryEntry,
  type VideoHubFilter,
  type VideoHubItem,
  type VideoLoadStatus,
} from './videohub.ts';

export const SWIPE_COOLDOWN_MS = 380;
export const WHEEL_COOLDOWN_MS = 460;
export const KEY_COOLDOWN_MS = 180;
export const SEARCH_PAGE_SIZE = 250;
export const HISTORY_THROTTLE_MS = 2000;

export class VideoHubController {
  items = $state<VideoHubItem[]>([]);
  status = $state<VideoLoadStatus>('loading');
  errorMessage = $state('');
  activeFilter = $state<VideoHubFilter>('all');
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
  pendingFavoriteIds = $state<Record<string, boolean>>({});
  isLoadingMore = $state(false);
  paginationError = $state<string | null>(null);
  history = $state<Record<string, VideoHistoryEntry>>({});
  likedAssetIds = $state<string[]>([]);

  #abortController: AbortController | null = null;
  #lastSwitchTimestamp = 0;
  #lastRecordTimestamp = 0;
  #lastRecordedAssetId: string | null = null;
  #nextPage: number | undefined = 1;
  #nextCursor: string | undefined = undefined;
  #visitedTokens = new SvelteSet<string>();
  #localFavoriteOverrides = new SvelteMap<string, boolean>();

  likedIdSet = $derived(new Set(this.likedAssetIds));

  displayItems = $derived.by(() => {
    const result: VideoHubItem[] = [];
    for (const item of this.items) {
      if (this.#isItemHidden(item)) {
        continue;
      }
      const overrideAuthor = this.#resolveAuthorOverride(item) || folderAuthor(item.asset);
      result.push(overrideAuthor && overrideAuthor !== item.author ? { ...item, author: overrideAuthor } : item);
    }
    return result;
  });

  filteredItems = $derived(
    filterVideoHubItems(this.displayItems, this.activeFilter, this.searchQuery, this.likedIdSet),
  );

  safeIndex = $derived(wrapIndex(this.currentIndex, this.filteredItems.length));

  currentItem = $derived<VideoHubItem | null>(this.filteredItems[this.safeIndex] ?? null);

  nextPreloadItem = $derived<VideoHubItem | null>(getPreloadTarget(this.filteredItems, this.safeIndex));

  filterCounts = $derived.by(() => {
    const counts: Record<VideoHubFilter, number> = {
      all: this.displayItems.length,
      liked: 0,
      bookmarked: 0,
      favorites: 0,
    };
    for (const item of this.displayItems) {
      if (item.inLiked || this.isItemLiked(item)) {
        counts.liked += 1;
      }
      if (item.inBookmarked) {
        counts.bookmarked += 1;
      }
      if (item.isFavorite) {
        counts.favorites += 1;
      }
    }
    return counts;
  });

  #isItemHidden(item: VideoHubItem): boolean {
    if (isCinemaVideoHubAsset(item.asset) || item.assets.some((asset) => isCinemaVideoHubAsset(asset))) {
      return true;
    }
    return (
      organizer.hidden(item.asset.id) ||
      item.assets.some((asset) => organizer.hidden(asset.id)) ||
      organizer.hidden(item.douyinId)
    );
  }

  removeItem(item: VideoHubItem): { ids: string[]; previousIndex: number; remainingCount: number } {
    this.flushCurrentWatchProgress();
    const previousIndex = this.safeIndex;
    const ids = [...new Set([item.asset.id, ...item.assets.map((asset) => asset.id)])];
    const title = item.headline || item.douyinId;
    organizer.remove(ids, title ? { [item.asset.id]: title } : undefined);
    const remainingCount = this.filteredItems.length;
    this.currentIndex = remainingCount > 0 ? Math.min(previousIndex, remainingCount - 1) : 0;
    this.resetPlaybackState();
    this.transitionVersion += 1;
    return { ids, previousIndex, remainingCount };
  }

  restoreRemovedItem(ids: string[], previousIndex: number): void {
    organizer.restore(ids);
    const nextLength = this.filteredItems.length;
    this.currentIndex = nextLength > 0 ? Math.min(previousIndex, nextLength - 1) : 0;
    this.resetPlaybackState();
    this.transitionVersion += 1;
  }

  #resolveAuthorOverride(item: VideoHubItem): string {
    const primary = organizer.author(item.asset.id).trim();
    if (primary) {
      return primary;
    }
    for (const asset of item.assets) {
      const override = organizer.author(asset.id).trim();
      if (override) {
        return override;
      }
    }
    return organizer.author(item.douyinId).trim();
  }

  loadLikes(): void {
    const userId = authManager.authenticated ? authManager.user.id : null;
    this.likedAssetIds = [...readVideoLikes(userId)];
  }

  isItemLiked(item: VideoHubItem): boolean {
    return item.assets.some((asset) => this.likedIdSet.has(asset.id));
  }

  toggleLike(item: VideoHubItem): void {
    const userId = authManager.authenticated ? authManager.user.id : null;
    if (!userId) {
      return;
    }
    const nextLikes = readVideoLikes(userId);
    const currentlyLiked = item.assets.some((asset) => nextLikes.has(asset.id));
    if (currentlyLiked) {
      for (const asset of item.assets) {
        nextLikes.delete(asset.id);
      }
    } else {
      nextLikes.add(item.asset.id);
    }
    this.likedAssetIds = [...writeVideoLikes(userId, nextLikes)];
  }

  loadHistory(): void {
    const userId = authManager.authenticated ? authManager.user.id : null;
    this.history = readVideoHistory(userId);
  }

  getResumeTime(item: VideoHubItem): number {
    return getResumeTimeFromHistory(this.history, item);
  }

  recordWatchProgress(item: VideoHubItem | null | undefined, time: number, duration: number, force = false): void {
    if (display.pauseHistory) return;
    if (!item) {
      return;
    }
    const userId = authManager.authenticated ? authManager.user.id : null;
    if (!userId) {
      return;
    }
    const safeTime = Number.isFinite(time) && time >= 0 ? time : 0;
    const safeDuration = Number.isFinite(duration) && duration >= 0 ? duration : 0;
    const hasExisting = Boolean(this.history[item.asset.id]);
    if (safeTime <= 0.5 && !hasExisting) {
      return;
    }
    const now = Date.now();
    if (
      !force &&
      this.#lastRecordedAssetId === item.asset.id &&
      now - this.#lastRecordTimestamp < HISTORY_THROTTLE_MS
    ) {
      return;
    }
    this.#lastRecordTimestamp = now;
    this.#lastRecordedAssetId = item.asset.id;
    this.history = writeVideoHistoryEntry(userId, item.asset.id, safeTime, safeDuration, now);
  }

  flushCurrentWatchProgress(): void {
    this.recordWatchProgress(this.currentItem, this.currentTime, this.duration, true);
  }

  async loadFeed(): Promise<void> {
    this.flushCurrentWatchProgress();
    this.loadHistory();
    this.loadLikes();
    this.#abortController?.abort();
    const controller = new AbortController();
    this.#abortController = controller;

    this.status = 'loading';
    this.errorMessage = '';
    this.paginationError = null;
    this.isLoadingMore = false;
    this.#nextPage = 1;
    this.#nextCursor = undefined;
    this.#visitedTokens.clear();

    await this.#fetchPages(controller, false);
  }

  async retryLoadMore(): Promise<void> {
    if (this.isLoadingMore || (!this.#nextCursor && this.#nextPage === undefined)) {
      return;
    }
    this.#abortController?.abort();
    const controller = new AbortController();
    this.#abortController = controller;

    this.paginationError = null;
    await this.#fetchPages(controller, true);
  }

  async #fetchPages(controller: AbortController, isResume: boolean): Promise<void> {
    const currentUserId = authManager.authenticated ? authManager.user.id : null;
    if (isResume || this.status === 'ready') {
      this.isLoadingMore = true;
    }

    try {
      while (true) {
        const dto: MetadataSearchDto = this.#nextCursor
          ? {
              cursor: this.#nextCursor,
              withExif: true,
              size: SEARCH_PAGE_SIZE,
            }
          : {
              type: AssetTypeEnum.Video,
              withExif: true,
              originalPath: DOUYIN_PATH_PREFIX,
              size: SEARCH_PAGE_SIZE,
              page: this.#nextPage,
            };
        const response = await searchAssets({ metadataSearchDto: dto }, { signal: controller.signal });
        if (controller.signal.aborted) {
          return;
        }

        const activeDouyinId = this.currentItem?.douyinId ?? null;
        const merged = mergeDouyinVideos(
          this.items,
          response.assets.items,
          currentUserId,
          this.#localFavoriteOverrides,
        );
        this.items = merged;

        if (this.status !== 'ready' && merged.length > 0) {
          this.status = 'ready';
          this.currentIndex = 0;
          this.resetPlaybackState();
        } else if (this.status === 'ready' && activeDouyinId) {
          const matchedIndex = this.filteredItems.findIndex((item) => item.douyinId === activeDouyinId);
          if (matchedIndex !== -1 && matchedIndex !== this.safeIndex) {
            this.currentIndex = matchedIndex;
          }
        }

        if (response.assets.nextCursor) {
          const token = `c:${response.assets.nextCursor}`;
          if (this.#visitedTokens.has(token)) {
            this.#nextCursor = undefined;
            this.#nextPage = undefined;
            break;
          }
          this.#visitedTokens.add(token);
          this.#nextCursor = response.assets.nextCursor;
          this.#nextPage = undefined;
          if (this.status === 'ready') {
            this.isLoadingMore = true;
          }
          continue;
        }

        if (response.assets.nextPage) {
          const nextPage = Number(response.assets.nextPage);
          const token = `p:${response.assets.nextPage}`;
          if (!Number.isSafeInteger(nextPage) || nextPage <= (this.#nextPage ?? 0) || this.#visitedTokens.has(token)) {
            this.#nextCursor = undefined;
            this.#nextPage = undefined;
            break;
          }
          this.#visitedTokens.add(token);
          this.#nextPage = nextPage;
          this.#nextCursor = undefined;
          if (this.status === 'ready') {
            this.isLoadingMore = true;
          }
          continue;
        }

        this.#nextCursor = undefined;
        this.#nextPage = undefined;
        break;
      }

      if (this.status !== 'ready') {
        this.status = 'ready';
        this.currentIndex = 0;
        this.resetPlaybackState();
      }
      this.isLoadingMore = false;
      this.paginationError = null;
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        return;
      }
      const message = error instanceof Error ? error.message : '加载视频列表失败';
      this.isLoadingMore = false;
      if (this.status === 'ready' && this.items.length > 0) {
        this.paginationError = message;
        return;
      }
      this.status = 'error';
      this.errorMessage = message;
    }
  }

  destroy(): void {
    this.flushCurrentWatchProgress();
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

  selectFilter(filter: VideoHubFilter): void {
    const normalized = normalizeVideoHubFilter(filter);
    if (this.activeFilter === normalized) {
      return;
    }
    this.flushCurrentWatchProgress();
    this.activeFilter = normalized;
    this.currentIndex = 0;
    this.resetPlaybackState();
    this.transitionVersion += 1;
  }

  setSearchQuery(query: string): void {
    this.flushCurrentWatchProgress();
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
    this.flushCurrentWatchProgress();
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

  isPendingFavorite(douyinId: string): boolean {
    return Boolean(this.pendingFavoriteIds[douyinId]);
  }

  syncAssetUpdate(updated: AssetResponseDto): void {
    this.#localFavoriteOverrides.set(updated.id, updated.isFavorite);
    this.items = this.items.map((item) => {
      const hasAsset = item.assets.some((asset) => asset.id === updated.id);
      if (!hasAsset) {
        return item;
      }
      const nextAssets = item.assets.map((asset) => (asset.id === updated.id ? { ...asset, ...updated } : asset));
      const nextAsset = item.asset.id === updated.id ? { ...item.asset, ...updated } : item.asset;
      return {
        ...item,
        asset: nextAsset,
        assets: nextAssets,
        isFavorite: nextAssets.some((asset) => asset.isFavorite),
      };
    });
  }

  async toggleFavorite(item: VideoHubItem): Promise<void> {
    if (this.pendingFavoriteIds[item.douyinId]) {
      return;
    }

    const previousFavorite = item.isFavorite;
    const nextFavorite = !previousFavorite;
    const favoritedCopies = item.assets.filter((asset) => asset.isFavorite);
    let targets: AssetResponseDto[];
    if (nextFavorite) {
      targets = [item.asset];
    } else if (favoritedCopies.length > 0) {
      targets = favoritedCopies;
    } else {
      targets = [item.asset];
    }

    const originalFavorites = new Map<string, boolean>(targets.map((target) => [target.id, target.isFavorite]));

    this.pendingFavoriteIds = { ...this.pendingFavoriteIds, [item.douyinId]: true };

    try {
      for (let index = 0; index < targets.length; index++) {
        const target = targets[index];
        const isLast = index === targets.length - 1;
        this.#setAssetFavorite(item.douyinId, target.id, nextFavorite);
        let failed = false;
        await executeMutation(
          () =>
            updateAssetMutation({
              success: isLast ? { toast: nextFavorite ? 'added_to_favorites' : 'removed_from_favorites' } : undefined,
              error: { toast: 'errors.unable_to_add_remove_favorites', values: { favorite: previousFavorite } },
            }),
          [{ id: target.id, updateAssetDto: { isFavorite: nextFavorite } }],
          {
            onSuccess: (updated) => {
              this.syncAssetUpdate(updated);
            },
            onError: () => {
              failed = true;
            },
          },
        );
        if (failed) {
          this.#setAssetFavorite(item.douyinId, target.id, originalFavorites.get(target.id) ?? previousFavorite);
          break;
        }
      }
    } finally {
      const nextPending = { ...this.pendingFavoriteIds };
      delete nextPending[item.douyinId];
      this.pendingFavoriteIds = nextPending;
    }
  }

  #setAssetFavorite(douyinId: string, assetId: string, isFavorite: boolean): void {
    this.#localFavoriteOverrides.set(assetId, isFavorite);
    this.items = this.items.map((entry) => {
      if (entry.douyinId !== douyinId) {
        return entry;
      }
      const nextAssets = entry.assets.map((asset) => (asset.id === assetId ? { ...asset, isFavorite } : asset));
      const nextAsset = entry.asset.id === assetId ? { ...entry.asset, isFavorite } : entry.asset;
      return {
        ...entry,
        isFavorite: nextAssets.some((asset) => asset.isFavorite),
        asset: nextAsset,
        assets: nextAssets,
      };
    });
  }
}
