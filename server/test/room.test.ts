import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, LIMITS, type GameSettings } from '../../shared/types.js';
import { MockProvider } from '../src/music/mock.js';
import type { MusicProvider, Track } from '../src/music/provider.js';
import { Room } from '../src/room.js';

const settings = (over: Partial<GameSettings> = {}): GameSettings => ({
  ...DEFAULT_SETTINGS,
  rounds: 3,
  answerSeconds: 10,
  revealSeconds: 5,
  timeLimitMinutes: 0,
  ...over,
});

function setup(provider: MusicProvider = new MockProvider()) {
  const events = { change: vi.fn(), progress: vi.fn() };
  const room = new Room('BCDF', provider, events, settings());
  const join = (name: string) => {
    const r = room.addPlayer(name, '🦊');
    if (!r.ok) throw new Error(r.error);
    room.attachPlayerSocket(r.player, `sock-${name}`);
    return r.player;
  };
  return { room, events, join };
}

const correctIndex = (room: Room) => room.views().host.reveal?.correctIndex;

describe('Room', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('runs a full game: countdown → question → reveal → final', async () => {
    const { room, join } = setup();
    const a = join('Ann');
    const b = join('Bob');
    expect((await room.start()).ok).toBe(true);
    expect(room.phase).toBe('countdown');
    expect(room.views().host.round?.options).toBeUndefined();

    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(i === 0 ? LIMITS.firstCountdownMs : LIMITS.countdownMs);
      expect(room.phase).toBe('question');
      const view = room.views().players.get(a.id)!;
      expect(view.round?.options?.length).toBe(4);
      expect(view.round?.index).toBe(i);
      // Ann answers 1s in, Bob never answers.
      await vi.advanceTimersByTimeAsync(1000);
      expect(room.answer(a.id, i, 0, 0).ok).toBe(true);
      expect(room.answer(a.id, i, 1, 0).ok).toBe(false); // only one answer
      await vi.advanceTimersByTimeAsync(10_000);
      expect(room.phase).toBe('reveal');
      const reveal = room.views().host.reveal!;
      expect(reveal.results.find((r) => r.playerId === b.id)?.points).toBe(0);
      await vi.advanceTimersByTimeAsync(5000);
    }
    expect(room.phase).toBe('final');
    const host = room.views().host;
    expect(host.final?.songs).toHaveLength(3);
    expect(host.players.every((p) => p.gamesPlayed === 1)).toBe(true);
    expect(host.players.find((p) => p.id === b.id)?.score).toBe(0);
  });

  it('ends the question early once every connected player answered', async () => {
    const { room, join } = setup();
    const a = join('Ann');
    const b = join('Bob');
    await room.start();
    await vi.advanceTimersByTimeAsync(LIMITS.firstCountdownMs);
    room.answer(a.id, 0, 0, 0);
    expect(room.phase).toBe('question');
    room.answer(b.id, 0, 1, 0);
    await vi.advanceTimersByTimeAsync(800);
    expect(room.phase).toBe('reveal');
  });

  it('scores faster correct answers higher and compensates for latency', async () => {
    const { room, join } = setup();
    const fast = join('Fast');
    const slow = join('Slow');
    const laggy = join('Laggy');
    await room.start();
    await vi.advanceTimersByTimeAsync(LIMITS.firstCountdownMs);
    // Find the right answer by peeking at the prepared round through a reveal later;
    // here everyone picks the same option so we compare timing only.
    await vi.advanceTimersByTimeAsync(500);
    room.answer(fast.id, 0, 2, 0);
    await vi.advanceTimersByTimeAsync(300);
    room.answer(laggy.id, 0, 2, 300); // arrives at 800ms but had 300ms RTT → counted as 500ms
    await vi.advanceTimersByTimeAsync(4000);
    room.answer(slow.id, 0, 2, 0);
    await vi.advanceTimersByTimeAsync(800);
    const reveal = room.views().host.reveal!;
    const res = (id: string) => reveal.results.find((r) => r.playerId === id)!;
    expect(res(fast.id).timeMs).toBe(500);
    expect(res(laggy.id).timeMs).toBe(500);
    expect(res(slow.id).timeMs).toBe(4800);
    if (correctIndex(room) === 2) {
      expect(res(fast.id).points).toBeGreaterThan(res(slow.id).points);
      expect(res(fast.id).points).toBe(res(laggy.id).points);
    } else {
      expect(res(fast.id).points).toBe(0);
    }
  });

  it('manual reveal waits for the host', async () => {
    const { room, join } = setup();
    room.setSettings(settings({ revealSeconds: 0 }));
    const a = join('Ann');
    await room.start();
    await vi.advanceTimersByTimeAsync(LIMITS.firstCountdownMs);
    room.answer(a.id, 0, 0, 0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(room.phase).toBe('reveal');
    expect(room.views().host.reveal?.nextAt).toBeNull();
    expect(room.next().ok).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(room.phase).toBe('countdown');
  });

  it('stops at the time limit', async () => {
    const { room, join } = setup();
    room.setSettings(settings({ rounds: 20, timeLimitMinutes: 1 }));
    join('Ann');
    await room.start();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(room.phase).toBe('final');
    expect(room.notice).toMatch(/time/i);
    const played = room.views().host.final!.songs.length;
    expect(played).toBeGreaterThan(0);
    expect(played).toBeLessThan(20);
  });

  it('keeps a running total over several games', async () => {
    const { room, join } = setup();
    const a = join('Ann');
    for (let game = 0; game < 2; game++) {
      await room.start();
      for (let i = 0; i < 3; i++) {
        await vi.advanceTimersByTimeAsync(LIMITS.firstCountdownMs);
        // Answer correctly by trying the option we will learn is right: cheat via view of reveal is
        // not possible before closing, so just answer 0 and accept whatever happens.
        room.answer(a.id, i, 0, 0);
        await vi.advanceTimersByTimeAsync(1000);
        await vi.advanceTimersByTimeAsync(5000);
      }
      expect(room.phase).toBe('final');
      const p = room.views().host.players[0];
      expect(p.gamesPlayed).toBe(game + 1);
      if (game === 0) room.playAgain();
    }
  });

  it('enforces the player cap, unique names and reconnects', () => {
    const { room, join } = setup();
    room.setSettings(settings({ maxPlayers: 3 }));
    const ann = join('Ann');
    const ann2 = join('ann');
    expect(ann2.name).toBe('ann 2');
    join('Cid');
    const full = room.addPlayer('Dee', '🐼');
    expect(full.ok).toBe(false);

    // Ann's phone locks: her slot is reusable in the lobby, but she can resume first.
    room.detachSocket('sock-Ann');
    expect(room.views().host.players.find((p) => p.id === ann.id)?.connected).toBe(false);
    const back = room.resumePlayer(ann.id, ann.token);
    expect(back.ok).toBe(true);
    expect(room.resumePlayer(ann.id, 'wrong').ok).toBe(false);
  });

  it('kicked players cannot come back', () => {
    const { room, join } = setup();
    const a = join('Ann');
    room.kick(a.id);
    expect(room.players.size).toBe(0);
    expect(room.resumePlayer(a.id, a.token).ok).toBe(false);
  });

  it('only gives the clip to the screens that should play it', async () => {
    const { room, join } = setup();
    const a = join('Ann');
    await room.start();
    let v = room.views();
    expect(v.host.round?.previewUrl).toBeTruthy();
    expect(v.players.get(a.id)?.round?.previewUrl).toBeUndefined();
    room.end();
    room.setSettings(settings({ audioMode: 'players' }));
    await room.start();
    v = room.views();
    expect(v.host.round?.previewUrl).toBeUndefined();
    expect(v.players.get(a.id)?.round?.previewUrl).toBeTruthy();
  });

  it('swaps in a spare song when a clip cannot be loaded', async () => {
    const base = new MockProvider();
    let calls = 0;
    const flaky: MusicProvider = {
      name: 'flaky',
      getTracks: (s) => base.getTracks(s),
      search: (q) => base.search(q),
      resolveLink: (u) => base.resolveLink(u),
      getFreshPreview: async (t: Track) => (calls++ === 0 ? null : t.previewUrl),
    };
    const { room, join } = setup(flaky);
    join('Ann');
    expect((await room.start()).ok).toBe(true);
    expect(room.phase).toBe('countdown');
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it('reports a helpful notice when no songs can be loaded', async () => {
    const broken: MusicProvider = {
      name: 'broken',
      getTracks: async () => {
        throw new Error('network down');
      },
      getFreshPreview: async () => null,
      search: async () => [],
      resolveLink: async () => null,
    };
    const { room, join } = setup(broken);
    join('Ann');
    const r = await room.start();
    expect(r.ok).toBe(false);
    expect(room.phase).toBe('lobby');
    expect(room.notice).toMatch(/network down/);
  });
});

describe('Room audio recovery', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends everyone a fresh clip link when a screen reports a broken one', async () => {
    const { room, join, events } = setup();
    join('Ann');
    await room.start();
    const before = room.views().host.round!.previewUrl!;
    events.change.mockClear();

    const res = await room.refreshPreview(0);
    expect(res).toEqual({ ok: true, refreshed: true });
    const after = room.views().host.round!.previewUrl!;
    expect(after).not.toBe(before);
    expect(after.split('?')[0]).toBe(before.split('?')[0]);
    expect(events.change).toHaveBeenCalled();

    // 35 phones asking at once (or again within a few seconds) cause one refresh only.
    const many = await Promise.all([room.refreshPreview(0), room.refreshPreview(0)]);
    expect(many.every((r) => r.ok && !r.refreshed)).toBe(true);
    // Asking about another round does nothing.
    expect((await room.refreshPreview(3)).ok).toBe(false);
  });

  it('shares the next clip during the reveal so screens can preload it', async () => {
    const { room, join } = setup();
    const a = join('Ann');
    await room.start();
    await vi.advanceTimersByTimeAsync(LIMITS.firstCountdownMs);
    expect(room.views().host.round!.preloadUrl).toBeUndefined();
    room.answer(a.id, 0, 0, 0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(room.phase).toBe('reveal');
    const v = room.views();
    const preload = v.host.round!.preloadUrl;
    expect(preload).toBeTruthy();
    // Default audio mode is "host": phones don't get it.
    expect(v.players.get(a.id)!.round!.preloadUrl).toBeUndefined();
    await vi.advanceTimersByTimeAsync(5000);
    expect(room.phase).toBe('countdown');
    expect(room.views().host.round!.previewUrl).toBe(preload);
  });
});
