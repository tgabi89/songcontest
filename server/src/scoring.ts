export const SCORING = {
  /** Points for a correct answer given at the very last moment. */
  minCorrect: 500,
  /** Points for an instant correct answer. */
  maxCorrect: 1000,
  /** Extra points per consecutive correct answer after the first. */
  streakStep: 50,
  maxStreakBonus: 250,
};

/**
 * Correct answers earn 500–1000 points depending on speed, plus a streak
 * bonus. Wrong or missing answers earn nothing and reset the streak.
 */
export function scoreAnswer(opts: {
  correct: boolean;
  timeMs: number | null;
  answerMs: number;
  streakBefore: number;
}): { points: number; streak: number } {
  if (!opts.correct || opts.timeMs === null) return { points: 0, streak: 0 };
  const frac = Math.min(1, Math.max(0, opts.timeMs / opts.answerMs));
  const speed = Math.round(SCORING.maxCorrect - (SCORING.maxCorrect - SCORING.minCorrect) * frac);
  const streak = opts.streakBefore + 1;
  const bonus = Math.min(SCORING.maxStreakBonus, (streak - 1) * SCORING.streakStep);
  return { points: speed + bonus, streak };
}
