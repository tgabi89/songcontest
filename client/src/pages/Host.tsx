import { useEffect, useRef, useState } from 'react';
import type { RoomView } from '../../../shared/types';
import { ConnectionBanner, Logo, SoundBlockedOverlay } from '../components/ui';
import { useRoomView, useRoundAudio, useTimerSounds } from '../lib/hooks';
import { navigate } from '../lib/router';
import { request, socket } from '../lib/socket';
import { store, type HostSession } from '../lib/storage';
import { HostGame } from './HostGame';
import { HostLobby } from './HostLobby';

let attaching: Promise<void> | null = null;

/** Resume the saved room if it still exists, otherwise create a new one. */
async function attachHost(forceNew: boolean, onError: (e: string) => void) {
  if (attaching) return attaching;
  attaching = (async () => {
    const saved = forceNew ? null : store.getJSON<HostSession>('host');
    if (saved) {
      const r = await request((s) => s.emitWithAck('host:resume', saved));
      if (r.ok) return;
    }
    const r = await request<{ code: string; hostToken: string }>((s) => s.emitWithAck('host:create'));
    if (!r.ok) return onError(r.error);
    store.setJSON('host', { code: r.code, hostToken: r.hostToken } satisfies HostSession);
  })().finally(() => {
    attaching = null;
  });
  return attaching;
}

export function Host() {
  const view = useRoomView();
  const [error, setError] = useState('');
  const [joinBase, setJoinBase] = useState(location.origin);
  const forceNew = useRef(false);

  useEffect(() => {
    const attach = () => {
      setError('');
      void attachHost(forceNew.current, setError);
      forceNew.current = false;
    };
    if (socket.connected) attach();
    socket.on('connect', attach);
    const onClosed = () => {
      store.remove('host');
      forceNew.current = true;
      attach();
    };
    socket.on('closed', onClosed);
    return () => {
      socket.off('connect', attach);
      socket.off('closed', onClosed);
    };
  }, []);

  useEffect(() => {
    // When hosting from http://localhost, phones need the computer's LAN address.
    fetch('/api/config')
      .then((r) => r.json())
      .then((cfg: { publicUrl: string | null; lan: string[] }) => {
        if (cfg.publicUrl) return setJoinBase(cfg.publicUrl);
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
        if (local && cfg.lan[0]) setJoinBase(`${location.protocol}//${cfg.lan[0]}${location.port ? `:${location.port}` : ''}`);
      })
      .catch(() => {});
  }, []);

  const hostView = view?.role === 'host' ? view : null;
  useRoundAudio(hostView);
  useTimerSounds(hostView, !!hostView && hostView.settings.audioMode !== 'players');

  const newRoom = async () => {
    await request((s) => s.emitWithAck('host:close'));
    store.remove('host');
    forceNew.current = false;
    void attachHost(true, setError);
  };

  if (error) {
    return (
      <div className="center-screen">
        <Logo />
        <div className="card narrow">
          <p className="error">{error}</p>
          <button className="btn" onClick={() => void attachHost(false, setError)}>
            Try again
          </button>
          <button className="btn btn-ghost" onClick={() => navigate('/')}>
            Back
          </button>
        </div>
      </div>
    );
  }

  if (!view || view.role !== 'host') {
    return (
      <div className="center-screen">
        <Logo />
        <div className="spinner" aria-label="Loading" />
        <ConnectionBanner />
      </div>
    );
  }

  const joinUrl = `${joinBase}/join/${view.code}`;
  return (
    <>
      <ConnectionBanner />
      <SoundBlockedOverlay />
      {view.phase === 'lobby' ? (
        <HostLobby view={view} joinUrl={joinUrl} />
      ) : (
        <HostGame view={view as RoomView} joinUrl={joinUrl} onNewRoom={newRoom} />
      )}
    </>
  );
}
