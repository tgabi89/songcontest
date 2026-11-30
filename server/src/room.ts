import { randomBytes, randomUUID } from 'node:crypto';
import {
  AVATARS,
  CURATED_PLAYLISTS,
  MIXES,
  fallbackQueryFor,
  LIMITS,
  PLAYER_COLORS,
  type FinalStats,
  type GameSettings,
  type Phase,
  type PlayerPublic,
  type RevealPublic,
  type RoomView,
  type RoundResult,
  type SourceRef,
  type TrackInfo,
} from '../../shared/types.js';
import type { MusicProvider, Track } from './music/provider.js';
import { isLikelyEnglish } from './music/language.js';
import { cleanTitle } from './music/text.js';
import { buildRound, buildRounds, type PreparedRound } from './questions.js';
import { selectTracks, type WeightedPool } from './selection.js';
import { scoreAnswer } from './scoring.js';

export interface Player {
  id: string;
  token: string;
  name: string;
  avatar: string;
  color: string;
  score: number;
  pastTotal: number;
  gamesPlayed: number;
  streak: number;
  bestStreak: number;
  fastestMs: number | null;
  sockets: Set<string>;
  /** Took part in the current game (present at the start or joined later). */
  inGame: boolean;
  joinedAt: number;
  disconnectedAt: number | null;
}

interface Answer {
  choice: number;
  timeMs: number;
}

interface CurrentRound {
  index: number;
  startsAt: number;
  endsAt: number;
  openedAt: number | null;
  previewUrl: string;
  answers: Map<string, Answer>;
}

export interface RoomEvents {
  /** Something changed: send fresh state to everyone in the room. */
  change(room: Room): void;
  /** Someone answered: send the lightweight progress update. */
  progress(room: Room): void;
}

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const GRACE_MS = 400;
const ALL_ANSWERED_DELAY_MS = 700;
const MAX_RTT_COMPENSATION_MS = 400;

export function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LIMITS.nameMaxLength);
}

export class Room {
  readonly hostToken = randomBytes(18).toString('base64url');
  readonly createdAt = Date.now();
  settings: GameSettings;
  phase: Phase = 'lobby';
  players = new Map<string, Player>();
  hostSockets = new Set<string>();
  gameNumber = 0;
  gameStartedAt: number | null = null;
  notice: string | null = null;
  emptySince: number | null = Date.now();
  closed = false;

  private rounds: PreparedRound[] = [];
  private spares: Track[] = [];
  private pool: Track[] = [];
  private fallback: Track[] = [];
  private roundIndex = -1;
  private current: CurrentRound | null = null;
  private reveal: RevealPublic | null = null;
  private final: FinalStats | null = null;
  private history: TrackInfo[] = [];
  private scoresCommitted = true;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private previews = new Map<string, Promise<string | null>>();
  /** The next round's clip once it has been fetched, for preloading during the reveal. */
  private nextPreview: { index: number; url: string } | null = null;
  private refreshing: Promise<void> | null = null;
  private lastRefreshAt = 0;
  private banned = new Set<string>();
  /** Bumped whenever the game is restarted/ended so stale async work stops. */
  private gen = 0;
  private advancing = false;

  constructor(
    readonly code: string,
    private provider: MusicProvider,
    private events: RoomEvents,
    defaults: GameSettings,
  ) {
    this.settings = structuredClone(defaults);
  }

  // ---------- players ----------

  addPlayer(rawName: unknown, rawAvatar: unknown): Result<{ player: Player }> {
    const name = sanitizeName(rawName);
    if (!name) return { ok: false, error: 'Please enter a name' };
    if (this.closed) return { ok: false, error: 'This game has ended' };
    if (this.players.size >= this.settings.maxPlayers) {
      // In the lobby, make room by dropping someone who already left.
      const gone = [...this.players.values()]
        .filter((p) => p.sockets.size === 0)
        .sort((a, b) => (a.disconnectedAt ?? 0) - (b.disconnectedAt ?? 0))[0];
      if (this.phase === 'lobby' && gone) this.players.delete(gone.id);
      else return { ok: false, error: `This game is full (${this.settings.maxPlayers} players)` };
    }
    const avatar = typeof rawAvatar === 'string' && AVATARS.includes(rawAvatar)
      ? rawAvatar
      : AVATARS[Math.floor(Math.random() * AVATARS.length)];
    const usedColors = new Set([...this.players.values()].map((p) => p.color));
    const color = PLAYER_COLORS.find((c) => !usedColors.has(c)) ?? PLAYER_COLORS[this.players.size % PLAYER_COLORS.length];
    const player: Player = {
      id: randomUUID(),
      token: randomBytes(18).toString('base64url'),
      name: this.uniqueName(name),
      avatar,
      color,
      score: 0,
      pastTotal: 0,
      gamesPlayed: 0,
      streak: 0,
      bestStreak: 0,
      fastestMs: null,
      sockets: new Set(),
      inGame: this.isPlaying(),
      joinedAt: Date.now(),
      disconnectedAt: null,
    };
    this.players.set(player.id, player);
    return { ok: true, player };
  }

