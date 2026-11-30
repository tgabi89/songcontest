import type { SourceRef } from '../../../shared/types.js';
import type { MusicProvider, SearchResult, Track } from './provider.js';

// Offline provider for development, demos and tests. It invents songs and
// serves short synthesized melodies so the whole game runs without Deezer.

const ADJ = ['Electric', 'Midnight', 'Golden', 'Broken', 'Neon', 'Silent', 'Wild', 'Paper', 'Velvet', 'Crystal', 'Summer', 'Lonely', 'Cosmic', 'Burning', 'Frozen', 'Sweet', 'Northern', 'Hidden', 'Crimson', 'Lucky'];
const NOUN = ['Heart', 'Highway', 'Dreams', 'River', 'Lights', 'Thunder', 'Satellite', 'Garden', 'Echo', 'Paradise', 'Rain', 'Fire', 'Ocean', 'Mirror', 'Horizon', 'Shadows', 'Avenue', 'Starlight', 'Machine', 'Kingdom'];
const BAND_A = ['The', 'Captain', 'DJ', 'Lady', 'Little', 'Big', 'Saint', 'Doctor', 'Young', 'Royal'];
const BAND_B = ['Foxes', 'Comets', 'Wolves', 'Pixels', 'Echoes', 'Rivers', 'Tigers', 'Waves', 'Sparks', 'Ghosts', 'Lions', 'Owls', 'Robots', 'Mirrors', 'Planets'];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number) {
  let s = seed || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

const pick = <T>(arr: T[], r: () => number) => arr[Math.floor(r() * arr.length)];

export class MockProvider implements MusicProvider {
  readonly name = 'mock';

  constructor(private tracksPerSource = 40) {}

  async getTracks(source: SourceRef): Promise<Track[]> {
    const r = rng(hash(`${source.kind}:${source.id}`));
    const artists = Array.from({ length: 12 }, () => `${pick(BAND_A, r)} ${pick(BAND_B, r)}`);
    const tracks: Track[] = [];
    const titles = new Set<string>();
    while (tracks.length < this.tracksPerSource && titles.size < 400) {
      const title = r() < 0.3 ? pick(NOUN, r) + ' ' + pick(NOUN, r) : `${pick(ADJ, r)} ${pick(NOUN, r)}`;
      if (titles.has(title)) continue;
      titles.add(title);
      const id = `${source.kind}-${source.id}-${tracks.length}`.replace(/[^a-zA-Z0-9-]/g, '_');
      tracks.push({
        id,
        title,
        artist: pick(artists, r),
        album: `${pick(ADJ, r)} Sessions`,
        cover: '',
        previewUrl: `/api/mock-audio/${encodeURIComponent(id)}.wav`,
        rank: Math.round(50_000 + r() * 950_000),
      });
    }
    return tracks;
  }

  async getFreshPreview(track: Track, force = false): Promise<string | null> {
    // A forced refresh returns a new link, like Deezer does.
    return force ? `${track.previewUrl.split('?')[0]}?r=${Date.now()}` : track.previewUrl;
  }

  async search(query: string): Promise<SearchResult[]> {
    const q = query.trim().slice(0, 40) || 'mix';
    return [
      { source: { kind: 'artist', id: `a-${q}`, label: `${q} (artist)` }, subtitle: 'Artist · top songs · demo', cover: '' },
      { source: { kind: 'playlist', id: `p-${q}`, label: `${q} hits` }, subtitle: 'Playlist · 40 songs · demo', cover: '' },
      { source: { kind: 'playlist', id: `p2-${q}`, label: `Best of ${q}` }, subtitle: 'Playlist · 40 songs · demo', cover: '' },
    ];
  }

  async resolveLink(url: string): Promise<SourceRef | null> {
    const m = /(playlist|album|artist)\/(\d+)/.exec(url);
    if (!m) return null;
    return { kind: m[1] as 'playlist' | 'album' | 'artist', id: m[2], label: `Demo ${m[1]} ${m[2]}` };
  }
}

const SCALE = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];

/** A 30-second 8 kHz mono WAV with a melody unique to the given id. */
export function mockWav(id: string, seconds = 30): Buffer {
  const rate = 8000;
  const n = rate * seconds;
  const buf = Buffer.alloc(44 + n);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n, 40);

  const r = rng(hash(id));
  const phrase = Array.from({ length: 8 }, () => SCALE[Math.floor(r() * SCALE.length)]);
  const bass = SCALE[Math.floor(r() * 4)] / 2;
  const beat = 0.22 + r() * 0.18;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const step = Math.floor(t / beat);
    const local = (t % beat) / beat;
    const env = Math.min(1, local * 20) * (1 - local) ** 1.5;
    const f = phrase[step % phrase.length];
    const v = 0.45 * env * Math.sin(2 * Math.PI * f * t) + 0.2 * Math.sin(2 * Math.PI * bass * t);
    buf[44 + i] = Math.max(0, Math.min(255, Math.round(128 + v * 110)));
  }
  return buf;
}
