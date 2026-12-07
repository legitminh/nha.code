import { isNumber, readPref, writePref } from '../preferences';

/**
 * The sheet's lines: stroke widths in min-box units (the origin and octave lines, measure lines
 * and subdivision lines), and `undivided`, the most cells a measure may show in a row with no
 * subdivision line between them (see subdivisions).
 */
export type LineWidths = { origin: number; octave: number; measure: number; subdivision: number; undivided: number };
export type LineWidth = Exclude<keyof LineWidths, 'undivided'>;
export const LINE_STEP = 0.01;
export const LINE_MIN = 0.01;
export const LINE_MAX = 0.25;
export const UNDIVIDED_MIN = 3;
export const UNDIVIDED_MAX = 96;
export const DEFAULT_LINE_WIDTHS: LineWidths = { origin: 0.06, octave: 0.03, measure: 0.02, subdivision: 0.01, undivided: 4 };
const WIDTHS: LineWidth[] = ['origin', 'octave', 'measure', 'subdivision'];

export const clampLine = (value: number) => Math.min(LINE_MAX, Math.max(LINE_MIN, Math.round(value * 1000) / 1000));
export const clampUndivided = (value: number) => Math.min(UNDIVIDED_MAX, Math.max(UNDIVIDED_MIN, Math.round(value)));
/** Clamps one of the lines' settings. */
export const clampLines = (key: keyof LineWidths, value: number) => (key === 'undivided' ? clampUndivided(value) : clampLine(value));

export function loadLineWidths(): LineWidths {
  const widths = Object.fromEntries(WIDTHS.map((key) => [key, clampLine(readPref(`sheet-line:box:${key}`, DEFAULT_LINE_WIDTHS[key], isNumber))]));
  return { ...widths, undivided: clampUndivided(readPref('sheet-line:undivided', DEFAULT_LINE_WIDTHS.undivided, isNumber)) } as LineWidths;
}

export function saveLineWidths(widths: LineWidths) {
  for (const key of WIDTHS) writePref(`sheet-line:box:${key}`, widths[key]);
  writePref('sheet-line:undivided', widths.undivided);
}

/** Piano key border width, in min-box units. */
export const KEY_BORDER_DEFAULT = 0.04;
export const KEY_BORDER_MAX = 0.25;
export const clampKeyBorder = (value: number) => Math.min(KEY_BORDER_MAX, Math.max(0, Math.round(value * 1000) / 1000));
export const loadKeyBorder = () => clampKeyBorder(readPref('key-border:box', KEY_BORDER_DEFAULT, isNumber));
export const saveKeyBorder = (value: number) => writePref('key-border:box', value);
