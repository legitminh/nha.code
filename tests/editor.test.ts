import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Editor, fromSong, newProject, parseProject, pitchOf, toSong } from '../src/lib/editor/model.ts';
import { Timeline } from '../src/lib/sheet/timeline.ts';
import { layoutSystems } from '../src/lib/sheet/layout.ts';
import { flattenStreams } from '../src/lib/sheet/types.ts';

/**
 * Cells of a line as text: digits for notes (octave ignored), - for holds, . for empty. A measure
 * takes the grid its notes need (1 cell for an empty one); the text shows at least 4 cells (a
 * multiple of its own), so quarters read the same in every measure.
 */
const text = (editor: Editor, measure = 0, line = 0, hand = 'right') => {
  const cells = editor.project.measures[measure].streams[hand].lines[line].cells;
  const k = Math.max(1, (cells.length * 4 / gcdOf(cells.length, 4)) / cells.length);
  return cells.map((cell) => (cell === null ? '.' : cell === 'hold' ? '-' : ((cell.midi - 21) % 12).toString(16)) + (cell === null ? '.' : '-').repeat(k - 1)).join('');
};
const gcdOf = (a: number, b: number): number => (b ? gcdOf(b, a % b) : a);
const midis = (editor: Editor, measure = 0, line = 0) =>
  editor.project.measures[measure].streams.right.lines[line].cells.map((cell) => (cell && cell !== 'hold' ? cell.midi : null));

test('a new project is one measure of resolution 4 at f=0.5, cursor at its start, octave 4', () => {
  const editor = new Editor(newProject());
  assert.equal(editor.project.measures.length, 1);
  assert.equal(editor.project.measures[0].resolution, 4);
  assert.equal(editor.project.measures[0].f, 0.5);
  assert.deepEqual(editor.cursor, { measure: 0, stream: 'right', line: 0, cell: 0 });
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
  assert.deepEqual(editor.cursor, { measure: 0, stream: 'right', line: 1, cell: 0 });
  type(editor, '4');
  assert.deepEqual(editor.cursor, { measure: 0, stream: 'right', line: 2, cell: 0 });
  assert.equal(text(editor, 0, 0), '3...');
  assert.equal(text(editor, 0, 1), '4...');
  // 4 over 3 is already higher; 2 keeps its octave and goes where its pitch belongs: below the 3.
  assert.equal(midis(editor, 0, 1)[0], pitchOf(4, 4));
  type(editor, '2');
  assert.deepEqual([0, 1, 2].map((line) => midis(editor, 0, line)[0]), [pitchOf(4, 2), pitchOf(4, 3), pitchOf(4, 4)]);
  assert.equal(editor.cursor.line, 1);  // just after the new note
  type(editor, '.');
  assert.deepEqual(editor.cursor, { measure: 0, stream: 'right', line: 0, cell: 1 });
  // The empty line the cursor left above the chord is gone again.
  assert.equal(editor.project.measures[0].streams.right.lines.length, 3);
  type(editor, 'a . b . 0 .');
  assert.equal(text(editor), '2ab0');
  assert.deepEqual(editor.cursor, { measure: 1, stream: 'right', line: 0, cell: 0 });
  assert.equal(editor.project.measures[1].resolution, 1);  // empty, the cursor at its start: one cell
});

