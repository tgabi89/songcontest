import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  LIMITS,
  type ClientToServerEvents,
  type RoomView,
  type ServerToClientEvents,
} from '../../shared/types.js';
import { createApp } from '../src/app.js';
import { MockProvider } from '../src/music/mock.js';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;

let url = '';
let app: ReturnType<typeof createApp>;
const sockets: Client[] = [];

beforeAll(async () => {
  app = createApp({ provider: new MockProvider(), clientDir: '/nonexistent' });
  await new Promise<void>((r) => app.http.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(app.http.address() as AddressInfo).port}`;
});

afterAll(() => {
  for (const s of sockets) s.disconnect();
  app.stop();
  app.http.close();
});

function client(): Promise<Client> {
  const s: Client = connect(url, { transports: ['websocket'], forceNew: true });
  sockets.push(s);
  return new Promise((resolve, reject) => {
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

/** Keep the latest state a socket received and allow waiting for a condition. */
function tracker(s: Client) {
  let latest: RoomView | null = null;
  const waiters: { pred: (v: RoomView) => boolean; resolve: (v: RoomView) => void }[] = [];
  s.on('state', (v) => {
    latest = v;
    for (const w of waiters.splice(0)) {
      if (w.pred(v)) w.resolve(v);
      else waiters.push(w);
    }
  });
  return {
    get: () => latest,
    until: (pred: (v: RoomView) => boolean, timeoutMs = 15_000) =>
      new Promise<RoomView>((resolve, reject) => {
        if (latest && pred(latest)) return resolve(latest);
        const t = setTimeout(() => reject(new Error('Timed out waiting for state')), timeoutMs);
        waiters.push({ pred, resolve: (v) => (clearTimeout(t), resolve(v)) });
      }),
  };
}

describe('multiplayer over Socket.IO', () => {
  it(`hosts a ${LIMITS.maxPlayers}-player game from join to final`, async () => {
    const host = await client();
    const hostState = tracker(host);
    const created = await host.emitWithAck('host:create');
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const { code } = created;

    const players = await Promise.all(Array.from({ length: LIMITS.maxPlayers }, () => client()));
    const states = players.map(tracker);
    const joins = await Promise.all(
      players.map((p, i) => p.emitWithAck('player:join', { code: code.toLowerCase(), name: `Player ${i + 1}`, avatar: '🦊' })),
    );
    expect(joins.every((j) => j.ok)).toBe(true);

    const extra = await client();
    const rejected = await extra.emitWithAck('player:join', { code, name: 'One too many', avatar: '🐼' });
    expect(rejected.ok).toBe(false);

    await hostState.until((v) => v.players.length === LIMITS.maxPlayers);

    // Players cannot control the game.
    const sneaky = await players[0].emitWithAck('host:start');
    expect(sneaky.ok).toBe(false);

    const settings = { ...DEFAULT_SETTINGS, rounds: 3, answerSeconds: 10 as const, revealSeconds: 0 as const, audioMode: 'both' as const };
    expect((await host.emitWithAck('host:settings', { settings })).ok).toBe(true);
    expect((await host.emitWithAck('host:settings', { settings: { ...settings, rounds: 1000 } })).ok).toBe(false);
    expect((await host.emitWithAck('host:start')).ok).toBe(true);

    for (let round = 0; round < 3; round++) {
      await Promise.all(states.map((s) => s.until((v) => v.phase === 'question' && v.round?.index === round)));
      const pv = states[0].get()!;
      expect(pv.round?.options).toHaveLength(4);
      expect(pv.round?.previewUrl).toMatch(/mock-audio/);
      const answers = await Promise.all(
        players.map((p, i) => p.emitWithAck('player:answer', { round, choice: i % 4 })),
      );
      expect(answers.every((a) => a.ok)).toBe(true);
      const reveal = await hostState.until((v) => v.phase === 'reveal' && v.reveal !== null && v.round?.index === round);
      expect(reveal.reveal!.results).toHaveLength(LIMITS.maxPlayers);
      expect(reveal.reveal!.counts.reduce((a, b) => a + b, 0)).toBe(LIMITS.maxPlayers);
      const winners = reveal.reveal!.results.filter((r) => r.correct).length;
      expect(winners).toBe(reveal.reveal!.counts[reveal.reveal!.correctIndex]);
      expect((await host.emitWithAck('host:next')).ok).toBe(true);
    }

    const final = await hostState.until((v) => v.phase === 'final');
    expect(final.final?.songs).toHaveLength(3);
    expect(final.players.every((p) => p.gamesPlayed === 1)).toBe(true);
    const myFinal = await states[5].until((v) => v.phase === 'final');
    expect(myFinal.me?.rank).toBeGreaterThan(0);

    // A player reconnects from a new socket and keeps their score.
    const j = joins[5];
    if (!j.ok) return;
    const scoreBefore = final.players.find((p) => p.id === j.playerId)!.totalScore;
    players[5].disconnect();
    await hostState.until((v) => v.players.find((p) => p.id === j.playerId)?.connected === false);
    const again = await client();
    const resumed = await again.emitWithAck('player:resume', { code, playerId: j.playerId, token: j.token });
    expect(resumed.ok).toBe(true);
    const after = await hostState.until((v) => v.players.find((p) => p.id === j.playerId)?.connected === true);
    expect(after.players.find((p) => p.id === j.playerId)!.totalScore).toBe(scoreBefore);

    // The host refreshes the page and takes the room back.
    const host2 = await client();
    const badResume = await host2.emitWithAck('host:resume', { code, hostToken: 'nope' });
    expect(badResume.ok).toBe(false);
    expect((await host2.emitWithAck('host:resume', { code, hostToken: created.hostToken })).ok).toBe(true);
    expect((await host2.emitWithAck('host:playAgain')).ok).toBe(true);

    // Kicking someone tells their phone.
    const kickedTarget = joins[1];
    if (!kickedTarget.ok) return;
    const kicked = new Promise<void>((r) => players[1].once('kicked', () => r()));
    expect((await host2.emitWithAck('host:kick', { playerId: kickedTarget.playerId })).ok).toBe(true);
    await kicked;
  }, 60_000);

  it('rejects unknown room codes', async () => {
    const p = await client();
    const r = await p.emitWithAck('player:join', { code: 'ZZZZ', name: 'Ann', avatar: '🦊' });
    expect(r.ok).toBe(false);
  });

  it('serves config and search over HTTP', async () => {
    const cfg = (await (await fetch(`${url}/api/config`)).json()) as { provider: string; maxPlayers: number };
    expect(cfg.provider).toBe('mock');
    expect(cfg.maxPlayers).toBe(35);
    const search = (await (await fetch(`${url}/api/search?q=queen`)).json()) as { results: unknown[] };
    expect(search.results.length).toBeGreaterThan(0);
    const wav = await fetch(`${url}/api/mock-audio/test.wav`);
    expect(wav.headers.get('content-type')).toBe('audio/wav');
  });
});
