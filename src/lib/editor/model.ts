import { DEFAULT_F, defaultStreams, flattenStreams, lcm, noteResolution, streamOf, type Song, type SongMeasure, type SongNote, type StreamEntry, type StreamFolder, type StreamNode } from '../sheet/types.ts';

export type { StreamEntry, StreamFolder, StreamNode };
/** A stream's id (unique in its project; the hands are 'right' and 'left'). */
export type StreamId = string;

/**
 * The editor's model of a project: measures of cells, written like nha.code notation.
 *
 * The project's streams (by default the left and right hands) are organized in folders, from a
 * root folder; their order is the order they are shown in, top to bottom. Each measure has
 * every stream, and each stream is a stack of lines (levels), lowest first. A line is split into cells of its
 * own resolution (the measure's unless the line sets one), so a triplet line and a
 * quintuplet line stay 3 and 5 cells. A cell holds the start of a note, a hold (`-`, the
 * note before it on the same line continues), or nothing.
 *
 * Octave invariant: at any moment, a higher line sounds a higher pitch than every line below
 * it. Writing a note that would break it moves the note by octaves until it holds.
 */

export type Cell = { midi: number; art?: SongNote['art'] } | 'hold' | null;
/** Names one cell of the project, for marking cells (see writeLive). */
export const cellKey = (cursor: Cursor) => `${cursor.measure}:${cursor.stream}:${cursor.line}:${cursor.cell}`;
export type Line = { resolution?: number; cells: Cell[] };
/** A grace frame: notes (MIDI, low to high) sounding together, quickly, just before the cell `at` of its measure. */
export type GraceFrame = { at: number; notes: number[] };
export type Stream = { lines: Line[] };
export type EditorMeasure = {
  resolution: number;
  f?: number;
  streams: Record<StreamId, Stream>;
  /** Skipped frames: cells (from `at`, `len` long) that take no time, shortening the measure. */
  skips?: { at: number; len: number }[];
  /** Each stream's grace frames, by cell and then in order (the frames before one cell play one after another). */
  graces?: Record<StreamId, GraceFrame[]>;
  /** Parts of an imported measure the editor keeps but does not edit (markings, pedals, grace notes…). */
  extra?: Partial<Omit<SongMeasure, 'number' | 'resolution' | 'f' | 'notes' | 'levels' | 'graceFrames' | 'skips'>>;
};
export type Project = { title: string; streams: StreamFolder; measures: EditorMeasure[] };
export type Cursor = { measure: number; stream: StreamId; line: number; cell: number };

export const DEFAULT_RESOLUTION = 4;
export const DEFAULT_OCTAVE = 4;
export const MIN_OCTAVE = 0;
export const MAX_OCTAVE = 7;
const A0 = 21;
const MAX_MIDI = 21 + 12 * 9 - 1;
const EPSILON = 1e-9;
/** The finest line resolution the editor makes (a duration's denominator goes up to it). */
const MAX_RESOLUTION = 96;
/** A fraction of a measure. */
export type Fraction = { num: number; den: number };
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));
const reduce = (num: number, den: number): Fraction => { const g = gcd(num, den) || 1; return { num: num / g, den: den / g }; };
/** The denominator of a time (a fraction of a measure) given as a number. */
const denominatorOf = (at: number) => {
  for (let d = 1; d <= 100000; d++) if (Math.abs(at * d - Math.round(at * d)) < 1e-6) return d;
  return 1;
};
/** The longest width, in measures. */
const MAX_WIDTH_MEASURES = 16;

const emptyLine = (cells: number, resolution?: number): Line => ({ ...(resolution ? { resolution } : {}), cells: Array(cells).fill(null) });
const emptyStream = (cells: number): Stream => ({ lines: [emptyLine(cells)] });
export const emptyMeasure = (resolution = DEFAULT_RESOLUTION, f?: number, ids: StreamId[] = ['left', 'right']): EditorMeasure =>
  ({ resolution, ...(f !== undefined ? { f } : {}), streams: Object.fromEntries(ids.map((id) => [id, emptyStream(resolution)])) });

/** A new project: the left and right hands in the root folder, one measure at the default resolution and speed. */
export const newProject = (title = 'untitled'): Project => ({ title, streams: defaultStreams(), measures: [emptyMeasure(DEFAULT_RESOLUTION, DEFAULT_F)] });

/** Every stream id of a tree, top to bottom. */
export const streamIds = (tree: StreamFolder) => flattenStreams(tree).map(({ stream }) => stream.id);

export const lineResolution = (measure: EditorMeasure, line: Line) => line.resolution ?? measure.resolution;
export const pitchOf = (octave: number, digit: number) => A0 + 12 * octave + digit;
export const octaveOfMidi = (midi: number) => Math.max(0, Math.floor((midi - A0) / 12));

/** A note on a line, as fractions of the measure; `midi` undefined for a hold with no note before it in the measure. */
type Segment = { start: number; end: number; midi?: number; art?: SongNote['art'] };

function segments(line: Line, resolution: number): Segment[] {
  const out: Segment[] = [];
  line.cells.forEach((cell, i) => {
    const start = i / resolution;
    const end = (i + 1) / resolution;
    if (cell === 'hold') {
      const last = out.at(-1);
      if (last && Math.abs(last.end - start) < EPSILON) last.end = end;
      else out.push({ start, end });
    } else if (cell) out.push({ start, end, midi: cell.midi, ...(cell.art ? { art: cell.art } : {}) });
  });
  return out;
}

/** Puts segments back on a line of `resolution` cells; later segments do not overwrite earlier ones. */
function place(items: Segment[], resolution: number): Cell[] {
  const cells: Cell[] = Array(resolution).fill(null);
  for (const item of items) {
    const first = Math.min(resolution - 1, Math.round(item.start * resolution + EPSILON));
    const last = Math.max(first + 1, Math.min(resolution, Math.round(item.end * resolution + EPSILON)));
    if (cells[first] !== null) continue;
    cells[first] = item.midi === undefined ? 'hold' : { midi: item.midi, ...(item.art ? { art: item.art } : {}) };
    for (let c = first + 1; c < last && cells[c] === null; c++) cells[c] = 'hold';
  }
  return cells;
}

const TIDIED = ['toggleSkip', 'addGraceFrame', 'deleteGraceFrame', 'typeNote', 'replace', 'write', 'writeKey', 'next', 'backspace', 'clear', 'setDuration', 'shiftWidth',
  'frameStep', 'nodeStep', 'jump', 'pick', 'selectStream', 'deleteNode', 'addStream', 'addMeasure', 'deleteMeasure', 'writePlayed', 'writeLive', 'placeCursor'] as const;

export class Editor {
  project: Project;
  cursor: Cursor = { measure: 0, stream: 'right', line: 0, cell: 0 };
  octave = DEFAULT_OCTAVE;
  /** `o` was pressed: the next digit sets the octave. */
  pendingOctave = false;
  /** How long a new note lasts, as a fraction of a measure (a default, like the octave). */
  duration: Fraction = { num: 1, den: DEFAULT_RESOLUTION };
  /** The duration as a number of measures. */
  get width() { return this.duration.num / this.duration.den; }
  /** `i` was pressed: the next note key inserts a new note at the cursor instead of replacing the selected one. */
  pendingInsert = false;
  /**
   * In a grace frame: its index among the cursor's stream's grace frames before the cursor's cell
   * (cursor.line is then the place among its notes, the slot on top being their count).
   */
  grace: number | undefined;
  /** A short note about the last command (why it did nothing, what it changed). */
  message = '';

  /** The stream or folder the stream menu acts on; undefined means the cursor's stream. */
  target: string | undefined;
  /** A stream or folder with notes that `delete` was pressed on once: the next press deletes it. */
  confirmDelete: string | undefined;

  constructor(project: Project = newProject()) {
    this.project = project;
    this.open(project);
    // Commands that change notes or move the cursor: each measure's grid follows its notes after them.
    for (const name of TIDIED) {
      const command = this[name] as (...args: unknown[]) => unknown;
      (this as Record<string, unknown>)[name] = (...args: unknown[]) => { const out = command.apply(this, args); this.tidy(); return out; };
    }
  }

  /** Opens a project: the cursor at its start, on the right hand if shown, else the last shown stream. */
  open(project: Project) {
    this.project = project;
    this.target = undefined;
    this.fillStreams();
    const ids = this.visibleStreams();
    const stream = ids.includes('right') ? 'right' : ids.at(-1) ?? streamIds(project.streams)[0];
    this.cursor = { measure: 0, stream, line: 0, cell: 0 };
  }

  /** A new measure with every stream of the project. */
  private newMeasure(resolution: number) { return emptyMeasure(resolution, undefined, streamIds(this.project.streams)); }

  /** Every measure gets every stream of the tree (an empty one where it has none). */
  private fillStreams() {
    for (const id of streamIds(this.project.streams)) {
      for (const measure of this.project.measures) measure.streams[id] ??= emptyStream(measure.resolution);
    }
  }

  // ── Reading ──────────────────────────────────────────────────────────────

  measure(index = this.cursor.measure) { return this.project.measures[index]; }
  stream(index = this.cursor.measure, stream = this.cursor.stream) { return this.measure(index).streams[stream]; }
  line(cursor = this.cursor) { return this.stream(cursor.measure, cursor.stream).lines[cursor.line]; }
  resolutionOf(cursor = this.cursor) {
    // In a grace frame the cursor's line counts grace notes: the measure's grid then.
    const line = this.line(cursor);
    return line ? lineResolution(this.measure(cursor.measure), line) : this.measure(cursor.measure).resolution;
  }
  cellValue(cursor = this.cursor): Cell { return this.line(cursor)?.cells[cursor.cell] ?? null; }
  /** Where the cursor's cell starts and ends, as fractions of the measure. */
  span(cursor = this.cursor): [number, number] {
    const r = this.resolutionOf(cursor);
    return [cursor.cell / r, (cursor.cell + 1) / r];
  }

