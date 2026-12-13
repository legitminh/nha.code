<!--
  The piano-roll view: time runs right and pitch runs up, whatever the sheet's order and transpose
  settings. Notes of the current stream are solid, those of the other shown streams faint.
  Pressing an empty place begins a note and lifting ends it (a click adds one of the duration; with
  shift, a drag selects what it touches); dragging a note moves the selection, its ends change the
  length. Every command is the engine's (editor.roll).
-->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { Document, create_camera, min_box } from '@legitminh/keyflow';
  import type { RollNote } from '@legitminh/nha.code.editor';
  import { editorConfig } from '../../../editor.config';
  import { octaveLineColor } from '../colors';
  import type { Project } from './project.svelte';
  import type { RollState } from './roll.svelte';

  let { project, roll, active, disabled = false }: {
    project: Project;
    roll: RollState;
    /** The editor has the keyboard. The press that gives it changes nothing: its tools appear and move the view. */
    active: boolean;
    disabled?: boolean;
  } = $props();
  const { editor, player } = untrack(() => project);
  const { low: LOW, high: HIGH } = editorConfig.pianoRoll.pitches;
  const A0 = 21;
  const octaveOf = (midi: number) => Math.floor((midi - A0) / 12);
  const digitOf = (midi: number) => (((midi - A0) % 12) + 12) % 12;
  /** The rows of the piano's black keys: A♯, C♯, D♯, F♯, G♯. */
  const BLACK = new Set([1, 4, 6, 9, 11]);

  // ── Sizes ──
  const R = $derived(min_box.value * .5);       // a pitch's row
  const M = $derived(min_box.value * roll.zoom); // a measure
  const KEYS = $derived(min_box.value * 1.25);
  const RULER = $derived(min_box.value * .75);
  const height = $derived((HIGH - LOW + 1) * R);
  const yOf = (midi: number) => (HIGH - midi) * R;

  const camera = create_camera();
  let width = $state(0);
  let viewHeight = $state(0);
  const measures = $derived.by(() => { void project.version; return editor.measures(); });
  const length = $derived(measures.starts.at(-1)!);
  const count = $derived(measures.starts.length - 1);
  /** One more measure to write into: a note put there makes it. */
  const total = $derived(length + 1);

  // Only what is in view is drawn, by whole measures.
  const from = $derived(Math.max(0, Math.floor(camera.x / M) - 1));
  const to = $derived(Math.min(Math.ceil(total), Math.ceil((camera.x + width) / M) + 1));
  const notes = $derived.by(() => { void project.version; return editor.roll.view(from, to); });
  const stream = $derived.by(() => { void project.version; return editor.cursor.stream; });
  const visible = $derived.by(() => { void project.version; return new Set(editor.visibleStreams()); });
  /** Others first, so the current stream is on top; selected ones on top of that. */
  const shown = $derived.by(() => {
    const rank = (note: RollNote) => (note.stream !== stream ? 0 : note.selected ? 2 : 1);
    return notes.filter((note) => visible.has(note.stream)).sort((a, b) => rank(a) - rank(b));
  });
  /** Barlines and grid lines in view. Grid lines closer than a few pixels are left out. */
  const lines = $derived.by(() => {
    const bars: { at: number; index: number }[] = [];
    const steps: { at: number; beat: boolean }[] = [];
    const snap = roll.snap;
    measures.starts.forEach((start, index) => {
      if (start > to || start < from - 1) return;
      bars.push({ at: start, index });
      const end = measures.starts[index + 1];
      if (end === undefined) return;
      const beats = Math.max(1, measures.beats[index] || 1);
      const of = (parts: number, beat: boolean) => {
        if (M / parts < 5) return;
        for (let i = 1; start + i / parts < end - 1e-9; i++) steps.push({ at: start + i / parts, beat });
      };
      if (snap) of(snap, false);
      of(beats, true);
    });
    return { bars, steps };
  });
  const rows = Array.from({ length: HIGH - LOW + 1 }, (_, i) => HIGH - i);

  // ── Scrolling: to the cursor and its notes at first, then after the cursor and the music ──
  function reveal(position: number, margin = 0) {
    const viewport = camera.viewport;
    if (!viewport || !width) return;
    const x = position * M;
    const room = width - KEYS;
    if (x >= viewport.scrollLeft + margin && x <= viewport.scrollLeft + room - margin) return;
    viewport.scrollLeft = Math.max(0, x - room * .1);
  }
  onMount(() => {
    roll.at = editor.position;
    const frame = requestAnimationFrame(() => {
      const viewport = camera.viewport;
      if (!viewport) return;
      reveal(roll.at);
      const near = editor.roll.view(Math.floor(roll.at), Math.floor(roll.at) + 2).filter((note) => note.stream === editor.cursor.stream);
      const middle = near.length ? near.reduce((sum, note) => sum + note.midi, 0) / near.length : A0 + 12 * editor.octave + 6;
      viewport.scrollTop = Math.max(0, RULER + yOf(middle) - viewport.clientHeight / 2);
    });
    return () => cancelAnimationFrame(frame);
  });
  $effect(() => { const at = roll.at; untrack(() => reveal(at)); });
  /** A typed note out of view comes to its middle. */
  function revealPitch(midi: number) {
    const viewport = camera.viewport;
    if (!viewport) return;
    const y = yOf(midi), room = viewport.clientHeight - RULER;
    if (y >= viewport.scrollTop && y + R <= viewport.scrollTop + room) return;
    viewport.scrollTop = Math.max(0, y + R / 2 - room / 2);
  }
  $effect(() => { const note = roll.typed; if (note) untrack(() => { reveal(roll.at); revealPitch(note.midi); }); });
  const playhead = $derived(player.playing ? (measures.starts[player.position.measure] ?? 0) + player.position.at : undefined);
  $effect(() => { const at = playhead; if (at !== undefined) untrack(() => reveal(at)); });

  // ── Pointer ──
  type Drag =
    | { kind: 'move' | 'start' | 'end'; note: RollNote; time: number; midi: number; moved: boolean; pitch: number }
    | { kind: 'draw'; time: number; midi: number; x: number; y: number; moved: boolean; touch: boolean }
    | { kind: 'box'; time: number; midi: number; x: number; y: number; moved: boolean; touch: boolean };
  let plot = $state<HTMLDivElement>();
  let drag: Drag | undefined;
  let box = $state<{ time: [number, number]; pitch: [number, number] }>();
  let edge = $state(false);

  function spotOf(event: PointerEvent) {
    const rect = plot!.getBoundingClientRect();
    return { time: (event.clientX - rect.left) / M, midi: Math.max(LOW, Math.min(HIGH, HIGH - Math.floor((event.clientY - rect.top) / R))) };
  }
  const widthOf = (note: RollNote) => Math.max(note.length * M, 4);
  function hit(time: number, midi: number) {
    return shown.findLast((note) => !note.grace && note.midi === midi && time >= note.at && time <= note.at + widthOf(note) / M);
  }
  /** Which part of a note a place is on: its ends stretch it, unless it is too short for that. */
  function partOf(note: RollNote, time: number): 'move' | 'start' | 'end' {
    const reach = Math.min(8, widthOf(note) / 4) / M;
    return time > note.at + note.length - reach ? 'end' : time < note.at + reach ? 'start' : 'move';
  }
  const sound = (midi: number) => { void player.preview(stream, midi).catch(() => {}); };

  function down(event: PointerEvent) {
    if (disabled || !active || event.button !== 0 || drag) return;
    const { time, midi } = spotOf(event);
    const note = hit(time, midi);
    const more = event.shiftKey || event.metaKey || event.ctrlKey;
    if (note && note.stream !== stream) {
      // A note of another stream: edit that stream.
      project.run(() => { editor.pick(note.stream); editor.roll.select([note.id]); });
      return;
    }
    plot!.setPointerCapture(event.pointerId);
    if (!note) {
      const touch = event.pointerType === 'touch';
      drag = { kind: more ? 'box' : 'draw', time, midi, x: event.clientX, y: event.clientY, moved: false, touch };
      // A finger may be about to scroll: it sounds as it lifts.
      if (!more && !touch) { if (player.playing) player.stop(); sound(midi); }
      return;
    }
    if (more) { project.run(() => editor.roll.select([note.id], 'toggle')); return; }
    if (!note.selected) project.run(() => editor.roll.select([note.id]));
    if (player.playing) player.stop();
    editor.roll.beginDrag();
    drag = { kind: partOf(note, time), note, time, midi, moved: false, pitch: 0 };
    sound(note.midi);
  }
  function move(event: PointerEvent) {
    const { time, midi } = spotOf(event);
    if (!drag) {
      const note = event.pointerType === 'mouse' ? hit(time, midi) : undefined;
      edge = !!note && note.stream === stream && partOf(note, time) !== 'move';
      return;
    }
    if (drag.kind === 'draw' || drag.kind === 'box') {
      const began = drag.moved;
      const across = drag.kind === 'draw' && !drag.touch ? 0 : event.clientY - drag.y;
      drag.moved ||= Math.hypot(event.clientX - drag.x, across) > 5;
      // A finger scrolls the view instead.
      if (!drag.moved || drag.touch) return;
      if (drag.kind === 'draw') {
        if (!began) editor.roll.beginDrag();
        const { time: from, midi } = drag;
        project.run(() => editor.roll.drag('draw', { stream, from, to: Math.max(0, time), midi, snap: roll.snap }), { keep: false });
      } else box = { time: [Math.min(drag.time, time), Math.max(drag.time, time)], pitch: [Math.min(drag.midi, midi), Math.max(drag.midi, midi)] };
      return;
    }
    const { kind, note } = drag;
    const by = time - drag.time;
    const pitch = midi - drag.midi;
    if (!drag.moved && pitch === 0 && Math.abs(by * M) < 4) return;
    drag.moved = true;
    project.run(() => {
      if (kind === 'move') editor.roll.drag('move', { by, pitch, anchor: note.id, snap: roll.snap });
      else editor.roll.drag('resize', { by, start: kind === 'start', anchor: note.id, snap: roll.snap });
    }, { keep: false });
    if (kind === 'move' && pitch !== drag.pitch) { drag.pitch = pitch; sound(Math.max(0, Math.min(127, note.midi + pitch))); }
  }
  function up(event: PointerEvent, keep = true) {
    const done = drag;
    drag = undefined;
    if (!done) return;
    if (done.kind !== 'box' && done.kind !== 'draw') {
      project.run(() => {
        editor.roll.endDrag(keep);
        if (keep && !done.moved) editor.roll.select([done.note.id]);
      });
      return;
    }
    if (done.kind === 'draw') {
      if (done.moved) { if (!done.touch) project.run(() => editor.roll.endDrag(keep)); return; }
      if (!keep) return;
      project.run(() => {
        const { num, den } = editor.duration;
        editor.roll.add({ stream, at: done.time, num, den, midi: done.midi }, roll.snap);
      });
      if (done.touch) sound(done.midi);
      return;
    }
    const area = box;
    box = undefined;
    if (!keep) return;
    if (area) project.run(() => editor.roll.selectBox({ ...area, stream, add: true }));
    else if (!done.moved) roll.deselect();
  }
  function rule(event: PointerEvent) {
    if (disabled || !active || event.button !== 0) return;
    roll.goto((event.clientX - (event.currentTarget as HTMLElement).getBoundingClientRect().left) / M);
  }
