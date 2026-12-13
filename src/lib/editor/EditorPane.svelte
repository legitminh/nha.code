<!--
  The editor: one project (Project, over the engine) with a choice of views on it. This pane holds
  what the views share, which is the keyboard frame, the tools and playing; NhaView and RollView
  draw the notes. Which editors there are is set in editor.config.ts.
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { Button, Camera, HorizontalSlider, InputFrame, StaticButton, StaticInteractable, SubKeyframe, create_input_frame, input_frame_manager } from '@legitminh/keyflow';
  import { MAX_OCTAVE, MIN_OCTAVE, type LiveReply } from '@legitminh/nha.code.editor';
  import { editorConfig, type EditorId } from '../../../editor.config';
  import type { TextDirection } from '../sheet/layout';
  import type { LineWidths } from '../sheet/lines';
  import { formatF } from '../sheet/types';
  import { octaveLineColor } from '../colors';
  import { isString, readPref, writePref } from '../preferences';
  import type { HoldSymbol } from '../sheet/Hold.svelte';
  import PlayButton from '../sheet/PlayButton.svelte';
  import NumberField from './NumberField.svelte';
  import HexField from './HexField.svelte';
  import StreamMenu from './StreamMenu.svelte';
  import NhaView from './NhaView.svelte';
  import RollView from './RollView.svelte';
  import { Project } from './project.svelte';
  import { RollState } from './roll.svelte';

  let { lineWidths, inverted = false, transposed = false, fold = true, textDirection = 'parallel', simplifyOctaveLine = true, persistentLines = false, holdSymbol = 'dash', disabled = false, instrumentId, toolsTarget, onactivate, onleave }: {
    lineWidths: LineWidths;
    /** The sheet's Order setting: the nha.code view draws exactly like the sheet, and Up means visually up. */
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
    /** What streams without an instrument play with (Settings → Sheet pane → playback instrument). */
    instrumentId: string;
    /** The app toolbar's slot for the editor's tools: they are moved there, keeping their keys in the editor's input frame. */
    toolsTarget?: HTMLElement;
    /** A press in the editor: the app makes it the active pane (and calls focus). */
    onactivate?: () => void;
    /** The editor gave up the keyboard (Escape, or another pane took it). */
    onleave?: () => void;
  } = $props();

  // ── The project and its views ────────────────────────────────────────────
  const project = new Project(untrack(() => instrumentId));
  const { editor, player } = project;
  const roll = new RollState(project);
  $effect(() => { const id = instrumentId; untrack(() => project.setDefaultInstrument(id)); });

  const isEditor = (value: unknown): value is EditorId => editorConfig.editors.some(({ id }) => id === value);
  let kind = $state<EditorId>(readPref('editor:view', editorConfig.defaultEditor, isEditor));
  /** The views edit the same notes: changing over converts nothing. */
  function select(id: EditorId) {
    liveCancel();
    kind = id;
    writePref('editor:view', id);
  }
  function run(command: () => void, options?: { playing?: boolean }) {
    if (!disabled) project.run(command, options);
  }

  // The editor owns the keyboard in its own Keyflow input frame: while it is on the stack only
  // the editor's buttons answer keys. The piano keys are not frame-gated, so they still write.
  const frame = create_input_frame({ name: 'editor' });
  const stack = input_frame_manager.stack;
  const focused = $derived($stack.includes(frame));

  export function focus() {
    if (focused) return;
    input_frame_manager.push(frame);
    project.version++;
  }
  export function leave() { if (focused) frame.deactivate(); }
  const activate = () => { if (onactivate) onactivate(); else focus(); };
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

  // ── Live playing ─────────────────────────────────────────────────────────
  // Holding keys plays live from the cursor: the engine guesses the notes from the key events, the
  // view previews its guess (unconfirmed cells half opaque), and releasing the last key writes
  // the notes and moves the cursor past them. A single key with the cursor on a note replaces it.
  let head = $state.raw<LiveReply['head']>();
  let live = false;
  let frameRequest = 0;
  const now = () => performance.now() / 1000;
  function heard(reply: LiveReply) {
    live = reply.active;
    head = reply.active ? reply.head : undefined;
    if (reply.changed !== false) project.version++;
  }

  export function liveOn(midi: number) {
    if (disabled) return;
    if (player.playing) player.stop();
    heard(editor.liveOn(midi, now()));
    cancelAnimationFrame(frameRequest);
    const step = () => {
      if (!live) return;
      heard(editor.liveGuess(now()));
      frameRequest = requestAnimationFrame(step);
    };
    frameRequest = requestAnimationFrame(step);
  }
  export function liveOff(midi: number) {
    if (!live) return;
    heard(editor.liveOff(midi, now()));
    if (live) return;
    cancelAnimationFrame(frameRequest);
    run(() => {});  // written: save it
    roll.at = editor.position;
  }
  /** Forget a session (keys lost without a release, e.g. the window lost focus). */
  export function liveCancel() {
    if (!live) return;
    cancelAnimationFrame(frameRequest);
    editor.liveCancel();
    live = false;
    head = undefined;
    project.version++;
  }

  // ── Playback ─────────────────────────────────────────────────────────────
  // p plays the project from the cursor (or from the start, per the playback menu), each stream
  // with its instrument. Playing never moves the cursor: the highlight follows the music, and
  // pausing ends playback, so the highlight is back on the cursor and p plays from it again.
  const { playbackSpeed } = editorConfig.limits;
  type PlayFrom = 'cursor' | 'start';
  let playFrom = $state<PlayFrom>(readPref('editor:play-from', 'cursor', (value): value is PlayFrom => isString(value) && ['cursor', 'start'].includes(value)));
  player.setSpeed(readPref('editor:play-speed', 1, (value): value is number => typeof value === 'number' && value >= playbackSpeed.min && value <= playbackSpeed.max));

  function togglePlay() {
    if (disabled) return;
    if (player.playing) { player.stop(); return; }
    const { measure } = editor.cursor;
    const cursor = kind === 'piano-roll' ? roll.spot : { measure, at: Math.max(0, editor.position - editor.measures().starts[measure]) };
    player.play(playFrom === 'cursor' ? cursor : { measure: 0, at: 0 })
      .catch((cause) => project.say(`could not play: ${cause instanceof Error ? cause.message : 'no sound'}`));
  }
  function setPlayFrom(value: PlayFrom) { playFrom = value; writePref('editor:play-from', value); }
  function setPlaySpeed(value: number) { player.setSpeed(value); writePref('editor:play-speed', value); }

  onMount(() => () => { frame.deactivate(); cancelAnimationFrame(frameRequest); project.dispose(); });

  // ── Commands of the keys ────────────────────────────────────────────────────
  /** A note key: replaces the selected note, or writes a new one (or sets the octave after o), and sounds it. */
  function write(value: number) {
    let pitch: number | undefined;
    const { stream } = editor.cursor;
    if (kind === 'piano-roll') { if (!disabled) pitch = roll.type(value); }
    else run(() => { pitch = editor.digit(value); });
    if (pitch !== undefined) void player.preview(stream, pitch).catch(() => {});
  }
  /**
   * Enter: the next timeframe, unless a focused control (a piano key, a button) takes the Enter
   * itself. A closed field (status line, octave, duration) or menu keeps the focus once used: Enter is the editor's.
   */
  function next() {
    const active = document.activeElement;
    if (active instanceof HTMLElement && !active.closest('.editor-info, .hex-field, .editor-header .subkeyframe-trigger') && active.closest('button, input, textarea, select, [role="button"]')) return;
    if (kind === 'piano-roll') { if (!disabled) roll.next(); }
    else run(() => editor.next());
  }
  // Up and Down go to the next higher or lower note (then on into the next or previous frame).
  // Transposed, time runs down: Up and Down step frames, and Left and Right step notes
  // (pitch rises to the right, or to the left when inverted). In the piano roll they move the
  // selected notes, or the cursor.
  const steps = $derived(kind === 'piano-roll'
    ? { up: () => roll.transpose(1), down: () => roll.transpose(-1), left: () => roll.shift(-1), right: () => roll.shift(1) }
    : transposed
      ? { up: () => editor.frameStep(-1), down: () => editor.frameStep(1), left: () => editor.nodeStep(inverted ? 1 : -1), right: () => editor.nodeStep(inverted ? -1 : 1) }
      : { up: () => editor.nodeStep(inverted ? 1 : -1), down: () => editor.nodeStep(inverted ? -1 : 1), left: () => editor.frameStep(-1), right: () => editor.frameStep(1) });
  const step = (way: keyof typeof steps) => { if (kind === 'piano-roll') { if (!disabled) steps[way](); } else run(steps[way]); };
  const octave = (by: number) => (kind === 'piano-roll' ? roll.octave(by) : run(() => editor.shiftOctave(by)));
  const width = (by: number) => (kind === 'piano-roll' ? roll.stretch(by) : run(() => editor.shiftWidth(by)));

  const setOctave = (value: number) => (kind === 'piano-roll' ? roll.setOctave(value) : run(() => editor.setOctave(value)));
  const setDuration = (num: number, den: number) => (kind === 'piano-roll' ? roll.setDuration(num, den) : run(() => editor.setDuration(num, den)));

  let fileInput = $state<HTMLInputElement>();
  let lineBox = $state<{ enter: () => Promise<void> }>();
  /** A project file (.nha), song JSON, or a score from MIDI, MusicXML or compressed MusicXML (.mxl). */
  async function openFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file || disabled) return;
    await project.open(file);
    roll.at = editor.position;
  }

  const status = $derived.by(() => {
    void project.version;
    const { state } = editor;
    return {
      measure: state.cursor.measure + 1, measures: state.measures, line: state.cursor.line, lines: state.lines, f: state.f,
      stream: editor.find(state.cursor.stream)?.node.name ?? state.cursor.stream, streams: state.visible.length,
      octave: state.octave, pending: state.pendingOctave, pendingInsert: state.pendingInsert, num: state.duration.num, den: state.duration.den,
      message: state.message, canUndo: state.canUndo, canRedo: state.canRedo, selected: state.selection.length,
    };
  });
  /** The first selected note's loudness (none: by the dynamics). */
  const velocity = $derived.by(() => {
    void project.version;
    if (kind !== 'piano-roll' || !status.selected) return undefined;
    return editor.roll.view(0, editor.state.length).find((note) => note.selected)?.vel;
  });
  const DIGITS = Array.from({ length: 12 }, (_, d) => d);