test('a typed note at the end of a frame keeps the octave and goes where its pitch belongs', () => {
  const editor = new Editor(newProject());
  type(editor, '8');                 // octave 4
  editor.setOctave(2);
  type(editor, '7');                 // 7 of octave 2: below the 8, not raised over it
  assert.deepEqual([0, 1].map((line) => midis(editor, 0, line)[0]), [pitchOf(2, 7), pitchOf(4, 8)]);
  assert.equal(editor.octave, 2);
  editor.setOctave(8);
  assert.match(editor.message, /octaves go from 0 to 7/);
  assert.equal(editor.octave, 2);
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

test('notes last the duration: 1/4 of a measure at first; h and l step its numerator', () => {
  const editor = new Editor(newProject());
  assert.deepEqual(editor.duration, { num: 1, den: 4 });
  editor.setDuration(2, 4);
  assert.deepEqual(editor.duration, { num: 2, den: 4 });  // kept as written
  assert.equal(editor.widthCells(4), 2);
  // A half note: Enter goes one step on, 1 over the denominator (a quarter), onto its dash.
  type(editor, '3 .');
  assert.equal(text(editor), '3-..');
  assert.deepEqual([editor.cursor.line, editor.cursor.cell], [1, 1]);
  editor.shiftWidth(1);  // l: longer
  assert.deepEqual(editor.duration, { num: 3, den: 4 });
  editor.shiftWidth(-1); editor.shiftWidth(-1);  // h: shorter
  assert.deepEqual(editor.duration, { num: 1, den: 4 });
  editor.shiftWidth(-1);
  assert.deepEqual(editor.duration, { num: 1, den: 4 });
  assert.match(editor.message, /shortest/);
});

test('a duration is a fraction of measures; each measure takes the grid its notes need', () => {
  const editor = new Editor(newProject());
  const measure = () => editor.project.measures[0];
  editor.setDuration(3, 4);
  assert.equal(editor.widthCells(4), 3);
  editor.setDuration(2, 2);
  assert.deepEqual(editor.duration, { num: 2, den: 2 });  // kept as written
  // Triplets: Enter steps a third; the measure has 3 cells.
  editor.setDuration(1, 3);
  type(editor, '3 . 4 . 5');
  assert.equal(measure().resolution, 3);
  assert.equal(text(editor), '3---4---5---');
  // A quarter over them: 12, every line on that grid.
  editor.placeCursor(0, 0);  // above the 3
  editor.setDuration(1, 4);
  type(editor, '7');
  assert.equal(measure().resolution, 12);
  assert.equal(text(editor, 0, 1), '7--.........');
  assert.ok(measure().streams.right.lines.every((line) => line.resolution === undefined && line.cells.length === 12));
  // Without its notes the measure goes back to one cell (the cursor at its start).
  const once = new Editor(newProject());
  once.setDuration(1, 3);
  type(once, '3');
  assert.equal(once.project.measures[0].resolution, 3);
  type(once, '<');
  assert.equal(once.project.measures[0].resolution, 1);
  editor.setDuration(1, 97);
  assert.match(editor.message, /up to 96/);
  editor.setDuration(17, 1);
  assert.match(editor.message, /at most 16/);
});

test('a long note holds across the barline; a note above it starts one width on', () => {
  const editor = new Editor(newProject());
  type(editor, '. . .');                  // three quarter rests
  editor.setDuration(1, 1);  // a whole measure
  type(editor, '0');
  assert.equal(text(editor, 0), '...0');
  assert.equal(text(editor, 1), '---.');
  // Back to quarters: Enter goes one quarter on, where the 0 is still held; 5 stacks above it.
  editor.setDuration(1, 4);
  type(editor, '.');
  assert.deepEqual(editor.cursor, { measure: 1, stream: 'right', line: 1, cell: 0 });
  type(editor, '5');
  assert.equal(text(editor, 1, 1), '5...');
});

test('a whole-measure bass under quarter notes: Enter steps one timeframe', () => {
  const editor = new Editor(newProject());
  editor.setDuration(1, 1);
  type(editor, '0');      // a whole-measure bass
  editor.setDuration(1, 4);  // quarters
  type(editor, '7 .');
  assert.deepEqual([editor.cursor.measure, editor.cursor.cell, editor.cursor.line], [0, 1, 1]);
  type(editor, '8 . 9 .');
  assert.equal(text(editor, 0, 0), '0---');
  assert.equal(text(editor, 0, 1), '789.');
});

test('backspace deletes the note before the cursor: above 3 4 the 4, on the 4 the 3 (the 4 moves down)', () => {
  const editor = new Editor(newProject());
  type(editor, '3 4');
  editor.nodeStep(-1);  // down onto the 4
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
  editor.setDuration(3, 4);
  type(editor, '4');
  editor.nodeStep(-1);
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
  on.nodeStep(-1);
  type(on, '<');
  assert.equal(text(on), '.5..');
  assert.deepEqual([on.cursor.line, on.cursor.cell], [0, 1]);
});

test('backspace removes a note held across the barline whole', () => {
  const editor = new Editor(newProject());
  type(editor, '. . .');
  editor.setDuration(1, 1);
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

test('a note runs on past its measure: l goes beyond a measure, and a taken line moves up instead of cutting it', () => {
  const editor = new Editor(newProject());
  type(editor, '. .');
  editor.setDuration(6, 4);
  assert.equal(editor.widthCells(4), 6);
  type(editor, '3');
  assert.equal(text(editor, 0), '..3-');
  assert.equal(text(editor, 1), '----');
  // A 5 already further along line 0 moves up to line 1 rather than shorten the new note.
  const blocked = new Editor(newProject());
  type(blocked, '. . 5');
  blocked.frameStep(-1); blocked.frameStep(-1);  // back to frame 0, line 0
  assert.deepEqual([blocked.cursor.line, blocked.cursor.cell], [0, 0]);
  blocked.setDuration(1, 1);
  type(blocked, '3');
  assert.equal(text(blocked, 0, 0), '3---');
  assert.equal(text(blocked, 0, 1), '..5.');
  assert.equal(blocked.message, '');
});

test('typing on a note replaces it, in its own octave and length; i then a key inserts below it', () => {
  const editor = new Editor(newProject());
  editor.setDuration(2, 4);
  type(editor, '3 7');
  editor.setDuration(1, 4);
  editor.nodeStep(-1); editor.nodeStep(-1);  // on the 3
  editor.octavePrefix(); editor.digit(2);    // the octave for new notes; the 3 keeps its own
  type(editor, '5');
  assert.deepEqual([0, 1].map((line) => midis(editor, 0, line)[0]), [pitchOf(4, 5), pitchOf(4, 7)]);
  assert.equal(text(editor, 0, 0), '5-..');  // its length too
  assert.equal(editor.cursor.line, 0);       // the cursor stays on it
  // i then a key: a new note below the selected one; the notes above move up.
  editor.insertPrefix();
  assert.equal(editor.pendingInsert, true);
  editor.octavePrefix(); editor.digit(4);
  type(editor, '1');
  assert.equal(editor.pendingInsert, false);
  assert.deepEqual([0, 1, 2].map((line) => midis(editor, 0, line)[0]), [pitchOf(4, 1), pitchOf(4, 5), pitchOf(4, 7)]);
  // The cursor stays just after the new note: on the 5.
  assert.equal(editor.cursor.line, 1);
  // A piano key replaces the selected note too.
  editor.writeKey(pitchOf(4, 6));
  assert.equal(midis(editor, 0, 1)[0], pitchOf(4, 6));
});

test('j and k move the selected note by an octave, keeping pitch order; at the end of a frame they set the octave', () => {
  const editor = new Editor(newProject());
  type(editor, '3 7');
  assert.equal(editor.cursor.line, 2);       // the end of the frame
  editor.shiftOctave(-1);                    // the octave for new notes; the cursor stays
  assert.deepEqual([editor.octave, editor.cursor.line], [3, 2]);
  editor.shiftOctave(1);
  editor.nodeStep(-1);                       // on the 7
  editor.shiftOctave(1);
  assert.equal(midis(editor, 0, 1)[0], pitchOf(5, 7));
  assert.equal(editor.octave, 4);            // new notes keep their octave
  editor.shiftOctave(-1);
  editor.shiftOctave(-1);                    // 7 of octave 3 would sound below the 3: refused
  assert.equal(midis(editor, 0, 1)[0], pitchOf(4, 7));
  assert.match(editor.message, /no room to lower/);
  // A piano key at the end of a frame goes where its pitch belongs.
  editor.nodeStep(1);
  editor.writeKey(pitchOf(4, 5));
  assert.deepEqual([0, 1, 2].map((line) => midis(editor, 0, line)[0]), [pitchOf(4, 3), pitchOf(4, 5), pitchOf(4, 7)]);
});

test('h and l step the numerator of the selected note, counted in the default denominator; the measure follows its grid', () => {
  const editor = new Editor(newProject());
  const resolution = () => editor.project.measures[0].resolution;
  type(editor, '3');
  editor.nodeStep(-1);  // on the 3
  editor.shiftWidth(1);  // l: 1/4 → 2/4
  assert.deepEqual(editor.noteDuration(), { num: 1, den: 2 });
  assert.deepEqual(editor.duration, { num: 2, den: 4 });  // the default too
  assert.equal(text(editor), '3-..');
  editor.shiftWidth(1); editor.shiftWidth(1); editor.shiftWidth(1);  // 5/4: over the barline
  assert.equal(text(editor, 1), '-...');
  editor.shiftWidth(-1);  // h: 4/4
  assert.equal(text(editor, 1), '....');
  // A denominator of 3 (w): the note is counted in thirds, the measure takes 3 cells.
  editor.setDuration(1, 3);
  assert.equal(resolution(), 3);
  editor.shiftWidth(1);  // 2/3
  assert.deepEqual(editor.noteDuration(), { num: 2, den: 3 });
  assert.equal(text(editor), '3-------....');
  // A note that is no whole number of steps goes to the nearest step on that side.
  editor.duration = { num: 1, den: 2 };
  editor.shiftWidth(1);  // 2/3 is 1.33 halves: from 1 up to 2 halves
  assert.deepEqual(editor.noteDuration(), { num: 1, den: 1 });
});

test('arrows move like in a text document, skipping dashes', () => {
  const editor = new Editor(newProject());
  editor.toggleHidden('left');  // one stream shown: Up and Down go on into the next frame
  editor.setDuration(2, 4);
  type(editor, '3 7');        // a half-note chord
  editor.setDuration(1, 4);
  type(editor, '. 9 .');      // frame 1 holds only its dashes; 9 above them
  assert.deepEqual([editor.cursor.cell, editor.cursor.line], [2, 0]);
  // Down: back through the notes, lower each time, then into the frame before at its top.
  editor.nodeStep(-1);
  assert.deepEqual([editor.cursor.cell, editor.cursor.line], [1, 3]);  // the slot above the 9
  editor.nodeStep(-1);
  assert.deepEqual([editor.cursor.cell, editor.cursor.line], [1, 2]);  // on the 9 (the dashes below are skipped)
  editor.nodeStep(-1);
  assert.deepEqual([editor.cursor.cell, editor.cursor.line], [0, 2]);  // frame 0, slot on top
  editor.nodeStep(-1); editor.nodeStep(-1);
  assert.deepEqual([editor.cursor.cell, editor.cursor.line], [0, 0]);  // on the 3
  assert.equal(editor.nodeStep(-1), false);
  // Up goes back the same way; right keeps the place counted from the bottom.
  editor.nodeStep(1);
  editor.frameStep(1);
  assert.deepEqual([editor.cursor.cell, editor.cursor.line], [1, 3]);  // frame 1 has one note: its slot
  editor.frameStep(-1);
  assert.deepEqual([editor.cursor.cell, editor.cursor.line], [0, 1]);
});

test('Up and Down go on into the next shown stream before the next timeframe', () => {
  const editor = new Editor(newProject());
  type(editor, '3 7');                       // right hand: 3 and 7, the cursor above them
  editor.pick('left');
  type(editor, '0');                         // left hand: 0
  editor.pick('right');                      // on its line nearest the cursor's: the 7
  assert.deepEqual([editor.cursor.stream, editor.cursor.line], ['right', 1]);
  editor.nodeStep(-1);                       // the 3
  // Lower than the right hand's lowest note: the left hand above it on screen, at its top.
  editor.nodeStep(-1);
  assert.deepEqual([editor.cursor.stream, editor.cursor.line, editor.cursor.cell], ['left', 1, 0]);
  editor.nodeStep(-1);
  assert.deepEqual([editor.cursor.stream, editor.cursor.line], ['left', 0]);
  assert.equal(editor.nodeStep(-1), false);  // the first stream at the first frame
  // Higher: back into the right hand at its lowest note, up through it, then the next frame's first stream.
  editor.nodeStep(1); editor.nodeStep(1);
  assert.deepEqual([editor.cursor.stream, editor.cursor.line], ['right', 0]);
  editor.nodeStep(1); editor.nodeStep(1); editor.nodeStep(1);
  assert.deepEqual([editor.cursor.stream, editor.cursor.line, editor.cursor.cell], ['left', 0, 1]);
  // A hidden stream is skipped.
  editor.toggleHidden('left');
  assert.equal(editor.cursor.stream, 'right');
  assert.deepEqual(editor.visibleStreams(), ['right']);
});

test('streams live in folders: add, rename, move, en-folder, de-folder, relocate, hide, mute and volume', () => {
  const editor = new Editor(newProject());
  const tree = () => editor.nodes().map(({ node, depth }) => `${'  '.repeat(depth)}${node.name}`);
  assert.deepEqual(tree(), ['root', '  left', '  right']);
  // A new stream goes after the cursor's (right) and the cursor goes there; every measure has it.
  editor.addStream();
  assert.deepEqual(tree(), ['root', '  left', '  right', '  stream 1']);
  assert.equal(editor.cursor.stream, 'stream-1');
  assert.ok(editor.project.measures[0].streams['stream-1']);
  editor.rename('melody');
  editor.moveNode(-1);
  assert.deepEqual(tree(), ['root', '  left', '  melody', '  right']);
  editor.enfolder();
  assert.deepEqual(tree(), ['root', '  left', '  folder 1', '    melody', '  right']);
  editor.defolder();
  assert.deepEqual(tree(), ['root', '  left', '  folder 1', '  melody', '  right']);
  editor.relocateNode('folder-1');
  assert.deepEqual(tree(), ['root', '  left', '  folder 1', '    melody', '  right']);
  assert.deepEqual(editor.parentsFor('folder-1').map(({ node }) => node.id), ['root']);  // not into itself
  // A picked folder is the target: a stream added to it goes inside; moving it moves what is in it.
  editor.pick('folder-1');
  editor.rename('voices');
  editor.addStream();
  assert.deepEqual(tree(), ['root', '  left', '  voices', '    melody', '    stream 1', '  right']);
  editor.pick('folder-1');
  editor.moveNode(1);
  assert.deepEqual(editor.visibleStreams(), ['left', 'right', 'stream-1', 'stream-2']);
  // Hiding a folder hides what is in it; one stream always stays shown.
  editor.toggleHidden();
  assert.deepEqual(editor.visibleStreams(), ['left', 'right']);
  editor.toggleHidden('left');
  editor.toggleHidden('right');
  assert.equal(editor.message, 'one stream stays shown');
  assert.deepEqual(editor.visibleStreams(), ['right']);
  // Mute and volume reach playback through the song's tree: a folder scales what is in it.
  editor.pick('stream-1');                  // a hidden stream picked from the list shows again
  assert.ok(editor.visibleStreams().includes('stream-1'));
  editor.setVolume(.5, 'folder-1');
  editor.setVolume(.5);
  editor.toggleMuted('stream-2');
  const song = toSong(editor.project);
  assert.deepEqual(flattenStreams(song.streams!).map(({ stream, gain }) => [stream.id, gain]),
    [['left', 1], ['right', 1], ['stream-1', .25], ['stream-2', 0]]);
});

test('streams round-trip through the song format; notes of a stream that is not a hand name it', () => {
  const editor = new Editor(newProject());
  editor.addStream();
  editor.rename('bass');
  type(editor, '5');
  editor.toggleMuted();
  const song = toSong(editor.project);
  assert.deepEqual(song.measures[0].notes, [{ at: 0, len: 1, midi: pitchOf(4, 5), stream: 'stream-1' }]);
  const back = parseProject(JSON.stringify(song));
  assert.deepEqual(back.streams, editor.project.streams);
  assert.deepEqual(back.measures[0].streams['stream-1'].lines[0], editor.project.measures[0].streams['stream-1'].lines[0]);
  // Muted: playback skips it.
  assert.equal(new Timeline(song).events.length, 0);
});

test('a selected note made longer runs across the barline, pushing a note in the way up', () => {
  const editor = new Editor(newProject());
  type(editor, '. . 3 . 5');
  editor.frameStep(-1);
  editor.nodeStep(-1);  // on the 3
  assert.deepEqual([editor.cursor.cell, editor.cursor.line], [2, 0]);
  editor.setDuration(2, 4);
  assert.equal(text(editor, 0, 0), '..3-');
  assert.equal(text(editor, 0, 1), '...5');  // the 5 moved up a line
  editor.setDuration(3, 4);
  assert.equal(text(editor, 1, 0), '-...');  // on into the next measure
  assert.deepEqual([editor.cursor.cell, editor.cursor.line], [2, 0]);
});

test('lines exist only where they are used: leaving an empty line removes it', () => {
  const editor = new Editor(newProject());
  type(editor, '3');
  assert.equal(editor.project.measures[0].streams.right.lines.length, 2);
  editor.nodeStep(-1);
  assert.equal(editor.project.measures[0].streams.right.lines.length, 1);
  // Stepping past the last measure makes a new one.
  for (let i = 0; i < 4; i++) assert.equal(editor.frameStep(1), true);
  assert.equal(editor.project.measures.length, 2);
});

test('triplets over quarters: the measure takes 12 cells and plays on time', () => {
  const editor = new Editor(newProject());
  type(editor, '0.1.2.3.');
  editor.jump(1);
  editor.nodeStep(1);  // the slot above the note
  editor.setDuration(1, 3);
  type(editor, '7.8.9.');
  assert.equal(text(editor, 0, 0), '0--1--2--3--');
  assert.equal(text(editor, 0, 1), '7---8---9---');
  const song = toSong(editor.project);
  assert.equal(song.measures[0].resolution, 12);
  assert.equal(song.measures[0].levels, undefined);
  // Played on time: the triplet's second note at a third of the measure (f=0.5: 2 s a measure).
  const timeline = new Timeline(song);
  const on = timeline.events.filter((event) => event.on).map((event) => Math.round(event.time));
  assert.deepEqual(on, [0, 0, 500, 667, 1000, 1333, 1500]);
});

test('f marks only changes: an f equal to the one in effect is dropped', () => {
  const editor = new Editor(newProject());
  editor.addMeasure();
  editor.setF(0.5);  // already 0.5
  assert.equal(editor.project.measures[1].f, undefined);
  assert.match(editor.message, /already/);
  editor.addMeasure();
  editor.setF(0.75);
  editor.jump(2);
  editor.setF(0.75);
  assert.deepEqual(editor.project.measures.map((measure) => measure.f), [0.5, 0.75, undefined]);  // the third's is no change now
  editor.jump(1);
  editor.setF(0.75);
  assert.deepEqual(editor.project.measures.map((measure) => measure.f), [0.75, undefined, undefined]);
});

test('f and measures are configurable', () => {
  const editor = new Editor(newProject());
  editor.setF(0.25);
  editor.addMeasure();
  assert.equal(editor.project.measures.length, 2);
  assert.equal(editor.fAt(1), 0.25);
  assert.deepEqual(Object.keys(editor.project.measures[1].streams).sort(), ['left', 'right']);
  editor.deleteMeasure();
  assert.equal(editor.project.measures.length, 1);
});

test('a project round-trips through the song format; holds across the barline become ties', () => {
  const editor = new Editor(newProject('Tune'));
  type(editor, '1.2.3.');
  editor.setDuration(2, 4);
  type(editor, '4.');
  editor.setDuration(1, 4);
  type(editor, '5');
  editor.jump(1);
  editor.nodeStep(1);  // the slot above the note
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

test('delete removes a stream or a folder with everything in it; one with notes asks first', () => {
  const editor = new Editor(newProject());
  const tree = () => editor.nodes().map(({ node, depth }) => `${'  '.repeat(depth)}${node.name}`);
  editor.addStream();                       // stream 1, after right; the cursor is there
  editor.enfolder();                        // folder 1 > stream 1
  type(editor, '5 .');                      // a note in stream 1; the cursor at cell 1
  // A stream with notes: the first press only asks.
  editor.deleteNode();
  assert.match(editor.message, /has notes: delete again/);
  assert.equal(editor.confirmDelete, 'stream-1');
  editor.deleteNode();
  assert.deepEqual(tree(), ['root', '  left', '  right', '  folder 1']);
  assert.equal(editor.project.measures[0].streams['stream-1'], undefined);
  // The cursor goes to a shown stream, at the same moment.
  assert.deepEqual([editor.cursor.stream, editor.cursor.cell], ['left', 1]);
  // An empty folder goes at once; a folder takes what is in it.
  editor.deleteNode('folder-1');
  assert.deepEqual(tree(), ['root', '  left', '  right']);
  editor.pick('right');
  editor.enfolder();
  editor.addStream();                       // into folder 1, after right
  editor.deleteNode('folder-1');
  assert.deepEqual(tree(), ['root', '  left']);
  assert.deepEqual(Object.keys(editor.project.measures[0].streams), ['left']);
  // The root and the last shown stream stay.
  editor.deleteNode('root');
  assert.equal(editor.message, 'the root folder stays');
  editor.deleteNode('left');
  assert.match(editor.message, /one shown stream stays/);
  assert.deepEqual(tree(), ['root', '  left']);
});

test('a grace frame before a moment: its notes stack in pitch order, sound together just before it, and Left/Right go through it', () => {
  const editor = new Editor(newProject());
  type(editor, '. 5');                        // a 5 on the second quarter, the cursor above it
  editor.addGraceFrame();                     // just before that moment
  assert.equal(editor.grace, 0);
  assert.deepEqual([editor.cursor.cell, editor.cursor.line], [1, 0]);
  type(editor, '7 3');                        // pitch order: 3 below 7
  const frame = () => editor.project.measures[0].graces!.right;
  assert.deepEqual(frame(), [{ at: 1, notes: [pitchOf(4, 3), pitchOf(4, 7)] }]);
  assert.equal(editor.cursor.line, 1);        // just after the 3
  type(editor, '4');                          // on the 7: replaced in its octave (and re-sorted)
  assert.deepEqual(frame()[0].notes, [pitchOf(4, 3), pitchOf(4, 4)]);
  // Enter: on into the moment itself, above the 5.
  type(editor, '.');
  assert.equal(editor.grace, undefined);
  assert.deepEqual([editor.cursor.cell, editor.cursor.line], [1, 1]);
  // Left goes back into the grace frame, then to the frame before it.
  editor.frameStep(-1);
  assert.equal(editor.grace, 0);
  editor.frameStep(-1);
  assert.deepEqual([editor.grace, editor.cursor.cell], [undefined, 0]);
  editor.frameStep(1);
  assert.equal(editor.grace, 0);
  // In the song: grace notes of frame 0, played together just before the 5.
  const song = toSong(editor.project);
  assert.deepEqual(song.measures[0].notes.filter((note) => note.grace).map((note) => [note.at, note.midi, note.graceFrame]),
    [[1, pitchOf(4, 3), 0], [1, pitchOf(4, 4), 0]]);
  const timeline = new Timeline(song);
  const graces = timeline.events.filter((event) => event.on && event.midi !== pitchOf(4, 5));
  assert.equal(graces.length, 2);
  assert.equal(graces[0].time, graces[1].time);
  const five = timeline.events.find((event) => event.on && event.midi === pitchOf(4, 5))!;
  assert.ok(graces[0].time < five.time && five.time - graces[0].time < 100);
  // It round-trips.
  assert.deepEqual(parseProject(JSON.stringify(song)).measures[0].graces, editor.project.measures[0].graces);
});

test('grace frames: two before one moment play in order; an empty one goes when left; backspace removes notes, then the frame', () => {
  const editor = new Editor(newProject());
  type(editor, '. 5');          // on the second quarter (grace notes before the very start sound at 0)
  editor.nodeStep(-1);          // on the 5
  editor.addGraceFrame();
  type(editor, '1');
  editor.addGraceFrame();       // before the first one
  type(editor, '2');
  assert.deepEqual(editor.project.measures[0].graces!.right.map((frame) => frame.notes), [[pitchOf(4, 2)], [pitchOf(4, 1)]]);
  const song = toSong(editor.project);
  const timeline = new Timeline(song);
  const on = (midi: number) => timeline.events.find((event) => event.on && event.midi === midi)!.time;
  assert.ok(on(pitchOf(4, 2)) < on(pitchOf(4, 1)));
  // An empty grace frame left behind is removed.
  editor.addGraceFrame();
  editor.frameStep(1);
  assert.equal(editor.project.measures[0].graces!.right.length, 2);
  // Backspace: the note below the cursor, then the empty frame itself.
  assert.deepEqual([editor.grace, editor.cursor.line], [0, 0]);  // in grace frame 0 (the 2), its index follows
  editor.nodeStep(1);           // the slot above the 2
  assert.equal(editor.cursor.line, 1);
  type(editor, '<');
  assert.deepEqual(editor.project.measures[0].graces!.right[0].notes, []);
  type(editor, '<');
  assert.deepEqual(editor.project.measures[0].graces!.right.map((frame) => frame.notes), [[pitchOf(4, 1)]]);
  assert.equal(editor.grace, 0);  // on to the frame after it
});

test('skipping a frame takes its time out of the measure (drawn crossed); unskipping gives it back', () => {
  const editor = new Editor(newProject());
  type(editor, '5..6.7');       // 5, a rest, 6, 7 in quarters
  editor.frameStep(-1);
  editor.frameStep(-1);         // on the rest
  assert.deepEqual(editor.span(), [0.25, 0.5]);
  editor.toggleSkip();
  assert.deepEqual(editor.project.measures[0].skips, [{ at: 1, len: 1 }]);
  const song = toSong(editor.project);
  assert.deepEqual(song.measures[0].skips, [{ at: 1, len: 1 }]);
  // f 0.5: a quarter is 500 ms; the 6 now comes right after the 5, and the next measure a quarter early.
  const on = new Timeline(song).events.filter((event) => event.on).map((event) => event.time);
  assert.deepEqual(on, [0, 500, 1000]);
  assert.deepEqual(layoutSystems(song.measures, Infinity, ['right'], false)[0].hands[0].stream.measures[0].deleted, [1]);
  assert.deepEqual(parseProject(JSON.stringify(song)).measures[0].skips, [{ at: 1, len: 1 }]);
  // Nothing is written into a skipped frame; the tool unskips it.
  type(editor, '3');
  assert.match(editor.message, /skipped/);
  editor.toggleSkip();
  assert.equal(editor.project.measures[0].skips, undefined);
  // A frame where a note starts cannot be skipped.
  editor.frameStep(1);
  editor.toggleSkip();
  assert.equal(editor.project.measures[0].skips, undefined);
});
