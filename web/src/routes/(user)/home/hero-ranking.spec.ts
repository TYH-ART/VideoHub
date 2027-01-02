import { describe, expect, it } from 'vitest';
import {
  computeHeroBaseScore,
  normalizeHeroAuthor,
  parseHeroHistory,
  rankHeroClips,
  readHeroHistory,
  recordHeroHistory,
  serializeHeroHistory,
  writeHeroHistory,
  type HeroCandidate,
  type HeroHistoryEntry,
} from './hero-ranking.ts';

interface FakeClip {
  id: string;
  author: string;
}

function makeCandidate(
  id: string,
  author: string,
  overrides: Partial<Omit<HeroCandidate<FakeClip>, 'item' | 'id' | 'author'>> = {},
): HeroCandidate<FakeClip> {
  return {
    item: { id, author },
    id,
    author,
    hasGoodCover: true,
    unseen: true,
    portrait: false,
    preference: 0,
    pinned: false,
    ...overrides,
  };
}

describe('hero-ranking', () => {
  it('preserves base score weights for cover, unseen, orientation, preference, and pinned', () => {
    const full = makeCandidate('a', 'Alice', {
      hasGoodCover: true,
      unseen: true,
      portrait: false,
      preference: 2.5,
      pinned: true,
    });
    expect(computeHeroBaseScore(full, true)).toBe(24.5);
    expect(computeHeroBaseScore(full, false)).toBe(18.5);

    const weak = makeCandidate('b', 'Bob', {
      hasGoodCover: false,
      unseen: false,
      portrait: true,
      preference: -1,
      pinned: false,
    });
    expect(computeHeroBaseScore(weak, true)).toBe(-1);
  });

  it('prefers five distinct authors even when one prolific author has many clips', () => {
    const candidates: HeroCandidate<FakeClip>[] = [];
    for (let index = 0; index < 30; index += 1) {
      candidates.push(makeCandidate(`prolific-${index}`, 'Prolific', { preference: 2 }));
    }
    candidates.push(
      makeCandidate('b-1', 'Bob'),
      makeCandidate('c-1', 'Carol'),
      makeCandidate('d-1', 'Dave'),
      makeCandidate('e-1', 'Eve'),
    );

    const ranked = rankHeroClips(candidates, {
      limit: 5,
      preferUnseen: true,
      shuffle: true,
      seed: 42,
    });

    expect(ranked).toHaveLength(5);
    const authors = new Set(ranked.map((clip) => clip.author));
    expect(authors.size).toBe(5);
  });

  it('backfills remaining slots in balanced author order when fewer than five authors exist', () => {
    const candidates = [
      makeCandidate('a-1', 'Alice', { preference: 2 }),
      makeCandidate('a-2', 'Alice', { preference: 1 }),
      makeCandidate('a-3', 'Alice', { preference: 0 }),
      makeCandidate('b-1', 'Bob', { preference: 1 }),
      makeCandidate('b-2', 'Bob', { preference: 0 }),
    ];

    const ranked = rankHeroClips(candidates, {
      limit: 5,
      preferUnseen: true,
      shuffle: false,
    });

    expect(ranked.map((clip) => clip.id)).toEqual(['a-1', 'b-1', 'a-2', 'b-2', 'a-3']);
  });

  it('prevents prolific authors from dominating lead hero across refreshes', () => {
    const candidates: HeroCandidate<FakeClip>[] = [];
    for (let index = 0; index < 40; index += 1) {
      candidates.push(makeCandidate(`mega-${index}`, 'MegaUploader'));
    }
    const otherAuthors = ['AuthorA', 'AuthorB', 'AuthorC', 'AuthorD'];
    for (const author of otherAuthors) {
      candidates.push(makeCandidate(`${author}-1`, author));
    }

    let history: HeroHistoryEntry[] = [];
    const counts = new Map<string, number>();
    let previousAuthor = '';

    for (let visit = 1; visit <= 20; visit += 1) {
      const ranked = rankHeroClips(candidates, {
        limit: 5,
        preferUnseen: true,
        shuffle: true,
        seed: visit * 97,
        recent: history,
      });
      const lead = ranked[0];
      expect(lead.author).not.toBe(previousAuthor);
      previousAuthor = lead.author;
      counts.set(lead.author, (counts.get(lead.author) ?? 0) + 1);
      history = recordHeroHistory(history, { clipId: lead.id, author: lead.author });
    }

    expect(counts.size).toBe(5);
    for (const count of counts.values()) {
      expect(count).toBeGreaterThanOrEqual(2);
      expect(count).toBeLessThanOrEqual(6);
    }
  });

  it('prevents pinned authors from dominating consecutive visits while preserving preference', () => {
    const candidates = [
      makeCandidate('p-1', 'Pinned', { pinned: true }),
      makeCandidate('p-2', 'Pinned', { pinned: true }),
      makeCandidate('a-1', 'Alice'),
      makeCandidate('b-1', 'Bob'),
      makeCandidate('c-1', 'Carol'),
      makeCandidate('d-1', 'Dave'),
    ];

    const deterministic = rankHeroClips(candidates, {
      limit: 5,
      preferUnseen: true,
      shuffle: false,
    });
    expect(deterministic[0].author).toBe('Pinned');

    let history: HeroHistoryEntry[] = [];
    const counts = new Map<string, number>();
    let previousAuthor = '';

    for (let visit = 1; visit <= 15; visit += 1) {
      const ranked = rankHeroClips(candidates, {
        limit: 5,
        preferUnseen: true,
        shuffle: true,
        seed: visit * 131,
        recent: history,
      });
      const lead = ranked[0];
      expect(lead.author).not.toBe(previousAuthor);
      previousAuthor = lead.author;
      counts.set(lead.author, (counts.get(lead.author) ?? 0) + 1);
      history = recordHeroHistory(history, { clipId: lead.id, author: lead.author });
    }

    expect(counts.size).toBe(5);
    expect(counts.get('Pinned') ?? 0).toBeLessThanOrEqual(5);
  });

  it('avoids consecutive repeat even when previous author has high preference or legacy history', () => {
    const candidates = [
      makeCandidate('star-1', 'Star', { preference: 12, pinned: true }),
      makeCandidate('star-2', 'Star', { preference: 11, pinned: true }),
      makeCandidate('other-1', 'Other', { preference: 0 }),
    ];

    const rotated = rankHeroClips(candidates, {
      limit: 5,
      preferUnseen: true,
      shuffle: true,
      seed: 7,
      recent: [{ clipId: 'star-1', author: '' }],
    });

    expect(rotated[0].author).toBe('Other');
  });

  it('rotates to another clip when only a single author exists', () => {
    const candidates = [
      makeCandidate('solo-1', 'Solo', { preference: 5 }),
      makeCandidate('solo-2', 'Solo', { preference: 4 }),
    ];

    const rotated = rankHeroClips(candidates, {
      limit: 5,
      preferUnseen: true,
      shuffle: true,
      seed: 19,
      recent: [{ clipId: 'solo-1', author: 'solo' }],
    });

    expect(rotated[0].id).toBe('solo-2');
  });

  it('keeps cover weight preference above weak no-cover candidates', () => {
    const candidates = [
      makeCandidate('good-1', 'Alice', { hasGoodCover: true }),
      makeCandidate('bad-1', 'Bob', { hasGoodCover: false }),
    ];

    const ranked = rankHeroClips(candidates, {
      limit: 5,
      preferUnseen: true,
      shuffle: true,
      seed: 123,
      recent: [{ clipId: 'good-1', author: 'alice' }],
    });

    expect(ranked[0].id).toBe('good-1');
  });

  it('respects shuffleHome false with deterministic ranking independent of seed and recent history', () => {
    const candidates = [
      makeCandidate('a-1', 'Alice', { preference: 3 }),
      makeCandidate('a-2', 'Alice', { preference: 2 }),
      makeCandidate('b-1', 'Bob', { preference: 2 }),
      makeCandidate('c-1', 'Carol', { preference: 1 }),
      makeCandidate('d-1', 'Dave', { preference: 0 }),
      makeCandidate('e-1', 'Eve', { preference: -1 }),
    ];

    const first = rankHeroClips(candidates, {
      limit: 5,
      preferUnseen: true,
      shuffle: false,
      seed: 1,
      recent: [],
    });

    const second = rankHeroClips(candidates, {
      limit: 5,
      preferUnseen: true,
      shuffle: false,
      seed: 99999,
      recent: [
        { clipId: 'a-1', author: 'alice' },
        { clipId: 'b-1', author: 'bob' },
      ],
    });

    expect(first.map((clip) => clip.id)).toEqual(['a-1', 'b-1', 'c-1', 'd-1', 'e-1']);
    expect(second.map((clip) => clip.id)).toEqual(first.map((clip) => clip.id));
  });

  it('records history without consecutive duplicates and supports single-entry batch anchoring', () => {
    const visitSnapshot: HeroHistoryEntry[] = [{ clipId: 'prev-1', author: 'prev' }];

    const afterBatch1 = recordHeroHistory(visitSnapshot, { clipId: 'batch-a', author: ' Alice ' });
    const afterBatch2Same = recordHeroHistory(afterBatch1, { clipId: 'batch-a', author: 'alice' });
    const afterBatch2Replaced = recordHeroHistory(visitSnapshot, { clipId: 'batch-b', author: 'Bob' });

    expect(afterBatch1).toEqual([
      { clipId: 'batch-a', author: 'alice' },
      { clipId: 'prev-1', author: 'prev' },
    ]);
    expect(afterBatch2Same).toEqual(afterBatch1);
    expect(afterBatch2Replaced).toEqual([
      { clipId: 'batch-b', author: 'bob' },
      { clipId: 'prev-1', author: 'prev' },
    ]);
  });

  it('parses, serializes, reads, and writes storage history safely including legacy strings', () => {
    expect(normalizeHeroAuthor('  Alice  ')).toBe('alice');
    expect(parseHeroHistory('legacy-clip-id')).toEqual([{ clipId: 'legacy-clip-id', author: '' }]);
    expect(parseHeroHistory('{broken')).toEqual([]);
    expect(parseHeroHistory('[broken')).toEqual([]);

    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };

    const entries: HeroHistoryEntry[] = [
      { clipId: 'c1', author: 'Alice' },
      { clipId: 'c1', author: 'alice' },
      { clipId: 'c2', author: 'Bob' },
    ];
    writeHeroHistory(fakeStorage, entries, 'test:key', 2);
    expect(serializeHeroHistory(entries, 2)).toBe('[{"clipId":"c1","author":"alice"},{"clipId":"c2","author":"bob"}]');
    expect(readHeroHistory(fakeStorage, 'test:key', 2)).toEqual([
      { clipId: 'c1', author: 'alice' },
      { clipId: 'c2', author: 'bob' },
    ]);
  });
});
