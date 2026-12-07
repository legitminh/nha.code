/**
 * The measure-centric song format (version 2). The measure is the fundamental unit:
 * each measure is split into `resolution` cells, and positions and lengths count cells.
 * Speed is `f`, the measure frequency in measures per second (no beats per minute).
 * See scripts/measure_format.py for the converter from the older tick-based form.
 */

export type Hand = 'right' | 'left';

/** A note segment inside one measure. */
export type SongNote = {
  /** First cell, counted in the note's level's resolution (the measure's by default). */
  at: number;
  /** Cells it lasts (0 for a grace note). */
  len: number;
  midi: number;
  /** True when this segment continues a note tied over from the previous measure. */
  tied?: boolean;
  /** Which hand plays it; omitted means the right hand. */
  hand?: 'left';
  /** The editor stream it belongs to, when that is not a hand (see Song.streams); see streamOf. */
  stream?: string;
  /** A grace note: no written length, played quickly just before the note it leads into. */
  grace?: boolean;
  /**
   * A grace note's frame among those leading into the same moment of its stream (from 0, in
   * order): notes of one frame sound together. Without it, each grace note is a frame of its own.
   */
  graceFrame?: number;
  /** Articulations from the score. */
  art?: Articulation[];
  /** The editor's line (vertical level) in its hand's stream; 0 when omitted. */
  level?: number;
  /** Editor preview only (never saved): live playing has not confirmed this note's cells from this one on. */
  pending?: number;
};

export type Articulation = 'staccato' | 'tenuto' | 'accent' | 'trill' | 'fermata' | 'arpeggio';

/** A score marking at a cell (possibly between cells): dynamic, hairpin (crescendo/diminuendo/stop) or a short direction. */
export type SongMark = { at: number; kind: 'dynamic' | 'wedge' | 'words'; text: string };

export type SongMeasure = {
  number: string;
  /** Cells in a full measure. */
  resolution: number;
  /** Cells this measure has, when it is shorter than a full one (a pickup or a cut ending). */
  cells?: number;
  /** Measure frequency (measures per second) from the start of this measure; later measures keep it. */
  f?: number;
  /** Changes of f inside the measure. */
  rates?: { at: number; f: number }[];
  /** Per-stream (hand) resolution of each editor line (level); 0 or missing uses the measure's. */
  levels?: Record<string, number[]>;
  /** Skipped frames: cells (from `at`, `len` long) that take no time, shortening the measure. */
  skips?: { at: number; len: number }[];
  /** The editor's grace frames, empty ones too: how many lead into a cell of a stream. */
  graceFrames?: { at: number; stream: string; count: number }[];
  notes: SongNote[];
  marks?: SongMark[];
  /** Sustain pedal marks: start (down), stop (up), change (up and straight back down). */
  pedals?: { at: number; type: 'start' | 'stop' | 'change' }[];
  /** Time signature [beats, beat type] where it is set; later measures keep it. Only groups metronome clicks. */
  time?: [number, number];
  /** Repeat barlines: `start` at the measure's left edge, `end` (play count) at its right edge. */
  repeat?: { start?: boolean; end?: number };
  /** The volta (1st/2nd ending) passes this measure is played on. */
  ending?: number[];
  /** Navigation: segno and coda are jump targets; fine, toCoda, dacapo and dalsegno act at the measure's end. */
  jump?: { segno?: boolean; coda?: boolean; fine?: boolean; toCoda?: boolean; dacapo?: boolean; dalsegno?: boolean };
  /** In a played (expanded) song: the measure's index in the score. */
  source?: number;
  /** In a played song: a copy of the score's pickup, whose beats line up with its end. */
  pickup?: boolean;
  /**
   * In a played song: a short measure followed (or preceded) by a pickup it makes a full
   * measure with, so neither shows deleted time frames.
   */
  joined?: boolean;
};

/** The simplified, staff-free form of a score: which key is pressed when. */
export type Song = {
  version: 2;
  id: string;
  title: string;
  composer: string;
  tags?: string[];
  source?: { dataset: string; path: string; url?: string; license?: string };
  measures: SongMeasure[];
  /** The editor's streams, organized in folders (from the editor); without it, the two hands. */
  streams?: StreamFolder;
};

/** An editor stream: one hand's (or voice's) notes, shown as one stream of the sheet. */
export type StreamEntry = { kind: 'stream'; id: string; name: string; hidden?: boolean; muted?: boolean; volume?: number };
/** A folder of streams and folders. Hidden, muted and volume apply to everything in it. */
export type StreamFolder = { kind: 'folder'; id: string; name: string; hidden?: boolean; muted?: boolean; volume?: number; children: StreamNode[] };
export type StreamNode = StreamEntry | StreamFolder;

/** The stream a note belongs to: its `stream`, else its hand. */
export const streamOf = (note: SongNote) => note.stream ?? note.hand ?? 'right';

