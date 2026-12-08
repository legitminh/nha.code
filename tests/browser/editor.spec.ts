import { expect, test, type Page } from '@playwright/test';

async function type(page: Page, ...keys: string[]) {
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(40);
  }
}
const notes = (page: Page) => page.locator('.editor-stream .sheet-note').evaluateAll((els) =>
  els.map((e) => `${e.textContent}@${(e as SVGElement).dataset.midi}/${(e as SVGElement).dataset.line}`));
/** Shows the editor from the views menu and enters its tools (the editor takes the keyboard). */
async function openEditor(page: Page) {
  await page.keyboard.press('v');
  await page.locator('.view-toggle[data-view="editor"] button').click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'views', exact: true })).toHaveCount(0);
  await page.waitForTimeout(100);
  await page.keyboard.press('w');
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-focused', 'true');
}
/** Types into a focused Keyflow NumberBox and applies it. */
async function enterNumber(page: Page, value: string) {
  await page.waitForTimeout(100);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
}

test('the editor opens from the toolbar with one measure and writes a timeframe at a time', async ({ page }) => {
  await page.goto('/');
  await openEditor(page);
  const editor = page.locator('.editor-screen');
  // Its tools are on the app's toolbar, all in one mode: digits write straight away.
  await expect(page.locator('.settings-bar')).toHaveAttribute('data-toolbar', 'pane');
  await expect(page.locator('.settings-bar .editor-toolbar')).toBeVisible();
  await expect(page.locator('.settings-bar .editor-toolbar').getByRole('button', { name: /add measure/ })).toBeVisible();
  await expect(page.locator('.editor-streams')).toHaveAttribute('data-measures', '1');
  // Notes are typed straight into the sheet: the toolbar has no 0–b buttons.
  await expect(page.locator('.editor-toolbar').getByRole('button', { name: /^[0-9ab]$/ })).toHaveCount(0);
  await expect(page.locator('.editor-cursor')).toHaveAttribute('data-cell', '0');
  // f shows like a tempo marking.
  await expect(editor.locator('.sheet-mark').first()).toHaveText('f=0.5');
  // w sets the duration's numerator and d its denominator (in measures), each one hex digit
  // typed with no Enter: d 2 is a half note. 3 writes it; Enter goes one step on (a half). d 4 back
  // to quarters, a Enter b Enter fills measure 1 (3-ab), and the next frame is in a new measure 2.
  await expect(editor).toHaveAttribute('data-duration', '1/4');
  await type(page, 'd');
  const picker = page.locator('.hex-picker');
  await expect(picker).toHaveAttribute('data-digits', '1');
  // One button per hex digit, named in base 10; the digit box shows the current value grayed.
  await expect(picker.locator('.hex-digits button')).toHaveCount(16);
  await expect(picker.locator('.hex-digits button').last()).toContainText('15');
  await expect(picker.locator('.hex-box')).toHaveText(['4']);
  await type(page, '2');
  await expect(picker).toHaveCount(0);
  await expect(editor).toHaveAttribute('data-duration', '1/2');
  await type(page, '3', 'Enter', 'd', '4');
  await type(page, 'a', 'Enter', 'b', 'Enter');
  expect(await notes(page)).toEqual(['3@72/0', 'a@79/0', 'b@80/0']);
  await expect(editor.locator('.hold')).toHaveCount(1);
  await expect(page.locator('.editor-streams')).toHaveAttribute('data-measures', '2');
  // h and l step the numerator (the denominator is only set with w): 1/4 is the shortest, l makes 2/4.
  await type(page, 'h');
  await expect(editor).toHaveAttribute('data-duration', '1/4');
  await type(page, 'l');
  await expect(editor).toHaveAttribute('data-duration', '2/4');
  await type(page, 'h');
  await expect(editor).toHaveAttribute('data-duration', '1/4');
  // While the editor has the keyboard, app shortcuts (k toggles the keyboard pane) do not fire: k raises the octave.
  await type(page, 'k');
  await expect(editor).toHaveAttribute('data-octave', '5');
  await expect(page.locator('.keyboard-view')).toHaveCount(1);
  // Space adds a digit box: d space 1 0 is a denominator of 16 (hex 10), applied on the second digit.
  await type(page, 'd', 'Space');
  await expect(picker.locator('.hex-box')).toHaveText(['0', '4']);
  await type(page, '1');
  await expect(picker).toHaveAttribute('data-typed', '1');
  await type(page, '0');
  await expect(editor).toHaveAttribute('data-duration', '1/16');
  // The octave goes up to 7: 8–f are disabled.
  await type(page, 'o');
  await expect(picker.locator('.hex-digits button').nth(7)).toBeEnabled();
  await expect(picker.locator('.hex-digits button').nth(8)).toBeDisabled();
  await type(page, 'Escape');
  await expect(editor).toHaveAttribute('data-octave', '5');
});

