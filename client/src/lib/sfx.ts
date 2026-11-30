import { store } from './storage';
import type { Cue } from './timerCues';

// Game-show sound effects synthesized with the Web Audio API, so there are
// no audio files to load. The AudioContext must be started from a tap, which
// audio.unlock() takes care of.

export type Sound = Cue | 'roundEnd';

type Listener = () => void;

interface Note {
  freq: number;
  /** Seconds after the sound starts. */
  start: number;
  dur: number;
  type?: OscillatorType;
  gain?: number;
  /** Slide to this frequency over the note. */
  slideTo?: number;
}

const SOUNDS: Record<Sound, Note[]> = {
  // Countdown beeps: short and bright.
  count: [{ freq: 660, start: 0, dur: 0.14, type: 'triangle', gain: 0.5 }],
  // "Go!": a rising two-note chord as the clip starts.
  go: [
    { freq: 1047, start: 0, dur: 0.3, type: 'triangle', gain: 0.45 },
    { freq: 1319, start: 0, dur: 0.3, type: 'triangle', gain: 0.35 },
    { freq: 1568, start: 0.08, dur: 0.28, type: 'sine', gain: 0.3 },
  ],
  // Clock ticks for the last seconds: a woodblock-like click.
  tick: [{ freq: 1100, start: 0, dur: 0.06, type: 'sine', gain: 0.55 }],
  tickUrgent: [
    { freq: 1500, start: 0, dur: 0.07, type: 'square', gain: 0.22 },
    { freq: 1500, start: 0, dur: 0.07, type: 'sine', gain: 0.4 },
  ],
  // Time's up: the classic low game-show buzzer.
  timeUp: [
    { freq: 140, start: 0, dur: 0.7, type: 'sawtooth', gain: 0.35 },
    { freq: 147, start: 0, dur: 0.7, type: 'sawtooth', gain: 0.35 },
    { freq: 70, start: 0, dur: 0.7, type: 'square', gain: 0.15 },
  ],
  // Everyone answered before the time ran out: a happy "ding-ding".
  roundEnd: [
    { freq: 880, start: 0, dur: 0.16, type: 'sine', gain: 0.45 },
    { freq: 1319, start: 0.13, dur: 0.3, type: 'sine', gain: 0.45 },
  ],
};

class SoundEffects {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private listeners = new Set<Listener>();
  /** Per-device switch for timer sounds (music has its own mute). */
  enabled = store.get('sfx') !== '0';
  /** Set by the music player so one mute button silences everything. */
  isMuted: () => boolean = () => false;

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      // On iPhones, play through the speaker even when the silent switch is on,
      // like the music does (Safari 16.4+).
      const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
    } catch {
      // not supported
    }
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.7;
    // A gentle low-pass takes the harsh edge off the square/saw waves.
    const soften = this.ctx.createBiquadFilter();
    soften.type = 'lowpass';
    soften.frequency.value = 4000;
    this.master.connect(soften).connect(this.ctx.destination);
    return this.ctx;
  }

  /** Call from a tap/click so the browser lets us make sound. */
  unlock() {
    const ctx = this.context();
    if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => {});
  }

  play(sound: Sound) {
    if (!this.enabled || this.isMuted()) return;
    const ctx = this.context();
    if (!ctx || !this.master) return;
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
    const t0 = ctx.currentTime + 0.01;
    for (const n of SOUNDS[sound]) {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = n.type ?? 'sine';
      osc.frequency.setValueAtTime(n.freq, t0 + n.start);
      if (n.slideTo) osc.frequency.exponentialRampToValueAtTime(n.slideTo, t0 + n.start + n.dur);
      const peak = n.gain ?? 0.4;
      // Fast attack, smooth exponential release: no clicks.
      env.gain.setValueAtTime(0.0001, t0 + n.start);
      env.gain.exponentialRampToValueAtTime(peak, t0 + n.start + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0001, t0 + n.start + n.dur);
      osc.connect(env).connect(this.master);
      osc.start(t0 + n.start);
      osc.stop(t0 + n.start + n.dur + 0.02);
    }
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    store.set('sfx', on ? '1' : '0');
    for (const fn of this.listeners) fn();
    if (on) {
      this.unlock();
      this.play('count'); // a preview so you can hear the level
    }
  }
}

export const sfx = new SoundEffects();
