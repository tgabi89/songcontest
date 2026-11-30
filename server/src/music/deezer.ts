import type { SourceRef } from '../../../shared/types.js';
import type { MusicProvider, SearchResult, Track } from './provider.js';

const API = 'https://api.deezer.com';
const TRACK_CACHE_MS = 30 * 60_000;
const MAX_PLAYLIST_TRACKS = 400;

interface DzArtist { id: number; name: string; picture_medium?: string; nb_fan?: number }
interface DzAlbum { id: number; title: string; cover_medium?: string; cover_big?: string; artist?: DzArtist; nb_tracks?: number }
interface DzTrack {
  id: number;
  title: string;
  title_short?: string;
  preview?: string;
  link?: string;
  readable?: boolean;
  rank?: number;
  artist: DzArtist;
  album?: DzAlbum;
}
interface DzPlaylist { id: number; title: string; nb_tracks: number; picture_medium?: string; user?: { name: string } }
interface DzList<T> { data: T[]; total?: number; next?: string }
interface DzError { error: { type: string; message: string; code: number } }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class DeezerProvider implements MusicProvider {
  readonly name = 'deezer';
  private cache = new Map<string, { at: number; tracks: Track[] }>();

  constructor(private fetchImpl: typeof fetch = fetch) {}

  private async api<T>(path: string): Promise<T> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await this.fetchImpl(API + path, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`Deezer HTTP ${res.status}`);
      const json = (await res.json()) as T | DzError;
      if (json && typeof json === 'object' && 'error' in json && json.error) {
        // Code 4 = quota exceeded (50 requests / 5 s). Back off and retry.
        if (json.error.code === 4) {
          await sleep(1200 * (attempt + 1));
          continue;
        }
        throw new Error(`Deezer: ${json.error.message}`);
      }
      return json as T;
    }
    throw new Error('Deezer is busy, try again in a moment');
  }

  private mapTrack(t: DzTrack, album?: DzAlbum): Track | null {
    if (!t.preview || t.readable === false) return null;
    const a = t.album ?? album;
    return {
      id: String(t.id),
      title: t.title_short || t.title,
      artist: t.artist?.name ?? 'Unknown artist',
      album: a?.title ?? '',
      cover: a?.cover_big || a?.cover_medium || '',
      previewUrl: t.preview,
      link: t.link,
      rank: typeof t.rank === 'number' ? t.rank : undefined,
    };
  }

  async getTracks(source: SourceRef): Promise<Track[]> {
    const key = `${source.kind}:${source.id}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TRACK_CACHE_MS) return hit.tracks;
    const tracks = await this.loadTracks(source);
    this.cache.set(key, { at: Date.now(), tracks });
    return tracks;
  }

  private async loadTracks(source: SourceRef): Promise<Track[]> {
    switch (source.kind) {
      case 'mix':
        // Mixes are expanded into their parts by the game before loading.
        return [];
      case 'chart': {
        const list = await this.api<DzList<DzTrack>>(`/chart/${encodeURIComponent(source.id)}/tracks?limit=100`);
        let tracks = this.mapAll(list.data);
        if (tracks.length < 30 && source.id !== '0') {
          // Some genre charts are short; top up from a matching playlist.
          const extra = await this.loadTracks({ kind: 'playlistSearch', id: `${source.label} hits`, label: source.label }).catch(() => []);
          tracks = dedupe([...tracks, ...extra]);
        }
        return tracks;
      }
      case 'playlistSearch': {
        const found = await this.api<DzList<DzPlaylist>>(`/search/playlist?q=${encodeURIComponent(source.id)}&limit=10`);
        const candidates = found.data.filter((p) => p.nb_tracks >= 25);
        const picks = (candidates.length ? candidates : found.data).slice(0, 2);
        let tracks: Track[] = [];
        for (const p of picks) {
          tracks = dedupe([...tracks, ...(await this.playlistTracks(String(p.id)))]);
          if (tracks.length >= 60) break;
        }
        return tracks;
      }
      case 'playlist':
        return this.playlistTracks(source.id);
      case 'album': {
        const album = await this.api<DzAlbum & { tracks: DzList<DzTrack> }>(`/album/${encodeURIComponent(source.id)}`);
        return this.mapAll(album.tracks?.data ?? [], album);
      }
      case 'artist': {
        const top = await this.api<DzList<DzTrack>>(`/artist/${encodeURIComponent(source.id)}/top?limit=60`);
        return this.mapAll(top.data);
      }
    }
  }

  private async playlistTracks(id: string): Promise<Track[]> {
    const out: Track[] = [];
    for (let index = 0; index < MAX_PLAYLIST_TRACKS; index += 100) {
      const page = await this.api<DzList<DzTrack>>(`/playlist/${encodeURIComponent(id)}/tracks?limit=100&index=${index}`);
      out.push(...this.mapAll(page.data));
      if (!page.next || page.data.length === 0) break;
    }
    return dedupe(out);
  }

  private mapAll(list: DzTrack[], album?: DzAlbum): Track[] {
    return dedupe(list.map((t) => this.mapTrack(t, album)).filter((t): t is Track => t !== null));
  }

  async getFreshPreview(track: Track, force = false): Promise<string | null> {
    // Deezer preview links are signed and expire. Reuse one only if it has
    // a few minutes left, otherwise ask the API for a new one.
    if (!force && expiresInMs(track.previewUrl) > 3 * 60_000) return track.previewUrl;
    try {
      const t = await this.api<DzTrack>(`/track/${encodeURIComponent(track.id)}`);
      if (!t.preview || t.readable === false) return null;
      track.previewUrl = t.preview;
      return t.preview;
    } catch {
      return null;
    }
  }

  async search(query: string): Promise<SearchResult[]> {
    const q = encodeURIComponent(query);
    const [playlists, artists, albums] = await Promise.all([
      this.api<DzList<DzPlaylist>>(`/search/playlist?q=${q}&limit=8`).catch(() => ({ data: [] as DzPlaylist[] })),
      this.api<DzList<DzArtist>>(`/search/artist?q=${q}&limit=4`).catch(() => ({ data: [] as DzArtist[] })),
      this.api<DzList<DzAlbum>>(`/search/album?q=${q}&limit=4`).catch(() => ({ data: [] as DzAlbum[] })),
    ]);
    return [
      ...artists.data.map((a) => ({
        source: { kind: 'artist' as const, id: String(a.id), label: a.name },
        subtitle: `Artist · top songs${a.nb_fan ? ` · ${formatCount(a.nb_fan)} fans` : ''}`,
        cover: a.picture_medium ?? '',
      })),
      ...playlists.data.map((p) => ({
        source: { kind: 'playlist' as const, id: String(p.id), label: p.title },
        subtitle: `Playlist · ${p.nb_tracks} songs${p.user?.name ? ` · ${p.user.name}` : ''}`,
        cover: p.picture_medium ?? '',
      })),
      ...albums.data.map((a) => ({
        source: { kind: 'album' as const, id: String(a.id), label: `${a.title}${a.artist ? ` – ${a.artist.name}` : ''}` },
        subtitle: `Album${a.nb_tracks ? ` · ${a.nb_tracks} songs` : ''}`,
        cover: a.cover_medium ?? '',
      })),
    ];
  }

  async resolveLink(input: string): Promise<SourceRef | null> {
    let url = input.trim();
    let match = matchDeezerPath(url);
    if (!match && isDeezerShortLink(url)) {
      // Short share links redirect to the full URL.
      const res = await this.fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(8000) });
      url = res.url;
      match = matchDeezerPath(url) ?? matchDeezerPath(await res.text().catch(() => ''));
    }
    if (!match && /^\d{3,}$/.test(url)) match = { kind: 'playlist', id: url };
    if (!match) return null;
    const { kind, id } = match;
    if (kind === 'playlist') {
      const p = await this.api<DzPlaylist>(`/playlist/${id}`);
      return { kind, id, label: p.title };
    }
    if (kind === 'album') {
      const a = await this.api<DzAlbum>(`/album/${id}`);
      return { kind, id, label: `${a.title}${a.artist ? ` – ${a.artist.name}` : ''}` };
    }
    const a = await this.api<DzArtist>(`/artist/${id}`);
    return { kind, id, label: a.name };
  }
}

function matchDeezerPath(s: string): { kind: 'playlist' | 'album' | 'artist'; id: string } | null {
  const m = /deezer\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(playlist|album|artist)\/(\d+)/i.exec(s);
  return m ? { kind: m[1].toLowerCase() as 'playlist' | 'album' | 'artist', id: m[2] } : null;
}

function isDeezerShortLink(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' && ['link.deezer.com', 'deezer.page.link', 'dzr.page.link'].includes(u.hostname);
  } catch {
    return false;
  }
}

/** Milliseconds until a signed preview URL expires (Infinity if unsigned). */
export function expiresInMs(url: string): number {
  const m = /exp=(\d{9,})/.exec(url);
  if (!m) return Number.POSITIVE_INFINITY;
  return Number(m[1]) * 1000 - Date.now();
}

function dedupe(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  return tracks.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
}

function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}
