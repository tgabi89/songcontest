import confetti from 'canvas-confetti';
import { useEffect, useMemo } from 'react';
import type { PlayerPublic, RoomView } from '../../../shared/types';
import { QR } from '../components/QR';
import {
  Avatar,
  CountdownNumber,
  Cover,
  DifficultyBadge,
  Equalizer,
  KIND_PROMPT,
  Leaderboard,
  Logo,
  OPTION_LETTERS,
  SoundToggle,
  TimerSoundToggle,
  TimerBar,
  formatDuration,
} from '../components/ui';
import { audio } from '../lib/audio';
import { useNow } from '../lib/hooks';
import { request } from '../lib/socket';

export function HostGame({ view, joinUrl, onNewRoom }: { view: RoomView; joinUrl: string; onNewRoom: () => void }) {
  const hostPlaysAudio = view.settings.audioMode !== 'players';
  const byId = useMemo(() => new Map(view.players.map((p) => [p.id, p])), [view.players]);

  const next = () => void request((s) => s.emitWithAck('host:next'));
  const end = () => {
    if (confirm('End the game now and show the final results?')) void request((s) => s.emitWithAck('host:end'));
  };

  return (
    <div className={`host-game phase-${view.phase}`} onPointerDown={() => hostPlaysAudio && audio.unlock()}>
      <header className="topbar">
        <Logo small />
        {view.round && view.phase !== 'final' && (
          <div className="topbar-round">
            Song <b>{view.round.index + 1}</b> / {view.round.total}
          </div>
        )}
        <GameClock view={view} />
        <div className="topbar-join">
          Join: <b>{joinUrl.replace(/^https?:\/\//, '').replace(/\/join\/.*/, '')}</b> · code <b className="code-inline">{view.code}</b>
        </div>
        <div className="topbar-actions">
          {hostPlaysAudio && <TimerSoundToggle />}
          {hostPlaysAudio && <SoundToggle />}
          <button
            className="icon-btn"
            title="Full screen"
            aria-label="Full screen"
            onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())}
          >
            ⛶
          </button>
          {view.phase !== 'final' && (
            <button className="btn btn-sm btn-ghost" onClick={end}>
              End game
            </button>
          )}
        </div>
      </header>

      <main className="stage">
        {view.phase === 'loading' && (
          <div className="stage-center">
            <div className="spinner" />
            <h2>Shuffling the songs…</h2>
          </div>
        )}
        {view.phase === 'countdown' && view.round && (
          <div className="stage-center">
            <div className="kicker-row">
              <div className="kicker">
                Song {view.round.index + 1} of {view.round.total}
              </div>
              <DifficultyBadge tier={view.round.difficulty} />
            </div>
            <h1 className="prompt">{KIND_PROMPT[view.round.kind]}</h1>
            <CountdownNumber to={view.round.startsAt} />
            {view.round.index === 0 && !hostPlaysAudio && <p className="muted">🎧 The music plays on your phones. Turn up the volume!</p>}
          </div>
        )}
        {view.phase === 'question' && view.round && <HostQuestion view={view} hostPlaysAudio={hostPlaysAudio} onSkip={next} />}
        {view.phase === 'reveal' && view.round && view.reveal && <HostReveal view={view} byId={byId} onNext={next} />}
        {view.phase === 'final' && <HostFinal view={view} byId={byId} joinUrl={joinUrl} onNewRoom={onNewRoom} />}
      </main>
    </div>
  );
}

function GameClock({ view }: { view: RoomView }) {
  const now = useNow(1000);
  if (!view.gameStartedAt || view.phase === 'final' || view.phase === 'loading') return null;
  const elapsed = now - view.gameStartedAt;
  const limit = view.settings.timeLimitMinutes * 60_000;
  return (
    <div className="topbar-clock" title={limit ? 'Time left in this game' : 'Time played'}>
      ⏱ {limit ? formatDuration(limit - elapsed) : formatDuration(elapsed)}
    </div>
  );
}

