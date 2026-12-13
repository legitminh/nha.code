import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

async function type(page: Page, ...keys: string[]) {
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(40);
  }
}
/** The editor alone, its tools entered; `view` is picked from the editor menu. */
async function open(page: Page, view: 'nha.code' | 'piano-roll' = 'piano-roll') {
  await page.addInitScript(() => {
    if (localStorage.getItem('nhacode:view:editor')) return;
    localStorage.setItem('nhacode:view:editor', 'true');
    localStorage.setItem('nhacode:view:keyboard', 'false');
  });
  await page.goto('/');
  await expect(page.locator('.editor-screen')).toBeVisible();
  await page.keyboard.press('w');
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-focused', 'true');
  if (view === 'piano-roll') await choose(page, view);
}
async function choose(page: Page, view: string) {
  await page.keyboard.press('q');
  await page.getByRole('button', { name: new RegExp(`${view}( ✓)?$`) }).last().click();
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-editor', view);
  await page.waitForTimeout(250);
}
/** The notes drawn solid, as at+length@pitch. */
const notes = (page: Page) => page.locator('.roll-note:not(.other)').evaluateAll((els) => els
  .map((el) => (el as SVGElement).dataset).sort((a, b) => Number(a.at) - Number(b.at) || Number(a.midi) - Number(b.midi)).map((d) => `${d.at}+${d.length}@${d.midi}`));
/** Screen places by time and pitch. */
async function plot(page: Page) {
  const box = (await page.locator('.roll-plot').boundingBox())!;
  const row = box.height / 128;
  const measure = box.width / (Number(await page.locator('.roll').getAttribute('data-measures')) + 1);
  return (time: number, midi: number) => ({ x: box.x + time * measure, y: box.y + (127 - midi + .5) * row });
}
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2);
  await page.mouse.move(to.x, to.y, { steps: 3 });
  await page.mouse.up();
}
const click = async (page: Page, at: { x: number; y: number }) => page.mouse.click(at.x, at.y);

test('the editor menu switches between nha.code and the piano roll, both on the same notes and history', async ({ page }) => {
  await open(page, 'nha.code');
  await type(page, '3', 'Enter', '5');
  await choose(page, 'piano-roll');
  expect(await notes(page)).toEqual(['0+0.25@72', '0.25+0.25@74']);
  // A click on an empty place adds a note of the duration, on the grid line before it.
  const at = await plot(page);
  await click(page, at(.52, 76));
  expect(await notes(page)).toEqual(['0+0.25@72', '0.25+0.25@74', '0.5+0.25@76']);
  await choose(page, 'nha.code');
  expect(await page.locator('.editor-stream .sheet-note').evaluateAll((els) => els.map((e) => (e as SVGElement).dataset.midi))).toEqual(['72', '74', '76']);
  // u takes back what the piano roll did, then what was typed; r brings it back.
  await type(page, 'u', 'u');
  await expect(page.locator('.editor-stream .sheet-note')).toHaveCount(1);
  await type(page, 'r');
  await expect(page.locator('.editor-stream .sheet-note')).toHaveCount(2);
  // The choice is remembered.
  await choose(page, 'piano-roll');
  await page.reload();
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-editor', 'piano-roll');
  expect(await notes(page)).toEqual(['0+0.25@72', '0.25+0.25@74']);
});

test('dragging moves, stretches and box-selects notes; each drag is one step to undo', async ({ page }) => {
  await open(page);
  const at = await plot(page);
  await click(page, at(.01, 72));
  await click(page, at(.26, 74));
  // The middle of a note moves it, in time and pitch.
  await drag(page, at(.375, 74), at(.64, 77));
  expect(await notes(page)).toEqual(['0+0.25@72', '0.5+0.25@77']);
  // Its end makes it longer.
  await drag(page, at(.748, 77), at(.87, 77));
  expect(await notes(page)).toEqual(['0+0.25@72', '0.5+0.375@77']);
  // With shift, a box selects what it touches; the keys move all of it.
  await page.keyboard.down('Shift');
  await click(page, at(.95, 80));
  await expect(page.locator('.roll-note.selected')).toHaveCount(0);
  await drag(page, at(.95, 80), at(.1, 70));
  await page.keyboard.up('Shift');
  await expect(page.locator('.roll-note.selected')).toHaveCount(2);
  await type(page, 'ArrowUp', 'ArrowRight', 'j');
  expect(await notes(page)).toEqual(['0.0625+0.25@61', '0.5625+0.375@66']);
  await type(page, 'u', 'u', 'u', 'u', 'u');
  expect(await notes(page)).toEqual(['0+0.25@72', '0.25+0.25@74']);
});

