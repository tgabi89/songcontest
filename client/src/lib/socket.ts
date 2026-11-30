import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '../../../shared/types';

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export const socket: AppSocket = io({
  transports: ['websocket', 'polling'],
  reconnectionDelay: 500,
  reconnectionDelayMax: 3000,
});

// ---- Clock sync ----
// Every screen schedules the clip against the server clock, so phones and the
// big screen start playing together. We keep the offset from the sample with
// the smallest round trip, which is the most accurate.

let offset = 0;
let lastRtt: number | null = null;
let samples: { rtt: number; offset: number }[] = [];

async function syncOnce() {
  if (!socket.connected) return;
  const t0 = performance.now();
  const wall0 = Date.now();
  try {
    const serverNow = await socket.timeout(3000).emitWithAck('time:sync', { rtt: lastRtt });
    const rtt = performance.now() - t0;
    lastRtt = Math.round(rtt);
    samples.push({ rtt, offset: serverNow - (wall0 + rtt / 2) });
    samples = samples.slice(-10);
    offset = samples.reduce((best, s) => (s.rtt < best.rtt ? s : best)).offset;
  } catch {
    // Ignore; we'll try again shortly.
  }
}

async function burst() {
  for (let i = 0; i < 5; i++) {
    await syncOnce();
    await new Promise((r) => setTimeout(r, 150));
  }
}

socket.on('connect', () => {
  samples = [];
  void burst();
});
setInterval(() => void syncOnce(), 15_000);

/** Current time on the server's clock. */
export const serverNow = () => Date.now() + offset;

type AckResult<T> = ({ ok: true } & T) | { ok: false; error: string };

/** Emit with an acknowledgement, turning timeouts into a friendly error. */
export async function request<T = object>(
  emit: (s: AppSocket) => Promise<AckResult<T>>,
): Promise<AckResult<T>> {
  try {
    return await emit(socket.timeout(10_000) as unknown as AppSocket);
  } catch {
    return { ok: false, error: 'The server did not answer. Check your connection.' };
  }
}
