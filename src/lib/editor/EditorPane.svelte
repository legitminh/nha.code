<script lang="ts">
  import { onMount } from 'svelte';
  import { Button, Document, HorizontalSlider, InputFrame, StaticButton, StaticInteractable, SubKeyframe, create_input_frame, input_frame_manager, min_box } from '@legitminh/keyflow';
  import { untrack } from 'svelte';
  import type { InstrumentDefinition } from '../audio/types';
  import { Player } from '../sheet/player.svelte';
  import { DEFAULT_METRONOME, Metronome } from '../sheet/metronome.svelte';
  import { layoutMarks, layoutSystems, subdivisionLines, octaveOf, stackStream, widthOf, type MeasureLayout, type SheetNote, type StreamLayout, type TextDirection } from '../sheet/layout';
  import type { LineWidths } from '../sheet/lines';
  import { formatF } from '../sheet/types';
  import { octaveLineColor } from '../colors';
  import { isString, readPref, writePref } from '../preferences';
  import { Editor, MAX_OCTAVE, MIN_OCTAVE, fromSong, lineResolution, newProject, parseProject, pitchOf, toSong, type Project } from './model';
  import { importScore } from '../import';
  import { LiveEngine, cellClock, type LiveGuess } from './live';
  import Hold, { type HoldSymbol } from '../sheet/Hold.svelte';
  import SideMarks from '../sheet/SideMarks.svelte';
  import NumberField from './NumberField.svelte';
  import HexField from './HexField.svelte';
  import StreamMenu from './StreamMenu.svelte';
  import PlayButton from '../sheet/PlayButton.svelte';
  import { streamOf } from '../sheet/types';

  let { lineWidths, inverted = false, transposed = false, fold = true, textDirection = 'parallel', simplifyOctaveLine = true, persistentLines = false, holdSymbol = 'dash', disabled = false, instrument, toolsTarget, onactivate, onleave, onpreview }: {
    lineWidths: LineWidths;
    /** The sheet's Order setting: the editor draws exactly like the sheet, and Up means visually up. */
    inverted?: boolean;
    /**
     * The sheet's transpose setting: the stream runs down the page, like the sheet's. Up and Down
     * then step through time, Left and Right through the notes of a frame.
     */
    transposed?: boolean;
    /** The sheet's fold setting: streams wrap to the view (transposed: into columns), or run on. */
    fold?: boolean;
    /** Transposed: marking text along the stream or across it (see the sheet). */
    textDirection?: TextDirection;
    simplifyOctaveLine?: boolean;
    persistentLines?: boolean;
    holdSymbol?: HoldSymbol;
    disabled?: boolean;
    /** The instrument the score plays with (Settings → Sheet pane → playback instrument). */
    instrument: InstrumentDefinition;
    /** The app toolbar's slot for the editor's tools: they are moved there, keeping their keys in the editor's input frame. */
    toolsTarget?: HTMLElement;
    /** A press in the editor: the app makes it the active pane (and calls focus). */
    onactivate?: () => void;
    /** The editor gave up the keyboard (Escape, or another pane took it). */
    onleave?: () => void;
    /** Sound a written note. */
    onpreview?: (midi: number) => void;
  } = $props();

  // ── State ────────────────────────────────────────────────────────────────
  function load(): Project {
    const saved = readPref<unknown>('editor:project', null, (value): value is unknown => value !== null);
    if (saved) { try { return parseProject(JSON.stringify(saved)); } catch { /* start fresh */ } }
    return newProject();
  }
  const editor = new Editor(load());
  editor.tidy();  // each measure on the grid its notes need
  /** Bumped after every command: the view reads the (plain) editor model through it. */
  let version = $state(0);

  function run(command: () => void) {
    if (disabled) return;
    // Any edit or move ends playback; the cursor is where it was.
    if (player.notes) player.stop();
    command();
    version++;
    writePref('editor:project', toSong(editor.project));
  }

  // The editor owns the keyboard in its own Keyflow input frame: while it is on the stack only
  // the editor's buttons answer keys. The piano keys are not frame-gated, so they still write.
  const frame = create_input_frame({ name: 'editor' });
  const stack = input_frame_manager.stack;
  const focused = $derived($stack.includes(frame));

  export function focus() {
    if (focused) return;
    input_frame_manager.push(frame);
    version++;
  }
  export function leave() { if (focused) frame.deactivate(); }
  // Tell the app when the editor loses the keyboard.
  let wasFocused = false;
  $effect(() => {
    const now = focused;
    if (wasFocused && !now) untrack(() => onleave?.());
    wasFocused = now;
  });

  /** Moves the editor's tools into the app toolbar (Svelte keeps them in this component and its input frame). */
  function portal(node: HTMLElement, target?: HTMLElement) {
    const place = (to?: HTMLElement) => { if (to && node.parentElement !== to) to.appendChild(node); };
    place(target);
    return { update: place, destroy() { node.remove(); } };
  }
  /** Piano keys write into the editor (unless it is disabled). */
  export function writing() { return !disabled; }
  export function writeKey(midi: number) { run(() => { editor.writeKey(midi); }); }

  // ── Live playing ─────────────────────────────────────────────────────────
  // Holding keys plays live from the cursor: the LiveEngine guesses the notes from the key
  // events, the view previews its guess (unconfirmed cells half opaque), and releasing the
  // last key writes the notes and moves the cursor past them. A single key with the cursor on a
  // note replaces that note instead (see Editor.writePlayed).
  let engine: LiveEngine | undefined;
  let guess = $state.raw<LiveGuess | undefined>();
  let frameRequest = 0;
  const now = () => performance.now() / 1000;

  export function liveOn(midi: number) {
    if (disabled) return;
    if (!engine?.active) {
      // A new session starts at the cursor; its cells are steps of the duration (1 over its denominator) at each measure's f.
      const seconds = editor.track(2048).map((spot) => spot.seconds);
      engine = new LiveEngine(cellClock((i) => seconds[Math.min(i, seconds.length - 1)]));
    }
    editor.octave = Math.max(0, Math.floor((midi - 21) / 12));
    engine.push({ midi, on: true, time: now() });
    animate();
  }

  export function liveOff(midi: number) {
    if (!engine) return;
    const final = engine.push({ midi, on: false, time: now() });
    if (final) {
      guess = undefined;
      cancelAnimationFrame(frameRequest);
      run(() => editor.writePlayed(final));
    } else guess = engine.guess(now());
  }

  /** Forget a session (keys lost without a release, e.g. the window lost focus). */
  export function liveCancel() {
    engine?.reset();
    guess = undefined;
    cancelAnimationFrame(frameRequest);
  }

  function animate() {
    cancelAnimationFrame(frameRequest);
    const step = () => {
      if (!engine?.active) return;
      guess = engine.guess(now());
      frameRequest = requestAnimationFrame(step);
    };
    step();
  }

  // ── Playback ─────────────────────────────────────────────────────────────
  // p plays the project from the cursor (or from the start, per the playback menu) with its own
  // player (no metronome). Playing never moves the cursor: the highlight follows the music, and
  // pausing ends playback, so the highlight is back on the cursor and p plays from it again.
  const player = new Player(untrack(() => instrument), new Metronome(DEFAULT_METRONOME));
  let playedInstrument = untrack(() => instrument.id);
  $effect(() => {
    if (instrument.id === playedInstrument) return;
    playedInstrument = instrument.id;
    player.setInstrument(instrument);
  });
  type PlayFrom = 'cursor' | 'start';
  let playFrom = $state<PlayFrom>(readPref('editor:play-from', 'cursor', (value): value is PlayFrom => isString(value) && ['cursor', 'start'].includes(value)));
  let playSpeed = $state(readPref('editor:play-speed', 1, (value): value is number => typeof value === 'number' && value >= .25 && value <= 2));
  player.setSpeed(untrack(() => playSpeed));
  const playing = $derived(player.notes);

  function togglePlay() {
    if (disabled) return;
    if (player.notes) { player.stop(); return; }
    player.load(toSong(editor.project));
    const [at] = editor.span();
    player.position = playFrom === 'cursor' ? { measure: editor.cursor.measure, offset: at } : { measure: 0, offset: 0 };
    void player.play();
  }
  function setPlayFrom(value: PlayFrom) { playFrom = value; writePref('editor:play-from', value); }
  function setPlaySpeed(value: number) { playSpeed = value; player.setSpeed(value); writePref('editor:play-speed', value); }

  onMount(() => () => { frame.deactivate(); player.dispose(); });

  // ── Commands ─────────────────────────────────────────────────────────────
  /** Sounds the note just written. */
  let lastWritten = 0;
  function preview() { if (lastWritten) onpreview?.(lastWritten); }
  /** A note key: replaces the selected note, or writes a new one (or sets the octave after o). */
  function write(value: number) {
    let pitch: number | undefined;
    run(() => { pitch = editor.digit(value); });
    if (pitch === undefined) return;
    lastWritten = pitch;
    preview();
  }
  /**
   * Enter: the next timeframe, unless a focused control (a piano key, a button) takes the Enter
   * itself. A closed field (status line, octave, duration) keeps the focus once applied: Enter is the editor's.
   */
  function next() {
    const active = document.activeElement;
    if (active instanceof HTMLElement && !active.closest('.editor-info, .hex-field') && active.closest('button, input, textarea, select, [role="button"]')) return;
    run(() => editor.next());
  }
  // Up and Down go to the next higher or lower note (then on into the next or previous frame).
  // Transposed, time runs down: Up and Down step frames, and Left and Right step notes
  // (pitch rises to the right, or to the left when inverted).
  const up = () => run(() => (transposed ? editor.frameStep(-1) : editor.nodeStep(inverted ? 1 : -1)));
  const down = () => run(() => (transposed ? editor.frameStep(1) : editor.nodeStep(inverted ? -1 : 1)));
  const left = () => run(() => (transposed ? editor.nodeStep(inverted ? 1 : -1) : editor.frameStep(-1)));
  const right = () => run(() => (transposed ? editor.nodeStep(inverted ? -1 : 1) : editor.frameStep(1)));

  let fileInput = $state<HTMLInputElement>();
  let lineBox = $state<{ enter: () => Promise<void> }>();

  function exportJson() {
    const song = toSong(editor.project, slug(editor.project.title));
    const blob = new Blob([JSON.stringify(song, null, 1) + '\n'], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${slug(editor.project.title)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    run(() => { editor.message = `exported ${link.download}`; });
  }
  const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';

  /**
   * Import: a project or song JSON, or a score from MIDI, MusicXML or compressed MusicXML
   * (.mxl), converted like scripts/song_import.py does (see src/lib/import).
   */
  async function importFile(file: File | undefined) {
    if (!file) return;
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const text = new TextDecoder().decode(data.subarray(0, 64)).trimStart();
      const project = text.startsWith('{') ? parseProject(new TextDecoder().decode(data)) : fromSong(await importScore(data, file.name));
      if (project.title === 'untitled' || !project.title) project.title = file.name.replace(/\.[^.]+$/, '');
      run(() => {
        editor.open(project);
        editor.tidy();
        editor.message = `imported ${file.name}`;
      });
    } catch (cause) {
      run(() => { editor.message = `could not import: ${cause instanceof Error ? cause.message : 'unreadable file'}`; });
    }
    if (fileInput) fileInput.value = '';
  }

  function reset() {
    run(() => {
      editor.open(newProject());
      editor.octave = 4;
      editor.cancelPrefix();
      editor.message = 'new project';
    });
  }

  // ── Layout ───────────────────────────────────────────────────────────────
  const ROW = $derived(min_box.value);
  const CELL = $derived(min_box.value / 2);
  const ORIGIN = $derived(lineWidths.origin * min_box.value);
  const OCTAVE = $derived(lineWidths.octave * min_box.value);
  const MEASURE = $derived(lineWidths.measure * min_box.value);
  const SUBDIVISION = $derived(lineWidths.subdivision * min_box.value);
  const GAP = $derived(Math.max(4, min_box.value / 8, ORIGIN + 2, OCTAVE + 2));
  // Transposed sizes, as in the sheet: L is a display cell along the stream, P a digit's slot across it.
  const L = $derived(transposed ? ROW * .8 : CELL);
  const P = $derived(transposed ? ROW * .6 : ROW);
  /** Transposed, a stream's drawing swaps its axes: x runs down the page and y across it. */
  const SWAP = 'matrix(0 1 1 0 0 0)';
  /** Puts an upright digit at (x, y) of a stream's drawing, whatever its orientation. */
  const at = (x: number, y: number) => (transposed ? { x: 0, y: 0, transform: `translate(${x} ${y}) ${SWAP}` } : { x, y });
  let width = $state(0);
  let viewHeight = $state(0);

  type View = {
    /** Live playing: where time is now (x in px within that measure). */
    head?: { measure: MeasureLayout; hand: string; x: number };
    systems: { marks: ReturnType<typeof layoutMarks>[number]; hands: { hand: string; stream: StreamLayout; stacked: ReturnType<typeof stackStream> }[] }[];
    cursor?: { system: number; hand: string; measure: MeasureLayout; from: number; to: number; note: SheetNote };
  };

  const view = $derived.by((): View => {
    void version;
    // While playing live, draw the project with the engine's guess written in (on a copy).
    let shown = editor;
    let pending: Set<string> | undefined;
    if (guess?.notes.length) {
      shown = new Editor(structuredClone(editor.project));
      shown.cursor = { ...editor.cursor };
      shown.grace = editor.grace;
      pending = new Set();
      shown.pendingInsert = editor.pendingInsert;
      shown.writePlayed(guess.notes, pending);
    }
    const song = toSong(shown.project, 'editor', pending);
    // Shown streams only, top to bottom: each is its own stream of the drawing.
    const visible = editor.visibleStreams();
    const showing = new Set(visible);
    const measures = song.measures.map((measure) => ({ ...measure, notes: measure.notes.filter((note) => showing.has(streamOf(note))),
      ...(measure.graceFrames ? { graceFrames: measure.graceFrames.filter((slots) => showing.has(slots.stream)) } : {}) }));
    // A folded stream is as long as the view is wide (transposed: tall); unfolded, it runs on.
    const columns = !fold ? Infinity : transposed ? Math.max(4, Math.floor((viewHeight - 24) / L)) : Math.max(4, Math.floor((width - 16) / CELL));
    const systems = layoutSystems(measures, columns, visible, transposed);
    const { cursor } = editor;
    const handName = cursor.stream;
    let found: View['cursor'];
    let head: View['head'];
    if (guess) {
      // The head: how long the keys have been held, as a line through the cell it is in.
      const whole = Math.floor(guess.head);
      const spot = editor.track(whole + 1)[whole];
      for (const system of systems) {
        const measure = system.hands.find((h) => h.hand === handName)?.stream.measures.find((m) => m.index === spot.measure);
        if (!measure) continue;
        const r = measure.resolution;
        const first = Math.min(r - 1, Math.floor(spot.at * r + 1e-9));
        const last = Math.max(first, Math.min(r - 1, Math.ceil((spot.at + spot.length) * r - 1e-9) - 1));
        const from = measure.columnOf[first];
        const to = measure.columnOf[last] + 1;
        head = { measure, hand: handName, x: (from + (guess.head - whole) * (to - from)) * L * measure.unit };
      }
    }
    systems.forEach((system, s) => {
      const stream = system.hands.find((h) => h.hand === handName)?.stream;
      const measure = stream?.measures.find((m) => m.index === cursor.measure);
      if (!stream || !measure || guess) return;
      // The cursor's cell on the measure's grid.
      const r = editor.resolutionOf();
      const per = measure.resolution / r;
      const graceColumn = editor.grace === undefined ? undefined : measure.graces?.[`${cursor.cell * per}:${handName}`]?.[editor.grace];
      const from = graceColumn ?? measure.columnOf[cursor.cell * per];
      const to = graceColumn !== undefined ? graceColumn + 1 : measure.columnOf[(cursor.cell + 1) * per - 1] + 1;
      const cell = editor.cellValue();
      let note: SheetNote | undefined;
      if (graceColumn !== undefined) {
        // In a grace frame: its note at the cursor's place, or a slot just above its notes.
        note = measure.notes.find((n) => n.grace && !n.skip && n.frame === graceColumn && (n.level ?? 0) === cursor.line);
        if (!note) {
          const below = measure.notes.filter((n) => n.grace && !n.skip && n.frame === graceColumn && (n.level ?? 0) < cursor.line)
            .reduce((top, n) => Math.max(top, n.midi), -Infinity);
          const midi = Number.isFinite(below) ? below + .5 : pitchOf(editor.octave, 0) - .5;
          note = { octave: Number.isFinite(below) ? octaveOf(below) : editor.octave, digit: '', frame: graceColumn, frames: 1, step: 1, tied: false,
            grace: true, skip: false, midi, art: [], level: cursor.line, cursor: true };
          measure.notes.push(note);
        }
      } else if (cell !== null) {
        note = measure.notes.find((n) => !n.skip && (n.level ?? 0) === cursor.line && n.frame <= from && from < n.frame + n.frames);
      }
      if (!note && graceColumn === undefined) {
        // An empty cell: a placeholder slot stacked like a note just above the lines below it,
        // so the cursor sits where the next note will go.
        const { lower, upper } = editor.bounds();
        const midi = lower !== undefined ? lower + .5 : upper !== undefined ? upper - .5 : pitchOf(editor.octave, 0) - .5;
        const octave = lower !== undefined ? octaveOf(lower) : upper !== undefined ? Math.min(editor.octave, octaveOf(upper)) : editor.octave;
        note = { octave, digit: '', frame: from, frames: to - from, step: to - from, tied: false, grace: false, skip: false, midi, art: [],
          level: cursor.line, cursor: true };
        measure.notes.push(note);
      }
      found = { system: s, hand: handName, measure, from, to, note: note! };
    });
    const stackedHands = systems.map((system) => (inverted ? [...system.hands].reverse() : system.hands).map(({ hand, stream }) => ({
      hand, stream, stacked: stackStream(stream, { row: P, mod: 0, gap: GAP }, simplifyOctaveLine, persistentLines),
    })));
    // Transposed, markings wrap to what the streams leave of the width (see the sheet).
    const across = stackedHands[0]?.reduce((sum, { stacked }) => sum + stacked.height + ROW / 4, 0) ?? 0;
    const marks = layoutMarks(systems, transposed ? Math.max(4, Math.floor((width - 16 - across - ROW / 2) / CELL)) : undefined, textDirection);
    return {
      systems: systems.map((system, s) => ({ marks: marks[s], hands: stackedHands[s] })),
      cursor: found,
      head,
    };
  });

  /** Where the music is while playing: one grid column of a measure, highlighted like the cursor. */
  const playhead = $derived.by(() => {
    if (!playing) return undefined;
    const { measure: index, offset } = player.position;
    for (const system of view.systems) {
      for (const { hand, stream } of system.hands) {
        const measure = stream.measures.find((m) => m.index === index);
        if (!measure) continue;
        const column = measure.columnOf[Math.min(measure.resolution - 1, Math.floor(offset * measure.resolution + 1e-9))];
        return { measure, hand, from: column, to: column + 1 };
      }
    }
    return undefined;
  });
  let playheadRect = $state<SVGRectElement>();
  // Keep the playhead in view (its whole line, or transposed, the playhead itself).
  $effect(() => { void player.position; ((fold ? playheadRect?.closest('.editor-system') : null) ?? playheadRect)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });

  const flip = (y: number, height: number) => (inverted ? height - y : y);
  function offsets(stream: StreamLayout) {
    let x = 0;
    return stream.measures.map((measure) => { const start = x; x += widthOf(measure) * L; return start; });
  }
  /** A stream's length in px (its width, or transposed its height). */
  const streamWidth = (stream: StreamLayout) => stream.x[stream.frames] * L;

  /** Click a measure: the cursor goes to the cell under the pointer, on its line. */
  function clickMeasure(event: MouseEvent, measure: MeasureLayout, hand: string) {
    const box = (event.currentTarget as SVGGraphicsElement).getBoundingClientRect();
    const along = transposed ? (event.clientY - box.top) / box.height : (event.clientX - box.left) / box.width;
    const at = Math.max(0, Math.min(.999999, along));
    run(() => {
      const target = hand;
      editor.target = undefined;
      const lines = editor.stream(measure.index, target).lines;
      const line = Math.min(editor.cursor.line, lines.length - 1);
      const r = lineResolution(editor.measure(measure.index), lines[line]);
      editor.moveTo({ measure: measure.index, stream: target, line, cell: Math.floor(at * r) });
    });
    if (onactivate) onactivate(); else focus();
  }

  // Keep the cursor in view.
  let cursorRect = $state<SVGRectElement>();
  $effect(() => { void version; ((fold ? cursorRect?.closest('.editor-system') : null) ?? cursorRect)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });

  const status = $derived.by(() => {
    void version;
    const { cursor, project } = editor;
    const measure = editor.measure();
    return {
      measure: cursor.measure + 1, measures: project.measures.length, line: cursor.line, lines: editor.stream().lines.length,
      f: editor.fAt(),
      stream: editor.find(cursor.stream)?.node.name ?? cursor.stream, streams: editor.visibleStreams().length,
      octave: editor.octave, pending: editor.pendingOctave, pendingInsert: editor.pendingInsert, num: editor.duration.num, den: editor.duration.den,
      message: editor.message,
      title: project.title,
    };
  });
  const DIGITS = Array.from({ length: 12 }, (_, d) => d);
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<section class="editor-screen" aria-label="Editor" data-playing={playing} data-focused={focused} data-octave={status.octave} data-duration={`${editor.duration.num}/${editor.duration.den}`}
  onpointerdown={() => (onactivate ? onactivate() : focus())}>
  <InputFrame {frame}>
    <!-- The editor's tools: shown in the app toolbar while the editor is the active pane. -->
    <div class="editor-header" use:portal={toolsTarget}>
    <div class="editor-toolbar" role="toolbar" aria-label="Editor tools">
      <!-- The note keys 0–b are typed straight into the sheet, so they have no toolbar buttons;
           their bindings stay (hidden), with the other tools shown as buttons. -->
      <div class="editor-typed" hidden>
        {#each DIGITS as d}
          <StaticInteractable keys={d.toString(16)} on_close={() => write(d)}>{d.toString(16)}</StaticInteractable>
        {/each}
      </div>
      <div class="editor-group">
        <StaticButton keys="i" on_close={() => run(() => editor.insertPrefix())}>insert{status.pendingInsert ? '…' : ''}</StaticButton>
        <StaticButton keys="enter" on_close={next}>next</StaticButton>
        <StaticButton keys="backspace" on_close={() => run(() => editor.backspace())}>delete</StaticButton>
        <StaticButton keys="x" on_close={() => run(() => editor.clear())}>clear</StaticButton>
      </div>
      <!-- Your output: the octave and duration new notes are written in. j and k move the selected
           note an octave instead; h and l (and w) also set the selected note's duration. -->
      <div class="editor-group" aria-label="Octave">
        <StaticButton keys="j" on_close={() => run(() => editor.shiftOctave(-1))}>lower</StaticButton>
        <span class="editor-octave" data-field="octave" data-value={status.octave} style:color={octaveLineColor(status.octave)}>
          <HexField label="octave" value={status.octave} min={MIN_OCTAVE} max={MAX_OCTAVE} enterTrigger="o"
            onchange={(value) => run(() => editor.setOctave(value))} />
        </span>
        <StaticButton keys="k" on_close={() => run(() => editor.shiftOctave(1))}>higher</StaticButton>
      </div>
      <!-- Duration in measures: w sets the numerator, d the denominator (both typed in base 16). -->
      <div class="editor-group" aria-label="Duration">
        <StaticButton keys="h" on_close={() => run(() => editor.shiftWidth(-1))}>shorter</StaticButton>
        <span class="editor-duration" data-field="duration" data-value={`${status.num}/${status.den}`}>
          <HexField label="duration numerator" value={status.num} min={1} max={16 * status.den} enterTrigger="w"
            onchange={(value) => run(() => editor.setDuration(value, status.den))} />/<HexField
            label="duration denominator" value={status.den} min={1} max={96} enterTrigger="d"
            onchange={(value) => run(() => editor.setDuration(status.num, value))} />
        </span>
        <StaticButton keys="l" on_close={() => run(() => editor.shiftWidth(1))}>longer</StaticButton>
      </div>
      <div class="editor-group" aria-label="Measures and streams">
        <StaticButton keys="ma" on_close={() => run(() => editor.addMeasure())}>add measure</StaticButton>
        <StaticButton keys="md" on_close={() => run(() => editor.deleteMeasure())}>delete measure</StaticButton>
        <StreamMenu {editor} {version} {run} {disabled} />
        <SubKeyframe label="timeframe" enterTrigger="t" class="toolbar-menu editor-timeframe" items={[
          { label: 'add grace frame', on_select: () => run(() => editor.addGraceFrame()) },
          { label: 'delete grace frame', on_select: () => run(() => editor.deleteGraceFrame()) },
          { label: 'skip / unskip this frame', on_select: () => run(() => editor.toggleSkip()) },
        ]} />
        <SubKeyframe label="project" enterTrigger="e" class="toolbar-menu editor-project" items={[
          { label: 'new project', on_select: reset },
          { label: 'import (json, midi, musicxml)', on_select: () => fileInput?.click() },
          { label: 'export json', on_select: exportJson },
        ]} />
      </div>
      <div class="editor-group" aria-label="Playback">
        <SubKeyframe label="play" enterTrigger="y" class="toolbar-menu editor-playback">
          {#snippet children(menu)}
            <span>start from</span>
            <Button on_close={() => { setPlayFrom('cursor'); menu.exit(); }}>cursor{playFrom === 'cursor' ? ' ✓' : ''}</Button>
            <Button on_close={() => { setPlayFrom('start'); menu.exit(); }}>beginning{playFrom === 'start' ? ' ✓' : ''}</Button>
            <div class="speed-setting">
              <span>speed ×{playSpeed.toFixed(2)}</span>
              <HorizontalSlider label="playback speed" value={playSpeed} min={0.25} max={2} step={0.05}
                valueText={(value) => `${value.toFixed(2)} times`} onchange={setPlaySpeed} class="speed-slider" />
            </div>
          {/snippet}
        </SubKeyframe>
        <PlayButton playing={!!playing} ontoggle={togglePlay} {disabled} class="editor-play" />
      </div>
      <div class="editor-group" aria-label="Cursor">
        <StaticButton keys="arrowleft" on_close={left}><span class="visually-hidden">left</span></StaticButton>
        <StaticButton keys="arrowright" on_close={right}><span class="visually-hidden">right</span></StaticButton>
        <StaticButton keys="arrowup" on_close={up}><span class="visually-hidden">up</span></StaticButton>
        <StaticButton keys="arrowdown" on_close={down}><span class="visually-hidden">down</span></StaticButton>
        {#if focused}
          <StaticButton keys="escape" on_close={() => (status.pending || status.pendingInsert ? run(() => editor.cancelPrefix()) : leave())}>
            ◂ editor</StaticButton>
        {/if}
      </div>
    </div>
    <div class="editor-info" role="status">
      {#if focused}
        <!-- Fields that configure: each opens with its key, Enter or Escape applies. -->
        <label>measure <NumberField label="measure" value={status.measure} min={1} max={Math.max(2, status.measures)} enterTrigger="g"
          onchange={(value) => { run(() => editor.jump(value)); void lineBox?.enter(); }} />/{status.measures}</label>
        <label>line <NumberField bind:this={lineBox} label="line" value={status.line} min={0} max={Math.max(1, status.lines - 1)} enterTrigger="n"
          onchange={(value) => run(() => editor.jump(status.measure, value))} /></label>
        <label>f <NumberField label="measures per second" value={status.f} min={0.01} max={20} step={0.01} enterTrigger="f"
          onchange={(value) => run(() => editor.setF(value))} /></label>
      {:else}
        <span data-field="measure">measure {status.measure}/{status.measures}</span>
        <span data-field="line">line {status.line}</span>
        <span data-field="f">{formatF(status.f)}</span>
      {/if}
      {#if status.streams > 1}<span data-field="stream">{status.stream}</span>{/if}
      {#if status.message}<span class="editor-message" data-field="message">{status.message}</span>{/if}
    </div>
    </div>
    <input class="visually-hidden" type="file" accept=".json,.mid,.midi,.xml,.musicxml,.mxl,application/json,audio/midi,audio/x-midi,application/vnd.recordare.musicxml+xml,application/vnd.recordare.musicxml" tabindex="-1" aria-hidden="true"
      bind:this={fileInput} onchange={(event) => importFile(event.currentTarget.files?.[0])} />
  </InputFrame>

  <div class="editor-scroll" bind:clientWidth={width} bind:clientHeight={viewHeight}>
    <!-- Keyflow's Document, with its own scroll tracker: it scrolls apart from the sheet's. It runs
         sideways like the sheet (along an unfolded stream, across folded transposed columns). Its
         paging keys are off: the editor's own keys move the cursor, which scrolls into view. -->
    <Document direction={transposed === fold ? 'horizontal' : 'vertical'} scrollKeys={false}>
    <div class="editor-streams" class:transposed class:columns={transposed && fold} data-fold={fold} data-measures={status.measures} data-transposed={transposed}>
      {#each view.systems as system, index}
        {@const top = system.hands[0].stream}
        <div class="sheet-stream-box editor-system" class:hands={system.hands.length > 1} class:inverted class:transposed data-system={index}>
          {#if transposed}
            {#if system.marks.texts.length}
              <SideMarks marks={system.marks} length={streamWidth(top)} cell={CELL} line={L} row={ROW} mirrored={inverted} order={inverted ? 5 : 0} />
            {/if}
          {:else if system.marks.texts.length}
            <svg class="sheet-marks" width={streamWidth(top)} height={ROW * system.marks.rows} viewBox={`0 0 ${streamWidth(top)} ${ROW * system.marks.rows}`}
              role="img" aria-label="Markings">
              {#each system.marks.texts as mark}
                <text class="sheet-mark" x={mark.frame * CELL} y={mark.row * ROW + ROW / 2}
                  >{#each mark.parts as part, i}<tspan data-kind={part.kind}>{i ? ' ' : ''}{part.text}</tspan>{/each}</text>
              {/each}
            </svg>
          {/if}
          <div class="sheet-hands" style:order="2">
            {#each system.hands as { hand, stream, stacked }}
              {@const height = stacked.height}
              {@const xs = offsets(stream)}
              {@const length = streamWidth(stream)}
              <!-- Transposed, the drawing swaps its axes: x runs down the page. -->
              <svg class="sheet-stream editor-stream" data-hand={hand} width={transposed ? height : length} height={transposed ? length : height}
                viewBox={transposed ? `0 0 ${height} ${length}` : `0 0 ${length} ${height}`}
                role="img" aria-label={`${editor.find(hand)?.node.name ?? hand}, measures ${stream.measures[0].number} to ${stream.measures.at(-1)!.number}`}>
                <g transform={transposed ? SWAP : undefined}>
                <line class="octave-zero" style:stroke={octaveLineColor(0)} x1="0" x2={streamWidth(stream)}
                  y1={flip(ORIGIN / 2, height)} y2={flip(ORIGIN / 2, height)} stroke-width={ORIGIN} />
                {#each stacked.lines as line}
                  {@const y = flip(line.y, height)}
                  <line class="octave-line" data-octave={line.octave} style:stroke={octaveLineColor(line.octave)} stroke-width={OCTAVE}
                    x1={stream.x[line.from] * L + 1} x2={stream.x[line.to] * L - 1} y1={y} y2={y} />
                {/each}
                {#each stacked.glyphs as glyph}
                  {@const x0 = stream.x[glyph.column] * L + 1}
                  {@const x1 = stream.x[glyph.column + 1] * L - 1}
                  {@const cx = (x0 + x1) / 2}
                  {@const ends = [flip(glyph.ys[0], height), flip(glyph.ys.at(-1)!, height)]}
                  {@const gt = Math.min(...ends)}
                  {@const gb = Math.max(...ends)}
                  {@const color = glyph.octaves.map((octave) => octaveLineColor(octave))}
                  <g class="octave-glyph" data-shape={glyph.shape} stroke-width={OCTAVE}>
                    {#if glyph.shape === 'diamond'}
                      {@const my = (gt + gb) / 2}
                      {@const r = Math.min((gb - gt) / 2, (x1 - x0) / 2)}
                      <line style:stroke={color[0]} x1={cx - r} y1={my} x2={cx} y2={my - r} />
                      <line style:stroke={color[1]} x1={cx} y1={my - r} x2={cx + r} y2={my} />
                      <line style:stroke={color[2]} x1={cx - r} y1={my} x2={cx} y2={my + r} />
                      <line style:stroke={color[3]} x1={cx} y1={my + r} x2={cx + r} y2={my} />
                    {:else if glyph.shape === 'triangle'}
                      <!-- Points toward the higher octaves: left edge the lowest line, right edge the next, base the highest. -->
                      {@const apex = flip(glyph.ys[2], height)}
                      {@const base = flip(glyph.ys[0], height)}
                      {@const r = Math.min(Math.abs(base - apex) / Math.sqrt(3), (x1 - x0) / 2)}
                      <line style:stroke={color[0]} x1={cx - r} y1={base} x2={cx} y2={apex} />
                      <line style:stroke={color[1]} x1={cx} y1={apex} x2={cx + r} y2={base} />
                      <line style:stroke={color[2]} x1={cx - r} y1={base} x2={cx + r} y2={base} />
                    {:else}
                      <!-- A wedge pointing toward the lower octaves, the lower line on the left. -->
                      {@const apex = flip(glyph.ys[0], height)}
                      {@const open = flip(glyph.ys[1], height)}
                      <line style:stroke={color[0]} x1={x0} y1={open} x2={cx} y2={apex} />
                      <line style:stroke={color[1]} x1={cx} y1={apex} x2={x1} y2={open} />
                    {/if}
                  </g>
                {/each}
                {#each stream.measures as measure, m}
                  {@const U = L * measure.unit}
                  <!-- svelte-ignore a11y_click_events_have_key_events -->
                  <g class="sheet-measure editor-measure" data-index={measure.index} transform={`translate(${xs[m]} 0)`}
                    onclick={(event) => clickMeasure(event, measure, hand)} role="presentation">
                    <rect class="measure-hit" x="0" y="0" width={widthOf(measure) * L} {height} />
                    {#each subdivisionLines(measure, lineWidths.undivided) as division}
                      <!-- A subdivision line: as many dashes as parts of the measure at its level. -->
                      <line class="subdivision" data-segments={division.segments} x1={division.x * U} x2={division.x * U} y1="0" y2={height}
                        stroke-width={SUBDIVISION} stroke-dasharray={`${height / (2 * division.segments - 1)} ${height / (2 * division.segments - 1)}`} />
                    {/each}
                    {#each measure.deleted as column}
                      <!-- A skipped (or missing) frame: a tall cross over the stream. -->
                      <g class="deleted-frame" data-index={measure.index} data-column={column}>
                        <line x1={(column + .15) * U} x2={(column + .85) * U} y1={height * .02} y2={height * .98} />
                        <line x1={(column + .85) * U} x2={(column + .15) * U} y1={height * .02} y2={height * .98} />
                      </g>
                    {/each}
                    {#if m > 0}<line class="barline" x1="0" x2="0" y1="0" y2={height} stroke-width={MEASURE} />{/if}
                    {#if playhead && playhead.measure === measure && playhead.hand === hand}
                      <rect bind:this={playheadRect} class="editor-playhead" data-measure={measure.index} x={playhead.from * U} y="0"
                        width={(playhead.to - playhead.from) * U} {height} />
                    {/if}
                    {#if !playing && view.cursor && view.cursor.measure === measure}
                      {@const slot = stacked.tops.get(view.cursor.note) ?? 0}
                      {@const h = stacked.heights.get(view.cursor.note) ?? P}
                      <rect bind:this={cursorRect} class="editor-cursor" data-measure={measure.index} data-line={editor.cursor.line}
                        data-cell={editor.cursor.cell} data-grace={editor.grace} x={view.cursor.from * U + 1} width={(view.cursor.to - view.cursor.from) * U - 2}
                        y={inverted ? height - slot - h : slot} height={h} />
                    {/if}
                    {#if view.head && view.head.measure === measure}
                      <line class="live-head" x1={view.head.x} x2={view.head.x} y1="0" y2={height} />
                    {/if}
                    {#each measure.notes as note}
                      {#if !note.cursor && !note.skip}
                        {@const t = stacked.tops.get(note)!}
                        {@const nh = stacked.heights.get(note)!}
                        {@const y = (inverted ? height - t - nh : t) + P / 2}
                        <!-- Live preview: cells not confirmed yet are drawn as a half-opaque outline. -->
                        {#if !note.tied}
                          <text class="sheet-note" class:unconfirmed={note.pending === 0} data-midi={note.midi} data-line={note.level ?? 0}
                            data-live={note.pending === undefined ? undefined : note.pending === 0 ? 'unconfirmed' : 'confirmed'}
                            style:fill={octaveLineColor(note.octave)} style:stroke={octaveLineColor(note.octave)}
                            {...at((note.frame + note.step / 2) * U, y)}>{note.digit}</text>
                        {/if}
                        {#each { length: Math.round(note.frames / note.step) - (note.tied ? 0 : 1) } as _, i}
                          {@const own = (note.tied ? 0 : 1) + i}
                          {@const x0 = (note.frame + own * note.step) * U}
                          {@const w = note.step * U}
                          <Hold symbol={holdSymbol} {x0} {w} {y} cell={L} upright={transposed} color={octaveLineColor(note.octave)} digit={note.digit}
                            unconfirmed={note.pending !== undefined && own >= note.pending}
                            live={note.pending === undefined ? undefined : own >= note.pending ? 'unconfirmed' : 'confirmed'} />
                        {/each}
                      {/if}
                    {/each}
                  </g>
                {/each}
                </g>
              </svg>
            {/each}
          </div>
        </div>
      {/each}
    </div>
    </Document>
  </div>
</section>

<style>
  .editor-screen {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    height: 100%;
    color: var(--primary);
    background: var(--background);
  }
  .editor-toolbar, .editor-info {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: .25rem .75rem;
    padding: .25rem .5rem;
  }
  .editor-info { border-bottom: 1px solid var(--tertiary); color: var(--primary); }
  .editor-info label { display: inline-flex; align-items: center; gap: .25rem; }
  .editor-message { color: var(--tertiary); }
  .editor-group { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem; }
  .editor-value { min-width: 1ch; text-align: center; font-weight: bold; }
  .deleted-frame line { stroke: var(--tertiary); stroke-width: 1.5; stroke-linecap: round; }
  .editor-scroll { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; padding: .5rem; }
  .editor-streams { display: flex; flex-direction: column; gap: calc(var(--min-box) / 2); padding-bottom: var(--min-box); }
  .sheet-hands { display: flex; flex-direction: column; gap: calc(var(--min-box) / 4); width: fit-content; position: relative; }
  .sheet-stream-box.hands .sheet-hands { border-top: calc(var(--min-box) / 8) solid var(--primary); padding-top: calc(var(--min-box) / 8); }
  .sheet-stream-box.hands.inverted .sheet-hands {
    border-top: 0; padding-top: 0;
    border-bottom: calc(var(--min-box) / 8) solid var(--primary); padding-bottom: calc(var(--min-box) / 8);
  }
  .sheet-stream, .sheet-marks { display: block; overflow: visible; }
  /* Transposed: markings and hands side by side; separate hands put the left hand on the left. */
  .editor-streams.transposed { width: fit-content; }
  /* Folded and transposed: the stream's columns sit left to right, and the editor scrolls sideways. */
  .editor-streams.columns { flex-direction: row; align-items: flex-start; gap: var(--min-box); padding-bottom: 0; }
  .sheet-stream-box.transposed { display: flex; flex-direction: row; align-items: flex-start; gap: calc(var(--min-box) / 8); width: fit-content; }
  .sheet-stream-box.transposed .sheet-hands { flex-direction: row; }
  .sheet-stream-box.hands.transposed .sheet-hands {
    border-top: 0; padding-top: 0; border-bottom: 0; padding-bottom: 0;
    border-left: calc(var(--min-box) / 8) solid var(--primary); padding-left: calc(var(--min-box) / 8);
  }
  .sheet-stream-box.hands.transposed.inverted .sheet-hands {
    border-left: 0; padding-left: 0;
    border-right: calc(var(--min-box) / 8) solid var(--primary); padding-right: calc(var(--min-box) / 8);
  }
  .sheet-mark { fill: currentColor; font-size: calc(var(--min-box) * .8); font-family: var(--font-mono, ui-monospace, monospace); dominant-baseline: central; white-space: pre; }
  .octave-zero, .octave-line { stroke: currentColor; }
  .octave-glyph line { stroke-linecap: round; }
  .barline { stroke: var(--tertiary); }
  .subdivision { stroke: var(--tertiary); }
  .measure-hit { fill: transparent; cursor: text; }
  .sheet-note {
    fill: currentColor;
    font-size: calc(var(--min-box) * .8);
    font-family: var(--font-mono, ui-monospace, monospace);
    text-anchor: middle;
    dominant-baseline: central;
    pointer-events: none;
  }
  .sheet-note { stroke-width: 0; }
  .sheet-note.unconfirmed { fill: none !important; stroke-width: 1px; stroke-opacity: .5; }
  .live-head { stroke: var(--primary); stroke-width: 2; pointer-events: none; }
  /* The cursor is a highlight, like the playhead, a little stronger. */
  .editor-cursor, .editor-playhead { fill: var(--primary); pointer-events: none; }
  .editor-cursor { fill-opacity: .3; }
  [data-focused='false'] .editor-cursor { fill: var(--tertiary); fill-opacity: .2; }
  .editor-playhead { fill-opacity: .15; }
</style>
