import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fromSong, streamIds } from '../src/lib/editor/model.ts';
import { readMidi } from '../src/lib/import/midi.ts';
import { toSong } from '../src/lib/import/score.ts';

// The browser import is a port of scripts/song_import.py: the MIDI files imported with the
// script come out exactly as the songs it wrote. (MusicXML needs the browser's DOMParser; the
// editor's browser test covers it.)
for (const id of ['rubia', 'qi-feng-le']) {
  test(`MIDI import matches scripts/song_import.py: ${id}`, () => {
    const song = toSong(readMidi(new Uint8Array(readFileSync(`scripts/imports/${id}.mid`))), id);
    const want = JSON.parse(readFileSync(`src/songs/${id}.json`, 'utf8'));
    assert.deepEqual(JSON.parse(JSON.stringify(song.measures)), want.measures);
    // And it opens in the editor: both hands, every note on a line.
    const project = fromSong(song);
    assert.deepEqual(streamIds(project.streams), ['left', 'right']);
    assert.ok(project.measures.some((measure) => measure.streams.left.lines.some((line) => line.cells.some((cell) => cell !== null))));
    assert.equal(project.measures.length, want.measures.length);
  });
}

test('a file that is not MIDI is refused', () => {
  assert.throws(() => readMidi(new TextEncoder().encode('hello')), /not a MIDI file/);
});