test('pressing an empty place begins a note and lifting ends it, on the grid unless quantize is off', async ({ page }) => {
  await open(page);
  const at = await plot(page);
  await drag(page, at(.26, 72), at(.62, 74));  // the pitch is where it began
  expect(await notes(page)).toEqual(['0.25+0.375@72']);
  await drag(page, at(.51, 80), at(.13, 80));  // backwards
  expect(await notes(page)).toEqual(['0.125+0.375@80', '0.25+0.375@72']);
  await type(page, 'u', 'u');
  expect(await notes(page)).toEqual([]);
  await type(page, 'z');
  await expect(page.locator('.roll')).toHaveAttribute('data-snap', '0');
  await drag(page, at(.283, 72), at(.594, 72));
  const read = async () => page.locator('.roll-note').evaluate((el) => [Number((el as SVGElement).dataset.at), Number((el as SVGElement).dataset.length)]);
  let [start, length] = await read();
  expect(Math.abs(start - .283)).toBeLessThan(.006);
  expect(Math.abs(start + length - .594)).toBeLessThan(.006);
  expect(Number.isInteger(start * 16)).toBe(false);
  // A free move; then, quantized again (it is remembered), one onto the grid.
  await drag(page, at(.44, 72), at(.473, 71));
  const [moved] = await read();
  expect(Math.abs(moved - start - .033)).toBeLessThan(.006);
  await type(page, 'z');
  await page.reload();
  await page.keyboard.press('w');
  await expect(page.locator('.roll')).toHaveAttribute('data-snap', '16');
  await page.waitForTimeout(250);
  const again = await plot(page);
  await drag(page, again(.44, 71), again(.5, 72));
  [start] = await read();
  expect(Number.isInteger(start * 16)).toBe(true);
});

test('digits type into the piano roll at the cursor, in the octave and duration', async ({ page }) => {
  await open(page);
  await type(page, '3', '7', 'Enter', 'a', 'Enter');
  expect(await notes(page)).toEqual(['0+0.25@72', '0+0.25@76', '0.25+0.25@79']);
  await expect(page.locator('.roll-note.selected')).toHaveCount(0);
  await expect(page.locator('.roll-cursor')).toHaveAttribute('data-at', '0.5');
  // k and l change the octave and duration of what comes next, not what is written.
  await type(page, 'k', 'l', 'b');
  expect(await notes(page)).toEqual(['0+0.25@72', '0+0.25@76', '0.25+0.25@79', '0.5+0.5@92']);
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-octave', '5');
  // A typed note out of view is scrolled to.
  await type(page, 'j', 'j', 'j', 'j', 'j', '0');
  await expect(page.locator('.roll-note[data-midi="21"]')).toBeInViewport();
  await type(page, 'Backspace', 'k', 'k', 'k', 'k', 'k');
  // Enter goes on past the end into a new measure.
  await type(page, 'Enter', 'Enter', 'Enter', '0');
  expect((await notes(page)).at(-1)).toBe('1.25+0.5@81');
  await type(page, 'Backspace', 'Backspace', 'Backspace', 'Backspace');
  await expect(page.locator('.roll-cursor')).toHaveAttribute('data-at', '0.5');
  expect(await notes(page)).toEqual(['0+0.25@72', '0+0.25@76', '0.25+0.25@79']);
});

