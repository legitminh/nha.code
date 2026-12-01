import { bucket_hue, hue_color } from '@legitminh/keyflow';

/**
 * A distinct color for each index 0–11, from Keyflow's color library: the 12 hues are
 * spread evenly, neighbouring indices land far apart on the wheel, and Keyflow's color
 * engine (OKLCH by default) renders them as `ink`, legible on every theme.
 * Called from markup, so colors follow a change of Keyflow's color engine.
 */
export function pitchColor(row: number): string {
  return hue_color(bucket_hue(12, 3, row) ?? 0, 'ink');
}

/**
 * Everything is colored by octave: octave n (its sheet line, its digits and holds,
 * and its piano keys' text and borders) is index n; the origin line above octave 0 is 0.
 * The digit itself already names the note, so pitch gets no color hint.
 */
export function octaveLineColor(index: number): string {
  return pitchColor(index % 12);
}
