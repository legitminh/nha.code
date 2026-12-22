import { cellsOf, formatF, onGrid, streamOf, type Articulation, type SongMark, type SongMeasure } from './types.ts';
import { sectionLabel, type DisplayItem } from './repeats.ts';

/** A0 is the lowest key; octaves start at A, matching the piano grid. */
const A0 = 21;

export type SheetNote = {
  octave: number;
  /** Pitch class from A, written in lowercase hex: 0 is A, b is G♯. Empty for a skip. */
  digit: string;
  /** First column of the note inside the measure (see MeasureLayout.frames). */
  frame: number;
  /** Number of columns the note covers (at least 1). */
  frames: number;
  /**
   * Columns per cell of the note's own line: the digit fills its first cell and each further
   * cell it is held shows one dash. 1 unless lines of the measure have different resolutions.
   */
  step: number;
  /** A continuation from the previous measure: draw only the hold line. */
  tied: boolean;
  /** A grace note: its own narrow column just before the note it leads into. */
  grace: boolean;
  /**
   * A skip: a column this hand's stream only has because the other hand needs it (a grace
   * note or a rolled chord there). Drawn as an invisible grace note in octave 0: only its cross shows.
   */
  skip: boolean;
  midi: number;
  art: Articulation[];
  /** The editor's line the note is on, if any. */
  level?: number;
  /** The editor's cursor placeholder: an empty cell with room for a digit. */
  cursor?: boolean;
  /** Live playing preview: the note's own cells from this one on are not confirmed yet. */
  pending?: number;
};

export type MeasureLayout = {
  number: string;
  /** Index of the played measure a click on this measure seeks to (see repeats.ts). */
  index: number;
  /** Every played-measure index this measure stands for: the playhead and autoscroll find it by them. */
  plays: number[];
  /** Fraction of a measure to add to a position in played measure k to place it here (a joined pickup). */
  offsets?: Record<number, number>;
  /** The measure this was laid out from (pedal marks come from it). */
  song?: SongMeasure;
  /** A programmatic § measure: the label of the section it replays. One column, no notes. */
  section?: string;
  /** Traditional mode: the score's repeat barlines, ending and navigation marks on this measure. */
  repeat?: SongMeasure['repeat'];
  ending?: number[];
  jump?: SongMeasure['jump'];
  /** Grid cells in a full measure (see onGrid): the lines' resolutions on one common grid. */
  resolution: number;
  /**
   * Width in columns. Each grid cell is one column; grace notes and rolled-chord
   * marks get extra columns just before the frame they lead into. The columns come
   * from both hands, so a hand's stream lines up with the other hand's.
   */
  frames: number;
  /** Display width of one column, in cells: the measure is as wide as its finest line. */
  unit: number;
  /** columnOf[f] is the column of time frame f (one entry per frame, plus the end). */
  columnOf: number[];
  /** The columns of the grace frames before a time frame, keyed `${frame}:${stream}`. */
  graces?: Record<string, number[]>;
  /**
   * Columns of time frames a short measure lacks against a full one: before a
   * pickup (the song's first measure), after any other short measure. Each shows a tall
   * cross over the whole stream: that time is removed (played instantly).
   */
  deleted: number[];
  /** A short measure laid out as a pickup: its frames are the end of a full measure. */
  pickup?: boolean;
  /**
   * A piece of a measure too wide for a line, cut to fit (see cutMeasure), other than its first:
   * no barline at its start. Its columns (columnOf, graces) count from the piece's start.
   */
  continued?: boolean;
  notes: SheetNote[];
  /**
   * reach[c] is the highest octave sounding (started or held) in column c,
   * or -1 when nothing sounds. Octave line o is drawn over column c when reach[c] >= o.
   */
  reach: number[];
  /** Score markings, placed on the column where they start. */
  marks: MeasureMark[];
};

/** A marking on a measure column; 'tempo' is the measure frequency (f=…), 'section' a programmatic `[§ id` or `]`. */
export type MeasureMark = { kind: SongMark['kind'] | 'tempo' | 'section'; text: string; frame: number };

export type StreamLayout = {
  measures: MeasureLayout[];
  frames: number;
  /** x[c] is where column c starts, in display cells (x[frames] is the stream's width). */
  x: number[];
};

/** Modifiers drawn beside the digit (above or below) and so given their own room. Arpeggios sit to the left. */
export const hasModifier = (note: Pick<SheetNote, 'art' | 'grace' | 'tied'>) =>
  !note.tied && (note.grace || note.art.some((art) => art !== 'arpeggio'));

export function octaveOf(midi: number): number {
  return Math.max(0, Math.floor((midi - A0) / 12));
}

export function digitOf(midi: number): string {
  return ((((midi - A0) % 12) + 12) % 12).toString(16);
}

/**
 * Subdivision lines of a measure of `resolution` cells: while a part holds more than `undivided`
 * cells, it is split by its smallest prime factor. Each new line is at a cell boundary no coarser
 * level took, and `segments` is how many parts the measure is split into at its level (a line is
 * drawn as that many dashes). `level` counts the splits from 1 (the barline is level 0): lines are
 * colored by it. 30 cells, 4 at most undivided: 15 (2 dashes, level 1), then 5, 10, 20 and 25
 * (6, level 2), then every other cell (30, level 3).
 */
