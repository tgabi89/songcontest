import { useEffect, useRef, useState } from 'react';
import {
  LIMITS,
  type AudioMode,
  type Difficulty,
  type GameSettings,
  type PlayerPublic,
  type QuestionType,
  type RoomView,
} from '../../../shared/types';
import { QR } from '../components/QR';
import { SourcePicker } from '../components/SourcePicker';
import { Avatar, Logo, TimerSoundToggle } from '../components/ui';
import { audio } from '../lib/audio';
import { request } from '../lib/socket';

const LENGTH_PRESETS = [
  { label: 'Quick', hint: '10 songs', rounds: 10, answerSeconds: 15, timeLimitMinutes: 10 },
  { label: 'Classic', hint: '20 songs', rounds: 20, answerSeconds: 20, timeLimitMinutes: 15 },
  { label: 'Marathon', hint: '25 min', rounds: 50, answerSeconds: 20, timeLimitMinutes: 25 },
] as const;

const TIME_LIMITS = [0, 5, 10, 15, 20, 25, 30, 45, 60, 90];

const QUESTION_TYPES: { id: QuestionType; label: string; hint: string }[] = [
  { id: 'title', label: 'Song title', hint: 'Name that song' },
  { id: 'artist', label: 'Artist', hint: "Who's singing?" },
  { id: 'both', label: 'Title + artist', hint: 'Both shown together' },
  { id: 'mixed', label: 'Mixed', hint: 'Title or artist, at random' },
];

const DIFFICULTIES: { id: Difficulty; label: string; hint: string }[] = [
  { id: 'easy', label: '😊 Easy', hint: 'Mostly the biggest hits' },
  { id: 'mixed', label: '🎯 Mixed', hint: 'About half big hits, the rest a bit harder' },
  { id: 'hard', label: '🔥 Hard', hint: 'Mostly lesser-known songs' },
];

const AUDIO_MODES: { id: AudioMode; label: string; hint: string }[] = [
  { id: 'host', label: '📺 This screen', hint: 'Party in one room: phones are just answer pads' },
  { id: 'players', label: '📱 Every phone', hint: 'Remote play: everyone hears it on their phone' },
  { id: 'both', label: '🔊 Both', hint: 'Screen and phones play together' },
];

/** Rough length of a game in ms, including countdowns. */
export function estimateMs(s: GameSettings): number {
  const reveal = s.revealSeconds || 8;
  const perRound = LIMITS.countdownMs / 1000 + s.answerSeconds * 0.8 + reveal + 0.5;
  const total = (LIMITS.firstCountdownMs - LIMITS.countdownMs) / 1000 + s.rounds * perRound;
  const limit = s.timeLimitMinutes * 60;
  return (limit > 0 ? Math.min(total, limit) : total) * 1000;
}

