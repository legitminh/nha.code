import assert from 'node:assert/strict';
import { test } from 'node:test';
import { digitOf, layoutMeasure, subdivisionLines, subdivisions, layoutStreams, layoutSystems, octaveOf, stackStream, stream } from '../src/lib/sheet/layout.ts';
import type { SongMeasure, SongNote } from '../src/lib/sheet/types.ts';

/** Stacks one measure as a stream with digit row 10, modifier room 5 and line gap 1. */
function stacked(notes: SongNote[], duration = 4) {
  const measure = layoutMeasure({ number: '1', resolution: duration, notes });
  const result = stackStream(stream([measure]), { row: 10, mod: 5, gap: 1 });
  const top = (midi: number) => result.tops.get(measure.notes.find((n) => n.midi === midi)!)!;
  return { measure, result, top };
}

test('notes become A-based hex digits and octaves', () => {
  assert.equal(digitOf(21), '0'); // A0
  assert.equal(digitOf(32), 'b'); // G♯0
  assert.equal(octaveOf(32), 0);
  assert.equal(octaveOf(33), 1);  // A1
  assert.equal(digitOf(76), '7'); // E5 is E in the A-based octave 4
  assert.equal(octaveOf(76), 4);
});

test('a measure is split into frames of its resolution, with holds and octave reach', () => {
  const layout = layoutMeasure({ number: '1', resolution: 4, notes: [
    { at: 0, len: 2, midi: 21 },  // A0 held for two cells
    { at: 2, len: 1, midi: 33 },  // A1
  ] });
  assert.equal(layout.frames, 4);
  assert.deepEqual(layout.reach, [0, 0, 1, -1]);
  assert.deepEqual(layout.notes.map((n) => [n.digit, n.octave, n.frame, n.frames]), [['0', 0, 0, 2], ['0', 1, 2, 1]]);
});

test('each column stacks on its own: octave lines and notes in pitch order from the origin line', () => {
  // 8 in octave 2, then 0 in octave 3: the 0 sits one octave line higher than the 8.
  const apart = stacked([{ at: 0, len: 1, midi: 21 + 24 + 8 }, { at: 1, len: 1, midi: 21 + 36 }]);
  assert.equal(apart.top(21 + 24 + 8), 3); // origin + lines 1, 2
  assert.equal(apart.top(21 + 36), 4);     // origin + lines 1, 2, 3
  assert.deepEqual(apart.result.lines.map((l) => [l.octave, l.from, l.to, l.y]), [[1, 0, 2, 1.5], [2, 0, 2, 2.5], [3, 1, 2, 3.5]]);
  // Held 8: the 0 moves above the 8's dash (and the line of octave 3 with it).
  const held = stacked([{ at: 0, len: 2, midi: 21 + 24 + 8 }, { at: 1, len: 1, midi: 21 + 36 }]);
  assert.equal(held.top(21 + 24 + 8), 3);
  assert.equal(held.top(21 + 36), 3 + 10 + 1);
  // Held 8 and a 0 in the same octave: the whole 8 moves up so its dash clears the 0.
  const same = stacked([{ at: 0, len: 2, midi: 21 + 24 + 8 }, { at: 1, len: 1, midi: 21 + 24 }]);
  assert.equal(same.top(21 + 24), 3);
  assert.equal(same.top(21 + 24 + 8), 13);
  // A note with modifiers takes extra room.
  const marked = stacked([{ at: 0, len: 1, midi: 21, art: ['staccato'] }, { at: 0, len: 1, midi: 23 }]);
  assert.equal(marked.top(23), 1 + 15);
  assert.equal(marked.result.height, 1 + 15 + 10);
});