  /**
   * The pitch sounding on a line at a moment (fraction of the measure): the note starting in
   * the cell there, or the note a hold continues, back across barlines on the same line.
   */
  pitchAt(measure: number, stream: StreamId, line: number, at: number): number | undefined {
    let m = measure;
    let target = this.stream(m, stream).lines[line];
    if (!target) return undefined;
    let r = lineResolution(this.measure(m), target);
    let c = Math.min(r - 1, Math.floor(at * r + EPSILON));
    for (let guard = 0; guard < 10000; guard++) {
      const cell = target.cells[c];
      if (cell === null || cell === undefined) return undefined;
      if (cell !== 'hold') return cell.midi;
      if (c > 0) { c--; continue; }
      // A hold at the start of a measure continues the same line of the measure before.
      m--;
      if (m < 0) return undefined;
      target = this.stream(m, stream).lines[line];
      if (!target) return undefined;
      r = lineResolution(this.measure(m), target);
      c = r - 1;
    }
    return undefined;
  }

  /** The highest pitch on lines below `line`, and the lowest above it, sounding in [from, to). */
  bounds(cursor = this.cursor, [from, to] = this.span(cursor)) {
    const lines = this.stream(cursor.measure, cursor.stream).lines;
    let lower: number | undefined;
    let upper: number | undefined;
    lines.forEach((other, j) => {
      if (j === cursor.line) return;
      const r = lineResolution(this.measure(cursor.measure), other);
      const first = Math.floor(from * r + EPSILON);
      const end = Math.max(first + 1, Math.ceil(to * r - EPSILON));
      for (let c = first; c < end; c++) {
        const pitch = this.pitchAt(cursor.measure, cursor.stream, j, c / r);
        if (pitch === undefined) continue;
        if (j < cursor.line) lower = Math.max(lower ?? -Infinity, pitch);
        else upper = Math.min(upper ?? Infinity, pitch);
      }
    });
    return { lower, upper };
  }

  /** The pitch a key writes here: moved by octaves until it sits above every lower line and, if it can, below every higher one. */
  fit(midi: number, cursor = this.cursor) {
    const { lower, upper } = this.bounds(cursor);
    let pitch = midi;
    while (lower !== undefined && pitch <= lower) pitch += 12;
    while (upper !== undefined && pitch >= upper && pitch - 12 >= A0 && (lower === undefined || pitch - 12 > lower)) pitch -= 12;
    while (pitch > MAX_MIDI) pitch -= 12;
    return pitch;
  }

  // ── Writing ──────────────────────────────────────────────────────────────
  //
  // The editor writes a timeframe at a time. The cursor is always on a note (it selects that
  // note) or at the end of its frame (the slot above the notes there). A note key replaces the
  // selected note; at the end of the frame it writes a new note and the cursor moves on above
  // it, so digits stack a chord from low to high. `i` then a key inserts a new note at the
  // selected one instead. Enter moves to the next timeframe. A new note lasts the current width
  // (a fraction of a measure, like the octave a default); the dashes after it only draw that
  // length, so stacking and deleting skip them. On a note, h / l and j / k change that note's
  // length and octave; at the end of a frame, the width and the octave for new notes.

  /** The current width in timeframes (cells) of a line of `resolution`. */
  widthCells(resolution = this.resolutionOf()) { return Math.max(1, Math.round(this.width * resolution + EPSILON)); }

  /**
   * A digit key, 0–b: sets the octave after `o`, otherwise types that note (see typeNote).
   * Returns the pitch written, if any.
   */
  digit(value: number): number | undefined {
    if (this.pendingOctave) {
      this.pendingOctave = false;
      if (value > MAX_OCTAVE) { this.message = `no octave ${value.toString(16)}`; return; }
      this.octave = value;
      this.message = `octave ${value}`;
      return;
    }
    if (value > 11) return;
    return this.typeNote(value);
  }

  /** The note starting under the cursor: the selected note (none at the end of a frame or on a dash). */
  selected() {
    if (this.grace !== undefined) return undefined;
    const cell = this.cellValue();
    return cell && cell !== 'hold' ? cell : undefined;
  }

  /**
   * A note key (0–b): replaces the selected note's pitch, in its own octave, keeping its length.
   * At the end of a frame, or after `i`, writes a new note in the current octave (see write).
   */
  typeNote(value: number) {
    const frame = this.graceFrame();
    if (frame) {
      const selected = frame.notes[this.cursor.line];
      return this.graceWrite(pitchOf(selected !== undefined && !this.pendingInsert ? octaveOfMidi(selected) : this.octave, value));
    }
    const note = this.selected();
    if (note && !this.pendingInsert) return this.replace(pitchOf(octaveOfMidi(note.midi), value));
    // At the end of a frame the note keeps the octave and goes where its pitch belongs among the
    // notes sounding there, like a piano key.
    const midi = pitchOf(this.octave, value);
    if (!this.pendingInsert) this.relocate(midi + .5);
    return this.write(midi);
  }

  /** The octave for new notes (typed notes are written in it). */
  setOctave(octave: number) {
    this.pendingOctave = false;
    const o = Math.round(octave);
    if (!(o >= MIN_OCTAVE && o <= MAX_OCTAVE)) { this.message = `octaves go from ${MIN_OCTAVE} to ${MAX_OCTAVE}`; return; }
    this.octave = o;
    this.message = `octave ${o}`;
  }

  /** The selected note becomes `midi` (moved by octaves to keep the lines in pitch order). */
  replace(midi: number) {
    if (this.graceFrame()) return this.graceWrite(midi);
    this.pendingOctave = false;
    this.pendingInsert = false;
    const note = this.selected();
    if (!note) return this.write(midi);
    const pitch = this.fit(midi);
    note.midi = pitch;
    this.message = pitch === midi ? '' : `octave ${octaveOfMidi(pitch)} keeps the lines in pitch order`;
    return pitch;
  }

  /** `i`: the next note key inserts a new note at the cursor (below the selected note) instead of replacing it. */
  insertPrefix() {
    this.pendingOctave = false;
    this.pendingInsert = true;
    this.message = 'insert: type 0–b';
  }

  /**
   * Writes a note at the cursor (from a digit, or a piano key) lasting the current width; the
   * cursor moves just above it, so the next note stacks above it. The cursor is
   * an insertion point, like in text: on a line that already sounds here, that note and the ones
   * above it move up a line to make room. A note is never cut short: whatever takes its line
   * further on moves up too.
   */
  write(midi: number) {
    this.pendingOctave = false;
    this.pendingInsert = false;
    if (this.skipAt(this.cursor.measure, this.span()[0])) { this.message = 'this frame is skipped: unskip it first (t)'; return undefined; }
    const at = { ...this.cursor };
    const [moment] = this.span(at);
    if (this.cellValue(at) !== null && !this.shiftUp(at.measure, at.stream, moment, at.line)) {
      // No room to insert here (a line above is taken further on): write on top instead.
      at.line = this.slotAt(at.measure, at.stream, moment);
      this.ensureLine(at.measure, at.stream, at.line);
      at.cell = Math.min(this.resolutionOf(at) - 1, Math.floor(moment * this.resolutionOf(at) + EPSILON));
      this.cursor = { ...at };
    }
    const pitch = this.fit(midi, at);
    this.line(at).cells[at.cell] = { midi: pitch };
    // The line's grid takes the duration's end (a finer resolution where it must).
    const fitted = this.fitGrid(at, this.duration);
    if (fitted) Object.assign(at, fitted);
    const cut = this.extend(at, this.width);
    this.message = cut ? 'shortened: no room further on'
      : pitch === midi ? '' : `octave ${octaveOfMidi(pitch)} keeps the lines in pitch order`;
    // Like typing text, the cursor stays just after the new note: the note above it, or the slot on top.
    const list = this.positions(at.measure, at.stream, moment);
    this.placeAt(at.measure, moment, list.find((line) => line > at.line) ?? list.at(-1)!);
    return pitch;
  }

  /**
   * A piano key: its own octave becomes the current octave. It replaces the selected note; at the
   * end of a frame the cursor first moves to where its pitch belongs, and it is written there;
   * after `i` it is inserted at the cursor.
   */
  writeKey(midi: number) {
    this.octave = octaveOfMidi(midi);
    if (this.graceFrame()) return this.graceWrite(midi);
    if (this.selected() && !this.pendingInsert) return this.replace(midi);
    if (!this.pendingInsert) this.relocate(midi + .5);
    return this.write(midi);
  }

  /**
   * Moves the cursor within its frame to where `pitch` belongs: under the lowest line sounding
   * at or above it (so a note there is inserted below that line), or on top.
   */
  relocate(pitch: number) {
    const { measure, stream } = this.cursor;
    const [at] = this.span();
    const lines = this.stream(measure, stream).lines;
    let line = this.slotAt(measure, stream, at);
    for (let j = 0; j < lines.length; j++) {
      const sounding = this.pitchAt(measure, stream, j, at);
      if (sounding !== undefined && sounding >= pitch) { line = j; break; }
    }
    if (line === this.cursor.line) return;
    this.placeAt(measure, at, line);
  }

  /**
   * Enter: one step on, 1 over the duration's denominator (a quarter at 1/4 or 3/4, a third at
   * 1/3), whatever notes start in between. On an empty frame that leaves a rest. The cursor goes
   * above the notes still sounding there, skipping their dashes.
   */
  next() {
    this.pendingOctave = false;
    this.pendingInsert = false;
    const target = this.stepFrame(1, false)!;
    // Like Enter in text: on top of the next frame.
    if (target.grace !== undefined) this.enterGrace(target.measure, target.at, target.grace, Infinity);
    else this.placeCursor(target.measure, target.at);
    this.message = '';
  }

