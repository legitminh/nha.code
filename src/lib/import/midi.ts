import { addMark, type TickMeasure, type TickScore } from './score.ts';

/**
 * MIDI files to a tick score: quantized to a grid and split into hands. A port of
 * scripts/song_import.py (parse_midi, midi_notes, choose_grid, assign_hands, midi_to_measures)
 * with its default options (grid auto, hands auto, split at middle C).
 */

type MidiEvent = { tick: number; kind: 'tempo'; qpm: number } | { tick: number; kind: 'time'; time: [number, number] }
  | { tick: number; kind: 'on' | 'off'; channel: number; key: number } | { tick: number; kind: 'pedal'; channel: number; down: boolean };
type Track = { name: string; events: MidiEvent[] };
type Note = { start: number; end: number; midi: number; voice: string; track: number; left?: boolean };

const GRIDS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 48];
const LEFT_NAMES = /left|\blh\b|bass|lower|左|links|gauche|sinistra|izquierda/i;
const RIGHT_NAMES = /right|\brh\b|treble|upper|melody|右|rechts|droite|destra|derecha/i;

export const isMidi = (data: Uint8Array) => data[0] === 0x4d && data[1] === 0x54 && data[2] === 0x68 && data[3] === 0x64;

function parse(data: Uint8Array): { division: number; tracks: Track[] } {
  if (!isMidi(data)) throw new Error('not a MIDI file');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const length = view.getUint32(4);
  const count = view.getUint16(10);
  const division = view.getUint16(12);
  if (division & 0x8000) throw new Error('SMPTE-timed MIDI files are not supported');
  const varlen = (at: number): [number, number] => {
    let value = 0;
    for (;;) {
      const byte = data[at++];
      value = (value << 7) | (byte & 0x7f);
      if (!(byte & 0x80)) return [value, at];
    }
  };
  let i = 8 + length;
  const tracks: Track[] = [];
  const decoder = new TextDecoder();
  for (let t = 0; t < count; t++) {
    if (i + 8 > data.length || String.fromCharCode(...data.subarray(i, i + 4)) !== 'MTrk') break;
    const size = view.getUint32(i + 4);
    const end = Math.min(data.length, i + 8 + size);
    let j = i + 8;
    i = i + 8 + size;
    let tick = 0;
    let status = 0;
    let name = '';
    const events: MidiEvent[] = [];
    while (j < end) {
      let delta;
      [delta, j] = varlen(j);
      tick += delta;
      if (data[j] & 0x80) status = data[j++];
      if (status === 0xff) {
        const meta = data[j];
        let size2;
        [size2, j] = varlen(j + 1);
        const body = data.subarray(j, j + size2);
        j += size2;
        if (meta === 0x2f) break;
        if (meta === 0x03 && !name) name = decoder.decode(body).trim();
        else if (meta === 0x51 && body.length === 3) events.push({ tick, kind: 'tempo', qpm: 60_000_000 / ((body[0] << 16) | (body[1] << 8) | body[2]) });
        else if (meta === 0x58 && body.length >= 2) events.push({ tick, kind: 'time', time: [body[0], 2 ** body[1]] });
        status = 0;
      } else if (status === 0xf0 || status === 0xf7) {
        let size2;
        [size2, j] = varlen(j);
        j += size2;
        status = 0;
      } else {
        const kind = status & 0xf0;
        const channel = status & 0x0f;
        const width = kind === 0xc0 || kind === 0xd0 ? 1 : 2;
        const [a, b] = [data[j], data[j + 1]];
        j += width;
        if (kind === 0x90 && b > 0) events.push({ tick, kind: 'on', channel, key: a });
        else if (kind === 0x80 || (kind === 0x90 && b === 0)) events.push({ tick, kind: 'off', channel, key: a });
        else if (kind === 0xb0 && a === 64) events.push({ tick, kind: 'pedal', channel, down: b >= 64 });
      }
    }
    tracks.push({ name, events });
  }
  return { division, tracks };
}