test('measures wrap into streams by width', () => {
  const a = layoutMeasure({ number: '1', resolution: 4, notes: [{ at: 0, len: 1, midi: 21 }] });
  const b = layoutMeasure({ number: '2', resolution: 4, notes: [{ at: 0, len: 1, midi: 60 }] });
  const streams = layoutStreams([a, b, a], 8);
  assert.deepEqual(streams.map((s) => s.measures.map((m) => m.number)), [['1', '2'], ['1']]);
  assert.equal(streams[0].frames, 8);
});
test('song search matches title or composer words, accents ignored, and requires every tag', async () => {
  const { findSongs } = await import('../src/lib/sheet/search.ts');
  const list = [
    { id: 'a', title: 'Für Elise', composer: 'Ludwig van Beethoven', tags: ['classical', 'western'] as const },
    { id: 'b', title: 'Jasmine Flower', composer: 'Chinese traditional', tags: ['classical', 'eastern'] as const },
    { id: 'c', title: 'Synth Study', composer: 'Someone', tags: ['western', 'electronic'] as const },
  ].map((song) => ({ ...song, tags: [...song.tags] }));
  const ids = (query: string, tags: string[] = []) => findSongs(list, query, new Set(tags as never[])).map((song) => song.id);
  assert.deepEqual(ids('fur'), ['a']);
  assert.deepEqual(ids('beethoven elise'), ['a']);
  assert.deepEqual(ids('', ['classical']), ['a', 'b']);
  assert.deepEqual(ids('', ['classical', 'eastern']), ['b']);
  assert.deepEqual(ids('', ['electronic']), ['c']);
  assert.deepEqual(ids('nothing'), []);
});

test('separate hands split each measure by hand and keep both hands aligned', async () => {
  const { layoutSystems } = await import('../src/lib/sheet/layout.ts');
  const measures = [
    { number: '1', resolution: 4, notes: [{ at: 0, len: 1, midi: 69 }, { at: 0, len: 2, midi: 45, hand: 'left' as const }] },
    { number: '2', resolution: 2, notes: [{ at: 1, len: 1, midi: 33, hand: 'left' as const }] },
  ];
  const together = layoutSystems(measures, 100, false);
  assert.deepEqual(together.map((s) => s.hands.map((h) => h.hand)), [['both']]);
  assert.equal(together[0].hands[0].stream.measures[0].notes.length, 2);
  const apart = layoutSystems(measures, 5, true);
  assert.deepEqual(apart.map((s) => s.hands.map((h) => h.hand)), [['left', 'right'], ['left', 'right']]);
  const [left, right] = apart[0].hands.map((h) => h.stream); // left hand on top
  assert.deepEqual(right.measures[0].notes.map((n) => n.midi), [69]);
  assert.deepEqual(left.measures[0].notes.map((n) => n.midi), [45]);
  assert.equal(right.frames, left.frames);
  assert.deepEqual(apart[1].hands[1].stream.measures[0].notes, []);
});

test('separate hands share grace and arpeggio columns; the other hand skips them with a cross', async () => {
  const { layoutSystems } = await import('../src/lib/sheet/layout.ts');
  const measures = [{ number: '1', resolution: 4, notes: [
    { at: 1, len: 0, midi: 60, grace: true },
    { at: 1, len: 1, midi: 62 },
    { at: 1, len: 1, midi: 40, hand: 'left' as const },
    { at: 3, len: 1, midi: 38, hand: 'left' as const, art: ['arpeggio' as const] },
    { at: 3, len: 1, midi: 45, hand: 'left' as const, art: ['arpeggio' as const] },
    { at: 3, len: 1, midi: 64 },
  ] }];
  const [left, right] = layoutSystems(measures, 100, true)[0].hands.map((h) => h.stream.measures[0]);
  // One grace column before frame 1 and one arpeggio column before frame 3, in both hands.
  assert.deepEqual(left.columnOf, [0, 2, 3, 5, 6]);
  assert.deepEqual(right.columnOf, left.columnOf);
  assert.equal(left.notes.find((n) => n.midi === 40)!.frame, right.notes.find((n) => n.midi === 62)!.frame);
  assert.equal(left.notes.find((n) => n.midi === 38)!.frame, right.notes.find((n) => n.midi === 64)!.frame);
  // The left hand skips the grace column, the right hand skips the arpeggio column.
  const skips = (m: typeof left) => m.notes.filter((n) => n.skip).map((n) => [n.frame, n.octave, n.grace]);
  assert.deepEqual(skips(left), [[1, 0, true]]);
  assert.deepEqual(skips(right), [[4, 0, true]]);
  // A skip is the lowest thing in its column, just past the origin line.
  const stack = stackStream(stream([left]), { row: 10, mod: 5, gap: 1 });
  assert.equal(stack.tops.get(left.notes.find((n) => n.skip)!), 1);
});

