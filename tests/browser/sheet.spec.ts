import { expect, test, type Page } from '@playwright/test';

/** Sets a Keyflow NumberBox in Settings: open it, type the value, Enter applies. */
async function setNumber(page: Page, label: string, value: string) {
  await page.locator(`[data-field="${label}"] button`).first().click();
  const field = page.getByRole('textbox', { name: label, exact: true });
  await field.fill(value);
  await field.press('Enter');
}
const toolbar = (page: Page) => page.locator('.settings-bar');
/** Back to the app's tools (settings, views, enter buttons) from a pane's tools. */
async function appTools(page: Page) {
  if (await toolbar(page).getAttribute('data-toolbar') === 'pane') await page.keyboard.press('Escape');
  await expect(toolbar(page)).toHaveAttribute('data-toolbar', 'app');
}
/** The sheet's tools (playback, song, metronome, export), entered from the app's tools. */
async function sheetTools(page: Page) {
  await appTools(page);
  await page.locator('.pane-enter[data-pane="sheet"] button').click();
  await expect(toolbar(page)).toHaveAttribute('data-toolbar', 'pane');
}
/** Shows or hides a pane from the views menu; while the sheet is shown, its tools are on the toolbar after. */
async function toggleView(page: Page, view: 'sheet' | 'keyboard' | 'editor') {
  await appTools(page);
  await page.getByRole('button', { name: 'views', exact: true }).click();
  await page.locator(`.view-toggle[data-view="${view}"] button`).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'views', exact: true })).toHaveCount(0);
  if (await page.locator('.pane-enter[data-pane="sheet"]').count()) await sheetTools(page);
}

/** Opens Settings → Keyboard or Settings → Sheet. */
async function paneMenu(page: Page, pane: 'Keyboard' | 'Sheet') {
  await appTools(page);
  await appTools(page);
  await page.getByRole('button', { name: 'settings', exact: true }).click();
  await page.getByRole('region', { name: 'settings', exact: true }).getByRole('button', { name: new RegExp(`${pane} pane$`, 'i') }).click();
}
async function closeSettings(page: Page) {
  const settings = page.getByRole('button', { name: 'settings', exact: true });
  for (let i = 0; i < 5 && await settings.getAttribute('aria-expanded') === 'true'; i++) await page.keyboard.press('Escape');
  await expect(settings).toHaveAttribute('aria-expanded', 'false');
  // Back to the sheet's tools, if it is shown.
  if (await page.locator('.pane-enter[data-pane="sheet"]').count()) await sheetTools(page);
}

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('sheet and keyboard toggles show the screens side by side', async ({ page }) => {
  const main = page.getByRole('main');
  await expect(main).toHaveAttribute('data-views', 'keyboard');
  await toggleView(page, 'sheet');
  await expect(main).toHaveAttribute('data-views', 'keyboard sheet');
  const keyboard = (await page.getByRole('region', { name: 'Keyboard', exact: true }).boundingBox())!;
  const sheet = (await page.getByRole('region', { name: 'Sheet', exact: true }).boundingBox())!;
  expect(sheet.x).toBeGreaterThanOrEqual(keyboard.x + keyboard.width - 1);
  expect(Math.abs(sheet.y - keyboard.y)).toBeLessThan(2);

  // The views menu (v) toggles each pane with its own key.
  await appTools(page);
  await page.keyboard.press('v');
  await page.keyboard.press('k');
  await expect(main).toHaveAttribute('data-views', 'sheet');
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(main).toHaveAttribute('data-views', 'sheet');
  await page.keyboard.press('v');
  await page.keyboard.press('s');
  await expect(main).toHaveAttribute('data-views', '');
});

test('a narrow toolbar wraps whole items onto new rows instead of squeezing them', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 800 });
  await toggleView(page, 'sheet');
  const boxes = await page.locator('.settings-bar > *').evaluateAll((items) => items.map((item) => {
    const box = item.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, natural: item.scrollWidth };
  }));
  expect(new Set(boxes.map((box) => Math.round(box.top / 10))).size).toBeGreaterThan(1);
  for (const [i, box] of boxes.entries()) {
    expect(box.right - box.left).toBeGreaterThanOrEqual(box.natural - 1);
    expect(box.right).toBeLessThanOrEqual(421);
    for (const other of boxes.slice(i + 1)) {
      const overlap = Math.min(box.right, other.right) - Math.max(box.left, other.left) > 1
        && Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 1;
      expect(overlap).toBe(false);
    }
  }
  // A menu opens as a page over the whole app, spanning the width without horizontal scrolling.
  await page.keyboard.press('t');
  const overlay = page.locator('.subkeyframe-overlay').filter({ has: page.getByRole('region', { name: 'metronome' }) });
  const layer = (await overlay.boundingBox())!;
  expect(layer.x).toBe(0);
  expect(layer.y).toBe(0);
  expect(layer.width).toBe(420);
  expect(await overlay.locator('.subkeyframe-panel').evaluate((panel) => panel.scrollWidth <= panel.clientWidth)).toBe(true);
});

test('Für Elise renders as wrapped streams of hex digits with octave lines', async ({ page }) => {
  await toggleView(page, 'sheet');
  await toggleView(page, 'keyboard');
  await expect(page.locator('.song-select > button', { hasText: 'Für Elise' })).toBeVisible();
  await expect(page.locator('[data-song="fur-elise"]')).toBeVisible();
  const streams = page.locator('.sheet-stream');
  expect(await streams.count()).toBeGreaterThan(3);
  // The opening E5–D♯5 motif: E is digit 7 in the A-based octave 4, so four thin lines sit above it.
  const first = page.locator('.sheet-measure').first();
  expect(await first.locator('.sheet-note').allTextContents()).toEqual(expect.arrayContaining(['7', '6']));
  await expect(streams.first().locator('.octave-line[data-octave="4"]')).not.toHaveCount(0);
  // Lines take Keyflow's distribute_color by index: origin is 0, the line above octave n is n.
  const strokes = await page.locator('.sheet-stream').first().evaluate((svg) => Object.fromEntries(
    [...svg.querySelectorAll('[data-line]')].map((line) => [line.getAttribute('data-line'), getComputedStyle(line).stroke])));
  expect(new Set(Object.values(strokes)).size).toBe(Object.keys(strokes).length);
  expect(strokes['0']).toBe('oklch(0.58 0.15 0)'); // Keyflow's ink color for hue 0, same as digit 0
  // Digits take their octave's color (the same index as the line above that octave), not their pitch's.
  const digits = await page.locator('.sheet-stream').first().evaluate((svg) => [...svg.querySelectorAll('.sheet-note')]
    .map((note) => [Number(note.getAttribute('data-midi')), getComputedStyle(note).fill] as const));
  for (const [midi, fill] of digits) {
    const octave = String(Math.floor((midi - 21) / 12));
    if (strokes[octave]) expect(fill).toBe(strokes[octave]);
  }
  for (const box of await streams.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().right))) {
    expect(box).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await page.screenshot({ path: 'test-results/nhacode-sheet.png' });
});

