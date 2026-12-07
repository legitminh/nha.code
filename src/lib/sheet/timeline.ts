import { DEFAULT_F, flattenStreams, lengthOf, onGrid, playedOffset, writtenOffset, streamOf, type GridMeasure, type Song, type SongNote } from './types.ts';

/** A position in the score: measure index, and how far into it as a fraction of a full measure. */
export type Position = { measure: number; offset: number };
export type NoteEvent = { time: number; on: boolean; id: string; midi: number; velocity: number };
/** A metronome click: the first beat of a full measure is strong; 'sub' clicks fall between beats. */
export type Click = { time: number; kind: 'strong' | 'weak' | 'sub'; position: Position };

/** Positions closer than this (in measures) are the same moment. */
const EPSILON = 1e-9;

/** Loudness for each notated dynamic, as a note velocity (0–1). */
export const DYNAMIC_LEVELS: Record<string, number> = {
  pppp: .18, ppp: .25, pp: .33, p: .42, mp: .52, mf: .62, f: .72, ff: .82, fff: .9, ffff: .96,
};
/** Sudden accents (sf, sfz, fz…) and fp: a one-note boost, or loud-then-soft. */
const SUDDEN = new Set(['sf', 'sfz', 'sffz', 'fz', 'rf', 'rfz']);
const DEFAULT_LEVEL = DYNAMIC_LEVELS.mf;
const HAIRPIN_STEP = .12;
const ACCENT_BOOST = .15;
const ARPEGGIO_SPREAD = 35; // ms between the notes of a rolled chord, low to high
const GRACE_MS = 45;        // a grace note sounds this long, just before its main note
const TRILL_MS = 65;        // each alternation of a trill
const TENUTO_BOOST = .05;
const FERMATA_HOLD = .6;    // a fermata holds its note this much longer (fraction of its length), pausing the music

/**
 * Turns a simplified song into timed note-on/off events (ms) and converts between
 * score positions and time, following the score's measure frequency (f, measures per
 * second). Positions run on one axis counted in measures: a measure starts where the one
 * before it ends, and a short measure lasts its fraction of a full one. Tied segments are
 * merged so a held note sounds once.
 */
export class Timeline {
  readonly events: NoteEvent[] = [];
  readonly duration: number;
  /** Where each measure starts, in measures from the song's start. */
  private readonly starts: number[] = [];
  /** Speed segments: from position `at` (at time `time`) each measure lasts `ms`. */
  private readonly segments: { at: number; time: number; ms: number }[] = [];
  /** Fermata pauses: after position `at`, the music waits `ms`. */
  private holds: { at: number; ms: number }[] = [];
  private readonly total: number;
  private readonly song: Song;
  private readonly grids: GridMeasure[];