test('markings group by frame, overlapping ones move to new rows, and hairpins continue across systems', async () => {
  const { layoutMarks, layoutSystems } = await import('../src/lib/sheet/layout.ts');
  const measures = [
    { number: '1', resolution: 4, f: 0.5, notes: [], marks: [
      { at: 0, kind: 'dynamic' as const, text: 'p' },
      { at: 2, kind: 'wedge' as const, text: 'crescendo' }] },
    { number: '2', resolution: 4, notes: [], marks: [{ at: 1, kind: 'wedge' as const, text: 'stop' }] },
  ];
  const [first, second] = layoutMarks(layoutSystems(measures, 4, false));
  // The measure frequency shows like a tempo marking, before the dynamic on the same cell.
  assert.deepEqual(first.texts, [{ frame: 0, parts: [{ kind: 'tempo', text: 'f=0.5' }, { kind: 'dynamic', text: 'p' }], row: 0 }]);
  // "f=0.5 p" covers cells 0-7, so the hairpin starting at cell 2 drops to row 1.
  assert.deepEqual(first.hairpins, [{ kind: 'crescendo', from: 2, to: 4, continued: false, open: true, row: 1 }]);
  assert.equal(first.rows, 2);
  assert.deepEqual(second.hairpins, [{ kind: 'crescendo', from: 0, to: 2, continued: true, open: false, row: 0 }]);
  assert.equal(second.rows, 1);
});

test('the playback timeline follows the measure frequency and merges tied notes', async () => {
  const { Timeline } = await import('../src/lib/sheet/timeline.ts');
  const song = {
    version: 2 as const, id: 's', title: 'S', composer: '',
    measures: [
      { number: '1', resolution: 4, f: 0.25,
        notes: [{ at: 0, len: 2, midi: 60 }, { at: 2, len: 2, midi: 62 }] },
      { number: '2', resolution: 4, f: 0.5,
        notes: [{ at: 0, len: 2, midi: 62, tied: true }] },
    ],
  };
  const timeline = new Timeline(song);
  // A measure at f=0.25 (4 s), then one at f=0.5 (2 s).
  assert.equal(timeline.duration, 6000);
  assert.equal(timeline.timeAt({ measure: 1, offset: 0 }), 4000);
  const position = timeline.positionAt(5000);
  assert.equal(position.measure, 1);
  assert.ok(Math.abs(position.offset - .5) < 1e-6);
  // The tied D sounds once, from 2 s until 5 s.
  const d = timeline.events.filter((event) => event.midi === 62);
  assert.deepEqual(d.map((event) => [event.on, event.time]), [[true, 2000], [false, 5000]]);
});