test('digits stack a chord; typing on a note replaces it, i inserts; h, l, j, k change the selected note', async ({ page }) => {
  await page.goto('/');
  await openEditor(page);
  // o opens the octave field: 5, then 4 writes in octave 5; the cursor waits above it, at the end of the frame.
  await type(page, 'o', '5');
  await expect(page.locator('[data-field="octave"]')).toHaveAttribute('data-value', '5');
  await type(page, '4');
  const cursor = page.locator('.editor-cursor');
  await expect(cursor).toHaveAttribute('data-line', '1');
  // Up (octave 0 on top: the lower note) selects the 4; a key replaces it in its own octave.
  await type(page, 'ArrowUp', '6');
  expect(await notes(page)).toEqual(['6@87/0']);
  await expect(cursor).toHaveAttribute('data-line', '0');
  // i o 4 3: insert a 3 of octave 4 below it; the cursor stays on the 6.
  await type(page, 'i', 'o', '4');
  await type(page, '3');
  expect(await notes(page)).toEqual(['3@72/0', '6@87/1']);
  await expect(cursor).toHaveAttribute('data-line', '1');
  // j lowers the selected 6 an octave (still above the 3); k raises it back.
  await type(page, 'j');
  expect(await notes(page)).toEqual(['3@72/0', '6@75/1']);
  await type(page, 'k');
  expect(await notes(page)).toEqual(['3@72/0', '6@87/1']);
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-octave', '4');
  // l and h step the selected note's numerator: 2/4, 3/4, then 2/4 again.
  const duration = page.locator('[data-field="duration"]');
  const holds = page.locator('.editor-stream .hold');
  await type(page, 'l');
  await expect(duration).toHaveAttribute('data-value', '2/4');
  await expect(holds).toHaveCount(1);
  await type(page, 'l');
  await expect(duration).toHaveAttribute('data-value', '3/4');
  await expect(holds).toHaveCount(2);
  await type(page, 'h');
  await expect(duration).toHaveAttribute('data-value', '2/4');
  await expect(holds).toHaveCount(1);
  // w 3 sets it to three quarters, w 1 back to one.
  await type(page, 'w', '3');
  await expect(duration).toHaveAttribute('data-value', '3/4');
  await type(page, 'w', '1');
  await type(page, 'ArrowDown', 'Enter', '7');
  await expect(cursor).toHaveAttribute('data-cell', '1');
  // Backspace: the 7, then (its frame now empty) the previous frame's top note, the 6.
  await type(page, 'Backspace', 'Backspace');
  expect(await notes(page)).toEqual(['3@72/0']);
  await expect(cursor).toHaveAttribute('data-line', '1');
  await expect(cursor).toHaveAttribute('data-cell', '0');
  // On the 5 (Up goes to the lower note), backspace deletes the 3 before it,
  // and the 5 moves down to line 0 with the cursor on it.
  await type(page, '5', 'ArrowUp', 'Backspace');
  expect(await notes(page)).toEqual(['5@74/0']);
  await expect(cursor).toHaveAttribute('data-line', '0');
  // - no longer lengthens (l does): nothing changes.
  await type(page, '-');
  await expect(page.locator('.editor-stream .hold')).toHaveCount(0);
  expect(await notes(page)).toEqual(['5@74/0']);
});

test('the keyboard pane writes into the editor in its own octave', async ({ page }) => {
  await page.goto('/');
  await openEditor(page);
  await page.locator('[data-note="2-7"]').click();
  expect(await notes(page)).toEqual(['7@52/0']);
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-octave', '2');
  // Back on the 7, a single key replaces it.
  await type(page, 'ArrowLeft');
  await expect(page.locator('.editor-cursor')).toHaveAttribute('data-line', '0');
  await page.locator('[data-note="3-2"]').click();
  expect(await notes(page)).toEqual(['2@59/0']);
  await expect(page.locator('.editor-cursor')).toHaveAttribute('data-cell', '0');
});

