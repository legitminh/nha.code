import type { Articulation, Hand, Song, SongMeasure, SongNote } from '../sheet/types.ts';

/**
 * The tick-based score that the MIDI and MusicXML readers produce, and its conversion to the
 * measure-centric song (version 2). A port of scripts/pdmx.py (write_song,
 * shorten_repeat_endings) and scripts/measure_format.py (to_measure_song), so a file imported
 * in the browser comes out the same as one imported with scripts/song_import.py.
 */

export type TickNote = {
  measure: number;
  start: number;
  duration: number;
  midi: number;
  hand: Hand;
  art: Articulation[];
  tied?: boolean;
  grace?: boolean;
};
export type TickMark = { start: number; kind: string; text: string };
export type TickMeasure = {
  number: string;
  duration: number;
  notes: TickNote[];
  /** Note and rest spans (start, duration): they set the measure's resolution. */
  spans: [number, number][];
  marks: TickMark[];
  time?: [number, number];
  repeat?: SongMeasure['repeat'];
  ending?: number[];
  jump?: SongMeasure['jump'];
};
/** A score as ticks: ticks per quarter note and its measures. */
export type TickScore = { tpq: number; measures: TickMeasure[] };

export const ART_ORDER: Articulation[] = ['staccato', 'tenuto', 'accent', 'trill', 'fermata', 'arpeggio'];
const DEFAULT_QPM = 100;
const MARK_ORDER = ['time', 'tempo', 'sound-tempo', 'words', 'dynamic', 'wedge'];

export const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));
const gcdAll = (values: number[]) => values.reduce((a, b) => gcd(a, b), 0);
/** Integers stay integers; anything between cells keeps four decimals. */
const number = (value: number) => (Number.isInteger(value) ? value : Math.round(value * 1e4) / 1e4);
/** Measures per second for quarter notes per minute, in a measure `full` ticks long. */
const rate = (qpm: number, full: number, tpq: number) => Math.round((qpm * tpq / full / 60) * 1e5) / 1e5;

/** Score markings, deduplicated across parts and staves. */
export function addMark(measure: TickMeasure, start: number, kind: string, text: string) {
  if (!measure.marks.some((mark) => mark.start === start && mark.kind === kind && mark.text === text)) measure.marks.push({ start, kind, text });
}

type Simplified = {
  number: string; duration: number; resolution: number;
  notes: { start: number; duration: number; midi: number; grace?: boolean; tied?: boolean; hand?: 'left'; art?: Articulation[] }[];
  marks: TickMark[]; tempos: { start: number; qpm: number }[]; pedals: { start: number; type: 'start' | 'stop' | 'change' }[];
  time?: [number, number]; repeat?: SongMeasure['repeat']; ending?: number[]; jump?: SongMeasure['jump'];
};

/** The score as a song: write_song's simplification, then the measure-centric form. */
export function toSong(score: TickScore, title: string, composer = '', id = 'import'): Song {
  const { tpq } = score;
  const simplified: Simplified[] = score.measures.map((measure) => {
    const values = [measure.duration];
    for (const [start, duration] of measure.spans) values.push(start, Math.min(duration, measure.duration - start));
    const resolution = gcdAll(values.filter((value) => value > 0)) || measure.duration || tpq;
    const ordered = measure.notes.map((note, index) => ({ note, index })).sort((a, b) =>
      a.note.start - b.note.start || Number(!a.note.grace) - Number(!b.note.grace)
      || (a.note.grace ? a.index : 0) - (b.note.grace ? b.index : 0) || a.note.midi - b.note.midi);
    const notes: Simplified['notes'] = [];
    for (const { note } of ordered) {
      if (note.grace && note.start >= measure.duration) continue;
      notes.push({ start: note.start, duration: Math.min(note.duration, measure.duration - note.start), midi: note.midi,
        ...(note.grace ? { grace: true } : {}), ...(note.tied ? { tied: true } : {}), ...(note.hand === 'left' ? { hand: 'left' as const } : {}),
        ...(note.art.length ? { art: note.art } : {}) });
    }
    const clamp = (start: number) => Math.min(start, Math.max(0, measure.duration - 1));
    const tempos: Simplified['tempos'] = [];
    for (const mark of measure.marks.filter((m) => m.kind === 'qpm').sort((a, b) => a.start - b.start)) {
      const tempo = { start: clamp(mark.start), qpm: Math.round(Number(mark.text) * 100) / 100 };
      const last = tempos.at(-1);
      if (!last || last.start !== tempo.start || last.qpm !== tempo.qpm) tempos.push(tempo);
    }
    const pedals = measure.marks.filter((m) => m.kind === 'pedal').sort((a, b) => a.start - b.start)
      .map((m) => ({ start: clamp(m.start), type: m.text as 'start' | 'stop' | 'change' }));
    // Displayed markings: the song keeps dynamics, hairpins and short directions.
    const marks = measure.marks.filter((m) => ['words', 'dynamic', 'wedge'].includes(m.kind))
      .sort((a, b) => a.start - b.start || MARK_ORDER.indexOf(a.kind) - MARK_ORDER.indexOf(b.kind))
      .map((m) => ({ ...m, start: clamp(m.start) }));
    return { number: measure.number, duration: measure.duration, resolution, notes, marks, tempos, pedals,
      ...(measure.time ? { time: measure.time } : {}), ...(measure.repeat ? { repeat: measure.repeat } : {}),
      ...(measure.ending ? { ending: measure.ending } : {}), ...(measure.jump ? { jump: measure.jump } : {}) };
  });
  shortenRepeatEndings(simplified, tpq);
  return { version: 2, id, title, composer, measures: toMeasures(simplified, tpq) };
}