test('metronome clicks follow the meter: strong downbeats, weak beats, pickups and in-between clicks', async () => {
  const { Timeline } = await import('../src/lib/sheet/timeline.ts');
  const song = {
    version: 2 as const, id: 's', title: 'S', composer: '',
    measures: [
      { number: '0', resolution: 6, cells: 2, time: [3, 4] as [number, number], f: 1 / 3, notes: [] }, // pickup: one beat of three
      { number: '1', resolution: 6, notes: [] },
      { number: '2', resolution: 6, time: [6, 8] as [number, number], notes: [] }, // compound: 2 dotted-quarter beats
    ],
  };
  const timeline = new Timeline(song);
  // Positions as sixths of a measure.
  const clicks = (between = 0) => timeline.clicks(between).map((click) => `${click.position.measure}:${Math.round(click.position.offset * 6)}:${click.kind}`);
  assert.deepEqual(clicks(), ['0:0:weak', '1:0:strong', '1:2:weak', '1:4:weak', '2:0:strong', '2:3:weak']);
  assert.deepEqual(clicks(1).slice(0, 4), ['0:0:weak', '0:1:sub', '1:0:strong', '1:1:sub']);
  // At f=1/3 a measure lasts 3 s, so the first full measure starts after the one-beat pickup: 1 s.
  assert.equal(timeline.clicks()[1].time, 1000);
});

test('playback velocity follows dynamics and hairpins; staccato, accents and arpeggios shape notes', async () => {
  const { Timeline, DYNAMIC_LEVELS } = await import('../src/lib/sheet/timeline.ts');
  const note = (start: number, midi: number, art?: ('staccato' | 'accent' | 'fermata' | 'arpeggio')[]) =>
    ({ at: start, len: 1, midi, ...(art ? { art } : {}) });
  const song = {
    version: 2 as const, id: 's', title: 'S', composer: '',
    measures: [
      { number: '1', resolution: 4, f: 0.25,
        marks: [{ at: 0, kind: 'dynamic' as const, text: 'p' }, { at: 2, kind: 'wedge' as const, text: 'crescendo' }],
        notes: [note(0, 60), note(1, 62, ['staccato']), note(2, 64), note(3, 65, ['accent'])] },
      { number: '2', resolution: 4,
        marks: [{ at: 0, kind: 'wedge' as const, text: 'stop' }, { at: 0, kind: 'dynamic' as const, text: 'f' }],
        notes: [note(0, 60, ['arpeggio']), note(0, 64, ['arpeggio']), note(0, 67, ['arpeggio'])] },
    ],
  };
  const timeline = new Timeline(song);
  const on = (id: string) => timeline.events.find((event) => event.on && event.id === id)!;
  const off = (id: string) => timeline.events.find((event) => !event.on && event.id === id)!;
  assert.equal(on('0:0').velocity, DYNAMIC_LEVELS.p);
  // The crescendo from cell 2 ramps from p to the f that follows it.
  assert.ok(on('0:2').velocity === DYNAMIC_LEVELS.p);
  assert.ok(on('0:3').velocity > DYNAMIC_LEVELS.p + .15 - 1e-9); // halfway up the ramp, plus the accent
  assert.equal(on('1:0').velocity, DYNAMIC_LEVELS.f);
  // Staccato sounds half as long.
  assert.equal(off('0:1').time - on('0:1').time, 500);
  // The rolled chord enters low to high.
  assert.ok(on('1:0').time < on('1:1').time && on('1:1').time < on('1:2').time);
});

test('grace notes and rolled chords get their own columns; no skips when the stream is whole', () => {
  const layout = layoutMeasure({ number: '1', resolution: 4, notes: [
    { at: 1, len: 0, midi: 60, grace: true },
    { at: 1, len: 0, midi: 62, grace: true },
    { at: 1, len: 1, midi: 64, art: ['staccato'] },
    { at: 3, len: 1, midi: 60, art: ['arpeggio'] },
    { at: 3, len: 1, midi: 64, art: ['arpeggio'] },
  ] });
  // Frames 0..3; two grace columns before frame 1 and one arpeggio column before frame 3.
  assert.deepEqual(layout.columnOf, [0, 3, 4, 6, 7]);
  assert.equal(layout.frames, 7);
  const at = (midi: number, grace = false) => layout.notes.find((n) => n.midi === midi && n.grace === grace && (grace || n.frame !== 6 || midi !== 60))!;
  assert.deepEqual(layout.notes.filter((n) => n.grace).map((n) => [n.midi, n.frame]), [[60, 1], [62, 2]]);
  assert.equal(at(64).frame, 3);
  assert.ok(!layout.notes.some((n) => n.skip));
});