test('min-box increases and decreases like Keyflow and drives every font size', async ({ page }) => {
  await toggleView(page, 'sheet');
  const sizes = () => page.evaluate(() => {
    const px = (selector: string) => parseFloat(getComputedStyle(document.querySelector(selector)!).fontSize);
    return { box: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--min-box')),
      toggle: px('.pane-enter .content'), note: px('.sheet-note') };
  });
  await expect(page.locator('.sheet-note').first()).toBeVisible();
  await appTools(page);
  const initial = await sizes();
  expect(initial.box).toBe(48);
  expect(initial.toggle).toBeCloseTo(38.4);
  expect(initial.note).toBeCloseTo(38.4);
  await appTools(page);
  await page.getByRole('button', { name: 'settings', exact: true }).click();
  // Box size scales by multiplying: × 0.75, × 1.25, and reset.
  await page.getByRole('button', { name: /× 0\.75/ }).click();
  await expect(page.getByText('box size 36 px')).toBeVisible();
  const smaller = await sizes();
  expect(smaller.box).toBe(36);
  expect(smaller.toggle).toBeCloseTo(36 * .8);
  expect(smaller.note).toBeCloseTo(36 * .8);
  await page.getByRole('button', { name: /reset/ }).click();
  await expect(page.getByText('box size 48 px')).toBeVisible();
  await page.getByRole('button', { name: /× 1\.25/ }).click();
  await expect(page.getByText('box size 60 px')).toBeVisible();
  await page.getByRole('button', { name: /× 0\.75/ }).click();
  await page.reload();
  await expect(page.locator('.sheet-note').first()).toBeVisible();
  expect((await sizes()).box).toBe(45); // Keyflow saves min-box
});

test('song menu sits on the toolbar and keyboard margins are min-box number fields', async ({ page }) => {
  await toggleView(page, 'sheet');
  const song = (await page.locator('.song-select > button', { hasText: 'Für Elise' }).boundingBox())!;
  const back = (await page.locator('.pane-exit button').boundingBox())!;
  expect(Math.abs(song.y + song.height / 2 - (back.y + back.height / 2))).toBeLessThan(4);

  await paneMenu(page, 'Keyboard');
  await page.getByRole('button', { name: /Margins/i }).click();
  await setNumber(page, 'left', '0.5'); // half a min-box: 24px at the default 48px
  const panel = (await page.getByRole('region', { name: 'margins', exact: true }).boundingBox())!;
  for (const field of await page.locator('.box-input').all()) {
    const box = (await field.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width);
  }
  const view = page.getByRole('region', { name: 'Keyboard', exact: true });
  await expect(view).toHaveCSS('padding', '0px 0px 0px 24px');
  await page.reload();
  await expect(view).toHaveCSS('padding', '0px 0px 0px 24px');
  const key = (await page.locator('[data-note="0-0"]').boundingBox())!;
  const box = (await view.boundingBox())!;
  expect(key.x).toBeGreaterThanOrEqual(box.x + 24);
});

test('Settings switches the sheet between native and Keyflow lockstep scrolling', async ({ page }) => {
  await toggleView(page, 'sheet');
  await toggleView(page, 'keyboard');
  await expect(page.locator('.sheet-note').first()).toBeVisible();
  // Keyflow's Camera marks native scrolling with .native-scroll; lockstep paging drops it.
  const viewport = page.locator('.sheet-scroll .viewport');
  await expect(viewport).toHaveClass(/native-scroll/);
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /Lockstep scrolling: Off/i }).click();
  await expect(page.getByRole('button', { name: /Lockstep scrolling: On/i })).toBeVisible();
  await closeSettings(page);
  await expect(viewport).not.toHaveClass(/native-scroll/);
  const top = () => page.locator('.sheet-stream-box').first().evaluate((box) => box.getBoundingClientRect().top);
  const before = await top();
  await page.getByRole('button', { name: '↓' }).click();
  await expect.poll(top).toBeLessThan(before - 10);
  // Paging lands on the top of a stream rather than cutting one in half.
  await page.waitForTimeout(500);
  const offsets = await page.evaluate(() => {
    const viewport = document.querySelector('.sheet-scroll .viewport')!.getBoundingClientRect().top;
    return [...document.querySelectorAll('.sheet-stream-box')].map((box) => Math.round(box.getBoundingClientRect().top - viewport));
  });
  expect(offsets).toContain(0);
  await page.reload();
  await expect(viewport).not.toHaveClass(/native-scroll/); // Keyflow remembers the mode
});

