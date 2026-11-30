import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { PlayerPublic, RoundKind, Tier } from '../../../shared/types';
import { audio } from '../lib/audio';
import { APP_NAME, APP_OWNER, APP_TITLE } from '../lib/brand';
import { useAudioState, useConnected, useNow } from '../lib/hooks';
import { sfx } from '../lib/sfx';

export const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

export const KIND_PROMPT: Record<RoundKind, string> = {
  title: 'Name that song!',
  artist: "Who's the artist?",
  both: 'Which song is it?',
};

export function NoteIcon({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="12 10 34 40" aria-hidden>
      <path d="M23 21 L42 15.5 L42 21.5 L23 27 Z" fill="currentColor" />
      <rect x="21" y="21" width="4" height="22" fill="currentColor" />
      <rect x="38" y="15.5" width="4" height="23" fill="currentColor" />
      <ellipse cx="18.5" cy="43" rx="6.5" ry="5" fill="var(--red)" stroke="currentColor" strokeWidth="2.5" />
      <ellipse cx="35.5" cy="38.5" rx="6.5" ry="5" fill="var(--red)" stroke="currentColor" strokeWidth="2.5" />
    </svg>
  );
}

const TIER_LABEL: Record<Tier, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

/** How well known the current song is: shown next to the song number. */
export function DifficultyBadge({ tier }: { tier?: Tier }) {
  if (!tier) return null;
  return <span className={`diff-badge diff-${tier}`}>{TIER_LABEL[tier]}</span>;
}

export function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className={`logo ${small ? 'logo-small' : ''}`} role="img" aria-label={APP_NAME}>
      <span className="logo-badge" aria-hidden>
        <NoteIcon />
      </span>
      <span className="logo-words" aria-hidden>
        <span className="logo-owner">{APP_OWNER}</span>
        <span className="logo-title">{APP_TITLE}</span>
      </span>
    </div>
  );
}

export function Avatar({ player, size = 44, dim = false }: { player: Pick<PlayerPublic, 'avatar' | 'color' | 'name'>; size?: number; dim?: boolean }) {
  return (
    <span
      className={`avatar ${dim ? 'avatar-dim' : ''}`}
      style={{ width: size, height: size, fontSize: size * 0.55, background: player.color }}
      title={player.name}
      aria-hidden
    >
      {player.avatar}
    </span>
  );
}

export function TimerBar({ startsAt, endsAt, paused = false }: { startsAt: number; endsAt: number; paused?: boolean }) {
  const now = useNow(100);
  const total = endsAt - startsAt;
  const left = paused ? 0 : Math.max(0, Math.min(total, endsAt - now));
  const frac = total > 0 ? left / total : 0;
  const secs = Math.ceil(left / 1000);
  return (
    <div className={`timer-wrap ${frac < 0.25 ? 'timer-low' : ''}`} role="timer" aria-label={`${secs} seconds left`}>
      <div className="timer">
        <div className="timer-fill" style={{ transform: `scaleX(${frac})` }} />
      </div>
      <span className="timer-secs">{secs}</span>
    </div>
  );
}

export function CountdownNumber({ to }: { to: number }) {
  const now = useNow(100);
  const n = Math.max(1, Math.ceil((to - now) / 1000));
  return (
    <div className="countdown-num" key={n}>
      {n}
    </div>
  );
}

export function Leaderboard({
  players,
  limit,
  highlightId,
  deltas,
  onKick,
  showTotal = false,
}: {
  players: PlayerPublic[];
  limit?: number;
  highlightId?: string;
  deltas?: Map<string, number>;
  onKick?: (p: PlayerPublic) => void;
  showTotal?: boolean;
}) {
  const sorted = showTotal ? [...players].sort((a, b) => b.totalScore - a.totalScore) : players;
  const list = limit ? sorted.slice(0, limit) : sorted;
  let lastScore = -1;
  let lastRank = 0;
  return (
    <ol className="board">
      {list.map((p, i) => {
        const score = showTotal ? p.totalScore : p.score;
        const rank = score === lastScore ? lastRank : i + 1;
        lastScore = score;
        lastRank = rank;
        const delta = deltas?.get(p.id);
        return (
          <li key={p.id} className={`board-row ${p.id === highlightId ? 'board-me' : ''} ${p.connected ? '' : 'board-away'}`}>
            <span className="board-rank">{rank}</span>
            <Avatar player={p} size={34} />
            <span className="board-name">
              {p.name}
              {p.streak >= 3 && !showTotal && <span className="board-streak" title={`${p.streak} in a row`}>🔥{p.streak}</span>}
            </span>
            {delta ? <span className="board-delta">+{delta}</span> : null}
            <span className="board-score">{score.toLocaleString()}</span>
            {onKick && (
              <button className="icon-btn board-kick" onClick={() => onKick(p)} aria-label={`Remove ${p.name}`}>
                ✕
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function SoundToggle() {
  useAudioState();
  return (
    <button
      className="icon-btn"
      onClick={() => {
        audio.unlock();
        audio.setMuted(!audio.muted);
      }}
      aria-label={audio.muted ? 'Unmute' : 'Mute'}
      title={audio.muted ? 'Unmute' : 'Mute'}
    >
      {audio.muted ? '🔇' : '🔊'}
    </button>
  );
}

/** Per-device switch for the countdown/tick/buzzer sounds. */
export function TimerSoundToggle() {
  const on = useSyncExternalStore(
    (fn) => sfx.subscribe(fn),
    () => sfx.enabled,
  );
  const label = on ? 'Timer sounds on (tap to turn off)' : 'Timer sounds off (tap to turn on)';
  return (
    <button className="icon-btn" onClick={() => sfx.setEnabled(!on)} aria-label={label} title={label} aria-pressed={on}>
      {on ? '🔔' : '🔕'}
    </button>
  );
}

/**
 * Shown when the browser refused to autoplay, or when automatic recovery
 * could not get the clip playing. One tap retries (and unlocks sound).
 */
export function SoundBlockedOverlay() {
  useAudioState();
  if (!audio.blocked && !audio.failed) return null;
  return (
    <button className="sound-blocked" onClick={() => audio.retryFromTap()}>
      <span className="sound-blocked-icon">🔈</span>
      {audio.blocked ? 'Tap to turn on sound' : 'No sound? Tap to retry'}
    </button>
  );
}

export function ConnectionBanner() {
  const connected = useConnected();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (connected) return setShow(false);
    const t = setTimeout(() => setShow(true), 1200);
    return () => clearTimeout(t);
  }, [connected]);
  if (!show) return null;
  return <div className="conn-banner">Reconnecting…</div>;
}

export function Equalizer({ playing = true }: { playing?: boolean }) {
  return (
    <div className={`eq ${playing ? '' : 'eq-off'}`} aria-hidden>
      {Array.from({ length: 7 }, (_, i) => (
        <span key={i} style={{ animationDelay: `${(i * 137) % 600}ms` }} />
      ))}
    </div>
  );
}

export function Cover({ src, size = 160 }: { src?: string; size?: number }) {
  return src ? (
    <img className="cover" src={src} alt="" width={size} height={size} />
  ) : (
    <div className="cover cover-empty" style={{ width: size, height: size }} aria-hidden>
      <NoteIcon size={size * 0.5} />
    </div>
  );
}

export function Modal({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog">
        {children}
      </div>
    </div>
  );
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function rankSuffix(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}