  private uniqueName(name: string): string {
    const taken = new Set([...this.players.values()].map((p) => p.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let i = 2; ; i++) {
      const suffix = ` ${i}`;
      const candidate = name.slice(0, LIMITS.nameMaxLength - suffix.length) + suffix;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }

  resumePlayer(playerId: string, token: string): Result<{ player: Player }> {
    if (this.banned.has(token)) return { ok: false, error: 'You were removed from this game' };
    const p = this.players.get(playerId);
    if (!p || p.token !== token) return { ok: false, error: 'Player not found' };
    return { ok: true, player: p };
  }

  attachPlayerSocket(player: Player, socketId: string) {
    player.sockets.add(socketId);
    player.disconnectedAt = null;
    if (this.isPlaying()) player.inGame = true;
    this.emptySince = null;
    this.changed();
  }

  attachHostSocket(socketId: string) {
    this.hostSockets.add(socketId);
    this.emptySince = null;
    this.changed();
  }

  detachSocket(socketId: string) {
    let touched = this.hostSockets.delete(socketId);
    for (const p of this.players.values()) {
      if (p.sockets.delete(socketId)) {
        touched = true;
        if (p.sockets.size === 0) p.disconnectedAt = Date.now();
      }
    }
    if (!touched) return;
    if (this.socketCount() === 0) this.emptySince = Date.now();
    this.changed();
    if (this.phase === 'question') this.checkAllAnswered();
  }

  removePlayer(playerId: string): Player | null {
    const p = this.players.get(playerId);
    if (!p) return null;
    this.players.delete(playerId);
    this.changed();
    if (this.phase === 'question') this.checkAllAnswered();
    return p;
  }

  kick(playerId: string): Player | null {
    const p = this.players.get(playerId);
    if (p) this.banned.add(p.token);
    return this.removePlayer(playerId);
  }

  socketCount(): number {
    let n = this.hostSockets.size;
    for (const p of this.players.values()) n += p.sockets.size;
    return n;
  }

  // ---------- settings & lifecycle ----------

  setSettings(settings: GameSettings): Result {
    if (this.phase !== 'lobby' && this.phase !== 'final') return { ok: false, error: 'Settings are locked during a game' };
    this.settings = structuredClone(settings);
    this.notice = null;
    this.changed();
    return { ok: true };
  }

  isPlaying(): boolean {
    return this.phase !== 'lobby' && this.phase !== 'final';
  }

  async start(): Promise<Result> {
    if (this.isPlaying()) return { ok: false, error: 'A game is already running' };
    if (this.connectedPlayers().length === 0) return { ok: false, error: 'Wait for at least one player to join' };
    if (this.settings.sources.length === 0) return { ok: false, error: 'Pick at least one music pack' };

    const gen = ++this.gen;
    this.clearTimer();
    this.phase = 'loading';
    this.notice = null;
    this.reveal = null;
    this.final = null;
    this.current = null;
    this.changed();

    // Mixes expand into weighted parts; every selected pack is one share.
    const parts = expandSources(this.settings.sources);
    const settled = await Promise.allSettled(parts.map((p) => this.loadSource(p.source)));
    if (gen !== this.gen) return { ok: false, error: 'Cancelled' };
    const failed = settled.find((s): s is PromiseRejectedResult => s.status === 'rejected');
    const keep = (tracks: Track[]) =>
      this.settings.englishOnly ? tracks.filter((t) => isLikelyEnglish(t.title, t.artist)) : tracks;
    const pools: WeightedPool[] = parts
      .map((p, i) => ({ weight: p.weight, tracks: settled[i].status === 'fulfilled' ? keep(settled[i].value) : [] }))
      .filter((p) => p.tracks.length > 0);
    const pool = pools.flatMap((p) => p.tracks);

    // Extra wrong-answer material when the packs are small: English hits.
    let fallback: Track[] = [];
    const artists = new Set(pool.map((t) => t.artist.toLowerCase()));
    if (pool.length < this.settings.rounds + 8 || artists.size < 6) {
      const top = CURATED_PLAYLISTS.topUsa;
      fallback = keep(await this.loadSource({ kind: 'playlist', id: top.id, label: top.label }).catch(() => [] as Track[]));
      if (gen !== this.gen) return { ok: false, error: 'Cancelled' };
    }

    // Pick songs by pack weight and difficulty mix, then build the questions
    // (wrong answers come from the same packs so they sound plausible).
    const { selected, rest } = selectTracks(pools, this.settings.rounds, this.settings.difficulty);
    const { rounds, spares } = buildRounds([...selected, ...rest], selected.length, this.settings.questionType, fallback, Math.random, false);
    if (rounds.length === 0) {
      this.phase = this.gameNumber > 0 ? 'final' : 'lobby';
      this.notice = failed
        ? `Couldn't load songs (${String(failed.reason?.message ?? failed.reason)}). Check your connection or try other packs.`
        : 'No playable songs found in these packs. Try different packs.';
      this.changed();
      return { ok: false, error: this.notice };
    }

    this.pool = pool;
    this.fallback = fallback;
    this.rounds = rounds;
    this.spares = spares;
    this.previews.clear();
    this.nextPreview = null;
    this.notice = rounds.length < this.settings.rounds
      ? `Only ${rounds.length} songs were available, so this game has ${rounds.length} rounds.`
      : failed
        ? 'Some packs could not be loaded and were skipped.'
        : null;

    for (const p of this.players.values()) {
      p.score = 0;
      p.streak = 0;
      p.bestStreak = 0;
      p.fastestMs = null;
      p.inGame = p.sockets.size > 0;
    }
    this.scoresCommitted = false;
    this.gameNumber++;
    this.history = [];
    this.roundIndex = -1;
    this.gameStartedAt = Date.now();
    this.prefetch(0);
    await this.nextRound();
    return { ok: true };
  }

  /** Host pressed "next": skip the rest of a question, or move on from a reveal. */
  next(): Result {
    if (this.phase === 'question') this.closeQuestion();
    else if (this.phase === 'reveal') void this.nextRound();
    else return { ok: false, error: 'Nothing to skip right now' };
    return { ok: true };
  }

  end(): Result {
    if (!this.isPlaying()) return { ok: false, error: 'No game is running' };
    this.gen++;
    this.finish('The host ended the game.');
    return { ok: true };
  }

  playAgain(): Result {
    if (this.isPlaying()) return { ok: false, error: 'A game is already running' };
    this.gen++;
    this.clearTimer();
    this.phase = 'lobby';
    this.current = null;
    this.reveal = null;
    this.final = null;
    this.notice = null;
    for (const p of this.players.values()) {
      p.score = 0;
      p.streak = 0;
    }
    this.changed();
    return { ok: true };
  }

  close() {
    this.gen++;
    this.closed = true;
    this.clearTimer();
  }

  /** Load a pack; curated playlists fall back to a search if Deezer removed them. */
  private async loadSource(source: SourceRef): Promise<Track[]> {
    const fallbackQuery = source.kind === 'playlist' ? fallbackQueryFor(source.id) : null;
    try {
      const tracks = await this.provider.getTracks(source);
      if (tracks.length >= 15 || !fallbackQuery) return tracks;
    } catch (e) {
      if (!fallbackQuery) throw e;
    }
    return this.provider.getTracks({ kind: 'playlistSearch', id: fallbackQuery, label: source.label });
  }

  // ---------- rounds ----------

  private timeUp(): boolean {
    const limit = this.settings.timeLimitMinutes;
    return limit > 0 && this.gameStartedAt !== null && Date.now() - this.gameStartedAt >= limit * 60_000;
  }

  private previewFor(track: Track): Promise<string | null> {
    let p = this.previews.get(track.id);
    if (!p) {
      p = this.provider.getFreshPreview(track).catch(() => null);
      this.previews.set(track.id, p);
    }
    return p;
  }

  private prefetch(index: number) {
    const r = this.rounds[index];
    if (!r) return;
    void this.previewFor(r.track).then((url) => {
      if (url && this.rounds[index]?.track.id === r.track.id) this.nextPreview = { index, url };
    });
  }

  /** Resolve a playable clip for a round, swapping in spare songs if needed. */
  private async ensurePreview(index: number): Promise<string | null> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const round = this.rounds[index];
      if (!round) return null;
      const url = await Promise.race([
        this.previewFor(round.track),
        new Promise<null>((r) => setTimeout(() => r(null), 6000)),
      ]);
      this.previews.delete(round.track.id);
      if (url) return url;
      let replaced = false;
      while (this.spares.length && !replaced) {
        const rebuilt = buildRound(this.spares.shift()!, round.kind, this.pool, this.fallback);
        if (rebuilt) {
          this.rounds[index] = rebuilt;
          replaced = true;
        }
      }
      if (!replaced) return null;
    }
    return null;
  }

