export interface HeroCandidate<T = unknown> {
  item: T;
  id: string;
  author: string;
  hasGoodCover: boolean;
  unseen: boolean;
  portrait: boolean;
  preference: number;
  pinned: boolean;
}

export interface HeroHistoryEntry {
  clipId: string;
  author: string;
}

export interface HeroRankingOptions {
  limit?: number;
  preferUnseen: boolean;
  shuffle: boolean;
  seed?: number | string;
  recent?: readonly HeroHistoryEntry[];
  historyLimit?: number;
}

interface ScoredCandidate<T> {
  candidate: HeroCandidate<T>;
  normalizedAuthor: string;
  bucketKey: string;
  baseScore: number;
  clipScore: number;
  index: number;
}

interface AuthorBucket<T> {
  bucketKey: string;
  normalizedAuthor: string;
  clips: ScoredCandidate<T>[];
  authorScore: number;
  firstIndex: number;
}

interface RecencyStat {
  lastIndex: number;
  count: number;
}

export const DEFAULT_HERO_LIMIT = 5;
export const DEFAULT_HERO_HISTORY_LIMIT = 12;
export const HERO_HISTORY_STORAGE_KEY = 'videohub:lastHero';

export function normalizeHeroAuthor(author: string): string {
  return author.trim().toLowerCase();
}

export function computeHeroBaseScore(
  candidate: Pick<HeroCandidate, 'hasGoodCover' | 'unseen' | 'portrait' | 'preference' | 'pinned'>,
  preferUnseen: boolean,
): number {
  const preference = Number.isFinite(candidate.preference) ? candidate.preference : 0;
  return (
    (candidate.hasGoodCover ? 12 : 0) +
    (preferUnseen && candidate.unseen ? 6 : 0) +
    (candidate.portrait ? 0 : 3) +
    preference +
    (candidate.pinned ? 1 : 0)
  );
}

function seededUnit(seed: number | string, key: string): number {
  let hash = 2166136261;
  const input = `${seed}\0${key}`;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 2246822507);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 3266489909);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296;
}

function clipRecentPenalty(stat: RecencyStat | undefined): number {
  if (!stat) {
    return 0;
  }
  return 4 / (stat.lastIndex + 1) + stat.count * 1.5;
}

function authorRecentPenalty(stat: RecencyStat | undefined): number {
  if (!stat) {
    return 0;
  }
  return 6 / (stat.lastIndex + 1) + stat.count * 2.5;
}