test('triplets over quarters, measure frequency, two streams, export and reload', async ({ page }) => {
  await page.goto('/');
  await openEditor(page);
  // After 3 the cursor waits on line 1; back to the measure's start on that line.
  await type(page, '0', 'Enter', '1', 'Enter', '2', 'Enter', '3', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft');
  // Triplets over the quarters (d 3): the measure takes 12 cells; there are no resolution fields.
  await expect(page.getByRole('textbox', { name: /resolution/ })).toHaveCount(0);
  await type(page, 'd', '3');
  await type(page, '7', 'Enter', '8', 'Enter', '9', 'Enter');
  expect((await notes(page)).filter((note) => note.endsWith('/1'))).toEqual(['7@76/1', '8@77/1', '9@78/1']);
  // f sets measures per second for this measure.
  await type(page, 'g');
  await enterNumber(page, '1');
  // Jumping to a measure opens the line field next; Escape keeps the line.
  await expect(page.locator('.editor-info textarea:focus, .editor-info input:focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  // Keyflow drops a key pressed in the same instant a field closes; people do not type that fast.
  await page.waitForTimeout(150);
  // f takes a fraction too: 1/4 is 0.25.
  await type(page, 'f');
  await enterNumber(page, '1/4');
  await expect(page.locator('.editor-screen .sheet-mark').first()).toHaveText('f=0.25');
  // Both hands show; the stream menu (s) picks the left hand to edit.
  await expect(page.locator('.editor-stream')).toHaveCount(2);
  await type(page, 's');
  await page.locator('.stream-list > button').click();
  await page.getByRole('button', { name: /^\S+\s+left$/ }).click();
  await expect(page.locator('[data-field="stream"]')).toHaveText('left');
  while (await page.locator('.stream-menu').isVisible()) { await page.keyboard.press('Escape'); await page.waitForTimeout(100); }
  await type(page, 'b');
  const download = page.waitForEvent('download');
  await type(page, 'e');
  await page.getByRole('button', { name: /export json/ }).click();
  const file = await download;
  const song = JSON.parse(await (await file.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString('utf8')));
  expect(song.version).toBe(2);
  expect(song.measures[0]).toMatchObject({ resolution: 12, f: 0.25 });
  expect(song.measures[0].levels).toBeUndefined();
  expect(song.measures[0].notes.filter((note: { level?: number }) => note.level === 1).map((note: { at: number }) => note.at)).toEqual([0, 4, 8]);
  expect(song.measures[0].notes.some((note: { hand?: string }) => note.hand === 'left')).toBe(true);
  // The project is saved in the browser.
  await page.reload();
  await expect(page.locator('.editor-stream')).toHaveCount(2);
  expect((await notes(page)).length).toBe(8);
});

test('the stream menu adds, renames, hides and mutes streams; Up and Down cross into the next stream', async ({ page }) => {
  await page.goto('/');
  await openEditor(page);
  const streams = page.locator('.editor-stream');
  await expect(streams).toHaveCount(2);
  await expect(streams.first()).toHaveAttribute('data-hand', 'left');
  // On the right hand's 3, Up (the lower note, above on screen) goes on into the left hand.
  await type(page, '3', 'ArrowUp');
  await expect(page.locator('.editor-stream[data-hand="right"] .editor-cursor')).toHaveCount(1);
  await type(page, 'ArrowUp');
  await expect(page.locator('.editor-stream[data-hand="left"] .editor-cursor')).toHaveCount(1);
  await type(page, 'ArrowDown');
  await expect(page.locator('.editor-stream[data-hand="right"] .editor-cursor')).toHaveCount(1);
  // s: the stream menu. Add a stream (after the right hand; the cursor goes there) and rename it.
  await type(page, 's');
  await expect(page.locator('[data-field="target"]')).toHaveText('current: right');
  await page.getByRole('button', { name: /add stream$/ }).click();
  await expect(page.locator('[data-field="target"]')).toHaveText('current: stream 1');
  await page.locator('.stream-rename button').click();
  await page.waitForTimeout(100);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('melody');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-field="target"]')).toHaveText('current: melody');
  // Mute (the speaker crossed out), then hide it: the cursor goes to a shown stream.
  await page.getByRole('button', { name: /mute$/ }).click();
  await expect(page.getByRole('button', { name: /unmute$/ })).toHaveCount(1);
  await page.getByRole('button', { name: /hide$/ }).click();
  while (await page.locator('.stream-menu').isVisible()) { await page.keyboard.press('Escape'); await page.waitForTimeout(100); }
  await expect(streams).toHaveCount(2);
  await expect(page.locator('[data-field="stream"]')).toHaveText('left');
  // Saved with the project.
  await page.reload();
  await expect(page.locator('.editor-stream')).toHaveCount(2);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('nhacode:editor:project')!).streams.children.map((node: { name: string; hidden?: boolean; muted?: boolean }) => [node.name, !!node.hidden, !!node.muted]));
  expect(saved).toEqual([['left', false, false], ['right', false, false], ['melody', true, true]]);
});