  private async nextRound(): Promise<void> {
    if (this.advancing) return;
    this.advancing = true;
    try {
      this.clearTimer();
      const gen = this.gen;
      const index = this.roundIndex + 1;
      if (index >= this.rounds.length) return this.finish(null);
      if (this.timeUp()) return this.finish("Time's up! The game reached its time limit.");

      const url = await this.ensurePreview(index);
      if (gen !== this.gen) return;
      if (!url) {
        this.rounds.splice(index, 1);
        this.advancing = false;
        return this.nextRound();
      }

      const countdown = index === 0 ? LIMITS.firstCountdownMs : LIMITS.countdownMs;
      const startsAt = Date.now() + countdown;
      this.roundIndex = index;
      this.current = {
        index,
        startsAt,
        endsAt: startsAt + this.settings.answerSeconds * 1000,
        openedAt: null,
        previewUrl: url,
        answers: new Map(),
      };
      this.reveal = null;
      this.phase = 'countdown';
      this.changed();
      this.timer = setTimeout(() => this.openQuestion(), countdown);
    } finally {
      this.advancing = false;
    }
  }

  private openQuestion() {
    if (!this.current) return;
    this.phase = 'question';
    this.current.openedAt = Date.now();
    this.changed();
    this.prefetch(this.roundIndex + 1);
    this.timer = setTimeout(() => this.closeQuestion(), Math.max(0, this.current.endsAt - Date.now()) + GRACE_MS);
  }

