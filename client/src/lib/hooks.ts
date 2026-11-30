import { useEffect, useState, useSyncExternalStore } from 'react';
import type { RoomView } from '../../../shared/types';
import { audio } from './audio';
import { serverNow, socket } from './socket';

// Room state lives in a module-level store so it survives page switches
// (e.g. the join form handing over to the play screen).
let currentView: RoomView | null = null;
const viewListeners = new Set<() => void>();
const setCurrentView = (v: RoomView | null) => {
  currentView = v;
  for (const fn of viewListeners) fn();
};

socket.on('state', (v) => setCurrentView(v));
socket.on('progress', (p) => {
  const v = currentView;
  if (!v?.round || v.round.index !== p.round) return;
  const answered = new Set(p.answeredIds);
  setCurrentView({
    ...v,
    round: { ...v.round, answeredCount: p.answeredCount, eligibleCount: p.eligibleCount },
    players: v.players.map((pl) => ({ ...pl, answered: answered.has(pl.id) })),
  });
});

export const clearRoomView = () => setCurrentView(null);

/** Latest room state from the server, with live answer-progress patches. */
export function useRoomView(): RoomView | null {
  return useSyncExternalStore(
    (fn) => {
      viewListeners.add(fn);
      return () => viewListeners.delete(fn);
    },
    () => currentView,
  );
}

/** Re-render every `ms` milliseconds and return the server time. */
export function useNow(ms = 200): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function useConnected(): boolean {
  return useSyncExternalStore(
    (fn) => {
      socket.on('connect', fn);
      socket.on('disconnect', fn);
      return () => {
        socket.off('connect', fn);
        socket.off('disconnect', fn);
      };
    },
    () => socket.connected,
  );
}

export function useAudioState() {
  return useSyncExternalStore(
    (fn) => audio.subscribe(fn),
    () => `${audio.muted}|${audio.blocked}|${audio.unlocked}`,
  );
}

/**
 * Play the round's clip on this device when the view includes one, and stop
 * it when the answer is revealed.
 */
export function useRoundAudio(view: RoomView | null) {
  const url = view?.round?.previewUrl;
  const startsAt = view?.round?.startsAt;
  const phase = view?.phase;
  // True from the countdown until answers close; staying true across the
  // countdown → question switch means the clip is scheduled exactly once.
  const active = phase === 'countdown' || phase === 'question';
  useEffect(() => {
    if (url && startsAt !== undefined && active) audio.playAt(url, startsAt);
  }, [url, startsAt, active]);
  useEffect(() => {
    if (!active) audio.stop(phase === 'reveal' ? 1200 : 0);
  }, [active, phase]);
}

/** Keep the phone screen awake while in a game (where supported). */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        lock = await navigator.wakeLock.request('screen');
        if (cancelled) void lock.release();
      } catch {
        // Not allowed (e.g. low battery). Fine.
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => {});
    };
  }, [active]);
}