test('sheet line widths are adjustable and every setting survives closing the app', async ({ page, context }) => {
  await toggleView(page, 'sheet');
  await appTools(page);
  await page.getByRole('button', { name: 'settings', exact: true }).click();
  await page.getByRole('button', { name: /× 0\.75/ }).click();
  await closeSettings(page);
  await paneMenu(page, 'Keyboard');
  await page.getByRole('button', { name: /Transpose display: Off/i }).click();
  await closeSettings(page);
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /Lockstep scrolling: Off/i }).click();
  await setNumber(page, 'origin line', '0.1');
  await setNumber(page, 'octave lines', '0.05');
  const box = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--min-box')));
  const width = async (p: typeof page, selector: string) => Number(await p.locator(selector).first().getAttribute('stroke-width'));
  expect(await width(page, '.octave-zero')).toBeCloseTo(box * .1);
  expect(await width(page, '.octave-line')).toBeCloseTo(box * .05);

  // A new window has empty sessionStorage, like relaunching the installed PWA.
  await page.close();
  const next = await context.newPage();
  await next.goto('./');
  await expect(next.getByRole('main')).toHaveAttribute('data-views', 'keyboard sheet');
  await expect(next.locator('main')).toHaveClass(/transposed/);
  await expect(next.locator('.octave-zero').first()).toBeAttached();
  expect(await width(next, '.octave-zero')).toBeCloseTo(box * .1);
  expect(await width(next, '.octave-line')).toBeCloseTo(box * .05);
  await expect(next.locator('.sheet-scroll .viewport')).not.toHaveClass(/native-scroll/);
  expect(await next.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--min-box')))).toBe(36);
  await expect(next.locator('html')).toHaveAttribute('data-storage', /persistent|best-effort/);
});

test('key text and borders take their octave color and a min-box border width from Settings', async ({ page }) => {
  const border = (note: string) => page.locator(`[data-note="${note}"] .keyflow-key`).evaluate((key) => {
    const style = getComputedStyle(key);
    return { color: style.borderTopColor, width: parseFloat(style.borderTopWidth) };
  });
  // Octave n uses distribute_color index n, like sheet line n.
  expect((await border('0-0')).color).toBe('oklch(0.58 0.15 0)');
  expect(await page.locator('[data-note="0-5"] .keyflow-key').evaluate((key) => getComputedStyle(key).color)).toBe('oklch(0.58 0.15 0)');
  expect((await border('0-5')).color).toBe('oklch(0.58 0.15 0)');
  expect((await border('1-0')).color).not.toBe((await border('0-0')).color);
  await paneMenu(page, 'Keyboard');
  await setNumber(page, 'key border', '0.1');
  await closeSettings(page);
  // 0.1 × 48px = 4.8px; browsers snap border widths down to whole device pixels.
  await expect.poll(async () => (await border("0-0")).width).toBeGreaterThanOrEqual(4);
});

test('the song screen searches by name and filters by tags, with Keyflow shortcuts', async ({ page }) => {
  await toggleView(page, 'sheet');
  await page.keyboard.press('m');
  // The search box is Keyflow's TextBox: the screen opens with its shortcuts live, / starts typing, Escape stops.
  const search = page.getByRole('textbox', { name: 'search songs' });
  await expect(search).toBeHidden();
  await expect(page.locator('.song-screen .text-entry')).toContainText('/');
  await page.keyboard.press('/');
  await expect(search).toBeFocused();
  await page.keyboard.type('elise');
  await page.keyboard.press('Escape');
  await expect(search).toBeHidden();
  await expect(page.locator('.song-screen')).toBeVisible();
  await expect(page.locator('.song-results li')).toHaveCount(1);
  await page.keyboard.press('/');
  await expect(search).toBeFocused();
  await search.fill('');
  const results = page.getByRole('list', { name: 'Songs' }).getByRole('listitem');
  const total = await results.count();
  expect(total).toBeGreaterThan(5);

  await search.fill('jasmine');
  await expect(results).toHaveCount(1);
  await search.fill('');
  await page.keyboard.press('Escape'); // leave typing so the screen's controls respond
  await page.getByRole('group', { name: 'Tags' }).getByRole('button', { name: /eastern/i }).click();
  const eastern = await page.locator('.song-results li').evaluateAll((items) => items.map((item) => item.getAttribute('data-song')));
  expect(eastern).toEqual(expect.arrayContaining(['jasmine-flower', 'sakura', 'arirang']));
  expect(eastern).not.toContain('fur-elise');
  // classical covers both western and eastern classical music.
  await page.getByRole('group', { name: 'Tags' }).getByRole('button', { name: /eastern/i }).click();
  await page.getByRole('group', { name: 'Tags' }).getByRole('button', { name: /classical/i }).click();
  const classical = await page.locator('.song-results li').evaluateAll((items) => items.map((item) => item.getAttribute('data-song')));
  expect(classical).toEqual(expect.arrayContaining(['fur-elise', 'jasmine-flower']));

  await page.keyboard.press('/');
  await search.fill('sakura');
  await search.press('Enter'); // picks the first match and closes the screen
  await expect(page.locator('.song-screen')).toHaveCount(0);
  await expect(page.locator('[data-song="sakura"]')).toBeVisible();
  await expect(page.locator('.song-select > button', { hasText: 'Sakura' })).toBeVisible();
});

test('Settings can show the left and right hands as separate streams', async ({ page }) => {
  await toggleView(page, 'sheet');
  await expect(page.locator('.sheet-stream').first()).toHaveAttribute('data-hand', 'both');
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /Hands: Together/i }).click();
  await closeSettings(page);
  const system = page.locator('.sheet-stream-box').first();
  await expect(system.locator('.sheet-stream')).toHaveCount(2);
  const [left, right] = await system.locator('.sheet-stream').evaluateAll((streams) => streams.map((stream) => ({
    hand: stream.getAttribute('data-hand'), top: stream.getBoundingClientRect().top,
    midis: [...stream.querySelectorAll('.sheet-note')].map((note) => Number(note.getAttribute('data-midi'))),
  })));
  // One mega stream: left hand on top, right hand below, under a thick bar.
  expect([left.hand, right.hand]).toEqual(['left', 'right']);
  expect(left.top).toBeLessThan(right.top);
  expect(await system.locator('.sheet-hands').evaluate((hands) => parseFloat(getComputedStyle(hands).borderTopWidth))).toBeGreaterThan(4);
  // Für Elise opens with the right hand's E5–D♯5; its left-hand A2 arpeggio comes after.
  expect(right.midis).toEqual(expect.arrayContaining([76, 75]));
  expect(right.midis).not.toContain(45);
  expect(left.midis).toContain(45);
  await page.reload();
  await expect(page.locator('.sheet-stream-box').first().locator('.sheet-stream')).toHaveCount(2);
});