export function rankHeroClips<T>(candidates: readonly HeroCandidate<T>[], options: HeroRankingOptions): T[] {
  const limit = Math.max(0, Math.floor(options.limit ?? DEFAULT_HERO_LIMIT));
  if (limit === 0 || candidates.length === 0) {
    return [];
  }

  const historyLimit = Math.max(1, Math.floor(options.historyLimit ?? DEFAULT_HERO_HISTORY_LIMIT));
  const seed = options.seed ?? 0;
  const recent = options.shuffle ? (options.recent ?? []).slice(0, historyLimit) : [];

  const uniqueCandidates: Array<{ candidate: HeroCandidate<T>; index: number }> = [];
  const seenIds = new Set<string>();
  const clipIdToAuthor = new Map<string, string>();

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    if (!candidate.id || seenIds.has(candidate.id)) {
      continue;
    }
    seenIds.add(candidate.id);
    const normalizedAuthor = normalizeHeroAuthor(candidate.author);
    if (normalizedAuthor) {
      clipIdToAuthor.set(candidate.id, normalizedAuthor);
    }
    uniqueCandidates.push({ candidate, index });
  }

  if (uniqueCandidates.length === 0) {
    return [];
  }

  const authorStats = new Map<string, RecencyStat>();
  const clipStats = new Map<string, RecencyStat>();

  for (let index = 0; index < recent.length; index += 1) {
    const entry = recent[index];
    const clipId = entry.clipId.trim();
    const author = normalizeHeroAuthor(entry.author) || (clipId ? (clipIdToAuthor.get(clipId) ?? '') : '');
    if (author) {
      const existing = authorStats.get(author);
      if (existing) {
        existing.count += 1;
      } else {
        authorStats.set(author, { lastIndex: index, count: 1 });
      }
    }
    if (clipId) {
      const existing = clipStats.get(clipId);
      if (existing) {
        existing.count += 1;
      } else {
        clipStats.set(clipId, { lastIndex: index, count: 1 });
      }
    }
  }

  const bucketMap = new Map<string, AuthorBucket<T>>();

  for (const { candidate, index } of uniqueCandidates) {
    const normalizedAuthor = normalizeHeroAuthor(candidate.author);
    const bucketKey = normalizedAuthor ? `author:${normalizedAuthor}` : `clip:${candidate.id}`;
    const baseScore = computeHeroBaseScore(candidate, options.preferUnseen);
    const clipPenalty = options.shuffle ? clipRecentPenalty(clipStats.get(candidate.id)) : 0;
    const clipJitter = options.shuffle ? seededUnit(seed, `clip:${candidate.id}`) * 1.5 : 0;
    const scored: ScoredCandidate<T> = {
      candidate,
      normalizedAuthor,
      bucketKey,
      baseScore,
      clipScore: baseScore - clipPenalty + clipJitter,
      index,
    };

    const existingBucket = bucketMap.get(bucketKey);
    if (existingBucket) {
      existingBucket.clips.push(scored);
    } else {
      bucketMap.set(bucketKey, {
        bucketKey,
        normalizedAuthor,
        clips: [scored],
        authorScore: 0,
        firstIndex: index,
      });
    }
  }

  const buckets = Array.from(bucketMap.values());

  for (const bucket of buckets) {
    bucket.clips.sort((a, b) => {
      if (b.clipScore !== a.clipScore) {
        return b.clipScore - a.clipScore;
      }
      if (b.baseScore !== a.baseScore) {
        return b.baseScore - a.baseScore;
      }
      return a.index - b.index;
    });

    const lead = bucket.clips[0];
    if (options.shuffle) {
      const rotationPenalty = bucket.normalizedAuthor
        ? authorRecentPenalty(authorStats.get(bucket.normalizedAuthor))
        : authorRecentPenalty(clipStats.get(lead.candidate.id));
      const authorJitter = seededUnit(seed, `bucket:${bucket.bucketKey}`) * 3;
      bucket.authorScore = lead.baseScore - rotationPenalty + authorJitter;
    } else {
      bucket.authorScore = lead.baseScore;
    }
  }

  buckets.sort((a, b) => {
    if (b.authorScore !== a.authorScore) {
      return b.authorScore - a.authorScore;
    }
    if (b.clips[0].baseScore !== a.clips[0].baseScore) {
      return b.clips[0].baseScore - a.clips[0].baseScore;
    }
    return a.firstIndex - b.firstIndex;
  });

  const selected: ScoredCandidate<T>[] = [];
  for (let round = 0; selected.length < limit; round += 1) {
    let addedInRound = false;
    for (const bucket of buckets) {
      if (round < bucket.clips.length) {
        selected.push(bucket.clips[round]);
        addedInRound = true;
        if (selected.length >= limit) {
          break;
        }
      }
    }
    if (!addedInRound) {
      break;
    }
  }

  if (options.shuffle && selected.length > 1 && recent.length > 0) {
    const lastEntry = recent[0];
    const lastClipId = lastEntry.clipId.trim();
    const lastAuthor =
      normalizeHeroAuthor(lastEntry.author) || (lastClipId ? (clipIdToAuthor.get(lastClipId) ?? '') : '');
    const lead = selected[0];
    const isSameClip = Boolean(lastClipId) && lead.candidate.id === lastClipId;
    const isSameAuthor = Boolean(lastAuthor) && lead.normalizedAuthor === lastAuthor;

    if (isSameClip || isSameAuthor) {
      let replacementIndex = selected.findIndex(
        (entry, idx) =>
          idx > 0 &&
          entry.candidate.id !== lastClipId &&
          (!lastAuthor || entry.normalizedAuthor !== lastAuthor) &&
          (entry.candidate.hasGoodCover || !lead.candidate.hasGoodCover),
      );
      if (replacementIndex === -1 && isSameClip) {
        replacementIndex = selected.findIndex(
          (entry, idx) =>
            idx > 0 &&
            entry.candidate.id !== lastClipId &&
            (entry.candidate.hasGoodCover || !lead.candidate.hasGoodCover),
        );
      }
      if (replacementIndex > 0) {
        const [replacement] = selected.splice(replacementIndex, 1);
        selected.unshift(replacement);
      }
    }
  }

  return selected.map((entry) => entry.candidate.item);
}