/** Notes in source ticks; a voice is a (track, channel) pair. Channel 10 (drums) is skipped. */
function notesOf(tracks: Track[]) {
  const notes: Note[] = [];
  tracks.forEach((track, t) => {
    const held = new Map<string, number[]>();
    // Stable sort like Python's: by tick, offs first.
    const events = track.events.map((event, index) => ({ event, index }))
      .sort((a, b) => a.event.tick - b.event.tick || Number(a.event.kind !== 'off') - Number(b.event.kind !== 'off') || a.index - b.index);
    for (const { event } of events) {
      if (event.kind !== 'on' && event.kind !== 'off') continue;
      const key = `${event.channel}:${event.key}`;
      if (event.kind === 'on' && event.channel !== 9) {
        if (!held.has(key)) held.set(key, []);
        held.get(key)!.push(event.tick);
      } else if (event.kind === 'off' && held.get(key)?.length) {
        const start = held.get(key)!.shift()!;
        if (event.tick > start) notes.push({ start, end: event.tick, midi: event.key, voice: `${t}:${event.channel}`, track: t });
      }
    }
  });
  return notes;
}

/** The coarsest grid (ticks per quarter) that fits the onsets, or undefined (loosely played). */
function chooseGrid(notes: Note[], division: number) {
  for (const grid of GRIDS) {
    const step = division / grid;
    const off = notes.filter((n) => Math.abs(n.start - pyRound(n.start / step) * step) > division / 16).length / notes.length;
    const collapsed = notes.some((n) => pyRound(n.end / step) <= pyRound(n.start / step));
    if (off < 0.02 && !collapsed) return grid;
  }
  return undefined;
}

/** Python's round: halves go to the even neighbour. */
function pyRound(value: number) {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (Math.abs(diff - .5) < 1e-12) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(value);
}

/** Hands: by track when two or more tracks carry a real share of the notes, else split by pitch at middle C. */
function assignHands(notes: Note[], tracks: Track[], split = 60) {
  const voices = new Map<string, number[]>();
  for (const note of notes) {
    if (!voices.has(note.voice)) voices.set(note.voice, []);
    voices.get(note.voice)!.push(note.midi);
  }
  const big = [...voices.values()].filter((pitches) => pitches.length >= 0.1 * notes.length).length;
  if (big < 2) {
    for (const note of notes) note.left = note.midi < split;
    return;
  }
  const mean = new Map([...voices].map(([voice, pitches]) => [voice, pitches.reduce((a, b) => a + b, 0) / pitches.length]));
  const named = new Map<string, boolean>();
  for (const voice of voices.keys()) {
    const name = tracks[Number(voice.split(':')[0])].name;
    if (LEFT_NAMES.test(name)) named.set(voice, true);
    else if (RIGHT_NAMES.test(name)) named.set(voice, false);
  }
  const lowest = [...mean].reduce((a, b) => (b[1] < a[1] ? b : a))[0];
  const sorted = [...mean.values()].sort((a, b) => a - b);
  const middle = mean.size > 2 ? sorted[Math.floor(mean.size / 2)] : undefined;
  const left = new Map<string, boolean>();
  for (const voice of voices.keys()) {
    if (named.has(voice)) left.set(voice, named.get(voice)!);
    else if (middle === undefined) left.set(voice, voice === lowest);
    else left.set(voice, mean.get(voice)! < middle);
  }
  for (const note of notes) note.left = left.get(note.voice)!;
}

