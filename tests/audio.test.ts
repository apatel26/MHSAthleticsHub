import { describe, expect, it } from 'vitest';
import { TONES, volumeToGain } from '@/components/audio';
import { DEFAULT_TV_SETTINGS, mergeSettings, tvSettingsSchema } from '@/lib/tv-settings';

describe('volume curve', () => {
  it('is silent at 0 and exactly full scale at 100%', () => {
    expect(volumeToGain(0)).toBe(0);
    expect(volumeToGain(1)).toBe(1);
  });

  it('never goes above full scale or below zero, and ignores nonsense', () => {
    expect(volumeToGain(5)).toBe(1);
    expect(volumeToGain(-3)).toBe(0);
    expect(volumeToGain(Number.NaN)).toBe(0);
    expect(volumeToGain(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('rises with every step of the slider', () => {
    let prev = -1;
    for (let pct = 0; pct <= 100; pct += 5) {
      const g = volumeToGain(pct / 100);
      expect(g).toBeGreaterThan(prev);
      prev = g;
    }
  });

  it('keeps the middle of the slider well below full volume', () => {
    expect(volumeToGain(0.5)).toBeLessThan(0.4);
    expect(volumeToGain(0.5)).toBeGreaterThan(0.3);
  });
});

describe('beep patterns', () => {
  it('has all four tones, each sounding for a sensible time', () => {
    for (const kind of ['tick', 'ten', 'end', 'switch'] as const) {
      const notes = TONES[kind];
      expect(notes.length).toBeGreaterThan(0);
      for (const n of notes) {
        expect(n.duration).toBeGreaterThan(0.1);
        expect(n.duration).toBeLessThan(2);
      }
    }
  });

  it('stays in the 1-2.5 kHz range where ears and TV speakers are strongest', () => {
    for (const notes of Object.values(TONES)) {
      for (const n of notes) {
        expect(n.freq).toBeGreaterThanOrEqual(1000);
        expect(n.freq).toBeLessThanOrEqual(2500);
      }
    }
  });

  it('gives the sounds different pitch or rhythm so they cannot be confused', () => {
    const sig = (k: keyof typeof TONES) => TONES[k].map(n => `${n.freq}/${n.at}/${n.duration}`).join('|');
    expect(new Set([sig('tick'), sig('ten'), sig('end'), sig('switch')]).size).toBe(4);
  });

  it('makes the "switch groups" alarm long and repeated, so it cannot be missed or mistaken for a timer beep', () => {
    const notes = TONES.switch;
    expect(notes.length).toBeGreaterThanOrEqual(6); // three rising pairs
    const end = Math.max(...notes.map(n => n.at + n.duration));
    expect(end).toBeGreaterThan(2);
    expect(Math.min(...notes.map(n => n.freq))).toBeLessThan(Math.max(...notes.map(n => n.freq))); // rises
  });

  it('plays notes one after another, never overlapping', () => {
    for (const notes of Object.values(TONES)) {
      for (let i = 1; i < notes.length; i++) expect(notes[i].at).toBeGreaterThanOrEqual(notes[i - 1].at + notes[i - 1].duration);
    }
  });
});

describe('TV volume setting', () => {
  it('defaults to full volume', () => {
    expect(DEFAULT_TV_SETTINGS.sound.volume).toBe(100);
    expect(mergeSettings(undefined).sound.volume).toBe(100);
  });

  it('keeps a volume a coach already chose', () => {
    expect(mergeSettings({ sound: { volume: 40 } }).sound.volume).toBe(40);
  });

  it('rejects volumes outside 0-100', () => {
    for (const volume of [-1, 101, 5.5]) {
      expect(tvSettingsSchema.safeParse({ ...DEFAULT_TV_SETTINGS, sound: { ...DEFAULT_TV_SETTINGS.sound, volume } }).success).toBe(false);
    }
  });
});
