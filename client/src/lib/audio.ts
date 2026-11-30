import { sfx } from './sfx';
import { serverNow, socket } from './socket';
import { store } from './storage';

// One shared <audio> element plays every clip. Browsers (iOS Safari in
// particular) only allow playback that starts from a tap, so the element is
// "unlocked" on the first tap and reused for every song afterwards.
//
// Playback heals itself: a watchdog checks twice a second that the clip is
// really playing, resumes it if it was paused, reloads it if it failed, and
// asks the server for a fresh link if the link itself is broken. Problems are
// reported to the server log so they can be diagnosed.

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

interface Target {
  url: string;
  startsAt: number;
  round: number;
}

const WATCH_MS = 500;
/** How long a clip may make no progress at all (not playing, not downloading) before we step in. */
const STUCK_MS = 3000;
/** More patience while the browser is still waiting for the server (slow Wi-Fi). */
const LOADING_STUCK_MS = 8000;
/** Give up (and show "No sound? Tap to retry") after this many fixes. */
const MAX_ATTEMPTS = 6;
const MEDIA_ERRORS = ['', 'aborted', 'network', 'decode', 'unsupported-or-broken-link'];

class AudioController {
  private el: HTMLAudioElement | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private fadeTimer: ReturnType<typeof setInterval> | null = null;
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<Listener>();
  private silent: string | null = null;
  private currentUrl: string | null = null;
  /** The clip that should be audible from `startsAt` on, or null between songs. */
  private target: Target | null = null;
  /** `startsAt` has passed for the current target. */
  private started = false;
  private attempts = 0;
  private refreshesForRound = new Map<number, number>();
  private reported = new Set<string>();
  /** Playback position + downloaded amount at the last check, to tell "stuck" from "still loading". */
  private lastProgress = -1;
  private stuckSince = 0;
  private pendingPreload: string | null = null;
  unlocked = false;
  /** The browser refused to start sound without a tap. */
  blocked = false;
  /** Automatic recovery gave up; a tap retries. */
  failed = false;
  muted = store.get('muted') === '1';

