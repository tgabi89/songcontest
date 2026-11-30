// When each timer sound should play, on the server clock.

export type Cue = 'count' | 'go' | 'tick' | 'tickUrgent' | 'timeUp';

export interface TimedCue {
  at: number;
  cue: Cue;
}

/** Seconds before the end of the answer time that start ticking. */
export const TICK_SECONDS = 5;
/** The last few ticks use the higher, urgent sound. */
export const URGENT_SECONDS = 3;

/**
 * Cues for one round: three countdown beeps and a "go" as the clip starts,
 * ticks over the last seconds of answer time, then the time's-up buzzer.
 */
export function roundCues(startsAt: number, endsAt: number): TimedCue[] {
  const cues: TimedCue[] = [
    { at: startsAt - 3000, cue: 'count' },
    { at: startsAt - 2000, cue: 'count' },
    { at: startsAt - 1000, cue: 'count' },
    { at: startsAt, cue: 'go' },
  ];
  for (let s = TICK_SECONDS; s >= 1; s--) {
    const at = endsAt - s * 1000;
    if (at > startsAt) cues.push({ at, cue: s <= URGENT_SECONDS ? 'tickUrgent' : 'tick' });
  }
  cues.push({ at: endsAt, cue: 'timeUp' });
  return cues;
}

/** Cues still worth playing at `now`: a cue that is only slightly late still plays. */
export function upcomingCues(cues: TimedCue[], now: number, lateToleranceMs = 150): TimedCue[] {
  return cues.filter((c) => c.at >= now - lateToleranceMs);
}