function HostQuestion({ view, hostPlaysAudio, onSkip }: { view: RoomView; hostPlaysAudio: boolean; onSkip: () => void }) {
  const round = view.round!;
  const answered = view.players.filter((p) => p.answered);
  const waiting = view.players.filter((p) => !p.answered && p.connected);
  return (
    <div className="question">
      <div className="question-head">
        <DifficultyBadge tier={round.difficulty} />
        <h1 className="prompt">{KIND_PROMPT[round.kind]}</h1>
        <TimerBar startsAt={round.startsAt} endsAt={round.endsAt} />
      </div>
      <div className="now-playing">
        <div className="vinyl spinning" aria-hidden>
          <span className="vinyl-label" />
        </div>
        <Equalizer />
        {!hostPlaysAudio && <span className="muted">Playing on phones</span>}
      </div>
      <ol className="options">
        {round.options?.map((o, i) => (
          <li key={i} className={`option opt-${i}`}>
            <span className="option-letter">{OPTION_LETTERS[i]}</span>
            <span className="option-text">{o}</span>
          </li>
        ))}
      </ol>
      <div className="answered-row">
        <div className="answered-count">
          <b>{round.answeredCount}</b> / {round.eligibleCount} answered
        </div>
        <div className="answered-avatars">
          {answered.map((p) => (
            <Avatar key={p.id} player={p} size={34} />
          ))}
          {waiting.map((p) => (
            <Avatar key={p.id} player={p} size={34} dim />
          ))}
        </div>
        <button className="btn btn-sm btn-ghost" onClick={onSkip}>
          Stop & reveal
        </button>
      </div>
    </div>
  );
}

function HostReveal({ view, byId, onNext }: { view: RoomView; byId: Map<string, PlayerPublic>; onNext: () => void }) {
  const round = view.round!;
  const reveal = view.reveal!;
  const now = useNow(100);
  const deltas = new Map(reveal.results.filter((r) => r.points > 0).map((r) => [r.playerId, r.points]));
  const correct = reveal.results.filter((r) => r.correct);
  const fastest = correct.filter((r) => r.timeMs !== null).sort((a, b) => a.timeMs! - b.timeMs!)[0];
  const fastestPlayer = fastest ? byId.get(fastest.playerId) : undefined;
  const total = Math.max(1, reveal.counts.reduce((a, b) => a + b, 0));
  const autoLeft = reveal.nextAt ? Math.max(0, reveal.nextAt - now) : null;
  const revealMs = view.settings.revealSeconds * 1000;

  return (
    <div className="reveal">
      <div className="reveal-song">
        <Cover src={reveal.track.cover} size={220} />
        <div>
          <div className="kicker">It was</div>
          <h1 className="reveal-title">{reveal.track.title}</h1>
          <div className="reveal-artist">{reveal.track.artist}</div>
          <div className="reveal-stats">
            <span>
              ✅ <b>{correct.length}</b> of {reveal.results.length} got it
            </span>
            {fastestPlayer && (
              <span>
                ⚡ Fastest: <b>{fastestPlayer.name}</b> ({(fastest.timeMs! / 1000).toFixed(1)}s)
              </span>
            )}
          </div>
        </div>
      </div>

      <ol className="options options-reveal">
        {round.options?.map((o, i) => (
          <li key={i} className={`option opt-${i} ${i === reveal.correctIndex ? 'option-correct' : 'option-wrong'}`}>
            <span className="option-letter">{i === reveal.correctIndex ? '✓' : OPTION_LETTERS[i]}</span>
            <span className="option-text">{o}</span>
            <span className="option-count">{reveal.counts[i]}</span>
            <span className="option-bar" style={{ transform: `scaleX(${reveal.counts[i] / total})` }} />
          </li>
        ))}
      </ol>

      <div className="reveal-side">
        <h3>Leaderboard</h3>
        <Leaderboard players={view.players} limit={6} deltas={deltas} />
        <button className="btn btn-big btn-block next-btn" onClick={onNext}>
          {reveal.isLast ? 'Final results' : 'Next song'} →
          {autoLeft !== null && revealMs > 0 && <span className="next-auto" style={{ transform: `scaleX(${autoLeft / revealMs})` }} />}
        </button>
      </div>
    </div>
  );
}