  /**
   * A screen could not play the current clip (expired or broken link): fetch a
   * fresh link and send it to everyone. Requests from many screens at once are
   * merged, and repeated requests within a few seconds are ignored.
   */
  async refreshPreview(round: number): Promise<Result<{ refreshed: boolean }>> {
    const cur = this.current;
    if (!cur || cur.index !== round || (this.phase !== 'countdown' && this.phase !== 'question')) {
      return { ok: false, error: 'This song is not playing' };
    }
    if (this.refreshing) {
      await this.refreshing;
      return { ok: true, refreshed: false };
    }
    if (Date.now() - this.lastRefreshAt < 4000) return { ok: true, refreshed: false };
    this.lastRefreshAt = Date.now();
    let refreshed = false;
    this.refreshing = (async () => {
      const url = await this.provider.getFreshPreview(this.rounds[cur.index].track, true).catch(() => null);
      if (url && this.current === cur && url !== cur.previewUrl) {
        cur.previewUrl = url;
        refreshed = true;
        this.changed();
      }
    })().finally(() => {
      this.refreshing = null;
    });
    await this.refreshing;
    return { ok: true, refreshed };
  }

  answer(playerId: string, round: number, choice: number, rtt: number | null): Result {
    const cur = this.current;
    const player = this.players.get(playerId);
    if (!player) return { ok: false, error: 'Player not found' };
    if (this.phase !== 'question' || !cur || cur.index !== round || cur.openedAt === null) {
      return { ok: false, error: 'Too late for this song' };
    }
    const options = this.rounds[cur.index].options;
    if (!Number.isInteger(choice) || choice < 0 || choice >= options.length) return { ok: false, error: 'Invalid answer' };
    if (cur.answers.has(playerId)) return { ok: false, error: 'You already answered' };
    const now = Date.now();
    if (now > cur.endsAt + GRACE_MS) return { ok: false, error: 'Too late for this song' };

    // Options reach a phone half a round trip after we send them, and the tap
    // takes another half to come back, so subtract the measured round trip.
    const compensation = Math.min(MAX_RTT_COMPENSATION_MS, Math.max(0, rtt ?? 0));
    const answerMs = this.settings.answerSeconds * 1000;
    const timeMs = Math.min(answerMs, Math.max(0, now - cur.openedAt - compensation));
    cur.answers.set(playerId, { choice, timeMs });
    player.inGame = true;
    this.events.progress(this);
    this.checkAllAnswered();
    return { ok: true };
  }

