<!--
  The nha.code view: the project drawn like the sheet, with a text-like cursor on its lines of
  cells. It draws what the engine gives (editor.song()) and sends clicks back as commands.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { Document, min_box } from '@legitminh/keyflow';
  import type { LiveReply } from '@legitminh/nha.code.editor';
  import { pitchOf } from '@legitminh/nha.code.editor';
  import { layoutMarks, layoutSystems, subdivisionLines, octaveOf, stackStream, widthOf, type MeasureLayout, type SheetNote, type StreamLayout, type TextDirection } from '../sheet/layout';
  import type { LineWidths } from '../sheet/lines';
  import { streamOf } from '../sheet/types';
  import { octaveLineColor } from '../colors';
  import Hold, { type HoldSymbol } from '../sheet/Hold.svelte';
  import SideMarks from '../sheet/SideMarks.svelte';
  import type { Project } from './project.svelte';

  let { project, head: liveHead, lineWidths, inverted, transposed, fold, textDirection, simplifyOctaveLine, persistentLines, holdSymbol, onfocus }: {
    project: Project;
    /** Playing live: where time is now. The cursor is hidden meanwhile. */
    head?: LiveReply['head'];
    lineWidths: LineWidths;
    inverted: boolean;
    transposed: boolean;
    fold: boolean;
    textDirection: TextDirection;
    simplifyOctaveLine: boolean;
    persistentLines: boolean;
    holdSymbol: HoldSymbol;
    /** A measure was clicked. */
    onfocus: () => void;
  } = $props();
  const { editor, player } = untrack(() => project);
  const playing = $derived(player.playing);
  const count = $derived.by(() => { void project.version; return editor.measureCount; });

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
    void project.version;
    // While playing live, the song has the engine's guess written in.
    const song = editor.song();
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
    if (liveHead) {
      // The head: how long the keys have been held, as a line through the cell it is in.
      const spot = liveHead;
      for (const system of systems) {
        const measure = system.hands.find((h) => h.hand === handName)?.stream.measures.find((m) => m.index === spot.measure);
        if (!measure) continue;
        const r = measure.resolution;
        const first = Math.min(r - 1, Math.floor(spot.at * r + 1e-9));
        const last = Math.max(first, Math.min(r - 1, Math.ceil((spot.at + spot.length) * r - 1e-9) - 1));
        const from = measure.columnOf[first];
        const to = measure.columnOf[last] + 1;
        head = { measure, hand: handName, x: (from + spot.part * (to - from)) * L * measure.unit };
      }
    }
    systems.forEach((system, s) => {
      const stream = system.hands.find((h) => h.hand === handName)?.stream;
      const measure = stream?.measures.find((m) => m.index === cursor.measure);
      if (!stream || !measure || liveHead) return;
      // The cursor's cell on the measure's grid.
      const r = editor.state.resolution;
      const per = measure.resolution / r;
      const graceColumn = editor.grace === undefined ? undefined : measure.graces?.[`${cursor.cell * per}:${handName}`]?.[editor.grace];
      const from = graceColumn ?? measure.columnOf[cursor.cell * per];
      const to = graceColumn !== undefined ? graceColumn + 1 : measure.columnOf[(cursor.cell + 1) * per - 1] + 1;
      const { cell } = editor.state;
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
        const lower = editor.state.bounds.lower ?? undefined;
        const upper = editor.state.bounds.upper ?? undefined;
        const midi = lower !== undefined ? lower + .5 : upper !== undefined ? upper - .5 : pitchOf(editor.octave, 0) - .5;
        const octave = lower !== undefined ? octaveOf(lower) : upper !== undefined ? Math.min(editor.octave, octaveOf(upper)) : editor.octave;
        note = { octave, digit: '', frame: from, frames: to - from, step: to - from, tied: false, grace: false, skip: false, midi, art: [],
          level: cursor.line, cursor: true };
        measure.notes.push(note);
      }
      found = { system: s, hand: handName, measure, from, to, note: note! };
    });
    const stackedHands = systems.map((system) => (inverted ? [...system.hands].reverse() : system.hands).map(({ hand, stream }) => ({
      hand, stream, stacked: stackStream(stream, { row: P, mod: 0, gap: GAP, glyph: ROW / 2 }, simplifyOctaveLine, persistentLines),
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
  const spot = $derived.by(() => {
    if (!playing) return undefined;
    const { measure: index, at: offset } = player.position;
    for (const system of view.systems) {
      for (const { hand, stream } of system.hands) {
        const measure = stream.measures.find((m) => m.index === index);
        if (measure) return `${index} ${measure.columnOf[Math.min(measure.resolution - 1, Math.floor(offset * measure.resolution + 1e-9))]} ${hand}`;
      }
    }
    return undefined;
  });
  // Found again only when the music enters another column.
  const playhead = $derived.by(() => {
    if (spot === undefined) return undefined;
    const [index, from, ...hand] = spot.split(' ');
    return { index: Number(index), hand: hand.join(' '), from: Number(from), to: Number(from) + 1 };
  });
  let playheadRect = $state<SVGRectElement>();
  // Keep the playhead in view (its whole line, or transposed, the playhead itself).
  $effect(() => { void playhead; ((fold ? playheadRect?.closest('.editor-system') : null) ?? playheadRect)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });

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
    project.run(() => editor.point(measure.index, hand, Math.max(0, Math.min(.999999, along))));
    onfocus();
  }

  // Keep the cursor in view.
  let cursorRect = $state<SVGRectElement>();
  $effect(() => { void project.version; ((fold ? cursorRect?.closest('.editor-system') : null) ?? cursorRect)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
</script>

<div class="editor-scroll" bind:clientWidth={width} bind:clientHeight={viewHeight}>
  <!-- Keyflow's Document, with its own scroll tracker: it scrolls apart from the sheet's. It runs
       sideways like the sheet (along an unfolded stream, across folded transposed columns). Its
       paging keys are off: the editor's own keys move the cursor, which scrolls into view. -->
  <Document direction={transposed === fold ? 'horizontal' : 'vertical'} scrollKeys={false}>
  <div class="editor-streams" class:transposed class:columns={transposed && fold} data-fold={fold} data-measures={count} data-transposed={transposed}>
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
                {@const h = glyph.size - GAP / 2}
                {@const near = flip(glyph.y - h / 2, height)}
                {@const far = flip(glyph.y + h / 2, height)}
                {@const color = glyph.octaves.map((octave) => octaveLineColor(octave))}
                <g class="octave-glyph" data-shape={glyph.shape} data-octaves={glyph.octaves.join(' ')} data-column={glyph.column} stroke-width={OCTAVE}>
                  {#if glyph.shape === 'diamond'}
                    <!-- A rotated square: as wide as it is tall (at most the column). -->
                    {@const my = (near + far) / 2}
                    {@const r = Math.min(h / 2, (x1 - x0) / 2)}
                    <line style:stroke={color[0]} x1={cx - r} y1={my} x2={cx} y2={my - r} />
                    <line style:stroke={color[1]} x1={cx} y1={my - r} x2={cx + r} y2={my} />
                    <line style:stroke={color[2]} x1={cx - r} y1={my} x2={cx} y2={my + r} />
                    <line style:stroke={color[3]} x1={cx} y1={my + r} x2={cx + r} y2={my} />
                  {:else if glyph.shape === 'triangle'}
                    <!-- Points toward the lower octaves: left edge the lowest line, right edge the next, base the highest. -->
                    {@const r = Math.min(h / Math.sqrt(3), (x1 - x0) / 2)}
                    <line style:stroke={color[0]} x1={cx - r} y1={far} x2={cx} y2={near} />
                    <line style:stroke={color[1]} x1={cx} y1={near} x2={cx + r} y2={far} />
                    <line style:stroke={color[2]} x1={cx - r} y1={far} x2={cx + r} y2={far} />
                  {:else}
                    <!-- A wedge pointing toward the higher octaves, the lower line on the left. -->
                    <line style:stroke={color[0]} x1={x0} y1={near} x2={cx} y2={far} />
                    <line style:stroke={color[1]} x1={cx} y1={far} x2={x1} y2={near} />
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
                    <!-- A subdivision line: as many dashes as parts of the measure at its level, colored by its level. -->
                    <line class="subdivision" data-segments={division.segments} data-level={division.level} style:stroke={octaveLineColor(division.level)}
                      x1={division.x * U} x2={division.x * U} y1="0" y2={height}
                      stroke-width={SUBDIVISION} stroke-dasharray={`${height / (2 * division.segments - 1)} ${height / (2 * division.segments - 1)}`} />
                  {/each}
                  {#each measure.deleted as column}
                    <!-- A skipped (or missing) frame: a tall cross over the stream. -->
                    <g class="deleted-frame" data-index={measure.index} data-column={column}>
                      <line x1={(column + .15) * U} x2={(column + .85) * U} y1={height * .02} y2={height * .98} />
                      <line x1={(column + .85) * U} x2={(column + .15) * U} y1={height * .02} y2={height * .98} />
                    </g>
                  {/each}
                  {#if index > 0 || m > 0}<line class="barline" style:stroke={octaveLineColor(0)} x1="0" x2="0" y1="0" y2={height} stroke-width={MEASURE} />{/if}
                  {#if playhead && playhead.index === measure.index && playhead.hand === hand}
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

<style>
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
  :global([data-focused='false']) .editor-cursor { fill: var(--tertiary); fill-opacity: .2; }
  .editor-playhead { fill-opacity: .15; }
</style>