</script>

<!-- A closed or hidden page saves what it still holds back. -->
<svelte:window onpagehide={() => project.flush()} />

<!-- A finger activates the editor as it lifts: the tools that appear would otherwise take its tap. -->
<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<section class="editor-screen" aria-label="Editor" data-editor={kind} data-playing={player.playing} data-loading={player.loading} data-focused={focused} data-octave={status.octave} data-duration={`${status.num}/${status.den}`}
  onpointerdown={(event) => { if (event.pointerType !== 'touch') activate(); }} onclick={activate}>
  <InputFrame {frame}>
    <!-- The editor's tools: shown in the app toolbar while the editor is the active pane. -->
    <div class="editor-header" use:portal={toolsTarget}>
    <!-- At most part of the screen: on a phone the tools scroll, so the notes keep their room. -->
    <Camera class="editor-tools-view">
    <div class="editor-toolbar" role="toolbar" aria-label="Editor tools">
      <div class="editor-group" aria-label="Editor">
        <SubKeyframe label="editor" enterTrigger="q" class="toolbar-menu editor-select" items={editorConfig.editors.map(({ id, name }) => (
          { id, label: `${name}${id === kind ? ' ✓' : ''}`, on_select: () => select(id) }))}>
          {#snippet triggerContent()}{editorConfig.editors.find(({ id }) => id === kind)?.name} ▾{/snippet}
        </SubKeyframe>
      </div>
      <!-- The note keys 0–b are typed straight into the notes, so they have no toolbar buttons;
           their bindings stay (hidden), with the other tools shown as buttons. -->
      <div class="editor-typed" hidden>
        {#each DIGITS as d}
          <StaticInteractable keys={d.toString(16)} on_close={() => write(d)}>{d.toString(16)}</StaticInteractable>
        {/each}
      </div>
      {#if kind === 'nha.code'}
        <div class="editor-group">
          <StaticButton keys="i" on_close={() => run(() => editor.insertPrefix())}>insert{status.pendingInsert ? '…' : ''}</StaticButton>
          <StaticButton keys="enter" on_close={next}>next</StaticButton>
          <StaticButton keys="backspace" on_close={() => run(() => editor.backspace())}>delete</StaticButton>
          <StaticButton keys="x" on_close={() => run(() => editor.clear())}>clear</StaticButton>
        </div>
      {:else}
        <div class="editor-group" aria-label="Selection">
          <StaticButton keys="enter" on_close={next}>next</StaticButton>
          <StaticButton keys="backspace" on_close={() => { if (!disabled) roll.backspace(); }}>delete</StaticButton>
          <StaticButton keys="i" on_close={() => roll.selectAll()}>select all</StaticButton>
          <StaticButton keys="c" on_close={() => roll.copy()}>copy</StaticButton>
          <StaticButton keys="x" on_close={() => roll.copy(true)}>cut</StaticButton>
          <StaticButton keys="v" on_close={() => roll.paste()}>paste</StaticButton>
          <SubKeyframe label="notes" enterTrigger="t" class="toolbar-menu roll-notes">
            {#snippet children(menu)}
              {@const act = (command: () => void) => () => { command(); menu.exit(); }}
              <span>{status.selected} selected</span>
              <Button on_close={act(() => roll.quantize(false))}>quantize starts to 1/{roll.grid}</Button>
              <Button on_close={act(() => roll.quantize(true))}>quantize starts and ends</Button>
              <Button on_close={act(() => roll.toStream())}>move to stream {status.stream}</Button>
              <div class="roll-velocity">
                <span>loudness {velocity ?? 'by the dynamics'}</span>
                <HorizontalSlider label="loudness" value={velocity ?? 80} min={1} max={127} step={1} onchange={(value) => roll.velocity(value)} class="speed-slider" />
                <Button on_close={() => roll.velocity()}>by the dynamics</Button>
              </div>
            {/snippet}
          </SubKeyframe>
        </div>
        <div class="editor-group" aria-label="Grid">
          <StaticButton keys="z" on_close={() => roll.setQuantized(!roll.quantized)}>quantize {roll.quantized ? 'on' : 'off'}</StaticButton>
          <SubKeyframe label="grid" enterTrigger="n" class="toolbar-menu roll-snap" items={editorConfig.pianoRoll.snaps.map((grid) => (
            { id: `grid:${grid}`, label: `1/${grid}${grid === roll.grid ? ' ✓' : ''}`, on_select: () => roll.setGrid(grid) }))}>
            {#snippet triggerContent()}grid 1/{roll.grid}{/snippet}
          </SubKeyframe>
          <StaticButton keys="-" on_close={() => roll.zoomBy(-1)}>zoom out</StaticButton>
          <StaticButton keys="=" on_close={() => roll.zoomBy(1)}>zoom in</StaticButton>
        </div>
      {/if}
      <!-- Your output: the octave and duration new notes are written in. j and k move the selected
           note (piano-roll: notes) an octave instead; h and l also set its duration. -->
      <div class="editor-group" aria-label="Octave">
        <StaticButton keys="j" on_close={() => octave(-1)}>lower</StaticButton>
        <span class="editor-octave" data-field="octave" data-value={status.octave} style:color={octaveLineColor(status.octave)}>
          <HexField label="octave" value={status.octave} min={MIN_OCTAVE} max={MAX_OCTAVE} enterTrigger="o"
            onchange={setOctave} />
        </span>
        <StaticButton keys="k" on_close={() => octave(1)}>higher</StaticButton>
      </div>
      <!-- Duration in measures: w sets the numerator, d the denominator (both typed in base 16). -->
      <div class="editor-group" aria-label="Duration">
        <StaticButton keys="h" on_close={() => width(-1)}>shorter</StaticButton>
        <span class="editor-duration" data-field="duration" data-value={`${status.num}/${status.den}`}>
          <HexField label="duration numerator" value={status.num} min={1} max={16 * status.den} enterTrigger="w"
            onchange={(value) => setDuration(value, status.den)} />/<HexField
            label="duration denominator" value={status.den} min={1} max={96} enterTrigger="d"
            onchange={(value) => setDuration(status.num, value)} />
        </span>
        <StaticButton keys="l" on_close={() => width(1)}>longer</StaticButton>
      </div>
      <div class="editor-group" aria-label="History">
        <StaticButton keys="u" disabled={!status.canUndo} on_close={() => run(() => editor.undo())}>undo</StaticButton>
        <StaticButton keys="r" disabled={!status.canRedo} on_close={() => run(() => editor.redo())}>redo</StaticButton>
      </div>
      <div class="editor-group" aria-label="Measures and streams">
        <StaticButton keys="ma" on_close={() => run(() => editor.addMeasure())}>add measure</StaticButton>
        <StaticButton keys="md" on_close={() => run(() => editor.deleteMeasure())}>delete measure</StaticButton>
        <StreamMenu {project} {run} {disabled} />
        {#if kind === 'nha.code'}
          <SubKeyframe label="timeframe" enterTrigger="t" class="toolbar-menu editor-timeframe" items={[
            { label: 'add grace frame', on_select: () => run(() => editor.addGraceFrame()) },
            { label: 'delete grace frame', on_select: () => run(() => editor.deleteGraceFrame()) },
            { label: 'skip / unskip this frame', on_select: () => run(() => editor.toggleSkip()) },
          ]} />
        {/if}
        <SubKeyframe label="project" enterTrigger="e" class="toolbar-menu editor-project" items={[
          { label: 'new project', on_select: () => { if (!disabled) project.create(); } },
          { label: 'open / import (nha, json, midi, musicxml)', on_select: () => fileInput?.click() },
          { label: 'save project (.nha)', on_select: () => { void project.export('nha'); } },
          { label: 'export midi', on_select: () => { void project.export('midi'); } },
          { label: 'export musicxml', on_select: () => { void project.export('musicxml'); } },
          { label: 'export audio (wav)', on_select: () => { void project.exportWav(); } },
          { label: 'export json (notes only)', on_select: () => { void project.export('song'); } },
        ]} />
      </div>
      <div class="editor-group" aria-label="Playback">
        <SubKeyframe label="play" enterTrigger="y" class="toolbar-menu editor-playback">
          {#snippet children(menu)}
            <span>start from</span>
            <Button on_close={() => { setPlayFrom('cursor'); menu.exit(); }}>cursor{playFrom === 'cursor' ? ' ✓' : ''}</Button>
            <Button on_close={() => { setPlayFrom('start'); menu.exit(); }}>beginning{playFrom === 'start' ? ' ✓' : ''}</Button>
            <div class="speed-setting">
              <span>speed ×{player.speed.toFixed(2)}</span>
              <HorizontalSlider label="playback speed" value={player.speed} min={playbackSpeed.min} max={playbackSpeed.max} step={playbackSpeed.step}
                valueText={(value) => `${value.toFixed(2)} times`} onchange={setPlaySpeed} class="speed-slider" />
            </div>
          {/snippet}
        </SubKeyframe>
        <PlayButton playing={player.playing} ontoggle={togglePlay} {disabled} class="editor-play" />
      </div>
      <div class="editor-group" aria-label="Cursor">
        <StaticButton keys="arrowleft" on_close={() => step('left')}><span class="visually-hidden">left</span></StaticButton>
        <StaticButton keys="arrowright" on_close={() => step('right')}><span class="visually-hidden">right</span></StaticButton>
        <StaticButton keys="arrowup" on_close={() => step('up')}><span class="visually-hidden">up</span></StaticButton>
        <StaticButton keys="arrowdown" on_close={() => step('down')}><span class="visually-hidden">down</span></StaticButton>
        {#if focused}
          <StaticButton keys="escape" on_close={() => (status.pending || status.pendingInsert ? run(() => editor.cancelPrefix()) : leave())}>
            ◂ editor</StaticButton>
        {/if}
      </div>
    </div>
    </Camera>
    <div class="editor-info" role="status">
      {#if focused}
        <!-- Fields that configure: each opens with its key, Enter or Escape applies. -->
        <label>measure <NumberField label="measure" value={status.measure} min={1} max={Math.max(2, status.measures)} enterTrigger="g"
          onchange={(value) => {
            if (kind === 'piano-roll') { roll.goto(editor.measures().starts[Math.min(value, status.measures) - 1]); return; }
            run(() => editor.jump(value));
            void lineBox?.enter();
          }} />/{status.measures}</label>
        {#if kind === 'nha.code'}
          <label>line <NumberField bind:this={lineBox} label="line" value={status.line} min={0} max={Math.max(1, status.lines - 1)} enterTrigger="n"
            onchange={(value) => run(() => editor.jump(status.measure, value))} /></label>
        {/if}
        <label>f <NumberField label="measures per second" value={status.f} min={0.01} max={20} step={0.01} enterTrigger="f"
          onchange={(value) => run(() => editor.setF(value))} /></label>
      {:else}
        <span data-field="measure">measure {status.measure}/{status.measures}</span>
        {#if kind === 'nha.code'}<span data-field="line">line {status.line}</span>{/if}
        <span data-field="f">{formatF(status.f)}</span>
      {/if}
      {#if status.streams > 1}<span data-field="stream">{status.stream}</span>{/if}
      {#if kind === 'piano-roll' && status.selected}<span data-field="selected">{status.selected} selected</span>{/if}
      {#if project.remote.length}
        <Button {disabled} on_close={() => project.allowRemote()}>load samples from {project.remote.join(', ')}</Button>
      {/if}
      {#if project.busy}
        <span class="editor-message" data-field="busy">{project.busy}</span>
        {#if project.busy.startsWith('wav')}<Button on_close={() => project.cancelExport()}>cancel</Button>{/if}
      {/if}
      {#if player.loading}<span class="editor-message">loading samples…</span>{/if}
      {#if status.message}<span class="editor-message" data-field="message">{status.message}</span>{/if}
    </div>
    </div>
    <input class="visually-hidden" type="file" accept=".nha,.json,.mid,.midi,.xml,.musicxml,.mxl,application/vnd.nhacode.project+zip,application/json,audio/midi,audio/x-midi,application/vnd.recordare.musicxml+xml,application/vnd.recordare.musicxml" tabindex="-1" aria-hidden="true"
      bind:this={fileInput} onchange={(event) => openFile(event.currentTarget)} />
  </InputFrame>

  {#if kind === 'piano-roll'}
    <RollView {project} {roll} active={focused} {disabled} />
  {:else}
    <NhaView {project} {head} {lineWidths} {inverted} {transposed} {fold} {textDirection} {simplifyOctaveLine} {persistentLines} {holdSymbol} onfocus={activate} />
  {/if}
</section>

<style>
  .editor-header { display: flex; flex-direction: column; }
  .editor-header :global(.editor-tools-view) { flex: none; max-height: 42dvh; }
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
  .roll-velocity { display: flex; flex-direction: column; align-items: flex-start; gap: .25rem; min-width: 12rem; }
</style>
