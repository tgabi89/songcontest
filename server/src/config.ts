import { networkInterfaces } from 'node:os';

const int = (v: string | undefined, d: number) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? n : d;
};

export const config = {
  port: int(process.env.PORT, 3000),
  host: process.env.HOST ?? '0.0.0.0',
  musicProvider: (process.env.MUSIC_PROVIDER ?? 'deezer') as 'deezer' | 'mock',
  /** Public base URL used for join links/QR codes. Optional; the browser's origin is used otherwise. */
  publicUrl: process.env.PUBLIC_URL?.replace(/\/+$/, '') || null,
  maxRooms: int(process.env.MAX_ROOMS, 500),
  roomIdleMinutes: int(process.env.ROOM_IDLE_MINUTES, 20),
  roomMaxAgeHours: int(process.env.ROOM_MAX_AGE_HOURS, 12),
  isProduction: process.env.NODE_ENV === 'production',
};

/** LAN addresses, so a host on http://localhost can show a QR code phones can reach. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) out.push(a.address);
    }
  }
  return out;
}