  /**
   * Backspace deletes the element before the cursor, like text: in a chord that is the note on
   * the line just below the cursor (cursor above 3 4: the 4; cursor on the 4: the 3), and the
   * notes above it move down a line to close the gap. With nothing below the cursor in its frame,
   * it deletes the top note of the previous frame; from an empty frame (or one with only dashes)
   * the cursor goes back into that frame, undoing the Enter.
   */
  backspace() {
    this.pendingOctave = false;
    this.pendingInsert = false;
    const frame = this.graceFrame();
    if (frame) {
      // The grace note below the cursor; on an empty grace frame, the frame itself.
      if (this.cursor.line > 0) { frame.notes.splice(this.cursor.line - 1, 1); this.cursor = { ...this.cursor, line: this.cursor.line - 1 }; this.message = ''; }
      else if (!frame.notes.length) this.deleteGraceFrame();
      else this.message = 'nothing to delete';
      return;
    }
    const { measure, stream, line } = this.cursor;
    const [at] = this.span();
    const starts = this.startsAt(measure, stream, at);
    const below = starts.filter((start) => start.line < line);
    this.message = '';
    if (below.length) {
      const target = below.reduce((a, b) => (b.line > a.line ? b : a));
      const touched = this.clearFrom({ measure, stream, line: target.line, cell: target.cell });
      const moved = this.compact(measure, stream, at, target.line, touched);
      let next = moved.get(line) ?? line;
      const lines = this.stream(measure, stream).lines;
      // On an empty slot above the chord: stay just above what is left.
      if (!moved.has(line)) next = Math.min(next, this.slotAt(measure, stream, at));
      const r = lineResolution(this.measure(measure), lines[next]);
      this.moveTo({ measure, stream, line: next, cell: Math.min(r - 1, Math.floor(at * r + EPSILON)) });
      for (const m of touched) if (m !== measure) this.prune(m, stream);
      return;
    }
    const previous = this.previousFrame();
    if (!previous) { this.message = 'nothing to delete'; return; }
    const before = this.startsAt(previous.measure, stream, previous.at);
    if (before.length) {
      const top = before.reduce((a, b) => (b.line > a.line ? b : a));
      const touched = this.clearFrom({ measure: previous.measure, stream, line: top.line, cell: top.cell });
      for (const m of touched) if (m !== this.cursor.measure) this.prune(m, stream);
    }
    // From an empty frame the cursor steps back; on a note it stays with that note.
    if (!starts.length) this.placeCursor(previous.measure, previous.at);
    else if (!before.length) this.message = 'nothing to delete';
  }

  /** x: removes the note under the cursor (on a dash, cuts the note it belongs to there). */
  clear() {
    const frame = this.graceFrame();
    if (frame) { frame.notes.splice(this.cursor.line, 1); return; }
    const touched = this.clearFrom(this.cursor);
    for (const m of touched) if (m !== this.cursor.measure) this.prune(m, this.cursor.stream);
  }

  /** `o`: the next digit sets the octave for new notes (o 5 4 = octave 5, then write 4). */
  octavePrefix() {
    this.pendingOctave = true;
    this.message = 'octave: type 0–8';
  }

  /** j / k: the selected note an octave down or up; at the end of a frame, the octave for new notes. */
  shiftOctave(by: number) {
    this.pendingOctave = false;
    const frame = this.graceFrame();
    const graceNote = frame?.notes[this.cursor.line];
    if (frame && graceNote !== undefined) {
      const pitch = graceNote + 12 * by;
      if (pitch < A0 || pitch > MAX_MIDI) { this.message = 'no room: the keyboard ends there'; return; }
      frame.notes.splice(this.cursor.line, 1);
      this.cursor = { ...this.cursor, line: this.graceInsert(frame, pitch) };
      this.message = `octave ${octaveOfMidi(pitch)}`;
      return;
    }
    if (this.selected()) { this.moveNoteOctave(by); return; }
    this.octave = Math.max(MIN_OCTAVE, Math.min(MAX_OCTAVE, this.octave + by));
    this.message = `octave ${this.octave}`;
  }

  /** The selected note an octave down or up, unless that breaks the lines' pitch order (or the keyboard's range). */
  private moveNoteOctave(by: number) {
    const note = this.selected()!;
    const pitch = note.midi + 12 * by;
    const { measure, stream, line, cell } = this.cursor;
    const fits = pitch >= A0 && pitch <= MAX_MIDI && this.chain(measure, stream, line, cell).every((spot) => {
      const { lower, upper } = this.bounds({ measure: spot.measure, stream, line, cell: spot.cell });
      return (lower === undefined || pitch > lower) && (upper === undefined || pitch < upper);
    });
    if (!fits) { this.message = by > 0 ? 'no room to raise: the lines keep pitch order' : 'no room to lower: the lines keep pitch order'; return; }
    note.midi = pitch;
    this.message = `octave ${octaveOfMidi(pitch)}`;
  }

  /**
   * `w`: a duration in measures, `num`/`den` (w asks for the denominator, then the numerator).
   * It becomes the duration of new notes, and the selected note's: that note is cut or held on
   * (pushing a note in its way up a line). Where the duration does not end on the line's grid,
   * the line where it ends takes a finer resolution (up to 96), its notes keeping their times.
   */
  setDuration(num: number, den: number) {
    this.pendingOctave = false;
    const n = Math.round(num);
    const d = Math.round(den);
    if (!(n >= 1 && d >= 1)) { this.message = 'a duration is at least 1/96'; return; }
    if (d > MAX_RESOLUTION) { this.message = `the denominator goes up to ${MAX_RESOLUTION}`; return; }
    if (n / d > MAX_WIDTH_MEASURES) { this.message = `a duration is at most ${MAX_WIDTH_MEASURES} measures`; return; }
    // Kept as written: the denominator is the user's (it sets the step), so 2/4 stays 2/4.
    const duration = { num: n, den: d };
    const note = !!this.selected();
    if (note && !this.resize(duration)) return;
    this.duration = duration;
    if (!note || this.message !== 'shortened: no room further on') this.message = `${note ? 'note' : 'duration'} ${duration.num}/${duration.den}`;
  }

  /**
   * h / l: the numerator one down (shorter) or up (longer), in the duration's denominator (only w
   * sets that): 2/4 → 1/4 or 3/4. On a note, of that note's duration counted in the default's
   * denominator (which becomes the default); at the end of a frame, of the default.
   */
  shiftWidth(by: number) {
    this.pendingOctave = false;
    const { den } = this.duration;
    const note = this.noteDuration();
    const count = note ? note.num * den / note.den : this.duration.num;
    // A note that is no whole number of steps: from the nearest step on that side.
    const num = (by > 0 ? Math.floor(count + EPSILON) : Math.ceil(count - EPSILON)) + by;
    if (num < 1) { this.message = `1/${den} is the shortest: w sets a finer denominator`; return; }
    this.setDuration(num, den);
  }

  /** The selected note's duration in measures (across barlines), lowest terms. */
  noteDuration(): Fraction | undefined {
    if (!this.selected()) return undefined;
    const { measure, stream, line, cell } = this.cursor;
    let total: Fraction = { num: 0, den: 1 };
    for (const spot of this.chain(measure, stream, line, cell)) {
      const r = lineResolution(this.measure(spot.measure), this.stream(spot.measure, stream).lines[line]);
      total = reduce(total.num * r + total.den, total.den * r);
    }
    return total;
  }

  /** The selected note lasts `duration`: its dashes are cut or held on. False (and nothing changes) when it cannot fit the grid. */
  private resize(duration: Fraction) {
    const fitted = this.fitGrid(this.cursor, duration);
    if (!fitted) { this.message = `${duration.num}/${duration.den} needs a line resolution over ${MAX_RESOLUTION}`; return false; }
    const start = { ...this.cursor };
    const value = this.cellValue(start);
    const touched = this.clearFrom(start);
    this.line(start).cells[start.cell] = value;
    const cut = this.extend(start, duration.num / duration.den);
    for (const m of touched) if (m !== start.measure) this.prune(m, start.stream);
    this.message = cut ? 'shortened: no room further on' : '';
    return true;
  }

  /**
   * Makes a note starting at `start` and lasting `duration` end on its line's grid: where it ends
   * between cells, that measure's line takes the least finer resolution that has the end (a
   * multiple of its own, so its notes keep their times). Returns `start` (its cell re-counted if
   * its own line was re-cut), or undefined when that would take a resolution over 96.
   */
  private fitGrid(start: Cursor, duration: Fraction): Cursor | undefined {
    const r = this.resolutionOf(start);
    // The end, in measures from the start's measure: (cell·den + num·r) / (r·den).
    const top = start.cell * duration.den + duration.num * r;
    const bottom = r * duration.den;
    const whole = Math.floor(top / bottom);
    const rest = top - whole * bottom;
    if (rest === 0) return start;
    const index = start.measure + whole;
    while (index >= this.project.measures.length) this.project.measures.push(this.newMeasure(this.measure(this.project.measures.length - 1).resolution));
    this.ensureLine(index, start.stream, start.line);
    const measure = this.measure(index);
    const line = this.stream(index, start.stream).lines[start.line];
    const own = lineResolution(measure, line);
    const need = lcm(own, bottom / gcd(rest, bottom));
    if (need === own) return start;
    if (need > MAX_RESOLUTION) return undefined;
    line.cells = place(segments(line, own), need);
    if (need === measure.resolution) delete line.resolution;
    else line.resolution = need;
    if (index !== start.measure) return start;
    const c = this.cursor;
    if (c.measure === index && c.stream === start.stream && c.line === start.line) this.cursor = { ...c, cell: Math.round(c.cell * need / own) };
    const cell = Math.round(start.cell * need / own);
    // Re-cutting stretched the start's own cell over the finer cells: its length is set afresh.
    for (let k = cell + 1; k < need && line.cells[k] === 'hold'; k++) line.cells[k] = null;
    return { ...start, cell };
  }

  // ── Skipped frames ───────────────────────────────────────────────────────
  //
  // A skipped frame takes no time: the measure is that much shorter (drawn with a tall cross).

  /** The skip a moment of a measure falls in, if any. */
  skipAt(measure: number, at: number) {
    const target = this.measure(measure);
    const r = target?.resolution ?? 1;
    return target?.skips?.find((skip) => at >= skip.at / r - EPSILON && at < (skip.at + skip.len) / r - EPSILON);
  }

  /**
   * The timeframe tool's "skip / unskip this frame": the cursor's frame (up to the next frame)
   * takes no time, or, in a skipped frame, takes its time again. Only a frame where no note
   * starts can be skipped (notes held through it are fine).
   */
  toggleSkip() {
    this.pendingOctave = false;
    this.pendingInsert = false;
    const { measure } = this.cursor;
    const [at] = this.span();
    const target = this.measure(measure);
    const existing = this.skipAt(measure, at);
    if (existing) {
      target.skips!.splice(target.skips!.indexOf(existing), 1);
      if (!target.skips!.length) delete target.skips;
      this.message = 'frame unskipped';
      return;
    }
    const next = this.nextFrame();
    const end = next.measure > measure ? 1 : next.at;
    // Notes or grace frames starting there (any stream) would have no time to sound.
    const starts = Object.keys(target.streams).some((stream) =>
      this.starts(measure, stream).some((s) => s >= at - EPSILON && s < end - EPSILON)
      || (target.graces?.[stream] ?? []).some((frame) => frame.at / target.resolution >= at - EPSILON && frame.at / target.resolution < end - EPSILON));
    if (starts) { this.message = 'only a frame where no note starts can be skipped'; return; }
    const skipped = (target.skips ?? []).reduce((sum, skip) => sum + skip.len / target.resolution, 0);
    if (skipped + end - at > 1 - EPSILON) { this.message = 'a measure keeps some time: delete it instead (md)'; return; }
    const r = lcm(target.resolution, lcm(denominatorOf(at), denominatorOf(end)));
    if (r !== target.resolution) this.regrid(measure, r);
    const R = this.measure(measure).resolution;
    (target.skips ??= []).push({ at: Math.round(at * R), len: Math.round((end - at) * R) });
    target.skips.sort((a, b) => a.at - b.at);
    this.message = 'frame skipped: it takes no time';
  }

