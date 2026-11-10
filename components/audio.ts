'use client';

/**
 * Beeps are synthesised with the Web Audio API, so there are no sound files to load and nothing to break offline.
 * Browsers only allow audio after a person has pressed a key or clicked, so `unlockAudio()` must be called from
 * such an event once. After that the timer can beep on its own.
 */
type AudioCtor = typeof AudioContext;

let ctx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof window === 'undefined') return null;
  const Ctor: AudioCtor | undefined = window.AudioContext || (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    return null;
  }
  return ctx;
}

export function unlockAudio(): boolean {
  const c = getCtx();
  if (!c) return false;
  if (c.state === 'suspended') void c.resume();
  return c.state === 'running';
}

export function audioRunning(): boolean {
  return ctx !== null && ctx.state === 'running';
}

export type Tone = 'ten' | 'tick' | 'end';

function beep(c: AudioContext, start: number, freq: number, duration: number, volume: number) {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  // Short attack and exponential release avoid the click you get from starting/stopping a tone abruptly.
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

export function playTone(kind: Tone, volume = 1): void {
  const c = getCtx();
  if (!c || c.state !== 'running') return;
  const t = c.currentTime + 0.01;
  const v = Math.max(0.0001, Math.min(1, volume));
  if (kind === 'tick') {
    beep(c, t, 880, 0.14, 0.7 * v);
  } else if (kind === 'ten') {
    // Two lower beeps so the 10-second warning sounds different from the final countdown.
    beep(c, t, 587, 0.16, 0.7 * v);
    beep(c, t + 0.24, 587, 0.16, 0.7 * v);
  } else {
    beep(c, t, 1175, 1.0, 0.8 * v);
  }
}