export function subdivisions(resolution: number, undivided: number): { cell: number; segments: number; level: number }[] {
  const out: { cell: number; segments: number; level: number }[] = [];
  const taken = new Set<number>();
  let part = resolution;
  let segments = 1;
  let level = 0;
  while (part > Math.max(1, undivided)) {
    let prime = 2;
    while (part % prime) prime++;
    part /= prime;
    segments *= prime;
    level += 1;
    for (let cell = part; cell < resolution; cell += part) if (!taken.has(cell)) { taken.add(cell); out.push({ cell, segments, level }); }
  }
  return out;
}

/**
 * Where a laid-out measure's subdivision lines go, in columns from its start: at the end of the
 * frame before each subdivided cell (so grace columns stay with the frame they lead into). A short
 * measure keeps the full measure's divisions: a pickup's frames are the end of a full measure.
 * A piece of a cut measure (see cutMeasure) has the lines inside it, including one right at its
 * start when it was cut there.
 */
export function subdivisionLines(measure: MeasureLayout, undivided: number): { x: number; segments: number; level: number }[] {
  if (measure.section) return [];
  const frames = measure.columnOf.length - 1;
  const missing = Math.max(0, measure.resolution - frames);
  const pickup = missing > 0 && !!measure.pickup;
  return subdivisions(measure.resolution, undivided).flatMap(({ cell, segments, level }) => {
    const frame = pickup ? cell - missing : cell;
    if (frame <= 0 || frame >= frames) return [];
    const x = measure.columnOf[frame - 1] + 1;
    return x >= 0 && x < measure.frames ? [{ x, segments, level }] : [];
  });
}

/**
 * The column a position falls in; `offset` is the fraction of a measure from the measure's start.
 * In a piece of a cut measure, it is outside [0, frames) when the position is in another piece.
 */
export function columnAt(measure: MeasureLayout, offset: number): number {
  const frame = Math.max(0, Math.min(measure.columnOf.length - 2, Math.floor(offset * measure.resolution + 1e-9)));
  return measure.columnOf[frame];
}

/**
 * Lays out one measure, or one hand of it, on its common grid (see onGrid). The columns always
 * come from every note in the measure (both hands), so the left and right streams share the
 * stream's columns: a column added for one hand's grace note or rolled chord is a skip in the other hand.
 * Vertical placement happens per stream, in `stackStream`.
 */
