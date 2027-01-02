import { normalizeSearchString } from '#lib/utils/string-utils.ts';
import type { AssetResponseDto } from '@immich/sdk';
import { isClipSaved } from './library-helpers.ts';
import type { Clip, HubModel, WatchHistoryEntry } from './model.svelte.ts';

export type CinemaCategory = 'movie' | 'series';
export type CinemaTab = 'all' | CinemaCategory;
export type CinemaSort = 'recent-added' | 'recent-watched' | 'title-asc' | 'duration-desc' | 'local-preference';
export type CinemaLocalFilter = 'all' | 'saved' | 'liked' | 'super' | 'unwatched';
export type OrganizerAction = 'author' | 'remove' | 'album';
export type DisplayAvatarMode = 'images' | 'all' | 'none';

export interface VideoHubSlide {
  image: string;
  video?: string;
}

export interface VideoHubAssetMeta {
  liked: boolean;
  bookmarked: boolean;
  path: string;
  likes: number | null;
  collects: number | null;
  published: string;
  link: string;
  hasCover: boolean;
  width: number;
  height: number;
  caption: string;
  kind: string;
  slides: VideoHubSlide[];
  soundtrack?: string;
}

export interface CinemaOrganizer {
  hidden: (id: string) => boolean;
  author: (id: string) => string;
  open: (clips: Clip[], action: OrganizerAction) => void;
}

export interface CinemaDisplay {
  density: number;
  date: boolean;
  author: boolean;
  duration: boolean;
  progress: boolean;
  batch: number;
  avatarMode?: DisplayAvatarMode;
  columns: (base: number) => number;
  published: (clip: Clip) => string;
}

export interface CinemaArtwork {
  avatar: (name: string) => string;
  cover: (id: string) => string;
  editAvatar: (name: string) => void;
  captureCover: (id: string, source: HTMLVideoElement | HTMLImageElement | null | undefined) => Promise<boolean>;
  clearAvatar: (name: string) => void;
  clearCover: (id: string) => void;
}

export interface CinemaEpisode {
  clip: Clip;
  season: number;
  episode: number | null;
  codeLabel: string;
  title: string;
  duration: number;
  addedAt: number;
  fileName: string;
  caption: string;
  cover: string;
  hasCover: boolean;
}

export interface CinemaSeason {
  season: number;
  label: string;
  episodes: CinemaEpisode[];
}

export interface CinemaSeries {
  id: string;
  category: 'series';
  title: string;
  author: string;
  folderKey: string;
  cover: string;
  hasCover: boolean;
  hasCustomCover: boolean;
  seasons: CinemaSeason[];
  orderedClips: Clip[];
  episodeCount: number;
  seasonCount: number;
  totalDuration: number;
  addedAt: number;
  published: string;
  caption: string;
  tags: string[];
}

export interface CinemaSingleItem {
  id: string;
  category: 'movie';
  clip: Clip;
  title: string;
  author: string;
  cover: string;
  hasCover: boolean;
  hasCustomCover: boolean;
  duration: number;
  addedAt: number;
  published: string;
  caption: string;
  tags: string[];
  link: string;
  likes: number | null;
  collects: number | null;
  importedLiked: boolean;
  importedBookmarked: boolean;
}

export type CinemaEntry =
  | { kind: 'single'; item: CinemaSingleItem }
  | { kind: 'series'; series: CinemaSeries };

export interface CinemaContinueItem {
  id: string;
  entry: CinemaEntry;
  activeClip: Clip;
  queueClips: Clip[];
  subtitle: string;
  progressPercent: number;
  remainingSeconds: number;
  watchedAt: number;
}

export interface CinemaLibrary {
  movies: CinemaSingleItem[];
  series: CinemaSeries[];
  allEntries: CinemaEntry[];
  continueWatching: CinemaContinueItem[];
  recentlyAdded: CinemaEntry[];
}

interface CinemaHubBridge {
  saved?: (clip: Clip) => boolean;
  setSaved?: (clip: Clip, value: boolean) => Promise<void> | void;
}

const organizerModules = import.meta.glob<{ organizer?: CinemaOrganizer }>('./organizer.svelte.ts', {
  eager: true,
});
const displayModules = import.meta.glob<{ display?: CinemaDisplay }>('./display.svelte.ts', {
  eager: true,
});
const artworkModules = import.meta.glob<{ artwork?: CinemaArtwork }>('./artwork.svelte.ts', {
  eager: true,
});

const DEFAULT_ORGANIZER: CinemaOrganizer = {
  hidden: () => false,
  author: () => '',
  open: () => {},
};

const DEFAULT_DISPLAY: CinemaDisplay = {
  density: 1.5,
  date: true,
  author: true,
  duration: true,
  progress: true,
  batch: 72,
  avatarMode: 'images',
  columns: (base: number) => Math.max(1, Math.round(base * 1.5)),
  published: (clip: Clip) => getRealPublishedText(clip),
};

