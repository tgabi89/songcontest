// Types shared by the server and the browser client.

export type QuestionType = 'title' | 'artist' | 'both' | 'mixed';
export type RoundKind = Exclude<QuestionType, 'mixed'>;
export type AudioMode = 'host' | 'players' | 'both';
/** How hard the song selection should be overall. */
export type Difficulty = 'easy' | 'mixed' | 'hard';
/** How well known a single song is, from its popularity within its pack. */
export type Tier = 'easy' | 'medium' | 'hard';

/** A place songs can be pulled from. A "mix" is a weighted blend of several packs (see MIXES). */
export type SourceRef =
  | { kind: 'mix'; id: string; label: string }
  | { kind: 'chart'; id: string; label: string }
  | { kind: 'playlistSearch'; id: string; label: string }
  | { kind: 'playlist'; id: string; label: string }
  | { kind: 'album'; id: string; label: string }
  | { kind: 'artist'; id: string; label: string };

export interface GameSettings {
  sources: SourceRef[];
  /** Number of songs in a game. */
  rounds: number;
  /** Seconds players get to answer each song. */
  answerSeconds: number;
  /** Seconds the answer is shown before moving on. 0 = host advances manually. */
  revealSeconds: number;
  /** Hard cap on the length of a game in minutes. 0 = no limit. */
  timeLimitMinutes: number;
  questionType: QuestionType;
  audioMode: AudioMode;
  maxPlayers: number;
  /** Skip songs that are (very likely) not in English. */
  englishOnly: boolean;
  /** Blend of well-known and less-known songs. */
  difficulty: Difficulty;
}

export const LIMITS = {
  maxPlayers: 35,
  minRounds: 3,
  maxRounds: 60,
  answerSeconds: [10, 15, 20, 25, 30] as const,
  revealSeconds: [0, 5, 8, 12] as const,
  maxTimeLimitMinutes: 90,
  maxSources: 10,
  nameMaxLength: 16,
  countdownMs: 3000,
  firstCountdownMs: 5000,
};

export const DEFAULT_SETTINGS: GameSettings = {
  sources: [{ kind: 'mix', id: 'ages-35-50', label: 'Ages 35–50 mix' }],
  rounds: 15,
  answerSeconds: 20,
  revealSeconds: 8,
  timeLimitMinutes: 25,
  questionType: 'title',
  audioMode: 'host',
  maxPlayers: LIMITS.maxPlayers,
  englishOnly: true,
  difficulty: 'mixed',
};

export type Phase = 'lobby' | 'loading' | 'countdown' | 'question' | 'reveal' | 'final';

export interface PlayerPublic {
  id: string;
  name: string;
  avatar: string;
  color: string;
  /** Score in the current game. */
  score: number;
  /** Score summed over every finished game in this room, plus the current one. */
  totalScore: number;
  gamesPlayed: number;
  streak: number;
  connected: boolean;
  /** True once the player has answered the current round. */
  answered: boolean;
}

export interface TrackInfo {
  title: string;
  artist: string;
  album: string;
  cover: string;
  link?: string;
}

export interface RoundPublic {
  index: number;
  total: number;
  kind: RoundKind;
  /** Server time (ms since epoch) when the clip starts and answers open. */
  startsAt: number;
  /** Server time when answers close. */
  endsAt: number;
  /** Only present once the question phase has started. */
  options?: string[];
  /** How well known this song is (shown on the big screen). */
  difficulty?: Tier;
  /** Only sent to clients that should play the audio. */
  previewUrl?: string;
  /** During the reveal: the next round's clip, so screens can preload it. */
  preloadUrl?: string;
  answeredCount: number;
  eligibleCount: number;
}

export interface RoundResult {
  playerId: string;
  choice: number | null;
  correct: boolean;
  points: number;
  timeMs: number | null;
}

export interface RevealPublic {
  correctIndex: number;
  track: TrackInfo;
  /** How many players picked each option. */
  counts: number[];
  results: RoundResult[];
  /** Server time when the next round starts automatically, if any. */
  nextAt: number | null;
  isLast: boolean;
}

export interface FinalStats {
  fastest: { playerId: string; timeMs: number } | null;
  longestStreak: { playerId: string; streak: number } | null;
  songs: TrackInfo[];
}

