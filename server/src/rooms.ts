import { randomInt } from 'node:crypto';
import { DEFAULT_SETTINGS, type GameSettings } from '../../shared/types.js';
import type { MusicProvider } from './music/provider.js';
import { Room, type RoomEvents } from './room.js';

// Consonants only: codes are easy to read aloud and never spell words.
const CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';
const CODE_LENGTH = 4;

export function generateCode(): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

export function normalizeCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8) : '';
}

export interface RoomManagerOptions {
  maxRooms: number;
  /** Delete a room once nobody has been connected for this long. */
  idleMs: number;
  /** Delete any room older than this. */
  maxAgeMs: number;
  defaults?: GameSettings;
}

export class RoomManager {
  readonly rooms = new Map<string, Room>();

  constructor(
    private provider: MusicProvider,
    private events: RoomEvents,
    private opts: RoomManagerOptions,
  ) {}

  create(): Room | null {
    if (this.rooms.size >= this.opts.maxRooms) {
      this.sweep();
      if (this.rooms.size >= this.opts.maxRooms) return null;
    }
    let code = generateCode();
    for (let i = 0; this.rooms.has(code); i++) {
      if (i > 50) return null;
      code = generateCode();
    }
    const room = new Room(code, this.provider, this.events, this.opts.defaults ?? DEFAULT_SETTINGS);
    this.rooms.set(code, room);
    return room;
  }

  get(code: unknown): Room | undefined {
    return this.rooms.get(normalizeCode(code));
  }

  delete(code: string) {
    const room = this.rooms.get(code);
    if (!room) return;
    room.close();
    this.rooms.delete(code);
  }

  /** Remove abandoned and expired rooms. Returns the codes removed. */
  sweep(now = Date.now()): string[] {
    const removed: string[] = [];
    for (const [code, room] of this.rooms) {
      const idle = room.emptySince !== null && now - room.emptySince > this.opts.idleMs;
      const old = now - room.createdAt > this.opts.maxAgeMs;
      if (idle || old) {
        this.delete(code);
        removed.push(code);
      }
    }
    return removed;
  }
}
