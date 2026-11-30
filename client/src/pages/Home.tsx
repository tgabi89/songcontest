import { useEffect, useState } from 'react';
import { AVATARS, LIMITS } from '../../../shared/types';
import { Logo } from '../components/ui';
import { audio } from '../lib/audio';
import { navigate } from '../lib/router';
import { request } from '../lib/socket';
import { store, type PlayerSession } from '../lib/storage';

export function Home({ initialCode = '' }: { initialCode?: string }) {
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [name, setName] = useState(() => store.get('name') ?? '');
  const [avatar, setAvatar] = useState(() => store.get('avatar') ?? AVATARS[Math.floor(Math.random() * AVATARS.length)]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [previous] = useState(() => store.getJSON<PlayerSession>('player'));

  useEffect(() => {
    if (initialCode) setCode(initialCode.toUpperCase());
  }, [initialCode]);

  const join = async () => {
    audio.unlock(); // this tap lets the phone play music later
    const c = code.trim().toUpperCase();
    if (c.length < 4) return setError('Enter the 4-letter game code');
    if (!name.trim()) return setError('Enter your name');
    setBusy(true);
    setError('');
    const res = await request<{ playerId: string; token: string }>((s) =>
      s.emitWithAck('player:join', { code: c, name: name.trim(), avatar }),
    );
    setBusy(false);
    if (!res.ok) return setError(res.error);
    store.set('name', name.trim());
    store.set('avatar', avatar);
    store.setJSON('player', { code: c, playerId: res.playerId, token: res.token, name: name.trim() } satisfies PlayerSession);
    navigate(`/play/${c}`);
  };

  const rejoin = previous && (!initialCode || previous.code === initialCode.toUpperCase()) ? previous : null;

  return (
    <div className="home">
      <header className="home-hero">
        <Logo />
        <p className="tagline">Hear the clip. Tap the answer. Beat your friends.</p>
      </header>

      <main className="home-grid">
        <section className="card join-card">
          <h2>Join a game</h2>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void join();
            }}
          >
            <label className="label" htmlFor="code">
              Game code
            </label>
            <input
              id="code"
              className="input input-code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4))}
              placeholder="ABCD"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              inputMode="text"
              enterKeyHint="next"
            />
            <label className="label" htmlFor="name">
              Your name
            </label>
            <input
              id="name"
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, LIMITS.nameMaxLength))}
              placeholder="Nickname"
              autoComplete="nickname"
              autoFocus={initialCode.length === 4 && !name}
              maxLength={LIMITS.nameMaxLength}
              enterKeyHint="go"
            />
            <div className="label">Pick an avatar</div>
            <div className="avatar-picker" role="radiogroup" aria-label="Avatar">
              {AVATARS.map((a) => (
                <button
                  type="button"
                  key={a}
                  role="radio"
                  aria-checked={a === avatar}
                  className={`avatar-choice ${a === avatar ? 'avatar-choice-on' : ''}`}
                  onClick={() => setAvatar(a)}
                >
                  {a}
                </button>
              ))}
            </div>
            {error && <div className="error">{error}</div>}
            <button className="btn btn-big btn-block" disabled={busy}>
              {busy ? 'Joining…' : "Let's play!"}
            </button>
          </form>
          {rejoin && (
            <button className="btn btn-ghost btn-block rejoin" onClick={() => {
                audio.unlock();
                navigate(`/play/${rejoin.code}`);
              }}>
              ↩ Rejoin {rejoin.code} as {rejoin.name}
            </button>
          )}
        </section>

        <section className="card host-card">
          <h2>Host a game</h2>
          <p className="muted">
            Open this on a TV, projector or laptop. Up to {LIMITS.maxPlayers} players join by scanning the QR code or typing the code
            on their phones.
          </p>
          <ol className="steps">
            <li>
              <b>Pick the music</b> from genre, decade and theme packs, or any Deezer playlist, album or artist
            </li>
            <li>
              <b>Set the game</b>: number of songs, time per song, a time limit (25 minutes by default), and where the music plays
            </li>
            <li>
              <b>Play!</b> Answers that are fast and right score the most points
            </li>
          </ol>
          <button className="btn btn-big btn-block btn-secondary" onClick={() => navigate('/host')}>
            Host a game
          </button>
        </section>
      </main>
      <footer className="home-foot muted small">Song previews provided by Deezer.</footer>
    </div>
  );
}
