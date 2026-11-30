import type { QuestionType, RoundKind } from '../../shared/types.js';
import type { Track } from './music/provider.js';
import { answerKey, cleanTitle } from './music/text.js';

export interface PreparedRound {
  track: Track;
  kind: RoundKind;
  options: string[];
  correctIndex: number;
}

export type Rng = () => number;

export function shuffle<T>(arr: T[], rand: Rng = Math.random): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function optionLabel(track: Track, kind: RoundKind): string {
  if (kind === 'title') return cleanTitle(track.title);
  if (kind === 'artist') return track.artist;
  return `${cleanTitle(track.title)} — ${track.artist}`;
}

const titleKey = (t: Track) => answerKey(cleanTitle(t.title));
const artistKey = (t: Track) => answerKey(t.artist);
const songKey = (t: Track) => `${titleKey(t)}|${artistKey(t)}`;

/**
 * Interleave several source lists (each shuffled) so a mix of packs is
 * represented evenly, dropping duplicate songs.
 */
export function mergeSources(lists: Track[][], rand: Rng = Math.random): Track[] {
  const shuffled = lists.map((l) => shuffle(l, rand));
  const out: Track[] = [];
  const seen = new Set<string>();
  const max = Math.max(0, ...shuffled.map((l) => l.length));
  for (let i = 0; i < max; i++) {
    for (const l of shuffled) {
      const t = l[i];
      if (!t) continue;
      const k = songKey(t);
      if (seen.has(k) || seen.has(t.id)) continue;
      seen.add(k);
      seen.add(t.id);
      out.push(t);
    }
  }
  return out;
}

/** Order tracks so the same artist does not come up twice within a few rounds. */
function spreadArtists(tracks: Track[], gap = 3): Track[] {
  const rest = tracks.slice();
  const out: Track[] = [];
  while (rest.length) {
    const recent = new Set(out.slice(-gap).map(artistKey));
    const idx = rest.findIndex((t) => !recent.has(artistKey(t)));
    out.push(rest.splice(idx === -1 ? 0 : idx, 1)[0]);
  }
  return out;
}

export function pickKind(questionType: QuestionType, rand: Rng): RoundKind {
  if (questionType !== 'mixed') return questionType;
  return rand() < 0.5 ? 'title' : 'artist';
}

/**
 * Build the four options for one track. Distractors come from `pool` first
 * (same packs, so similar style) and then from `fallback`.
 */
export function buildRound(
  track: Track,
  kind: RoundKind,
  pool: Track[],
  fallback: Track[],
  rand: Rng = Math.random,
  optionCount = 4,
): PreparedRound | null {
  const correct = optionLabel(track, kind);
  const usedKeys = new Set<string>([answerKey(correct)]);
  const usedTitles = new Set<string>([titleKey(track)]);
  const distractors: string[] = [];

  const tryAdd = (cand: Track) => {
    if (distractors.length >= optionCount - 1) return;
    if (cand.id === track.id) return;
    if (kind !== 'artist' && usedTitles.has(titleKey(cand))) return;
    if (kind === 'artist' && artistKey(cand) === artistKey(track)) return;
    const label = optionLabel(cand, kind);
    const k = answerKey(label);
    if (!k || usedKeys.has(k)) return;
    usedKeys.add(k);
    usedTitles.add(titleKey(cand));
    distractors.push(label);
  };

  for (const cand of shuffle(pool, rand)) tryAdd(cand);
  if (distractors.length < optionCount - 1) for (const cand of shuffle(fallback, rand)) tryAdd(cand);
  if (distractors.length === 0) return null;

  const options = shuffle([correct, ...distractors], rand);
  return { track, kind, options, correctIndex: options.indexOf(correct) };
}

export function buildRounds(
  pool: Track[],
  count: number,
  questionType: QuestionType,
  fallback: Track[] = [],
  rand: Rng = Math.random,
  /** Reorder to keep the same artist apart (off when the order is already planned). */
  reorder = true,
): { rounds: PreparedRound[]; spares: Track[] } {
  const ordered = reorder ? spreadArtists(pool) : pool;
  const rounds: PreparedRound[] = [];
  let i = 0;
  for (; i < ordered.length && rounds.length < count; i++) {
    const r = buildRound(ordered[i], pickKind(questionType, rand), pool, fallback, rand);
    if (r) rounds.push(r);
  }
  return { rounds, spares: ordered.slice(i) };
}