function HostFinal({
  view,
  byId,
  joinUrl,
  onNewRoom,
}: {
  view: RoomView;
  byId: Map<string, PlayerPublic>;
  joinUrl: string;
  onNewRoom: () => void;
}) {
  const players = view.players.filter((p) => p.gamesPlayed > 0 || p.score > 0);
  const top = players.slice(0, 3);
  const stats = view.final;
  const multiGame = players.some((p) => p.gamesPlayed > 1);

  useEffect(() => {
    if (top.length === 0) return;
    const end = Date.now() + 2500;
    const colors = ['#ef3b36', '#2c6bff', '#ffc61a', '#19c37d'];
    let frame = 0;
    const tick = () => {
      confetti({ particleCount: 6, angle: 60, spread: 70, origin: { x: 0, y: 0.7 }, colors });
      confetti({ particleCount: 6, angle: 120, spread: 70, origin: { x: 1, y: 0.7 }, colors });
      if (Date.now() < end) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      cancelAnimationFrame(frame);
      confetti.reset();
    };
    // Only celebrate once per game.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view.gameNumber]);

  return (
    <div className="final">
      {view.notice && <div className="notice">{view.notice}</div>}
      <Podium players={top} />
      <div className="final-grid">
        <section className="card">
          <h3>Final scores</h3>
          <Leaderboard players={players} />
        </section>
        {multiGame && (
          <section className="card">
            <h3>Overall · {Math.max(...players.map((p) => p.gamesPlayed))} games</h3>
            <Leaderboard players={players} showTotal />
          </section>
        )}
        <section className="card">
          <h3>Highlights</h3>
          <ul className="highlights">
            {stats?.fastest && byId.get(stats.fastest.playerId) && (
              <li>
                ⚡ Fastest answer: <b>{byId.get(stats.fastest.playerId)!.name}</b> in {(stats.fastest.timeMs / 1000).toFixed(2)}s
              </li>
            )}
            {stats?.longestStreak && byId.get(stats.longestStreak.playerId) && (
              <li>
                🔥 Longest streak: <b>{byId.get(stats.longestStreak.playerId)!.name}</b> with {stats.longestStreak.streak} in a row
              </li>
            )}
            <li>🎵 {stats?.songs.length ?? 0} songs played</li>
          </ul>
          <h3>Songs</h3>
          <ol className="song-list">
            {stats?.songs.map((s, i) => (
              <li key={i}>
                {s.link ? (
                  <a href={s.link} target="_blank" rel="noreferrer">
                    {s.title}
                  </a>
                ) : (
                  s.title
                )}{' '}
                <span className="muted">· {s.artist}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
      <div className="final-actions">
        <button className="btn btn-big" onClick={() => void request((s) => s.emitWithAck('host:playAgain'))}>
          🔁 Play again with these players
        </button>
        <button
          className="btn btn-big btn-ghost"
          onClick={() => {
            if (confirm('Close this room? Everyone will be disconnected.')) onNewRoom();
          }}
        >
          New room
        </button>
        <div className="final-qr">
          <QR text={joinUrl} size={96} />
          <span className="muted small">More players can still join</span>
        </div>
      </div>
    </div>
  );
}

export function Podium({ players }: { players: PlayerPublic[] }) {
  const order = [players[1], players[0], players[2]];
  const medals = ['🥈', '🥇', '🥉'];
  return (
    <div className="podium">
      {order.map((p, i) =>
        p ? (
          <div key={p.id} className={`podium-step podium-${i}`}>
            <Avatar player={p} size={i === 1 ? 88 : 68} />
            <div className="podium-name">{p.name}</div>
            <div className="podium-score">{p.score.toLocaleString()}</div>
            <div className="podium-block">{medals[i]}</div>
          </div>
        ) : (
          <div key={i} className={`podium-step podium-${i} podium-empty`} />
        ),
      )}
    </div>
  );
}