export function layoutMeasure(source: SongMeasure, index = 0, hand?: string, pickup = index === 0, rolledColumn = true): MeasureLayout {
  const measure = onGrid(source);
  const timeFrames = Math.max(1, Math.round(cellsOf(measure)));
  const missing = Math.max(0, Math.round(measure.resolution - cellsOf(measure)));
  const usable = measure.notes.filter((note) => note.midi >= A0 && note.at < timeFrames && (note.grace || note.len > 0));
  const frameOf = (at: number) => Math.max(0, Math.min(timeFrames - 1, Math.floor(at + 1e-9)));
  const handOf = (note: SongMeasure['notes'][number]) => streamOf(note);

  // Extra columns before a frame: one per grace frame (per hand, the longest run) and one for a rolled chord.
  // A grace note's frame is its graceFrame, or else its place among its moment's grace notes.
  const pad = Array.from({ length: timeFrames }, () => 0);
  const graceRuns = new Map<string, number>();
  const graceIndex = new Map<SongMeasure['notes'][number], number>();
  const counted = new Map<string, number>();
  for (const note of usable) {
    if (!note.grace) continue;
    const key = `${frameOf(note.at)}:${handOf(note)}`;
    const index = note.graceFrame ?? counted.get(key) ?? 0;
    counted.set(key, (counted.get(key) ?? 0) + 1);
    graceIndex.set(note, index);
    graceRuns.set(key, Math.max(graceRuns.get(key) ?? 0, index + 1));
  }
  for (const slots of measure.graceFrames ?? []) {
    const key = `${frameOf(slots.at)}:${slots.stream}`;
    graceRuns.set(key, Math.max(graceRuns.get(key) ?? 0, slots.count));
  }
  for (const [key, count] of graceRuns) {
    const frame = Number(key.split(':')[0]);
    pad[frame] = Math.max(pad[frame], count);
  }
  const isRolled = (note: SongMeasure['notes'][number]) => !note.grace && !!note.art?.includes('arpeggio');
  const rolled = new Set(usable.filter(isRolled).map((note) => frameOf(note.at)));
  // Transposed, the arpeggio wiggle sits outside the stream, so a rolled chord needs no column.
  if (rolledColumn) for (const frame of rolled) pad[frame] += 1;
  const columnOf: number[] = [];
  let column = pickup ? missing : 0;
  for (let f = 0; f < timeFrames; f++) {
    column += pad[f];
    columnOf.push(column);
    column += 1;
  }
  columnOf.push(column);
  // Skipped frames show the same tall cross over their columns.
  const skipped = (measure.skips ?? []).flatMap((skip) =>
    Array.from({ length: Math.round(skip.len) }, (_, i) => Math.round(skip.at) + i).filter((f) => f < timeFrames).map((f) => columnOf[f]));
  const deleted = [...Array.from({ length: missing }, (_, i) => (pickup ? 0 : column) + i), ...skipped];
  const frames = column + (pickup ? 0 : missing);

  const mine = hand ? usable.filter((note) => handOf(note) === hand) : usable;
  // Grace notes count back from their main note's column (before the arpeggio column, if any).
  const graceColumn = new Map<SongMeasure['notes'][number], number>();
  const firstGrace = (frame: number, key: string) => columnOf[frame] - (rolledColumn && rolled.has(frame) ? 1 : 0) - graceRuns.get(key)!;
  for (const note of mine) {
    if (!note.grace) continue;
    const frame = frameOf(note.at);
    graceColumn.set(note, firstGrace(frame, `${frame}:${handOf(note)}`) + graceIndex.get(note)!);
  }
  // Each grace frame's column, by time frame and stream (the editor's cursor finds its frame by it).
  const graces: Record<string, number[]> = {};
  for (const [key, count] of graceRuns) {
    const frame = Number(key.split(':')[0]);
    graces[key] = Array.from({ length: count }, (_, k) => firstGrace(frame, key) + k);
  }

  const reach = Array.from({ length: frames }, () => -1);
  const placed: SheetNote[] = [];
  for (const note of mine) {
    let start: number;
    let end: number;
    if (note.grace) {
      start = graceColumn.get(note)!;
      end = start + 1;
    } else {
      const first = frameOf(note.at);
      const last = Math.min(timeFrames, Math.max(first + 1, Math.round(note.at + note.len)));
      start = columnOf[first];
      end = columnOf[last - 1] + 1;
    }
    const octave = octaveOf(note.midi);
    placed.push({ octave, digit: digitOf(note.midi), frame: start, frames: end - start, step: note.grace ? 1 : note.step, tied: !!note.tied,
      grace: !!note.grace, skip: false, midi: note.midi, art: note.art ?? [], ...(note.level !== undefined ? { level: note.level } : {}),
      ...(note.pending !== undefined ? { pending: note.pending } : {}) });
    for (let c = start; c < end; c++) reach[c] = Math.max(reach[c], octave);
  }

  // Skips: extra columns this hand does not use (its own grace notes and rolled chords use theirs).
  const used = new Set(graceColumn.values());
  if (rolledColumn) for (const note of mine) if (isRolled(note)) used.add(columnOf[frameOf(note.at)] - 1);
  for (let f = 0; f < timeFrames; f++) {
    for (let c = columnOf[f] - pad[f]; c < columnOf[f]; c++) {
      if (!used.has(c)) placed.push({ octave: 0, digit: '', frame: c, frames: 1, step: 1, tied: false, grace: true, skip: true, midi: -1, art: [] });
    }
  }

  // The measure frequency shows like a tempo marking wherever it is set or changes.
  const marks: MeasureMark[] = [
    ...(measure.f !== undefined ? [{ kind: 'tempo' as const, text: formatF(measure.f), frame: columnOf[0] }] : []),
    ...(measure.rates ?? []).map((rate) => ({ kind: 'tempo' as const, text: formatF(rate.f), frame: columnOf[frameOf(rate.at)] })),
    ...(measure.marks ?? []).map((mark) => ({ kind: mark.kind, text: mark.text, frame: columnOf[frameOf(mark.at)] })),
  ];
  return { number: measure.number, index, plays: [index], resolution: measure.resolution, frames, unit: measure.unit, columnOf, deleted,
    ...(pickup && missing > 0 ? { pickup: true } : {}), notes: placed, reach, marks, graces };
}

/** Sizes (in px) for stacking a stream's columns. */
export type StackSizes = {
  /** Height of a digit. */
  row: number;
  /** Extra room for a note's modifiers (staccato, accent, grace cross…), or 0 when hidden. */
  mod: number;
  /** Room taken by the origin line and by each octave line. */
  gap: number;
  /** With simplify, room taken by each glyph or lone line: half a character (default row / 2). */
  glyph?: number;
};

/** An octave line segment over columns [from, to) of the stream, centred at y (from the origin side). */
export type OctaveLine = { octave: number; from: number; to: number; y: number };

/**
 * A simplified run of octave lines in one column ("Simplify octave line"): `octaves` are the
 * consecutive lines it replaces (four for a diamond, three for a triangle, two for a wedge), with
 * nothing between them, lowest first. It fills a slot `size` tall centred at `y` (from the origin side).
 */
export type OctaveGlyph = { column: number; shape: 'diamond' | 'triangle' | 'wedge'; octaves: number[]; y: number; size: number };

/**
 * Places a run of octave lines first..last (nothing between them) in `columns`, starting at y,
 * and returns the y past it. Plain, each line takes `gap`. Simplified, the run splits greedily,
 * lowest first, into diamonds (four lines) while four are left, then one triangle (three), wedge
 * (two) or lone line (one); each takes the same slot, half a character.
 */