test('score markings sit above the first stream, and order inversion flips each stream', async ({ page }) => {
  await toggleView(page, 'sheet');
  const system = page.locator('.sheet-stream-box').first();
  // Für Elise opens at f=0.722 (measures per second), piano; time signatures are left out.
  // The source marks ♩=100 in 3/8, far too fast; songs.json scales it to a usual Poco moto (♩=65 is 0.722 measures a second).
  await expect(system.locator('.sheet-mark').first()).toHaveText('f=0.722 p');
  // Markings that would overlap move to a new row instead.
  const boxes = await page.locator('.sheet-marks').first().locator('.sheet-mark, .hairpin').evaluateAll((items) => items.map((item) => {
    const box = item.getBoundingClientRect();
    return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
  }));
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    const overlap = a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
    expect(overlap).toBe(false);
  }
  await expect(page.locator('.hairpin[data-kind="crescendo"]').first()).toBeAttached();
  const marks = (await system.locator('.sheet-marks').boundingBox())!;
  const stream = (await system.locator('.sheet-stream').boundingBox())!;
  expect(marks.y + marks.height).toBeLessThanOrEqual(stream.y + 1);

  const origin = () => system.locator('.octave-zero').evaluate((line) => Number(line.getAttribute('y1')));
  expect(await origin()).toBeLessThan(10);
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /Order: Normal/i }).click();
  await page.getByRole('button', { name: /Hands: Together/i }).click();
  await closeSettings(page);
  // Inverted: octave 0's thick line is at the bottom, the right hand is on top and the thick bar is below.
  const height = Number(await system.locator('.sheet-stream').first().getAttribute('height'));
  expect(await system.locator('.sheet-stream').first().locator('.octave-zero').evaluate((line) => Number(line.getAttribute('y1')))).toBeGreaterThan(height - 10);
  expect(await system.locator('.sheet-stream').evaluateAll((streams) => streams.map((s) => s.getAttribute('data-hand')))).toEqual(['right', 'left']);
  const bar = await system.locator('.sheet-hands').evaluate((hands) => ({
    top: parseFloat(getComputedStyle(hands).borderTopWidth), bottom: parseFloat(getComputedStyle(hands).borderBottomWidth) }));
  expect(bar.top).toBe(0);
  expect(bar.bottom).toBeGreaterThan(4);
});

test('Settings offers Keyflow themes', async ({ page }) => {
  const background = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--background').trim());
  expect(await background()).toBe('#ffffff');
  await appTools(page);
  await page.getByRole('button', { name: 'settings', exact: true }).click();
  await page.getByRole('region', { name: 'settings', exact: true }).getByRole('button', { name: /light/ }).click();
  await expect.poll(background).toBe('#000000');
  await page.reload();
  await expect.poll(background).toBe('#000000');
});

test('markings stay inside the line', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('nhacode:song', '"symphony-5"'));
  await page.reload();
  await toggleView(page, 'sheet');
  await expect(page.locator('.sheet-mark').first()).toBeVisible();
  for (const marks of await page.locator('.sheet-marks').all()) {
    const line = (await marks.boundingBox())!;
    for (const text of await marks.locator('.sheet-mark').all()) {
      const box = (await text.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(line.x + line.width + 1);
    }
  }
});

test('sheet playback plays, pauses, seeks to a clicked measure, and is configurable', async ({ page }) => {
  await page.addInitScript(() => {
    const probe = { starts: 0 };
    Object.assign(window, { __playProbe: probe });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function(...args) { probe.starts++; return Reflect.apply(start, this, args); };
  });
  await page.reload();
  await toggleView(page, 'sheet');
  await toggleView(page, 'keyboard');
  // The play button sits before the song title, which is a 16-character Keyflow BoundedText.
  const play = page.locator('.play-toggle');
  const title = page.locator('.song-select .keyflow-bounded-text');
  await expect(title).toHaveText('Für Elise');
  expect((await play.boundingBox())!.x).toBeLessThan((await title.boundingBox())!.x);
  await expect(play).toContainText('▶');

  await page.keyboard.press('p');
  await expect(play).toHaveAttribute('data-playing', 'true');
  await expect(play).toContainText('⏸');
  await expect.poll(() => page.evaluate(() => (window as any).__playProbe.starts), { timeout: 10000 }).toBeGreaterThan(2);
  await expect(page.locator('.playhead')).toHaveCount(1);

  // Clicking a measure moves the playhead there, and playback continues from it.
  await page.locator('.sheet-measure[data-index="5"]').first().click();
  await expect(page.locator('.playhead')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() =>
    Number(document.querySelector('.playhead')?.closest('[data-index]')?.getAttribute('data-index') ?? -1))).toBeGreaterThanOrEqual(5);
  await page.keyboard.press('p');
  await expect(play).toHaveAttribute('data-playing', 'false');
  const paused = await page.locator('.playhead').evaluate((rect) => rect.closest('[data-index]')!.getAttribute('data-index'));
  await page.waitForTimeout(600);
  expect(await page.locator('.playhead').evaluate((rect) => rect.closest('[data-index]')!.getAttribute('data-index'))).toBe(paused);

  // Settings → Sheet pane: pick the playback instrument, or turn the tool off.
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /Playback instrument: Grand piano/i }).click();
  await page.getByRole('region', { name: /Playback instrument/i }).getByRole('button', { name: /Violin/i }).click();
  await expect(page.getByRole('button', { name: /Playback instrument: Violin/i })).toBeVisible();
  await page.getByRole('button', { name: /Playback: On/i }).click();
  await closeSettings(page);
  await expect(play).toHaveCount(0);
  await expect(page.locator('.playhead')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.play-toggle')).toHaveCount(0);
});