  private audio(): HTMLAudioElement {
    if (!this.el) {
      const el = new Audio();
      el.preload = 'auto';
      el.setAttribute('playsinline', '');
      el.muted = this.muted;
      el.addEventListener('loadedmetadata', () => {
        // A clip that loaded late (or was reloaded) catches up to the right spot.
        if (this.started) this.seekToNow();
      });
      el.addEventListener('playing', () => {
        if (this.target && this.started && this.attempts > 0) this.report('recovered', `after ${this.attempts} fix(es)`);
        this.blocked = false;
        this.failed = false;
        this.unlocked = true;
        this.stuckSince = 0;
        this.notify();
      });
      el.addEventListener('pause', () => {
        // Paused by something other than us (phone call, OS audio interruption…):
        // resume shortly, as long as the song should still be playing.
        if (!this.target || !this.started || el.ended || this.fadeTimer) return;
        setTimeout(() => {
          if (this.target && this.started && el.paused && !el.ended) this.tryPlay('resume-after-pause');
        }, 300);
      });
      el.addEventListener('error', () => {
        if (this.target) this.report('load-error', this.errorText());
      });
      this.el = el;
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

  private errorText(): string {
    const err = this.el?.error;
    return err ? `${MEDIA_ERRORS[err.code] ?? err.code}${err.message ? `: ${err.message}` : ''}` : 'no source';
  }

  /** Tell the server log about a problem, once per kind per round. */
  private report(kind: string, detail = '') {
    const round = this.target?.round ?? -1;
    const key = `${round}:${kind}`;
    if (this.reported.has(key)) return;
    this.reported.add(key);
    if (this.reported.size > 500) this.reported.clear();
    socket.emit('audio:report', { round, kind, detail });
  }

  /** Call from a click/tap handler; harmless to call often. */
  unlock(): void {
    sfx.unlock();
    if (this.started && !this.clipOver() && (this.blocked || this.failed || this.el?.paused)) return this.retryFromTap();
    if (this.unlocked) return;
    const el = this.audio();
    const done = () => {
      this.unlocked = true;
      this.blocked = false;
      this.notify();
    };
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

  /** From a tap on "Tap to turn on sound" / "No sound? Tap to retry". */
  retryFromTap(): void {
    sfx.unlock();
    const el = this.audio();
    this.blocked = false;
    this.failed = false;
    this.attempts = 0;
    this.notify();
    if (!this.target || !this.started) return this.unlock();
    if (this.clipOver()) return;
    if (el.error) this.reload();
    this.seekToNow();
    this.tryPlay('tap');
  }

  /** Start loading a clip so it is ready when the round begins. */
  prepare(url: string) {
    const el = this.audio();
    if (this.currentUrl === url && !el.error) return;
    this.currentUrl = url;
    el.src = url;
    el.load();
  }

  /** Load the next round's clip during the reveal (after the fade-out). */
  preload(url: string) {
    if (this.target) return;
    if (this.fadeTimer) this.pendingPreload = url;
    else this.prepare(url);
  }

  private elapsed(): number {
    return this.target ? (serverNow() - this.target.startsAt) / 1000 : 0;
  }

  private clipOver(): boolean {
    const d = this.el && Number.isFinite(this.el.duration) ? this.el.duration : 30;
    return this.elapsed() > d - 0.5;
  }

  /** Jump to where the song should be now (keeps late screens in sync). */
  private seekToNow() {
    const el = this.el;
    if (!el || !this.target || el.readyState < 1) return;
    const t = this.elapsed();
    const duration = Number.isFinite(el.duration) ? el.duration : 30;
    if (t < 0 || t > duration - 0.5) return;
    if (Math.abs(el.currentTime - t) > 0.6) {
      try {
        el.currentTime = t;
      } catch {
        // Not seekable yet; play from where it is.
      }
    }
  }

  private tryPlay(reason: string) {
    const el = this.audio();
    el.play().catch((e: DOMException) => {
      if (e.name === 'NotAllowedError') {
        if (!this.blocked) this.report('blocked-by-browser', reason);
        this.blocked = true;
        this.notify();
      } else if (e.name !== 'AbortError') {
        this.report('play-failed', `${e.name}: ${e.message}`.slice(0, 120));
      }
    });
  }

  private reload() {
    const el = this.audio();
    if (!this.target) return;
    this.currentUrl = this.target.url;
    el.src = this.target.url;
    el.load();
  }

  /** Play `url` from the moment `startsAt` (server clock), catching up if late. */
  playAt(url: string, startsAt: number, round: number) {
    const t = this.target;
    if (t && t.url === url && t.startsAt === startsAt) return;
    const newRound = !t || t.round !== round;
    this.target = { url, startsAt, round };
    if (newRound) {
      this.attempts = 0;
      this.failed = false;
    }
    this.pendingPreload = null;
    this.clearTimers();
    this.started = false;
    this.lastProgress = -1;
    this.stuckSince = 0;
    const el = this.audio();
    el.volume = 1;
    this.prepare(url);
    const start = () => {
      this.started = true;
      this.seekToNow();
      this.tryPlay('start');
    };
    const delay = startsAt - serverNow();
    if (delay > 10) this.startTimer = setTimeout(start, delay);
    else start();
    this.watchTimer = setInterval(() => this.watch(), WATCH_MS);
  }

  /** Runs twice a second while a song should be playing (or about to). */
  private watch() {
    const el = this.el;
    const target = this.target;
    if (!el || !target || this.blocked || this.failed) return;
    // Only a real media error counts as broken: browsers pass through a brief
    // "no source" state every time a new clip starts loading.
    const broken = !!el.error;
    if (!this.started) {
      // Fix a broken link during the countdown, before anyone notices.
      if (broken) this.recover('broken-before-start');
      return;
    }
    if (this.clipOver()) return;
    if (broken) return this.recover('broken');
    // Progress = playing forward, or at least still downloading.
    const buffered = el.buffered.length ? el.buffered.end(el.buffered.length - 1) : 0;
    const progress = el.currentTime + buffered;
    const moved = progress !== this.lastProgress;
    this.lastProgress = progress;
    if (!el.paused && moved) {
      this.stuckSince = 0;
      return;
    }
    const now = Date.now();
    if (!this.stuckSince) {
      this.stuckSince = now;
      if (el.paused) this.tryPlay('watchdog-resume');
      return;
    }
    const patience = el.networkState === HTMLMediaElement.NETWORK_LOADING ? LOADING_STUCK_MS : STUCK_MS;
    if (now - this.stuckSince >= patience) {
      this.stuckSince = now;
      this.recover(el.paused ? 'stays-paused' : 'stalled');
    }
  }

  private recover(reason: string) {
    const target = this.target;
    if (!target) return;
    this.attempts++;
    this.report(`fix-${this.attempts}`, `${reason}; ${this.errorText()}; ready=${this.el?.readyState} net=${this.el?.networkState}`);
    if (this.attempts > MAX_ATTEMPTS) {
      this.failed = true;
      this.report('gave-up', reason);
      this.notify();
      return;
    }
    const refreshes = this.refreshesForRound.get(target.round) ?? 0;
    if (this.attempts >= 2 && refreshes < 2) {
      // Reloading the same link didn't help: the link itself may be broken or
      // expired. The server fetches a new one and sends it to every screen.
      this.refreshesForRound.set(target.round, refreshes + 1);
      socket.emit('audio:refresh', { round: target.round }, () => {});
    }
    this.reload();
    if (this.started) this.tryPlay(reason);
  }

  stop(fadeMs = 700) {
    this.clearTimers();
    this.target = null;
    this.started = false;
    if (this.blocked || this.failed) {
      this.blocked = false;
      this.failed = false;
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
        const next = this.pendingPreload;
        this.pendingPreload = null;
        if (next && !this.target) this.prepare(next);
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
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.startTimer = null;
    this.fadeTimer = null;
    this.watchTimer = null;
  }
}

export const audio = new AudioController();
// One mute button silences music and sound effects alike.
sfx.isMuted = () => audio.muted;
