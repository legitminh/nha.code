import { editorConfig } from '../../../editor.config';
import { isNumber, readPref, writePref } from '../preferences';
import type { Project } from './project.svelte';

const { snaps, defaultSnap, zoom: zooms } = editorConfig.pianoRoll;
const clampZoom = (value: number) => Math.min(zooms.max, Math.max(zooms.min, value));

/** The piano roll's own state, shared by its tools and its drawing. Notes and selection are the engine's. */
export class RollState {
  /** Grid lines to a measure notes are put on; 0 is no grid. */
  snap = $state(readPref('editor:roll-snap', defaultSnap, (value): value is number => snaps.includes(value as number)));
  /** A measure's width in min-box units. */
  zoom = $state(clampZoom(readPref('editor:roll-zoom', zooms.initial, isNumber)));
  /** The cursor, in measures from the beginning: where playing starts and copies go. */
  at = $state(0);

  constructor(private project: Project) {}

  setSnap(value: number) { this.snap = value; writePref('editor:roll-snap', value); }
  zoomBy(steps: number) { this.zoom = clampZoom(this.zoom * zooms.step ** steps); writePref('editor:roll-zoom', this.zoom); }

  /** Puts the cursor on the grid line nearest to a position. The nha.code cursor goes along. */
  goto(position: number) {
    const { starts } = this.project.editor.measures();
    const inside = Math.min(Math.max(0, position), starts.at(-1)!);
    const start = starts.findLast((s) => s <= inside + 1e-9) ?? 0;
    const at = this.snap ? start + Math.round((inside - start) * this.snap) / this.snap : inside;
    this.project.run(() => this.project.editor.goto(Math.min(at, starts.at(-1)! - 1e-6)));
    this.at = at;
  }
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
    else this.project.run(() => this.project.editor.shiftOctave(by));
  }
  stretch(by: number) {
    this.project.run(() => {
      const { editor } = this.project;
      if (this.selected) editor.roll.resize({ by: by * this.step, snap: this.snap });
      else editor.shiftWidth(by);
    });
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
  quantize(ends: boolean) { this.project.run(() => this.project.editor.roll.quantize(this.snap || 64, ends)); }
  velocity(value?: number) { this.project.run(() => this.project.editor.roll.velocity(value)); }
  toStream() { this.project.run(() => this.project.editor.roll.setStream(this.project.editor.cursor.stream)); }
}
