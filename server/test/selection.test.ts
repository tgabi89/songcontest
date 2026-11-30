import { describe, expect, it } from 'vitest';
import type { Track } from '../src/music/provider.js';
import { apportion, assignTiers, orderByDifficulty, selectTracks } from '../src/selection.js';
import { expandSources } from '../src/room.js';
import { DEFAULT_SETTINGS, MIXES } from '../../shared/types.js';

let n = 0;
const pool = (name: string, size: number): Track[] =>
  Array.from({ length: size }, (_, i) => ({
    id: `${name}-${i}-${n++}`,
    title: `${name} song ${i}`,
    artist: `${name} artist ${i % 25}`,
    album: '',
    cover: '',
    previewUrl: '',
    rank: 1_000_000 - i * 5_000,
  }));

describe('song selection', () => {
  it('rates songs by popularity within a pack', () => {
    const tracks = pool('x', 100);
    const tiers = assignTiers(tracks);
    expect(tiers.get(tracks[0].id)).toBe('easy');
    expect(tiers.get(tracks[50].id)).toBe('medium');
    expect(tiers.get(tracks[99].id)).toBe('hard');
    expect(assignTiers([{ ...tracks[0], rank: undefined }]).get(tracks[0].id)).toBe('medium');
  });

  it('splits counts by weight', () => {
    expect(apportion(20, [15, 35, 35, 15])).toEqual([3, 7, 7, 3]);
    expect(apportion(10, [1, 1, 1]).reduce((a, b) => a + b)).toBe(10);
  });

  it('follows the Ages 35–50 decade weights and the mixed difficulty blend', () => {
    const parts = expandSources(DEFAULT_SETTINGS.sources);
    expect(parts.map((p) => Math.round(p.weight * 100))).toEqual([15, 35, 35, 15]);
    const names = ['80s', '90s', '00s', '10s'];
    const pools = parts.map((p, i) => ({ weight: p.weight, tracks: pool(names[i], 120) }));
    const { selected, rest } = selectTracks(pools, 20, 'mixed');
    expect(selected).toHaveLength(20);
    const byEra = names.map((e) => selected.filter((t) => t.title.startsWith(e)).length);
    expect(byEra).toEqual([3, 7, 7, 3]);
    const byTier = ['easy', 'medium', 'hard'].map((t) => selected.filter((s) => s.tier === t).length);
    expect(byTier).toEqual([9, 7, 4]);
    expect(rest.length).toBe(480 - 20);
  });

  it('opens with an easy song and never puts two hard songs in a row', () => {
    const pools = [{ weight: 1, tracks: pool('p', 200) }];
    for (const difficulty of ['mixed', 'hard'] as const) {
      const { selected } = selectTracks(pools, 30, difficulty);
      expect(selected[0].tier).toBe('easy');
      for (let i = 1; i < selected.length; i++) {
        if (difficulty === 'mixed') expect(selected[i].tier === 'hard' && selected[i - 1].tier === 'hard').toBe(false);
      }
    }
    const easy = selectTracks(pools, 30, 'easy').selected;
    expect(easy.some((t) => t.tier === 'hard')).toBe(false);
  });

  it('keeps the same artist apart and never repeats a song across packs', () => {
    const a = pool('a', 60);
    const dup = a.slice(0, 30).map((t) => ({ ...t, id: `${t.id}-copy` }));
    for (let seed = 1; seed <= 50; seed++) {
      let s = seed;
      const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      const { selected } = selectTracks([{ weight: 1, tracks: a }, { weight: 1, tracks: dup }], 40, 'mixed', rand);
      expect(new Set(selected.map((t) => `${t.title}|${t.artist}`)).size).toBe(selected.length);
      for (let i = 1; i < selected.length; i++) expect(selected[i].artist).not.toBe(selected[i - 1].artist);
    }
  });

  it('orders a plain list easy-first', () => {
    const t = (tier: 'easy' | 'medium' | 'hard', i: number): Track => ({ ...pool('o', 1)[0], id: `o${i}`, tier });
    const ordered = orderByDifficulty([t('hard', 1), t('hard', 2), t('medium', 3), t('easy', 4), t('easy', 5)]);
    expect(ordered[0].tier).toBe('easy');
    expect(ordered.map((x) => x.tier).join(',')).not.toContain('hard,hard');
  });

  it('every mix refers to real packs', () => {
    for (const mix of Object.values(MIXES)) expect(mix.parts.every((p) => p.source.kind === 'playlist')).toBe(true);
  });
});