function placeRun(first: number, last: number, y: number, columns: number[], frames: number, sizes: StackSizes,
  simplify: boolean, lineY: number[][], glyphs: OctaveGlyph[]): number {
  const { gap } = sizes;
  if (!simplify) {
    for (let o = first; o <= last; o++, y += gap) for (const c of columns) (lineY[o] ??= [])[c] = y + gap / 2;
    return y;
  }
  const size = sizes.glyph ?? sizes.row / 2;
  for (let k = first; k <= last; y += size) {
    const n = Math.min(4, last - k + 1);
    if (n === 1) for (const c of columns) (lineY[k] ??= [])[c] = y + size / 2;
    else {
      const shape = (['wedge', 'triangle', 'diamond'] as const)[n - 2];
      const octaves = Array.from({ length: n }, (_, i) => k + i);
      for (const c of columns) if (c < frames) glyphs.push({ column: c, shape, octaves, y: y + size / 2, size });
    }
    k += n;
  }
  return y;
}

export type StackedStream = {
  /** Distance from the origin side of the stream to the near edge of each note's slot. */
  tops: Map<SheetNote, number>;
  /** Height of each note's slot: the digit, plus room for its modifiers. */
  heights: Map<SheetNote, number>;
  lines: OctaveLine[];
  /** With `simplify`, the diamonds, triangles and wedges that replace runs of octave lines. */
  glyphs: OctaveGlyph[];
  height: number;
};

/**
 * Stacks every column of a stream outward from the origin line, independently of the
 * other columns: octave lines and notes in pitch order, each note as close to the origin
 * as it can sit. A skip takes only the room of its cross. A note keeps one height over its digit and all its hold dashes, so it
 * clears everything lower in pitch (and the octave lines below it) in every column it
 * covers. Octave lines sit right below the first thing of their octave in a column, so
 * they step between columns. Skips are the lowest thing in their column.
 */
/**
 * What a stream stacks: its notes in stream columns, lowest pitch first. A note held across a
 * barline is one item with its continuations (tied segments that start where it ends, same
 * pitch and line), so its holds stay on its row in the next measure.
 */
function stackItems(stream: StreamLayout) {
  const starts: number[] = [];
  const items: { notes: SheetNote[]; from: number; to: number }[] = [];
  /** Items ending at the current barline, by pitch and line. */
  let open = new Map<string, (typeof items)[number]>();
  const key = (note: SheetNote) => `${note.midi}:${note.level ?? ''}`;
  let offset = 0;
  for (const measure of stream.measures) {
    starts.push(offset);
    const end = offset + measure.frames;
    const next = new Map<string, (typeof items)[number]>();
    for (const note of measure.notes) {
      const from = offset + note.frame;
      const head = note.tied && !note.skip ? open.get(key(note)) : undefined;
      let item = head && head.to === from ? head : undefined;
      if (item) { item.notes.push(note); item.to = from + note.frames; }
      else { item = { notes: [note], from, to: from + note.frames }; items.push(item); }
      if (item.to === end && !note.skip && !note.cursor) next.set(key(note), item);
    }
    open = next;
    offset = end;
  }
  items.sort((a, b) => a.notes[0].midi - b.notes[0].midi || a.from - b.from);
  return { starts, items };
}

export function stackStream(stream: StreamLayout, sizes: StackSizes, simplify = false, persistent = false): StackedStream {
  if (persistent) return stackPersistent(stream, sizes, simplify);
  const { gap } = sizes;
  const top = Array.from({ length: stream.frames }, () => gap);
  const glyphs: OctaveGlyph[] = [];
  const count = Array.from({ length: stream.frames }, () => 0);
  const lineY: number[][] = [];
  const { starts, items } = stackItems(stream);
  const tops = new Map<SheetNote, number>();
  const heights = new Map<SheetNote, number>();
  for (const { notes, from, to } of items) {
    const note = notes[0];
    let level = 0;
    for (let c = from; c < to; c++) {
      // The lines this note passes in its column have nothing between them: one run.
      if (count[c] < note.octave) {
        top[c] = placeRun(count[c] + 1, note.octave, top[c], [c], stream.frames, sizes, simplify, lineY, glyphs);
        count[c] = note.octave;
      }
      level = Math.max(level, top[c]);
    }
    // A skip has no digit: only its cross, right past the origin line.
    const height = Math.max(...notes.map((each) => slotHeight(each, sizes)));
    for (const each of notes) { tops.set(each, level); heights.set(each, height); }
    for (let c = from; c < to; c++) top[c] = level + height;
  }
  return finish(stream, starts, lineY, glyphs, tops, heights, Math.max(gap, ...top));
}

/** A note's slot height: its digit plus room for modifiers; a skip only its cross. */
const slotHeight = (note: SheetNote, { row, mod }: StackSizes) => (note.skip ? mod : row + (hasModifier(note) ? mod : 0));

/**
 * Persistent octave lines: every octave up to the stream's highest has its own band at one
 * height along the whole stream, as tall as its tallest column, with its line straight across.
 * Notes of different octaves are not compacted into each other's room. Inside a band, notes
 * stack by pitch as usual.
 */