export interface MyView {
  id: string;
  choice: number | null;
  lastResult: RoundResult | null;
  rank: number;
}

export interface RoomView {
  code: string;
  role: 'host' | 'player';
  phase: Phase;
  settings: GameSettings;
  players: PlayerPublic[];
  hostConnected: boolean;
  gameNumber: number;
  /** Server time the current game started, for the time-limit display. */
  gameStartedAt: number | null;
  round: RoundPublic | null;
  reveal: RevealPublic | null;
  final: FinalStats | null;
  me: MyView | null;
  /** Non-fatal message for the host, e.g. "Only 8 songs found". */
  notice: string | null;
  serverNow: number;
}

// ---- Socket.IO event contracts ----

export type Ack<T = object> = (res: ({ ok: true } & T) | { ok: false; error: string }) => void;

export interface ClientToServerEvents {
  'host:create': (ack: Ack<{ code: string; hostToken: string }>) => void;
  'host:resume': (p: { code: string; hostToken: string }, ack: Ack) => void;
  'host:settings': (p: { settings: GameSettings }, ack: Ack) => void;
  'host:start': (ack: Ack) => void;
  'host:next': (ack: Ack) => void;
  'host:end': (ack: Ack) => void;
  'host:playAgain': (ack: Ack) => void;
  'host:kick': (p: { playerId: string }, ack: Ack) => void;
  'host:close': (ack: Ack) => void;
  'player:join': (
    p: { code: string; name: string; avatar: string },
    ack: Ack<{ playerId: string; token: string }>,
  ) => void;
  'player:resume': (p: { code: string; playerId: string; token: string }, ack: Ack) => void;
  'player:answer': (p: { round: number; choice: number }, ack: Ack) => void;
  'player:leave': () => void;
  /** A screen could not play the clip: ask the server for a fresh link. */
  'audio:refresh': (p: { round: number }, ack: Ack) => void;
  /** Playback problem report, logged on the server for troubleshooting. */
  'audio:report': (p: { round: number; kind: string; detail?: string }) => void;
  'time:sync': (p: { rtt: number | null }, ack: (serverNow: number) => void) => void;
}

export interface ServerToClientEvents {
  state: (view: RoomView) => void;
  progress: (p: { round: number; answeredCount: number; eligibleCount: number; answeredIds: string[] }) => void;
  kicked: () => void;
  closed: () => void;
}

// ---- Preset song packs ----

export interface PackPreset {
  source: SourceRef;
  emoji: string;
  group: 'Mixes' | 'Charts' | 'Decades' | 'Themes';
}

/**
 * Curated playlists (large US/UK hit collections and Deezer editorial lists),
 * with a search query to fall back on if Deezer ever removes one.
 */
export const CURATED_PLAYLISTS = {
  topUsa: { id: '1313621735', label: 'Top Hits USA', fallbackQuery: 'top usa' },
  topUk: { id: '1111142221', label: 'Top Hits UK', fallbackQuery: 'top uk' },
  hits80s: { id: '1321696237', label: '80s', fallbackQuery: '80s hits' },
  hits90s: { id: '1319830927', label: '90s', fallbackQuery: '90s hits' },
  hits2000s: { id: '1318937087', label: '2000s', fallbackQuery: '2000s hits' },
  hits2010s: { id: '8282573142', label: '2010s', fallbackQuery: '2010s hits' },
} as const;

const playlist = (p: { id: string; label: string }, emoji: string, group: PackPreset['group']): PackPreset => ({
  source: { kind: 'playlist', id: p.id, label: p.label },
  emoji,
  group,
});

/** Fallback search query for a curated playlist id, if it can't be loaded. */
export function fallbackQueryFor(playlistId: string): string | null {
  return Object.values(CURATED_PLAYLISTS).find((p) => p.id === playlistId)?.fallbackQuery ?? null;
}

export interface MixPart {
  source: SourceRef;
  /** Share of the songs taken from this part (relative to the other parts). */
  weight: number;
}

/**
 * Weighted blends of packs. "Ages 35–50" (born ~1976–1991) leans on the songs
 * they grew up with: mostly 90s and 2000s, plus the big 80s and 2010s hits.
 */