/**
 * Cuts a measure that repeats back to a pickup so the two make one full measure (when it is
 * written full and nothing starts in the part cut off). See pdmx.py shorten_repeat_endings.
 */
function shortenRepeatEndings(measures: Simplified[], tpq: number) {
  const full: number[] = [];
  let meter: [number, number] = [4, 4];
  for (const measure of measures) {
    if (measure.time) meter = measure.time;
    full.push(Math.floor(meter[0] * tpq * 4 / meter[1]));
  }
  measures.forEach((measure, i) => {
    if (!measure.repeat?.end || measure.duration !== full[i]) return;
    let target = 0;
    for (let k = i - 1; k >= 0; k--) {
      if (measures[k].repeat?.start) { target = k; break; }
      if (measures[k].repeat?.end) { target = k + 1; break; }
    }
    const pickup = measures[target].duration;
    if (target === i || pickup >= full[target]) return;
    const length = full[i] - pickup;
    if (measure.notes.some((note) => note.start >= length)) return;
    measure.duration = length;
    measure.resolution = gcd(measure.resolution, length);
    for (const note of measure.notes) note.duration = Math.min(note.duration, length - note.start);
    for (const item of [...measure.marks, ...measure.tempos, ...measure.pedals]) item.start = Math.min(item.start, length - 1);
  });
}

/** Ticks to cells and qpm to f (measures per second): measure_format.py to_measure_song. */
function toMeasures(measures: Simplified[], tpq: number): SongMeasure[] {
  let meter: [number, number] = [4, 4];
  let qpm = DEFAULT_QPM;
  let lastF: number | undefined;
  let restore = false;
  return measures.map((measure) => {
    let time = measure.time;
    if (time) meter = time;
    else if (restore) time = [...meter];
    restore = false;
    const duration = measure.duration;
    const written = Math.floor(meter[0] * tpq * 4 / meter[1]);
    const full = Math.max(duration, written);
    if (full > written) {
      // Longer than its time signature (a cadenza, a stretched MIDI bar): more beats, same beat length.
      time = [number(full * meter[0] / written), meter[1]];
      restore = true;
    }
    const unit = gcdAll([measure.resolution, full, duration, ...measure.notes.flatMap((note) => [note.start, note.duration]).filter(Boolean)]);
    const out: SongMeasure = { number: measure.number, resolution: full / unit, notes: [] };
    if (duration !== full) out.cells = duration / unit;
    // Several tempos at one moment: the last one holds.
    const byStart = new Map<number, { start: number; qpm: number }>();
    for (const tempo of measure.tempos) byStart.set(tempo.start, tempo);
    const tempos = [...byStart.values()].sort((a, b) => a.start - b.start);
    if (tempos[0]?.start === 0) qpm = tempos[0].qpm;
    const f = rate(qpm, full, tpq);
    if (f !== lastF) { out.f = f; lastF = f; }
    const rates: { at: number; f: number }[] = [];
    for (const tempo of tempos) {
      if (tempo.start === 0) continue;
      qpm = tempo.qpm;
      lastF = rate(qpm, full, tpq);
      rates.push({ at: number(tempo.start / unit), f: lastF });
    }
    if (rates.length) out.rates = rates;
    if (time) out.time = time;
    out.notes = measure.notes.map((note): SongNote => ({ at: note.start / unit, len: note.duration / unit, midi: note.midi,
      ...(note.hand ? { hand: note.hand } : {}), ...(note.tied ? { tied: true } : {}), ...(note.grace ? { grace: true } : {}),
      ...(note.art?.length ? { art: note.art } : {}) }));
    const marks = measure.marks.map((m) => ({ at: number(m.start / unit), kind: m.kind as 'dynamic' | 'wedge' | 'words', text: m.text }));
    if (marks.length) out.marks = marks;
    if (measure.pedals.length) out.pedals = measure.pedals.map((p) => ({ at: number(p.start / unit), type: p.type }));
    if (measure.repeat) out.repeat = measure.repeat;
    if (measure.ending) out.ending = measure.ending;
    if (measure.jump) out.jump = measure.jump;
    return out;
  });
}