/** The default streams: the left hand above the right, in the root folder. */
export const defaultStreams = (): StreamFolder => ({ kind: 'folder', id: 'root', name: 'root', children: [
  { kind: 'stream', id: 'left', name: 'left' },
  { kind: 'stream', id: 'right', name: 'right' },
] });

/** Every stream of a tree in display order (top to bottom), with whether it shows and how loud it plays. */
export function flattenStreams(tree: StreamFolder) {
  const out: { stream: StreamEntry; visible: boolean; gain: number }[] = [];
  const walk = (node: StreamNode, visible: boolean, gain: number) => {
    const shown = visible && !node.hidden;
    const loud = node.muted ? 0 : gain * (node.volume ?? 1);
    if (node.kind === 'stream') out.push({ stream: node, visible: shown, gain: loud });
    else for (const child of node.children) walk(child, shown, loud);
  };
  walk(tree, true, 1);
  return out;
}

/** A new project's speed: half a measure per second. */
export const DEFAULT_F = 0.5;

/** Cells a measure has (a full one has `resolution`). */
export const cellsOf = (measure: SongMeasure) => measure.cells ?? measure.resolution;
/** Skipped cells before a cell (or point between cells) `at` of a measure. */
export const skippedBefore = (measure: SongMeasure, at: number) =>
  (measure.skips ?? []).reduce((sum, skip) => sum + Math.max(0, Math.min(at, skip.at + skip.len) - skip.at), 0);
/** How much of a full measure this measure lasts (1 for a full one; skipped frames take nothing). */
export const lengthOf = (measure: SongMeasure) => (cellsOf(measure) - skippedBefore(measure, Infinity)) / measure.resolution;
/** A position in a measure (fraction of a full measure, as written) as played, skipped frames left out. */
export const playedOffset = (measure: SongMeasure, offset: number) => offset - skippedBefore(measure, offset * measure.resolution) / measure.resolution;
/** The written position of a played one (the inverse of playedOffset; at a skip, its end). */
export function writtenOffset(measure: SongMeasure, played: number) {
  let at = played * measure.resolution;
  for (const skip of [...(measure.skips ?? [])].sort((a, b) => a.at - b.at)) if (skip.at <= at + 1e-9) at += skip.len;
  return at / measure.resolution;
}
/** The resolution a note is counted in: its level's, else the measure's. */
export const noteResolution = (measure: SongMeasure, note: SongNote) =>
  measure.levels?.[streamOf(note)]?.[note.level ?? 0] || measure.resolution;

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
export const lcm = (a: number, b: number) => (a / gcd(a, b)) * b;

/** f written for display: up to three decimals, e.g. f=0.417. */
export const formatF = (f: number) => `f=${Number(f.toFixed(3))}`;

/**
 * A measure on one common grid: every note counted in cells of the least common multiple of
 * the measure's and its levels' resolutions, so timing and stacking can compare notes of
 * different lines. `unit` is how wide one grid cell is drawn, in display cells: the measure is
 * as wide as its finest line, so a triplet line beside a quintuplet line does not widen it to 15.
 * Each note keeps `step`, the grid cells per cell of its own line, so it draws one dash per own cell.
 */
export type GridMeasure = Omit<SongMeasure, 'levels' | 'notes'> & {
  notes: (SongNote & { step: number })[];
  unit: number;
};

export function onGrid(measure: SongMeasure): GridMeasure {
  const used = new Set<number>([measure.resolution]);
  for (const resolutions of Object.values(measure.levels ?? {})) for (const r of resolutions ?? []) if (r) used.add(r);
  for (const note of measure.notes) used.add(noteResolution(measure, note));
  const grid = [...used].reduce(lcm, 1);
  const finest = Math.max(...used);
  const k = grid / measure.resolution;
  const scale = <T extends { at: number }>(items: T[] | undefined) => items?.map((item) => ({ ...item, at: item.at * k }));
  const { levels: _levels, ...rest } = measure;
  return {
    ...rest,
    resolution: grid,
    ...(measure.cells !== undefined ? { cells: measure.cells * k } : {}),
    notes: measure.notes.map((note) => {
      const step = grid / noteResolution(measure, note);
      return { ...note, at: note.at * step, len: note.len * step, step };
    }),
    ...(measure.marks ? { marks: scale(measure.marks) } : {}),
    ...(measure.pedals ? { pedals: scale(measure.pedals) } : {}),
    ...(measure.rates ? { rates: scale(measure.rates) } : {}),
    ...(measure.graceFrames ? { graceFrames: scale(measure.graceFrames) } : {}),
    ...(measure.skips ? { skips: measure.skips.map((skip) => ({ at: skip.at * k, len: skip.len * k })) } : {}),
    unit: finest / grid,
  };
}