function stackPersistent(stream: StreamLayout, sizes: StackSizes, simplify: boolean): StackedStream {
  const { gap } = sizes;
  const { starts, items } = stackItems(stream);
  const highest = Math.max(0, ...items.map((item) => item.notes[0].octave));
  // Stack each octave's notes from the bottom of its own band.
  const local = Array.from({ length: highest + 1 }, () => Array.from({ length: stream.frames }, () => 0));
  const within = new Map<SheetNote, number>();
  const heights = new Map<SheetNote, number>();
  for (const { notes, from, to } of items) {
    const band = local[notes[0].octave];
    let level = 0;
    for (let c = from; c < to; c++) level = Math.max(level, band[c]);
    const height = Math.max(...notes.map((each) => slotHeight(each, sizes)));
    for (const each of notes) { within.set(each, level); heights.set(each, height); }
    for (let c = from; c < to; c++) band[c] = level + height;
  }
  // Bands from the origin out, each octave's line just before its band.
  // Simplify runs lines together only past octaves the whole stream has nothing in.
  const used = new Set(items.map((item) => item.notes[0].octave));
  const columns = Array.from({ length: stream.frames + 1 }, (_, c) => c);
  const bandStart: number[] = [];
  const lineY: number[][] = [];
  const glyphs: OctaveGlyph[] = [];
  let y = gap;
  bandStart[0] = y;
  y += Math.max(0, ...local[0]);
  for (let octave = 1; octave <= highest; ) {
    let end = octave;
    while (end < highest && !used.has(end)) end += 1;
    y = placeRun(octave, end, y, columns, stream.frames, sizes, simplify, lineY, glyphs);
    for (let o = octave; o <= end; o++) bandStart[o] = y;
    y += Math.max(0, ...local[end]);
    octave = end + 1;
  }
  const tops = new Map([...within].map(([note, level]) => [note, bandStart[note.octave] + level]));
  return finish(stream, starts, lineY, glyphs, tops, heights, y);
}

/** Octave lines merged into runs, and the stream's result. */
function finish(stream: StreamLayout, starts: number[], lineY: number[][], glyphs: OctaveGlyph[],
  tops: Map<SheetNote, number>, heights: Map<SheetNote, number>, height: number): StackedStream {
  // Merge each octave's line into runs of equal height, broken at barlines.
  const lines: OctaveLine[] = [];
  const barline = new Set(starts);
  lineY.forEach((ys, octave) => {
    if (!ys) return;
    let run: OctaveLine | undefined;
    for (let c = 0; c <= stream.frames; c++) {
      const y = ys[c];
      if (run && (y === undefined || y !== run.y || barline.has(c))) { lines.push(run); run = undefined; }
      if (y === undefined) continue;
      if (run) run.to = c + 1;
      else run = { octave, from: c, to: c + 1, y };
    }
  });
  return { tops, heights, lines, glyphs, height };
}

/** A stream: a line of measures. */
export function stream(measures: MeasureLayout[]): StreamLayout {
  const x = [0];
  for (const measure of measures) for (let c = 0; c < measure.frames; c++) x.push(x.at(-1)! + measure.unit);
  return { measures, frames: measures.reduce((sum, measure) => sum + measure.frames, 0), x };
}

/** A measure's display width in cells. */
export const widthOf = (measure: MeasureLayout) => measure.frames * measure.unit;

/**
 * Cuts a measure wider than `width` display cells into pieces that each fill a line, at whatever
 * column that takes. A note crossing a cut goes on in the next piece as a continuation (holds only);
 * a repeat sign stays on the piece holding its edge of the measure.
 */
export function cutMeasure(measure: MeasureLayout, width: number): MeasureLayout[] {
  const per = Math.max(1, Math.floor(width / measure.unit + 1e-9));
  if (measure.section || measure.frames <= per) return [measure];
  const pieces: MeasureLayout[] = [];
  for (let from = 0; from < measure.frames; from += per) {
    const to = Math.min(measure.frames, from + per);
    const inside = (column: number) => column >= from && column < to;
    const notes = measure.notes.flatMap((note) => {
      const start = Math.max(from, note.frame);
      const end = Math.min(to, note.frame + note.frames);
      return start < end ? [{ ...note, frame: start - from, frames: end - start, tied: note.tied || start > note.frame }] : [];
    });
    const repeat = measure.repeat && {
      ...(from === 0 && measure.repeat.start ? { start: measure.repeat.start } : {}),
      ...(to === measure.frames && measure.repeat.end ? { end: measure.repeat.end } : {}),
    };
    pieces.push({ ...measure, frames: to - from, notes, reach: measure.reach.slice(from, to),
      columnOf: measure.columnOf.map((column) => column - from),
      graces: measure.graces && Object.fromEntries(Object.entries(measure.graces).map(([key, columns]) => [key, columns.map((column) => column - from)])),
      deleted: measure.deleted.filter(inside).map((column) => column - from),
      marks: measure.marks.filter((mark) => inside(mark.frame)).map((mark) => ({ ...mark, frame: mark.frame - from })),
      repeat: repeat && Object.keys(repeat).length ? repeat : undefined,
      ...(from > 0 ? { continued: true } : {}) });
  }
  return pieces;
}

/** Packs measures into streams that fit `width` display cells; each stream wraps below the previous one. */
export function layoutStreams(measures: MeasureLayout[], width: number): StreamLayout[] {
  const groups: MeasureLayout[][] = [];
  let used = 0;
  for (const measure of measures) {
    const current = groups.at(-1);
    if (!current || (current.length > 0 && used + widthOf(measure) > width + 1e-9)) {
      groups.push([measure]);
      used = widthOf(measure);
    } else {
      current.push(measure);
      used += widthOf(measure);
    }
  }
  return groups.map(stream);
}