/** A MIDI file as a tick score (the grid's ticks per quarter note). */
export function readMidi(data: Uint8Array): TickScore {
  const { division, tracks } = parse(data);
  const notes = notesOf(tracks);
  if (!notes.length) throw new Error('the MIDI file has no notes');
  const grid = chooseGrid(notes, division) ?? 4;
  const step = division / grid;
  const q = (tick: number) => pyRound(tick / step);
  assignHands(notes, tracks);
  const controls = tracks.flatMap((track) => track.events.filter((event) => event.kind === 'tempo' || event.kind === 'time' || event.kind === 'pedal'));
  controls.sort((a, b) => a.tick - b.tick);

  // Snap; drop notes that collapse or duplicate another (same key, start and hand).
  const seen = new Set<string>();
  const snapped: { start: number; end: number; midi: number; left: boolean }[] = [];
  for (const note of [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi)) {
    const start = q(note.start);
    const end = Math.max(q(note.end), start + 1);
    const key = `${start}:${note.midi}:${note.left}`;
    if (seen.has(key)) continue;
    seen.add(key);
    snapped.push({ start, end, midi: note.midi, left: note.left! });
  }
  // A note held into the next onset of the same key ends there.
  const byKey = new Map<string, typeof snapped>();
  for (const note of snapped) {
    const key = `${note.midi}:${note.left}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(note);
  }
  for (const same of byKey.values()) {
    for (let k = 0; k + 1 < same.length; k++) if (same[k + 1].start > same[k].start) same[k].end = Math.min(same[k].end, same[k + 1].start);
  }
  const lastTick = Math.max(...snapped.map((n) => n.end));

  // Measure boundaries from time signatures (default 4/4).
  const meters: [number, [number, number]][] = controls.flatMap((event) => (event.kind === 'time' ? [[q(event.tick), event.time] as [number, [number, number]]] : []));
  if (!meters.length) meters.push([0, [4, 4]]);
  if (meters[0][0] > 0) meters.unshift([0, [4, 4]]);
  const meterAt = (tick: number) => [...meters].reverse().find(([t]) => t <= tick)![1];
  const bounds: { start: number; length: number; time?: [number, number] }[] = [];
  let tick = 0;
  let previous: [number, number] | undefined;
  while (!bounds.length || tick < lastTick) {
    const meter = meterAt(tick);
    const length = Math.floor(meter[0] * grid * 4 / meter[1]);
    const changed = !previous || previous[0] !== meter[0] || previous[1] !== meter[1];
    bounds.push({ start: tick, length, ...(changed ? { time: meter } : {}) });
    previous = meter;
    tick += length;
  }
  const measures: TickMeasure[] = bounds.map((bound, index) => ({
    number: String(index + 1), duration: bound.length, notes: [], spans: [], marks: [], ...(bound.time ? { time: [...bound.time] as [number, number] } : {}),
  }));
  const starts = bounds.map((bound) => bound.start);
  const locate = (at: number): [number, number] => {
    let index = 0;
    while (index + 1 < starts.length && starts[index + 1] <= at) index++;
    return [index, at - starts[index]];
  };
  for (const note of snapped) {
    let at = note.start;
    let tied = false;
    while (at < note.end) {
      const [index, offset] = locate(at);
      const measure = measures[index];
      const piece = Math.min(note.end, starts[index] + measure.duration) - at;
      if (piece <= 0) break;
      measure.notes.push({ measure: index, start: offset, duration: piece, midi: note.midi, hand: note.left ? 'left' : 'right', art: [], ...(tied ? { tied: true } : {}) });
      measure.spans.push([offset, piece]);
      at += piece;
      tied = true;
    }
  }
  for (const event of controls) {
    const [index, offset] = locate(q(event.tick));
    const measure = measures[index];
    if (event.kind === 'tempo') addMark(measure, offset, 'qpm', String(Math.round(event.qpm * 100) / 100));
    else if (event.kind === 'pedal') addMark(measure, offset, 'pedal', event.down ? 'start' : 'stop');
  }
  // Repeated pedal-down (or up) messages are one mark; an up and down on one tick is a change.
  let state: boolean | undefined;
  for (const measure of measures) {
    const cleaned: TickMeasure['marks'] = [];
    for (const mark of measure.marks) {
      if (mark.kind !== 'pedal') { cleaned.push(mark); continue; }
      const down = mark.text === 'start';
      if (down === state) continue;
      state = down;
      const last = [...cleaned].reverse().find((m) => m.kind === 'pedal');
      if (down && last && last.text === 'stop' && last.start === mark.start) { last.text = 'change'; continue; }
      cleaned.push(mark);
    }
    measure.marks = cleaned;
  }
  return { tpq: grid, measures };
}
