import type { Articulation } from '../sheet/types.ts';
import { ART_ORDER, addMark, type TickMeasure, type TickNote, type TickScore } from './score.ts';

/**
 * MusicXML (plain, or compressed .mxl) to a tick score, in the browser (DOMParser). A port of
 * scripts/pdmx.py (musicxml_from_mxl, direction_marks, articulations, parse_score, join_ties,
 * merge_unisons), so a score imported here matches one imported with scripts/song_import.py.
 */

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const BEAT_QUARTERS: Record<string, number> = { whole: 4, half: 2, quarter: 1, eighth: .5, '16th': .25, '32nd': .125 };
const DYNAMICS = new Set(['p', 'pp', 'ppp', 'pppp', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff', 'sf', 'sfz', 'sffz', 'sfp', 'fp', 'fz', 'rf', 'rfz', 'pf']);
const DIRECTION_WORDS = new RegExp(
  '\\b(cresc|decresc|dim|rit|rall|accel|a tempo|tempo|dolce|legato|stacc|espress|cantabile|sempre|poco|pi[uù]|meno|molto|'
  + 'simile|adagio|andante|allegr|presto|largo|lento|moderato|vivace|grave|maestoso|moto|sostenuto|rubato|smorz|morendo|'
  + 'calando|marcato|agitato|animato|leggier|pesante|tranquill|fine|d\\.c\\.|d\\.s\\.|coda|c[ée]dez|retenu|lent|vif|mod[ée]r[ée]|'
  + 'tr[èe]s|anim[ée]|cantando|perdendo|ritenuto|stringendo|subito|sotto voce|mezza voce|con pedale)', 'i');
const ARTICULATIONS: Record<string, Articulation> = { staccato: 'staccato', staccatissimo: 'staccato', spiccato: 'staccato',
  accent: 'accent', 'strong-accent': 'accent', tenuto: 'tenuto', 'detached-legato': 'tenuto' };

// ── Element helpers (namespace-blind, like strip_namespaces) ─────────────────
const kids = (element: Element, tag?: string) => [...element.children].filter((child) => !tag || child.localName === tag);
const kid = (element: Element, tag: string) => kids(element, tag)[0];
/** Text of a child path ("work/work-title"), or `fallback`. */
function text(element: Element, path: string, fallback = '') {
  let node: Element | undefined = element;
  for (const tag of path.split('/')) node = node && kid(node, tag);
  return node?.textContent ?? fallback;
}
const descendants = (element: Element, tag: string) => [...element.getElementsByTagNameNS('*', tag)];
const int = (value: string) => Math.trunc(parseFloat(value));
const pyRound = (value: number) => {
  const floor = Math.floor(value);
  return Math.abs(value - floor - .5) < 1e-12 ? (floor % 2 === 0 ? floor : floor + 1) : Math.round(value);
};
const lcm = (a: number, b: number): number => { const g = (x: number, y: number): number => (y ? g(y, x % y) : x); return a / g(a, b) * b; };

// ── .mxl (a zip) ─────────────────────────────────────────────────────────────

/** The files of a zip archive, inflated with the browser's DecompressionStream. */
async function unzip(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // The central directory lists every file with its real sizes.
  let end = data.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip archive');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const files = new Map<string, () => Promise<Uint8Array>>();
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true);
    const comment = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(data.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra + comment;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const body = data.subarray(start, start + size);
    files.set(name, async () => {
      if (method === 0) return body;
      if (method !== 8) throw new Error('unsupported zip compression');
      const stream = new Blob([body.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    });
  }
  return files;
}

export const isZip = (data: Uint8Array) => data[0] === 0x50 && data[1] === 0x4b;

/** The score XML inside an .mxl: the container's rootfile, else the first .xml/.musicxml file. */
export async function musicxmlFromMxl(data: Uint8Array) {
  const files = await unzip(data);
  const decoder = new TextDecoder();
  let name: string | undefined;
  const container = files.get('META-INF/container.xml');
  if (container) {
    const xml = new DOMParser().parseFromString(decoder.decode(await container()), 'application/xml');
    name = descendants(xml.documentElement, 'rootfile')[0]?.getAttribute('full-path') ?? undefined;
  }
  name ??= [...files.keys()].find((file) => /\.(xml|musicxml)$/.test(file) && !file.startsWith('META-INF'));
  const read = name && files.get(name);
  if (!read) throw new Error('no score in the .mxl archive');
  return decoder.decode(await read());
}

// ── Score ────────────────────────────────────────────────────────────────────

/** Concise (kind, text) markings from one <direction>: tempo, dynamics, pedals, hairpins and short words. */
function directionMarks(direction: Element) {
  const marks: [string, string][] = [];
  let metronome = false;
  for (const kind of kids(direction, 'direction-type')) {
    for (const item of kids(kind)) {
      const tag = item.localName;
      if (tag === 'metronome' && text(item, 'per-minute')) {
        const perMinute = text(item, 'per-minute').trim();
        marks.push(['tempo', `bpm=${perMinute}`]);
        const unit = (BEAT_QUARTERS[text(item, 'beat-unit', 'quarter')] ?? 1) * (kid(item, 'beat-unit-dot') ? 1.5 : 1);
        if (Number.isFinite(parseFloat(perMinute))) marks.push(['qpm', String(Math.round(parseFloat(perMinute) * unit * 100) / 100)]);
        metronome = true;
      } else if (tag === 'dynamics') {
        for (const level of kids(item)) {
          const name = level.localName === 'other-dynamics' && level.textContent ? level.textContent.trim() : level.localName;
          if (DYNAMICS.has(name)) marks.push(['dynamic', name]);
        }
      } else if (tag === 'pedal' && ['start', 'stop', 'change'].includes(item.getAttribute('type') ?? '')) {
        marks.push(['pedal', item.getAttribute('type')!]);
      } else if (tag === 'wedge' && ['crescendo', 'diminuendo', 'stop'].includes(item.getAttribute('type') ?? '')) {
        marks.push(['wedge', item.getAttribute('type')!]);
      } else if (tag === 'words' && item.textContent && item.textContent.trim().length <= 24 && DIRECTION_WORDS.test(item.textContent)) {
        marks.push(['words', item.textContent.split(/\s+/).filter(Boolean).join(' ')]);
      }
    }
  }
  const sound = kid(direction, 'sound');
  const tempo = sound?.getAttribute('tempo');
  if (!metronome && tempo) marks.push(['sound-tempo', `bpm=${pyRound(parseFloat(tempo))}`]);
  if (tempo) marks.push(['qpm', String(Math.round(parseFloat(tempo) * 100) / 100)]);
  return marks;
}

function articulationsOf(note: Element) {
  const found = new Set<Articulation>();
  for (const notations of kids(note, 'notations')) {
    for (const group of kids(notations, 'articulations')) for (const item of kids(group)) if (ARTICULATIONS[item.localName]) found.add(ARTICULATIONS[item.localName]);
    for (const ornaments of kids(notations, 'ornaments')) if (kid(ornaments, 'trill-mark')) found.add('trill');
    if (kid(notations, 'fermata')) found.add('fermata');
    if (kid(notations, 'arpeggiate')) found.add('arpeggio');
  }
  return ART_ORDER.filter((art) => found.has(art));
}

const midiOf = (pitch: Element) => (int(text(pitch, 'octave')) + 1) * 12 + STEPS[text(pitch, 'step')] + pyRound(parseFloat(text(pitch, 'alter', '0')));

/** The title and composer written in the score. */
export function scoreInfo(xml: string) {
  const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement;
  const title = (text(root, 'work/work-title') || text(root, 'movement-title')).trim();
  const composer = descendants(root, 'creator').find((creator) => creator.getAttribute('type') === 'composer' && creator.textContent)?.textContent?.trim() ?? '';
  return { title, composer };
}

/** Every part merged by measure index, in ticks of the least common multiple of the divisions. */
export function readMusicXml(xml: string): TickScore {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  if (doc.getElementsByTagName('parsererror').length) throw new Error('the MusicXML file is not valid XML');
  if (root.localName !== 'score-partwise') throw new Error(`unsupported MusicXML root <${root.localName}>`);
  const all = new Set(descendants(root, 'divisions').map((d) => int(d.textContent ?? '0')).filter((d) => d > 0));
  const tpq = [...all].reduce(lcm, 1);
  const measures: TickMeasure[] = [];

  for (const part of kids(root, 'part')) {
    let divisions = 1;
    let staves = 1;
    const clefs = new Map<string, string>();
    const partNotes: { note: TickNote; voice: string; tieStart: boolean }[] = [];
    const partEnds: number[] = [];
    let ending: number[] | undefined;
    kids(part, 'measure').forEach((measure, index) => {
      if (index === measures.length) measures.push({ number: measure.getAttribute('number') ?? String(index + 1), duration: 0, notes: [], spans: [], marks: [] });
      const out = measures[index];
      let pos = 0;
      let lastStart = 0;
      let end = 0;
      for (const barline of kids(measure, 'barline')) {
        const repeat = kid(barline, 'repeat');
        if (repeat?.getAttribute('direction') === 'forward') out.repeat = { ...out.repeat, start: true };
        else if (repeat?.getAttribute('direction') === 'backward') out.repeat = { ...out.repeat, end: int(repeat.getAttribute('times') ?? '2') };
        const volta = kid(barline, 'ending');
        if (volta?.getAttribute('type') === 'start') {
          const numbers = (volta.getAttribute('number') ?? '1').match(/\d+/g)?.map(Number);
          ending = numbers?.length ? numbers : [1];
        }
      }
      if (ending) out.ending ??= ending;
      const jump = { ...out.jump };
      for (const sound of descendants(measure, 'sound')) {
        for (const [attribute, flag] of [['segno', 'segno'], ['coda', 'coda'], ['fine', 'fine'], ['tocoda', 'toCoda'], ['dacapo', 'dacapo'], ['dalsegno', 'dalsegno']] as const) {
          const value = sound.getAttribute(attribute);
          if (value && value !== 'no') jump[flag] = true;
        }
      }
      for (const kind of descendants(measure, 'direction-type')) {
        if (kid(kind, 'segno')) jump.segno = true;
        if (kid(kind, 'coda') && !jump.toCoda) jump.coda = true;
      }
      if (Object.keys(jump).length) out.jump = jump;
      for (const barline of kids(measure, 'barline')) {
        const type = kid(barline, 'ending')?.getAttribute('type');
        if (type === 'stop' || type === 'discontinue') ending = undefined;
      }
      for (const element of kids(measure)) {
        const tag = element.localName;
        if (tag === 'attributes') {
          if (kid(element, 'divisions')) divisions = int(text(element, 'divisions'));
          if (kid(element, 'staves')) staves = int(text(element, 'staves'));
          for (const clef of kids(element, 'clef')) clefs.set(clef.getAttribute('number') ?? '1', text(clef, 'sign', 'G'));
          const meter = kid(element, 'time');
          const beats = meter && text(meter, 'beats');
          const type = meter && text(meter, 'beat-type');
          if (beats && type && /^\d+$/.test(beats) && /^\d+$/.test(type)) out.time = [Number(beats), Number(type)];
        }
        const scale = Math.floor(tpq / divisions);
        if (tag === 'direction') {
          const offset = int(text(element, 'offset', '0')) * scale;
          for (const [kind, value] of directionMarks(element)) addMark(out, Math.max(0, pos + offset), kind, value);
          continue;
        }
        if (tag === 'backup' || tag === 'forward') {
          const amount = int(text(element, 'duration', '0')) * scale;
          pos += tag === 'backup' ? -amount : amount;
          end = Math.max(end, pos);
          continue;
        }
        if (tag !== 'note' || kid(element, 'cue')) continue;
        const staff = text(element, 'staff', '1');
        // A piano grand staff's lower staff is the left hand; other staves go by their clef.
        const left = staves === 2 ? staff === '2' : clefs.get(staff) === 'F';
        if (kid(element, 'grace')) {
          const pitch = kid(element, 'pitch');
          if (pitch && !kid(element, 'chord')) out.notes.push({ measure: index, start: pos, duration: 0, midi: midiOf(pitch), grace: true, hand: left ? 'left' : 'right', art: [] });
          continue;
        }
        const duration = int(text(element, 'duration', '0')) * scale;
        const chord = !!kid(element, 'chord');
        const start = chord ? lastStart : pos;
        if (!chord) { lastStart = start; pos += duration; }
        end = Math.max(end, start + duration);
        if (duration <= 0) continue;
        out.spans.push([start, duration]);
        const pitch = kid(element, 'pitch');
        if (!pitch) continue;
        // <tie> is the sound, <tied> the drawn arc; scores sometimes carry only one of them.
        const ties = new Set([...kids(element, 'tie'), ...descendants(element, 'tied')].map((tie) => tie.getAttribute('type')));
        const note: TickNote = { measure: index, start, duration, midi: midiOf(pitch), hand: left ? 'left' : 'right', art: articulationsOf(element) };
        out.notes.push(note);
        partNotes.push({ note, voice: text(element, 'voice', '1'), tieStart: ties.has('start') });
      }
      out.duration = Math.max(out.duration, end);
      partEnds.push(end);
    });
    joinTies(partNotes, partEnds, measures);
  }
  for (const measure of measures) measure.notes = mergeUnisons(measure.notes);
  return { tpq, measures };
}

/** Each tied note joins the note it is tied to (by pitch and time, same voice first); over a barline the next part is a tied continuation. */
function joinTies(partNotes: { note: TickNote; voice: string; tieStart: boolean }[], partEnds: number[], measures: TickMeasure[]) {
  const at = new Map<string, { voice: string; note: TickNote }[]>();
  const key = (measure: number, start: number, midi: number) => `${measure}:${start}:${midi}`;
  for (const { note, voice } of partNotes) {
    const k = key(note.measure, note.start, note.midi);
    if (!at.has(k)) at.set(k, []);
    at.get(k)!.push({ voice, note });
  }
  const absorbed = new Set<TickNote>();
  const follower = (note: TickNote, voice: string) => {
    const end = note.start + note.duration;
    const index = note.measure;
    let candidates = at.get(key(index, end, note.midi)) ?? [];
    if (!candidates.length && index + 1 < partEnds.length && end >= partEnds[index]) candidates = at.get(key(index + 1, 0, note.midi)) ?? [];
    candidates = candidates.filter((pair) => !absorbed.has(pair.note) && pair.note !== note);
    return candidates.find((pair) => pair.voice === voice) ?? candidates[0];
  };
  const tieStarts = new Set(partNotes.filter((item) => item.tieStart).map((item) => item.note));
  const ordered = [...partNotes].sort((a, b) => a.note.measure - b.note.measure || a.note.start - b.note.start);
  for (const { note, voice } of ordered) {
    while (tieStarts.has(note) && !absorbed.has(note)) {
      tieStarts.delete(note);
      const pair = follower(note, voice);
      if (!pair) break;
      const follow = pair.note;
      if (follow.measure !== note.measure) { follow.tied = true; break; }
      note.duration = follow.start + follow.duration - note.start;
      note.art = ART_ORDER.filter((art) => note.art.includes(art) || follow.art.includes(art));
      absorbed.add(follow);
      if (tieStarts.has(follow)) tieStarts.add(note);
    }
  }
  if (absorbed.size) for (const measure of measures) measure.notes = measure.notes.filter((note) => !absorbed.has(note));
}

/** One key, one note: the same pitch struck at the same moment by one hand in two voices. */
function mergeUnisons(notes: TickNote[]) {
  const merged: TickNote[] = [];
  const byKey = new Map<string, TickNote>();
  for (const note of notes) {
    if (note.grace) { merged.push(note); continue; }
    const k = `${note.start}:${note.midi}:${note.hand}`;
    const kept = byKey.get(k);
    if (!kept) { byKey.set(k, note); merged.push(note); continue; }
    kept.duration = Math.max(kept.duration, note.duration);
    kept.art = ART_ORDER.filter((art) => kept.art.includes(art) || note.art.includes(art));
    if (note.tied) kept.tied = true;
  }
  return merged;
}