const DEFAULT_ARTWORK: CinemaArtwork = {
  avatar: () => '',
  cover: () => '',
  editAvatar: () => {},
  captureCover: () => Promise.resolve(false),
  clearAvatar: () => {},
  clearCover: () => {},
};

let testOrganizerOverride: CinemaOrganizer | null = null;
let testDisplayOverride: CinemaDisplay | null = null;
let testArtworkOverride: CinemaArtwork | null = null;

export function setCinemaTestAdapters(adapters: {
  organizer?: CinemaOrganizer | null;
  display?: CinemaDisplay | null;
  artwork?: CinemaArtwork | null;
}): void {
  if ('organizer' in adapters) {
    testOrganizerOverride = adapters.organizer ?? null;
  }
  if ('display' in adapters) {
    testDisplayOverride = adapters.display ?? null;
  }
  if ('artwork' in adapters) {
    testArtworkOverride = adapters.artwork ?? null;
  }
}

export function getCinemaOrganizer(): CinemaOrganizer {
  if (testOrganizerOverride) {
    return testOrganizerOverride;
  }
  const mod = Object.values(organizerModules)[0];
  return mod?.organizer ?? DEFAULT_ORGANIZER;
}

export function hasSharedOrganizer(): boolean {
  if (testOrganizerOverride) {
    return true;
  }
  const mod = Object.values(organizerModules)[0];
  return Boolean(mod?.organizer);
}

export function getCinemaDisplay(): CinemaDisplay {
  if (testDisplayOverride) {
    return testDisplayOverride;
  }
  const mod = Object.values(displayModules)[0];
  return mod?.display ?? DEFAULT_DISPLAY;
}

export function getCinemaArtwork(): CinemaArtwork {
  if (testArtworkOverride) {
    return testArtworkOverride;
  }
  const mod = Object.values(artworkModules)[0];
  return mod?.artwork ?? DEFAULT_ARTWORK;
}

export function hasSharedArtwork(): boolean {
  if (testArtworkOverride) {
    return true;
  }
  const mod = Object.values(artworkModules)[0];
  return Boolean(mod?.artwork);
}

export function getHubCinemaClips(hub: HubModel): Clip[] {
  return hub.cinemaClips;
}

const DURATION_HMS_PATTERN = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/;
const SEASON_FOLDER_PATTERN = /^(?:season\s*0*(\d{1,3})|s0*(\d{1,3})|第\s*([0-9一二三四五六七八九十百零两]+)\s*[季部])$/i;
const SXXEXX_PATTERN = /S0*(\d{1,3})\s*[._-]?\s*E0*(\d{1,4})/i;
const X_EPISODE_PATTERN = /(?:^|[\s._\-\[\(])(\d{1,2})x0*(\d{1,4})(?=$|[\s._\-\]\)])/i;
const ZH_SEASON_PATTERN = /第\s*([0-9一二三四五六七八九十百零两]+)\s*[季部]/i;
const ZH_EPISODE_PATTERN = /第\s*([0-9一二三四五六七八九十百零两]+)\s*[集话話回期]/i;
const EN_EPISODE_PATTERN = /(?:^|[\s._\-\[\(（【])(?:EP|E)\s*0*(\d{1,4})(?=$|[\s._\-\]\)）】])/i;
const BARE_EPISODE_PATTERN = /(?:^|[\s._\-\[\(（【])(\d{1,3})(?=$|[\s._\-\]\)）】])/g;

const GENERIC_SERIES_CONTAINERS = new Set([
  'videohub',
  'cinema',
  'series',
  'tv',
  'tvshows',
  'shows',
  'drama',
  'anime',
  'media',
  'videos',
  'library',
  '剧集',
  '电视剧',
  '连续剧',
  '动漫',
  '番剧',
  '影视',
  '电影',
]);

const EXCLUDED_BARE_NUMBERS = new Set([264, 265, 360, 480, 720, 1080, 1440, 2160]);

const ZH_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

const POSTER_PALETTES = [
  {
    bg: 'from-zinc-800 via-zinc-900 to-[#060608]',
    glow: 'bg-white/10',
    accent: 'text-zinc-300',
    rule: 'bg-white/35',
  },
  {
    bg: 'from-neutral-800 via-neutral-950 to-[#050506]',
    glow: 'bg-zinc-200/10',
    accent: 'text-zinc-200',
    rule: 'bg-zinc-300/40',
  },
  {
    bg: 'from-stone-800 via-zinc-950 to-[#060607]',
    glow: 'bg-white/8',
    accent: 'text-stone-300',
    rule: 'bg-stone-300/35',
  },
  {
    bg: 'from-[#1f2024] via-[#101114] to-[#050507]',
    glow: 'bg-zinc-100/10',
    accent: 'text-zinc-300',
    rule: 'bg-white/30',
  },
] as const;

export function getAssetVideoHubMeta(asset: AssetResponseDto | null | undefined): Partial<VideoHubAssetMeta> | null {
  if (!asset || typeof asset !== 'object') {
    return null;
  }
  const raw = (asset as AssetResponseDto & { videohub?: unknown }).videohub;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  return raw as Partial<VideoHubAssetMeta>;
}

