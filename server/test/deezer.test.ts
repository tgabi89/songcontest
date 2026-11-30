import { describe, expect, it, vi } from 'vitest';
import { DeezerProvider } from '../src/music/deezer.js';

// Deezer is not reachable from CI, so these tests use a fake fetch that
// returns responses shaped like the real API.

const dzTrack = (id: number, title: string, artist: string, preview = `https://cdnt-preview.dzcdn.net/${id}.mp3`) => ({
  id,
  title,
  title_short: title.replace(/ \(.*\)$/, ''),
  preview,
  link: `https://www.deezer.com/track/${id}`,
  readable: true,
  artist: { id: id * 10, name: artist },
  album: { id: id * 100, title: `${title} album`, cover_medium: 'm.jpg', cover_big: 'b.jpg' },
});

function fakeFetch(routes: Record<string, unknown | (() => unknown)>) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const path = url.replace('https://api.deezer.com', '');
    const key = Object.keys(routes).find((k) => path.startsWith(k));
    if (!key) return new Response(JSON.stringify({ error: { type: 'DataException', message: 'no data', code: 800 } }));
    const body = routes[key];
    return new Response(JSON.stringify(typeof body === 'function' ? (body as () => unknown)() : body));
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

describe('DeezerProvider', () => {
  it('loads chart tracks, skipping ones without a preview', async () => {
    const { fetch } = fakeFetch({
      '/chart/0/tracks': {
        data: [dzTrack(1, 'Song One (feat. X)', 'A'), { ...dzTrack(2, 'No Preview', 'B'), preview: '' }, dzTrack(3, 'Three', 'C')],
      },
    });
    const tracks = await new DeezerProvider(fetch).getTracks({ kind: 'chart', id: '0', label: 'Top' });
    expect(tracks.map((t) => t.title)).toEqual(['Song One', 'Three']);
    expect(tracks[0]).toMatchObject({ artist: 'A', cover: 'b.jpg', id: '1' });
  });

  it('finds a playlist for a search pack and pages through its tracks', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => dzTrack(1000 + i, `S${i}`, `Artist ${i % 9}`));
    const page2 = Array.from({ length: 20 }, (_, i) => dzTrack(2000 + i, `T${i}`, `Artist ${i % 9}`));
    const { fetch, calls } = fakeFetch({
      '/search/playlist': { data: [{ id: 7, title: 'tiny', nb_tracks: 5 }, { id: 42, title: '80s hits', nb_tracks: 120 }] },
      '/playlist/42/tracks?limit=100&index=0': { data: page1, next: 'more' },
      '/playlist/42/tracks?limit=100&index=100': { data: page2 },
    });
    const tracks = await new DeezerProvider(fetch).getTracks({ kind: 'playlistSearch', id: '80s hits', label: '80s' });
    expect(tracks).toHaveLength(120);
    expect(calls.some((c) => c.includes('/playlist/7/'))).toBe(false); // too small, skipped
  });

  it('retries when Deezer reports its rate limit', async () => {
    vi.useFakeTimers();
    let n = 0;
    const { fetch } = fakeFetch({
      '/artist/5/top': () =>
        n++ === 0 ? { error: { type: 'Exception', message: 'Quota limit exceeded', code: 4 } } : { data: [dzTrack(1, 'Hit', 'Five')] },
    });
    const p = new DeezerProvider(fetch).getTracks({ kind: 'artist', id: '5', label: 'Five' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(await p).toHaveLength(1);
    vi.useRealTimers();
  });

  it('refreshes preview links that are about to expire', async () => {
    const soon = Math.floor(Date.now() / 1000) + 60;
    const later = Math.floor(Date.now() / 1000) + 3600;
    const { fetch, calls } = fakeFetch({
      '/track/9': dzTrack(9, 'Nine', 'N', `https://cdnt-preview.dzcdn.net/9.mp3?hdnea=exp=${later}~acl=x`),
    });
    const dz = new DeezerProvider(fetch);
    const fresh = { id: '9', title: 'Nine', artist: 'N', album: '', cover: '', previewUrl: `https://x/9.mp3?hdnea=exp=${later}` };
    expect(await dz.getFreshPreview(fresh)).toBe(fresh.previewUrl);
    expect(calls).toHaveLength(0);
    const stale = { ...fresh, previewUrl: `https://x/9.mp3?hdnea=exp=${soon}` };
    expect(await dz.getFreshPreview(stale)).toContain(`exp=${later}`);
    expect(calls).toHaveLength(1);
  });

  it('resolves pasted links to playlists, albums and artists', async () => {
    const { fetch } = fakeFetch({
      '/playlist/123': { id: 123, title: 'Road Trip', nb_tracks: 50 },
      '/album/77': { id: 77, title: 'Thriller', artist: { id: 1, name: 'Michael Jackson' } },
      '/artist/27': { id: 27, name: 'Daft Punk' },
    });
    const dz = new DeezerProvider(fetch);
    expect(await dz.resolveLink('https://www.deezer.com/en/playlist/123?utm=x')).toEqual({ kind: 'playlist', id: '123', label: 'Road Trip' });
    expect(await dz.resolveLink('https://www.deezer.com/album/77')).toEqual({ kind: 'album', id: '77', label: 'Thriller – Michael Jackson' });
    expect(await dz.resolveLink('deezer.com/fr/artist/27')).toEqual({ kind: 'artist', id: '27', label: 'Daft Punk' });
    expect(await dz.resolveLink('https://example.com/whatever')).toBeNull();
  });

  it('only follows short links on Deezer hosts', async () => {
    const { fetch, calls } = fakeFetch({});
    const dz = new DeezerProvider(fetch);
    expect(await dz.resolveLink('https://evil.example/s/abc')).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('searches artists, playlists and albums together', async () => {
    const { fetch } = fakeFetch({
      '/search/playlist': { data: [{ id: 1, title: 'ABBA Gold', nb_tracks: 19, user: { name: 'Deezer' } }] },
      '/search/artist': { data: [{ id: 2, name: 'ABBA', nb_fan: 5_300_000 }] },
      '/search/album': { data: [{ id: 3, title: 'Arrival', artist: { id: 2, name: 'ABBA' }, nb_tracks: 10 }] },
    });
    const results = await new DeezerProvider(fetch).search('abba');
    expect(results.map((r) => r.source.kind)).toEqual(['artist', 'playlist', 'album']);
    expect(results[0].subtitle).toContain('5.3M fans');
  });
});
