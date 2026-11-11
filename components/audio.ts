'use client';

/**
 * Beeps are synthesised with the Web Audio API, so there are no sound files to load and nothing to break offline.
 * Browsers only allow audio after a person has pressed a key or clicked, so `unlockAudio()` must be called from
 * such an event once. After that the timer can beep on its own.
 *
 * Built to be LOUD in a big, noisy weight room:
 *  - square waves (about 3 dB more energy than a sine at the same peak, and rich in the harmonics small TV speakers play well)
 *  - pitches in the 1-2 kHz range where ears and TV speakers are most sensitive
 *  - full-level flat tones with only a tiny fade (the old beeps faded out the whole time they played)
 *  - 100% on the volume slider is the full-scale signal, the loudest the device can output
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

export type Tone = 'ten' | 'tick' | 'end' | 'switch';

export interface Note {
  /** Seconds after the start of the tone. */
  at: number;
  freq: number;
  duration: number;
}

/** The three sounds. Different pitch AND rhythm so they cannot be confused across a loud room. */
export const TONES: Record<Tone, Note[]> = {
  /** Last five seconds: one short, sharp, high beep each second. */
  tick: [{ at: 0, freq: 2000, duration: 0.18 }],
  /** Ten seconds left: a lower double beep. */
  ten: [
    { at: 0, freq: 1250, duration: 0.2 },
    { at: 0.3, freq: 1250, duration: 0.2 },
  ],
  /** Block over: one long tone. */
  end: [{ at: 0, freq: 1600, duration: 1.2 }],
  /** "Switch groups": a rising two-tone alarm played three times. Unlike any timer sound, so nobody mistakes it for a beep. */
  switch: [0, 0.85, 1.7].flatMap(at => [
    { at, freq: 1000, duration: 0.3 },
    { at: at + 0.35, freq: 1500, duration: 0.4 },
  ]),
};

/**
 * Slider position (0..1) to output level (0..1). A gentle curve makes the slider feel even to the ear
 * (the first half is not already almost full volume). 1 stays exactly full scale.
 */
export function volumeToGain(volume: number): number {
  if (!Number.isFinite(volume) || volume <= 0) return 0;
  return Math.pow(Math.min(1, volume), 1.5);
}

const ATTACK = 0.004; // seconds: just enough to avoid a click when the tone starts
const MAX_RELEASE = 0.04; // seconds: the fade at the end (also avoids a click)

function scheduleNote(c: BaseAudioContext, start: number, note: Note, peak: number): void {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = 'square';
  osc.frequency.value = note.freq;
  const end = start + note.duration;
  const release = Math.min(MAX_RELEASE, note.duration / 3);
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(peak, start + ATTACK);
  gain.gain.setValueAtTime(peak, end - release); // hold full level, then a short fade
  gain.gain.linearRampToValueAtTime(0, end);
  osc.connect(gain);
  gain.connect(c.destination);
  osc.start(start);
  osc.stop(end + 0.02);
}

/** Queue one tone on any audio context (also used with an offline context in tests). Returns the tone's length in seconds. */
export function scheduleTone(c: BaseAudioContext, kind: Tone, start: number, volume = 1): number {
  const peak = volumeToGain(volume);
  const notes = TONES[kind];
  if (peak > 0) for (const n of notes) scheduleNote(c, start + n.at, n, peak);
  return Math.max(...notes.map(n => n.at + n.duration));
}

export function playTone(kind: Tone, volume = 1): void {
  const c = getCtx();
  if (!c || c.state !== 'running') return;
  scheduleTone(c, kind, c.currentTime + 0.01, volume);
}

/** For the "Test sound" button: the 10-second double beep, then the end tone. Resolves false if sound is blocked. */
export async function playTest(volume: number): Promise<boolean> {
  const c = getCtx();
  if (!c) return false;
  try {
    if (c.state !== 'running') await c.resume();
  } catch {
    return false;
  }
  if (c.state !== 'running') return false;
  const t = c.currentTime + 0.02;
  const len = scheduleTone(c, 'ten', t, volume);
  scheduleTone(c, 'end', t + len + 0.35, volume);
  return true;
}