test('the piano roll copies to the cursor, snaps to a chosen grid, deletes, and plays from the cursor', async ({ page }) => {
  await open(page);
  let at = await plot(page);
  await type(page, 'n');
  await page.getByRole('button', { name: /1\/3$/ }).click();
  await page.waitForTimeout(250);
  at = await plot(page);
  await click(page, at(.4, 72));
  expect(await notes(page)).toEqual([`${1 / 3}+0.25@72`]);
  await type(page, 'c', 'g');
  await page.waitForTimeout(150);
  await page.keyboard.press('Escape');
  // The ruler puts the cursor on the nearest grid line.
  const ruler = (await page.locator('.roll-ruler').boundingBox())!;
  await page.mouse.click(at(.69, 60).x, ruler.y + ruler.height / 2);
  await page.waitForTimeout(150);
  await type(page, 'v');
  expect(await notes(page)).toEqual([`${1 / 3}+0.25@72`, `${2 / 3}+0.25@72`]);
  await type(page, 'p');
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-playing', 'true');
  await expect.poll(async () => Number(await page.locator('.roll-playhead').getAttribute('data-at'))).toBeGreaterThan(.7);
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-playing', 'false', { timeout: 10_000 });  // the end
  await expect(page.locator('.roll-cursor')).toHaveAttribute('data-at', String(2 / 3));
  await type(page, 'i', 'Backspace');
  expect(await notes(page)).toEqual([]);
});

test('notes of other streams are faint; pressing one goes to its stream', async ({ page }) => {
  await open(page);
  const at = await plot(page);
  await click(page, at(.01, 72));
  await type(page, 's');
  await page.locator('.stream-list > button').click();
  await page.getByRole('button', { name: /^\S+\s+left$/ }).click();
  while (await page.locator('.stream-menu').isVisible()) { await page.keyboard.press('Escape'); await page.waitForTimeout(100); }
  await expect(page.locator('.roll')).toHaveAttribute('data-stream', 'left');
  await expect(page.locator('.roll-note.other')).toHaveCount(1);
  await click(page, at(.1, 72));
  await expect(page.locator('.roll')).toHaveAttribute('data-stream', 'right');
  await expect(page.locator('.roll-note.selected')).toHaveCount(1);
});

// ── Instruments, samples and files ──

/** A second of a 440 Hz tone. */
function tone() {
  const rate = 8000, out = Buffer.alloc(44 + rate * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + rate * 2, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(rate * 2, 40);
  for (let i = 0; i < rate; i++) out.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 16000), 44 + i * 2);
  return out;
}
const closeMenus = async (page: Page) => {
  while (await page.locator('.stream-menu').isVisible()) { await page.keyboard.press('Escape'); await page.waitForTimeout(100); }
};
async function save(page: Page, name: RegExp) {
  const download = page.waitForEvent('download');
  await type(page, 'e');
  await page.getByRole('button', { name }).click();
  const file = await download;
  await page.waitForTimeout(250);
  return { name: file.suggestedFilename(), data: readFileSync(await file.path()) };
}

test('a stream plays one of the app\'s instruments, or a sample from a file that the project keeps', async ({ page }) => {
  await open(page);
  const at = await plot(page);
  await click(page, at(.01, 72));
  await type(page, 's');
  await page.locator('.stream-instrument > button').click();
  await page.getByRole('button', { name: /Violin$/ }).click();
  await expect(page.locator('.stream-instrument > button')).toContainText('instrument: Violin');
  await page.locator('.stream-samples > button').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /from a file/ }).click();
  await (await chooser).setFiles({ name: 'bell-A4.wav', mimeType: 'audio/wav', buffer: tone() });
  await expect(page.locator('[data-field="message"]')).toHaveText('added bell-A4');
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await expect(page.locator('.stream-instrument > button')).toContainText('instrument: bell-A4');
  await closeMenus(page);
  await page.waitForTimeout(300);
  // Kept in the browser, and in the project file.
  await page.reload();
  await page.waitForTimeout(500);
  await page.keyboard.press('w');
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-focused', 'true');
  const file = await save(page, /save project/);
  expect(file.name).toBe('untitled.nha');
  expect(file.data.subarray(38, 38 + 35).toString()).toBe('application/vnd.nhacode.project+zip');
  expect(file.data.includes(tone().subarray(44, 400))).toBe(true);
  // A new project, then the file again.
  await type(page, 'e');
  await page.getByRole('button', { name: /new project/ }).click();
  await page.waitForTimeout(250);
  expect(await notes(page)).toEqual([]);
  await type(page, 'e');
  const reopen = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /open/ }).click();
  await (await reopen).setFiles({ name: 'mine.nha', mimeType: 'application/octet-stream', buffer: file.data });
  await expect(page.locator('[data-field="message"]')).toHaveText('opened mine.nha');
  expect(await notes(page)).toEqual(['0+0.25@72']);
  await page.waitForTimeout(250);
  await type(page, 's');
  await expect(page.locator('.stream-instrument > button')).toContainText('instrument: bell-A4');
});

