import { DEFAULT_F, lcm, noteResolution, type Hand, type Song, type SongMeasure, type SongNote } from '../sheet/types.ts';

/**
 * The editor's model of a project: measures of cells, written like nha.code notation.
 *
 * Each measure has one stream per hand (the left hand only in a dual-stream project), and
 * each stream is a stack of lines (levels), lowest first. A line is split into cells of its
 * own resolution (the measure's unless the line sets one), so a triplet line and a
 * quintuplet line stay 3 and 5 cells. A cell holds the start of a note, a hold (`-`, the
 * note before it on the same line continues), or nothing.
 *
 * Octave invariant: at any moment, a higher line sounds a higher pitch than every line below
 * it. Writing a note that would break it moves the note by octaves until it holds.
 */

export type Cell = { midi: number; art?: SongNote['art'] } | 'hold' | null;
/** Names one cell of the project, for marking cells (see writeLive). */
export const cellKey = (cursor: Cursor) => `${cursor.measure}:${cursor.hand}:${cursor.line}:${cursor.cell}`;
export type Line = { resolution?: number; cells: Cell[] };
export type Stream = { lines: Line[] };
export type EditorMeasure = {
  resolution: number;
  f?: number;
  streams: Record<Hand, Stream>;
  /** Parts of an imported measure the editor keeps but does not edit (markings, pedals, grace notes…). */
  extra?: Partial<Omit<SongMeasure, 'number' | 'resolution' | 'f' | 'notes' | 'levels'>> & { graces?: SongNote[] };
};
export type Project = { title: string; dual: boolean; measures: EditorMeasure[] };
export type Cursor = { measure: number; hand: Hand; line: number; cell: number };

export const DEFAULT_RESOLUTION = 4;
export const DEFAULT_OCTAVE = 4;
export const MIN_OCTAVE = 0;
export const MAX_OCTAVE = 8;
const A0 = 21;
const MAX_MIDI = 21 + 12 * 9 - 1;
const EPSILON = 1e-9;
/** The longest width, in measures. */
const MAX_WIDTH_MEASURES = 16;

const emptyLine = (cells: number, resolution?: number): Line => ({ ...(resolution ? { resolution } : {}), cells: Array(cells).fill(null) });
const emptyStream = (cells: number): Stream => ({ lines: [emptyLine(cells)] });
export const emptyMeasure = (resolution = DEFAULT_RESOLUTION, f?: number): EditorMeasure =>
  ({ resolution, ...(f !== undefined ? { f } : {}), streams: { right: emptyStream(resolution), left: emptyStream(resolution) } });

/** A new project: one measure at the default resolution and speed. */
export const newProject = (title = 'untitled'): Project => ({ title, dual: false, measures: [emptyMeasure(DEFAULT_RESOLUTION, DEFAULT_F)] });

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

export class Editor {
  project: Project;
  cursor: Cursor = { measure: 0, hand: 'right', line: 0, cell: 0 };
  octave = DEFAULT_OCTAVE;
  /** `o` was pressed: the next digit sets the octave. */
  pendingOctave = false;
  /** How long a written note lasts, as a fraction of a measure (a default, like the octave). */
  width = 1 / DEFAULT_RESOLUTION;
  /** `w` was pressed: the hex digits typed so far for the width; null when not entering one. */
  pendingWidth: string | null = null;
  /** `i` was pressed: the next note key inserts a new note at the cursor instead of replacing the selected one. */
  pendingInsert = false;
  /** A short note about the last command (why it did nothing, what it changed). */
  message = '';

  constructor(project: Project = newProject()) {
    this.project = project;
  }

  // ── Reading ──────────────────────────────────────────────────────────────

  measure(index = this.cursor.measure) { return this.project.measures[index]; }
  stream(index = this.cursor.measure, hand = this.cursor.hand) { return this.measure(index).streams[hand]; }
  line(cursor = this.cursor) { return this.stream(cursor.measure, cursor.hand).lines[cursor.line]; }
  resolutionOf(cursor = this.cursor) { return lineResolution(this.measure(cursor.measure), this.line(cursor)); }
  cellValue(cursor = this.cursor): Cell { return this.line(cursor).cells[cursor.cell] ?? null; }
  /** Where the cursor's cell starts and ends, as fractions of the measure. */
  span(cursor = this.cursor): [number, number] {
    const r = this.resolutionOf(cursor);
    return [cursor.cell / r, (cursor.cell + 1) / r];
  }