function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { id: T; label: string; hint?: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.id)}
          role="radio"
          aria-checked={value === o.id}
          className={value === o.id ? 'seg seg-on' : 'seg'}
          onClick={() => onChange(o.id)}
          title={o.hint}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function HostLobby({ view, joinUrl }: { view: RoomView; joinUrl: string }) {
  const [draft, setDraft] = useState<GameSettings>(view.settings);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);

  // Take the server's settings unless we have edits in flight.
  useEffect(() => {
    if (!dirty.current) setDraft(view.settings);
  }, [view.settings]);

  const update = (patch: Partial<GameSettings>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    dirty.current = true;
    if (pending.current) clearTimeout(pending.current);
    pending.current = setTimeout(async () => {
      const r = await request((s) => s.emitWithAck('host:settings', { settings: next }));
      dirty.current = false;
      setError(r.ok ? '' : r.error);
    }, 250);
  };

  const flush = async () => {
    if (pending.current) {
      clearTimeout(pending.current);
      pending.current = null;
      const r = await request((s) => s.emitWithAck('host:settings', { settings: draft }));
      dirty.current = false;
      if (!r.ok) {
        setError(r.error);
        return false;
      }
    }
    return true;
  };

  const start = async () => {
    audio.unlock(); // this click allows the big screen to play music
    setStarting(true);
    setError('');
    if (await flush()) {
      const r = await request((s) => s.emitWithAck('host:start'));
      if (!r.ok) setError(r.error);
    }
    setStarting(false);
  };

  const kick = async (p: PlayerPublic) => {
    if (!confirm(`Remove ${p.name} from the game?`)) return;
    await request((s) => s.emitWithAck('host:kick', { playerId: p.id }));
  };

  const connected = view.players.filter((p) => p.connected).length;
  const minutes = Math.max(1, Math.round(estimateMs(draft) / 60_000));
  const preset = LENGTH_PRESETS.find(
    (p) => p.rounds === draft.rounds && p.answerSeconds === draft.answerSeconds && p.timeLimitMinutes === draft.timeLimitMinutes,
  );
  const prettyUrl = joinUrl.replace(/^https?:\/\//, '');
  const startButton = (className: string) => (
    <button
      className={`btn btn-big btn-block ${className}`}
      onClick={() => void start()}
      disabled={starting || connected === 0 || draft.sources.length === 0}
    >
      {starting ? 'Loading songs…' : connected === 0 ? 'Waiting for players…' : `Start game · ${connected} player${connected === 1 ? '' : 's'}`}
    </button>
  );

  return (
    <div className="lobby" onPointerDown={() => audio.unlock()}>
      <header className="topbar">
        <Logo small />
        <div className="topbar-code">
          Code <b>{view.code}</b>
        </div>
        <TimerSoundToggle />
      </header>

      <div className="lobby-grid">
        <section className="card join-panel">
          <div className="join-title">Join on your phone</div>
          <QR text={joinUrl} size={260} />
          <div className="join-url">{prettyUrl}</div>
          <div className="join-or">or go to <b>{prettyUrl.replace(/\/join\/.*/, '')}</b> and enter</div>
          <div className="big-code" aria-label={`Game code ${view.code.split('').join(' ')}`}>
            {view.code.split('').map((c, i) => (
              <span key={i}>{c}</span>
            ))}
          </div>

          <div className="players-head">
            <span>Players</span>
            <span className="muted">
              {connected} / {draft.maxPlayers}
            </span>
          </div>
          {view.players.length === 0 ? (
            <div className="waiting">
              <div className="pulse-dot" />
              Waiting for players to join…
            </div>
          ) : (
            <ul className="player-grid">
              {view.players.map((p) => (
                <li key={p.id} className={`player-pill ${p.connected ? '' : 'player-away'}`}>
                  <Avatar player={p} size={30} />
                  <span className="player-pill-name">{p.name}</span>
                  <button className="icon-btn" onClick={() => void kick(p)} aria-label={`Remove ${p.name}`}>
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          {view.gameNumber > 0 && <p className="muted small">Scores carry over: the final screen also shows overall totals.</p>}
          {startButton('start-btn start-btn-side')}
        </section>

        <section className="card setup">
          <h2>Game setup</h2>

          <div className="field">
            <div className="field-label">Music</div>
            <SourcePicker sources={draft.sources} onChange={(sources) => update({ sources })} />
            <div className="music-options">
              <label className="switch">
                <input type="checkbox" checked={draft.englishOnly} onChange={(e) => update({ englishOnly: e.target.checked })} />
                <span className="switch-track" aria-hidden>
                  <span className="switch-thumb" />
                </span>
                <span>
                  <b>English songs only</b>
                  <small className="muted">Skips songs that look like they're in another language</small>
                </span>
              </label>
              <div>
                <div className="field-label small">Difficulty</div>
                <Segmented label="Difficulty" value={draft.difficulty} options={DIFFICULTIES} onChange={(difficulty) => update({ difficulty })} />
                <div className="muted small">{DIFFICULTIES.find((d) => d.id === draft.difficulty)?.hint}</div>
              </div>
            </div>
          </div>

          <div className="field">
            <div className="field-label">Length</div>
            <div className="presets">
              {LENGTH_PRESETS.map((p) => (
                <button
                  key={p.label}
                  className={`preset ${preset === p ? 'preset-on' : ''}`}
                  onClick={() => update({ rounds: p.rounds, answerSeconds: p.answerSeconds, timeLimitMinutes: p.timeLimitMinutes })}
                >
                  <b>{p.label}</b>
                  <span>{p.hint}</span>
                </button>
              ))}
            </div>
            <div className="slider-row">
              <label htmlFor="rounds">Songs</label>
              <input
                id="rounds"
                type="range"
                min={LIMITS.minRounds}
                max={LIMITS.maxRounds}
                value={draft.rounds}
                onChange={(e) => update({ rounds: Number(e.target.value) })}
              />
              <output>{draft.rounds}</output>
            </div>
            <div className="sub-fields">
              <div>
                <div className="field-label small">Seconds per song</div>
                <Segmented
                  label="Seconds per song"
                  value={draft.answerSeconds}
                  options={LIMITS.answerSeconds.map((s) => ({ id: s, label: `${s}s` }))}
                  onChange={(answerSeconds) => update({ answerSeconds })}
                />
              </div>
              <div>
                <div className="field-label small">Show answer for</div>
                <Segmented
                  label="Show answer for"
                  value={draft.revealSeconds}
                  options={LIMITS.revealSeconds.map((s) => ({ id: s, label: s === 0 ? 'Manual' : `${s}s`, hint: s === 0 ? 'You press Next' : undefined }))}
                  onChange={(revealSeconds) => update({ revealSeconds })}
                />
              </div>
              <div>
                <label className="field-label small" htmlFor="limit">
                  Time limit
                </label>
                <select
                  id="limit"
                  className="input select"
                  value={draft.timeLimitMinutes}
                  onChange={(e) => update({ timeLimitMinutes: Number(e.target.value) })}
                >
                  {TIME_LIMITS.map((m) => (
                    <option key={m} value={m}>
                      {m === 0 ? 'No limit' : `${m} minutes`}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="estimate">
              ⏱ About <b>{minutes} min</b>
              {draft.timeLimitMinutes > 0 && <> · stops at {draft.timeLimitMinutes} min</>}
            </div>
          </div>

          <div className="field">
            <div className="field-label">Players guess the…</div>
            <Segmented label="Question type" value={draft.questionType} options={QUESTION_TYPES} onChange={(questionType) => update({ questionType })} />
          </div>

          <div className="field">
            <div className="field-label">Music plays on</div>
            <Segmented label="Music plays on" value={draft.audioMode} options={AUDIO_MODES} onChange={(audioMode) => update({ audioMode })} />
            <div className="muted small">{AUDIO_MODES.find((m) => m.id === draft.audioMode)?.hint}</div>
          </div>

          <div className="field">
            <div className="slider-row">
              <label htmlFor="max">Max players</label>
              <input
                id="max"
                type="range"
                min={2}
                max={LIMITS.maxPlayers}
                value={draft.maxPlayers}
                onChange={(e) => update({ maxPlayers: Number(e.target.value) })}
              />
              <output>{draft.maxPlayers}</output>
            </div>
          </div>

          {(error || view.notice) && <div className="error">{error || view.notice}</div>}

          {startButton('start-btn')}
        </section>
      </div>
    </div>
  );
}