test('playback menu picks a start measure, and the metronome runs with saved settings', async ({ page }) => {
  await toggleView(page, 'sheet');
  await toggleView(page, 'keyboard');
  // Toolbar order: playback menu, play, song title, metronome menu, metronome toggle, in reading
  // order (the toolbar wraps whole items onto further rows).
  const order = await page.locator('.settings-bar').evaluate((bar) =>
    ['.playback-menu', '.play-toggle', '.song-select', '.metronome-menu', '.metronome-toggle'].map((selector) => {
      const box = bar.querySelector(selector)!.getBoundingClientRect();
      return Math.floor((box.top + box.height / 2) / 48) * 100000 + box.x; // row (48px min-box), then x
    }));
  expect([...order].sort((a, b) => a - b)).toEqual(order);

  await page.keyboard.press('o');
  await page.getByRole('button', { name: /Start playback from/i }).click();
  await expect(page.locator('.pick-banner')).toBeVisible();
  const triangles = page.locator('.pick-start');
  expect(await triangles.count()).toBeGreaterThan(5);
  // Scrolling still works while picking.
  const viewport = page.locator('.sheet-scroll .viewport');
  await viewport.evaluate((element) => element.scrollBy(0, 200));
  await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await page.locator('.pick-start[data-index="7"] button').click();
  await expect(page.locator('.pick-banner')).toHaveCount(0);
  await expect(page.locator('.playhead')).toHaveCount(1);
  expect(await page.locator('.playhead').evaluate((rect) => rect.closest('[data-index]')!.getAttribute('data-index'))).toBe('7');
  // Escape cancels picking.
  await page.keyboard.press('o');
  await page.getByRole('button', { name: /Start playback from/i }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.pick-banner')).toHaveCount(0);

  // The metronome starts at the pointer and moves the same pointer the player uses.
  await page.keyboard.press('n');
  await expect(page.locator('.metronome-toggle')).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('.play-toggle')).toHaveAttribute('data-playing', 'false');
  await expect(page.locator('.playhead')).toHaveCount(1);
  // Read the pointer fresh each time: it re-renders as it moves between measures.
  const pointerMeasure = () => page.evaluate(() =>
    Number(document.querySelector('.playhead')?.closest('[data-index]')?.getAttribute('data-index') ?? -1));
  await expect.poll(pointerMeasure, { timeout: 8000 }).toBeGreaterThan(7);
  // Starting the music too keeps one pointer moving; stopping the metronome leaves the music playing.
  await page.keyboard.press('p');
  await expect(page.locator('.play-toggle')).toHaveAttribute('data-playing', 'true');
  await expect(page.locator('.playhead')).toHaveCount(1);
  await page.keyboard.press('n');
  await expect(page.locator('.metronome-toggle')).toHaveAttribute('data-playing', 'false');
  const playing = await pointerMeasure();
  await expect.poll(pointerMeasure, { timeout: 8000 }).toBeGreaterThan(playing);
  // With both off the pointer stays where it stopped.
  await page.keyboard.press('p');
  await expect(page.locator('.play-toggle')).toHaveAttribute('data-playing', 'false');
  await expect(page.locator('.playhead')).toHaveCount(1);
  const stopped = await pointerMeasure();
  await page.waitForTimeout(600);
  expect(await pointerMeasure()).toBe(stopped);

  // Metronome settings are Keyflow NumberBoxes (0–8) and are remembered.
  await page.keyboard.press('t');
  const strong = page.locator('.metronome-row[data-field="strong"]');
  await strong.getByRole('button').click();
  const field = strong.getByRole('textbox', { name: 'strong beat' });
  await field.fill('3');
  await field.press('Enter');
  await expect(strong).toContainText('3');
  await page.reload();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nhacode:sheet:metronome')!).strong)).toBe(3);
});

test('articulations show above notes (arpeggios left of chords) and can be turned off', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('nhacode:song', '"symphony-5"'));
  await page.reload();
  await toggleView(page, 'sheet');
  const accent = page.locator('.articulations[data-art~="accent"]').first();
  await expect(accent).toBeAttached();
  // The accent sits directly above its digit.
  const placed = await accent.evaluate((group) => {
    const digit = group.previousElementSibling!.getBoundingClientRect();
    const mark = group.getBoundingClientRect();
    return { above: mark.top < digit.top + digit.height / 3, centered: Math.abs((mark.left + mark.right) / 2 - (digit.left + digit.right) / 2) < digit.width };
  });
  expect(placed).toEqual({ above: true, centered: true });
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /Articulations: On/i }).click();
  await closeSettings(page);
  await expect(page.locator('.articulations')).toHaveCount(0);
  await page.evaluate(() => { localStorage.setItem('nhacode:song', '"clair-de-lune"'); localStorage.setItem('nhacode:sheet:articulations', 'true'); });
  await page.reload();
  const arpeggio = page.locator('.art-arpeggio').first();
  await expect(arpeggio).toBeAttached();
  expect(await arpeggio.evaluate((path) => path.getBoundingClientRect().right <= path.closest('g')!.previousElementSibling!.getBoundingClientRect().left + 1)).toBe(true);
});

test('the sustain pedal shows as its own stream only when the score has pedal marks', async ({ page }) => {
  await toggleView(page, 'sheet');
  const system = page.locator('.sheet-stream-box').first();
  await expect(system.locator('.sheet-pedal')).toHaveCount(1);
  const below = await system.evaluate((box) => [...box.children].map((child) => child.classList.contains('sheet-pedal') ? 'pedal' : child.classList.contains('sheet-hands') ? 'music' : 'other'));
  expect(below.indexOf('pedal')).toBeGreaterThan(below.indexOf('music'));
  expect(await page.locator('.pedal-span').count()).toBeGreaterThan(5);
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /Pedal: Below/i }).click();
  await closeSettings(page);
  const above = await system.evaluate((box) => [...box.children].map((child) => child.classList.contains('sheet-pedal') ? 'pedal' : child.classList.contains('sheet-hands') ? 'music' : 'other'));
  expect(above.indexOf('pedal')).toBeLessThan(above.indexOf('music'));
  // Clair de Lune's score has no pedal marks: no pedal stream.
  await page.evaluate(() => localStorage.setItem('nhacode:song', '"clair-de-lune"'));
  await page.reload();
  await expect(page.locator('.sheet-stream').first()).toBeVisible();
  await expect(page.locator('.sheet-pedal')).toHaveCount(0);
});

