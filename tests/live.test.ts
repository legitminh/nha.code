import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LiveEngine, cellClock } from '../src/lib/editor/live.ts';
import { Editor, cellKey, newProject, pitchOf, toSong } from '../src/lib/editor/model.ts';

test('holding 0 and b for 2.75 cells: two confirmed cells, one unconfirmed, head at 2.75; release writes three', () => {
  const engine = new LiveEngine();          // one cell a second
  const [zero, b] = [pitchOf(5, 0), pitchOf(5, 0xb)];
  engine.push({ midi: zero, on: true, time: 10 });
  engine.push({ midi: b, on: true, time: 10.02 });
  const held = engine.guess(12.75);
  assert.equal(held.head, 2.75);
  assert.deepEqual(held.notes.map((n) => [n.midi, n.start, n.end, n.confirmed, n.held]), [[zero, 0, 3, 2, true], [b, 0, 3, 2, true]]);
  // Before the first cell passes, nothing is confirmed, and a note is at least one cell.
  assert.deepEqual(engine.guess(10.3).notes.map((n) => [n.end, n.confirmed]), [[1, 0], [1, 0]]);
  assert.equal(engine.push({ midi: zero, on: false, time: 12.7 }), undefined); // b is still down
  const final = engine.push({ midi: b, on: false, time: 12.75 })!;
  assert.deepEqual(final.map((n) => [n.start, n.end, n.confirmed, n.held]), [[0, 3, 3, false], [0, 3, 3, false]]);
  assert.equal(engine.active, false);
});

test('a legato melody in one session: later keys start at the nearest cell; cells of different lengths follow the clock', () => {
  // Cells of 0.5 s, then (a faster measure) 0.25 s from cell 4 on.
  const engine = new LiveEngine(cellClock((i) => (i < 4 ? .5 : .25)));
  engine.push({ midi: 60, on: true, time: 0 });
  engine.push({ midi: 62, on: true, time: 1.05 });    // 2.1: starts at cell 2 (60 is still down: one session)
  engine.push({ midi: 60, on: false, time: 1.1 });    // 2.2 cells: 2
  const final = engine.push({ midi: 62, on: false, time: 2.3 })!; // 4 + 0.3/0.25 = 5.2: ends at 5
  assert.deepEqual(final.map((n) => [n.midi, n.start, n.end]), [[60, 0, 2], [62, 2, 5]]);
});

test('live notes write onto stacked lines from the cursor, across the barline, and move the cursor', () => {
  const editor = new Editor(newProject());
  editor.digit(1); editor.next(); editor.digit(1); editor.next(); // cursor at cell 2 of measure 1
  const pending = new Set<string>();
  editor.writeLive([{ midi: pitchOf(5, 0), start: 0, end: 3, confirmed: 2 }, { midi: pitchOf(5, 0xb), start: 0, end: 3, confirmed: 2 }], pending);
  const lines = (m: number) => editor.project.measures[m].streams.right.lines.map((line) => line.cells.map((cell) =>
    cell === null ? '.' : cell === 'hold' ? '-' : ((cell.midi - 21) % 12).toString(16)).join(''));
  assert.deepEqual(lines(0), ['110-', '..b-']);
  assert.deepEqual(lines(1), ['-...', '-...']);
  assert.deepEqual(editor.cursor, { measure: 1, stream: 'right', line: 0, cell: 1 });
  // The third cell (measure 2, cell 0) is not confirmed: the preview draws it half opaque.
  assert.deepEqual([...pending].sort(), [cellKey({ measure: 1, stream: 'right', line: 0, cell: 0 }), cellKey({ measure: 1, stream: 'right', line: 1, cell: 0 })]);
  const song = toSong(editor.project, 'x', pending);
  assert.deepEqual(song.measures[1].notes.map((n) => [n.tied, n.pending]), [[true, 0], [true, 0]]);
  assert.ok(song.measures[0].notes.every((n) => n.pending === undefined));
  // Octave 5's 0 and b are kept as played (b above 0).
  assert.deepEqual(song.measures[0].notes.filter((n) => n.at === 2).map((n) => n.midi), [pitchOf(5, 0), pitchOf(5, 0xb)]);
});

test('a single played key on a selected note replaces it; a key after i inserts; a chord is written from the cursor', () => {
  const editor = new Editor(newProject());
  editor.setDuration(2, 4);
  editor.digit(3);
  editor.nodeStep(-1);  // on the 3 (two cells long)
  const cells = () => editor.project.measures[0].streams.right.lines.map((line) => line.cells.map((cell) => (cell && cell !== 'hold' ? cell.midi : cell)));
  editor.writePlayed([{ midi: pitchOf(5, 7), start: 0, end: 1 }]);
  assert.deepEqual(cells(), [[pitchOf(5, 7), null]]);  // a half note: the measure has 2 cells
  assert.deepEqual([editor.cursor.line, editor.cursor.cell, editor.octave], [0, 0, 5]);
  // i then a key: a new note at the cursor instead.
  editor.insertPrefix();
  editor.writePlayed([{ midi: pitchOf(4, 0), start: 0, end: 1 }]);
  assert.equal(editor.pendingInsert, false);
  assert.equal(cells()[0][0], pitchOf(4, 0));
  assert.equal(cells()[1][0], pitchOf(5, 7));
  // A chord is written from the cursor (onto its line and up), not a replacement.
  const chord = new Editor(newProject());
  chord.digit(3);
  chord.nodeStep(-1);
  chord.writePlayed([{ midi: pitchOf(4, 5), start: 0, end: 1 }, { midi: pitchOf(4, 9), start: 0, end: 1 }]);
  const heads = chord.project.measures[0].streams.right.lines.map((line) => line.cells[0]).map((cell) => (cell && cell !== 'hold' ? cell.midi : cell));
  assert.deepEqual(heads.slice(0, 2), [pitchOf(4, 5), pitchOf(4, 9)]);
});
