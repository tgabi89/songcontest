import express from 'express';
import { existsSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import path from 'node:path';
import { Server, type Socket } from 'socket.io';
import { LIMITS, type ClientToServerEvents, type ServerToClientEvents } from '../../shared/types.js';
import { config, lanAddresses } from './config.js';
import { mockWav } from './music/mock.js';
import type { MusicProvider } from './music/provider.js';
import type { Room } from './room.js';
import { RoomManager, normalizeCode } from './rooms.js';
import { parseSettings } from './validation.js';

interface SocketData {
  code?: string;
  role?: 'host' | 'player';
  playerId?: string;
  rtt: number | null;
}

type IO = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type AppSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

/** Small fixed-window limiter keyed by IP. */
class RateLimiter {
  private hits = new Map<string, { at: number; n: number }>();
  constructor(private max: number, private windowMs: number) {}
  allow(key: string): boolean {
    const now = Date.now();
    const h = this.hits.get(key);
    if (!h || now - h.at > this.windowMs) {
      this.hits.set(key, { at: now, n: 1 });
      if (this.hits.size > 10_000) this.hits.clear();
      return true;
    }
    h.n++;
    return h.n <= this.max;
  }
}

/** Short browser description for log lines, e.g. "iPhone Safari". */
export function browserOf(ua: string): string {
  const device = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'other';
  const browser = /SamsungBrowser/.test(ua) ? 'Samsung' : /Edg\//.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /CriOS|Chrome/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'other';
  return `${device} ${browser}`;
}

export interface AppOptions {
  provider: MusicProvider;
  clientDir?: string;
  maxRooms?: number;
  roomIdleMs?: number;
  roomMaxAgeMs?: number;
}

export function createApp(opts: AppOptions): { http: HttpServer; io: IO; rooms: RoomManager; stop: () => void } {
  const { provider } = opts;
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  const http = createServer(app);
  const io: IO = new Server(http, {
    cors: config.isProduction ? undefined : { origin: true },
    pingInterval: 10_000,
    pingTimeout: 20_000,
    maxHttpBufferSize: 64 * 1024,
  });

  const broadcast = (room: Room) => {
    const { host, players } = room.views();
    for (const sid of room.hostSockets) io.sockets.sockets.get(sid)?.emit('state', host);
    for (const p of room.players.values()) {
      const view = players.get(p.id);
      if (!view) continue;
      for (const sid of p.sockets) io.sockets.sockets.get(sid)?.emit('state', view);
    }
  };

  const rooms = new RoomManager(
    provider,
    {
      change: broadcast,
      progress: (room) => io.to(`room:${room.code}`).emit('progress', room.progressInfo()),
    },
    {
      maxRooms: opts.maxRooms ?? config.maxRooms,
      idleMs: opts.roomIdleMs ?? config.roomIdleMinutes * 60_000,
      maxAgeMs: opts.roomMaxAgeMs ?? config.roomMaxAgeHours * 3_600_000,
    },
  );

  const sweeper = setInterval(() => {
    for (const code of rooms.sweep()) io.to(`room:${code}`).emit('closed');
  }, 60_000);
  sweeper.unref();

  // ---------- HTTP API ----------

  const searchLimiter = new RateLimiter(40, 60_000);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.rooms.size, provider: provider.name });
  });

  app.get('/api/config', (_req, res) => {
    res.json({ provider: provider.name, maxPlayers: LIMITS.maxPlayers, publicUrl: config.publicUrl, lan: lanAddresses() });
  });

  app.get('/api/search', async (req, res) => {
    if (!searchLimiter.allow(req.ip ?? '')) return void res.status(429).json({ error: 'Too many searches, slow down a little' });
    const q = String(req.query.q ?? '').trim().slice(0, 100);
    if (q.length < 2) return void res.json({ results: [] });
    try {
      res.json({ results: await provider.search(q) });
    } catch (e) {
      res.status(502).json({ error: `Search failed: ${(e as Error).message}` });
    }
  });

  app.get('/api/resolve', async (req, res) => {
    if (!searchLimiter.allow(req.ip ?? '')) return void res.status(429).json({ error: 'Too many requests' });
    const url = String(req.query.url ?? '').trim().slice(0, 500);
    try {
      const source = await provider.resolveLink(url);
      if (!source) return void res.status(400).json({ error: 'That does not look like a Deezer playlist, album or artist link' });
      res.json({ source });
    } catch (e) {
      res.status(502).json({ error: `Could not open that link: ${(e as Error).message}` });
    }
  });

  if (provider.name === 'mock') {
    app.get('/api/mock-audio/:file', (req, res) => {
      const id = req.params.file.replace(/\.wav$/, '');
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(mockWav(id));
    });
  }

  app.use('/api', (_req, res) => void res.status(404).json({ error: 'Not found' }));

  const clientDir = opts.clientDir ?? path.resolve(process.cwd(), 'dist/client');
  if (existsSync(clientDir)) {
    app.use(express.static(clientDir, { index: false, maxAge: '1h' }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/socket.io')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  }

  // ---------- sockets ----------

  const createLimiter = new RateLimiter(10, 60_000);
  const reportLimiter = new RateLimiter(30, 60_000);
  // Generous: at a party every phone on the same Wi-Fi shares one public IP.
  const joinLimiter = new RateLimiter(300, 60_000);

  const ipOf = (s: AppSocket) =>
    String(s.handshake.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || s.handshake.address;

  const leaveCurrent = (socket: AppSocket) => {
    const { code } = socket.data;
    if (!code) return;
    rooms.get(code)?.detachSocket(socket.id);
    void socket.leave(`room:${code}`);
    socket.data.code = undefined;
    socket.data.role = undefined;
    socket.data.playerId = undefined;
  };

  const hostRoom = (socket: AppSocket): Room | null => {
    if (socket.data.role !== 'host' || !socket.data.code) return null;
    return rooms.get(socket.data.code) ?? null;
  };

  const notHost = { ok: false as const, error: 'You are not hosting a game' };
  const safeAck = <A extends (...args: never[]) => void>(ack: A | undefined): A =>
    (typeof ack === 'function' ? ack : () => {}) as A;

  io.on('connection', (socket: AppSocket) => {
    socket.data.rtt = null;

    socket.on('time:sync', (p, ack) => {
      const rtt = Number(p?.rtt);
      if (Number.isFinite(rtt) && rtt >= 0 && rtt < 5000) socket.data.rtt = rtt;
      safeAck(ack)(Date.now());
    });

    socket.on('host:create', (ack) => {
      ack = safeAck(ack);
      if (!createLimiter.allow(ipOf(socket))) return ack({ ok: false, error: 'Too many games created, wait a minute' });
      const room = rooms.create();
      if (!room) return ack({ ok: false, error: 'The server is full right now, try again later' });
      leaveCurrent(socket);
      socket.data.code = room.code;
      socket.data.role = 'host';
      void socket.join(`room:${room.code}`);
      ack({ ok: true, code: room.code, hostToken: room.hostToken });
      room.attachHostSocket(socket.id);
    });

    socket.on('host:resume', (p, ack) => {
      ack = safeAck(ack);
      const room = rooms.get(p?.code);
      if (!room || room.hostToken !== p?.hostToken) return ack({ ok: false, error: 'Game not found' });
      if (socket.data.code === room.code && socket.data.role === 'host') {
        ack({ ok: true });
        return broadcast(room);
      }
      leaveCurrent(socket);
      socket.data.code = room.code;
      socket.data.role = 'host';
      void socket.join(`room:${room.code}`);
      ack({ ok: true });
      room.attachHostSocket(socket.id);
    });

    socket.on('host:settings', (p, ack) => {
      ack = safeAck(ack);
      const room = hostRoom(socket);
      if (!room) return ack(notHost);
      const parsed = parseSettings(p?.settings);
      if (!parsed.ok) return ack(parsed);
      ack(room.setSettings(parsed.settings));
    });

    socket.on('host:start', async (ack) => {
      ack = safeAck(ack);
      const room = hostRoom(socket);
      if (!room) return ack(notHost);
      ack(await room.start());
    });

    socket.on('host:next', (ack) => {
      ack = safeAck(ack);
      const room = hostRoom(socket);
      ack(room ? room.next() : notHost);
    });

    socket.on('host:end', (ack) => {
      ack = safeAck(ack);
      const room = hostRoom(socket);
      ack(room ? room.end() : notHost);
    });

    socket.on('host:playAgain', (ack) => {
      ack = safeAck(ack);
      const room = hostRoom(socket);
      ack(room ? room.playAgain() : notHost);
    });

    socket.on('host:kick', (p, ack) => {
      ack = safeAck(ack);
      const room = hostRoom(socket);
      if (!room) return ack(notHost);
      const removed = room.kick(String(p?.playerId ?? ''));
      if (!removed) return ack({ ok: false, error: 'Player not found' });
      for (const sid of removed.sockets) {
        const s = io.sockets.sockets.get(sid);
        if (!s) continue;
        s.emit('kicked');
        void s.leave(`room:${room.code}`);
        s.data.code = undefined;
        s.data.role = undefined;
        s.data.playerId = undefined;
      }
      ack({ ok: true });
    });

    socket.on('host:close', (ack) => {
      ack = safeAck(ack);
      const room = hostRoom(socket);
      if (!room) return ack(notHost);
      io.to(`room:${room.code}`).emit('closed');
      rooms.delete(room.code);
      ack({ ok: true });
    });

    socket.on('player:join', (p, ack) => {
      ack = safeAck(ack);
      if (!joinLimiter.allow(ipOf(socket))) return ack({ ok: false, error: 'Too many attempts, wait a minute' });
      const code = normalizeCode(p?.code);
      const room = rooms.get(code);
      if (!room) return ack({ ok: false, error: `No game with code ${code || '…'}` });
      const res = room.addPlayer(p?.name, p?.avatar);
      if (!res.ok) return ack(res);
      leaveCurrent(socket);
      socket.data.code = room.code;
      socket.data.role = 'player';
      socket.data.playerId = res.player.id;
      void socket.join(`room:${room.code}`);
      ack({ ok: true, playerId: res.player.id, token: res.player.token });
      room.attachPlayerSocket(res.player, socket.id);
    });

    socket.on('player:resume', (p, ack) => {
      ack = safeAck(ack);
      const room = rooms.get(p?.code);
      if (!room) return ack({ ok: false, error: 'That game has ended' });
      const res = room.resumePlayer(String(p?.playerId ?? ''), String(p?.token ?? ''));
      if (!res.ok) return ack(res);
      if (socket.data.code === room.code && socket.data.playerId === res.player.id) {
        ack({ ok: true });
        return broadcast(room);
      }
      leaveCurrent(socket);
      socket.data.code = room.code;
      socket.data.role = 'player';
      socket.data.playerId = res.player.id;
      void socket.join(`room:${room.code}`);
      ack({ ok: true });
      room.attachPlayerSocket(res.player, socket.id);
    });

    socket.on('player:answer', (p, ack) => {
      ack = safeAck(ack);
      const { code, role, playerId } = socket.data;
      const room = code ? rooms.get(code) : undefined;
      if (!room || role !== 'player' || !playerId) return ack({ ok: false, error: 'You are not in a game' });
      ack(room.answer(playerId, Number(p?.round), Number(p?.choice), socket.data.rtt));
    });

    socket.on('player:leave', () => {
      const { code, role, playerId } = socket.data;
      const room = code ? rooms.get(code) : undefined;
      if (room && role === 'player' && playerId) {
        room.removePlayer(playerId);
        void socket.leave(`room:${room.code}`);
        socket.data.code = undefined;
        socket.data.role = undefined;
        socket.data.playerId = undefined;
      }
    });

    // ---- audio troubleshooting ----

    const audioLog = (msg: string) => {
      const { code, role } = socket.data;
      console.log(`[audio] room=${code ?? '-'} ${role ?? '-'} ${msg} | ${browserOf(String(socket.handshake.headers['user-agent'] ?? ''))}`);
    };

    socket.on('audio:report', (p) => {
      if (!socket.data.code || !reportLimiter.allow(socket.id)) return;
      const kind = String(p?.kind ?? '').replace(/[^\w:-]/g, '').slice(0, 40);
      const detail = String(p?.detail ?? '').replace(/[\r\n]/g, ' ').slice(0, 160);
      audioLog(`round=${Number(p?.round) + 1} ${kind}${detail ? ` (${detail})` : ''}`);
    });

    socket.on('audio:refresh', async (p, ack) => {
      ack = safeAck(ack);
      const room = socket.data.code ? rooms.get(socket.data.code) : undefined;
      if (!room) return ack({ ok: false, error: 'You are not in a game' });
      const round = Number(p?.round);
      const res = await room.refreshPreview(round);
      if (res.ok && res.refreshed) audioLog(`round=${round + 1} fresh clip link sent to everyone`);
      ack(res.ok ? { ok: true } : res);
    });

    socket.on('disconnect', () => leaveCurrent(socket));
  });

  return {
    http,
    io,
    rooms,
    stop: () => {
      clearInterval(sweeper);
      for (const code of [...rooms.rooms.keys()]) rooms.delete(code);
      io.close();
    },
  };
}