/** 'both' (every note in one stream), a hand, or an editor stream's id. */
export type Hand = 'both' | 'right' | 'left' | (string & {});
/** One line of the sheet: a single stream, or a mega stream of several (the left hand above the right hand). */
export type SystemLayout = { hands: { hand: Hand; stream: StreamLayout }[] };

/**
 * Lays out a song as systems. With `separate`, each measure is laid out once per hand
 * (same columns, so a column is the same moment in both hands) and both hands wrap at the same measures.
 */
/** Navigation words (D.C., D.S., Fine, Coda…), shown only in traditional mode. */
const NAVIGATION = /^\s*(d\.\s*c\.|d\.\s*s\.|da capo|dal segno|fine\b|to coda|al coda|coda\b)/i;

/** Lays out one display item (a measure, or one hand of it, or a § measure). */
function layoutItem(item: DisplayItem, hand?: string, transposed = false): MeasureLayout {
  if (item.kind === 'section') {
    return { number: '§', index: item.index, plays: item.plays, section: sectionLabel(item.id), resolution: 1, frames: 1, unit: 1,
      columnOf: [0, 1], deleted: [], notes: [], reach: [-1], marks: [] };
  }
  const layout = layoutMeasure(item.measure, item.index, hand, item.pickup, !transposed);
  layout.plays = item.plays;
  layout.offsets = item.offsets;
  layout.song = item.measure;
  if (item.traditional) {
    layout.repeat = item.measure.repeat;
    layout.ending = item.measure.ending;
    layout.jump = item.measure.jump;
    const jump = item.measure.jump ?? {};
    const has = (pattern: RegExp) => layout.marks.some((mark) => pattern.test(mark.text));
    const first = layout.columnOf[0];
    const last = layout.columnOf.at(-2)!;
    if (jump.segno && !has(/𝄋|segno/i)) layout.marks.unshift({ kind: 'words', text: '𝄋', frame: first });
    if (jump.coda && !has(/𝄌|coda/i)) layout.marks.unshift({ kind: 'words', text: '𝄌', frame: first });
    if (jump.toCoda && !has(/coda/i)) layout.marks.push({ kind: 'words', text: 'To Coda 𝄌', frame: last });
    if (jump.fine && !has(/fine/i)) layout.marks.push({ kind: 'words', text: 'Fine', frame: last });
    if (jump.dacapo && !has(/d\.\s*c\.|da capo/i)) layout.marks.push({ kind: 'words', text: 'D.C.', frame: last });
    if (jump.dalsegno && !has(/d\.\s*s\.|dal segno/i)) layout.marks.push({ kind: 'words', text: 'D.S.', frame: last });
  } else {
    layout.marks = layout.marks.filter((mark) => !(mark.kind === 'words' && NAVIGATION.test(mark.text)));
  }
  // Programmatic: "[" right above the section's first time frame, "]" above its last.
  for (const id of item.opens) layout.marks.push({ kind: 'section', text: `[§ ${sectionLabel(id)}`, frame: layout.columnOf[0] });
  for (const id of item.closes) layout.marks.push({ kind: 'section', text: ']', frame: layout.columnOf.at(-2)! });
  return layout;
}

/**
 * Lays out display items (see repeats.ts) as systems. With `separate`, each measure is laid
 * out once per hand (same columns, so a column is the same moment in both hands) and both
 * hands wrap at the same measures (`width` is the stream's length, Infinity to never fold).
 * `transposed` (the stream runs down the page) gives rolled chords no column of their own.
 * `cut` cuts a measure wider than `width` into pieces (the sheet; the editor keeps measures whole).
 */
export function layoutItems(items: DisplayItem[], width: number, separate: boolean | string[], transposed = false, cut = false): SystemLayout[] {
  // With `cut`, a measure wider than a line is cut into pieces that fit (see cutMeasure).
  const fit = (measures: MeasureLayout[]) => (cut ? measures.flatMap((measure) => cutMeasure(measure, width)) : measures);
  if (separate === false || (Array.isArray(separate) && !separate.length)) {
    return layoutStreams(fit(items.map((item) => layoutItem(item, undefined, transposed))), width).map((s) => ({ hands: [{ hand: 'both', stream: s }] }));
  }
  // Separate hands: the left above the right; or the given streams, top to bottom. They share
  // columns, so the first stream's wrapping (and cutting) holds for all.
  const ids = separate === true ? ['left', 'right'] : separate;
  const each = ids.map((id) => fit(items.map((item) => layoutItem(item, id, transposed))));
  let index = 0;
  return layoutStreams(each[0], width).map((first) => {
    const count = first.measures.length;
    const hands = ids.map((id, k) => ({ hand: id, stream: k === 0 ? first : stream(each[k].slice(index, index + count)) }));
    index += count;
    return { hands };
  });
}

/** Lays out a song's measures as written (no repeats), as systems; see layoutItems. */
export function layoutSystems(measures: SongMeasure[], width: number, separate: boolean | string[], transposed = false): SystemLayout[] {
  return layoutItems(measures.map((measure, index): DisplayItem => ({ kind: 'measure', measure, source: index, index, plays: [index],
    pickup: index === 0, traditional: false, opens: [], closes: [] })), width, separate, transposed);
}