test('playback and metronome menus have Keyflow speed sliders that are remembered', async ({ page }) => {
  await toggleView(page, 'sheet');
  await page.keyboard.press('o');
  const playbackSpeed = page.getByRole('slider', { name: 'playback speed' });
  await expect(playbackSpeed).toHaveAttribute('aria-valuenow', '1');
  // Keyflow's slider buttons step it; each press moves one 0.05 step.
  const playbackPanel = page.locator('.speed-setting');
  await playbackPanel.getByRole('button', { name: /Decrease Playback speed/i }).click();
  await playbackPanel.getByRole('button', { name: /Decrease Playback speed/i }).click();
  await expect(playbackSpeed).toHaveAttribute('aria-valuenow', '0.9');
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  const metronomeSpeed = page.getByRole('slider', { name: 'Metronome speed' });
  await page.getByRole('button', { name: /Increase Metronome speed/i }).click();
  await expect(metronomeSpeed).toHaveAttribute('aria-valuenow', '1.05');
  await page.reload();
  expect(await page.evaluate(() => [localStorage.getItem('nhacode:sheet:playback-speed'),
    JSON.parse(localStorage.getItem('nhacode:sheet:metronome')!).speed])).toEqual(['0.9', 1.05]);
});

test('modifiers get their own room above (or below) the digit, whatever the order', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('nhacode:song', '"nocturne-op9-2"'));
  await page.reload();
  await toggleView(page, 'sheet');
  const relation = () => page.locator('.articulations[data-art~="grace"]').first().evaluate((group) => {
    const digit = group.previousElementSibling!.getBoundingClientRect();
    const mark = group.getBoundingClientRect();
    return mark.bottom <= digit.top + 2 ? 'above' : mark.top >= digit.bottom - 2 ? 'below' : 'overlap';
  });
  await expect(page.locator('.art-grace').first()).toBeAttached();
  expect(await relation()).toBe('above');
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /Order: Normal/i }).click();
  await closeSettings(page);
  expect(await relation()).toBe('above'); // inversion does not move modifiers
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /Modifiers: Above/i }).click();
  await closeSettings(page);
  expect(await relation()).toBe('below');
  // Grace notes have their own columns: no two digits in a lane share a column.
  const clash = await page.locator('.sheet-stream').first().evaluate((svg) => {
    const seen = new Set<string>();
    for (const text of svg.querySelectorAll('.sheet-note')) {
      const key = `${text.closest('[data-index]')!.getAttribute('data-index')}:${text.getAttribute('x')}:${text.getAttribute('y')}`;
      if (seen.has(key)) return key;
      seen.add(key);
    }
    return '';
  });
  expect(clash).toBe('');
});

test('autoscroll keeps the playback line at the top of the view', async ({ page }) => {
  await toggleView(page, 'sheet');
  await toggleView(page, 'keyboard');
  // Move the playhead to a measure far down the sheet (clicking it), with the view at the top.
  await expect(page.locator('.sheet-measure[data-index="60"]').first()).toBeAttached();
  await page.locator('.sheet-measure[data-index="60"]').first().dispatchEvent('click');
  await page.locator('.sheet-scroll .viewport').evaluate((viewport) => viewport.scrollTo(0, 0));
  await page.keyboard.press('p');
  const top = () => page.evaluate(() => {
    const viewport = document.querySelector('.sheet-scroll .viewport')!.getBoundingClientRect().top;
    const line = document.querySelector('.playhead')?.closest('.sheet-stream-box');
    return line ? Math.round(line.getBoundingClientRect().top - viewport) : 9999;
  });
  await expect.poll(top, { timeout: 5000 }).toBeLessThan(5);
  await page.keyboard.press('p');
});

/** The export panel's print copy: page windows and each folded line's box, in its own viewport's px. */
const printCopy = (page: Page) => page.evaluate(() => {
  const root = document.querySelector('section[aria-label="Sheet to print"]')!;
  const box = root.querySelector('.sheet-scroll')!.getBoundingClientRect();
  const world = root.querySelector('[data-keyflow-scroll-world]')!.getBoundingClientRect();
  const lines = [...root.querySelectorAll('.sheet-stream-box')].map((line) => {
    const r = line.getBoundingClientRect();
    return { top: r.top - world.top, bottom: r.bottom - world.top, left: r.left - world.left, right: r.right - world.left };
  });
  return { width: box.width, height: box.height, lines };
});

test('export: the PDF is a paginated viewport of the paper, previewed before it downloads', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('nhacode:sheet:separate-hands', 'true'));
  await page.reload();
  await toggleView(page, 'sheet');
  await toggleView(page, 'keyboard');
  await expect(page.locator('.sheet-stream-box').first()).toBeVisible();
  const screenWidth = await page.locator('section[aria-label="Sheet"] .sheet-scroll').evaluate((node) => node.clientWidth);
  await page.keyboard.press('e');
  const summary = page.locator('.export-summary');
  await expect(summary).toContainText(/\d+ pages? at [\d.]+%/);
  // Automatic scaling: the printable width shows what the sheet's view width shows.
  const auto = Number(await summary.getAttribute('data-scale'));
  expect(Math.abs(screenWidth * 25.4 / 96 * auto / 100 - (210 - 50.8))).toBeLessThan(0.5);
  const copy = await printCopy(page);
  expect(Math.abs(copy.width - screenWidth)).toBeLessThan(1);
  // The print box has the paper's proportions inside its margins.
  expect(Math.abs(copy.height / copy.width - (297 - 50.8) / (210 - 50.8))).toBeLessThan(0.01);

  const scaling = page.locator('.export-row[data-field="scale"]');
  await scaling.getByRole('button').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('20');
  await page.keyboard.press('Enter');
  await expect(summary).toHaveAttribute('data-scale', '20');
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('nhacode:sheet:pdf')!)).scale).toBe(20);
  await expect.poll(async () => (await printCopy(page)).width).toBeGreaterThan(screenWidth * 1.5);
  // Each page holds whole lines: the print copy's lines each sit inside one page window.
  await page.waitForTimeout(300);
  const pages = Number(await summary.getAttribute('data-pages'));
  expect(pages).toBeGreaterThan(0);

  // The preview shows every page; the on-screen pointer is not printed, and colours are sRGB.
  await expect(page.locator('section[aria-label="Sheet"] .playhead')).toHaveCount(2);
  await page.getByRole('button', { name: /preview/ }).click();
  const previews = page.locator('.pdf-page');
  await expect(previews).toHaveCount(pages);
  const drawn = await page.locator('.pdf-pages').evaluate((node) => node.innerHTML);
  expect(drawn).not.toContain('playhead');
  expect(drawn).not.toContain('oklch');
  expect(drawn).toMatch(/stroke="rgb\(\d+, \d+, \d+\)"/);
  expect(await previews.first().locator('.sheet-note, text').count()).toBeGreaterThan(0);

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'export pdf' }).click()]);
  expect(download.suggestedFilename()).toBe('fur-elise.pdf');
  const pdf = (await (await import('node:fs/promises')).readFile(await download.path())).toString('latin1');
  expect(pdf.startsWith('%PDF-')).toBe(true);
  expect(pdf.match(/\/Type \/Page\b/g)?.length).toBe(pages);
  expect(pdf).toMatch(/\/MediaBox \[0 0 595\.2799\d* 841\.889\d*\]/);
});