  // ── Grace frames ─────────────────────────────────────────────────────────
  //
  // A grace frame is a timeframe of its own just before a moment of a stream, for grace notes:
  // its notes sound together, so quickly that they take no time. The frames before one moment
  // play one after another. The cursor goes through them like other frames, before their moment.

  /** The grace frames of a stream before a moment (fraction of the measure), in order. */
  gracesAt(measure: number, stream: StreamId, at: number) {
    const r = this.measure(measure)?.resolution ?? 1;
    return (this.measure(measure)?.graces?.[stream] ?? []).filter((frame) => Math.abs(frame.at / r - at) < EPSILON);
  }

  /** The grace frame the cursor is in, if any. */
  graceFrame(): GraceFrame | undefined {
    if (this.grace === undefined) return undefined;
    return this.gracesAt(this.cursor.measure, this.cursor.stream, this.span()[0])[this.grace];
  }

  /** Puts the cursor in grace frame `index` before a moment, at a place among its notes (counted from the bottom). */
  private enterGrace(measure: number, at: number, index: number, line: number) {
    this.placeAt(measure, at, 0);
    this.grace = index;
    const frame = this.graceFrame()!;
    this.cursor = { ...this.cursor, line: Math.max(0, Math.min(frame.notes.length, line)) };
    this.message = `grace frame ${index + 1}`;
  }

  /** Puts a pitch into a grace frame in pitch order; returns its place. */
  private graceInsert(frame: GraceFrame, midi: number) {
    let place = frame.notes.findIndex((note) => note > midi);
    if (place < 0) place = frame.notes.length;
    frame.notes.splice(place, 0, midi);
    return place;
  }

  /**
   * A note into the cursor's grace frame: it replaces the selected grace note (after i, or on the
   * slot on top, it is added). The notes stay in pitch order; the cursor waits just after a new
   * note, and stays on a replaced one.
   */
  private graceWrite(midi: number) {
    const frame = this.graceFrame()!;
    const replacing = frame.notes[this.cursor.line] !== undefined && !this.pendingInsert;
    this.pendingOctave = false;
    this.pendingInsert = false;
    if (replacing) frame.notes.splice(this.cursor.line, 1);
    const place = this.graceInsert(frame, midi);
    this.cursor = { ...this.cursor, line: replacing ? place : place + 1 };
    this.message = '';
    return midi;
  }

  /** The timeframe tool's "add grace frame": a new grace frame just before the cursor's frame, the cursor in it. */
  addGraceFrame() {
    this.pendingOctave = false;
    this.pendingInsert = false;
    const { measure, stream, cell } = this.cursor;
    const [at] = this.span();
    const before = this.gracesAt(measure, stream, at);
    const index = this.grace ?? before.length;
    const target = this.measure(measure);
    // Grace frames are kept on the measure's grid (the cursor's moment is on it).
    if (Math.abs(at * target.resolution - Math.round(at * target.resolution)) > 1e-6) this.regrid(measure, lcm(target.resolution, denominatorOf(at)));
    const frames = ((target.graces ??= {})[stream] ??= []);
    const first = frames.findIndex((frame) => frame.at / target.resolution >= at - EPSILON);
    const position = (first < 0 ? frames.length : first) + index;
    frames.splice(position, 0, { at: Math.round(at * target.resolution), notes: [] });
    void cell;
    this.enterGrace(measure, at, index, 0);
    this.message = 'grace frame: its notes sound together, just before this moment';
  }

  /** The timeframe tool's "delete grace frame": removes the cursor's grace frame with its notes. */
  deleteGraceFrame() {
    const frame = this.graceFrame();
    if (!frame) { this.message = 'not in a grace frame'; return; }
    const { measure, stream } = this.cursor;
    const [at] = this.span();
    const frames = this.measure(measure).graces![stream];
    frames.splice(frames.indexOf(frame), 1);
    const left = this.gracesAt(measure, stream, at).length;
    // The cursor goes on to the frame after it.
    if (this.grace! < left) this.enterGrace(measure, at, this.grace!, 0);
    else this.placeCursor(measure, at);
    this.message = 'deleted the grace frame';
  }

  /**
   * The frame before or after the cursor's, in time order: before a moment come its grace frames,
   * then the moment itself. `stopAtNotes` as in nextFrame.
   */
  private stepFrame(by: 1 | -1, stopAtNotes = true): { measure: number; at: number; grace?: number } | undefined {
    const { measure, stream } = this.cursor;
    const [at] = this.span();
    const here = this.gracesAt(measure, stream, at).length;
    if (by > 0) {
      if (this.grace !== undefined) return this.grace + 1 < here ? { measure, at, grace: this.grace + 1 } : { measure, at };
      const target = this.nextFrame(stopAtNotes);
      return this.gracesAt(target.measure, stream, target.at).length ? { ...target, grace: 0 } : target;
    }
    if (this.grace !== undefined) return this.grace > 0 ? { measure, at, grace: this.grace - 1 } : this.previousFrame();
    return here ? { measure, at, grace: here - 1 } : this.previousFrame();
  }

  // ── Frames ───────────────────────────────────────────────────────────────

  /** Moves a time past the end of a measure into the measures after it. */
  private offset(measure: number, at: number) {
    while (at >= 1 - EPSILON) { at -= 1; measure++; }
    return { measure, at: Math.max(0, at) };
  }

  /** Lines of a stream with a note (not a dash) starting exactly at `at`. */
  startsAt(measure: number, stream: StreamId, at: number) {
    const out: { line: number; cell: number }[] = [];
    this.stream(measure, stream).lines.forEach((line, j) => {
      const r = lineResolution(this.measure(measure), line);
      const c = Math.round(at * r);
      if (Math.abs(c / r - at) > EPSILON) return;
      const cell = line.cells[c];
      if (cell && cell !== 'hold') out.push({ line: j, cell: c });
    });
    return out;
  }

  /** Times (fractions of the measure) where a note of a stream starts in a measure. */
  private starts(measure: number, stream: StreamId) {
    const out: number[] = [];
    for (const line of this.stream(measure, stream).lines) {
      const r = lineResolution(this.measure(measure), line);
      line.cells.forEach((cell, i) => { if (cell && cell !== 'hold') out.push(i / r); });
    }
    return out;
  }

  /**
   * The frame before the cursor's: the latest of one step back (a step is 1 over the duration's
   * denominator: a quarter at 1/4, a third at 1/3) and the last note starting before the cursor,
   * across the barline.
   */
  private previousFrame() {
    const { measure, stream } = this.cursor;
    const [at] = this.span();
    const den = this.duration.den;
    const before = (m: number, t: number) =>
      Math.max(0, (Math.ceil(t * den - EPSILON) - 1) / den, ...this.starts(m, stream).filter((s) => s < t - EPSILON));
    if (at > EPSILON) return { measure, at: before(measure, at) };
    if (measure === 0) return undefined;
    return { measure: measure - 1, at: before(measure - 1, 1) };
  }

  /** The line above every line sounding (note or dash) at a moment. */
  private slotAt(measure: number, stream: StreamId, at: number) {
    let slot = 0;
    this.stream(measure, stream).lines.forEach((line, j) => {
      const r = lineResolution(this.measure(measure), line);
      if (line.cells[Math.min(r - 1, Math.floor(at * r + EPSILON))] !== null) slot = j + 1;
    });
    return slot;
  }

  /** The cells a note covers: its start and the dashes after it, across barlines. */
  private chain(measure: number, stream: StreamId, line: number, cell: number) {
    const out = [{ measure, cell }];
    let m = measure;
    let c = cell + 1;
    for (let guard = 0; guard < 100000; guard++) {
      const cells = this.stream(m, stream).lines[line].cells;
      if (c >= cells.length) {
        if (this.project.measures[m + 1]?.streams[stream].lines[line]?.cells[0] !== 'hold') break;
        m++;
        c = 0;
        continue;
      }
      if (cells[c] !== 'hold') break;
      out.push({ measure: m, cell: c++ });
    }
    return out;
  }

  /**
   * After deleting the note on line `from` at a moment, the notes starting there on the lines
   * above move down a line each, where the line below is free for their whole length (and cut
   * the same way). Returns old line → new line for the notes that moved.
   */
  private compact(measure: number, stream: StreamId, at: number, from: number, touched: Set<number>) {
    const moved = new Map<number, number>();
    const lines = this.stream(measure, stream).lines;
    for (let j = from + 1; j < lines.length; j++) {
      const start = this.startsAt(measure, stream, at).find((item) => item.line === j);
      if (!start) continue;
      const cells = this.chain(measure, stream, j, start.cell);
      const free = cells.every(({ measure: m, cell }) => {
        const [lower, upper] = [this.stream(m, stream).lines[j - 1], this.stream(m, stream).lines[j]];
        return lower && lineResolution(this.measure(m), lower) === lineResolution(this.measure(m), upper) && lower.cells[cell] === null;
      });
      if (!free) continue;
      for (const { measure: m, cell } of cells) {
        const rows = this.stream(m, stream).lines;
        rows[j - 1].cells[cell] = rows[j].cells[cell];
        rows[j].cells[cell] = null;
        touched.add(m);
      }
      moved.set(j, j - 1);
    }
    return moved;
  }

  /** Where the note sounding on a line at a cell starts (back over its dashes, across barlines). */
  private headOf(measure: number, stream: StreamId, line: number, cell: number) {
    let m = measure;
    let c = cell;
    for (let guard = 0; guard < 100000; guard++) {
      const cells = this.stream(m, stream).lines[line].cells;
      if (cells[c] !== 'hold') return { measure: m, cell: c };
      if (c > 0) { c--; continue; }
      const before = this.project.measures[m - 1]?.streams[stream].lines[line];
      if (!before || before.cells.at(-1) === null || before.cells.at(-1) === undefined) return { measure: m, cell: c };
      m--;
      c = before.cells.length - 1;
    }
    return { measure: m, cell: c };
  }

