import { getAssetMediaUrl, getAssetUrl } from '#lib/utils.ts';
import type { Clip } from './model.svelte.ts';

export interface PlayerSourceMeta {
  label: string;
  badgeClass: string;
}

export interface ReleasableVideo {
  pause?: () => void;
  removeAttribute: (name: string) => void;
  load?: () => void;
}

export interface PlayerQueueState {
  isQueue: boolean;
  index: number;
  total: number;
  canPrev: boolean;
  canNext: boolean;
  prevClip: Clip | null;
  nextClip: Clip | null;
}

const SOURCE_META_MAP: Record<string, PlayerSourceMeta> = {
  bilibili: {
    label: '哔哩哔哩',
    badgeClass: 'border-pink-400/40 bg-pink-500/15 text-pink-300',
  },
  douyin: {
    label: '抖音',
    badgeClass: 'border-teal-400/45 bg-teal-400/16 text-teal-300',
  },
  youtube: {
    label: 'YouTube',
    badgeClass: 'border-rose-400/40 bg-rose-500/15 text-rose-300',
  },
  other: {
    label: '其他',
    badgeClass: 'border-white/18 bg-white/10 text-white/80',
  },
};

export function getPlayerSourceMeta(source: string): PlayerSourceMeta {
  return SOURCE_META_MAP[source] ?? SOURCE_META_MAP.other;
}

export function getSameSourceClips(clips: Clip[], current: Clip): Clip[] {
  const matched = clips.filter((item) => item.source === current.source);
  if (matched.length === 0) {
    return [current];
  }
  if (!matched.some((item) => item.id === current.id)) {
    return [current, ...matched];
  }
  return matched;
}

export function getPlayerQueueState(clips: Clip[], queue: Clip[], current: Clip): PlayerQueueState {
  if (queue.length > 0) {
    const matchedIndex = queue.findIndex((item) => item.id === current.id);
    const index = matchedIndex === -1 ? 0 : matchedIndex;
    const canPrev = matchedIndex > 0;
    const canNext = matchedIndex === -1 ? queue.length > 0 : matchedIndex + 1 < queue.length;
    return {
      isQueue: true,
      index,
      total: queue.length,
      canPrev,
      canNext,
      prevClip: canPrev ? (queue[matchedIndex - 1] ?? null) : null,
      nextClip: canNext ? (queue[matchedIndex === -1 ? 0 : matchedIndex + 1] ?? null) : null,
    };
  }

  const sameSource = getSameSourceClips(clips, current);
  const matchedIndex = sameSource.findIndex((item) => item.id === current.id);
  const index = matchedIndex === -1 ? 0 : matchedIndex;
  const total = sameSource.length;
  const canStep = total > 1;
  return {
    isQueue: false,
    index,
    total,
    canPrev: canStep,
    canNext: canStep,
    prevClip: canStep ? (sameSource[(index - 1 + total) % total] ?? null) : null,
    nextClip: canStep ? (sameSource[(index + 1) % total] ?? null) : null,
  };
}

export function getOriginalClipUrl(clip: Clip): string {
  if (clip.url) {
    return clip.url;
  }
  return (
    getAssetUrl({ asset: clip.asset, forceOriginal: true }) ??
    getAssetMediaUrl({ id: clip.asset.id, size: 'original', cacheKey: clip.asset.thumbhash })
  );
}

export function getClipResumePosition(
  clip: Clip,
  history: Record<string, { time: number; duration: number; at: number }>,
): number {
  const entry = history[clip.id] ?? (clip.asset?.id ? history[clip.asset.id] : undefined);
  if (!entry || !Number.isFinite(entry.time) || entry.time <= 0.5) {
    return 0;
  }
  const effectiveDuration =
    Number.isFinite(entry.duration) && entry.duration > 0 ? entry.duration : clip.duration;
  if (effectiveDuration > 3 && entry.time >= effectiveDuration - 1.5) {
    return 0;
  }
  return entry.time;
}

export function formatPlayerDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '00:00';
  }
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(secs)}`;
  }
  return `${pad(minutes)}:${pad(secs)}`;
}

export function mapPlayerMediaError(video: HTMLVideoElement): string {
  switch (video.error?.code) {
    case MediaError.MEDIA_ERR_NETWORK: {
      return '网络异常，无法加载原片视频';
    }
    case MediaError.MEDIA_ERR_DECODE: {
      return '视频解码失败，媒体数据可能损坏';
    }
    case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED: {
      return '原片地址不可用或当前浏览器不支持该格式';
    }
    default: {
      return '视频播放失败，请点击重试或切换下一条';
    }
  }
}

export function releasePlayerVideo(video: ReleasableVideo | null | undefined): void {
  if (!video) {
    return;
  }
  try {
    video.pause?.();
  } catch (error) {
    const _ = error;
  }
  video.removeAttribute('src');
  try {
    video.load?.();
  } catch (error) {
    const _ = error;
  }
}

export function isInNativeControlsZone(video: HTMLVideoElement | undefined, clientY: number): boolean {
  if (!video) {
    return false;
  }
  const rect = video.getBoundingClientRect();
  if (rect.height <= 0) {
    return false;
  }
  return clientY >= rect.bottom - 76 && clientY <= rect.bottom + 8;
}