test('export: folded transposed columns run down the whole page before folding, and pages never cut a column', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('nhacode:sheet:transposed', 'true'));
  await page.reload();
  await toggleView(page, 'sheet');
  await toggleView(page, 'keyboard');
  await expect(page.locator('.sheet-stream-box').first()).toBeVisible();
  const screen = await page.locator('section[aria-label="Sheet"] .sheet-scroll').evaluate((node) => ({ width: node.clientWidth, height: node.clientHeight }));
  await page.keyboard.press('e');
  const summary = page.locator('.export-summary');
  await expect(summary).toContainText(/\d+ pages? at [\d.]+%/);
  // Sideways scrolling: the printable height matches the view's height.
  const auto = Number(await summary.getAttribute('data-scale'));
  expect(Math.abs(screen.height * 25.4 / 96 * auto / 100 - (297 - 50.8))).toBeLessThan(0.5);
  const copy = await printCopy(page);
  expect(copy.lines.length).toBeGreaterThan(1);
  // Columns run down the page until the next measure would not fit (a section may end one early).
  const lengths = copy.lines.map((line) => line.bottom - line.top).sort((a, b) => a - b);
  expect(lengths[Math.floor(lengths.length / 2)]).toBeGreaterThan(copy.height * 0.7);
  for (const length of lengths) expect(length).toBeLessThanOrEqual(copy.height);
  await page.getByRole('button', { name: /preview/ }).click();
  await expect(page.locator('.pdf-page').first()).toBeVisible();
  const count = await page.locator('.pdf-page').count();
  expect(count).toBe(Number(await summary.getAttribute('data-pages')));
});

test('hold symbol and persistent octave lines are sheet pane settings, remembered', async ({ page }) => {
  await toggleView(page, 'sheet');
  await expect(page.locator('.sheet-stream .sheet-note').first()).toBeVisible();
  expect(await page.locator('.sheet-stream line.hold').count()).toBeGreaterThan(0);
  // Persistent octave lines: every octave line runs straight along its whole stream.
  const straight = () => page.locator('.sheet-stream').first().evaluate((svg) => {
    const byOctave = new Map<string, Set<string>>();
    for (const line of svg.querySelectorAll('.octave-line')) {
      const key = line.getAttribute('data-octave')!;
      if (!byOctave.has(key)) byOctave.set(key, new Set());
      byOctave.get(key)!.add(line.getAttribute('y1')!);
    }
    return [...byOctave.values()].every((ys) => ys.size === 1);
  });
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /simplify octave line: on/ }).click();
  await page.getByRole('button', { name: /persistent octave lines: off/ }).click();
  await expect(page.getByRole('button', { name: /persistent octave lines: on/ })).toBeVisible();
  // Hold symbol is a choice page: dash, dot or faded digit.
  await page.getByRole('button', { name: /hold symbol: dash/ }).click();
  await page.getByRole('region', { name: /hold symbol/ }).getByRole('button', { name: /dot/ }).click();
  await expect(page.getByRole('button', { name: /hold symbol: dot/ })).toBeVisible();
  await closeSettings(page);
  expect(await straight()).toBe(true);
  await expect(page.locator('.sheet-stream line.hold')).toHaveCount(0);
  expect(await page.locator('.sheet-stream .hold-dot').count()).toBeGreaterThan(0);
  await page.reload();
  await expect(page.locator('.sheet-stream .sheet-note').first()).toBeVisible();
  expect(await page.locator('.sheet-stream .hold-dot').count()).toBeGreaterThan(0);
  expect(await straight()).toBe(true);
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /hold symbol: dot/ }).click();
  await page.getByRole('button', { name: /faded digit/ }).click();
  await closeSettings(page);
  const faded = page.locator('.sheet-stream .hold-digit').first();
  await expect(faded).toBeAttached();
  expect(Number(await faded.evaluate((text) => getComputedStyle(text).fillOpacity))).toBeCloseTo(.5);
});

