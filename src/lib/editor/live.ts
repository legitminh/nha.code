/**
 * Live playing: a standalone engine that listens to a time series of key events and
 * guesses what to write on the sheet.
 *
 * It knows nothing about the editor. A `clock` turns seconds since the first key went down
 * into a position counted in cells (fractional), so cells may have different lengths (a
 * different f or resolution in the next measure). A `Quantizer` rounds key-down and key-up
 * positions to cells; the default rounds to the nearest cell, and every note lasts at least
 * one cell. While a key is held its end is a guess (the current position, rounded), and only
 * the cells that time has fully passed are confirmed. When every key is released the guess
 * becomes final and the session ends.
 *
 * Example: hold 0 and b together for 2.75 cells. The guess is two notes from cell 0 to cell 3
 * (2.75 rounds to 3), with cells 0 and 1 confirmed and cell 2 not yet; the head is at 2.75.
 * Release, and both notes are final, three cells long.
 */

/** One key event: a key (MIDI pitch) going down or up at `time` (seconds, any monotonic clock). */
export type LiveEvent = { midi: number; on: boolean; time: number };

/** A guessed note in cells from the session's start: [start, end). */
export type LiveNote = {
  midi: number;
  start: number;
  end: number;
  /** Cells from `start` that are certain: time has passed them (all of them once released). */
  confirmed: number;
  /** The key is still down, so `end` may still grow. */
  held: boolean;
};

export type LiveGuess = {
  notes: LiveNote[];
  /** Where time is now, in cells from the start (fractional). */
  head: number;
  /** A key is down. */
  active: boolean;
};

/** Rounds positions (cells, fractional) to cells. */
export type Quantizer = {
  start(position: number): number;
  /** The end of a note that started at `start` and was released (or is held) at `position`. */
  end(start: number, position: number): number;
};

export const nearest: Quantizer = {
  start: (position) => Math.max(0, Math.round(position)),
  end: (start, position) => Math.max(start + 1, Math.round(position)),
};

type Open = { midi: number; on: number; off?: number };

export class LiveEngine {
  private origin: number | undefined;
  private notes: Open[] = [];
  private readonly clock: (seconds: number) => number;
  private readonly quantizer: Quantizer;

  /** `clock`: cells since the session started, for seconds since it started (default: one cell a second). */
  constructor(clock: (seconds: number) => number = (seconds) => seconds, quantizer: Quantizer = nearest) {
    this.clock = clock;
    this.quantizer = quantizer;
  }

  /** A key is down. */
  get active() { return this.notes.some((note) => note.off === undefined); }

  /**
   * Feeds one event. Returns the final notes when it releases the last held key (the
   * session ends and the engine is ready for the next one), otherwise undefined.
   */
  push(event: LiveEvent): LiveNote[] | undefined {
    if (event.on) {
      if (this.notes.some((note) => note.midi === event.midi && note.off === undefined)) return undefined;
      this.origin ??= event.time;
      this.notes.push({ midi: event.midi, on: this.position(event.time) });
      return undefined;
    }
    const open = this.notes.find((note) => note.midi === event.midi && note.off === undefined);
    if (!open) return undefined;
    open.off = this.position(event.time);
    if (this.active) return undefined;
    const final = this.guess(event.time).notes;
    this.reset();
    return final;
  }

  /** The best guess at `time`. */
  guess(time: number): LiveGuess {
    const head = this.origin === undefined ? 0 : this.position(time);
    const notes = this.notes.map((note): LiveNote => {
      const start = this.quantizer.start(note.on);
      const held = note.off === undefined;
      const end = this.quantizer.end(start, held ? head : note.off!);
      const confirmed = held ? Math.max(0, Math.min(end - start, Math.floor(head + 1e-9) - start)) : end - start;
      return { midi: note.midi, start, end, confirmed, held };
    });
    return { notes, head, active: this.active };
  }

  /** Drops the session (keys still down are forgotten). */
  reset() {
    this.origin = undefined;
    this.notes = [];
  }

  private position(time: number) {
    return this.clock(Math.max(0, time - (this.origin ?? time)));
  }
}

/**
 * A clock over cells of different lengths: `duration(i)` is how long cell i lasts in seconds.
 * Returns cells since the start for seconds since the start.
 */
export function cellClock(duration: (cell: number) => number): (seconds: number) => number {
  return (seconds) => {
    let left = seconds;
    for (let cell = 0; cell < 100000; cell++) {
      const length = Math.max(1e-6, duration(cell));
      if (left < length) return cell + left / length;
      left -= length;
    }
    return 100000;
  };
}
