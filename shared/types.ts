// Types shared by the server and the browser client.

export type QuestionType = 'title' | 'artist' | 'both' | 'mixed';
export type RoundKind = Exclude<QuestionType, 'mixed'>;
export type AudioMode = 'host' | 'players' | 'both';

/** A place songs can be pulled from. */
export type SourceRef =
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
  sources: [{ kind: 'chart', id: '0', label: 'Top Hits Now' }],
  rounds: 15,
  answerSeconds: 20,
  revealSeconds: 8,
  timeLimitMinutes: 25,
  questionType: 'title',
  audioMode: 'host',
  maxPlayers: LIMITS.maxPlayers,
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
  group: 'Charts' | 'Decades' | 'Themes';
}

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
  chart(0, 'Top Hits Now', '🔥'),
  chart(132, 'Pop', '🎤'),
  chart(152, 'Rock', '🎸'),
  chart(116, 'Hip-Hop & Rap', '🎧'),
  chart(113, 'Dance', '🪩'),
  chart(106, 'Electro', '⚡'),
  chart(165, 'R&B', '💜'),
  chart(85, 'Alternative', '🌀'),
  chart(464, 'Metal', '🤘'),
  chart(197, 'Latin', '💃'),
  chart(169, 'Soul & Funk', '🕺'),
  chart(84, 'Country', '🤠'),
  chart(144, 'Reggae', '🌴'),
  chart(129, 'Jazz', '🎷'),
  search('60s hits', '60s', '🌼', 'Decades'),
  search('70s hits', '70s', '🪐', 'Decades'),
  search('80s hits', '80s', '📼', 'Decades'),
  search('90s hits', '90s', '💿', 'Decades'),
  search('2000s hits', '2000s', '📱', 'Decades'),
  search('2010s hits', '2010s', '🎶', 'Decades'),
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