  private checkAllAnswered() {
    const cur = this.current;
    if (this.phase !== 'question' || !cur || cur.answers.size === 0) return;
    const waiting = this.connectedPlayers().some((p) => !cur.answers.has(p.id));
    if (waiting) return;
    this.clearTimer();
    this.timer = setTimeout(() => this.closeQuestion(), ALL_ANSWERED_DELAY_MS);
  }

  private closeQuestion() {
    const cur = this.current;
    if (this.phase !== 'question' || !cur) return;
    this.clearTimer();
    const round = this.rounds[cur.index];
    const answerMs = this.settings.answerSeconds * 1000;
    const counts = round.options.map(() => 0);
    const results: RoundResult[] = [];

    for (const p of this.players.values()) {
      const a = cur.answers.get(p.id);
      if (a) counts[a.choice]++;
      if (!a && !p.inGame) continue;
      const correct = a?.choice === round.correctIndex;
      const { points, streak } = scoreAnswer({ correct, timeMs: a?.timeMs ?? null, answerMs, streakBefore: p.streak });
      p.score += points;
      p.streak = streak;
      p.bestStreak = Math.max(p.bestStreak, streak);
      if (correct && a && (p.fastestMs === null || a.timeMs < p.fastestMs)) p.fastestMs = a.timeMs;
      results.push({ playerId: p.id, choice: a?.choice ?? null, correct, points, timeMs: a?.timeMs ?? null });
    }

    const track = trackInfo(round.track);
    this.history.push(track);
    const revealMs = this.settings.revealSeconds * 1000;
    const isLast = cur.index >= this.rounds.length - 1 || this.timeUp();
    this.reveal = {
      correctIndex: round.correctIndex,
      track,
      counts,
      results,
      nextAt: revealMs > 0 ? Date.now() + revealMs : null,
      isLast,
    };
    this.phase = 'reveal';
    this.changed();
    if (revealMs > 0) this.timer = setTimeout(() => void this.nextRound(), revealMs);
  }