  /**
   * Makes room on `from` at a moment: every note sounding there on that line or above moves up a
   * line (its whole length), top first. Returns false (and changes nothing) when one cannot.
   */
  private shiftUp(measure: number, stream: StreamId, at: number, from: number) {
    const lines = this.stream(measure, stream).lines;
    const log: { measure: number; line: number; cell: number; value: Cell }[] = [];
    const set = (m: number, line: number, cell: number, value: Cell) => {
      const cells = this.stream(m, stream).lines[line].cells;
      log.push({ measure: m, line, cell, value: cells[cell] });
      cells[cell] = value;
    };
    const added: number[] = [];
    for (let j = lines.length - 1; j >= from; j--) {
      const r = lineResolution(this.measure(measure), lines[j]);
      const c = Math.min(r - 1, Math.floor(at * r + EPSILON));
      if (lines[j].cells[c] === null) continue;
      const head = this.headOf(measure, stream, j, c);
      const cells = this.chain(head.measure, stream, j, head.cell);
      for (const { measure: m } of cells) {
        const rows = this.stream(m, stream).lines;
        if (rows.length <= j + 1) { added.push(m); this.ensureLine(m, stream, j + 1); }
      }
      const free = cells.every(({ measure: m, cell }) => {
        const [lower, upper] = [this.stream(m, stream).lines[j], this.stream(m, stream).lines[j + 1]];
        return lineResolution(this.measure(m), lower) === lineResolution(this.measure(m), upper) && upper.cells[cell] === null;
      });
      if (!free) {
        for (const entry of log.reverse()) this.stream(entry.measure, stream).lines[entry.line].cells[entry.cell] = entry.value;
        for (const m of added) this.prune(m, stream);
        return false;
      }
      for (const { measure: m, cell } of cells) {
        set(m, j + 1, cell, this.stream(m, stream).lines[j].cells[cell]);
        set(m, j, cell, null);
      }
    }
    return true;
  }

  private ensureLine(measure: number, stream: StreamId, line: number) {
    const lines = this.stream(measure, stream).lines;
    while (lines.length <= line) lines.push(emptyLine(this.measure(measure).resolution));
  }

  /**
   * Puts the cursor at a moment, above every line already sounding there (dashes included),
   * so the next digit stacks on top. Makes measures and a line as needed.
   */
  placeCursor(measure: number, at: number) {
    while (measure >= this.project.measures.length) {
      this.project.measures.push(this.newMeasure(this.measure(this.project.measures.length - 1).resolution));
    }
    this.placeAt(measure, at, this.slotAt(measure, this.cursor.stream, at));
  }

  /**
   * Clears a cell and the dashes after it on its line (across barlines): removes a note, or cuts
   * the note a dash belongs to. Returns the measures it changed.
   */
  private clearFrom(cursor: Cursor) {
    const touched = new Set<number>([cursor.measure]);
    const { stream, line } = cursor;
    let m = cursor.measure;
    let c = cursor.cell;
    let cells = this.stream(m, stream).lines[line].cells;
    if (cells[c] === null) return touched;
    cells[c++] = null;
    for (let guard = 0; guard < 100000; guard++) {
      if (c >= cells.length) {
        const next = this.project.measures[m + 1]?.streams[stream].lines[line];
        if (!next || next.cells[0] !== 'hold') break;
        m++;
        c = 0;
        cells = next.cells;
        touched.add(m);
      }
      if (cells[c] !== 'hold') break;
      cells[c++] = null;
    }
    return touched;
  }

  /**
   * Dashes after a note just written at `start`, for `width` of a measure, across barlines
   * (making measures and lines as needed). Stops early at a cell that is taken; returns true then.
   */
  private extend(start: Cursor, width: number) {
    const { stream, line } = start;
    let m = start.measure;
    let c = start.cell + 1;
    let offset = 0;
    let r = this.resolutionOf(start);
    const end = start.cell / r + width;
    for (let guard = 0; guard < 100000; guard++) {
      if (c >= r) {
        m++;
        offset += 1;
        c = 0;
        if (offset >= end - EPSILON) return false;
        if (m >= this.project.measures.length) this.project.measures.push(this.newMeasure(this.measure(m - 1).resolution));
        this.ensureLine(m, stream, line);
        r = lineResolution(this.measure(m), this.stream(m, stream).lines[line]);
        continue;
      }
      if (offset + c / r >= end - EPSILON) return false;
      const cells = this.stream(m, stream).lines[line].cells;
      // Taken further on: that note (and what sounds above it) moves up a line.
      if (cells[c] !== null && !this.shiftUp(m, stream, c / r, line)) return true;
      cells[c++] = 'hold';
    }
    return false;
  }

  // ── Moving ───────────────────────────────────────────────────────────────

  // Like a text document: frames are its lines and the notes starting in a frame its characters.
  // Left and right go to the previous or next frame; up and down go to the next higher or lower
  // note, then on into the next or previous frame. Dashes only show length: they are skipped.

  /** Where the cursor can stop in a frame, bottom to top: each note starting there, then the slot on top. */
  positions(measure: number, stream: StreamId, at: number) {
    const slot = this.slotAt(measure, stream, at);
    return [...this.startsAt(measure, stream, at).map((start) => start.line).filter((line) => line < slot).sort((a, b) => a - b), slot];
  }

  /** The cursor's place among its frame's positions (on a dash: the next position up). */
  private positionIndex() {
    const [at] = this.span();
    const list = this.positions(this.cursor.measure, this.cursor.stream, at);
    const index = list.findIndex((line) => line >= this.cursor.line);
    return { list, index: index < 0 ? list.length - 1 : index };
  }

  /** Puts the cursor on a line at a moment (the slot on top may be a new line). */
  private placeAt(measure: number, at: number, line: number, stream = this.cursor.stream) {
    while (measure >= this.project.measures.length) {
      this.project.measures.push(this.newMeasure(this.measure(this.project.measures.length - 1).resolution));
    }
    const lines = this.stream(measure, stream).lines;
    if (line >= lines.length) {
      const own = lines.at(-1)?.resolution;
      while (lines.length <= line) lines.push(emptyLine(own ?? this.measure(measure).resolution, own));
    }
    let r = lineResolution(this.measure(measure), lines[line]);
    if (Math.abs(at * r - Math.round(at * r)) > 1e-6) {
      // Between cells: the measure takes a grid that has the moment.
      this.regrid(measure, lcm(this.measure(measure).resolution, denominatorOf(at)));
      r = lineResolution(this.measure(measure), lines[line]);
    }
    this.moveTo({ measure, stream, line, cell: Math.min(r - 1, Math.round(at * r)) });
  }

  /**
   * The frame after the cursor's: the earliest of one step on (1 over the duration's denominator)
   * and the next note starting after the cursor (Enter skips that), past the barline, the next measure's start
   * (past the last measure, a new measure).
   */
  private nextFrame(stopAtNotes = true) {
    const { measure, stream } = this.cursor;
    const [at] = this.span();
    const den = this.duration.den;
    const step = (Math.floor(at * den + EPSILON) + 1) / den;
    const next = Math.min(step, ...(stopAtNotes ? this.starts(measure, stream).filter((s) => s > at + EPSILON) : []));
    const target = this.offset(measure, next);
    while (target.measure >= this.project.measures.length) {
      this.project.measures.push(this.newMeasure(this.measure(this.project.measures.length - 1).resolution));
    }
    return target;
  }

  /** Left / right: the previous or next frame, at the same place in it (counted from the bottom). */
  frameStep(by: 1 | -1) {
    const index = this.grace !== undefined ? this.cursor.line : this.positionIndex().index;
    const target = this.stepFrame(by);
    if (!target) return false;
    if (target.grace !== undefined) { this.enterGrace(target.measure, target.at, target.grace, index); return true; }
    const list = this.positions(target.measure, this.cursor.stream, target.at);
    this.placeAt(target.measure, target.at, list[Math.min(index, list.length - 1)]);
    return true;
  }

  /**
   * Up / down (in pitch): the next higher or lower note of the frame; past the last one, the
   * next or previous shown stream (in display order) at the same moment; past the last stream,
   * on into the next or previous frame. Entering a stream going higher lands on its lowest
   * note, going lower on its top. The screen follows: streams show top to bottom, lowest
   * pitch on top by default, and inverted both flip, so a step always goes to the neighbour.
   */
  nodeStep(by: 1 | -1) {
    const frame = this.graceFrame();
    if (frame) {
      // In a grace frame: its notes and the slot on top, then the frame before or after.
      const line = this.cursor.line + by;
      if (line >= 0 && line <= frame.notes.length) { this.cursor = { ...this.cursor, line }; return true; }
      const target = this.stepFrame(by);
      if (!target) return false;
      if (target.grace !== undefined) this.enterGrace(target.measure, target.at, target.grace, by > 0 ? 0 : Infinity);
      else {
        const list = this.positions(target.measure, this.cursor.stream, target.at);
        this.placeAt(target.measure, target.at, by > 0 ? list[0] : list.at(-1)!);
      }
      return true;
    }
    const { list, index } = this.positionIndex();
    const [at] = this.span();
    if (index + by >= 0 && index + by < list.length) {
      this.placeAt(this.cursor.measure, at, list[index + by]);
      return true;
    }
    const order = this.visibleStreams();
    const neighbour = order[order.indexOf(this.cursor.stream) + by];
    if (neighbour !== undefined) {
      const positions = this.positions(this.cursor.measure, neighbour, at);
      this.placeAt(this.cursor.measure, at, by > 0 ? positions[0] : positions.at(-1)!, neighbour);
      return true;
    }
    const target = this.stepFrame(by);
    if (!target) return false;
    if (target.grace !== undefined) { this.enterGrace(target.measure, target.at, target.grace, by > 0 ? 0 : Infinity); return true; }
    const stream = by > 0 ? order[0] : order.at(-1)!;
    const next = this.positions(target.measure, stream, target.at);
    this.placeAt(target.measure, target.at, by > 0 ? next[0] : next.at(-1)!, stream);
    return true;
  }

