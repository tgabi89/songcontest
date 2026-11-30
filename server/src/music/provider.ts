import type { SourceRef } from '../../../shared/types.js';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  cover: string;
  previewUrl: string;
  link?: string;
}

export interface SearchResult {
  source: SourceRef;
  subtitle: string;
  cover: string;
}

export interface MusicProvider {
  readonly name: string;
  /** All playable tracks for a source (tracks without a preview are dropped). */
  getTracks(source: SourceRef): Promise<Track[]>;
  /**
   * Fresh, playable preview URL for a track (catalogue URLs can expire).
   * With `force`, always ask the catalogue for a new link.
   */
  getFreshPreview(track: Track, force?: boolean): Promise<string | null>;
  search(query: string): Promise<SearchResult[]>;
  /** Turn a pasted link (playlist/album/artist) into a source. */
  resolveLink(url: string): Promise<SourceRef | null>;
}
