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

/** Types into the editor: 0–b write, `.` is Enter (next timeframe), `<` is backspace, spaces are ignored. */
const type = (editor: Editor, keys: string) => {
  for (const key of keys) {
    if (key === '.') editor.next();
    else if (key === '<') editor.backspace();
    else if (key !== ' ') editor.digit(parseInt(key, 16));
  }
};

test('digits stack a chord in one frame, low to high; Enter moves to the next frame', () => {
  const editor = new Editor(newProject());
  type(editor, '3');
  // The cursor waits above the 3, in the same frame.
  assert.deepEqual(editor.cursor, { measure: 0, hand: 'right', line: 1, cell: 0 });
  type(editor, '4');
  assert.deepEqual(editor.cursor, { measure: 0, hand: 'right', line: 2, cell: 0 });
  assert.equal(text(editor, 0, 0), '3...');
  assert.equal(text(editor, 0, 1), '4...');
  // 4 over 3 is already higher; 2 over 4 goes up an octave.
  assert.equal(midis(editor, 0, 1)[0], pitchOf(4, 4));
  type(editor, '2');
  assert.equal(midis(editor, 0, 2)[0], pitchOf(5, 2));
  type(editor, '.');
  assert.deepEqual(editor.cursor, { measure: 0, hand: 'right', line: 0, cell: 1 });
  // The empty line the cursor left above the chord is gone again.
  assert.equal(editor.project.measures[0].streams.right.lines.length, 3);
  type(editor, 'a . b . 0 .');
  assert.equal(text(editor), '3ab0');
  assert.deepEqual(editor.cursor, { measure: 1, hand: 'right', line: 0, cell: 0 });
  assert.equal(editor.project.measures[1].resolution, 4);
});

test('Enter on an empty frame leaves a rest of one width', () => {
  const editor = new Editor(newProject());
  type(editor, '. 5');
  assert.equal(text(editor), '.5..');
});

test('o then a digit sets the octave; j and k step it', () => {
  const editor = new Editor(newProject());
  editor.octavePrefix();
  editor.digit(5);
  editor.digit(4);  // o 5 4: octave 5, write 4
  assert.equal(midis(editor)[0], pitchOf(5, 4));
  assert.equal(editor.octave, 5);
  editor.shiftOctave(-1);
  type(editor, '.4');
  assert.equal(midis(editor)[1], pitchOf(4, 4));
  editor.shiftOctave(+1);
  assert.equal(editor.octave, 5);
});

test('notes last the width: 1/4 of a measure at first; h and l step it by a timeframe', () => {
  const editor = new Editor(newProject());
  assert.equal(editor.width, 1 / 4);
  editor.shiftWidth(1);
  assert.equal(editor.widthCells(), 2);
  // A half note: the dash is only its length; Enter still goes one timeframe on, above the dash.
  type(editor, '3 .');
  assert.equal(text(editor), '3-..');
  assert.deepEqual([editor.cursor.line, editor.cursor.cell], [1, 1]);
  type(editor, '.');
  assert.deepEqual([editor.cursor.line, editor.cursor.cell], [0, 2]);
  editor.shiftWidth(-1);
  editor.shiftWidth(-1);  // never below one timeframe
  assert.equal(editor.widthCells(), 1);
  for (let i = 0; i < 10; i++) editor.shiftWidth(1);  // at most a measure
  assert.equal(editor.widthCells(), 4);
});

test('w takes as many hex digits as the resolution needs; 0 is a whole measure', () => {
  const editor = new Editor(newProject());
  assert.equal(editor.widthDigits(4), 1);
  assert.equal(editor.widthDigits(16), 1);
  assert.equal(editor.widthDigits(17), 2);
  editor.widthPrefix();
  editor.digit(3);
  assert.equal(editor.widthCells(), 3);
  assert.equal(editor.pendingWidth, null);
  editor.widthPrefix();
  editor.digit(0);
  assert.equal(editor.width, 1);
  editor.setMode('normal');
  editor.setMeasureResolution(32);
  editor.setMode('insert');
  editor.widthPrefix();
  editor.digit(1);
  assert.equal(editor.pendingWidth, '1');  // waiting for the second digit
  editor.digit(0xa);
  assert.equal(editor.widthCells(32), 26);
  assert.equal(editor.width, 26 / 32);
});

test('a long note holds across the barline; a note above it starts one width on', () => {
  const editor = new Editor(newProject());
  type(editor, '. . .');                  // three quarter rests
  editor.widthPrefix(); editor.digit(0);  // a whole measure
  type(editor, '0');
  assert.equal(text(editor, 0), '...0');
  assert.equal(text(editor, 1), '---.');
  // Back to quarters: Enter goes one quarter on, where the 0 is still held; 5 stacks above it.
  editor.shiftWidth(-3);
  type(editor, '.');
  assert.deepEqual(editor.cursor, { measure: 1, hand: 'right', line: 1, cell: 0 });
  type(editor, '5');
  assert.equal(text(editor, 1, 1), '5...');
});

