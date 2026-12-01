import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Editor, fromSong, newProject, parseProject, pitchOf, toSong } from '../src/lib/editor/model.ts';
import { Timeline } from '../src/lib/sheet/timeline.ts';

/** Cells of a line as text: digits for notes (octave ignored), - for holds, . for empty. */
const text = (editor: Editor, measure = 0, line = 0, hand: 'right' | 'left' = 'right') =>
  editor.project.measures[measure].streams[hand].lines[line].cells.map((cell) =>
    cell === null ? '.' : cell === 'hold' ? '-' : ((cell.midi - 21) % 12).toString(16)).join('');
const midis = (editor: Editor, measure = 0, line = 0) =>
  editor.project.measures[measure].streams.right.lines[line].cells.map((cell) => (cell && cell !== 'hold' ? cell.midi : null));

test('a new project is one measure of resolution 4 at f=0.5, cursor at its start, in insert mode, octave 4', () => {
  const editor = new Editor(newProject());
  assert.equal(editor.project.measures.length, 1);
  assert.equal(editor.project.measures[0].resolution, 4);
  assert.equal(editor.project.measures[0].f, 0.5);
  assert.deepEqual(editor.cursor, { measure: 0, hand: 'right', line: 0, cell: 0 });
  assert.equal(editor.mode, 'insert');
  assert.equal(editor.octave, 4);
});

test('digits write in the current octave and move on by the resolution; - holds; a full measure makes the next one', () => {
  const editor = new Editor(newProject());
  editor.digit(3);
  editor.hold();
  editor.digit(0xa);
  editor.digit(0xb);
  assert.equal(text(editor), '3-ab');
  assert.equal(midis(editor)[0], pitchOf(4, 3));
  assert.equal(editor.project.measures.length, 2);
  assert.deepEqual(editor.cursor, { measure: 1, hand: 'right', line: 0, cell: 0 });
  // The new measure keeps the resolution.
  assert.equal(editor.project.measures[1].resolution, 4);
});

test('o then a digit sets the octave; j and k step it', () => {
  const editor = new Editor(newProject());
  editor.octavePrefix();
  editor.digit(5);
  editor.digit(4);  // o 5 4: octave 5, write 4
  assert.equal(midis(editor)[0], pitchOf(5, 4));
  assert.equal(editor.octave, 5);
  editor.shiftOctave(-1);
  editor.digit(4);
  assert.equal(midis(editor)[1], pitchOf(4, 4));
  editor.shiftOctave(+1);
  assert.equal(editor.octave, 5);
});

test('writing 4 on a new line above 3, the cursor drops back to the lower line after the stack', () => {
  const editor = new Editor(newProject());
  editor.digit(3);           // cursor moves to cell 1
  editor.step(-1);           // back over the 3
  editor.climb(1);           // a new line above, at the same moment
  assert.deepEqual(editor.cursor, { measure: 0, hand: 'right', line: 1, cell: 0 });
  editor.digit(4);
  assert.equal(text(editor, 0, 1), '4...');
  assert.equal(midis(editor, 0, 1)[0], pitchOf(4, 4)); // 4 is already above 3: same octave
  // Past the 4,3 stack nothing is above the lower line: the cursor drops to it.
  assert.deepEqual(editor.cursor, { measure: 0, hand: 'right', line: 0, cell: 1 });
});

test('a note on a higher line moves up an octave to keep the octave invariant (3 over 3, 2 over 3)', () => {
  const editor = new Editor(newProject());
  editor.digit(3);
  editor.step(-1);
  editor.climb(1);
  editor.digit(3);
  assert.equal(midis(editor, 0, 1)[0], pitchOf(5, 3));
  const other = new Editor(newProject());
  other.digit(3);
  other.step(-1);
  other.climb(1);
  other.digit(2);
  assert.equal(midis(other, 0, 1)[0], pitchOf(5, 2));
  // And a new line below a note goes down instead.
  const below = new Editor(newProject());
  below.octavePrefix(); below.digit(4);
  below.digit(3);
  below.step(-1);
  below.climb(-1);
  assert.equal(below.cursor.line, 0);
  below.octavePrefix(); below.digit(4);
  below.digit(5);
  assert.equal(midis(below, 0, 0)[0], pitchOf(3, 5));
  assert.equal(midis(below, 0, 1)[0], pitchOf(4, 3));
});

