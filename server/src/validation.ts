import { z } from 'zod';
import { LIMITS, MIXES, type GameSettings } from '../../shared/types.js';

const oneOf = <T extends readonly number[]>(values: T) =>
  z.number().refine((v) => (values as readonly number[]).includes(v), { message: `Must be one of ${values.join(', ')}` });

export const sourceSchema = z
  .object({
    kind: z.enum(['mix', 'chart', 'playlistSearch', 'playlist', 'album', 'artist']),
    id: z.string().trim().min(1).max(200),
    label: z.string().trim().min(1).max(120),
  })
  .refine((s) => s.kind !== 'mix' || s.id in MIXES, { message: 'Unknown mix' });

export const settingsSchema = z.object({
  sources: z.array(sourceSchema).min(1, 'Pick at least one music pack').max(LIMITS.maxSources),
  rounds: z.number().int().min(LIMITS.minRounds).max(LIMITS.maxRounds),
  answerSeconds: oneOf(LIMITS.answerSeconds),
  revealSeconds: oneOf(LIMITS.revealSeconds),
  timeLimitMinutes: z.number().int().min(0).max(LIMITS.maxTimeLimitMinutes),
  questionType: z.enum(['title', 'artist', 'both', 'mixed']),
  audioMode: z.enum(['host', 'players', 'both']),
  maxPlayers: z.number().int().min(1).max(LIMITS.maxPlayers),
  englishOnly: z.boolean(),
  difficulty: z.enum(['easy', 'mixed', 'hard']),
});

export function parseSettings(input: unknown): { ok: true; settings: GameSettings } | { ok: false; error: string } {
  const r = settingsSchema.safeParse(input);
  if (r.success) return { ok: true, settings: r.data as GameSettings };
  const issue = r.error.issues[0];
  return { ok: false, error: `${issue.path.join('.') || 'settings'}: ${issue.message}` };
}