test('a whole-measure bass under quarter notes: Enter steps one timeframe', () => {
  const editor = new Editor(newProject());
  editor.widthPrefix(); editor.digit(0);
  type(editor, '0');      // a whole-measure bass
  editor.shiftWidth(-3);  // quarters
  type(editor, '7 .');
  assert.deepEqual([editor.cursor.measure, editor.cursor.cell, editor.cursor.line], [0, 1, 1]);
  type(editor, '8 . 9 .');
  assert.equal(text(editor, 0, 0), '0---');
  assert.equal(text(editor, 0, 1), '789.');
});

test('backspace deletes the note before the cursor: above 3 4 the 4, on the 4 the 3 (the 4 moves down)', () => {
  const editor = new Editor(newProject());
  type(editor, '3 4');
  editor.climb(-1);  // onto the 4
  assert.equal(editor.cursor.line, 1);
  type(editor, '<');
  assert.equal(text(editor, 0, 0), '4...');
  assert.equal(midis(editor, 0, 0)[0], pitchOf(4, 4));
  assert.equal(editor.project.measures[0].streams.right.lines.length, 1);
  assert.deepEqual([editor.cursor.line, editor.cursor.cell], [0, 0]);  // still on the 4
  type(editor, '<');
  assert.equal(editor.message, 'nothing to delete');
  const above = new Editor(newProject());
  type(above, '3 4 <');
  assert.equal(text(above, 0, 0), '3...');
  assert.deepEqual([above.cursor.line, above.cursor.cell], [1, 0]);
});

test('the moved note keeps its length', () => {
  const editor = new Editor(newProject());
  type(editor, '3');
  editor.shiftWidth(2);
  type(editor, '4');
  editor.climb(-1);
  type(editor, '<');
  assert.equal(text(editor, 0, 0), '4--.');
});

test('backspace on an empty frame goes back into the previous one and deletes its top note', () => {
  const editor = new Editor(newProject());
  type(editor, '3 4 . <');
  assert.equal(text(editor, 0, 0), '3...');
  assert.equal(editor.project.measures[0].streams.right.lines.length, 2);
  assert.deepEqual([editor.cursor.line, editor.cursor.cell], [1, 0]);
  type(editor, '<');
  assert.equal(text(editor, 0, 0), '....');
  // On a note with nothing below it, the previous frame's top note goes and the cursor stays.
  const on = new Editor(newProject());
  type(on, '3 . 5');
  on.climb(-1);
  type(on, '<');
  assert.equal(text(on), '.5..');
  assert.deepEqual([on.cursor.line, on.cursor.cell], [0, 1]);
});

test('backspace removes a note held across the barline whole', () => {
  const editor = new Editor(newProject());
  type(editor, '. . .');
  editor.widthPrefix(); editor.digit(0);
  type(editor, '7');
  assert.equal(text(editor, 1), '---.');
  type(editor, '. <');  // one measure on (its frame is only dashes), then delete: the whole 7 goes
  assert.equal(text(editor, 0), '....');
  assert.equal(text(editor, 1), '....');
  assert.deepEqual([editor.cursor.measure, editor.cursor.cell], [0, 3]);
});

test('the keyboard writes in its own octave and stacks the same way', () => {
  const editor = new Editor(newProject());
  editor.writeKey(pitchOf(2, 7));
  editor.writeKey(pitchOf(3, 0));
  assert.equal(editor.octave, 3);
  assert.equal(midis(editor, 0, 0)[0], pitchOf(2, 7));
  assert.equal(midis(editor, 0, 1)[0], pitchOf(3, 0));
});

test('lines exist only where they are used: leaving an empty line removes it', () => {
  const editor = new Editor(newProject());
  type(editor, '3');
  assert.equal(editor.project.measures[0].streams.right.lines.length, 2);
  editor.climb(-1);
  assert.equal(editor.project.measures[0].streams.right.lines.length, 1);
  // Normal mode never makes lines.
  editor.setMode('normal');
  assert.equal(editor.climb(1), false);
});

test('lines keep independent resolutions: a triplet line over a quarter line stays 3 cells', () => {
  const editor = new Editor(newProject());
  type(editor, '0.1.2.3.');
  editor.jump(1);
  editor.climb(1);
  editor.setMode('normal');
  editor.setLineResolution(3);
  editor.setMode('insert');
  assert.equal(editor.project.measures[0].streams.right.lines.length, 2);
  type(editor, '7.8.9.');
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
  editor.shiftWidth(1);
  type(editor, '1..');
  editor.shiftWidth(-1);
  type(editor, '2.');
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
  type(editor, '1.2.3.');
  editor.shiftWidth(1);
  type(editor, '4.');
  editor.shiftWidth(-1);
  type(editor, '5');
  editor.jump(1);
  editor.climb(1);
  editor.digit(9);
  editor.next();  // off the empty line waiting above the 9 (lines exist only where used)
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