export function parseHeroHistory(
  raw: string | null | undefined,
  maxEntries = DEFAULT_HERO_HISTORY_LIMIT,
): HeroHistoryEntry[] {
  const limit = Math.max(1, Math.floor(maxEntries));
  if (!raw) {
    return [];
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!Array.isArray(parsed)) {
        return [];
      }
      const result: HeroHistoryEntry[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object') {
          continue;
        }
        const record = item as Record<string, unknown>;
        const clipId = typeof record.clipId === 'string' ? record.clipId.trim() : '';
        if (!clipId) {
          continue;
        }
        const author = typeof record.author === 'string' ? normalizeHeroAuthor(record.author) : '';
        if (result.length > 0 && result[result.length - 1].clipId === clipId) {
          continue;
        }
        result.push({ clipId, author });
        if (result.length >= limit) {
          break;
        }
      }
      return result;
    } catch {
      return [];
    }
  }
  if (trimmed.startsWith('{')) {
    return [];
  }
  return [{ clipId: trimmed, author: '' }];
}

export function serializeHeroHistory(
  history: readonly HeroHistoryEntry[],
  maxEntries = DEFAULT_HERO_HISTORY_LIMIT,
): string {
  const limit = Math.max(1, Math.floor(maxEntries));
  const sanitized: HeroHistoryEntry[] = [];
  for (const entry of history) {
    const clipId = entry.clipId.trim();
    if (!clipId) {
      continue;
    }
    const author = normalizeHeroAuthor(entry.author);
    if (sanitized.length > 0 && sanitized[sanitized.length - 1].clipId === clipId) {
      continue;
    }
    sanitized.push({ clipId, author });
    if (sanitized.length >= limit) {
      break;
    }
  }
  return JSON.stringify(sanitized);
}

export function recordHeroHistory(
  history: readonly HeroHistoryEntry[],
  entry: HeroHistoryEntry,
  maxEntries = DEFAULT_HERO_HISTORY_LIMIT,
): HeroHistoryEntry[] {
  const limit = Math.max(1, Math.floor(maxEntries));
  const clipId = entry.clipId.trim();
  const normalizedBase: HeroHistoryEntry[] = [];

  for (const existing of history) {
    const existingClipId = existing.clipId.trim();
    if (!existingClipId) {
      continue;
    }
    const existingAuthor = normalizeHeroAuthor(existing.author);
    if (normalizedBase.length > 0 && normalizedBase[normalizedBase.length - 1].clipId === existingClipId) {
      continue;
    }
    normalizedBase.push({ clipId: existingClipId, author: existingAuthor });
    if (normalizedBase.length >= limit) {
      break;
    }
  }

  if (!clipId) {
    return normalizedBase;
  }

  const author = normalizeHeroAuthor(entry.author);
  if (normalizedBase.length > 0 && normalizedBase[0].clipId === clipId) {
    if (author && normalizedBase[0].author !== author) {
      return [{ clipId, author }, ...normalizedBase.slice(1)];
    }
    return normalizedBase;
  }

  return [{ clipId, author }, ...normalizedBase].slice(0, limit);
}

export function readHeroHistory(
  storage: Pick<Storage, 'getItem'> | null | undefined,
  key = HERO_HISTORY_STORAGE_KEY,
  maxEntries = DEFAULT_HERO_HISTORY_LIMIT,
): HeroHistoryEntry[] {
  if (!storage) {
    return [];
  }
  try {
    return parseHeroHistory(storage.getItem(key), maxEntries);
  } catch {
    return [];
  }
}

export function writeHeroHistory(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  history: readonly HeroHistoryEntry[],
  key = HERO_HISTORY_STORAGE_KEY,
  maxEntries = DEFAULT_HERO_HISTORY_LIMIT,
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, serializeHeroHistory(history, maxEntries));
  } catch {}
}