export type MarkPart = { kind: MeasureMark['kind']; text: string };
/**
 * A marking text at a frame. `row` is its row above the stream, or transposed its column beside
 * the stream (0 is next to it); transposed, `lines` is the text wrapped to fit, one display cell per line.
 */
export type MarkText = { frame: number; parts: MarkPart[]; row: number; lines?: MarkPart[][] };
/** A traditional ending bracket ("1.", "2."…) over measures; `closed` drops a tick at its end (before a repeat). */
export type Volta = { label: string; from: number; to: number; closed: boolean; row: number };
export type Hairpin = { kind: 'crescendo' | 'diminuendo'; from: number; to: number; continued: boolean; open: boolean; row: number };
/** Markings for one system, in display cells from the stream's start (see StreamLayout.x): texts plus hairpins (which may continue across systems). */
export type SystemMarks = {
  texts: MarkText[]; hairpins: Hairpin[]; voltas: Volta[]; rows: number;
  /** Transposed: each column's width in characters (see layoutMarks). */
  columns?: number[];
  /** Transposed with parallel text: each text's characters stack down its column. */
  parallel?: boolean;
};

/** Frames a marking text covers: one monospace glyph is about one frame (half a min-box) wide. */
export const textFrames = (text: MarkText) => text.parts.map((part) => part.text).join(' ').length;

/** Moves markings that would overlap onto further rows below; returns the row count. */
function stackRows(texts: MarkText[], hairpins: Hairpin[], voltas: Volta[] = []): number {
  // Section brackets go below other markings that start on the same frame.
  const items = [
    ...texts.map((text) => ({ item: text, from: text.frame, to: text.frame + textFrames(text) + 1, rank: text.parts[0].kind === 'section' ? 1 : 0 })),
    ...hairpins.map((pin) => ({ item: pin, from: pin.from, to: Math.max(pin.to, pin.from + 2), rank: 0 })),
    ...voltas.map((volta) => ({ item: volta, from: volta.from, to: volta.to, rank: 0 })),
  ].sort((a, b) => a.from - b.from || a.rank - b.rank);
  const ends: number[] = [];
  for (const { item, from, to } of items) {
    let row = ends.findIndex((end) => end <= from);
    if (row < 0) row = ends.push(0) - 1;
    ends[row] = to;
    item.row = row;
  }
  return ends.length;
}

/**
 * Word-wraps a marking's parts into lines of at most `width` characters (a longer word is split).
 * Each part keeps its kind, so dynamics stay bold on whatever line they land.
 */
export function wrapParts(parts: MarkPart[], width: number): MarkPart[][] {
  width = Math.max(1, Math.floor(width));
  const words: MarkPart[] = [];
  for (const part of parts) {
    for (const word of part.text.split(/\s+/).filter(Boolean)) {
      for (let i = 0; i < word.length; i += width) words.push({ kind: part.kind, text: word.slice(i, i + width) });
    }
  }
  const lines: MarkPart[][] = [];
  let length = 0;
  for (const word of words) {
    const line = lines.at(-1);
    if (line && length + 1 + word.text.length <= width) {
      const last = line.at(-1)!;
      if (last.kind === word.kind) last.text += ` ${word.text}`;
      else line.push({ kind: word.kind, text: ` ${word.text}` });
      length += 1 + word.text.length;
    } else {
      lines.push([{ ...word }]);
      length = word.text.length;
    }
  }
  return lines.length ? lines : [[{ kind: parts[0]?.kind ?? 'words', text: '' }]];
}

/** Characters of a wrapped line. */
export const lineLength = (line: MarkPart[]) => line.reduce((sum, part) => sum + part.text.length, 0);

/**
 * Transposed: markings beside the stream, each taking the width it needs (texts wrap at `wrap`
 * characters, one display cell per line). One that would run into an earlier one along the
 * stream moves one column further out. Returns each column's width in characters.
 */
function stackColumns(texts: MarkText[], hairpins: Hairpin[], voltas: Volta[], wrap: number): number[] {
  for (const text of texts) text.lines = wrapParts(text.parts, wrap);
  const items = [
    ...texts.map((text) => ({ item: text, from: text.frame, to: text.frame + text.lines!.length, width: Math.max(...text.lines!.map(lineLength)),
      rank: text.parts[0].kind === 'section' ? 1 : 0 })),
    ...hairpins.map((pin) => ({ item: pin, from: pin.from, to: Math.max(pin.to, pin.from + 1), width: 2, rank: 0 })),
    ...voltas.map((volta) => ({ item: volta, from: volta.from, to: Math.max(volta.to, volta.from + 1), width: Math.max(2, volta.label.length + 1), rank: 0 })),
  ].sort((a, b) => a.from - b.from || a.rank - b.rank);
  const ends: number[] = [];
  const widths: number[] = [];
  for (const { item, from, to, width } of items) {
    let column = ends.findIndex((end) => end <= from + 1e-9);
    if (column < 0) column = ends.push(0) - 1;
    ends[column] = to;
    widths[column] = Math.max(widths[column] ?? 0, width);
    item.row = column;
  }
  return widths;
}