export function getLocalPreference(hub: HubModel, clip: Clip): number {
  return hub.preference(clip);
}

export function getLocalSaved(hub: HubModel, clip: Clip): boolean {
  const bridge = hub as unknown as CinemaHubBridge;
  if (typeof bridge.saved === 'function') {
    return Boolean(bridge.saved(clip));
  }
  return Boolean(clip.asset?.isFavorite);
}

export async function setLocalPreference(hub: HubModel, clip: Clip, level: number): Promise<void> {
  await Promise.resolve(hub.setPreference(clip, level));
}

export async function setLocalSaved(hub: HubModel, clip: Clip, value: boolean): Promise<void> {
  const bridge = hub as unknown as CinemaHubBridge;
  if (typeof bridge.setSaved === 'function') {
    await Promise.resolve(bridge.setSaved(clip, value));
    return;
  }
  const currentPref = hub.preference(clip);
  if (value && currentPref === 0) {
    await Promise.resolve(hub.setPreference(clip, 1));
  } else if (!value && currentPref > 0) {
    await Promise.resolve(hub.setPreference(clip, 0));
  }
}

export function hasClipCover(clip: Clip): boolean {
  const meta = getAssetVideoHubMeta(clip.asset);
  if (typeof meta?.hasCover === 'boolean' && !meta.hasCover) {
    return false;
  }
  return Boolean(clip.cover && clip.cover.trim().length > 0);
}

export function resolveClipCover(
  clip: Clip,
  artwork = getCinemaArtwork(),
): { cover: string; hasCover: boolean; hasCustomCover: boolean } {
  const custom = artwork.cover(clip.id).trim();
  if (custom) {
    return { cover: custom, hasCover: true, hasCustomCover: true };
  }
  const valid = hasClipCover(clip);
  return { cover: valid ? clip.cover : '', hasCover: valid, hasCustomCover: false };
}

export function getClipDurationSeconds(clip: Clip): number {
  if (Number.isFinite(clip.duration) && clip.duration > 0) {
    return clip.duration;
  }
  const raw: unknown = clip.asset?.duration;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw / 1000 : 0;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return 0;
    }
    const hmsMatch = DURATION_HMS_PATTERN.exec(trimmed);
    if (hmsMatch) {
      const hours = Number.parseInt(hmsMatch[1], 10);
      const minutes = Number.parseInt(hmsMatch[2], 10);
      const seconds = Number.parseFloat(hmsMatch[3]);
      const total = hours * 3600 + minutes * 60 + seconds;
      return Number.isFinite(total) && total > 0 ? total : 0;
    }
    const parsed = Number.parseFloat(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed / 1000 : 0;
  }
  return 0;
}

export function classifyCinemaClip(clip: Clip): CinemaCategory | null {
  const meta = getAssetVideoHubMeta(clip.asset);
  const kind = typeof meta?.kind === 'string' ? meta.kind.trim() : '';
  if (kind === 'movie') {
    return 'movie';
  }
  if (kind === 'series') {
    return 'series';
  }
  return null;
}

export function getCinemaCategoryLabel(category: CinemaCategory): string {
  return category === 'movie' ? '电影' : '剧集';
}

export function getRealPublishedText(clip: Clip): string {
  const meta = getAssetVideoHubMeta(clip.asset);
  return typeof meta?.published === 'string' ? meta.published.trim() : '';
}

export function getEffectiveClipAuthor(clip: Clip, organizer = getCinemaOrganizer()): string {
  const override = organizer.author(clip.id).trim();
  return override || clip.author.trim();
}

export function getCinemaTimestamp(clip: Clip): number {
  const meta = getAssetVideoHubMeta(clip.asset);
  const candidates = [
    typeof meta?.published === 'string' ? meta.published : '',
    clip.asset?.exifInfo?.dateTimeOriginal ?? '',
    clip.asset?.fileCreatedAt ?? '',
    clip.asset?.createdAt ?? '',
  ];
  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 0;
}

export function getPublishedYear(published: string): string {
  const raw = published.trim();
  if (!raw) {
    return '';
  }
  const yearMatch = /^(\d{4})/.exec(raw);
  if (yearMatch) {
    return yearMatch[1];
  }
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) {
    return '';
  }
  return String(new Date(parsed).getUTCFullYear());
}

export function formatCinemaDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '';
  }
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(secs)}`;
  }
  return `${pad(minutes)}:${pad(secs)}`;
}

export function formatCinemaDurationWords(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '';
  }
  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 60) {
    return `${Math.max(1, totalMinutes)} 分钟`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours} 小时 ${mins} 分钟` : `${hours} 小时`;
}

export function getSafeExternalLink(rawLink: string | null | undefined): string {
  const trimmed = (rawLink ?? '').trim();
  if (!trimmed) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return '';
  } catch {
    return '';
  }
}