test('delete in the stream menu removes a stream; one with notes takes a second press', async ({ page }) => {
  await page.goto('/');
  await openEditor(page);
  await type(page, 's');
  await page.getByRole('button', { name: /add stream$/ }).click();
  while (await page.locator('.stream-menu').isVisible()) { await page.keyboard.press('Escape'); await page.waitForTimeout(100); }
  await expect(page.locator('.editor-stream')).toHaveCount(3);
  await type(page, '5');
  await type(page, 's');
  await page.locator('.stream-menu').getByRole('button', { name: /delete$/ }).click();
  await expect(page.getByRole('button', { name: /delete \(press again\)$/ })).toHaveCount(1);
  await expect(page.locator('.editor-stream')).toHaveCount(3);
  await page.getByRole('button', { name: /delete \(press again\)$/ }).click();
  await expect(page.locator('[data-field="target"]')).toHaveText('current: left');
  while (await page.locator('.stream-menu').isVisible()) { await page.keyboard.press('Escape'); await page.waitForTimeout(100); }
  await expect(page.locator('.editor-stream')).toHaveCount(2);
  await expect(page.locator('[data-field="message"]')).toHaveText('deleted stream stream 1');
});

test('holding keyboard-pane keys plays live from the cursor: unconfirmed cells show half opaque, release writes', async ({ page }) => {
  // A fake clock makes the hold exactly 2.75 cells, however slow the machine is.
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.goto('/');
  await openEditor(page);
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-focused', 'true');
  const live = () => page.locator('.editor-stream [data-live]').evaluateAll((els) => els.map((e) => (e as SVGElement).dataset.live));
  // Hold 5.0 (keyboard on the focused key) and 5.b (mouse): f=0.5, resolution 4, half a second a cell.
  // Time stands still except when the test moves it.
  await page.clock.pauseAt(new Date('2026-01-01T01:00:00Z'));
  await page.locator('[data-note="5-0"] button').focus();
  await page.keyboard.down('Enter');
  const box = (await page.locator('[data-note="5-11"]').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.clock.runFor(1375);
  // Each note: digit and first dash confirmed, the third cell's dash not yet (2.75 rounds to 3).
  await expect.poll(live).toEqual(['confirmed', 'confirmed', 'unconfirmed', 'confirmed', 'confirmed', 'unconfirmed']);
  await expect(page.locator('.live-head')).toHaveCount(1);
  await page.mouse.up();
  await page.keyboard.up('Enter');
  await expect(page.locator('.live-head')).toHaveCount(0);
  expect(await live()).toEqual([]);
  expect(await notes(page)).toEqual(['0@81/0', 'b@92/1']);
  await expect(page.locator('.editor-stream .hold')).toHaveCount(4);
  await expect(page.locator('.editor-cursor')).toHaveAttribute('data-cell', '3');
});

test('p plays the project from the cursor without moving it; p again stops and the cursor is back', async ({ page }) => {
  await page.goto('/');
  await openEditor(page);
  const editor = page.locator('.editor-screen');
  // Two measures of quarters; the cursor goes back to measure 2, cell 2.
  await type(page, '0', 'Enter', '1', 'Enter', '2', 'Enter', '3', 'Enter', '4', 'Enter', '5', 'Enter', '6', 'Enter', '7', 'Enter',
    'ArrowLeft', 'ArrowLeft', 'ArrowLeft');
  const cursor = page.locator('.editor-cursor');
  await expect(cursor).toHaveAttribute('data-measure', '1');
  await expect(cursor).toHaveAttribute('data-cell', '1');
  await type(page, 'p');
  await expect(editor).toHaveAttribute('data-playing', 'true');
  // The playhead (a highlight like the cursor) starts at the cursor; the cursor itself is hidden.
  await expect(page.locator('.editor-playhead')).toHaveAttribute('data-measure', '1');
  await expect(cursor).toHaveCount(0);
  await type(page, 'p');
  await expect(editor).toHaveAttribute('data-playing', 'false');
  await expect(page.locator('.editor-playhead')).toHaveCount(0);
  await expect(cursor).toHaveAttribute('data-measure', '1');
  await expect(cursor).toHaveAttribute('data-cell', '1');
  // The playback menu (y): start from the beginning instead.
  await type(page, 'y');
  await page.getByRole('button', { name: /beginning/ }).click();
  await page.waitForTimeout(150);
  await type(page, 'p');
  await expect(page.locator('.editor-playhead')).toHaveAttribute('data-measure', '0');
  // Moving the cursor ends playback.
  await type(page, 'ArrowRight');
  await expect(editor).toHaveAttribute('data-playing', 'false');
  await expect(cursor).toHaveAttribute('data-cell', '2');
});

test('the toolbar shows the app tools or the active pane tools; Escape and the mouse switch them', async ({ page }) => {
  await page.goto('/');
  const bar = page.locator('.settings-bar');
  // App tools: settings, views, and an enter button for each shown pane with tools.
  await expect(bar).toHaveAttribute('data-toolbar', 'app');
  await expect(bar.getByRole('button', { name: 'settings', exact: true })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'views', exact: true })).toBeVisible();
  await expect(page.locator('.pane-enter')).toHaveCount(0);
  await page.keyboard.press('v');
  await page.keyboard.press('s');
  await page.keyboard.press('w');
  await page.keyboard.press('Escape');
  await expect(page.locator('.pane-enter')).toHaveCount(2);
  // The editor's tools; Escape gives the keyboard back to the app tools.
  await page.waitForTimeout(100);
  await page.keyboard.press('w');
  await expect(bar).toHaveAttribute('data-active', 'editor');
  await expect(bar.getByRole('button', { name: 'settings', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(bar).toHaveAttribute('data-toolbar', 'app');
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-focused', 'false');
  // The sheet's tools; moving the mouse onto the editor shows (and focuses) the editor's instead.
  await page.keyboard.press('s');
  await expect(bar).toHaveAttribute('data-active', 'sheet');
  await expect(page.locator('.song-select')).toBeVisible();
  const box = (await page.locator('.editor-scroll').boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 10);
  await expect(bar).toHaveAttribute('data-active', 'editor');
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-focused', 'true');
  await expect(page.locator('.song-select')).toHaveCount(0);
  const sheet = (await page.locator('.sheet-view').boundingBox())!;
  await page.mouse.move(sheet.x + sheet.width / 2, sheet.y + sheet.height / 2);
  await expect(bar).toHaveAttribute('data-active', 'sheet');
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-focused', 'false');
  await page.keyboard.press('Escape');
  await expect(bar).toHaveAttribute('data-toolbar', 'app');
});

test('the project menu imports MIDI, MusicXML and .mxl scores into the editor', async ({ page }) => {
  await page.goto('/');
  await openEditor(page);
  async function importFile(path: string) {
    await page.keyboard.press('e');
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /import/ }).click();
    await (await chooser).setFiles(path);
    await expect(page.locator('[data-field="message"]')).toContainText('imported');
  }
  // MusicXML: a chord, a tie over the barline (a dash, not a second 7) and a left hand.
  for (const file of ['tests/fixtures/tied-chords.musicxml', 'tests/fixtures/tied-chords.mxl']) {
    await importFile(file);
    await expect(page.locator('.editor-streams')).toHaveAttribute('data-measures', '2');
    await expect(page.locator('.editor-stream')).toHaveCount(2);  // two hands
    const midis = await page.locator('.editor-stream .sheet-note').evaluateAll((els) => els.map((e) => Number((e as SVGElement).dataset.midi)).sort((a, b) => a - b));
    expect(midis).toEqual([43, 48, 72, 74, 76, 78, 79]);
    await expect(page.locator('.editor-screen .sheet-mark').first()).toHaveText('f=0.5');
  }
  // MIDI: a song from the library's imports, 53 measures.
  await importFile('scripts/imports/rubia.mid');
  await expect(page.locator('.editor-streams')).toHaveAttribute('data-measures', '53');
  // The project keeps the file's name as its title (MIDI has none) and plays like any project.
  await page.keyboard.press('p');
  await expect(page.locator('.editor-screen')).toHaveAttribute('data-playing', 'true');
});