/** Transposed: how marking text runs beside the stream (Settings → sheet pane → text direction). */
export type TextDirection = 'parallel' | 'perpendicular';
export const TEXT_DIRECTIONS: TextDirection[] = ['parallel', 'perpendicular'];

/**
 * Places every system's markings; a hairpin left open at a line end continues on the next line.
 * With `wrap` (transposed), markings go in columns beside the stream instead of rows above it.
 * `parallel` text runs along the stream, one upright character per display cell, and stacks into
 * columns exactly like rows stack above an untransposed stream (two characters wide each);
 * perpendicular text runs across, wrapping at `wrap` characters (see stackColumns).
 */
export function layoutMarks(systems: SystemLayout[], wrap?: number, direction: TextDirection = 'perpendicular'): SystemMarks[] {
  let open: { kind: Hairpin['kind']; from: number; continued: boolean } | undefined;
  return systems.map((system) => {
    const stream = system.hands[0].stream;
    const texts: MarkText[] = [];
    const hairpins: Hairpin[] = [];
    const voltas: Volta[] = [];
    if (open) open = { ...open, from: 0, continued: true };
    let offset = 0;
    for (const measure of stream.measures) {
      if (measure.ending) {
        const label = `${measure.ending.join(', ')}.`;
        const previous = voltas.at(-1);
        const [from, to] = [stream.x[offset], stream.x[offset + measure.frames]];
        if (previous && previous.label === label && previous.to === from) previous.to = to;
        else voltas.push({ label, from, to, closed: false, row: 0 });
        voltas.at(-1)!.closed = !!measure.repeat?.end;
      }
      for (const mark of measure.marks) {
        const frame = stream.x[offset + mark.frame];
        if (mark.kind === 'section') {
          texts.push({ frame, parts: [{ kind: mark.kind, text: mark.text }], row: 0 });
        } else if (mark.kind !== 'wedge') {
          const previous = texts.at(-1);
          if (previous && previous.frame === frame && previous.parts[0].kind !== 'section') previous.parts.push({ kind: mark.kind, text: mark.text });
          else texts.push({ frame, parts: [{ kind: mark.kind, text: mark.text }], row: 0 });
        } else if (mark.text === 'stop') {
          if (open) hairpins.push({ kind: open.kind, from: open.from, to: stream.x[offset + mark.frame + 1], continued: open.continued, open: false, row: 0 });
          open = undefined;
        } else {
          if (open) hairpins.push({ kind: open.kind, from: open.from, to: frame, continued: open.continued, open: false, row: 0 });
          open = { kind: mark.text as Hairpin['kind'], from: frame, continued: false };
        }
      }
      offset += measure.frames;
    }
    const width = stream.x[stream.frames];
    if (open) hairpins.push({ kind: open.kind, from: open.from, to: width, continued: open.continued, open: true, row: 0 });
    if (wrap !== undefined && direction === 'perpendicular') {
      const columns = stackColumns(texts, hairpins, voltas, wrap);
      return { texts, hairpins, voltas, rows: columns.length, columns };
    }
    // Keep text inside the line: a marking near the right edge slides left to fit.
    for (const text of texts) text.frame = Math.max(0, Math.min(text.frame, width - textFrames(text)));
    const rows = stackRows(texts, hairpins, voltas);
    if (wrap !== undefined) return { texts, hairpins, voltas, rows, columns: Array.from({ length: rows }, () => 2), parallel: true };
    return { texts, hairpins, voltas, rows };
  });
}

/** One pedal-down span on a line, in display cells; `continued`/`open` when it crosses a line break. */
export type PedalSpan = { from: number; to: number; changes: number[]; continued: boolean; open: boolean };

/**
 * Lays out the sustain pedal for each system; a pedal held across a line break continues on the next.
 * `measures` are indexed by each layout's `index` (the played measures, when laid out from display items).
 */
export function layoutPedals(systems: SystemLayout[], measures: SongMeasure[]): PedalSpan[][] {
  let down: { from: number; changes: number[]; continued: boolean } | undefined;
  return systems.map((system) => {
    const stream = system.hands[0].stream;
    const spans: PedalSpan[] = [];
    if (down) down = { from: 0, changes: [], continued: true };
    let offset = 0;
    for (const layout of stream.measures) {
      const measure = layout.song ?? measures[layout.index];
      if (!measure || layout.section) { offset += layout.frames; continue; }
      for (const pedal of measure.pedals ?? []) {
        const column = columnAt(layout, pedal.at / measure.resolution);
        if (column < 0 || column >= layout.frames) continue;
        const frame = stream.x[offset + column];
        if (pedal.type === 'start') {
          if (down) spans.push({ ...down, to: frame, open: false });
          down = { from: frame, changes: [], continued: false };
        } else if (pedal.type === 'change') {
          if (down) down.changes.push(frame);
          else down = { from: frame, changes: [], continued: false };
        } else if (down) {
          spans.push({ ...down, to: Math.max(frame, down.from + 1), open: false });
          down = undefined;
        }
      }
      offset += layout.frames;
    }
    if (down) spans.push({ ...down, to: stream.x[stream.frames], open: true });
    return spans;
  });
}
