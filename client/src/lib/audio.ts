import { sfx } from './sfx';
import { serverNow } from './socket';
import { store } from './storage';

// One shared <audio> element. Browsers (iOS Safari in particular) only allow
// playback that starts from a tap, so we "unlock" the element on the first tap
// and reuse it for every song afterwards.

function silentWavUrl(): string {
  const samples = 800;
  const buf = new ArrayBuffer(44 + samples);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + samples, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  str(36, 'data');
  v.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) v.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

type Listener = () => void;

class AudioController {
  private el: HTMLAudioElement | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private fadeTimer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<Listener>();
  private silent: string | null = null;
  private currentUrl: string | null = null;
  /** The current clip has reached its start time and should be audible. */
  private started = false;
  unlocked = false;
  blocked = false;
  muted = store.get('muted') === '1';

  private audio(): HTMLAudioElement {
    if (!this.el) {
      this.el = new Audio();
      this.el.preload = 'auto';
      this.el.setAttribute('playsinline', '');
      this.el.muted = this.muted;
    }
    return this.el;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify() {
    for (const fn of this.listeners) fn();
  }

  /** Call from a click/tap handler; harmless to call often. */
  unlock() {
    sfx.unlock();
    if (this.unlocked && !this.blocked) return;
    const el = this.audio();
    const done = () => {
      this.unlocked = true;
      this.blocked = false;
      this.notify();
    };

    if (this.started) {
      // A song is due right now but was blocked: play it from this tap.
      el.play().then(done, () => this.notify());
      return;
    }
    if (this.currentUrl) {
      // A song is loaded for an upcoming round: unlock with it, muted, then rewind.
      el.muted = true;
      el.play()
        .then(() => {
          if (!this.started) {
            el.pause();
            el.currentTime = 0;
          }
          el.muted = this.muted;
          done();
        })
        .catch(() => {
          el.muted = this.muted;
        });
      return;
    }
    this.silent ??= silentWavUrl();
    el.src = this.silent;
    el.play()
      .then(() => {
        el.pause();
        done();
      })
      .catch(() => {
        // We'll show a "tap for sound" prompt if a song gets blocked.
      });
  }

  /** Start loading a clip so it is ready when the round begins. */
  prepare(url: string) {
    const el = this.audio();
    if (this.currentUrl === url) return;
    this.currentUrl = url;
    this.started = false;
    el.src = url;
    el.load();
  }

  /** Play `url` from the moment `startsAt` (server clock), catching up if late. */
  playAt(url: string, startsAt: number) {
    this.prepare(url);
    this.clearTimers();
    const el = this.audio();
    el.volume = 1;
    const start = () => {
      this.started = true;
      const late = Math.max(0, (serverNow() - startsAt) / 1000);
      try {
        if (late > 0.25 && el.readyState >= 1) el.currentTime = late;
        else if (el.currentTime > 0.25) el.currentTime = 0;
      } catch {
        // Seeking can fail before metadata loads; just play from the start.
      }
      el.play()
        .then(() => {
          this.blocked = false;
          this.unlocked = true;
          this.notify();
        })
        .catch((e: DOMException) => {
          if (e.name === 'NotAllowedError') {
            this.blocked = true;
            this.notify();
          }
        });
    };
    const delay = startsAt - serverNow();
    if (delay > 10) this.startTimer = setTimeout(start, delay);
    else start();
  }

  stop(fadeMs = 700) {
    this.clearTimers();
    this.started = false;
    if (this.blocked) {
      this.blocked = false;
      this.notify();
    }
    const el = this.el;
    if (!el || el.paused) return;
    if (fadeMs <= 0) {
      el.pause();
      return;
    }
    const steps = 14;
    let i = 0;
    this.fadeTimer = setInterval(() => {
      i++;
      el.volume = Math.max(0, 1 - i / steps);
      if (i >= steps) {
        this.clearTimers();
        el.pause();
        el.volume = 1;
      }
    }, fadeMs / steps);
  }

  setMuted(m: boolean) {
    this.muted = m;
    store.set('muted', m ? '1' : '0');
    this.audio().muted = m;
    this.notify();
  }

  private clearTimers() {
    if (this.startTimer) clearTimeout(this.startTimer);
    if (this.fadeTimer) clearInterval(this.fadeTimer);
    this.startTimer = null;
    this.fadeTimer = null;
  }
}

export const audio = new AudioController();
// One mute button silences music and sound effects alike.
sfx.isMuted = () => audio.muted;