test('playback plays grace notes just before the beat, trills alternate, and fermatas pause', async () => {
  const { Timeline } = await import('../src/lib/sheet/timeline.ts');
  const song = {
    version: 2 as const, id: 's', title: 'S', composer: '',
    measures: [{ number: '1', resolution: 4, f: 0.25, notes: [
      { at: 1, len: 0, midi: 59, grace: true },
      { at: 1, len: 1, midi: 60, art: ['trill' as const] },
      { at: 2, len: 1, midi: 64, art: ['fermata' as const] },
      { at: 3, len: 1, midi: 67 },
    ] }],
  };
  const timeline = new Timeline(song);
  const grace = timeline.events.find((e) => e.on && e.midi === 59)!;
  assert.ok(grace.time < 1000 && grace.time > 900);
  const trill = timeline.events.filter((e) => e.on && e.id.startsWith('0:1~'));
  assert.ok(trill.length > 10);
  assert.deepEqual([...new Set(trill.map((e) => e.midi))].sort(), [60, 62]);
  // The fermata on beat 3 pauses the music: the last note starts after 3 s plus 0.6 s.
  const last = timeline.events.find((e) => e.on && e.midi === 67)!;
  assert.equal(last.time, 3600);
  assert.equal(timeline.duration, 4600);
  // During the pause the cursor stays on the fermata note.
  assert.equal(Math.floor(timeline.positionAt(3300).offset * 4), 2);
});

test('short measures keep their full width: deleted time frames before a pickup, after any other', async () => {
  const { layoutSystems } = await import('../src/lib/sheet/layout.ts');
  const measures = [
    { number: '0', resolution: 3, cells: 2, notes: [{ at: 0, len: 1, midi: 76 }, { at: 1, len: 1, midi: 75 }] },
    { number: '1', resolution: 3, notes: [{ at: 0, len: 3, midi: 69 }] },
    { number: '2', resolution: 3, cells: 2, notes: [{ at: 0, len: 2, midi: 69 }] },
  ];
  const [pickup, whole, short] = layoutSystems(measures, 100, true)[0].hands[1].stream.measures;
  assert.deepEqual([pickup.frames, pickup.deleted, pickup.columnOf], [3, [0], [1, 2, 3]]);
  assert.deepEqual(pickup.notes.map((n) => n.frame), [1, 2]);
  assert.deepEqual([whole.frames, whole.deleted], [3, []]);
  assert.deepEqual([short.frames, short.deleted, short.notes[0].frames], [3, [2], 2]);
});

test('Für Elise: the pickup and the first ending are short, and the ending starts on a strong beat', async () => {
  const { Timeline } = await import('../src/lib/sheet/timeline.ts');
  const { readFileSync } = await import('node:fs');
  const song = JSON.parse(readFileSync(new URL('../src/songs/fur-elise.json', import.meta.url), 'utf8'));
  assert.deepEqual([song.measures[0].cells, song.measures[0].resolution], [2, 6]);
  assert.deepEqual([song.measures[8].cells, song.measures[8].resolution], [4, 6]);
  assert.equal(song.measures[8].notes.find((n: { midi: number }) => n.midi === 69).len, 4); // A held two eighths, not three
  const clicks = new Timeline(song).clicks();
  assert.equal(clicks.find((c) => c.position.measure === 0)!.kind, 'weak');
  assert.deepEqual(clicks.filter((c) => c.position.measure === 8).map((c) => c.kind), ['strong', 'weak']);
});