export const MIXES: Record<string, { label: string; emoji: string; description: string; parts: MixPart[] }> = {
  'ages-35-50': {
    label: 'Ages 35–50 mix',
    emoji: '🎂',
    description: '90s & 2000s hits with some 80s and 2010s',
    parts: [
      { source: { kind: 'playlist', id: CURATED_PLAYLISTS.hits80s.id, label: '80s hits' }, weight: 15 },
      { source: { kind: 'playlist', id: CURATED_PLAYLISTS.hits90s.id, label: '90s hits' }, weight: 35 },
      { source: { kind: 'playlist', id: CURATED_PLAYLISTS.hits2000s.id, label: '2000s hits' }, weight: 35 },
      { source: { kind: 'playlist', id: CURATED_PLAYLISTS.hits2010s.id, label: '2010s hits' }, weight: 15 },
    ],
  },
};

const chart = (id: number, label: string, emoji: string): PackPreset => ({
  source: { kind: 'chart', id: String(id), label },
  emoji,
  group: 'Charts',
});
const search = (query: string, label: string, emoji: string, group: PackPreset['group']): PackPreset => ({
  source: { kind: 'playlistSearch', id: query, label },
  emoji,
  group,
});

export const PACK_PRESETS: PackPreset[] = [
  ...Object.entries(MIXES).map(([id, m]): PackPreset => ({ source: { kind: 'mix', id, label: m.label }, emoji: m.emoji, group: 'Mixes' })),
  playlist(CURATED_PLAYLISTS.topUsa, '🇺🇸', 'Charts'),
  playlist(CURATED_PLAYLISTS.topUk, '🇬🇧', 'Charts'),
  chart(132, 'Pop', '🎤'),
  chart(152, 'Rock', '🎸'),
  chart(116, 'Hip-Hop & Rap', '🎧'),
  chart(113, 'Dance', '🪩'),
  chart(106, 'Electro', '⚡'),
  chart(165, 'R&B', '💜'),
  chart(85, 'Alternative', '🌀'),
  chart(464, 'Metal', '🤘'),
  chart(169, 'Soul & Funk', '🕺'),
  chart(84, 'Country', '🤠'),
  chart(144, 'Reggae', '🌴'),
  chart(129, 'Jazz', '🎷'),
  chart(197, 'Latin', '💃'),
  search('60s hits', '60s', '🌼', 'Decades'),
  search('70s hits', '70s', '🪐', 'Decades'),
  playlist(CURATED_PLAYLISTS.hits80s, '📼', 'Decades'),
  playlist(CURATED_PLAYLISTS.hits90s, '💿', 'Decades'),
  playlist(CURATED_PLAYLISTS.hits2000s, '📱', 'Decades'),
  playlist(CURATED_PLAYLISTS.hits2010s, '🎶', 'Decades'),
  search('movie soundtrack hits', 'Movie Soundtracks', '🎬', 'Themes'),
  search('disney songs', 'Disney', '🏰', 'Themes'),
  search('tv theme songs', 'TV Themes', '📺', 'Themes'),
  search('eurovision', 'Eurovision', '🇪🇺', 'Themes'),
  search('one hit wonders', 'One-Hit Wonders', '☝️', 'Themes'),
  search('party classics', 'Party Classics', '🎉', 'Themes'),
  search('rock classics', 'Rock Classics', '🎸', 'Themes'),
  search('summer hits', 'Summer Hits', '☀️', 'Themes'),
  search('christmas songs', 'Christmas', '🎄', 'Themes'),
  search('video game music', 'Video Games', '🎮', 'Themes'),
];

export const AVATARS = [
  '🦊', '🐼', '🐸', '🐵', '🦁', '🐯', '🐨', '🐷', '🐙', '🦄',
  '🐧', '🦉', '🐢', '🦖', '🐳', '🦋', '🐝', '🦜', '🐶', '🐱',
  '🐰', '🐻', '🦩', '🦔', '🐲', '👽', '🤖', '👻', '🎃', '🌵',
  '🍕', '🍩', '🌈', '⭐', '🚀',
];

export const PLAYER_COLORS = [
  '#ff5470', '#ffb627', '#2ec4b6', '#4d96ff', '#b388ff', '#ff7ab6',
  '#7ae582', '#ff8c42', '#00bbf9', '#f15bb5', '#9b5de5', '#c0ca33',
];