export function getPosterPalette(title: string) {
  let hash = 0;
  for (let index = 0; index < title.length; index++) {
    hash = (hash * 33 + (title.codePointAt(index) ?? 0)) % 9973;
  }
  return POSTER_PALETTES[Math.abs(hash) % POSTER_PALETTES.length];
}

function parseChineseOrArabicNumber(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) {
    return null;
  }
  if (/^\d+$/.test(cleaned)) {
    const parsed = Number.parseInt(cleaned, 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }

  let total = 0;
  let current = 0;
  for (const char of cleaned) {
    if (char === '十') {
      total += current === 0 ? 10 : current * 10;
      current = 0;
    } else if (char === '百') {
      total += current === 0 ? 100 : current * 100;
      current = 0;
    } else if (Object.prototype.hasOwnProperty.call(ZH_DIGITS, char)) {
      current = ZH_DIGITS[char];
    } else {
      return null;
    }
  }
  return total + current;
}

function stripExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.');
  return dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;
}

function getNormalizedPathSegments(clip: Clip): string[] {
  const meta = getAssetVideoHubMeta(clip.asset);
  const rawPath = (typeof meta?.path === 'string' && meta.path.trim() ? meta.path : clip.asset?.originalPath) ?? '';
  return rawPath
    .replaceAll('\\', '/')
    .split('/')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

function extractSeasonFromSegment(segment: string): number | null {
  const match = SEASON_FOLDER_PATTERN.exec(segment.trim());
  if (!match) {
    return null;
  }
  if (match[1]) {
    return Number.parseInt(match[1], 10);
  }
  if (match[2]) {
    return Number.parseInt(match[2], 10);
  }
  if (match[3]) {
    return parseChineseOrArabicNumber(match[3]);
  }
  return null;
}

function cleanDerivedSeriesTitle(raw: string): string {
  return raw
    .replaceAll(/[._]+/g, ' ')
    .replace(/[\s\-–—]+$/g, '')
    .replace(/^[\s\-–—]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function parseEpisodeFromText(text: string): {
  season: number | null;
  episode: number | null;
  prefix: string;
} {
  const sxxMatch = SXXEXX_PATTERN.exec(text);
  if (sxxMatch) {
    return {
      season: Number.parseInt(sxxMatch[1], 10),
      episode: Number.parseInt(sxxMatch[2], 10),
      prefix: cleanDerivedSeriesTitle(text.slice(0, sxxMatch.index)),
    };
  }

  const xMatch = X_EPISODE_PATTERN.exec(text);
  if (xMatch) {
    return {
      season: Number.parseInt(xMatch[1], 10),
      episode: Number.parseInt(xMatch[2], 10),
      prefix: cleanDerivedSeriesTitle(text.slice(0, xMatch.index)),
    };
  }

  const zhSeasonMatch = ZH_SEASON_PATTERN.exec(text);
  const zhEpisodeMatch = ZH_EPISODE_PATTERN.exec(text);
  if (zhEpisodeMatch) {
    const season = zhSeasonMatch ? parseChineseOrArabicNumber(zhSeasonMatch[1]) : null;
    const episode = parseChineseOrArabicNumber(zhEpisodeMatch[1]);
    const cutIndex =
      zhSeasonMatch && zhSeasonMatch.index < zhEpisodeMatch.index ? zhSeasonMatch.index : zhEpisodeMatch.index;
    return {
      season,
      episode,
      prefix: cleanDerivedSeriesTitle(text.slice(0, cutIndex)),
    };
  }

  const enEpisodeMatch = EN_EPISODE_PATTERN.exec(text);
  if (enEpisodeMatch) {
    return {
      season: zhSeasonMatch ? parseChineseOrArabicNumber(zhSeasonMatch[1]) : null,
      episode: Number.parseInt(enEpisodeMatch[1], 10),
      prefix: cleanDerivedSeriesTitle(text.slice(0, enEpisodeMatch.index)),
    };
  }

  const bareMatches = [...text.matchAll(BARE_EPISODE_PATTERN)];
  for (let index = bareMatches.length - 1; index >= 0; index--) {
    const match = bareMatches[index];
    const num = Number.parseInt(match[1], 10);
    if (!Number.isSafeInteger(num) || num <= 0 || EXCLUDED_BARE_NUMBERS.has(num)) {
      continue;
    }
    return {
      season: zhSeasonMatch ? parseChineseOrArabicNumber(zhSeasonMatch[1]) : null,
      episode: num,
      prefix: cleanDerivedSeriesTitle(text.slice(0, match.index ?? 0)),
    };
  }

  return {
    season: zhSeasonMatch ? parseChineseOrArabicNumber(zhSeasonMatch[1]) : null,
    episode: null,
    prefix: '',
  };
}

export function formatEpisodeCode(season: number, episode: number | null): string {
  const s = `S${String(Math.max(1, season)).padStart(2, '0')}`;
  if (episode === null) {
    return s;
  }
  return `${s}E${String(Math.max(0, episode)).padStart(2, '0')}`;
}

export function parseSeriesPlacement(clip: Clip): {
  folderKey: string;
  seriesTitle: string;
  season: number;
  episode: number | null;
  episodeTitle: string;
  fileName: string;
} {
  const segments = getNormalizedPathSegments(clip);
  const lastSegment = segments.at(-1) ?? '';
  const fileName = lastSegment || clip.asset?.originalFileName || clip.title || clip.id;
  const fileStem = stripExtension(fileName);
  const dirSegments = segments.slice(0, -1);

  let folderSeason: number | null = null;
  let seriesDirs = dirSegments;

  const lastDir = dirSegments.at(-1);
  if (lastDir) {
    const parsedFolderSeason = extractSeasonFromSegment(lastDir);
    if (parsedFolderSeason !== null) {
      folderSeason = parsedFolderSeason;
      seriesDirs = dirSegments.slice(0, -1);
    }
  }

  const fromStem = parseEpisodeFromText(fileStem);
  const fromTitle = fromStem.episode !== null ? fromStem : parseEpisodeFromText(clip.title);
  const parsed = fromStem.episode !== null ? fromStem : fromTitle;

  const season = parsed.season ?? folderSeason ?? 1;
  const episode = parsed.episode;

  const candidateDirName = seriesDirs.at(-1) ?? '';
  const isGenericDir = !candidateDirName || GENERIC_SERIES_CONTAINERS.has(candidateDirName.toLowerCase());

  let seriesTitle = '';
  let folderKey = '';

  if (!isGenericDir) {
    seriesTitle = candidateDirName;
    folderKey = seriesDirs.map((segment) => segment.toLowerCase()).join('/');
  } else {
    seriesTitle = parsed.prefix || cleanDerivedSeriesTitle(clip.title) || cleanDerivedSeriesTitle(fileStem) || '未命名剧集';
    const rootKey = seriesDirs.map((segment) => segment.toLowerCase()).join('/');
    folderKey = `${rootKey}::${normalizeSearchString(seriesTitle)}`;
  }

  const episodeTitle =
    clip.title.trim() ||
    cleanDerivedSeriesTitle(fileStem) ||
    (episode !== null ? `第 ${episode} 集` : fileName);

  return {
    folderKey,
    seriesTitle,
    season: Math.max(1, season),
    episode,
    episodeTitle,
    fileName,
  };
}

export function getHistoryProgressForClip(
  clip: Clip,
  history: Record<string, WatchHistoryEntry>,
): {
  entry: WatchHistoryEntry | null;
  totalDuration: number;
  progressPercent: number;
  remainingSeconds: number;
  isCompleted: boolean;
} {
  const entry = history[clip.id] ?? (clip.asset?.id ? history[clip.asset.id] : undefined) ?? null;
  const clipDuration = getClipDurationSeconds(clip);
  if (!entry) {
    return {
      entry: null,
      totalDuration: clipDuration,
      progressPercent: 0,
      remainingSeconds: clipDuration,
      isCompleted: false,
    };
  }
  const totalDuration = entry.duration > 0 ? entry.duration : clipDuration;
  const watchedTime = Math.max(0, entry.time);
  if (totalDuration <= 0) {
    return {
      entry,
      totalDuration: 0,
      progressPercent: 0,
      remainingSeconds: 0,
      isCompleted: false,
    };
  }
  const ratio = Math.min(1, Math.max(0, watchedTime / totalDuration));
  const remainingSeconds = Math.max(0, totalDuration - watchedTime);
  const isCompleted = ratio >= 0.95 || (totalDuration > 10 && remainingSeconds <= 5);
  return {
    entry,
    totalDuration,
    progressPercent: Math.round(ratio * 100),
    remainingSeconds,
    isCompleted,
  };
}

export function getSeriesWatchSummary(
  series: CinemaSeries,
  history: Record<string, WatchHistoryEntry>,
): {
  watchedEpisodes: number;
  totalEpisodes: number;
  activeEpisodeIndex: number;
  activeEpisode: CinemaEpisode | null;
  progressPercent: number;
  remainingSeconds: number;
  lastWatchedAt: number;
  hasContinue: boolean;
} {
  const totalEpisodes = series.orderedClips.length;
  if (totalEpisodes === 0) {
    return {
      watchedEpisodes: 0,
      totalEpisodes: 0,
      activeEpisodeIndex: 0,
      activeEpisode: null,
      progressPercent: 0,
      remainingSeconds: 0,
      lastWatchedAt: 0,
      hasContinue: false,
    };
  }

  const allEpisodes = series.seasons.flatMap((season) => season.episodes);
  let watchedEpisodes = 0;
  let latestIndex = -1;
  let latestAt = 0;

  for (let index = 0; index < allEpisodes.length; index++) {
    const ep = allEpisodes[index];
    const progress = getHistoryProgressForClip(ep.clip, history);
    if (progress.isCompleted) {
      watchedEpisodes += 1;
    }
    if (progress.entry && progress.entry.at > latestAt) {
      latestAt = progress.entry.at;
      latestIndex = index;
    }
  }

  if (latestIndex === -1) {
    return {
      watchedEpisodes,
      totalEpisodes,
      activeEpisodeIndex: 0,
      activeEpisode: allEpisodes[0],
      progressPercent: 0,
      remainingSeconds: allEpisodes[0].duration,
      lastWatchedAt: 0,
      hasContinue: false,
    };
  }

  const latestEp = allEpisodes[latestIndex];
  const latestProgress = getHistoryProgressForClip(latestEp.clip, history);

  if (!latestProgress.isCompleted && latestProgress.entry && latestProgress.entry.time > 0.5) {
    return {
      watchedEpisodes,
      totalEpisodes,
      activeEpisodeIndex: latestIndex,
      activeEpisode: latestEp,
      progressPercent: Math.max(4, latestProgress.progressPercent),
      remainingSeconds: latestProgress.remainingSeconds,
      lastWatchedAt: latestAt,
      hasContinue: true,
    };
  }

  if (latestProgress.isCompleted && latestIndex + 1 < allEpisodes.length) {
    const nextEp = allEpisodes[latestIndex + 1];
    return {
      watchedEpisodes,
      totalEpisodes,
      activeEpisodeIndex: latestIndex + 1,
      activeEpisode: nextEp,
      progressPercent: 0,
      remainingSeconds: nextEp.duration,
      lastWatchedAt: latestAt,
      hasContinue: true,
    };
  }

  return {
    watchedEpisodes,
    totalEpisodes,
    activeEpisodeIndex: 0,
    activeEpisode: allEpisodes[0],
    progressPercent: 100,
    remainingSeconds: 0,
    lastWatchedAt: latestAt,
    hasContinue: false,
  };
}

export function buildCinemaLibrary(
  clips: Clip[],
  history: Record<string, WatchHistoryEntry>,
  options?: {
    organizer?: CinemaOrganizer;
    display?: CinemaDisplay;
    artwork?: CinemaArtwork;
  },
): CinemaLibrary {
  const organizer = options?.organizer ?? getCinemaOrganizer();
  const display = options?.display ?? getCinemaDisplay();
  const artwork = options?.artwork ?? getCinemaArtwork();

  const movies: CinemaSingleItem[] = [];
  const seriesBuckets = new Map<
    string,
    {
      title: string;
      episodes: CinemaEpisode[];
    }
  >();

  for (const clip of clips) {
    if (organizer.hidden(clip.id)) {
      continue;
    }

    const category = classifyCinemaClip(clip);
    if (!category) {
      continue;
    }

    const meta = getAssetVideoHubMeta(clip.asset);
    const duration = getClipDurationSeconds(clip);
    const addedAt = getCinemaTimestamp(clip);
    const resolvedCover = resolveClipCover(clip, artwork);
    const published = display.published(clip).trim() || getRealPublishedText(clip);
    const caption = typeof meta?.caption === 'string' ? meta.caption : '';

    if (category === 'series') {
      const placement = parseSeriesPlacement(clip);
      const episode: CinemaEpisode = {
        clip,
        season: placement.season,
        episode: placement.episode,
        codeLabel: formatEpisodeCode(placement.season, placement.episode),
        title: placement.episodeTitle,
        duration,
        addedAt,
        fileName: placement.fileName,
        caption,
        cover: resolvedCover.cover,
        hasCover: resolvedCover.hasCover,
      };
      const existing = seriesBuckets.get(placement.folderKey);
      if (existing) {
        existing.episodes.push(episode);
      } else {
        seriesBuckets.set(placement.folderKey, {
          title: placement.seriesTitle,
          episodes: [episode],
        });
      }
      continue;
    }

    movies.push({
      id: clip.id,
      category: 'movie',
      clip,
      title: clip.title.trim() || stripExtension(clip.asset?.originalFileName || clip.id),
      author: getEffectiveClipAuthor(clip, organizer),
      cover: resolvedCover.cover,
      hasCover: resolvedCover.hasCover,
      hasCustomCover: resolvedCover.hasCustomCover,
      duration,
      addedAt,
      published,
      caption,
      tags: clip.tags,
      link: getSafeExternalLink(typeof meta?.link === 'string' ? meta.link : ''),
      likes: typeof meta?.likes === 'number' && Number.isFinite(meta.likes) ? meta.likes : null,
      collects: typeof meta?.collects === 'number' && Number.isFinite(meta.collects) ? meta.collects : null,
      importedLiked: Boolean(meta?.liked),
      importedBookmarked: Boolean(meta?.bookmarked),
    });
  }

  const series: CinemaSeries[] = [];
  for (const [folderKey, bucket] of seriesBuckets.entries()) {
    const seasonMap = new Map<number, CinemaEpisode[]>();
    for (const ep of bucket.episodes) {
      const list = seasonMap.get(ep.season);
      if (list) {
        list.push(ep);
      } else {
        seasonMap.set(ep.season, [ep]);
      }
    }

    const seasons: CinemaSeason[] = [...seasonMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([seasonNumber, eps]) => {
        const sorted = [...eps].sort((a, b) => {
          if (a.episode !== null && b.episode !== null && a.episode !== b.episode) {
            return a.episode - b.episode;
          }
          if (a.episode !== null && b.episode === null) {
            return -1;
          }
          if (a.episode === null && b.episode !== null) {
            return 1;
          }
          return a.fileName.localeCompare(b.fileName, 'zh-Hans-CN', { numeric: true });
        });
        return {
          season: seasonNumber,
          label: `第 ${seasonNumber} 季`,
          episodes: sorted,
        };
      });

    const seriesId = `series:${folderKey}`;
    const orderedEpisodes = seasons.flatMap((season) => season.episodes);
    const orderedClips = orderedEpisodes.map((ep) => ep.clip);
    const customSeriesCover = artwork.cover(seriesId).trim();
    const coverEpisode = orderedEpisodes.find((ep) => ep.hasCover && ep.cover) ?? null;
    const effectiveCover = customSeriesCover || (coverEpisode ? coverEpisode.cover : '');

    const tagSet = new Set<string>();
    const authorCounts = new Map<string, number>();
    let totalDuration = 0;
    let addedAt = 0;
    let published = '';
    let caption = '';

    for (const ep of orderedEpisodes) {
      totalDuration += ep.duration;
      if (ep.addedAt > addedAt) {
        addedAt = ep.addedAt;
      }
      if (!caption && ep.caption) {
        caption = ep.caption;
      }
      const epPublished = display.published(ep.clip).trim() || getRealPublishedText(ep.clip);
      if (!published && epPublished) {
        published = epPublished;
      }
      const author = getEffectiveClipAuthor(ep.clip, organizer);
      if (author) {
        authorCounts.set(author, (authorCounts.get(author) ?? 0) + 1);
      }
      for (const tag of ep.clip.tags) {
        if (tag.trim()) {
          tagSet.add(tag.trim());
        }
      }
    }

    const topAuthor = [...authorCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';

    series.push({
      id: seriesId,
      category: 'series',
      title: bucket.title,
      author: topAuthor,
      folderKey,
      cover: effectiveCover,
      hasCover: Boolean(effectiveCover),
      hasCustomCover: Boolean(customSeriesCover),
      seasons,
      orderedClips,
      episodeCount: orderedEpisodes.length,
      seasonCount: seasons.length,
      totalDuration,
      addedAt,
      published,
      caption,
      tags: [...tagSet],
    });
  }

  movies.sort((a, b) => b.addedAt - a.addedAt);
  series.sort((a, b) => b.addedAt - a.addedAt);

  const allEntries: CinemaEntry[] = [
    ...movies.map((item): CinemaEntry => ({ kind: 'single', item })),
    ...series.map((group): CinemaEntry => ({ kind: 'series', series: group })),
  ];

  const recentlyAdded = [...allEntries].sort((a, b) => getEntryAddedAt(b) - getEntryAddedAt(a));

  const continueWatching: CinemaContinueItem[] = [];
  for (const entry of allEntries) {
    if (entry.kind === 'single') {
      const progress = getHistoryProgressForClip(entry.item.clip, history);
      if (progress.entry && progress.entry.time > 0.5 && !progress.isCompleted) {
        continueWatching.push({
          id: entry.item.id,
          entry,
          activeClip: entry.item.clip,
          queueClips: [entry.item.clip],
          subtitle: getCinemaCategoryLabel(entry.item.category),
          progressPercent: Math.max(4, progress.progressPercent),
          remainingSeconds: progress.remainingSeconds,
          watchedAt: progress.entry.at,
        });
      }
      continue;
    }

    const summary = getSeriesWatchSummary(entry.series, history);
    if (summary.hasContinue && summary.activeEpisode) {
      continueWatching.push({
        id: entry.series.id,
        entry,
        activeClip: summary.activeEpisode.clip,
        queueClips: entry.series.orderedClips.slice(summary.activeEpisodeIndex),
        subtitle: `${summary.activeEpisode.codeLabel} · ${summary.activeEpisode.title}`,
        progressPercent: summary.progressPercent,
        remainingSeconds: summary.remainingSeconds,
        watchedAt: summary.lastWatchedAt,
      });
    }
  }

  continueWatching.sort((a, b) => b.watchedAt - a.watchedAt);

  return {
    movies,
    series,
    allEntries,
    continueWatching,
    recentlyAdded,
  };
}

export function getEntryId(entry: CinemaEntry): string {
  return entry.kind === 'single' ? entry.item.id : entry.series.id;
}

export function getEntryTitle(entry: CinemaEntry): string {
  return entry.kind === 'single' ? entry.item.title : entry.series.title;
}

export function getEntryCategory(entry: CinemaEntry): CinemaCategory {
  return entry.kind === 'single' ? entry.item.category : 'series';
}

export function getEntryAddedAt(entry: CinemaEntry): number {
  return entry.kind === 'single' ? entry.item.addedAt : entry.series.addedAt;
}

export function getEntryDuration(entry: CinemaEntry): number {
  return entry.kind === 'single' ? entry.item.duration : entry.series.totalDuration;
}

export function getEntryWatchedAt(
  entry: CinemaEntry,
  history: Record<string, WatchHistoryEntry>,
): number {
  if (entry.kind === 'single') {
    const progress = getHistoryProgressForClip(entry.item.clip, history);
    return progress.entry?.at ?? 0;
  }
  return getSeriesWatchSummary(entry.series, history).lastWatchedAt;
}

export function getEntryLocalPreference(entry: CinemaEntry, hub: HubModel): number {
  if (entry.kind === 'single') {
    return getLocalPreference(hub, entry.item.clip);
  }
  let best = 0;
  for (const clip of entry.series.orderedClips) {
    const level = getLocalPreference(hub, clip);
    if (level > best) {
      best = level;
    }
    if (best === 2) {
      return 2;
    }
  }
  return best;
}

export function getEntryLocalSaved(entry: CinemaEntry, hub: HubModel): boolean {
  if (entry.kind === 'single') {
    return getLocalSaved(hub, entry.item.clip);
  }
  return entry.series.orderedClips.some((clip) => getLocalSaved(hub, clip));
}

export function isEntrySaved(entry: CinemaEntry, hub: HubModel): boolean {
  if (entry.kind === 'single') {
    return isClipSaved(hub, entry.item.clip);
  }
  return entry.series.orderedClips.some((clip) => isClipSaved(hub, clip));
}

export function isEntryUnwatched(
  entry: CinemaEntry,
  history: Record<string, WatchHistoryEntry>,
): boolean {
  if (entry.kind === 'single') {
    const progress = getHistoryProgressForClip(entry.item.clip, history);
    return !progress.entry || progress.entry.time <= 0.5;
  }
  return getSeriesWatchSummary(entry.series, history).lastWatchedAt === 0;
}

export function matchesCinemaQuery(entry: CinemaEntry, rawQuery: string): boolean {
  const normalized = normalizeSearchString(rawQuery);
  if (!normalized) {
    return true;
  }
  const terms = normalized.split(/\s+/).filter(Boolean);
  if (terms.length === 0) {
    return true;
  }

  let parts: string[];
  if (entry.kind === 'single') {
    const item = entry.item;
    const meta = getAssetVideoHubMeta(item.clip.asset);
    parts = [
      item.title,
      item.author,
      item.caption,
      item.published,
      getCinemaCategoryLabel(item.category),
      item.clip.asset?.originalFileName ?? '',
      typeof meta?.path === 'string' ? meta.path : '',
      ...item.tags,
    ];
  } else {
    const series = entry.series;
    parts = [
      series.title,
      series.author,
      series.caption,
      series.published,
      series.folderKey,
      getCinemaCategoryLabel('series'),
      ...series.tags,
      ...series.seasons.flatMap((season) => [
        season.label,
        ...season.episodes.flatMap((ep) => [ep.codeLabel, ep.title, ep.fileName, ep.caption]),
      ]),
    ];
  }

  const haystack = normalizeSearchString(parts.filter(Boolean).join(' '));
  return terms.every((term) => haystack.includes(term));
}

export function filterAndSortCinemaEntries(
  entries: CinemaEntry[],
  options: {
    tab: CinemaTab;
    query: string;
    localFilter: CinemaLocalFilter;
    sortBy: CinemaSort;
    hub: HubModel;
  },
): CinemaEntry[] {
  const { tab, query, localFilter, sortBy, hub } = options;
  const filtered = entries.filter((entry) => {
    if (tab !== 'all' && getEntryCategory(entry) !== tab) {
      return false;
    }
    if (localFilter === 'saved' && !isEntrySaved(entry, hub)) {
      return false;
    }
    if (localFilter === 'liked' && getEntryLocalPreference(entry, hub) < 1) {
      return false;
    }
    if (localFilter === 'super' && getEntryLocalPreference(entry, hub) !== 2) {
      return false;
    }
    if (localFilter === 'unwatched' && !isEntryUnwatched(entry, hub.history)) {
      return false;
    }
    return matchesCinemaQuery(entry, query);
  });

  return [...filtered].sort((a, b) => {
    switch (sortBy) {
      case 'recent-watched': {
        const diff = getEntryWatchedAt(b, hub.history) - getEntryWatchedAt(a, hub.history);
        return diff !== 0 ? diff : getEntryAddedAt(b) - getEntryAddedAt(a);
      }
      case 'title-asc': {
        return getEntryTitle(a).localeCompare(getEntryTitle(b), 'zh-Hans-CN', { numeric: true });
      }
      case 'duration-desc': {
        return getEntryDuration(b) - getEntryDuration(a);
      }
      case 'local-preference': {
        const prefDiff = getEntryLocalPreference(b, hub) - getEntryLocalPreference(a, hub);
        return prefDiff !== 0 ? prefDiff : getEntryAddedAt(b) - getEntryAddedAt(a);
      }
      case 'recent-added': {
        return getEntryAddedAt(b) - getEntryAddedAt(a);
      }
    }
  });
}