  /** Jump to a measure (numbered from 1) and optionally a line of it (from 0). */
  jump(number: number, line?: number) {
    const measure = Math.max(0, Math.min(this.project.measures.length - 1, Math.round(number) - 1));
    const lines = this.stream(measure).lines;
    const target = Math.max(0, Math.min(lines.length - 1, line ?? Math.min(this.cursor.line, lines.length - 1)));
    this.moveTo({ ...this.cursor, measure, line: target, cell: 0 });
  }

  // ── Streams and folders ──────────────────────────────────────────────────
  //
  // The stream menu acts on its target: the cursor's stream, or a stream or folder picked from
  // the list (picking a stream also moves the cursor there, to edit it).

  /** The shown streams, top to bottom. */
  visibleStreams() { return flattenStreams(this.project.streams).filter((entry) => entry.visible).map((entry) => entry.stream.id); }

  /** A node of the tree and the folder it is in (none for the root). */
  find(id: string): { node: StreamNode; parent?: StreamFolder } | undefined {
    const walk = (folder: StreamFolder): { node: StreamNode; parent?: StreamFolder } | undefined => {
      for (const child of folder.children) {
        if (child.id === id) return { node: child, parent: folder };
        if (child.kind === 'folder') { const found = walk(child); if (found) return found; }
      }
      return undefined;
    };
    return id === this.project.streams.id ? { node: this.project.streams } : walk(this.project.streams);
  }

  /** The node the stream menu acts on. */
  targetNode(): StreamNode {
    return (this.target !== undefined ? this.find(this.target)?.node : undefined) ?? this.find(this.cursor.stream)!.node;
  }

  /** Every node with its depth, in display order (for the stream list). */
  nodes() {
    const out: { node: StreamNode; depth: number }[] = [];
    const walk = (node: StreamNode, depth: number) => {
      out.push({ node, depth });
      if (node.kind === 'folder') for (const child of node.children) walk(child, depth + 1);
    };
    walk(this.project.streams, 0);
    return out;
  }

  /** Picks a stream (the cursor goes there, at the same moment) or a folder for the menu to act on. */
  pick(id: string) {
    this.confirmDelete = undefined;
    const found = this.find(id);
    if (!found) return;
    if (found.node.kind === 'folder') { this.target = id; this.message = `folder ${found.node.name}`; return; }
    this.target = undefined;
    if (!this.visibleStreams().includes(id)) { found.node.hidden = false; this.showAncestors(id); }
    this.selectStream(id);
  }

  /** The cursor goes to a stream, at the same moment, on its line nearest the cursor's. */
  selectStream(id: StreamId) {
    const lines = this.stream(this.cursor.measure, id).lines;
    const line = Math.min(this.cursor.line, lines.length - 1);
    const [at] = this.span();
    const r = lineResolution(this.measure(), lines[line]);
    this.moveTo({ measure: this.cursor.measure, stream: id, line, cell: Math.min(r - 1, Math.floor(at * r + EPSILON)) });
    this.message = `stream ${this.find(id)?.node.name ?? id}`;
  }

  private showAncestors(id: string) {
    for (let found = this.find(id); found?.parent; found = this.find(found.parent.id)) found.parent.hidden = false;
  }

  rename(name: string, id = this.targetNode().id) {
    const node = this.find(id)?.node;
    const clean = name.trim();
    if (!node || !clean) return;
    node.name = clean;
    this.message = `renamed ${clean}`;
  }

  /** Moves a node up (-1) or down (+1) among the nodes of its folder (display order). */
  moveNode(by: 1 | -1, id = this.targetNode().id) {
    const found = this.find(id);
    if (!found?.parent) { this.message = 'the root folder stays on top'; return; }
    const siblings = found.parent.children;
    const index = siblings.indexOf(found.node);
    const to = index + by;
    if (to < 0 || to >= siblings.length) { this.message = by < 0 ? 'already first in its folder' : 'already last in its folder'; return; }
    [siblings[index], siblings[to]] = [siblings[to], siblings[index]];
    this.message = `moved ${found.node.name} ${by < 0 ? 'up' : 'down'}`;
  }

  /** En-folder: puts a node in a new folder, in its place. */
  enfolder(id = this.targetNode().id) {
    const found = this.find(id);
    if (!found?.parent) { this.message = 'the root folder has no parent'; return; }
    const folder: StreamFolder = { kind: 'folder', id: this.newId('folder'), name: this.newName('folder'), children: [found.node] };
    found.parent.children.splice(found.parent.children.indexOf(found.node), 1, folder);
    this.message = `${found.node.name} is in ${folder.name}`;
  }

  /** De-folder: takes a node out of its folder, just after it in the folder above. */
  defolder(id = this.targetNode().id) {
    const found = this.find(id);
    const outer = found?.parent ? this.find(found.parent.id)?.parent : undefined;
    if (!found?.parent || !outer) { this.message = 'already in the root folder'; return; }
    found.parent.children.splice(found.parent.children.indexOf(found.node), 1);
    outer.children.splice(outer.children.indexOf(found.parent) + 1, 0, found.node);
    this.message = `${found.node.name} is in ${outer.name}`;
  }

  /** Adds a folder: into the target folder, or just after the target stream. */
  addFolder() {
    const folder: StreamFolder = { kind: 'folder', id: this.newId('folder'), name: this.newName('folder'), children: [] };
    this.insertNode(folder);
    this.target = folder.id;
    this.message = `added ${folder.name}`;
  }

  /** Adds a stream (into the target folder, or just after the target stream); the cursor goes there. */
  addStream() {
    const stream: StreamEntry = { kind: 'stream', id: this.newId('stream'), name: this.newName('stream') };
    this.insertNode(stream);
    this.fillStreams();
    this.target = undefined;
    this.showAncestors(stream.id);
    this.selectStream(stream.id);
    this.message = `added ${stream.name}`;
  }

  private insertNode(node: StreamNode) {
    const target = this.targetNode();
    if (target.kind === 'folder') { target.children.push(node); return; }
    const parent = this.find(target.id)!.parent!;
    parent.children.splice(parent.children.indexOf(target) + 1, 0, node);
  }

  /** The folders a node can move into (not itself or a folder inside it). */
  parentsFor(id = this.targetNode().id) {
    const node = this.find(id)?.node;
    const inside = new Set<string>();
    const mark = (n: StreamNode) => { inside.add(n.id); if (n.kind === 'folder') n.children.forEach(mark); };
    if (node) mark(node);
    return this.nodes().filter(({ node: n }) => n.kind === 'folder' && !inside.has(n.id)) as { node: StreamFolder; depth: number }[];
  }

  /** Relocate: moves a node to the end of another folder. */
  relocateNode(folderId: string, id = this.targetNode().id) {
    const found = this.find(id);
    const folder = this.parentsFor(id).find(({ node }) => node.id === folderId)?.node;
    if (!found?.parent || !folder) { this.message = 'cannot move there'; return; }
    found.parent.children.splice(found.parent.children.indexOf(found.node), 1);
    folder.children.push(found.node);
    this.message = `${found.node.name} is in ${folder.name}`;
  }

  /**
   * Deletes a stream (with its notes) or a folder (with everything in it). The root folder stays,
   * and so does one shown stream. One that holds notes asks first: a second press deletes it.
   * The cursor goes to a shown stream when its own is deleted.
   */
  deleteNode(id = this.targetNode().id) {
    const found = this.find(id);
    if (!found?.parent) { this.message = 'the root folder stays'; return; }
    const gone = new Set(flattenStreams({ kind: 'folder', id: '', name: '', children: [found.node] }).map(({ stream }) => stream.id));
    const left = this.visibleStreams().filter((stream) => !gone.has(stream));
    if (!left.length) { this.message = 'one shown stream stays: add or show another first'; this.confirmDelete = undefined; return; }
    const kind = found.node.kind === 'folder' ? 'folder' : 'stream';
    const used = this.project.measures.some((measure) => [...gone].some((stream) => measure.streams[stream]?.lines.some((line) => line.cells.some((cell) => cell !== null))));
    if (used && this.confirmDelete !== id) {
      this.confirmDelete = id;
      this.message = `${kind} ${found.node.name} has notes: delete again to delete them`;
      return;
    }
    this.confirmDelete = undefined;
    const [at] = this.span();
    found.parent.children.splice(found.parent.children.indexOf(found.node), 1);
    for (const measure of this.project.measures) for (const stream of gone) delete measure.streams[stream];
    this.target = undefined;
    if (gone.has(this.cursor.stream)) {
      const stream = left[0];
      const lines = this.stream(this.cursor.measure, stream).lines;
      const line = Math.min(this.cursor.line, lines.length - 1);
      const r = lineResolution(this.measure(), lines[line]);
      this.cursor = { measure: this.cursor.measure, stream, line, cell: Math.min(r - 1, Math.floor(at * r + EPSILON)) };
    }
    this.message = `deleted ${kind} ${found.node.name}`;
  }

  /** Hides or shows a node (a folder hides everything in it). One stream always stays shown. */
  toggleHidden(id = this.targetNode().id) {
    const node = this.find(id)?.node;
    if (!node) return;
    node.hidden = !node.hidden;
    const shown = this.visibleStreams();
    if (!shown.length) { node.hidden = false; this.message = 'one stream stays shown'; return; }
    if (!shown.includes(this.cursor.stream)) this.selectStream(shown[0]);
    this.message = `${node.hidden ? 'hid' : 'showed'} ${node.name}`;
  }

  /** Mutes or unmutes a node in playback (a folder: everything in it). */
  toggleMuted(id = this.targetNode().id) {
    const node = this.find(id)?.node;
    if (!node) return;
    node.muted = !node.muted;
    this.message = `${node.muted ? 'muted' : 'unmuted'} ${node.name}`;
  }

  /** A node's playback volume, a fraction of the instrument's output (a folder scales everything in it). */
  setVolume(volume: number, id = this.targetNode().id) {
    const node = this.find(id)?.node;
    if (!node) return;
    const v = Math.max(0, Math.min(1, volume));
    if (v === 1) delete node.volume; else node.volume = v;
    this.message = `${node.name} volume ${Math.round(v * 100)}%`;
  }

  private newId(kind: string) {
    let n = 1;
    while (this.find(`${kind}-${n}`)) n++;
    return `${kind}-${n}`;
  }

  private newName(kind: string) {
    const names = new Set(this.nodes().map(({ node }) => node.name));
    let n = 1;
    while (names.has(`${kind} ${n}`)) n++;
    return `${kind} ${n}`;
  }