</script>

<div class="roll-scroll" bind:clientWidth={width} bind:clientHeight={viewHeight}>
  <Document direction="horizontal" {camera} scrollKeys={false}>
    <div class="roll" data-measures={count} data-stream={stream} data-snap={roll.snap}
      style:grid-template={`${RULER}px ${height}px / ${KEYS}px ${total * M}px`} style:--row={`${R}px`}>
      <div class="roll-corner"></div>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="roll-ruler" onpointerdown={rule}>
        {#each lines.bars as bar (bar.index)}
          {#if bar.index < measures.starts.length - 1}<span class="roll-number" style:left={`${bar.at * M}px`}>{bar.index + 1}</span>{/if}
        {/each}
        <span class="roll-mark" style:left={`${(playhead ?? roll.at) * M}px`}></span>
      </div>
      <div class="roll-keys" aria-hidden="true">
        {#each rows as midi (midi)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="roll-key" class:black={BLACK.has(digitOf(midi))} data-key={midi} style:color={octaveLineColor(Math.max(0, octaveOf(midi)))}
            onpointerdown={() => { if (!disabled) sound(midi); }}>
            {#if digitOf(midi) === 0 && octaveOf(midi) >= 0}<span class="roll-octave">{octaveOf(midi)}</span>{/if}<span>{digitOf(midi).toString(16)}</span>
          </div>
        {/each}
      </div>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="roll-plot" class:edge bind:this={plot} onpointerdown={down} onpointermove={move} onpointerup={(event) => up(event)} onpointercancel={(event) => up(event, false)}>
        <svg role="img" aria-label={`Piano roll, stream ${editor.find(stream)?.node.name ?? stream}`} style:left={`${from * M}px`}
          width={(to - from) * M} {height} viewBox={`${from * M} 0 ${(to - from) * M} ${height}`}>
          {#each rows as midi (midi)}
            {#if BLACK.has(digitOf(midi))}<rect class="roll-black" x={from * M} y={yOf(midi)} width={(to - from) * M} height={R} />{/if}
            {#if digitOf(midi) === 0 && octaveOf(midi) >= 0}
              <line class="roll-octave-line" style:stroke={octaveLineColor(octaveOf(midi))} x1={from * M} x2={to * M} y1={yOf(midi) + R} y2={yOf(midi) + R} />
            {/if}
          {/each}
          {#each lines.steps as step}<line class="roll-step" class:beat={step.beat} x1={step.at * M} x2={step.at * M} y1="0" y2={height} />{/each}
          {#each lines.bars as bar (bar.index)}<line class="roll-bar" x1={bar.at * M} x2={bar.at * M} y1="0" y2={height} />{/each}
          <rect class="roll-after" x={length * M} y="0" width={M} {height} />
          {#each shown as note (note.id)}
            {@const w = note.grace ? R * .4 : widthOf(note)}
            {@const color = octaveLineColor(Math.max(0, octaveOf(note.midi)))}
            <g class="roll-note" class:other={note.stream !== stream} class:selected={note.selected} class:grace={note.grace}
              data-id={note.id} data-midi={note.midi} data-at={note.at} data-length={note.length} data-stream={note.stream} data-vel={note.vel}>
              <rect x={note.at * M + .5 - (note.grace ? w : 0)} y={yOf(note.midi) + 1} width={Math.max(2, w - 1)} height={R - 2} rx="2"
                style:fill={color} style:fill-opacity={note.vel ? .25 + .6 * note.vel / 127 : undefined} style:stroke={color} />
              {#if w > R * .7}<text x={note.at * M + 4} y={yOf(note.midi) + R / 2}>{digitOf(note.midi).toString(16)}</text>{/if}
            </g>
          {/each}
          {#if box}
            <rect class="roll-box" x={box.time[0] * M} y={yOf(box.pitch[1])} width={(box.time[1] - box.time[0]) * M} height={(box.pitch[1] - box.pitch[0] + 1) * R} />
          {/if}
          <line class={playhead === undefined ? 'roll-cursor' : 'roll-playhead'} data-at={playhead ?? roll.at} x1={(playhead ?? roll.at) * M} x2={(playhead ?? roll.at) * M} y1="0" y2={height} />
        </svg>
      </div>
    </div>
  </Document>
</div>

<style>
  .roll-scroll { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
  .roll { display: grid; width: max-content; position: relative; font: calc(var(--row) * .8) / var(--row) var(--font-mono, ui-monospace, monospace); }
  .roll-corner, .roll-ruler, .roll-keys { background: var(--background); position: sticky; }
  .roll-corner { left: 0; top: 0; z-index: 3; border-bottom: 1px solid var(--tertiary); border-right: 1px solid var(--tertiary); }
  .roll-ruler { top: 0; z-index: 2; border-bottom: 1px solid var(--tertiary); cursor: pointer; overflow: hidden; touch-action: pan-x; }
  .roll-number { position: absolute; bottom: 0; padding-left: .25rem; color: var(--tertiary); }
  .roll-mark { position: absolute; bottom: 0; width: 2px; height: 100%; background: var(--primary); }
  .roll-keys { left: 0; z-index: 1; border-right: 1px solid var(--tertiary); }
  .roll-key { height: var(--row); display: flex; justify-content: flex-end; gap: .5ch; padding-right: .4ch; box-sizing: border-box; cursor: pointer; }
  .roll-key.black { background: color-mix(in srgb, var(--primary) 8%, transparent); }
  .roll-octave { flex: 1; padding-left: .4ch; color: var(--tertiary); }
  .roll-plot { position: relative; cursor: crosshair; }
  .roll-plot.edge { cursor: ew-resize; }
  .roll-plot svg { position: absolute; top: 0; display: block; }
  .roll-black { fill: var(--primary); fill-opacity: .05; }
  .roll-octave-line { stroke-width: 1; stroke-opacity: .6; }
  .roll-step { stroke: var(--tertiary); stroke-opacity: .2; }
  .roll-step.beat { stroke-opacity: .5; }
  .roll-bar { stroke: var(--tertiary); stroke-width: 2; }
  .roll-after { fill: var(--tertiary); fill-opacity: .12; pointer-events: none; }
  .roll-note rect { fill-opacity: .75; stroke-width: 1; }
  .roll-note:not(.other) { cursor: grab; touch-action: none; }
  .roll-note.other rect { fill-opacity: .15 !important; stroke-opacity: .5; }
  .roll-note.other text { opacity: .5; }
  .roll-note.selected rect { stroke: var(--primary) !important; stroke-width: 2.5; }
  .roll-note.grace { pointer-events: none; }
  .roll-plot.edge .roll-note { cursor: ew-resize; }
  .roll-note text { fill: var(--primary); dominant-baseline: central; pointer-events: none; }
  .roll-box { fill: var(--primary); fill-opacity: .1; stroke: var(--primary); stroke-dasharray: 4 3; }
  .roll-cursor, .roll-playhead { stroke: var(--primary); stroke-width: 2; pointer-events: none; }
  .roll-cursor { stroke-opacity: .6; stroke-dasharray: 6 4; }
</style>
