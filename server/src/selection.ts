import type { Difficulty, Tier } from '../../shared/types.js';
import type { Track } from './music/provider.js';
import { answerKey, cleanTitle } from './music/text.js';
import { shuffle, type Rng } from './questions.js';

export const TIERS: Tier[] = ['easy', 'medium', 'hard'];

/** Share of easy / medium / hard songs for each difficulty setting. */
export const DIFFICULTY_MIX: Record<Difficulty, Record<Tier, number>> = {
  easy: { easy: 0.65, medium: 0.35, hard: 0 },
  mixed: { easy: 0.45, medium: 0.35, hard: 0.2 },
  hard: { easy: 0.15, medium: 0.4, hard: 0.45 },
};

/**
 * Rate songs within one pack by Deezer popularity: the most popular 40% are
 * easy, the next 35% medium, the rest hard. Rating per pack keeps every era
 * in a mix contributing easy and hard songs (older songs stream less).
 */
export function assignTiers(tracks: Track[]): Map<string, Tier> {
  const ranked = tracks.filter((t) => typeof t.rank === 'number').sort((a, b) => b.rank! - a.rank!);
  const tiers = new Map<string, Tier>();
  ranked.forEach((t, i) => {
    const p = i / ranked.length;
    tiers.set(t.id, p < 0.4 ? 'easy' : p < 0.75 ? 'medium' : 'hard');
  });
  for (const t of tracks) if (!tiers.has(t.id)) tiers.set(t.id, 'medium');
  return tiers;
}

/** Split `total` into whole numbers proportional to `weights` (largest remainder). */
export function apportion(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k][1]]++;
  return out;
}

export interface WeightedPool {
  tracks: Track[];
  /** Relative share of the game's songs that should come from this pool. */
  weight: number;
}

const songKey = (t: Track) => `${answerKey(cleanTitle(t.title))}|${answerKey(t.artist)}`;

/**
 * Pick `count` songs: each pool contributes in proportion to its weight, and
 * the easy/medium/hard blend follows the difficulty setting. Returns the picks
 * in play order plus every unused song (spares and wrong-answer material).
 */
export function selectTracks(
  pools: WeightedPool[],
  count: number,
  difficulty: Difficulty,
  rand: Rng = Math.random,
): { selected: Track[]; rest: Track[] } {
  const seen = new Set<string>();
  const buckets = pools.map((pool) => {
    const tiers = assignTiers(pool.tracks);
    const byTier: Record<Tier, Track[]> = { easy: [], medium: [], hard: [] };
    for (const t of shuffle(pool.tracks, rand)) {
      const key = songKey(t);
      if (seen.has(key) || seen.has(t.id)) continue;
      seen.add(key);
      seen.add(t.id);
      const tier = tiers.get(t.id) ?? 'medium';
      byTier[tier].push({ ...t, tier });
    }
    return byTier;
  });
  const left = (i: number) => TIERS.reduce((n, t) => n + buckets[i][t].length, 0);
  const n = Math.min(count, buckets.reduce((sum, _b, i) => sum + left(i), 0));

  const mix = DIFFICULTY_MIX[difficulty];
  const target = Object.fromEntries(TIERS.map((t, i) => [t, apportion(n, TIERS.map((x) => mix[x]))[i]])) as Record<Tier, number>;
  const picked: Record<Tier, number> = { easy: 0, medium: 0, hard: 0 };
  const fromPool = pools.map(() => 0);
  const totalWeight = pools.reduce((a, p) => a + p.weight, 0) || 1;
  const selected: Track[] = [];

  while (selected.length < n) {
    // Smooth weighted round-robin: the pool furthest behind its share goes next.
    let best = -1;
    let bestScore = -Infinity;
    pools.forEach((p, i) => {
      if (!left(i)) return;
      const score = (p.weight / totalWeight) * (selected.length + 1) - fromPool[i];
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
    if (best < 0) break;
    // Take the tier that is furthest behind its target, if this pool has one.
    const tierOrder = [...TIERS].sort((a, b) => target[b] - picked[b] - (target[a] - picked[a]));
    const tier = tierOrder.find((t) => buckets[best][t].length > 0)!;
    selected.push(buckets[best][tier].shift()!);
    picked[tier]++;
    fromPool[best]++;
  }

  const rest = shuffle(buckets.flatMap((b) => TIERS.flatMap((t) => b[t])), rand);
  return { selected: spreadArtists(orderByDifficulty(selected)), rest };
}

/**
 * Keep the same artist from coming up within a few songs, swapping only with
 * a later song of the same difficulty so the easy/hard pattern is kept.
 */
export function spreadArtists(tracks: Track[], gap = 3): Track[] {
  const out = tracks.slice();
  const artistKey = (t: Track) => answerKey(t.artist);
  for (let i = 1; i < out.length; i++) {
    const recent = new Set(out.slice(Math.max(0, i - gap), i).map(artistKey));
    if (!recent.has(artistKey(out[i]))) continue;
    // Prefer a later song of the same difficulty; failing that, any later song
    // (a back-to-back repeat is worse than a small change to the pattern).
    let j = out.findIndex((t, k) => k > i && t.tier === out[i].tier && !recent.has(artistKey(t)));
    if (j < 0) j = out.findIndex((t, k) => k > i && !recent.has(artistKey(t)));
    if (j > i) {
      [out[i], out[j]] = [out[j], out[i]];
    } else if (artistKey(out[i]) === artistKey(out[i - 1])) {
      // Nothing later to swap with (end of the list): swap with an earlier
      // song where neither song ends up next to its own artist.
      const fits = (t: Track, at: number, skip: number) =>
        [at - 1, at + 1].every((x) => x === skip || x < 0 || x >= out.length || artistKey(out[x]) !== artistKey(t));
      const k = out.findIndex((t, x) => x < i - 1 && fits(out[i], x, i) && fits(t, i, x));
      if (k >= 0) [out[i], out[k]] = [out[k], out[i]];
    }
  }
  return out;
}

/**
 * Play order: open with an easy song, then spread the tiers evenly through
 * the game, avoiding two hard songs in a row where possible.
 */
export function orderByDifficulty(tracks: Track[]): Track[] {
  const groups: Record<Tier, Track[]> = { easy: [], medium: [], hard: [] };
  for (const t of tracks) groups[t.tier ?? 'medium'].push(t);
  const counts = Object.fromEntries(TIERS.map((t) => [t, groups[t].length])) as Record<Tier, number>;
  const used: Record<Tier, number> = { easy: 0, medium: 0, hard: 0 };
  const out: Track[] = [];
  const take = (t: Tier) => {
    out.push(groups[t].shift()!);
    used[t]++;
  };
  if (groups.easy.length) take('easy');
  while (out.length < tracks.length) {
    const candidates = TIERS.filter((t) => groups[t].length > 0).sort(
      (a, b) => (counts[b] / tracks.length) * (out.length + 1) - used[b] - ((counts[a] / tracks.length) * (out.length + 1) - used[a]),
    );
    const lastHard = out.at(-1)?.tier === 'hard';
    const pick = lastHard && candidates[0] === 'hard' && candidates.length > 1 ? candidates[1] : candidates[0];
    take(pick);
  }
  return out;
}