  /** Moves the cursor and removes lines it left behind that hold nothing. */
  moveTo(cursor: Cursor) {
    const before = this.cursor;
    this.cursor = cursor;
    this.grace = undefined;
    // The stream menu follows the cursor to another stream.
    if (before.stream !== cursor.stream) { this.target = undefined; this.confirmDelete = undefined; }
    this.prune(before.measure, before.stream);
    if (before.measure !== cursor.measure || before.stream !== cursor.stream) this.prune(cursor.measure, cursor.stream);
  }

  prune(measure: number, stream: StreamId) {
    const lines = this.project.measures[measure]?.streams[stream].lines;
    if (!lines) return;
    // A dash at the start of a measure continues the same line number of the measure before:
    // an empty line below such a line keeps the numbering, so it stays.
    const next = this.project.measures[measure + 1]?.streams[stream].lines;
    const linked = (k: number) => lines[k]?.cells[0] === 'hold' || next?.[k]?.cells[0] === 'hold';
    for (let j = lines.length - 1; j >= 0 && lines.length > 1; j--) {
      const here = this.cursor.measure === measure && this.cursor.stream === stream;
      if (here && j === this.cursor.line) continue;
      if (lines[j].cells.some((cell) => cell !== null)) continue;
      if (lines.some((_, k) => k > j && linked(k))) continue;
      lines.splice(j, 1);
      if (here && j < this.cursor.line) this.cursor = { ...this.cursor, line: this.cursor.line - 1 };
    }
  }

  // ── Configuring ──────────────────────────────────────────────────────────

  /**
   * Puts every line of a measure on one grid of `resolution` cells (its notes keep their times;
   * a time not on the grid goes to the nearest cell). The cursor keeps its moment.
   */
  private regrid(index: number, resolution: number) {
    const measure = this.measure(index);
    const here = this.cursor.measure === index;
    const at = here ? this.span()[0] : 0;
    for (const stream of Object.values(measure.streams)) {
      for (const line of stream.lines) {
        const own = lineResolution(measure, line);
        if (own !== resolution) line.cells = place(segments(line, own), resolution);
        delete line.resolution;
      }
    }
    for (const frames of Object.values(measure.graces ?? {})) for (const frame of frames) frame.at = Math.round(frame.at * resolution / measure.resolution);
    for (const skip of measure.skips ?? []) { skip.at = Math.round(skip.at * resolution / measure.resolution); skip.len = Math.max(1, Math.round(skip.len * resolution / measure.resolution)); }
    measure.resolution = resolution;
    if (here) this.cursor = { ...this.cursor, cell: Math.min(resolution - 1, Math.round(at * resolution)) };
  }

  /**
   * The grid each measure needs: the least common multiple of the denominators of every note's
   * start and end in it and of the cursor's moment in its measure, so 1/3 and 1/4 notes in one
   * measure make 12 cells, a measure of one whole note 1 cell. Every line of the measure takes it. Runs after
   * each command.
   */
  tidy() {
    this.markChanges();
    // Grace frames left empty go, unless the cursor is in one; its index follows.
    const current = this.graceFrame();
    for (const measure of this.project.measures) {
      for (const [stream, frames] of Object.entries(measure.graces ?? {})) {
        const kept = frames.filter((frame) => frame.notes.length || frame === current);
        if (kept.length) measure.graces![stream] = kept;
        else delete measure.graces![stream];
      }
      if (measure.graces && !Object.keys(measure.graces).length) delete measure.graces;
    }
    if (current) this.grace = this.gracesAt(this.cursor.measure, this.cursor.stream, this.span()[0]).indexOf(current);
    this.project.measures.forEach((measure, index) => {
      let need = 1;
      let mixed = false;
      for (const stream of Object.values(measure.streams)) {
        for (const line of stream.lines) {
          const r = lineResolution(measure, line);
          if (r !== measure.resolution || line.resolution !== undefined) mixed = true;
          line.cells.forEach((cell, i) => {
            const previous = i > 0 ? line.cells[i - 1] : null;
            const edge = (cell !== null && cell !== 'hold') || (cell === 'hold' && previous === null) || (cell === null && previous !== null);
            if (edge && i > 0) need = lcm(need, r / gcd(i, r));
          });
        }
      }
      for (const frames of Object.values(measure.graces ?? {})) for (const frame of frames) if (frame.at > 0) need = lcm(need, measure.resolution / gcd(frame.at, measure.resolution));
      for (const skip of measure.skips ?? []) for (const edge of [skip.at, skip.at + skip.len]) if (edge > 0) need = lcm(need, measure.resolution / gcd(edge, measure.resolution));
      if (this.cursor.measure === index) need = lcm(need, denominatorOf(this.span()[0]));
      if (mixed || need !== measure.resolution) this.regrid(index, need);
    });
  }

  /** The measure frequency (measures per second) from this measure on. */
  setF(f: number) {
    if (!(f > 0)) return;
    const index = this.cursor.measure;
    if (index > 0 && Math.abs(this.fAt(index - 1) - f) < EPSILON) {
      // Already the speed here: no change to mark.
      delete this.measure().f;
      this.message = `measure ${index + 1}: f=${f} already, no change`;
    } else {
      this.measure().f = f;
      this.message = `measure ${index + 1}: f=${f}`;
    }
    this.markChanges();
  }

  /** f marks only changes: a measure's f equal to the one already in effect is dropped (the first measure keeps its own). */
  private markChanges() {
    let current = this.project.measures[0]?.f ?? DEFAULT_F;
    for (const measure of this.project.measures.slice(1)) {
      if (measure.f === undefined) continue;
      if (Math.abs(measure.f - current) < EPSILON) delete measure.f;
      else current = measure.f;
    }
  }

  /** The f in effect at a measure: its own, or the last one set before it. */
  fAt(index = this.cursor.measure) {
    for (let m = index; m >= 0; m--) if (this.project.measures[m].f !== undefined) return this.project.measures[m].f!;
    return DEFAULT_F;
  }

  addMeasure() {
    const at = this.cursor.measure + 1;
    this.project.measures.splice(at, 0, this.newMeasure(this.measure().resolution));
    this.moveTo({ ...this.cursor, measure: at, line: 0, cell: 0 });
    this.message = `added measure ${at + 1}`;
  }

  deleteMeasure() {
    if (this.project.measures.length === 1) { this.message = 'a project keeps one measure'; return; }
    const index = this.cursor.measure;
    const [removed] = this.project.measures.splice(index, 1);
    // Keep the speed going: a deleted f moves to the next measure unless it sets its own.
    const next = this.project.measures[index];
    if (removed.f !== undefined && next && next.f === undefined) next.f = removed.f;
    const measure = Math.min(index, this.project.measures.length - 1);
    this.cursor = { ...this.cursor, measure, line: 0, cell: 0 };
    this.message = `deleted measure ${index + 1}`;
  }

  // ── Live playing ─────────────────────────────────────────────────────────

  /**
   * Live playing's cells: steps of 1 over the duration's denominator from the cursor's moment, as
   * time goes on across barlines (past the last measure, measures like the last one). Each has its
   * measure, its moment there and `seconds`, how long it lasts at that measure's f.
   */
  track(count: number): { measure: number; at: number; length: number; seconds: number }[] {
    const step = 1 / this.duration.den;
    const [start] = this.span();
    const last = this.project.measures.length - 1;
    return Array.from({ length: count }, (_, k) => {
      const { measure, at } = this.offset(this.cursor.measure, start + k * step);
      return { measure, at, length: step, seconds: step / this.fAt(Math.min(measure, last)) };
    });
  }

  /** A moment `time` measures after the start of measure `from`, on its measure's grid (made finer if needed; measures added past the last). */
  private gridPoint(from: number, time: number) {
    const { measure, at } = this.offset(from, time);
    while (measure >= this.project.measures.length) this.project.measures.push(this.newMeasure(this.measure(this.project.measures.length - 1).resolution));
    const r = this.measure(measure).resolution;
    if (Math.abs(at * r - Math.round(at * r)) > 1e-6) this.regrid(measure, lcm(r, denominatorOf(at)));
    return { measure, cell: Math.round(at * this.measure(measure).resolution) };
  }

  /** The cells from one moment to another (in measures after the start of measure `from`), across barlines. */
  private cellsBetween(from: number, start: number, end: number) {
    const out: { measure: number; cell: number }[] = [];
    let time = start;
    for (let guard = 0; guard < 100000 && time < end - EPSILON; guard++) {
      const spot = this.gridPoint(from, time);
      out.push(spot);
      time = spot.measure - from + (spot.cell + 1) / this.measure(spot.measure).resolution;
    }
    return out;
  }

  /** How long cell `i` after the cursor lasts, in seconds (the live engine's clock). */
  cellSeconds(i: number) {
    return this.track(i + 1)[i].seconds;
  }

  /**
   * What live playing writes: a single key (one note) with the cursor on a note replaces that
   * note, like typing its digit (the note keeps its length; the cursor stays on it). Anything
   * else is written from the cursor (see writeLive); after `i`, the notes at the cursor move up
   * first to make room.
   */
  writePlayed(notes: { midi: number; start: number; end: number; confirmed?: number }[], pending?: Set<string>) {
    if (this.graceFrame()) {
      // In a grace frame: one key replaces the selected grace note; more go in together.
      if (notes.length) this.octave = octaveOfMidi(notes[0].midi);
      if (notes.length === 1) { this.graceWrite(notes[0].midi); return; }
      this.pendingInsert = true;
      for (const note of notes) { this.pendingInsert = true; this.graceWrite(note.midi); }
      return;
    }
    if (notes.length === 1 && this.selected() && !this.pendingInsert) {
      this.octave = octaveOfMidi(notes[0].midi);
      this.replace(notes[0].midi);
      return;
    }
    if (this.pendingInsert && this.selected()) {
      // After i: make room at the cursor, a line for each note starting in its frame, like typing.
      const { measure, stream, line } = this.cursor;
      const [at] = this.span();
      const starting = notes.filter((note) => note.start === 0).length;
      for (let k = 0; k < starting; k++) if (!this.shiftUp(measure, stream, at, line)) break;
    }
    this.pendingInsert = false;
    this.writeLive(notes, pending);
  }