test('a held lower line keeps the cursor up: it only drops to an empty line', () => {
  const editor = new Editor(newProject());
  editor.digit(3); editor.hold(); editor.hold(); editor.hold();   // 3--- on line 0
  editor.jump(1);
  editor.climb(1);
  editor.digit(5);
  assert.deepEqual([editor.cursor.line, editor.cursor.cell], [1, 1]);
});

test('lines exist only where they are used: leaving an empty line removes it', () => {
  const editor = new Editor(newProject());
  editor.digit(3);
  editor.step(-1);
  editor.climb(1);
  assert.equal(editor.project.measures[0].streams.right.lines.length, 2);
  editor.climb(-1);
  assert.equal(editor.project.measures[0].streams.right.lines.length, 1);
  // Normal mode never makes lines.
  editor.setMode('normal');
  assert.equal(editor.climb(1), false);
});

test('lines keep independent resolutions: a triplet line over a quarter line stays 3 cells', () => {
  const editor = new Editor(newProject());
  editor.digit(0); editor.digit(1); editor.digit(2); editor.digit(3);
  editor.jump(1);
  editor.climb(1);
  editor.setMode('normal');
  editor.setLineResolution(3);
  editor.setMode('insert');
  assert.equal(editor.project.measures[0].streams.right.lines.length, 2);
  editor.digit(7); editor.digit(8); editor.digit(9);
  assert.equal(text(editor, 0, 1), '789');
  const song = toSong(editor.project);
  assert.deepEqual(song.measures[0].levels, { right: [0, 3] });
  assert.equal(song.measures[0].resolution, 4);
  // Played on time: the triplet's second note at a third of the measure (f=0.5: 2 s a measure).
  const timeline = new Timeline(song);
  const on = timeline.events.filter((event) => event.on).map((event) => Math.round(event.time));
  assert.deepEqual(on, [0, 0, 500, 667, 1000, 1333, 1500]);
});

test('changing a measure resolution keeps notes at the nearest cell', () => {
  const editor = new Editor(newProject());
  editor.digit(1); editor.hold(); editor.digit(2); editor.rest();
  editor.jump(1);
  editor.setMode('normal');
  editor.setMeasureResolution(8);
  assert.equal(text(editor), '1---2-..');
  editor.setMeasureResolution(2);
  assert.equal(text(editor), '12');
});

test('arrow keys stay in the stream; normal mode switches hands; f and measures are configurable', () => {
  const editor = new Editor(newProject());
  editor.setMode('normal');
  editor.switchStream();
  assert.equal(editor.cursor.hand, 'right');
  editor.toggleDual();
  editor.switchStream();
  assert.equal(editor.cursor.hand, 'left');
  editor.setMode('insert');
  editor.digit(0);
  editor.setMode('normal');
  editor.toggleDual();
  assert.equal(editor.project.dual, true); // the left hand has a note
  editor.setF(0.25);
  editor.addMeasure();
  assert.equal(editor.project.measures.length, 2);
  assert.equal(editor.fAt(1), 0.25);
  editor.deleteMeasure();
  assert.equal(editor.project.measures.length, 1);
});

test('a project round-trips through the song format; holds across the barline become ties', () => {
  const editor = new Editor(newProject('Tune'));
  editor.digit(1); editor.digit(2); editor.digit(3); editor.digit(4);
  editor.hold(); editor.digit(5);
  editor.jump(1);
  editor.climb(1);
  editor.digit(9);
  const song = toSong(editor.project);
  assert.equal(song.version, 2);
  assert.deepEqual(song.measures[1].notes.filter((note) => note.tied), [{ at: 0, len: 1, midi: pitchOf(4, 4), tied: true }]);
  const back = parseProject(JSON.stringify(song));
  assert.deepEqual(back, editor.project);
  // Notes without lines are stacked into lines by pitch.
  const stacked = fromSong({ ...song, measures: [{ number: '1', resolution: 2, notes: [{ at: 0, len: 2, midi: 60 }, { at: 0, len: 1, midi: 64 }, { at: 1, len: 1, midi: 50 }] }] });
  // 50 (second half) is lowest; 60, held over it, sits on the line above; 64 above 60.
  assert.deepEqual(stacked.measures[0].streams.right.lines.map((line) => line.cells.map((cell) => (cell && cell !== 'hold' ? cell.midi : cell))),
    [[null, 50], [60, 'hold'], [64, null]]);
});
