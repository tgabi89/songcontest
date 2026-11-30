import { useEffect, useState } from 'react';
import type { RoomView } from '../../../shared/types';
import {
  Avatar,
  ConnectionBanner,
  CountdownNumber,
  Cover,
  DifficultyBadge,
  Equalizer,
  KIND_PROMPT,
  Logo,
  OPTION_LETTERS,
  SoundBlockedOverlay,
  SoundToggle,
  TimerSoundToggle,
  TimerBar,
  rankSuffix,
} from '../components/ui';
import { audio } from '../lib/audio';
import { clearRoomView, useRoomView, useRoundAudio, useTimerSounds, useWakeLock } from '../lib/hooks';
import { navigate } from '../lib/router';
import { request, socket } from '../lib/socket';
import { store, type PlayerSession } from '../lib/storage';

type Status = 'connecting' | 'ok' | 'gone' | 'kicked' | 'closed';

const vibrate = (pattern: number | number[]) => {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // not supported
  }
};

export function Player({ code }: { code: string }) {
  const raw = useRoomView();
  const view = raw?.role === 'player' && raw.code === code ? raw : null;
  const [status, setStatus] = useState<Status>('connecting');
  const [error, setError] = useState('');

  useEffect(() => {
    const resume = async () => {
      const s = store.getJSON<PlayerSession>('player');
      if (!s || s.code !== code) return navigate(`/join/${code}`, true);
      const r = await request((sock) => sock.emitWithAck('player:resume', { code, playerId: s.playerId, token: s.token }));
      if (r.ok) setStatus('ok');
      else {
        setError(r.error);
        setStatus('gone');
      }
    };
    const onKicked = () => {
      store.remove('player');
      setStatus('kicked');
    };
    const onClosed = () => setStatus('closed');
    if (socket.connected) void resume();
    socket.on('connect', resume);
    socket.on('kicked', onKicked);
    socket.on('closed', onClosed);
    return () => {
      socket.off('connect', resume);
      socket.off('kicked', onKicked);
      socket.off('closed', onClosed);
    };
  }, [code]);

  const phonePlays = !!view && view.settings.audioMode !== 'host';
  useRoundAudio(status === 'ok' && phonePlays ? view : null);
  useTimerSounds(view, status === 'ok' && phonePlays);
  useWakeLock(status === 'ok');

  if (status === 'gone' || status === 'kicked' || status === 'closed') {
    const msg =
      status === 'kicked' ? 'The host removed you from this game.' : status === 'closed' ? 'The host closed this game.' : error;
    return (
      <div className="center-screen">
        <Logo />
        <div className="card narrow">
          <p>{msg}</p>
          {status === 'gone' && (
            <button className="btn btn-block" onClick={() => navigate(`/join/${code}`)}>
              Join {code} again
            </button>
          )}
          <button
            className="btn btn-ghost btn-block"
            onClick={() => {
              clearRoomView();
              navigate('/');
            }}
          >
            Home
          </button>
        </div>
      </div>
    );
  }

  if (!view || !view.me) {
    return (
      <div className="center-screen">
        <Logo />
        <div className="spinner" />
        <ConnectionBanner />
      </div>
    );
  }

  const me = view.players.find((p) => p.id === view.me!.id);
  return (
    <div className={`player phase-${view.phase}`} onPointerDown={() => phonePlays && audio.unlock()}>
      <ConnectionBanner />
      {phonePlays && <SoundBlockedOverlay />}
      <header className="player-top">
        {me && <Avatar player={me} size={36} />}
        <div className="player-top-name">{me?.name}</div>
        <div className="player-top-score">
          {(me?.score ?? 0).toLocaleString()}
          <small>pts</small>
        </div>
        {phonePlays && <TimerSoundToggle />}
        {phonePlays && <SoundToggle />}
      </header>
      <main className="player-main">
        <PlayerStage view={view} />
      </main>
    </div>
  );
}

function PlayerStage({ view }: { view: RoomView }) {
  const me = view.me!;
  const round = view.round;
  switch (view.phase) {
    case 'lobby':
      return <PlayerLobby view={view} />;
    case 'loading':
      return (
        <div className="stage-center">
          <div className="spinner" />
          <h2>Get ready…</h2>
          <p className="muted">The host is loading the songs</p>
        </div>
      );
    case 'countdown':
      return round ? (
        <div className="stage-center">
          <div className="kicker-row">
            <div className="kicker">
              Song {round.index + 1} of {round.total}
            </div>
            <DifficultyBadge tier={round.difficulty} />
          </div>
          <h2>{KIND_PROMPT[round.kind]}</h2>
          <CountdownNumber to={round.startsAt} />
          {view.settings.audioMode === 'host' ? (
            <p className="muted">👂 Listen to the big screen</p>
          ) : (
            <p className="muted">🔊 Turn up your volume</p>
          )}
        </div>
      ) : null;
    case 'question':
      return round ? <PlayerQuestion view={view} key={round.index} /> : null;
    case 'reveal':
      return <PlayerReveal view={view} />;
    case 'final':
      return <PlayerFinal view={view} rank={me.rank} />;
  }
}