  /**
   * The pitch sounding on a line at a moment (fraction of the measure): the note starting in
   * the cell there, or the note a hold continues, back across barlines on the same line.
   */
  pitchAt(measure: number, hand: Hand, line: number, at: number): number | undefined {
    let m = measure;
    let target = this.stream(m, hand).lines[line];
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
      target = this.stream(m, hand).lines[line];
      if (!target) return undefined;
      r = lineResolution(this.measure(m), target);
      c = r - 1;
    }
    return undefined;
  }

  /** The highest pitch on lines below `line`, and the lowest above it, sounding in [from, to). */
  bounds(cursor = this.cursor, [from, to] = this.span(cursor)) {
    const lines = this.stream(cursor.measure, cursor.hand).lines;
    let lower: number | undefined;
    let upper: number | undefined;
    lines.forEach((other, j) => {
      if (j === cursor.line) return;
      const r = lineResolution(this.measure(cursor.measure), other);
      const first = Math.floor(from * r + EPSILON);
      const end = Math.max(first + 1, Math.ceil(to * r - EPSILON));
      for (let c = first; c < end; c++) {
        const pitch = this.pitchAt(cursor.measure, cursor.hand, j, c / r);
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

  /** Hex digits `w` asks for at a resolution: enough to write resolution − 1 (16 → 1, 17 → 2). */
  widthDigits(resolution = this.resolutionOf()) { return Math.max(1, (resolution - 1).toString(16).length); }
  /** The current width in timeframes (cells) of a line of `resolution`. */
  widthCells(resolution = this.resolutionOf()) { return Math.max(1, Math.round(this.width * resolution + EPSILON)); }

  /**
   * A digit key, 0–f: sets the octave after `o`, collects the width after `w`, otherwise types
   * that note (0–b, see typeNote). Returns the pitch written, if any.
   */
  digit(value: number): number | undefined {
    if (this.pendingWidth !== null) {
      const r = this.resolutionOf();
      this.pendingWidth += value.toString(16);
      if (this.pendingWidth.length < this.widthDigits(r)) { this.message = `width: ${this.pendingWidth}…`; return; }
      // All zeros means the whole measure.
      const frames = parseInt(this.pendingWidth, 16) || r;
      this.pendingWidth = null;
      this.setWidthCells(frames, r);
      return;
    }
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
    const cell = this.cellValue();
    return cell && cell !== 'hold' ? cell : undefined;
  }

  /**
   * A note key (0–b): replaces the selected note's pitch, in its own octave, keeping its length.
   * At the end of a frame, or after `i`, writes a new note in the current octave (see write).
   */
  typeNote(value: number) {
    const note = this.selected();
    if (note && !this.pendingInsert) return this.replace(pitchOf(octaveOfMidi(note.midi), value));
    return this.write(pitchOf(this.octave, value));
  }

  /** The selected note becomes `midi` (moved by octaves to keep the lines in pitch order). */
  replace(midi: number) {
    this.pendingOctave = false;
    this.pendingWidth = null;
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
    this.pendingWidth = null;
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
    this.pendingWidth = null;
    this.pendingInsert = false;
    const at = { ...this.cursor };
    const [moment] = this.span(at);
    if (this.cellValue(at) !== null && !this.shiftUp(at.measure, at.hand, moment, at.line)) {
      // No room to insert here (a line above is taken further on): write on top instead.
      at.line = this.slotAt(at.measure, at.hand, moment);
      this.ensureLine(at.measure, at.hand, at.line);
      at.cell = Math.min(this.resolutionOf(at) - 1, Math.floor(moment * this.resolutionOf(at) + EPSILON));
      this.cursor = { ...at };
    }
    const pitch = this.fit(midi, at);
    this.line(at).cells[at.cell] = { midi: pitch };
    const cut = this.extend(at, this.width);
    this.message = cut ? 'shortened: no room further on'
      : pitch === midi ? '' : `octave ${octaveOfMidi(pitch)} keeps the lines in pitch order`;
    // Like typing text, the cursor stays just after the new note: the note above it, or the slot on top.
    const list = this.positions(at.measure, at.hand, moment);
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
    if (this.selected() && !this.pendingInsert) return this.replace(midi);
    if (!this.pendingInsert) this.relocate(midi + .5);
    return this.write(midi);
  }

  /**
   * Moves the cursor within its frame to where `pitch` belongs: under the lowest line sounding
   * at or above it (so a note there is inserted below that line), or on top.
   */
  relocate(pitch: number) {
    const { measure, hand } = this.cursor;
    const [at] = this.span();
    const lines = this.stream(measure, hand).lines;
    let line = this.slotAt(measure, hand, at);
    for (let j = 0; j < lines.length; j++) {
      const sounding = this.pitchAt(measure, hand, j, at);
      if (sounding !== undefined && sounding >= pitch) { line = j; break; }
    }
    if (line === this.cursor.line) return;
    this.placeAt(measure, at, line);
  }

  /**
   * Enter: the next timeframe (one cell of the cursor's line), whatever the width: a longer note
   * only adds dashes, and where the next frame is does not depend on it. On an empty frame that
   * leaves a rest. The cursor goes above the notes still sounding there, skipping their dashes.
   */
  next() {
    this.pendingOctave = false;
    this.pendingWidth = null;
    this.pendingInsert = false;
    const r = this.resolutionOf();
    const target = this.offset(this.cursor.measure, (this.cursor.cell + 1) / r);
    this.placeCursor(target.measure, target.at);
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
    this.pendingWidth = null;
    this.pendingInsert = false;
    const { measure, hand, line } = this.cursor;
    const [at] = this.span();
    const starts = this.startsAt(measure, hand, at);
    const below = starts.filter((start) => start.line < line);
    this.message = '';
    if (below.length) {
      const target = below.reduce((a, b) => (b.line > a.line ? b : a));
      const touched = this.clearFrom({ measure, hand, line: target.line, cell: target.cell });
      const moved = this.compact(measure, hand, at, target.line, touched);
      let next = moved.get(line) ?? line;
      const lines = this.stream(measure, hand).lines;
      // On an empty slot above the chord: stay just above what is left.
      if (!moved.has(line)) next = Math.min(next, this.slotAt(measure, hand, at));
      const r = lineResolution(this.measure(measure), lines[next]);
      this.moveTo({ measure, hand, line: next, cell: Math.min(r - 1, Math.floor(at * r + EPSILON)) });
      for (const m of touched) if (m !== measure) this.prune(m, hand);
      return;
    }
    const previous = this.previousFrame();
    if (!previous) { this.message = 'nothing to delete'; return; }
    const before = this.startsAt(previous.measure, hand, previous.at);
    if (before.length) {
      const top = before.reduce((a, b) => (b.line > a.line ? b : a));
      const touched = this.clearFrom({ measure: previous.measure, hand, line: top.line, cell: top.cell });
      for (const m of touched) if (m !== this.cursor.measure) this.prune(m, hand);
    }
    // From an empty frame the cursor steps back; on a note it stays with that note.
    if (!starts.length) this.placeCursor(previous.measure, previous.at);
    else if (!before.length) this.message = 'nothing to delete';
  }

  /**
   * `l` or `-` with the cursor on a note: the note lasts one timeframe longer (one more dash, across
   * the barline if it ends there). A note already in the way on that line moves up a line.
   */
  lengthen() {
    this.pendingOctave = false;
    this.pendingWidth = null;
    this.pendingInsert = false;
    const { measure, hand, line } = this.cursor;
    const [at] = this.span();
    const start = this.startsAt(measure, hand, at).find((item) => item.line === line);
    if (!start) { this.message = 'l lengthens the note under the cursor'; return; }
    const last = this.chain(measure, hand, line, start.cell).at(-1)!;
    let m = last.measure;
    let c = last.cell + 1;
    if (c >= this.stream(m, hand).lines[line].cells.length) {
      m++;
      c = 0;
      while (m >= this.project.measures.length) this.project.measures.push(emptyMeasure(this.measure(this.project.measures.length - 1).resolution));
      this.ensureLine(m, hand, line);
    }
    const target = this.stream(m, hand).lines[line];
    const r = lineResolution(this.measure(m), target);
    if (target.cells[c] !== null && !this.shiftUp(m, hand, c / r, line)) { this.message = 'no room to lengthen'; return; }
    target.cells[c] = 'hold';
    this.message = '';
  }

  /** h on a note: one timeframe shorter (its last dash goes), down to one timeframe. */
  shorten() {
    this.pendingOctave = false;
    this.pendingWidth = null;
    this.pendingInsert = false;
    const { measure, hand, line, cell } = this.cursor;
    if (!this.selected()) { this.message = 'h shortens the note under the cursor'; return; }
    const cells = this.chain(measure, hand, line, cell);
    if (cells.length < 2) { this.message = 'shortest: one timeframe'; return; }
    const last = cells.at(-1)!;
    this.stream(last.measure, hand).lines[line].cells[last.cell] = null;
    if (last.measure !== measure) this.prune(last.measure, hand);
    this.message = '';
  }

  /** x: removes the note under the cursor (on a dash, cuts the note it belongs to there). */
  clear() {
    const touched = this.clearFrom(this.cursor);
    for (const m of touched) if (m !== this.cursor.measure) this.prune(m, this.cursor.hand);
  }

  /** `o`: the next digit sets the octave for new notes (o 5 4 = octave 5, then write 4). */
  octavePrefix() {
    this.pendingWidth = null;
    this.pendingOctave = true;
    this.message = 'octave: type 0–8';
  }

  /** j / k: the selected note an octave down or up; at the end of a frame, the octave for new notes. */
  shiftOctave(by: number) {
    this.pendingOctave = false;
    this.pendingWidth = null;
    if (this.selected()) { this.moveNoteOctave(by); return; }
    this.octave = Math.max(MIN_OCTAVE, Math.min(MAX_OCTAVE, this.octave + by));
    this.message = `octave ${this.octave}`;
  }

  /** The selected note an octave down or up, unless that breaks the lines' pitch order (or the keyboard's range). */
  private moveNoteOctave(by: number) {
    const note = this.selected()!;
    const pitch = note.midi + 12 * by;
    const { measure, hand, line, cell } = this.cursor;
    const fits = pitch >= A0 && pitch <= MAX_MIDI && this.chain(measure, hand, line, cell).every((spot) => {
      const { lower, upper } = this.bounds({ measure: spot.measure, hand, line, cell: spot.cell });
      return (lower === undefined || pitch > lower) && (upper === undefined || pitch < upper);
    });
    if (!fits) { this.message = by > 0 ? 'no room to raise: the lines keep pitch order' : 'no room to lower: the lines keep pitch order'; return; }
    note.midi = pitch;
    this.message = `octave ${octaveOfMidi(pitch)}`;
  }

  /** `w`: the next hex digits (as many as the resolution needs) set the width in timeframes. */
  widthPrefix() {
    this.pendingOctave = false;
    this.pendingWidth = '';
    const digits = this.widthDigits();
    this.message = `width: type ${digits} hex digit${digits > 1 ? 's' : ''}`;
  }

  /**
   * h / l: the selected note one timeframe shorter or longer; at the end of a frame, the width
   * for new notes (at least one timeframe; a note can run on past its measure).
   */
  shiftWidth(by: number) {
    this.pendingWidth = null;
    this.pendingOctave = false;
    if (this.selected()) { if (by > 0) this.lengthen(); else this.shorten(); return; }
    const r = this.resolutionOf();
    this.setWidthCells(this.widthCells(r) + by, r);
  }

  private setWidthCells(cells: number, resolution: number) {
    const frames = Math.max(1, Math.min(MAX_WIDTH_MEASURES * resolution, cells));
    this.width = frames / resolution;
    this.message = `width ${frames}/${resolution}`;
  }

  // ── Frames ───────────────────────────────────────────────────────────────

  /** Moves a time past the end of a measure into the measures after it. */
  private offset(measure: number, at: number) {
    while (at >= 1 - EPSILON) { at -= 1; measure++; }
    return { measure, at: Math.max(0, at) };
  }

  /** Lines of a stream with a note (not a dash) starting exactly at `at`. */
  startsAt(measure: number, hand: Hand, at: number) {
    const out: { line: number; cell: number }[] = [];
    this.stream(measure, hand).lines.forEach((line, j) => {
      const r = lineResolution(this.measure(measure), line);
      const c = Math.round(at * r);
      if (Math.abs(c / r - at) > EPSILON) return;
      const cell = line.cells[c];
      if (cell && cell !== 'hold') out.push({ line: j, cell: c });
    });
    return out;
  }

  /** The frame before the cursor's: one cell of its line back, across the barline. */
  private previousFrame() {
    const { measure, hand, line, cell } = this.cursor;
    if (cell > 0) return { measure, at: (cell - 1) / this.resolutionOf() };
    if (measure === 0) return undefined;
    const lines = this.stream(measure - 1, hand).lines;
    const r = lineResolution(this.measure(measure - 1), lines[Math.min(line, lines.length - 1)]);
    return { measure: measure - 1, at: (r - 1) / r };
  }

  /** The line above every line sounding (note or dash) at a moment. */
  private slotAt(measure: number, hand: Hand, at: number) {
    let slot = 0;
    this.stream(measure, hand).lines.forEach((line, j) => {
      const r = lineResolution(this.measure(measure), line);
      if (line.cells[Math.min(r - 1, Math.floor(at * r + EPSILON))] !== null) slot = j + 1;
    });
    return slot;
  }

  /** The cells a note covers: its start and the dashes after it, across barlines. */
  private chain(measure: number, hand: Hand, line: number, cell: number) {
    const out = [{ measure, cell }];
    let m = measure;
    let c = cell + 1;
    for (let guard = 0; guard < 100000; guard++) {
      const cells = this.stream(m, hand).lines[line].cells;
      if (c >= cells.length) {
        if (this.project.measures[m + 1]?.streams[hand].lines[line]?.cells[0] !== 'hold') break;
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
  private compact(measure: number, hand: Hand, at: number, from: number, touched: Set<number>) {
    const moved = new Map<number, number>();
    const lines = this.stream(measure, hand).lines;
    for (let j = from + 1; j < lines.length; j++) {
      const start = this.startsAt(measure, hand, at).find((item) => item.line === j);
      if (!start) continue;
      const cells = this.chain(measure, hand, j, start.cell);
      const free = cells.every(({ measure: m, cell }) => {
        const [lower, upper] = [this.stream(m, hand).lines[j - 1], this.stream(m, hand).lines[j]];
        return lower && lineResolution(this.measure(m), lower) === lineResolution(this.measure(m), upper) && lower.cells[cell] === null;
      });
      if (!free) continue;
      for (const { measure: m, cell } of cells) {
        const stream = this.stream(m, hand).lines;
        stream[j - 1].cells[cell] = stream[j].cells[cell];
        stream[j].cells[cell] = null;
        touched.add(m);
      }
      moved.set(j, j - 1);
    }
    return moved;
  }

  /** Where the note sounding on a line at a cell starts (back over its dashes, across barlines). */
  private headOf(measure: number, hand: Hand, line: number, cell: number) {
    let m = measure;
    let c = cell;
    for (let guard = 0; guard < 100000; guard++) {
      const cells = this.stream(m, hand).lines[line].cells;
      if (cells[c] !== 'hold') return { measure: m, cell: c };
      if (c > 0) { c--; continue; }
      const before = this.project.measures[m - 1]?.streams[hand].lines[line];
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
  private shiftUp(measure: number, hand: Hand, at: number, from: number) {
    const lines = this.stream(measure, hand).lines;
    const log: { measure: number; line: number; cell: number; value: Cell }[] = [];
    const set = (m: number, line: number, cell: number, value: Cell) => {
      const cells = this.stream(m, hand).lines[line].cells;
      log.push({ measure: m, line, cell, value: cells[cell] });
      cells[cell] = value;
    };
    const added: number[] = [];
    for (let j = lines.length - 1; j >= from; j--) {
      const r = lineResolution(this.measure(measure), lines[j]);
      const c = Math.min(r - 1, Math.floor(at * r + EPSILON));
      if (lines[j].cells[c] === null) continue;
      const head = this.headOf(measure, hand, j, c);
      const cells = this.chain(head.measure, hand, j, head.cell);
      for (const { measure: m } of cells) {
        const stream = this.stream(m, hand).lines;
        if (stream.length <= j + 1) { added.push(m); this.ensureLine(m, hand, j + 1); }
      }
      const free = cells.every(({ measure: m, cell }) => {
        const [lower, upper] = [this.stream(m, hand).lines[j], this.stream(m, hand).lines[j + 1]];
        return lineResolution(this.measure(m), lower) === lineResolution(this.measure(m), upper) && upper.cells[cell] === null;
      });
      if (!free) {
        for (const entry of log.reverse()) this.stream(entry.measure, hand).lines[entry.line].cells[entry.cell] = entry.value;
        for (const m of added) this.prune(m, hand);
        return false;
      }
      for (const { measure: m, cell } of cells) {
        set(m, j + 1, cell, this.stream(m, hand).lines[j].cells[cell]);
        set(m, j, cell, null);
      }
    }
    return true;
  }

  private ensureLine(measure: number, hand: Hand, line: number) {
    const lines = this.stream(measure, hand).lines;
    while (lines.length <= line) lines.push(emptyLine(this.measure(measure).resolution));
  }

  /**
   * Puts the cursor at a moment, above every line already sounding there (dashes included),
   * so the next digit stacks on top. Makes measures and a line as needed.
   */
  placeCursor(measure: number, at: number) {
    while (measure >= this.project.measures.length) {
      this.project.measures.push(emptyMeasure(this.measure(this.project.measures.length - 1).resolution));
    }
    this.placeAt(measure, at, this.slotAt(measure, this.cursor.hand, at));
  }

  /**
   * Clears a cell and the dashes after it on its line (across barlines): removes a note, or cuts
   * the note a dash belongs to. Returns the measures it changed.
   */
  private clearFrom(cursor: Cursor) {
    const touched = new Set<number>([cursor.measure]);
    const { hand, line } = cursor;
    let m = cursor.measure;
    let c = cursor.cell;
    let cells = this.stream(m, hand).lines[line].cells;
    if (cells[c] === null) return touched;
    cells[c++] = null;
    for (let guard = 0; guard < 100000; guard++) {
      if (c >= cells.length) {
        const next = this.project.measures[m + 1]?.streams[hand].lines[line];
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
    const { hand, line } = start;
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
        if (m >= this.project.measures.length) this.project.measures.push(emptyMeasure(this.measure(m - 1).resolution));
        this.ensureLine(m, hand, line);
        r = lineResolution(this.measure(m), this.stream(m, hand).lines[line]);
        continue;
      }
      if (offset + c / r >= end - EPSILON) return false;
      const cells = this.stream(m, hand).lines[line].cells;
      // Taken further on: that note (and what sounds above it) moves up a line.
      if (cells[c] !== null && !this.shiftUp(m, hand, c / r, line)) return true;
      cells[c++] = 'hold';
    }
    return false;
  }

  // ── Moving ───────────────────────────────────────────────────────────────

  // Like a text document: frames are its lines and the notes starting in a frame its characters.
  // Left and right go to the previous or next frame; up and down go to the next higher or lower
  // note, then on into the next or previous frame. Dashes only show length: they are skipped.

  /** Where the cursor can stop in a frame, bottom to top: each note starting there, then the slot on top. */
  positions(measure: number, hand: Hand, at: number) {
    const slot = this.slotAt(measure, hand, at);
    return [...this.startsAt(measure, hand, at).map((start) => start.line).filter((line) => line < slot).sort((a, b) => a - b), slot];
  }

  /** The cursor's place among its frame's positions (on a dash: the next position up). */
  private positionIndex() {
    const [at] = this.span();
    const list = this.positions(this.cursor.measure, this.cursor.hand, at);
    const index = list.findIndex((line) => line >= this.cursor.line);
    return { list, index: index < 0 ? list.length - 1 : index };
  }

  /** Puts the cursor on a line at a moment (the slot on top may be a new line). */
  private placeAt(measure: number, at: number, line: number) {
    while (measure >= this.project.measures.length) {
      this.project.measures.push(emptyMeasure(this.measure(this.project.measures.length - 1).resolution));
    }
    const hand = this.cursor.hand;
    const lines = this.stream(measure, hand).lines;
    if (line >= lines.length) {
      const own = lines.at(-1)?.resolution;
      while (lines.length <= line) lines.push(emptyLine(own ?? this.measure(measure).resolution, own));
    }
    const r = lineResolution(this.measure(measure), lines[line]);
    this.moveTo({ measure, hand, line, cell: Math.min(r - 1, Math.floor(at * r + EPSILON)) });
  }

  /** The frame after the cursor's: past the last measure, a new measure. */
  private nextFrame() {
    const target = this.offset(this.cursor.measure, (this.cursor.cell + 1) / this.resolutionOf());
    while (target.measure >= this.project.measures.length) {
      this.project.measures.push(emptyMeasure(this.measure(this.project.measures.length - 1).resolution));
    }
    return target;
  }

  /** Left / right: the previous or next frame, at the same place in it (counted from the bottom). */
  frameStep(by: 1 | -1) {
    const { index } = this.positionIndex();
    const target = by > 0 ? this.nextFrame() : this.previousFrame();
    if (!target) return false;
    const list = this.positions(target.measure, this.cursor.hand, target.at);
    this.placeAt(target.measure, target.at, list[Math.min(index, list.length - 1)]);
    return true;
  }

  /** Up / down (in pitch): the next higher or lower note of the frame, then on into the next or previous frame. */
  nodeStep(by: 1 | -1) {
    const { list, index } = this.positionIndex();
    const [at] = this.span();
    if (index + by >= 0 && index + by < list.length) {
      this.placeAt(this.cursor.measure, at, list[index + by]);
      return true;
    }
    const target = by > 0 ? this.nextFrame() : this.previousFrame();
    if (!target) return false;
    const next = this.positions(target.measure, this.cursor.hand, target.at);
    this.placeAt(target.measure, target.at, by > 0 ? next[0] : next.at(-1)!);
    return true;
  }

  /** Jump to a measure (numbered from 1) and optionally a line of it (from 0). */
  jump(number: number, line?: number) {
    const measure = Math.max(0, Math.min(this.project.measures.length - 1, Math.round(number) - 1));
    const lines = this.stream(measure).lines;
    const target = Math.max(0, Math.min(lines.length - 1, line ?? Math.min(this.cursor.line, lines.length - 1)));
    this.moveTo({ ...this.cursor, measure, line: target, cell: 0 });
  }

  /** Switch between the right and left hand's streams of a dual-stream project. */
  switchStream() {
    if (!this.project.dual) { this.message = 'one stream: t adds the left hand'; return; }
    const hand: Hand = this.cursor.hand === 'right' ? 'left' : 'right';
    const lines = this.stream(this.cursor.measure, hand).lines;
    const line = Math.min(this.cursor.line, lines.length - 1);
    const [at] = this.span();
    const r = lineResolution(this.measure(), lines[line]);
    this.moveTo({ measure: this.cursor.measure, hand, line, cell: Math.min(r - 1, Math.floor(at * r + EPSILON)) });
    this.message = `${hand} hand`;
  }

  /** Add or remove the left hand's stream (only when it is empty). */
  toggleDual() {
    if (!this.project.dual) {
      this.project.dual = true;
      this.message = 'two streams: s switches';
      return;
    }
    const used = this.project.measures.some((measure) => measure.streams.left.lines.some((line) => line.cells.some((cell) => cell !== null)));
    if (used) { this.message = 'the left hand has notes: clear them first'; return; }
    this.project.dual = false;
    if (this.cursor.hand === 'left') this.moveTo({ ...this.cursor, hand: 'right', line: 0, cell: 0 });
    this.message = 'one stream';
  }

  /** Moves the cursor and removes lines it left behind that hold nothing. */
  moveTo(cursor: Cursor) {
    const before = this.cursor;
    this.cursor = cursor;
    this.prune(before.measure, before.hand);
    if (before.measure !== cursor.measure || before.hand !== cursor.hand) this.prune(cursor.measure, cursor.hand);
  }

  prune(measure: number, hand: Hand) {
    const lines = this.project.measures[measure]?.streams[hand].lines;
    if (!lines) return;
    // A dash at the start of a measure continues the same line number of the measure before:
    // an empty line below such a line keeps the numbering, so it stays.
    const next = this.project.measures[measure + 1]?.streams[hand].lines;
    const linked = (k: number) => lines[k]?.cells[0] === 'hold' || next?.[k]?.cells[0] === 'hold';
    for (let j = lines.length - 1; j >= 0 && lines.length > 1; j--) {
      const here = this.cursor.measure === measure && this.cursor.hand === hand;
      if (here && j === this.cursor.line) continue;
      if (lines[j].cells.some((cell) => cell !== null)) continue;
      if (lines.some((_, k) => k > j && linked(k))) continue;
      lines.splice(j, 1);
      if (here && j < this.cursor.line) this.cursor = { ...this.cursor, line: this.cursor.line - 1 };
    }
  }

  // ── Configuring ──────────────────────────────────────────────────────────

  /** A measure's resolution: lines that follow it are re-cut, their notes kept at the nearest cell. */
  setMeasureResolution(resolution: number, index = this.cursor.measure) {
    const r = Math.max(1, Math.round(resolution));
    const measure = this.measure(index);
    const [at] = this.span();
    for (const stream of Object.values(measure.streams)) {
      for (const line of stream.lines) {
        if (line.resolution !== undefined) continue;
        line.cells = place(segments(line, measure.resolution), r);
      }
    }
    measure.resolution = r;
    this.recut(index, at);
    this.message = `measure ${index + 1}: resolution ${r}`;
  }

  /** A line's own resolution (independent of the measure's); setting the measure's value makes it follow the measure again. */
  setLineResolution(resolution: number) {
    const r = Math.max(1, Math.round(resolution));
    const measure = this.measure();
    const line = this.line();
    const [at] = this.span();
    line.cells = place(segments(line, lineResolution(measure, line)), r);
    if (r === measure.resolution) delete line.resolution;
    else line.resolution = r;
    this.recut(this.cursor.measure, at);
    this.message = `line ${this.cursor.line}: resolution ${r}`;
  }

  private recut(index: number, at: number) {
    if (this.cursor.measure !== index) return;
    const r = this.resolutionOf();
    this.cursor = { ...this.cursor, cell: Math.min(r - 1, Math.floor(at * r + EPSILON)) };
  }

  /** The measure frequency (measures per second) from this measure on. */
  setF(f: number) {
    if (!(f > 0)) return;
    this.measure().f = f;
    this.message = `measure ${this.cursor.measure + 1}: f=${f}`;
  }

  /** The f in effect at a measure: its own, or the last one set before it. */
  fAt(index = this.cursor.measure) {
    for (let m = index; m >= 0; m--) if (this.project.measures[m].f !== undefined) return this.project.measures[m].f!;
    return DEFAULT_F;
  }

  addMeasure() {
    const at = this.cursor.measure + 1;
    this.project.measures.splice(at, 0, emptyMeasure(this.measure().resolution));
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
   * The cells after the cursor along its line, as time goes on: across barlines into the
   * same line of the next measures (past the last measure, measures like the last one).
   * `seconds` is how long each cell lasts, from the measure's f and the line's resolution.
   */
  track(count: number): { measure: number; cell: number; resolution: number; seconds: number }[] {
    const out: { measure: number; cell: number; resolution: number; seconds: number }[] = [];
    let { measure, cell } = this.cursor;
    const line = this.cursor.line;
    const last = this.project.measures.length - 1;
    const resolutionAt = (m: number) => {
      const source = this.project.measures[Math.min(m, last)];
      const own = m <= last ? source.streams[this.cursor.hand].lines[line] : undefined;
      return own ? lineResolution(source, own) : (m === this.cursor.measure ? this.resolutionOf() : source.resolution);
    };
    let r = resolutionAt(measure);
    while (out.length < count) {
      if (cell >= r) { measure++; cell = 0; r = resolutionAt(measure); continue; }
      out.push({ measure, cell, resolution: r, seconds: 1 / (this.fAt(Math.min(measure, last)) * r) });
      cell++;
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
    if (notes.length === 1 && this.selected() && !this.pendingInsert) {
      this.octave = octaveOfMidi(notes[0].midi);
      this.replace(notes[0].midi);
      return;
    }
    if (this.pendingInsert && this.selected()) {
      // After i: make room at the cursor, a line for each note starting in its frame, like typing.
      const { measure, hand, line } = this.cursor;
      const [at] = this.span();
      const starting = notes.filter((note) => note.start === 0).length;
      for (let k = 0; k < starting; k++) if (!this.shiftUp(measure, hand, at, line)) break;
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
    const length = Math.max(...notes.map((note) => note.end));
    const track = this.track(length + 1);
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
      for (let k = note.start; k < note.end; k++) {
        const spot = track[k];
        while (spot.measure >= this.project.measures.length) this.project.measures.push(emptyMeasure(this.measure(this.project.measures.length - 1).resolution));
        const measure = this.measure(spot.measure);
        const lines = measure.streams[base.hand].lines;
        while (lines.length <= line) lines.push(emptyLine(spot.resolution, spot.resolution === measure.resolution ? undefined : spot.resolution));
        const cursor = { measure: spot.measure, hand: base.hand, line, cell: spot.cell };
        lines[line].cells[spot.cell] = k === note.start ? { midi: this.fit(note.midi, cursor) } : 'hold';
        if (pending && k - note.start >= (note.confirmed ?? note.end - note.start)) pending.add(cellKey(cursor));
      }
    }
    const after = track[length];
    while (after.measure >= this.project.measures.length) this.project.measures.push(emptyMeasure(this.measure(this.project.measures.length - 1).resolution));
    this.placeCursor(after.measure, after.cell / after.resolution);
    this.message = '';
  }

  /** Escape: forget a half-typed octave, width or insert. */
  cancelPrefix() {
    this.pendingInsert = false;
    this.pendingOctave = false;
    this.pendingWidth = null;
    this.message = '';
  }
}

// ── Song format ───────────────────────────────────────────────────────────

/**
 * The project as a song (version 2): what the sheet shows, playback plays and export saves.
 * With `pending` (cells from writeLive), each note gets `pending`: its first cell not yet confirmed.
 */
export function toSong(project: Project, id = 'editor', pending?: Set<string>): Song {
  const editor = new Editor(project);
  const measures = project.measures.map((measure, m): SongMeasure => {
    const notes: SongNote[] = [];
    const levels: Partial<Record<Hand, number[]>> = {};
    const hands: Hand[] = project.dual ? ['right', 'left'] : ['right'];
    for (const hand of hands) {
      const lines = measure.streams[hand].lines;
      if (lines.some((line) => line.resolution !== undefined)) levels[hand] = lines.map((line) => line.resolution ?? 0);
      lines.forEach((line, level) => {
        line.cells.forEach((cell, i) => {
          if (cell === null || (cell === 'hold' && i > 0)) return;
          let len = 1;
          while (line.cells[i + len] === 'hold') len++;
          const head = cell === 'hold'
            ? m > 0 ? editor.pitchAt(m - 1, hand, level, 1 - EPSILON) : undefined
            : cell.midi;
          if (head === undefined) return;
          let unconfirmed = -1;
          if (pending) for (let k = 0; k < len && unconfirmed < 0; k++) if (pending.has(cellKey({ measure: m, hand, line: level, cell: i + k }))) unconfirmed = k;
          notes.push({ at: i, len, midi: head, ...(unconfirmed >= 0 ? { pending: unconfirmed } : {}), ...(cell === 'hold' ? { tied: true } : {}), ...(hand === 'left' ? { hand: 'left' as const } : {}),
            ...(level ? { level } : {}), ...(cell !== 'hold' && cell.art ? { art: cell.art } : {}) });
        });
      });
    }
    const { graces = [], ...extra } = measure.extra ?? {};
    const out: SongMeasure = {
      number: String(m + 1), resolution: measure.resolution, ...(measure.f !== undefined ? { f: measure.f } : {}),
      ...extra, ...(Object.keys(levels).length ? { levels } : {}), notes: [],
    };
    // In time order, then by pitch.
    const when = (note: SongNote) => note.at / noteResolution(out, note);
    out.notes = [...graces, ...notes].sort((a, b) => when(a) - when(b) || a.midi - b.midi);
    return out;
  });
  return { version: 2, id, title: project.title, composer: '', measures };
}

/**
 * A song as a project. Notes keep their `level` (line) when they have one; otherwise each
 * hand's notes are stacked into lines by pitch, keeping the octave invariant.
 */
export function fromSong(song: Song): Project {
  const dual = song.measures.some((measure) => measure.notes.some((note) => note.hand === 'left' && !note.grace));
  const measures = song.measures.map((source): EditorMeasure => {
    const measure = emptyMeasure(source.resolution, source.f);
    const { number: _n, resolution: _r, f: _f, notes: _notes, levels: _levels, ...rest } = source;
    const graces = source.notes.filter((note) => note.grace);
    if (Object.keys(rest).length || graces.length) measure.extra = { ...rest, ...(graces.length ? { graces } : {}) };
    for (const hand of ['right', 'left'] as Hand[]) {
      const notes = source.notes.filter((note) => !note.grace && (note.hand ?? 'right') === hand);
      const resolutions = source.levels?.[hand] ?? [];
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
      measure.streams[hand].lines = Array.from({ length: count }, (_, level) => {
        const own = resolutions[level] || undefined;
        const r = own ?? source.resolution;
        const items = placed.filter((item) => item.level === level).sort((a, b) => a.start - b.start)
          .map(({ start, end, note }): Segment => ({ start, end, ...(note.tied ? {} : { midi: note.midi }), ...(note.art ? { art: note.art } : {}) }));
        return { ...(own ? { resolution: own } : {}), cells: place(items, r) };
      });
    }
    return measure;
  });
  return { title: song.title, dual, measures: measures.length ? measures : [emptyMeasure(DEFAULT_RESOLUTION, DEFAULT_F)] };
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
