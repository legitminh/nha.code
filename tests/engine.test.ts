import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Editor, init } from '@legitminh/nha.code.editor';
import { editorConfig, hostInstruments } from '../editor.config.ts';

await init();
const root = new URL('../', import.meta.url);

test('every instrument in editor.config.ts has its samples, and the engine takes them', () => {
  const host = hostInstruments('');
  for (const { uri } of host.assets) assert.ok(existsSync(new URL(`public/${uri}`, root)), uri);
  const editor = new Editor();
  for (const { id } of editorConfig.instruments) {
    editor.audio.host({ ...host, default: id });
    for (const { key, uri } of editor.audio.needed({ stream: 'right', midi: 60 })) editor.audio.provide(key, readFileSync(new URL(`public/${uri}`, root)));
    assert.ok(editor.audio.note({ stream: 'right', midi: 60 }).some((v) => Math.abs(v) > .001), id);
  }
});

test('every song of the library opens in the editor, and a project file keeps all of it', () => {
  const songs: { id: string }[] = JSON.parse(readFileSync(new URL('src/songs/index.json', root), 'utf8'));
  assert.ok(songs.length > 20);
  for (const { id: name } of songs) {
    const editor = new Editor(readFileSync(new URL(`src/songs/${name}.json`, root)));
    const again = new Editor(editor.export('nha'), name);
    assert.deepEqual(again.song().measures, editor.song().measures, name);
    editor.free();
    again.free();
  }
});

test('the editors and grids on offer are sound', () => {
  assert.ok(editorConfig.editors.some(({ id }) => id === editorConfig.defaultEditor));
  assert.ok(editorConfig.pianoRoll.snaps.includes(editorConfig.pianoRoll.defaultSnap));
});