test('simplify octave line splits runs greedily into diamonds, then a triangle, wedge or line', () => {
  const notes = [{ at: 0, len: 1, midi: 21 + 60 }, { at: 1, len: 1, midi: 21 + 12 }, { at: 1, len: 1, midi: 21 + 84 }];
  // Off by default: no glyphs, every line drawn.
  assert.deepEqual(stacked(notes).result.glyphs, []);
  const { measure } = stacked(notes);
  const result = stackStream(stream([measure]), { row: 10, mod: 5, gap: 1 }, true);
  // Column 0: a note in octave 5 (lines 1–5 together): a diamond for 1–4, line 5 stays.
  // Column 1: a note in octave 1 sits after line 1, so line 1 stays; lines 2–7 make a diamond (2–5) and a wedge (6–7).
  assert.deepEqual(result.glyphs.map((g) => [g.column, g.shape, g.octaves.join('')]),
    [[0, 'diamond', '1234'], [1, 'diamond', '2345'], [1, 'wedge', '67']]);
  // Each glyph and each lone line in a simplified run takes half a character (row / 2 = 5) past the origin's gap.
  assert.deepEqual([result.glyphs[0].y, result.glyphs[0].size], [1 + 2.5, 5]);
  assert.equal(result.lines.find((l) => l.octave === 5 && l.from === 0)!.y, 1 + 5 + 2.5);
  const drawn = (column: number) => result.lines.filter((l) => l.from <= column && column < l.to).map((l) => l.octave).sort();
  assert.deepEqual(drawn(0), [5]);
  assert.deepEqual(drawn(1), [1]);
});

test('simplify octave line: 3 is a triangle, 5 = 4+1, 6 = 4+2, 7 = 4+3', () => {
  const notes = [3, 5, 6, 7].map((octave, at) => ({ at, len: 1, midi: 21 + 12 * octave }));
  const result = stackStream(stream([stacked(notes).measure]), { row: 10, mod: 5, gap: 1 }, true);
  assert.deepEqual(result.glyphs.map((g) => [g.column, g.shape, g.octaves.join('')]), [
    [0, 'triangle', '123'],
    [1, 'diamond', '1234'],
    [2, 'diamond', '1234'], [2, 'wedge', '56'],
    [3, 'diamond', '1234'], [3, 'triangle', '567']]);
  const drawn = (column: number) => result.lines.filter((l) => l.from <= column && column < l.to).map((l) => l.octave);
  assert.deepEqual(drawn(1), [5]);
  assert.deepEqual([0, 2, 3].map(drawn), [[], [], []]);
});

test('transposed: a rolled chord gets no column of its own, and an unfolded stream is one system', async () => {
  const { layoutSystems } = await import('../src/lib/sheet/layout.ts');
  const chord = { number: '1', resolution: 4, notes: [
    { at: 0, len: 1, midi: 60, art: ['arpeggio' as const] }, { at: 0, len: 1, midi: 64, art: ['arpeggio' as const] }] };
  const measures = Array.from({ length: 30 }, (_, i) => ({ ...chord, number: String(i + 1) }));
  const across = layoutSystems(measures, 8, false);
  assert.ok(across.length > 1);
  assert.equal(across[0].hands[0].stream.measures[0].frames, 5);
  // Folded, transposed streams still wrap (into columns); unfolded (Infinity), the song is one system.
  assert.ok(layoutSystems(measures, 8, true, true).length > 1);
  const down = layoutSystems(measures, Infinity, true, true);
  assert.equal(down.length, 1);
  assert.equal(down[0].hands.length, 2);
  assert.equal(down[0].hands[0].stream.measures.length, 30);
  assert.equal(down[0].hands[0].stream.measures[0].frames, 4);
});

