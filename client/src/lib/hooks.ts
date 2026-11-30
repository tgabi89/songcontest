import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { RoomView } from '../../../shared/types';
import { audio } from './audio';
import { sfx } from './sfx';
import { serverNow, socket } from './socket';
import { roundCues, upcomingCues } from './timerCues';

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
    () => `${audio.muted}|${audio.blocked}|${audio.failed}|${audio.unlocked}`,
  );
}

/**
 * Play the round's clip on this device when the view includes one, and stop
 * it when the answer is revealed.
 */
export function useRoundAudio(view: RoomView | null) {
  const url = view?.round?.previewUrl;
  const startsAt = view?.round?.startsAt;
  const index = view?.round?.index;
  const preloadUrl = view?.round?.preloadUrl;
  const phase = view?.phase;
  // True from the countdown until answers close; staying true across the
  // countdown → question switch means the clip is scheduled exactly once.
  // A fresh link from the server (after a playback problem) re-runs it.
  const active = phase === 'countdown' || phase === 'question';
  useEffect(() => {
    if (url && startsAt !== undefined && index !== undefined && active) audio.playAt(url, startsAt, index);
  }, [url, startsAt, index, active]);
  useEffect(() => {
    if (!active) audio.stop(phase === 'reveal' ? 1200 : 0);
  }, [active, phase]);
  // While the answer is shown, start downloading the next song.
  useEffect(() => {
    if (phase === 'reveal' && preloadUrl) audio.preload(preloadUrl);
  }, [phase, preloadUrl]);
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

/**
 * Timer sounds for this device: countdown beeps, the "go" as the clip starts,
 * ticks over the last seconds, and a buzzer when time runs out (or a chime
 * if everyone answered early). Scheduled on the server clock.
 */
export function useTimerSounds(view: RoomView | null, active: boolean) {
  const round = view?.round;
  const phase = view?.phase;
  const index = round?.index;
  const startsAt = round?.startsAt;
  const endsAt = round?.endsAt;
  // Stays true across countdown → question, so a round is scheduled once.
  const live = active && (phase === 'countdown' || phase === 'question');
  const fired = useRef(new Set<string>());
  const timeUpRound = useRef(-1);
  const prevPhase = useRef(phase);

  useEffect(() => {
    if (!live || index === undefined || startsAt === undefined || endsAt === undefined) return;
    const now = serverNow();
    const timers = upcomingCues(roundCues(startsAt, endsAt), now).map((c) => {
      const key = `${index}:${c.at}:${c.cue}`;
      return setTimeout(() => {
        if (fired.current.has(key)) return;
        fired.current.add(key);
        if (c.cue === 'timeUp') timeUpRound.current = index;
        sfx.play(c.cue);
      }, Math.max(0, c.at - now));
    });
    return () => timers.forEach(clearTimeout);
  }, [live, index, startsAt, endsAt]);

  useEffect(() => {
    const was = prevPhase.current;
    prevPhase.current = phase;
    if (!active || phase !== 'reveal' || was !== 'question' || index === undefined) return;
    // The answer was revealed before the buzzer: everyone was in (or the host skipped).
    if (timeUpRound.current !== index) sfx.play('roundEnd');
  }, [phase, active, index]);
}