  constructor(song: Song) {
    this.song = song;
    this.grids = song.measures.map(onGrid);
    let at = 0;
    const changes: { at: number; f: number }[] = [];
    for (const measure of this.grids) {
      this.starts.push(at);
      if (measure.f !== undefined) changes.push({ at, f: measure.f });
      for (const rate of measure.rates ?? []) changes.push({ at: at + playedOffset(measure, rate.at / measure.resolution), f: rate.f });
      at += lengthOf(measure);
    }
    this.total = at;
    const perMeasure = (f: number) => 1000 / Math.max(1e-6, f);
    this.segments.push({ at: 0, time: 0, ms: perMeasure(changes[0]?.at === 0 ? changes[0].f : DEFAULT_F) });
    for (const change of changes) {
      const last = this.segments.at(-1)!;
      const segment = { at: change.at, time: last.time + (change.at - last.at) * last.ms, ms: perMeasure(change.f) };
      if (Math.abs(change.at - last.at) < EPSILON) this.segments[this.segments.length - 1] = { ...segment, at: last.at, time: last.time };
      else this.segments.push(segment);
    }
    // Positions as played: skipped frames take no time.
    const startOf = (m: number, at: number) => this.starts[m] + playedOffset(this.grids[m], at / this.grids[m].resolution);
    // Fermatas pause the music at the end of their note.
    const holds: { at: number; ms: number }[] = [];
    this.grids.forEach((measure, m) => {
      for (const note of measure.notes) {
        if (!note.art?.includes('fermata') || note.grace) continue;
        const start = startOf(m, note.at);
        const end = startOf(m, note.at + Math.max(note.step, note.len));
        const ms = (this.segmentTime(end) - this.segmentTime(start)) * FERMATA_HOLD;
        const same = holds.find((hold) => Math.abs(hold.at - end) < EPSILON);
        if (same) same.ms = Math.max(same.ms, ms);
        else holds.push({ at: end, ms });
      }
    });
    this.holds = holds.sort((a, b) => a.at - b.at);
    this.duration = this.timeOf(this.total);

    const dynamics = this.dynamics();
    // The editor's streams: a muted stream (or folder) is silent; volume scales its notes' output.
    const gains = song.streams ? new Map(flattenStreams(song.streams).map(({ stream, gain }) => [stream.id, gain])) : undefined;
    const gainOf = (note: SongNote) => gains?.get(streamOf(note)) ?? 1;
    // Grace notes: grouped by the moment and stream they lead into, played quickly just before it;
    // the notes of one grace frame sound together (each note is its own frame without graceFrame).
    const graces = new Map<string, { id: string; midi: number; at: number; gain: number; frame: number }[]>();
    const sounding = new Map<number, { id: string; end: number }[]>();
    const notes: { id: string; midi: number; start: number; end: number; velocity: number; art: string[] }[] = [];
    this.grids.forEach((measure, m) => {
      measure.notes.forEach((note, n) => {
        const start = startOf(m, note.at);
        const gain = gainOf(note);
        if (gain <= 0) return;
        if (note.grace) {
          const key = `${start.toFixed(9)}:${streamOf(note)}`;
          const run = graces.get(key) ?? [];
          run.push({ id: `${m}:${n}`, midi: note.midi, at: start, gain, frame: note.graceFrame ?? run.length });
          graces.set(key, run);
          return;
        }
        const end = startOf(m, note.at + note.len);
        const held = note.tied ? sounding.get(note.midi)?.find((item) => Math.abs(item.end - start) < EPSILON) : undefined;
        if (held) {
          held.end = end;
          notes.find((item) => item.id === held.id)!.end = end;
          return;
        }
        const art = note.art ?? [];
        const velocity = gain * Math.min(1, dynamics(start) + (art.includes('accent') ? ACCENT_BOOST : 0) + (art.includes('tenuto') ? TENUTO_BOOST : 0));
        const item = { id: `${m}:${n}`, midi: note.midi, start, end, velocity, art };
        notes.push(item);
        sounding.set(note.midi, [...(sounding.get(note.midi) ?? []).filter((other) => other.end >= start - EPSILON), { id: item.id, end }]);
      });
    });
    // Rolled chords: notes marked arpeggio that start together enter one by one, low to high.
    const rolled = new Map<string, typeof notes>();
    for (const note of notes) if (note.art.includes('arpeggio')) {
      const key = note.start.toFixed(9);
      rolled.set(key, [...(rolled.get(key) ?? []), note]);
    }
    const delay = new Map<string, number>();
    for (const chord of rolled.values()) chord.sort((a, b) => a.midi - b.midi).forEach((note, i) => delay.set(note.id, i * ARPEGGIO_SPREAD));
    for (const note of notes) {
      // Staccato sounds for half the written length; a fermata note lasts through its pause.
      const end = note.art.includes('staccato') ? note.start + (note.end - note.start) / 2 : note.end;
      const on = this.timeOf(note.start) + (delay.get(note.id) ?? 0);
      // timeOf(end) already includes a fermata's pause at `end`; other notes ending there stop before it.
      const off = Math.max(on + 1, note.art.includes('fermata') ? this.timeOf(end) : this.timeOf(end) - this.holdAt(end));
      if (note.art.includes('trill')) {
        // A trill alternates the note with the one a whole step above for its length.
        for (let t = on, i = 0; t < off - 1; t += TRILL_MS, i++) {
          const id = `${note.id}~${i}`;
          const midi = note.midi + (i % 2 ? 2 : 0);
          this.events.push({ time: t, on: true, id, midi, velocity: note.velocity * (i ? .85 : 1) });
          this.events.push({ time: Math.min(off, t + TRILL_MS), on: false, id, midi, velocity: 0 });
        }
        continue;
      }
      this.events.push({ time: on, on: true, id: note.id, midi: note.midi, velocity: note.velocity });
      this.events.push({ time: off, on: false, id: note.id, midi: note.midi, velocity: 0 });
    }
    for (const run of graces.values()) {
      const main = this.timeOf(run[0].at);
      const frames = Math.max(...run.map((grace) => grace.frame)) + 1;
      run.forEach((grace) => {
        const time = Math.max(0, main - (frames - grace.frame) * GRACE_MS);
        const velocity = dynamics(grace.at) * .9 * grace.gain;
        this.events.push({ time, on: true, id: grace.id, midi: grace.midi, velocity });
        this.events.push({ time: time + GRACE_MS, on: false, id: grace.id, midi: grace.midi, velocity: 0 });
      });
    }
    // Sustain pedal: id 'pedal' events press (on) or lift (off) the damper; a change lifts and presses at once.
    this.grids.forEach((measure, m) => {
      for (const pedal of measure.pedals ?? []) {
        const time = this.timeOf(startOf(m, pedal.at));
        if (pedal.type !== 'start') this.events.push({ time, on: false, id: 'pedal', midi: -1, velocity: 0 });
        if (pedal.type !== 'stop') this.events.push({ time, on: true, id: 'pedal', midi: -1, velocity: 0 });
      }
    });
    // Releases before attacks at the same moment, so a repeated key re-strikes.
    this.events.sort((a, b) => a.time - b.time || Number(a.on) - Number(b.on));
  }