test('transposed markings wrap to the room left and move to further columns when they would overlap', async () => {
  const { layoutMarks, layoutSystems, wrapParts } = await import('../src/lib/sheet/layout.ts');
  assert.deepEqual(wrapParts([{ kind: 'words', text: 'dolce cantando' }], 8),
    [[{ kind: 'words', text: 'dolce' }], [{ kind: 'words', text: 'cantando' }]]);
  // A word longer than the room is split; parts keep their kind on a shared line.
  assert.deepEqual(wrapParts([{ kind: 'tempo', text: 'f=0.5' }, { kind: 'dynamic', text: 'p' }], 4),
    [[{ kind: 'tempo', text: 'f=0.' }], [{ kind: 'tempo', text: '5' }, { kind: 'dynamic', text: ' p' }]]);
  const measures = [
    { number: '1', resolution: 4, f: 0.5, notes: [], marks: [
      { at: 0, kind: 'words' as const, text: 'dolce cantando' },
      { at: 1, kind: 'dynamic' as const, text: 'p' },
      { at: 3, kind: 'wedge' as const, text: 'crescendo' }] },
    { number: '2', resolution: 4, notes: [], marks: [{ at: 1, kind: 'wedge' as const, text: 'stop' }] },
  ];
  const [marks] = layoutMarks(layoutSystems(measures, Infinity, false, true), 8, 'perpendicular');
  // "f=0.5 dolce cantando" wraps to three lines (cells 0-2), so p at cell 1 moves out a column;
  // the hairpin starting at cell 3 fits back next to the stream.
  assert.deepEqual(marks.texts.map((text) => [text.frame, text.row, text.lines!.length]), [[0, 0, 3], [1, 1, 1]]);
  assert.deepEqual(marks.hairpins.map((pin) => [pin.from, pin.to, pin.row]), [[3, 6, 0]]);
  assert.deepEqual(marks.columns, [8, 1]);
  assert.equal(marks.rows, 2);
});

test('transposed parallel text runs along the stream and stacks into columns like rows', async () => {
  const { layoutMarks, layoutSystems } = await import('../src/lib/sheet/layout.ts');
  const measures = [
    { number: '1', resolution: 4, f: 0.5, notes: [], marks: [
      { at: 0, kind: 'dynamic' as const, text: 'p' },
      { at: 2, kind: 'wedge' as const, text: 'crescendo' }] },
    { number: '2', resolution: 4, notes: [], marks: [{ at: 1, kind: 'wedge' as const, text: 'stop' }] },
  ];
  const [marks] = layoutMarks(layoutSystems(measures, Infinity, false, true), 8, 'parallel');
  // "f=0.5 p" takes cells 0-7 down its column, so the hairpin from cell 2 moves out to column 1.
  assert.equal(marks.parallel, true);
  assert.deepEqual(marks.texts.map((text) => [text.frame, text.row]), [[0, 0]]);
  assert.deepEqual(marks.hairpins.map((pin) => [pin.from, pin.to, pin.row]), [[2, 6, 1]]);
  assert.deepEqual(marks.columns, [2, 2]);
});

test('a note held across the barline keeps its row: its holds in the next measure line up with its digit', () => {
  // Measure 1: a 6 for three cells, a 7 above it from cell 2, held into measure 2. Measure 2 has
  // nothing else, so its own stacking would put the held 7 at the bottom row.
  const midi = (digit: number) => 21 + 12 * 4 + digit;
  const measures: SongMeasure[] = [
    { number: '1', resolution: 4, notes: [{ at: 0, len: 3, midi: midi(6) }, { at: 2, len: 2, midi: midi(7), level: 1 }] },
    { number: '2', resolution: 4, notes: [{ at: 0, len: 1, midi: midi(7), tied: true, level: 1 }] },
  ];
  for (const persistent of [false, true]) {
    const [system] = layoutSystems(measures, Infinity, false);
    const stream = system.hands[0].stream;
    const stacked = stackStream(stream, { row: 20, mod: 6, gap: 4 }, false, persistent);
    const [head, tied] = stream.measures.map((measure) => measure.notes.find((note) => note.midi === midi(7))!);
    assert.equal(tied.tied, true);
    assert.equal(stacked.tops.get(tied), stacked.tops.get(head));
    assert.ok(stacked.tops.get(head)! > stacked.tops.get(stream.measures[0].notes.find((note) => note.midi === midi(6))!)!);
  }
});