function PlayerLobby({ view }: { view: RoomView }) {
  const me = view.players.find((p) => p.id === view.me!.id);
  const others = view.players.filter((p) => p.id !== view.me!.id && p.connected);
  return (
    <div className="stage-center lobby-me">
      {me && <Avatar player={me} size={110} />}
      <h1>You're in!</h1>
      <p className="muted">
        {view.gameNumber > 0 ? 'Waiting for the host to start the next game…' : 'Waiting for the host to start…'}
      </p>
      <div className="lobby-others">
        {others.slice(0, 24).map((p) => (
          <Avatar key={p.id} player={p} size={30} />
        ))}
        {others.length > 24 && <span className="muted">+{others.length - 24}</span>}
      </div>
      <p className="muted small">
        {others.length === 0 ? 'You are the first one here' : `${others.length} other player${others.length === 1 ? '' : 's'} joined`}
      </p>
      <button
        className="btn btn-ghost btn-sm"
        onClick={() => {
          socket.emit('player:leave');
          store.remove('player');
          clearRoomView();
          navigate('/');
        }}
      >
        Leave game
      </button>
    </div>
  );
}

function PlayerQuestion({ view }: { view: RoomView }) {
  const round = view.round!;
  const [picked, setPicked] = useState<number | null>(view.me!.choice);
  const [error, setError] = useState('');
  const choice = view.me!.choice ?? picked;

  const answer = async (i: number) => {
    if (choice !== null) return;
    vibrate(25);
    setPicked(i);
    const r = await request((s) => s.emitWithAck('player:answer', { round: round.index, choice: i }));
    if (!r.ok) {
      setError(r.error);
      if (r.error !== 'You already answered') setPicked(null);
    }
  };

  return (
    <div className="p-question">
      <TimerBar startsAt={round.startsAt} endsAt={round.endsAt} paused={choice !== null} />
      <div className="p-prompt">
        {view.settings.audioMode !== 'host' && <Equalizer />}
        {KIND_PROMPT[round.kind]}
      </div>
      <div className="p-options">
        {round.options?.map((o, i) => (
          <button
            key={i}
            className={`p-option opt-${i} ${choice === i ? 'p-option-picked' : ''} ${choice !== null && choice !== i ? 'p-option-dim' : ''}`}
            onClick={() => void answer(i)}
            disabled={choice !== null}
          >
            <span className="option-letter">{OPTION_LETTERS[i]}</span>
            <span className="p-option-text">{o}</span>
          </button>
        ))}
      </div>
      <div className="p-status">
        {error ? (
          <span className="error">{error}</span>
        ) : choice !== null ? (
          <span>
            🔒 Locked in! <span className="muted">{round.answeredCount}/{round.eligibleCount} answered</span>
          </span>
        ) : (
          <span className="muted">Tap the right answer — faster = more points</span>
        )}
      </div>
    </div>
  );
}

function PlayerReveal({ view }: { view: RoomView }) {
  const reveal = view.reveal;
  const result = view.me!.lastResult;
  const correctText = reveal && view.round?.options?.[reveal.correctIndex];
  const me = view.players.find((p) => p.id === view.me!.id);

  useEffect(() => {
    if (result?.correct) vibrate([30, 60, 30]);
    else if (result) vibrate(120);
  }, [result]);

  if (!reveal) return null;
  const state = !result || result.choice === null ? 'slow' : result.correct ? 'right' : 'wrong';
  return (
    <div className={`p-reveal p-reveal-${state}`}>
      <div className="p-reveal-badge">{state === 'right' ? '✓' : state === 'wrong' ? '✕' : '⏱'}</div>
      <h1>{state === 'right' ? 'Correct!' : state === 'wrong' ? 'Not quite' : 'Too slow!'}</h1>
      {state === 'right' && (
        <div className="p-points">
          +{result!.points.toLocaleString()}
          {me && me.streak >= 2 && <span className="p-streak">🔥 {me.streak} in a row</span>}
        </div>
      )}
      <div className="p-answer">
        <Cover src={reveal.track.cover} size={96} />
        <div>
          <div className="muted small">The answer was</div>
          <div className="p-answer-text">{correctText}</div>
          <div className="muted small">
            {reveal.track.title} · {reveal.track.artist}
          </div>
        </div>
      </div>
      <div className="p-rank">
        You're <b>{rankSuffix(view.me!.rank)}</b> of {view.players.length}
      </div>
    </div>
  );
}

function PlayerFinal({ view, rank }: { view: RoomView; rank: number }) {
  const me = view.players.find((p) => p.id === view.me!.id);
  const top = view.players.slice(0, 3);
  const medal = rank === 1 ? '🏆' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '🎉';
  return (
    <div className="stage-center p-final">
      <div className="p-final-medal">{medal}</div>
      <h1>You finished {rankSuffix(rank)}!</h1>
      <div className="p-points">{(me?.score ?? 0).toLocaleString()} points</div>
      {me && me.gamesPlayed > 1 && (
        <p className="muted">
          Overall: {me.totalScore.toLocaleString()} points over {me.gamesPlayed} games
        </p>
      )}
      <ol className="p-top">
        {top.map((p, i) => (
          <li key={p.id}>
            <span>{['🥇', '🥈', '🥉'][i]}</span>
            <Avatar player={p} size={28} />
            <span className="p-top-name">{p.name}</span>
            <b>{p.score.toLocaleString()}</b>
          </li>
        ))}
      </ol>
      <p className="muted small">The host can start another game. Stay on this screen to keep playing.</p>
    </div>
  );
}