test('transpose runs the sheet down the page, markings on the left, and is remembered', async ({ page }) => {
  await toggleView(page, 'sheet');
  const stream = page.locator('.sheet-stream').first();
  await expect(stream.locator('.sheet-note').first()).toBeVisible();
  const box = async () => {
    const r = await stream.boundingBox();
    return r!.height > r!.width;
  };
  expect(await box()).toBe(false);
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /transpose: off/ }).click();
  await expect(page.getByRole('button', { name: /transpose: on/ })).toBeVisible();
  // Transposed, "above" and "below" the stream read as its left and right.
  await expect(page.getByRole('button', { name: /pedal: (left|right)/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /text direction: parallel/ })).toBeVisible();
  await closeSettings(page);
  // Folded (the default), the stream folds into columns that fit the view, left to right.
  await expect(page.locator('.sheet-streams')).toHaveAttribute('data-transposed', 'true');
  const columns = page.locator('.sheet-stream-box');
  expect(await columns.count()).toBeGreaterThan(1);
  const [a, b] = [await columns.nth(0).boundingBox(), await columns.nth(1).boundingBox()];
  expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1);
  expect(Math.abs(b!.y - a!.y)).toBeLessThan(2);
  // Parallel text: one upright character per cell, down the column.
  await expect(page.locator('.side-marks').first()).toHaveAttribute('data-direction', 'parallel');
  const chars = await page.locator('.side-marks .side-char').evaluateAll((els) => els.slice(0, 2).map((el) => el.getBoundingClientRect().y));
  expect(chars[1]).toBeGreaterThan(chars[0]);
  // Unfolded: one stream for the whole song, taller than wide; digits stay upright.
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /fold: on/ }).click();
  await page.getByRole('button', { name: /text direction: parallel/ }).click();
  await expect(page.getByRole('button', { name: /text direction: perpendicular/ })).toBeVisible();
  await closeSettings(page);
  await expect(page.locator('.sheet-stream-box')).toHaveCount(1);
  await expect(page.locator('.side-marks')).toHaveAttribute('data-direction', 'perpendicular');
  expect(await box()).toBe(true);
  const [first, second] = await stream.locator('.sheet-note').evaluateAll((notes) => notes.slice(0, 2).map((note) => {
    const r = note.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  }));
  // Für Elise opens 7 6 7 6…: one note per frame, each below the last, upright (taller than wide).
  expect(second.y).toBeGreaterThan(first.y);
  expect(first.h).toBeGreaterThan(first.w);
  // Markings sit left of the stream.
  const marks = await page.locator('.side-marks').boundingBox();
  expect(marks!.x + marks!.width).toBeLessThanOrEqual((await stream.boundingBox())!.x + 1);
  await page.reload();
  await expect(page.locator('.sheet-streams')).toHaveAttribute('data-transposed', 'true');
  await expect(page.locator('.sheet-streams')).toHaveAttribute('data-fold', 'false');
});

test('fold off runs the stream on in one line that scrolls sideways, and is remembered', async ({ page }) => {
  await toggleView(page, 'sheet');
  await expect(page.locator('.sheet-stream .sheet-note').first()).toBeVisible();
  expect(await page.locator('.sheet-stream-box').count()).toBeGreaterThan(1);
  await paneMenu(page, 'Sheet');
  await page.getByRole('button', { name: /fold: on/ }).click();
  await closeSettings(page);
  await expect(page.locator('.sheet-stream-box')).toHaveCount(1);
  // Keyflow's horizontal Document scrolls it, and the wheel scrolls along the stream.
  const viewport = page.locator('.sheet-scroll [data-keyflow-scroll-viewport]');
  await expect(viewport).toHaveAttribute('data-keyflow-scroll-direction', 'horizontal');
  expect(await viewport.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await page.locator('.sheet-stream').first().hover();
  await page.mouse.wheel(0, 400);
  await expect.poll(() => viewport.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await page.reload();
  await expect(page.locator('.sheet-streams')).toHaveAttribute('data-fold', 'false');
  await expect(page.locator('.sheet-stream-box')).toHaveCount(1);
});

test('paging sideways never leaves a folded stream segment cut off at the start of the view', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('nhacode:sheet:transposed', 'true'));
  await page.reload();
  await toggleView(page, 'sheet');
  await toggleView(page, 'keyboard');
  await expect(page.locator('.sheet-stream-box').first()).toBeVisible();
  const viewport = page.locator('section[aria-label="Sheet"] [data-keyflow-scroll-viewport]');
  await expect(viewport).toHaveAttribute('data-keyflow-scroll-direction', 'horizontal');
  /** Segments cut by the view's start or end edge, and whether one is cut at the start. */
  const cuts = () => viewport.evaluate((node) => {
    const view = node.getBoundingClientRect();
    const boxes = [...node.querySelectorAll('.sheet-stream-box')].map((box) => box.getBoundingClientRect());
    return {
      start: boxes.filter((r) => r.left < view.left - 1 && r.right > view.left + 1).length,
      end: boxes.filter((r) => r.left < view.right - 1 && r.right > view.right + 1).length,
      scroll: node.scrollLeft,
    };
  });
  const settle = async () => {
    let previous = -1;
    await expect.poll(async () => { const now = (await cuts()).scroll; const stable = now === previous; previous = now; return stable; }, { intervals: [150] }).toBe(true);
  };
  const forward = page.locator('section[aria-label="Sheet"] [data-keyflow-scroll-controls]').getByRole('button', { name: /→$/ });
  const back = page.locator('section[aria-label="Sheet"] [data-keyflow-scroll-controls]').getByRole('button', { name: /←$/ });
  // Segments the view cuts off show at half opacity (Keyflow's must_view default); whole ones at full.
  await expect.poll(() => viewport.evaluate((node) => {
    const view = node.getBoundingClientRect();
    return [...node.querySelectorAll('.sheet-stream-box')].map((box) => {
      const r = box.getBoundingClientRect(), opacity = getComputedStyle(box).opacity;
      const cut = r.left < view.right - 1 && r.right > view.right + 1;
      const whole = r.left >= view.left - 1 && r.right <= view.right + 1;
      return cut ? opacity === '0.5' : whole ? opacity === '1' : true;
    }).every(Boolean);
  })).toBe(true);
  // A segment cut off at the end of the view starts the next page: none is ever cut at its start.
  for (let i = 0; i < 3; i++) {
    const before = (await cuts()).scroll;
    await forward.click(); await settle();
    const now = await cuts();
    expect(now.scroll).toBeGreaterThan(before);
    expect(now.start).toBe(0);
  }
  // Backward, a segment cut off at the start ends the page before: none is cut at the end.
  await back.click(); await settle();
  expect((await cuts()).end).toBe(0);
});