  get measureCount() { return this.song.measures.length; }

  /**
   * Loudness at a position from the notated dynamics: each marking sets the level,
   * sf/sfz/fz boost only the notes they fall on, and a crescendo or diminuendo hairpin
   * ramps to the next marking (or one step louder/softer when none follows it).
   */
  private dynamics(): (at: number) => number {
    type Mark = { at: number; kind: string; text: string };
    const marks: Mark[] = [];
    this.grids.forEach((measure, m) => {
      for (const mark of measure.marks ?? []) {
        if (mark.kind === 'dynamic' || mark.kind === 'wedge') marks.push({ at: this.starts[m] + playedOffset(measure, mark.at / measure.resolution), kind: mark.kind, text: mark.text });
      }
    });
    marks.sort((a, b) => a.at - b.at);
    const steps: { at: number; level: number }[] = [];
    const sudden: number[] = [];
    const ramps: { from: number; to: number; start: number; end: number }[] = [];
    let level = DEFAULT_LEVEL;
    let wedge: { at: number; kind: string; level: number } | undefined;
    for (const [i, mark] of marks.entries()) {
      if (mark.kind === 'dynamic') {
        if (SUDDEN.has(mark.text)) { sudden.push(mark.at); continue; }
        level = mark.text === 'fp' ? DYNAMIC_LEVELS.p : DYNAMIC_LEVELS[mark.text] ?? level;
        steps.push({ at: mark.at, level });
      } else if (mark.text === 'crescendo' || mark.text === 'diminuendo') {
        wedge = { at: mark.at, kind: mark.text, level };
      } else if (wedge) {
        // A hairpin ramps to a dynamic that follows within a measure.
        const next = marks.slice(i + 1).find((other) => other.kind === 'dynamic' && !SUDDEN.has(other.text) && DYNAMIC_LEVELS[other.text]);
        const target = next && next.at - mark.at <= 1
          ? DYNAMIC_LEVELS[next.text]
          : Math.min(1, Math.max(.1, wedge.level + (wedge.kind === 'crescendo' ? HAIRPIN_STEP : -HAIRPIN_STEP)));
        ramps.push({ from: wedge.level, to: target, start: wedge.at, end: Math.max(mark.at, wedge.at + 1e-6) });
        level = target;
        steps.push({ at: mark.at, level });
        wedge = undefined;
      }
    }
    return (at: number) => {
      const ramp = ramps.find((r) => r.start <= at && at < r.end);
      let value = ramp ? ramp.from + (ramp.to - ramp.from) * (at - ramp.start) / (ramp.end - ramp.start) : DEFAULT_LEVEL;
      if (!ramp) for (const step of steps) { if (step.at <= at + EPSILON) value = step.level; else break; }
      return Math.min(1, value + (sudden.some((s) => Math.abs(s - at) < EPSILON) ? .2 : 0));
    };
  }