test('transposed, the editor runs down the page: Up and Down step frames, Left and Right step notes', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('nhacode:sheet:transposed', 'true'));
  await page.reload();
  await openEditor(page);
  await expect(page.locator('.editor-streams')).toHaveAttribute('data-transposed', 'true');
  await type(page, '3', 'Enter', '5', '7');
  const cursor = page.locator('.editor-cursor');
  await expect(cursor).toHaveAttribute('data-cell', '1');
  // 5 is written below 3 (the next frame), 7 right of 5 (higher in the frame).
  const at = (digit: string) => page.locator('.editor-stream .sheet-note', { hasText: digit }).boundingBox();
  const [three, five, seven] = [await at('3'), await at('5'), await at('7')];
  expect(five!.y).toBeGreaterThan(three!.y);
  expect(Math.abs(seven!.y - five!.y)).toBeLessThan(2);
  expect(seven!.x).toBeGreaterThan(five!.x);
  // Left goes to the lower note of the frame (the 7, from the slot above it); Up to the previous frame.
  await expect(cursor).toHaveAttribute('data-line', '2');
  await type(page, 'ArrowLeft');
  await expect(cursor).toHaveAttribute('data-line', '1');
  await type(page, 'ArrowUp');
  await expect(cursor).toHaveAttribute('data-cell', '0');
  await type(page, 'ArrowDown');
  await expect(cursor).toHaveAttribute('data-cell', '1');
});

