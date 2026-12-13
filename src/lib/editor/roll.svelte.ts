import { editorConfig } from '../../../editor.config';
import { isBoolean, isNumber, readPref, writePref } from '../preferences';
import { MAX_OCTAVE, MIN_OCTAVE } from '@legitminh/nha.code.editor';
import type { Project } from './project.svelte';

const { snaps, defaultSnap, zoom: zooms } = editorConfig.pianoRoll;
const clampZoom = (value: number) => Math.min(zooms.max, Math.max(zooms.min, value));

/** The piano roll's own state, shared by its tools and its drawing. Notes and selection are the engine's. */
export class RollState {
  /** The grid: lines to a measure. */
  grid = $state(readPref('editor:roll-snap', defaultSnap, (value): value is number => snaps.includes(value as number)));
  /** Whether the mouse and the keys put notes on the grid. */
  quantized = $state(readPref('editor:roll-quantize', true, isBoolean));
  /** The grid notes are put on now; 0 is none. */
  get snap() { return this.quantized ? this.grid : 0; }
  /** A measure's width in min-box units. */
  zoom = $state(clampZoom(readPref('editor:roll-zoom', zooms.initial, isNumber)));
  /** The cursor, in measures from the beginning: where typed notes and copies go and playing starts. */
  at = $state(0);
  /** The note typed last: the view goes to it. */
  typed = $state.raw<{ midi: number }>();

  constructor(private project: Project) {}

  /** Picks the grid, and quantizes to it. */
  setGrid(value: number) { this.grid = value; writePref('editor:roll-snap', value); this.setQuantized(true); }
  setQuantized(value: boolean) { this.quantized = value; writePref('editor:roll-quantize', value); }
  zoomBy(steps: number) { this.zoom = clampZoom(this.zoom * zooms.step ** steps); writePref('editor:roll-zoom', this.zoom); }

  /** Puts the cursor on the grid line nearest to a position. The nha.code cursor goes along. */
  goto(position: number) {
    const { starts } = this.project.editor.measures();
    const inside = Math.min(Math.max(0, position), starts.at(-1)!);
    const start = starts.findLast((s) => s <= inside + 1e-9) ?? 0;
    this.place(this.snap ? start + Math.round((inside - start) * this.snap) / this.snap : inside);
  }
  /** Puts the cursor exactly at a position. */
  private place(position: number) {
    const end = this.project.editor.measures().starts.at(-1)!;
    this.at = Math.min(Math.max(0, position), end);
    this.project.run(() => this.project.editor.goto(Math.min(this.at, end - 1e-6)));
  }

  // ── Typing, at the cursor: digits stack a chord, Enter steps on, backspace takes back ──
  /** Writes a digit in the octave and duration of new notes; returns its pitch. */
  type(digit: number) {
    let pitch: number | undefined;
    this.project.run(() => { pitch = this.project.editor.roll.type(digit, this.at); });
    if (pitch !== undefined) this.typed = { midi: pitch };
    return pitch;
  }
  /** One step of the duration on (1 over its denominator), into a new measure past the last. */
  next() {
    const { editor } = this.project;
    const to = this.at + 1 / editor.duration.den;
    if (to > editor.measures().starts.at(-1)! + 1e-9) {
      this.place(Infinity);
      this.project.run(() => editor.addMeasure());
    }
    this.deselect();
    this.place(to);
  }
  backspace() {
    if (this.selected) { this.delete(); return; }
    let to = this.at;
    this.project.run(() => { to = this.project.editor.roll.backspace(this.at); });
    this.place(to);
  }
  deselect() { if (this.selected) this.project.run(() => this.project.editor.roll.select([])); }

  /** The octave and duration of notes to come, whatever is selected. */
  setOctave(value: number) { this.project.run(() => { this.project.editor.octave = value; }); }
  setDuration(num: number, den: number) { this.project.run(() => { this.project.editor.duration = { num, den }; }); }
  /** The measure and place the cursor is at. */
  get spot() {
    const { starts } = this.project.editor.measures();
    const measure = Math.max(0, Math.min(starts.length - 2, starts.findLastIndex((s) => s <= this.at + 1e-9)));
    return { measure, at: Math.max(0, this.at - starts[measure]) };
  }

  // ── Commands on the selection, or, with nothing selected, on the cursor and what is written next ──
  private get selected() { return this.project.editor.roll.selection.length > 0; }
  private get step() { return 1 / (this.snap || 64); }
  /** Left and right. */
  shift(by: number) {
    if (this.selected) this.project.run(() => this.project.editor.roll.move({ by: by * this.step, snap: this.snap }));
    else this.goto(this.at + by * this.step);
  }
  /** Up and down, in semitones. */
  transpose(by: number) {
    if (this.selected) this.project.run(() => this.project.editor.roll.move({ pitch: by, snap: 0 }));
  }
  octave(by: number) {
    if (this.selected) this.transpose(12 * by);
    else this.setOctave(Math.min(MAX_OCTAVE, Math.max(MIN_OCTAVE, this.project.editor.octave + by)));
  }
  stretch(by: number) {
    const { editor } = this.project;
    if (this.selected) { this.project.run(() => editor.roll.resize({ by: by * this.step, snap: this.snap })); return; }
    const { num, den } = editor.duration;
    this.setDuration(Math.min(16 * den, Math.max(1, num + by)), den);
  }
  delete() { this.project.run(() => this.project.editor.roll.delete()); }
  selectAll() {
    this.project.run(() => {
      const { editor } = this.project;
      const { stream } = editor.cursor;
      editor.roll.select(editor.roll.view(0, editor.state.length).filter((note) => !note.grace && note.stream === stream).map((note) => note.id));
    });
  }
  copy(cut = false) {
    this.project.run(() => {
      const { roll } = this.project.editor;
      const count = cut ? roll.cut() : roll.copy();
      this.project.editor.message = count ? `${cut ? 'cut' : 'copied'} ${count} ${count === 1 ? 'note' : 'notes'}` : 'nothing is selected';
    });
  }
  paste() { this.project.run(() => { this.project.editor.roll.paste(this.at, this.snap, this.project.editor.cursor.stream); }); }
  quantize(ends: boolean) { this.project.run(() => this.project.editor.roll.quantize(this.grid, ends)); }
  velocity(value?: number) { this.project.run(() => this.project.editor.roll.velocity(value)); }
  toStream() { this.project.run(() => this.project.editor.roll.setStream(this.project.editor.cursor.stream)); }
}