test('subdivision lines split a measure by smallest prime factors while a part has more cells than allowed', () => {
  assert.deepEqual(subdivisions(4, 4), []);
  assert.deepEqual(subdivisions(6, 4), [{ cell: 3, segments: 2, level: 1 }]);
  const thirty = subdivisions(30, 4);
  assert.deepEqual(thirty.slice(0, 5), [{ cell: 15, segments: 2, level: 1 }, { cell: 5, segments: 6, level: 2 }, { cell: 10, segments: 6, level: 2 },
    { cell: 20, segments: 6, level: 2 }, { cell: 25, segments: 6, level: 2 }]);
  // Then by 5: every other cell boundary, in 30 dashes.
  assert.equal(thirty.length, 29);
  assert.ok(thirty.slice(5).every((line) => line.segments === 30 && line.level === 3));
  assert.deepEqual(subdivisions(12, 4).map((line) => [line.cell, line.segments]), [[6, 2], [3, 4], [9, 4]]);
  assert.deepEqual(subdivisions(8, 8), []);
  // Laid out: at the end of the frame before (8 cells, 4 at most undivided: one line, after frame 3).
  const measure: SongMeasure = { number: '1', resolution: 8, notes: [] };
  assert.deepEqual(subdivisionLines(layoutMeasure(measure), 4), [{ x: 4, segments: 2, level: 1 }]);
});

test('a measure wider than a line is cut into pieces that fill lines; notes crossing a cut go on as holds', async () => {
  const { layoutItems, cutMeasure } = await import('../src/lib/sheet/layout.ts');
  // 8 cells, a note held over cells 2–6, a line every 4 cells.
  const measure: SongMeasure = { number: '1', resolution: 8, notes: [{ midi: 60, at: 2, len: 5 }], repeat: { start: true, end: 2 } };
  const pieces = cutMeasure({ ...layoutMeasure(measure, 0, undefined, false), repeat: measure.repeat }, 3);
  assert.deepEqual(pieces.map((piece) => [piece.frames, !!piece.continued]), [[3, false], [3, true], [2, true]]);
  assert.deepEqual(pieces.map((piece) => piece.notes.map((note) => [note.frame, note.frames, note.tied])), [[[2, 1, false]], [[0, 3, true]], [[0, 1, true]]]);
  assert.deepEqual(pieces.map((piece) => piece.repeat), [{ start: true }, undefined, { end: 2 }]);
  // The subdivision line at cell 4 falls inside the second piece; one cut right at it starts its piece.
  assert.deepEqual(pieces.map((piece) => subdivisionLines(piece, 4).map((line) => line.x)), [[], [1], []]);
  const atLine = cutMeasure(layoutMeasure(measure, 0, undefined, false), 4);
  assert.deepEqual(atLine.map((piece) => subdivisionLines(piece, 4).map((line) => line.x)), [[], [0]]);
  // Measures that fit stay whole; the sheet's layout starts a cut measure on a line of its own.
  const short: SongMeasure = { number: '2', resolution: 1, notes: [] };
  const items = [short, measure, short].map((m, index) => ({ kind: 'measure' as const, measure: m, source: index, index, plays: [index],
    pickup: false, traditional: false, opens: [], closes: [] }));
  const systems = layoutItems(items, 3, true, false, true);
  assert.deepEqual(systems.map((system) => system.hands.map((hand) => hand.stream.measures.map((m) => m.number).join(' '))),
    [['2', '2'], ['1', '1'], ['1', '1'], ['1 2', '1 2']]);
  assert.equal(layoutItems(items, 3, false).length, 3);
});