  /**
   * Metronome clicks: the time signature only says how many beats a measure has (compound
   * meters such as 6/8 beat in dotted quarters, 4/4 until one is set); the beats split the
   * measure evenly, plus `between` evenly spaced clicks inside each beat.
   * A pickup measure's beats line up with its end and carry no strong beat.
   */
  clicks(between = 0): Click[] {
    const clicks: Click[] = [];
    let meter: [number, number] = [4, 4];
    this.grids.forEach((measure, m) => {
      if (measure.time) meter = measure.time;
      const [beats, type] = meter;
      const compound = type === 8 && beats > 3 && beats % 3 === 0;
      const beat = 1 / (compound ? beats / 3 : beats);
      const length = lengthOf(measure);
      // A pickup (or a played copy of it) lines up with its end; other short measures lose their end.
      const pickup = (m === 0 || !!measure.pickup) && length < 1 - EPSILON;
      const first = pickup ? length % beat : 0;
      const at = (offset: number, kind: Click['kind']) =>
        clicks.push({ time: this.timeOf(this.starts[m] + offset), kind, position: { measure: m, offset: writtenOffset(measure, offset) } });
      for (let offset = first; offset < length - EPSILON; offset += beat) {
        at(offset, Math.abs(offset) < EPSILON && !pickup ? 'strong' : 'weak');
        for (let j = 1; j <= between; j++) {
          const sub = offset + (beat * j) / (between + 1);
          if (sub < length - EPSILON) at(sub, 'sub');
        }
      }
    });
    return clicks;
  }

  /** The grid resolution of a measure: the playhead moves one grid cell at a time. */
  resolutionOf(measure: number) {
    return this.grids[measure]?.resolution ?? 1;
  }

  private segmentAt(at: number) {
    let index = 0;
    while (index + 1 < this.segments.length && this.segments[index + 1].at <= at + EPSILON) index++;
    return this.segments[index];
  }

  /** Milliseconds at a position (in measures) from the speed alone (no fermata pauses). */
  private segmentTime(at: number) {
    const segment = this.segmentAt(at);
    return segment.time + (at - segment.at) * segment.ms;
  }

  /** The fermata pause that starts at a position, if any. */
  private holdAt(at: number) {
    return this.holds.find((hold) => Math.abs(hold.at - at) < EPSILON)?.ms ?? 0;
  }

  /** Milliseconds from the start of the song to a position (in measures), including fermata pauses up to it. */
  timeOf(at: number) {
    let time = this.segmentTime(at);
    for (const hold of this.holds) {
      if (hold.at <= at + EPSILON) time += hold.ms;
      else break;
    }
    return time;
  }

  timeAt(position: Position) {
    const measure = this.grids[position.measure];
    return this.timeOf((this.starts[position.measure] ?? this.total) + (measure ? playedOffset(measure, position.offset) : position.offset));
  }

  /** The score position sounding at a time (fermata pauses hold the position). */
  positionAt(time: number): Position {
    let low = 0;
    let high = this.total;
    for (let i = 0; i < 50 && high - low > 1e-7; i++) {
      const mid = (low + high) / 2;
      if (this.timeOf(mid) <= time) low = mid;
      else high = mid;
    }
    const at = Math.min(this.total, low);
    let measure = 0;
    while (measure + 1 < this.starts.length && this.starts[measure + 1] <= at + EPSILON) measure++;
    return { measure, offset: writtenOffset(this.grids[measure], Math.max(0, at - this.starts[measure])) };
  }

}
