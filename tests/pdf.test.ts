import assert from 'node:assert/strict';
import { test } from 'node:test';
import { A4, DEFAULT_PDF_SETTINGS, PX_MM, isPdfSettings, printViewport, printable } from '../src/lib/sheet/pdf-layout.ts';

const margins = DEFAULT_PDF_SETTINGS.margins;
const area = printable(margins);
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≉ ${b}`);

test('A4 with standard one-inch margins', () => {
  assert.deepEqual(A4, { width: 210, height: 297 });
  close(area.width, 210 - 50.8);
  close(area.height, 297 - 50.8);
});

test('scrolling down, auto scaling matches the printable width to the view width; the page runs as tall as the paper allows', () => {
  const screen = { width: 1000, height: 300 };
  const print = printViewport(screen, false, DEFAULT_PDF_SETTINGS);
  close(print.scale, area.width / (1000 * PX_MM));
  close(print.width, 1000);
  // The box keeps the paper's proportions, not the view's.
  close(print.height / print.width, area.height / area.width);
});

test('scrolling sideways, auto scaling matches the printable height to the view height; streams fold at the paper, not the view', () => {
  // A wide, short view (the folded transposed columns): the print box is as tall as the view
  // and as wide as the paper's proportions make it.
  const screen = { width: 1400, height: 300 };
  const print = printViewport(screen, true, DEFAULT_PDF_SETTINGS);
  close(print.height, 300);
  close(print.width, 300 * area.width / area.height);
  close(print.scale, area.height / (300 * PX_MM));
});

test('a requested scale sizes the print box from the paper alone', () => {
  const print = printViewport({ width: 1000, height: 300 }, false, { ...DEFAULT_PDF_SETTINGS, scale: 50 });
  close(print.scale, 0.5);
  close(print.width, area.width / (0.5 * PX_MM));
  close(print.height, area.height / (0.5 * PX_MM));
  const wide = printViewport({ width: 1000, height: 300 }, false, { scale: null, margins: { top: 10, right: 30, bottom: 10, left: 30 } });
  close(wide.width, 1000);
  close(wide.height, (297 - 20) / ((210 - 60) / 1000));
});

test('saved settings are validated', () => {
  assert.ok(isPdfSettings(DEFAULT_PDF_SETTINGS));
  assert.ok(isPdfSettings({ scale: 50, margins }));
  assert.ok(!isPdfSettings({ scale: 5, margins }));
  assert.ok(!isPdfSettings({ scale: null, margins: { ...margins, left: 200 } }));
  assert.ok(!isPdfSettings(null));
});
