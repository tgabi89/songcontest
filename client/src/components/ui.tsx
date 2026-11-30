import { useEffect, useState, type ReactNode } from 'react';
import type { PlayerPublic, RoundKind } from '../../../shared/types';
import { audio } from '../lib/audio';
import { useAudioState, useConnected, useNow } from '../lib/hooks';

export const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

export const KIND_PROMPT: Record<RoundKind, string> = {
  title: 'Name that song!',
  artist: "Who's the artist?",
  both: 'Which song is it?',
};

export function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className={`logo ${small ? 'logo-small' : ''}`} aria-label="Song Contest">
      <span className="logo-disc" aria-hidden>
        <span />
      </span>
      <span className="logo-text">
        Song<b>Contest</b>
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

/** Shown when the browser refused to autoplay; one tap fixes it. */
export function SoundBlockedOverlay() {
  useAudioState();
  if (!audio.blocked) return null;
  return (
    <button className="sound-blocked" onClick={() => audio.unlock()}>
      <span className="sound-blocked-icon">🔈</span>
      Tap to turn on sound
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
      🎵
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
