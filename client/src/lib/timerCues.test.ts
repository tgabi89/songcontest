import { describe, expect, it } from 'vitest';
import { roundCues, upcomingCues } from './timerCues';

describe('timer cues', () => {
  it('beeps 3-2-1, says go, ticks the last 5 seconds and buzzes at the end', () => {
    const cues = roundCues(10_000, 30_000);
    expect(cues.map((c) => [c.at, c.cue])).toEqual([
      [7_000, 'count'],
      [8_000, 'count'],
      [9_000, 'count'],
      [10_000, 'go'],
      [25_000, 'tick'],
      [26_000, 'tick'],
      [27_000, 'tickUrgent'],
      [28_000, 'tickUrgent'],
      [29_000, 'tickUrgent'],
      [30_000, 'timeUp'],
    ]);
  });

  it('never ticks before the clip has started', () => {
    const ticks = roundCues(0, 3_000).filter((c) => c.cue.startsWith('tick'));
    expect(ticks.every((c) => c.at > 0)).toBe(true);
    expect(ticks).toHaveLength(2);
  });

  it('skips cues that are already past when a screen joins late', () => {
    const cues = roundCues(10_000, 30_000);
    expect(upcomingCues(cues, 9_200).map((c) => c.cue)[0]).toBe('go');
    // A cue that is only slightly late still plays.
    expect(upcomingCues(cues, 10_100).map((c) => c.cue)[0]).toBe('go');
    expect(upcomingCues(cues, 31_000)).toHaveLength(0);
  });
});
