import { describe, expect, it } from 'vitest';
import { expiresInMs } from '../src/music/deezer.js';
import { MockProvider, mockWav } from '../src/music/mock.js';
import type { Track } from '../src/music/provider.js';
import { answerKey, cleanTitle } from '../src/music/text.js';
import { buildRound, buildRounds, mergeSources } from '../src/questions.js';
import { generateCode, normalizeCode } from '../src/rooms.js';
import { scoreAnswer } from '../src/scoring.js';
import { parseSettings } from '../src/validation.js';
import { DEFAULT_SETTINGS } from '../../shared/types.js';

const track = (id: string, title: string, artist: string): Track => ({
  id,
  title,
  artist,
  album: '',
  cover: '',
  previewUrl: `https://example.test/${id}.mp3`,
});

describe('cleanTitle', () => {
  it.each([
    ['Bohemian Rhapsody - Remastered 2011', 'Bohemian Rhapsody'],
    ['Hey Jude (Remastered 2015)', 'Hey Jude'],
    ['Wonderwall (Live)', 'Wonderwall'],
    ['Stay (feat. Justin Bieber)', 'Stay'],
    ['Under Pressure [Mono Version]', 'Under Pressure'],
    ['Don’t Stop Me Now - 2011 Mix', 'Don’t Stop Me Now'],
    ['Song 2', 'Song 2'],
    ['Hello - Adele', 'Hello - Adele'],
    ['(I Can’t Get No) Satisfaction', '(I Can’t Get No) Satisfaction'],
  ])('%s → %s', (input, expected) => {
    expect(cleanTitle(input)).toBe(expected);
  });

  it('answerKey ignores case, accents and punctuation', () => {
    expect(answerKey('Beyoncé & Jay-Z')).toBe(answerKey('beyonce and jay z'));
  });
});

describe('scoreAnswer', () => {
  it('gives 1000 for an instant correct answer and 500 at the buzzer', () => {
    expect(scoreAnswer({ correct: true, timeMs: 0, answerMs: 20000, streakBefore: 0 })).toEqual({ points: 1000, streak: 1 });
    expect(scoreAnswer({ correct: true, timeMs: 20000, answerMs: 20000, streakBefore: 0 }).points).toBe(500);
  });
  it('adds a capped streak bonus', () => {
    expect(scoreAnswer({ correct: true, timeMs: 0, answerMs: 20000, streakBefore: 2 }).points).toBe(1100);
    expect(scoreAnswer({ correct: true, timeMs: 0, answerMs: 20000, streakBefore: 50 }).points).toBe(1250);
  });
  it('wrong or missing answers score nothing and reset the streak', () => {
    expect(scoreAnswer({ correct: false, timeMs: 100, answerMs: 20000, streakBefore: 4 })).toEqual({ points: 0, streak: 0 });
    expect(scoreAnswer({ correct: false, timeMs: null, answerMs: 20000, streakBefore: 4 })).toEqual({ points: 0, streak: 0 });
  });
});

describe('questions', () => {
  const pool = [
    track('1', 'Alpha', 'Ann'),
    track('2', 'Bravo', 'Bob'),
    track('3', 'Charlie', 'Cid'),
    track('4', 'Delta', 'Dee'),
    track('5', 'Echo', 'Ann'),
    track('6', 'Alpha - Remastered 2011', 'Ann'),
  ];

  it('builds 4 distinct options containing the right answer', () => {
    for (const kind of ['title', 'artist', 'both'] as const) {
      const r = buildRound(pool[0], kind, pool, [])!;
      expect(r.options).toHaveLength(4);
      expect(new Set(r.options.map(answerKey)).size).toBe(4);
      expect(r.correctIndex).toBeGreaterThanOrEqual(0);
    }
    const title = buildRound(pool[0], 'title', pool, [])!;
    expect(title.options[title.correctIndex]).toBe('Alpha');
    // The remastered duplicate must not appear as a "wrong" Alpha.
    expect(title.options.filter((o) => answerKey(o) === 'alpha')).toHaveLength(1);
    const artist = buildRound(pool[0], 'artist', pool, [])!;
    expect(artist.options[artist.correctIndex]).toBe('Ann');
  });

  it('falls back to extra tracks when the pool is too small', () => {
    const tiny = [track('1', 'One', 'A'), track('2', 'Two', 'B')];
    const r = buildRound(tiny[0], 'title', tiny, [track('9', 'Nine', 'Z'), track('8', 'Eight', 'Y')])!;
    expect(r.options).toHaveLength(4);
  });

  it('merges sources evenly and removes duplicate songs', () => {
    const a = Array.from({ length: 10 }, (_, i) => track(`a${i}`, `A${i}`, 'X'));
    const b = [track('b0', 'B0', 'Y'), track('b1', 'A0', 'X')];
    const merged = mergeSources([a, b]);
    expect(merged.length).toBe(11);
    expect(merged.slice(0, 4).some((t) => t.id === 'b0')).toBe(true);
  });

  it('buildRounds respects the requested count and keeps spares', () => {
    const big = Array.from({ length: 30 }, (_, i) => track(String(i), `Song ${i}`, `Artist ${i % 7}`));
    const { rounds, spares } = buildRounds(big, 10, 'mixed');
    expect(rounds).toHaveLength(10);
    expect(spares.length).toBe(20);
    expect(new Set(rounds.map((r) => r.track.id)).size).toBe(10);
  });
});

describe('misc', () => {
  it('room codes are 4 consonants and normalize user input', () => {
    for (let i = 0; i < 100; i++) expect(generateCode()).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
    expect(normalizeCode(' bc-df ')).toBe('BCDF');
  });

  it('parses valid settings and rejects bad ones', () => {
    expect(parseSettings(DEFAULT_SETTINGS).ok).toBe(true);
    expect(parseSettings({ ...DEFAULT_SETTINGS, maxPlayers: 99 }).ok).toBe(false);
    expect(parseSettings({ ...DEFAULT_SETTINGS, answerSeconds: 7 }).ok).toBe(false);
    expect(parseSettings({ ...DEFAULT_SETTINGS, sources: [] }).ok).toBe(false);
  });

  it('reads expiry from signed Deezer preview URLs', () => {
    const exp = Math.floor(Date.now() / 1000) + 600;
    expect(expiresInMs(`https://cdnt-preview.dzcdn.net/a.mp3?hdnea=exp=${exp}~acl=x`)).toBeGreaterThan(590_000);
    expect(expiresInMs('https://example.test/a.mp3')).toBe(Infinity);
  });

  it('mock provider returns tracks and valid WAV audio', async () => {
    const tracks = await new MockProvider().getTracks({ kind: 'chart', id: '0', label: 'x' });
    expect(tracks.length).toBe(40);
    const wav = mockWav('x', 1);
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    expect(wav.length).toBe(44 + 8000);
  });
});