test('a sample pack by address stays there; a project that names one asks before loading it', async ({ page }) => {
  const asked: string[] = [];
  await page.route('https://samples.example/**', async (route) => {
    asked.push(new URL(route.request().url()).pathname);
    const headers = { 'access-control-allow-origin': '*' };
    if (route.request().url().endsWith('pack.json')) {
      await route.fulfill({ headers, json: { format: 'nha.code.pack', version: 1, instruments: [{ id: 'bell', name: 'Bell', type: 'sampler', zones: [{ sample: 'a4.wav', root: 69 }] }] } });
    } else await route.fulfill({ headers, body: tone(), contentType: 'audio/wav' });
  });
  await open(page);
  const at = await plot(page);
  await type(page, 's');
  await page.locator('.stream-samples > button').click();
  await page.locator('.sample-address button').click();
  await expect(page.getByRole('textbox', { name: 'sample pack address' })).toBeFocused();
  await page.keyboard.type('https://samples.example/bell/pack.json');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  await page.getByRole('button', { name: /load$/ }).click();
  await expect(page.locator('[data-field="message"]')).toHaveText('added Bell');
  await closeMenus(page);
  await page.waitForTimeout(250);
  await click(page, at(.01, 69));
  await expect.poll(() => asked).toEqual(['/bell/pack.json', '/bell/a4.wav']);
  const { data } = await save(page, /save project/);
  // Another person opens it: nothing is fetched until they agree.
  await page.evaluate(() => localStorage.clear());
  asked.length = 0;
  await page.goto('about:blank');
  await open(page);
  await type(page, 'e');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /open/ }).click();
  await (await chooser).setFiles({ name: 'bell.nha', mimeType: 'application/octet-stream', buffer: data });
  const agree = page.getByRole('button', { name: /load samples from samples.example/ });
  await expect(agree).toBeVisible();
  await page.waitForTimeout(250);
  await type(page, 'p');
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-playing', 'true');
  await type(page, 'p');
  expect(asked).toEqual([]);
  await agree.click();
  await expect.poll(() => asked).toEqual(['/bell/a4.wav']);
  await expect(agree).toHaveCount(0);
});

test('exports MIDI, MusicXML, WAV and notes-only JSON', async ({ page }) => {
  await open(page);
  const at = await plot(page);
  await click(page, at(.01, 72));
  const midi = await save(page, /export midi/);
  expect([midi.name, midi.data.subarray(0, 4).toString()]).toEqual(['untitled.mid', 'MThd']);
  const xml = await save(page, /export musicxml/);
  expect(xml.data.toString()).toContain('<score-partwise');
  const json = JSON.parse((await save(page, /export json/)).data.toString());
  expect(json.measures[0].notes).toEqual([{ at: 0, len: 1, midi: 72 }]);
  const wav = await save(page, /export audio/);
  expect([wav.name, wav.data.subarray(0, 4).toString()]).toEqual(['untitled.wav', 'RIFF']);
  let loudest = 0;
  for (let i = 44; i + 1 < wav.data.length; i += 2) loudest = Math.max(loudest, Math.abs(wav.data.readInt16LE(i)));
  expect(loudest).toBeGreaterThan(29000);
});