test('the editor scrolls in its own Keyflow viewport, apart from the sheet', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nhacode:view:sheet', 'true'));
  await page.goto('/');
  await openEditor(page);
  const editor = page.locator('.editor-scroll [data-keyflow-scroll-viewport]');
  const sheet = page.locator('.sheet-scroll [data-keyflow-scroll-viewport]');
  await expect(editor).toHaveCount(1);
  await expect(sheet).toHaveCount(1);
  const box = (await sheet.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => sheet.evaluate((node) => node.scrollTop + node.scrollLeft)).toBeGreaterThan(0);
  expect(await editor.evaluate((node) => node.scrollTop + node.scrollLeft)).toBe(0);
});

test('the timeframe menu (t) adds a grace frame before the cursor and skips a frame', async ({ page }) => {
  await page.goto('/');
  await openEditor(page);
  const cursor = page.locator('.editor-cursor');
  await type(page, '5', 'Enter', 'Enter', '6');
  // The cursor waits above the 6, in its frame (the third quarter).
  await expect(cursor).toHaveAttribute('data-cell', '2');
  // A grace frame before the 6: the cursor goes into it, and a grace note is written there.
  await type(page, 't');
  await page.getByRole('button', { name: 'add grace frame' }).click();
  await page.waitForTimeout(150);
  await expect(cursor).toHaveAttribute('data-grace', '0');
  await type(page, '3');
  await expect(page.locator('.editor-stream .sheet-note[data-midi="72"]')).toHaveCount(1);
  // Left out of the grace frame, onto the rest before it: skip it (a tall cross), then unskip.
  await type(page, 'ArrowLeft');
  await expect(cursor).not.toHaveAttribute('data-grace', /./);
  await expect(cursor).toHaveAttribute('data-cell', '1');
  await type(page, 't');
  await page.getByRole('button', { name: /skip/ }).click();
  await page.waitForTimeout(150);
  // The whole measure is shorter: every stream shows the cross.
  await expect(page.locator('.editor-stream[data-hand="right"] .deleted-frame')).toHaveCount(1);
  await expect(page.locator('.editor-stream .deleted-frame')).toHaveCount(await page.locator('.editor-stream').count());
  await type(page, 't');
  await page.getByRole('button', { name: /skip/ }).click();
  await page.waitForTimeout(150);
  await expect(page.locator('.editor-stream .deleted-frame')).toHaveCount(0);
});
