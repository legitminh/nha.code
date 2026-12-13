import type { Instrument } from '@legitminh/nha.code.editor';

/**
 * What nhacode makes of the editor engine (@legitminh/nha.code.editor). The engine can do more
 * than nhacode shows: this file says which editors, instruments and steps the app offers.
 */

export type EditorId = 'nha.code' | 'piano-roll';

/** A bank of recordings under public/audio, one file per sampled pitch, named by MIDI number. */
export type Bank = {
  id: string;
  name: string;
  folder: string;
  /** The lowest sampled pitch, the pitches from one sample to the next, and how many there are. */
  first: number;
  step: number;
  count: number;
  /** Held notes go on for as long as they are held (the sample is looped). */
  sustain?: boolean;
  /** General MIDI program, for exported MIDI files. */
  program: number;
};

export const editorConfig = {
  /** The views of a project, in the order of the editor menu. All of them edit the same notes. */
  editors: [
    { id: 'nha.code', name: 'nha.code' },
    { id: 'piano-roll', name: 'piano-roll' },
  ] as { id: EditorId; name: string }[],
  defaultEditor: 'nha.code' as EditorId,

  /** Instruments the app brings. A project may add its own from sample packs. */
  instruments: [
    { id: 'grand-piano', name: 'Grand piano', folder: 'piano', first: 21, step: 1, count: 88, program: 0 },
    { id: 'violin', name: 'Violin', folder: 'violin', first: 21, step: 3, count: 30, sustain: true, program: 40 },
    { id: 'cello', name: 'Cello', folder: 'cello', first: 21, step: 3, count: 30, sustain: true, program: 42 },
    { id: 'flute', name: 'Flute', folder: 'flute', first: 21, step: 3, count: 30, sustain: true, program: 73 },
  ] as Bank[],

  pianoRoll: {
    /** The grids to quantize to: lines to a measure. */
    snaps: [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64],
    defaultSnap: 16,
    /** A measure's width, in min-box units. */
    zoom: { min: 2, max: 64, initial: 12, step: 1.5 },
    /** The pitches shown (MIDI numbers, the engine's whole range). */
    pitches: { low: 0, high: 127 },
  },

  limits: {
    /** The largest file to open, or sample to load, in bytes. */
    file: 256 * 1024 * 1024,
    playbackSpeed: { min: 0.25, max: 2, step: 0.05 },
  },
};

/** The MIDI pitch of a bank's sample. */
export const samplePitches = (bank: Bank) => Array.from({ length: bank.count }, (_, i) => bank.first + i * bank.step);

/** The sheet's player ends in a compressor that makes up this much loudness: the editor sounds the same. */
const GAIN = 1.19;

/** The app's instruments as the engine takes them, with their samples under `base`. */
export function hostInstruments(base: string) {
  const assets = editorConfig.instruments.flatMap((bank) => samplePitches(bank).map((pitch) => (
    { id: `${bank.id}-${pitch}`, uri: `${base}audio/${bank.folder}/${pitch}.mp3` })));
  const instruments = editorConfig.instruments.map((bank): Instrument => ({
    id: bank.id, name: bank.name, type: 'sampler', program: bank.program, loop: bank.sustain, gain: GAIN,
    zones: samplePitches(bank).map((root) => ({ asset: `${bank.id}-${root}`, root })),
  }));
  return { instruments, assets };
}