  /**
   * Writes live-played notes (cells after the cursor, see LiveEngine) onto the cursor's line and
   * lines above it: notes that overlap stack by pitch, the lowest on the cursor's line. Cells a
   * note has not confirmed are recorded in `pending` (the preview draws them half opaque).
   * Afterwards the cursor goes to the cell after the last note, on its line.
   */
  writeLive(notes: { midi: number; start: number; end: number; confirmed?: number }[], pending?: Set<string>) {
    if (!notes.length) return;
    const base = { ...this.cursor };
    const step = 1 / this.duration.den;
    const [origin] = this.span();
    const length = Math.max(...notes.map((note) => note.end));
    // Every step's edge on its measure's grid first, so the cells below stay put.
    for (let k = 0; k <= length; k++) this.gridPoint(base.measure, origin + k * step);
    // Lines: like stacking a chord, each note goes just above the lower notes it overlaps.
    const levels = new Map<(typeof notes)[number], number>();
    const sorted = [...notes].sort((a, b) => a.midi - b.midi || a.start - b.start);
    for (const note of sorted) {
      let level = 0;
      for (const [other, l] of levels) if (other.start < note.end && note.start < other.end) level = Math.max(level, l + 1);
      levels.set(note, level);
    }
    for (const note of [...sorted].sort((a, b) => (levels.get(a)! - levels.get(b)!) || a.start - b.start)) {
      const line = base.line + levels.get(note)!;
      let head = true;
      for (let k = note.start; k < note.end; k++) {
        for (const spot of this.cellsBetween(base.measure, origin + k * step, origin + (k + 1) * step)) {
          const measure = this.measure(spot.measure);
          const lines = measure.streams[base.stream].lines;
          while (lines.length <= line) lines.push(emptyLine(measure.resolution));
          const cursor = { measure: spot.measure, stream: base.stream, line, cell: spot.cell };
          lines[line].cells[spot.cell] = head ? { midi: this.fit(note.midi, cursor) } : 'hold';
          head = false;
          if (pending && k - note.start >= (note.confirmed ?? note.end - note.start)) pending.add(cellKey(cursor));
        }
      }
    }
    const after = this.offset(base.measure, origin + length * step);
    this.placeCursor(after.measure, after.at);
    this.message = '';
  }

  /** Escape: forget a half-typed octave or insert. */
  cancelPrefix() {
    this.pendingInsert = false;
    this.pendingOctave = false;
    this.message = '';
  }
}

// ── Song format ───────────────────────────────────────────────────────────

const HANDS = new Set(['right', 'left']);

/**
 * The project as a song (version 2): what the sheet shows, playback plays and export saves.
 * Every stream's notes are in it (hidden ones too); a note of the left hand has `hand: 'left'`,
 * of another stream than a hand `stream`, and the song keeps the tree in `streams`. With
 * `pending` (cells from writeLive), each note gets `pending`: its first cell not yet confirmed.
 */
export function toSong(project: Project, id = 'editor', pending?: Set<string>): Song {
  const editor = new Editor(project);
  const ids = streamIds(project.streams);
  const measures = project.measures.map((measure, m): SongMeasure => {
    const notes: SongNote[] = [];
    const levels: Record<string, number[]> = {};
    for (const stream of ids) {
      const lines = measure.streams[stream]?.lines ?? [];
      if (lines.some((line) => line.resolution !== undefined)) levels[stream] = lines.map((line) => line.resolution ?? 0);
      const owner = stream === 'left' ? { hand: 'left' as const } : HANDS.has(stream) ? {} : { stream };
      lines.forEach((line, level) => {
        line.cells.forEach((cell, i) => {
          if (cell === null || (cell === 'hold' && i > 0)) return;
          let len = 1;
          while (line.cells[i + len] === 'hold') len++;
          const head = cell === 'hold'
            ? m > 0 ? editor.pitchAt(m - 1, stream, level, 1 - EPSILON) : undefined
            : cell.midi;
          if (head === undefined) return;
          let unconfirmed = -1;
          if (pending) for (let k = 0; k < len && unconfirmed < 0; k++) if (pending.has(cellKey({ measure: m, stream, line: level, cell: i + k }))) unconfirmed = k;
          notes.push({ at: i, len, midi: head, ...(unconfirmed >= 0 ? { pending: unconfirmed } : {}), ...(cell === 'hold' ? { tied: true } : {}), ...owner,
            ...(level ? { level } : {}), ...(cell !== 'hold' && cell.art ? { art: cell.art } : {}) });
        });
      });
    }
    // Grace frames: each note with its frame's index and its place in it (as a level).
    const graces: SongNote[] = [];
    const graceFrames: NonNullable<SongMeasure['graceFrames']> = [];
    for (const stream of ids) {
      const owner = stream === 'left' ? { hand: 'left' as const } : HANDS.has(stream) ? {} : { stream };
      const frames = measure.graces?.[stream] ?? [];
      for (const at of [...new Set(frames.map((frame) => frame.at))]) {
        const run = frames.filter((frame) => frame.at === at);
        graceFrames.push({ at, stream, count: run.length });
        run.forEach((frame, k) => frame.notes.forEach((midi, j) =>
          graces.push({ at, len: 0, midi, grace: true, graceFrame: k, ...owner, ...(j ? { level: j } : {}) })));
      }
    }
    const extra = measure.extra ?? {};
    const out: SongMeasure = {
      number: String(m + 1), resolution: measure.resolution, ...(measure.f !== undefined ? { f: measure.f } : {}),
      ...extra, ...(Object.keys(levels).length ? { levels } : {}), ...(graceFrames.length ? { graceFrames } : {}),
      ...(measure.skips?.length ? { skips: measure.skips.map((skip) => ({ ...skip })) } : {}), notes: [],
    };
    // In time order, then by pitch.
    const when = (note: SongNote) => note.at / noteResolution(out, note);
    out.notes = [...graces, ...notes].sort((a, b) => when(a) - when(b) || a.midi - b.midi);
    return out;
  });
  return { version: 2, id, title: project.title, composer: '', measures, streams: structuredClone(project.streams) };
}

/**
 * A song as a project. Its streams are the song's tree, or the two hands; a stream a note names
 * that the tree lacks is added to the root folder. Notes keep their `level` (line) when they
 * have one; otherwise each stream's notes are stacked into lines by pitch, keeping the octave
 * invariant.
 */
export function fromSong(song: Song): Project {
  const tree: StreamFolder = song.streams?.kind === 'folder' ? structuredClone(song.streams) : defaultStreams();
  const known = new Set(streamIds(tree));
  for (const measure of song.measures) for (const note of measure.notes) {
    const id = streamOf(note);
    if (!known.has(id)) { known.add(id); tree.children.push({ kind: 'stream', id, name: id }); }
  }
  const ids = streamIds(tree);
  const measures = song.measures.map((source): EditorMeasure => {
    const measure = emptyMeasure(source.resolution, source.f, ids);
    const { number: _n, resolution: _r, f: _f, notes: _notes, levels: _levels, graceFrames: _g, skips, ...rest } = source;
    if (skips?.length) measure.skips = skips.map((skip) => ({ ...skip }));
    if (Object.keys(rest).length) measure.extra = rest;
    // Grace notes into grace frames: by stream and cell, a note's graceFrame or else one frame each.
    for (const stream of ids) {
      const runs = new Map<number, number[][]>();
      for (const note of source.notes.filter((item) => item.grace && streamOf(item) === stream)) {
        const at = Math.round(note.at / noteResolution(source, note) * source.resolution);
        const run = runs.get(at) ?? [];
        const k = note.graceFrame ?? run.length;
        while (run.length <= k) run.push([]);
        run[k].push(note.midi);
        runs.set(at, run);
      }
      for (const slot of source.graceFrames ?? []) {
        if (slot.stream !== stream) continue;
        const run = runs.get(slot.at) ?? [];
        while (run.length < slot.count) run.push([]);
        runs.set(slot.at, run);
      }
      if (!runs.size) continue;
      measure.graces ??= {};
      measure.graces[stream] = [...runs.entries()].sort((a, b) => a[0] - b[0])
        .flatMap(([at, run]) => run.map((notes) => ({ at, notes: [...notes].sort((a, b) => a - b) })));
    }
    for (const stream of ids) {
      const notes = source.notes.filter((note) => !note.grace && streamOf(note) === stream);
      const resolutions = source.levels?.[stream] ?? [];
      const placed: { level: number; start: number; end: number; note: SongNote }[] = [];
      for (const note of [...notes].sort((a, b) => a.midi - b.midi)) {
        const r = noteResolution(source, note);
        const start = note.at / r;
        const end = (note.at + Math.max(1, note.len)) / r;
        let level = note.level;
        if (level === undefined) {
          level = 0;
          for (const other of placed) if (other.start < end - EPSILON && start < other.end - EPSILON) level = Math.max(level, other.level + 1);
        }
        placed.push({ level, start, end, note });
      }
      const count = Math.max(1, resolutions.length, ...placed.map((item) => item.level + 1));
      measure.streams[stream].lines = Array.from({ length: count }, (_, level) => {
        const own = resolutions[level] || undefined;
        const r = own ?? source.resolution;
        const items = placed.filter((item) => item.level === level).sort((a, b) => a.start - b.start)
          .map(({ start, end, note }): Segment => ({ start, end, ...(note.tied ? {} : { midi: note.midi }), ...(note.art ? { art: note.art } : {}) }));
        return { ...(own ? { resolution: own } : {}), cells: place(items, r) };
      });
    }
    return measure;
  });
  return { title: song.title, streams: tree, measures: measures.length ? measures : [emptyMeasure(DEFAULT_RESOLUTION, DEFAULT_F, ids)] };
}

/** Reads an exported project (or any song file) back, or throws with a reason. */
export function parseProject(text: string): Project {
  const data: unknown = JSON.parse(text);
  const song = data as Song;
  if (!song || typeof song !== 'object' || song.version !== 2 || !Array.isArray(song.measures)) {
    throw new Error('not a measure-centric song (version 2) file');
  }
  for (const measure of song.measures) {
    if (!(Number.isInteger(measure.resolution) && measure.resolution > 0) || !Array.isArray(measure.notes)) throw new Error('a measure has no resolution or notes');
  }
  return fromSong(song);
}

/** The grid the sheet draws a measure on (see onGrid): the least common multiple of its lines' resolutions. */
export const gridOf = (measure: EditorMeasure) =>
  Object.values(measure.streams).flatMap((stream) => stream.lines).reduce((grid, line) => lcm(grid, lineResolution(measure, line)), measure.resolution);