  private finish(notice: string | null) {
    this.clearTimer();
    if (!this.scoresCommitted) {
      for (const p of this.players.values()) {
        if (!p.inGame) continue;
        p.pastTotal += p.score;
        p.gamesPlayed++;
      }
      this.scoresCommitted = true;
    }
    const inGame = [...this.players.values()].filter((p) => p.inGame);
    const fastest = inGame
      .filter((p) => p.fastestMs !== null)
      .sort((a, b) => a.fastestMs! - b.fastestMs!)[0];
    const streaky = inGame.filter((p) => p.bestStreak > 1).sort((a, b) => b.bestStreak - a.bestStreak)[0];
    this.final = {
      fastest: fastest ? { playerId: fastest.id, timeMs: fastest.fastestMs! } : null,
      longestStreak: streaky ? { playerId: streaky.id, streak: streaky.bestStreak } : null,
      songs: this.history.slice(),
    };
    this.phase = 'final';
    this.current = null;
    if (notice) this.notice = notice;
    this.changed();
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private changed() {
    if (!this.closed) this.events.change(this);
  }

  connectedPlayers(): Player[] {
    return [...this.players.values()].filter((p) => p.sockets.size > 0);
  }

  // ---------- views ----------

  progressInfo() {
    const cur = this.current;
    const answeredIds = cur ? [...cur.answers.keys()] : [];
    return {
      round: cur?.index ?? -1,
      answeredCount: answeredIds.length,
      eligibleCount: this.eligibleCount(),
      answeredIds,
    };
  }

  private eligibleCount(): number {
    const cur = this.current;
    let n = 0;
    for (const p of this.players.values()) if (p.sockets.size > 0 || cur?.answers.has(p.id)) n++;
    return n;
  }

  private publicPlayers(): PlayerPublic[] {
    const cur = this.current;
    return [...this.players.values()]
      .map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        color: p.color,
        score: p.score,
        totalScore: p.pastTotal + (this.scoresCommitted ? 0 : p.score),
        gamesPlayed: p.gamesPlayed,
        streak: p.streak,
        connected: p.sockets.size > 0,
        answered: !!cur?.answers.has(p.id),
      }))
      .sort((a, b) => b.score - a.score || b.totalScore - a.totalScore || a.name.localeCompare(b.name));
  }

  /** Personalised state for the host and for every player. */
  views(): { host: RoomView; players: Map<string, RoomView> } {
    const players = this.publicPlayers();
    const cur = this.current;
    const showOptions = this.phase === 'question' || this.phase === 'reveal';
    const baseRound = cur
      ? {
          index: cur.index,
          total: this.rounds.length,
          kind: this.rounds[cur.index].kind,
          difficulty: this.rounds[cur.index].track.tier,
          startsAt: cur.startsAt,
          endsAt: cur.endsAt,
          options: showOptions ? this.rounds[cur.index].options : undefined,
          answeredCount: cur.answers.size,
          eligibleCount: this.eligibleCount(),
        }
      : null;
    const mode = this.settings.audioMode;
    const next = this.nextPreview;
    const preloadUrl =
      this.phase === 'reveal' && cur && next && next.index === cur.index + 1 && this.rounds[next.index] ? next.url : undefined;
    const base = {
      code: this.code,
      phase: this.phase,
      settings: this.settings,
      players,
      hostConnected: this.hostSockets.size > 0,
      gameNumber: this.gameNumber,
      gameStartedAt: this.gameStartedAt,
      reveal: this.reveal,
      final: this.phase === 'final' ? this.final : null,
      serverNow: Date.now(),
    };
    const plays = (host: boolean) => (host ? mode === 'host' || mode === 'both' : mode === 'players' || mode === 'both');
    const audioFor = (host: boolean) => (cur && plays(host) ? cur.previewUrl : undefined);

    const host: RoomView = {
      ...base,
      role: 'host',
      round: baseRound && { ...baseRound, previewUrl: audioFor(true), preloadUrl: plays(true) ? preloadUrl : undefined },
      me: null,
      notice: this.notice,
    };

    const playerRound = baseRound && { ...baseRound, previewUrl: audioFor(false), preloadUrl: plays(false) ? preloadUrl : undefined };
    const ranks = new Map<string, number>();
    players.forEach((p, i) => {
      const prev = players[i - 1];
      ranks.set(p.id, prev && prev.score === p.score ? ranks.get(prev.id)! : i + 1);
    });
    const out = new Map<string, RoomView>();
    for (const p of this.players.values()) {
      out.set(p.id, {
        ...base,
        role: 'player',
        round: playerRound,
        me: {
          id: p.id,
          choice: cur?.answers.get(p.id)?.choice ?? null,
          lastResult: this.reveal?.results.find((r) => r.playerId === p.id) ?? null,
          rank: ranks.get(p.id) ?? players.length,
        },
        notice: null,
      });
    }
    return { host, players: out };
  }
}

function trackInfo(t: Track): TrackInfo {
  return { title: cleanTitle(t.title), artist: t.artist, album: t.album, cover: t.cover, link: t.link };
}

/** Turn the selected packs into weighted sources; a mix counts as one share split across its parts. */
export function expandSources(sources: SourceRef[]): { source: SourceRef; weight: number }[] {
  return sources.flatMap((s) => {
    if (s.kind !== 'mix') return [{ source: s, weight: 1 }];
    const mix = MIXES[s.id];
    if (!mix) return [];
    const total = mix.parts.reduce((a, p) => a + p.weight, 0) || 1;
    return mix.parts.map((p) => ({ source: p.source, weight: p.weight / total }));
  });
}
