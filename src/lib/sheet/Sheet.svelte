<script lang="ts">
  import { tick } from 'svelte';
  import Hold, { type HoldSymbol } from './Hold.svelte';
  import SideMarks from './SideMarks.svelte';
  import { ButtonPositional, Document, InputFrame, StaticButton, create_input_frame, input_frame_manager, min_box, must_view, type ScrollCamera } from '@legitminh/keyflow';
  import { expandSong, displayItems, type RepeatMode } from './repeats';
  import { columnAt, layoutItems, subdivisionLines, layoutMarks, layoutPedals, stackStream, widthOf, type SheetNote, type StackedStream, type StreamLayout, type TextDirection } from './layout';
  import type { Song } from './types';
  import { octaveLineColor } from '../colors';

  const files = import.meta.glob<Song>(['../../songs/*.json', '!../../songs/index.json'], { import: 'default' });
  import type { LineWidths } from './lines';

  import type { Position } from './timeline';

  let { songId, lineWidths, separateHands = false, repeatMode = 'expand', simplifyOctaveLine = true, persistentLines = false, holdSymbol = 'dash', inverted = false, transposed = false, fold = true, textDirection = 'parallel', articulations = true, modifierPosition = 'above', follow, pedalPosition = 'below', playhead, picking = false, onpick, oncancelpick,
    onseek, onsong, camera, print = false, onlayout }: {
    songId: string; lineWidths: LineWidths; separateHands?: boolean; inverted?: boolean;
    /**
     * Transposed: the stream runs down the page (time goes down, octaves rise to the right) and
     * never wraps. Digits and marks stay upright; modifiers sit beside the digit, markings and the
     * arpeggio wiggle beside the stream on its origin side. Inverted mirrors it left to right.
     */
    transposed?: boolean;
    /**
     * Fold: the stream wraps into lines (transposed: columns, left to right) that fit the view and
     * the sheet scrolls across the stream. Off: one stream that runs on, scrolled along it.
     */
    fold?: boolean;
    /** Transposed: marking text runs along the stream, one upright character per cell (parallel), or across it, wrapping. */
    textDirection?: TextDirection;
    /** How repeated sections are shown; playback always follows them. */
    repeatMode?: RepeatMode;
    /** Simplify octave line: in each column, runs of lines past the origin become diamonds (four), then a triangle (three), wedge (two) or line (one), each half a character tall. */
    simplifyOctaveLine?: boolean;
    /** Persistent octave lines: each octave keeps its band and line along the whole stream. */
    persistentLines?: boolean;
    /** How held cells are drawn. */
    holdSymbol?: HoldSymbol;
    /** Show staccato, accent and fermata above notes and arpeggios left of chords. */
    articulations?: boolean;
    /** Where note modifiers (staccato, accent, trill, grace cross…) go relative to the digit, whatever the order. */
    modifierPosition?: 'above' | 'below';
    /** Autoscroll: keep the line holding this position at the top of the view. */
    follow?: Position;
    /** Where the sustain-pedal stream goes, when the score has pedal marks. */
    pedalPosition?: 'below' | 'above';
    /** The shared pointer of playback and the metronome; its time frame is highlighted. Not exported. */
    playhead?: Position;
    /** "Start playback from": a triangle button at each measure start picks where playback starts. */
    picking?: boolean;
    onpick?: (measure: number) => void;
    oncancelpick?: () => void;
    /** Clicking a measure moves the playhead there. */
    onseek?: (measure: number) => void;
    /** Called with the song as played: its measures in play order, repeats written out. */
    onsong?: (song: Song | undefined) => void;
    /** The scroll tracker of the sheet's Keyflow Document (its own when omitted). */
    camera?: ScrollCamera;
    /**
     * A print copy (the PDF): the sheet lays out for the box it is given, the paper inside its
     * margins, and its viewport is paged into the PDF's pages. No paging keys, nothing interactive.
     */
    print?: boolean;
    /** Called with the sheet's element whenever its layout settles. */
    onlayout?: (root: HTMLElement) => void;
  } = $props();

  // Sizes follow Keyflow's min-box: a row is one box tall, a time frame is half a box
  // (one monospace glyph at 0.8 box), and an octave line takes an eighth of a box.
  const ROW = $derived(min_box.value);
  const CELL = $derived(min_box.value / 2);
  const ORIGIN = $derived(lineWidths.origin * min_box.value);
  const OCTAVE = $derived(lineWidths.octave * min_box.value);
  const MEASURE = $derived(lineWidths.measure * min_box.value);
  const SUBDIVISION = $derived(lineWidths.subdivision * min_box.value);
  const GAP = $derived(Math.max(4, min_box.value / 8, ORIGIN + 2, OCTAVE + 2));

  let song = $state<Song | undefined>();
  let error = $state('');
  let width = $state(0);
  let viewHeight = $state(0);
  /** A folded stream's length in display cells: the view's width, or transposed its height. */
  const foldAt = $derived(!fold ? Infinity : transposed ? Math.max(1, Math.floor((viewHeight - 24) / (ROW * .8))) : Math.max(1, Math.floor((width - 16) / CELL)));
  const systems = $derived(song ? layoutItems(displayItems(song, repeatMode), foldAt, separateHands, transposed, true) : []);
  /** The sheet scrolls sideways (Keyflow's horizontal Document): along an unfolded stream, or across folded transposed columns. */
  const across = $derived(transposed === fold);
  // Transposed sizes: a display cell is T tall along the stream; a digit's slot is P wide across it.
  const T = $derived(transposed ? ROW * .8 : CELL);
  const P = $derived(transposed ? ROW * .6 : ROW);
  /** Along the stream, one display cell (CELL across the page, T down it). */
  const L = $derived(T);
  /** Transposed: the lane beside each stream for arpeggio wiggles (when the song has any). */
  const LANE = $derived(transposed && articulations && song?.measures.some((m) => m.notes.some((n) => n.art?.includes('arpeggio'))) ? CELL : 0);
  const stackedSystems = $derived(systems.map((system) => system.hands.map(({ stream }) => stack(stream))));
  const PEDAL = $derived(ROW * .6);
  /** Transposed: the markings get what the streams (and the pedal lane) leave of the width, and wrap to it. */
  const wrap = $derived.by(() => {
    if (!transposed) return undefined;
    const streams = stackedSystems[0]?.reduce((sum, stacked) => sum + stacked.height + LANE + ROW / 4, 0) ?? 0;
    return Math.max(4, Math.floor((width - 16 - streams - (hasPedal ? PEDAL : 0) - ROW / 2) / CELL));
  });
  const marks = $derived(layoutMarks(systems, wrap, textDirection));
  const hasPedal = $derived(!!song?.measures.some((measure) => measure.pedals?.length));
  // Pedal marks come from the played measures (a measure's index is its played index).
  const played = $derived(song ? expandSong(song).song : undefined);
  const pedals = $derived(played && hasPedal ? layoutPedals(systems, played.measures) : []);
  const HAND_NAMES: Record<string, string> = { right: 'Right hand', left: 'Left hand' };
  /** Transposed, a stream's drawing swaps its axes: x runs down the page and y across it. */
  const SWAP = 'matrix(0 1 1 0 0 0)';
  /** Puts an upright glyph (text, a modifier) at (x, y) of a stream's drawing, whatever its orientation. */
  const at = (x: number, y: number) => (transposed ? { x: 0, y: 0, transform: `translate(${x} ${y}) ${SWAP}` } : { x, y });
  /** A transform drawing upright marks around (x, y) of a stream's drawing. */
  const glyphAt = (x: number, y: number) => `translate(${x} ${y})${transposed ? ` ${SWAP}` : ''}`;
  /** must_view while `on`: Keyflow's lockstep paging never splits the element across pages. */
  function pageWhole(node: Element, on: boolean) {
    let off = on ? must_view(node as HTMLElement).destroy : undefined;
    return {
      update(next: boolean) { off?.(); off = next ? must_view(node as HTMLElement).destroy : undefined; },
      destroy() { off?.(); },
    };
  }
  /** Inverted order mirrors each stream vertically: octave 0 and its border go to the bottom. */
  const flip = (y: number, height: number) => (inverted ? height - y : y);

  // Picking runs in its own Keyflow input frame: only the visible measure triangles
  // (ButtonPositional) and Escape respond, and the sheet still scrolls.
  const pickFrame = create_input_frame({ name: 'start-playback-from' });
  $effect(() => {
    if (!picking) return;
    input_frame_manager.push(pickFrame);
    return () => pickFrame.deactivate();
  });

  $effect(() => {
    const id = songId;
    const load = files[`../../songs/${id}.json`];
    song = undefined;
    error = '';
    if (!load) return;
    load().then((value) => { if (songId === id) { song = value; onsong?.(expandSong(value).song); } })
      .catch(() => { if (songId === id) error = 'Could not load this song.'; });
  });

  // Autoscroll: when the followed cursor reaches another line, bring that line to the top
  // (transposed: to the left). Unfolded (one long stream), bring each measure it reaches to the start.
  let streamsBox = $state<HTMLElement>();
  let followed = -1;
  $effect(() => {
    const measure = follow?.measure;
    if (measure === undefined || !streamsBox) { followed = -1; return; }
    const found = streamsBox.querySelector<SVGGElement>(`.sheet-measure[data-plays~="${measure}"]`);
    if (!fold) {
      if (!found || measure === followed) return;
      followed = measure;
      found.scrollIntoView(transposed ? { block: 'start', inline: 'nearest', behavior: 'smooth' } : { block: 'nearest', inline: 'start', behavior: 'smooth' });
      return;
    }
    // A measure cut over several lines: the line holding the followed position.
    const index = systems.findIndex((system) => system.hands[0].stream.measures.some((piece) => piece.plays.includes(measure)
      && inPiece(piece, columnAt(piece, follow!.offset + (piece.offsets?.[measure] ?? 0)))));
    const line = streamsBox.querySelector<HTMLElement>(`.sheet-stream-box[data-system="${index}"]`);
    if (!line || index === followed) return;
    followed = index;
    line.scrollIntoView(transposed ? { block: 'nearest', inline: 'start', behavior: 'smooth' } : { block: 'start', behavior: 'smooth' });
  });

  /** Whether a column (see columnAt) is in this measure, or this piece of a cut measure. */
  const inPiece = (measure: { frames: number }, column: number) => column >= 0 && column < measure.frames;

  // A note with modifiers gets an extra half row for them, above or below the digit
  // (transposed: half a box to the left or right of it).
  const MOD = $derived(transposed ? CELL : ROW / 2);
  /** Each column stacks outward from the origin line on its own (see stackStream). */
  const stack = (stream: StreamLayout) => stackStream(stream, { row: P, mod: articulations ? MOD : 0, gap: GAP, glyph: ROW / 2 }, simplifyOctaveLine, persistentLines);

  /** Where a note's digit and its modifiers sit, after any inversion. */
  function place(stacked: StackedStream, note: SheetNote, height: number) {
    const top = stacked.tops.get(note)!;
    const h = stacked.heights.get(note)!;
    const visualTop = inverted ? height - top - h : top;
    const room = h > P;
    const below = modifierPosition === 'below';
    if (note.skip) return { y: visualTop + h / 2, modY: visualTop + h / 2 };
    return {
      y: visualTop + (room && !below ? MOD : 0) + P / 2,
      modY: below ? visualTop + P + MOD / 2 : visualTop + MOD / 2,
    };
  }

  /** The origin line's runs: it breaks at § measures, which sit right on the stream's border. */
  function originRuns(stream: StreamLayout) {
    const runs: [number, number][] = [];
    let x = 0;
    for (const measure of stream.measures) {
      const end = x + widthOf(measure) * L;
      if (!measure.section) {
        const last = runs.at(-1);
        if (last && last[1] === x) last[1] = end;
        else runs.push([x, end]);
      }
      x = end;
    }
    return runs;
  }

  function offsets(stream: StreamLayout) {
    let x = 0;
    return stream.measures.map((measure) => { const start = x; x += widthOf(measure) * L; return start; });
  }

  // Report each settled layout (after the DOM updates and the next frame lays it out).
  let screen = $state<HTMLElement>();
  $effect(() => {
    void systems; void marks; void width; void viewHeight;
    const root = screen;
    if (!song || !root || !onlayout) return;
    let frame = 0;
    void tick().then(() => { frame = requestAnimationFrame(() => onlayout(root)); });
    return () => cancelAnimationFrame(frame);
  });
  /** A stream's length in px (its width, or transposed its height). */
  const streamWidth = (stream: StreamLayout) => stream.x[stream.frames] * L;
</script>

<section class="sheet-screen" aria-label={print ? 'Sheet to print' : 'Sheet'} bind:this={screen}>
  <div class="sheet-scroll" bind:clientWidth={width} bind:clientHeight={viewHeight}>
    <!-- Keyflow's Document: native scrolling, or lockstep paging when that setting is on. It scrolls
         sideways along an unfolded stream and across folded transposed columns, otherwise down. -->
    <Document direction={across ? 'horizontal' : 'vertical'} {camera} scrollKeys={print ? false : {}}>
    {#if error}
      <p role="alert">{error}</p>
    {:else if song}
      <InputFrame frame={pickFrame}>
      {#if picking}
        <div class="pick-banner" role="status">
          <span>Pick where playback starts</span>
          <StaticButton keys="escape" on_close={() => oncancelpick?.()}>Cancel</StaticButton>
        </div>
      {/if}
      <div class="sheet-streams" class:transposed class:across bind:this={streamsBox} data-song={song.id} data-transposed={transposed} data-fold={fold}
        aria-label={`${song.title}, ${song.composer}`}>
        {#each systems as system, index}
          {@const top = system.hands[0].stream}
          {@const marked = marks[index]}
          {@const length = streamWidth(top)}
          <!-- One system: markings, then a stream or a mega stream of both hands. Paging never splits a
               folded line (unfolded, the whole song is one system: paging never splits a measure instead). -->
          <div class="sheet-stream-box" class:hands={system.hands.length > 1} class:inverted class:transposed data-system={index} use:pageWhole={fold}>
          {#if transposed}
            {#if marked.texts.length || marked.hairpins.length || marked.voltas.length}
              <SideMarks marks={marked} {length} cell={CELL} line={L} row={ROW} mirrored={inverted} order={inverted ? 5 : 0} />
            {/if}
          {:else if marked.texts.length || marked.hairpins.length}
            <svg class="sheet-marks" width={streamWidth(top)} height={ROW * marked.rows} viewBox={`0 0 ${streamWidth(top)} ${ROW * marked.rows}`}
              role="img" aria-label="Markings">
              {#each marked.texts as mark}
                <text class="sheet-mark" data-row={mark.row} x={mark.frame * CELL} y={mark.row * ROW + ROW / 2}
                  >{#each mark.parts as part, i}<tspan class="sheet-mark-part" data-kind={part.kind}>{i ? ' ' : ''}{part.text}</tspan>{/each}</text>
              {/each}
              {#each marked.voltas as volta}
                {@const x1 = volta.from * CELL + 2}
                {@const x2 = volta.to * CELL - 3}
                {@const y1 = volta.row * ROW + ROW * .9}
                {@const y0 = volta.row * ROW + ROW * .1}
                <polyline class="volta" fill="none" points={`${x1},${y1} ${x1},${y0} ${x2},${y0}${volta.closed ? ` ${x2},${y1}` : ''}`} />
                <text class="sheet-mark volta-label" x={x1 + CELL / 3} y={volta.row * ROW + ROW * .55}>{volta.label}</text>
              {/each}
              {#each marked.hairpins as pin}
                {@const x1 = pin.from * CELL + CELL / 4}
                {@const x2 = Math.max(x1 + CELL, pin.to * CELL - CELL / 4)}
                {@const wide = ROW * .3}
                {@const narrow = pin.continued ? wide / 2 : 0}
                {@const mid = pin.row * ROW + ROW / 2}
                {@const [a, b] = pin.kind === 'crescendo' ? [narrow, pin.open ? wide / 2 : wide] : [pin.continued ? wide / 2 : wide, pin.open ? wide / 2 : 0]}
                <polyline class="hairpin" data-kind={pin.kind} fill="none"
                  points={`${x1},${mid - a} ${x2},${mid - b}`} />
                <polyline class="hairpin" data-kind={pin.kind} fill="none"
                  points={`${x1},${mid + a} ${x2},${mid + b}`} />
              {/each}
            </svg>
          {/if}
          {#snippet pedalStream()}
            <!-- Transposed, the pedal lane runs down beside the stream: "above" on its left, "below" on its right. -->
            {@const h = PEDAL}
            <svg class="sheet-pedal" data-position={pedalPosition} width={transposed ? h : length} height={transposed ? length : h}
              viewBox={transposed ? `0 0 ${h} ${length}` : `0 0 ${length} ${h}`} style:order={pedalPosition === 'above' ? 1 : 3}
              role="img" aria-label="Sustain pedal">
              <g transform={transposed ? SWAP : undefined}>
              {#each pedals[index] as span}
                {@const x1 = span.from * L + 1}
                {@const x2 = span.to * L - 1}
                {@const base = pedalPosition === 'below' ? h * .8 : h * .2}
                {@const tip = pedalPosition === 'below' ? h * .25 : h * .75}
                <g class="pedal-span" data-from={span.from} data-to={span.to}>
                  {#if !span.continued}<line x1={x1} x2={x1} y1={tip} y2={base} />{/if}
                  <line {x1} x2={x2} y1={base} y2={base} />
                  {#each span.changes as change}
                    {@const cx = change * L}
                    <polyline fill="none" points={`${cx - L / 3},${base} ${cx},${tip} ${cx + L / 3},${base}`} />
                  {/each}
                  {#if !span.open}<line x1={x2} x2={x2} y1={tip} y2={base} />{/if}
                </g>
              {/each}
              </g>
            </svg>
          {/snippet}
          {#if hasPedal && pedalPosition === 'above'}{@render pedalStream()}{/if}
          <div class="sheet-hands" style:order="2">
          {#if picking}
            <div class="pick-layer">
              {#each offsets(top) as x, m}
                {#if !top.measures[m].continued}
                <div class="pick-start" style:left={transposed ? undefined : `${x}px`} style:top={transposed ? `${x}px` : undefined} data-index={top.measures[m].index}>
                  <ButtonPositional on_close={() => onpick?.(top.measures[m].index)}
                    ><span class="visually-hidden">Start from measure {top.measures[m].number}</span><span aria-hidden="true">{transposed ? '▼' : '▶'}</span></ButtonPositional>
                </div>
                {/if}
              {/each}
            </div>
          {/if}
          {#if top.measures.some((measure) => measure.deleted.length)}
            <!-- Deleted time frames of short measures: a tall cross over the whole stream for each (transposed: a wide one). -->
            <svg class="deleted-layer" width={transposed ? '100%' : streamWidth(top)} height={transposed ? length : '100%'} aria-hidden="true">
              {#each top.measures as measure, m}
                {#each measure.deleted as column}
                  {@const w = L * measure.unit}
                  {@const x = offsets(top)[m] + column * w}
                  <g class="deleted-frame" data-index={measure.index} data-column={column}>
                    {#if transposed}
                      <line y1={x + w * .15} y2={x + w * .85} x1="2%" x2="98%" />
                      <line y1={x + w * .85} y2={x + w * .15} x1="2%" x2="98%" />
                    {:else}
                      <line x1={x + w * .15} x2={x + w * .85} y1="2%" y2="98%" />
                      <line x1={x + w * .85} x2={x + w * .15} y1="2%" y2="98%" />
                    {/if}
                  </g>
                {/each}
              {/each}
            </svg>
          {/if}
          {#each offsets(top) as x, m}
            {@const section = top.measures[m].section}
            {#if section}
              <!-- A § measure: § over the section id's digits, on the stream's border; not a chord.
                   Transposed: § then the digits across, on the stream's origin side. -->
              <div class="section-stack" class:inverted class:transposed style:left={transposed ? (inverted ? undefined : `${LANE}px`) : `${x}px`} style:width={transposed ? undefined : `${CELL}px`}
                style:top={transposed ? `${x}px` : undefined} style:height={transposed ? `${L}px` : undefined} data-section={section}
                aria-label={`Repeat section ${section}`}>
                {#each ['§', ...section] as char}<span>{char}</span>{/each}
              </div>
            {/if}
          {/each}
          {#each inverted ? [...system.hands.entries()].reverse() : [...system.hands.entries()] as [hi, { hand, stream }]}
          {@const xs = offsets(stream)}
          {@const stacked = stackedSystems[index][hi]}
          {@const height = stacked.height}
          {@const across = height + LANE}
          <!-- Transposed, the drawing swaps its axes (x runs down the page); the arpeggio lane is on the origin side. -->
          <svg class="sheet-stream" data-stream={index} data-hand={hand} width={transposed ? across : streamWidth(stream)} height={transposed ? streamWidth(stream) : height}
            viewBox={transposed ? `0 0 ${across} ${streamWidth(stream)}` : `0 0 ${streamWidth(stream)} ${height}`} role="img"
            aria-label={`${hand === 'both' ? '' : `${HAND_NAMES[hand]}, `}measures ${stream.measures[0].number} to ${stream.measures.at(-1)!.number}`}>
            <g transform={transposed ? `matrix(0 1 1 0 ${inverted ? 0 : LANE} 0)` : undefined}>
            {#each originRuns(stream) as [x1, x2]}
              <line class="octave-zero" data-line="0" style:stroke={octaveLineColor(0)} {x1} {x2}
                y1={flip(ORIGIN / 2, height)} y2={flip(ORIGIN / 2, height)} stroke-width={ORIGIN} />
            {/each}
            {#each stacked.lines as line}
              {@const y = flip(line.y, height)}
              <line class="octave-line" data-octave={line.octave} data-line={line.octave} style:stroke={octaveLineColor(line.octave)} stroke-width={OCTAVE}
                x1={stream.x[line.from] * L + 1} x2={stream.x[line.to] * L - 1} y1={y} y2={y} />
            {/each}
            {#each stacked.glyphs as glyph}
              <!-- Simplify octave line: each glyph fills a half-character slot; a diamond for four lines, a triangle for three, a wedge for two. -->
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
              <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
              <g class="sheet-measure" class:seekable={!!onseek} class:section={!!measure.section} data-measure={measure.number} data-index={measure.index} data-plays={measure.plays.join(' ')}
                transform={`translate(${xs[m]} 0)`} onclick={() => onseek?.(measure.index)} use:pageWhole={!fold}>
                <rect class="measure-hit" x="0" y="0" width={widthOf(measure) * L} {height} />
                {#if playhead && measure.plays.includes(playhead.measure)}
                  {@const column = columnAt(measure, playhead.offset + (measure.offsets?.[playhead.measure] ?? 0))}
                  {#if inPiece(measure, column)}<rect class="playhead" x={column * U} y="0" width={U} {height} />{/if}
                {/if}
                {#each subdivisionLines(measure, lineWidths.undivided) as division}
                  <!-- A subdivision line: as many dashes as parts of the measure at its level, colored by its level. -->
                  <line class="subdivision" data-segments={division.segments} data-level={division.level} style:stroke={octaveLineColor(division.level)}
                    x1={division.x * U} x2={division.x * U} y1="0" y2={height}
                    stroke-width={SUBDIVISION} stroke-dasharray={`${height / (2 * division.segments - 1)} ${height / (2 * division.segments - 1)}`} />
                {/each}
                <!-- The barline (color 0) at every measure's start but the song's first, also at a line's start;
                     a piece of a cut measure has none, so it reads as the previous line's measure going on. -->
                {#if (index > 0 || m > 0) && !measure.continued}<line class="barline" style:stroke={octaveLineColor(0)} x1="0" x2="0" y1="0" y2={height} stroke-width={MEASURE} />{/if}
                {#if measure.repeat?.start}
                  <!-- Traditional repeat sign: thick line, thin line, two dots. -->
                  <g class="repeat-sign" data-repeat="start">
                    <line class="repeat-thick" x1="2" x2="2" y1="0" y2={height} />
                    <line x1="6" x2="6" y1="0" y2={height} />
                    <circle cx="10" cy={height / 2 - ROW / 4} r="2" /><circle cx="10" cy={height / 2 + ROW / 4} r="2" />
                  </g>
                {/if}
                {#if measure.repeat?.end}
                  {@const w = widthOf(measure) * L}
                  <g class="repeat-sign" data-repeat="end">
                    <circle cx={w - 10} cy={height / 2 - ROW / 4} r="2" /><circle cx={w - 10} cy={height / 2 + ROW / 4} r="2" />
                    <line x1={w - 6} x2={w - 6} y1="0" y2={height} />
                    <line class="repeat-thick" x1={w - 2} x2={w - 2} y1="0" y2={height} />
                  </g>
                {/if}
                {#each measure.notes as note}
                  {@const spot = place(stacked, note, height)}
                  {@const y = spot.y}
                  {#if !note.tied}
                    {@const x = (note.frame + note.step / 2) * U}
                    {#if !note.skip}<text class="sheet-note" class:grace={note.grace} data-midi={note.midi} style:fill={octaveLineColor(note.octave)} {...at(x, y)}>{note.digit}</text>{/if}
                    {#if articulations && (note.art.length || note.grace)}
                      {@const marks = [...(note.grace ? ['grace'] : []), ...note.art.filter((a) => a !== 'arpeggio')]}
                      {@const size = transposed ? Math.min(L, MOD) * .85 : Math.min(CELL * .85, MOD * .85)}
                      {@const my = spot.modY}
                      <g class="articulations" class:skip={note.skip} data-art={note.skip ? 'skip' : [...(note.grace ? ['grace'] : []), ...note.art].join(' ')}
                        style:stroke={octaveLineColor(note.octave)} style:fill={octaveLineColor(note.octave)}>
                        {#each marks as art, i}
                          <!-- Each mark is drawn upright around (ax, ay): side by side along the stream. -->
                          {@const d = (i - (marks.length - 1) / 2) * size * 1.15}
                          {@const ax = transposed ? 0 : d}
                          {@const ay = transposed ? d : 0}
                          <g transform={glyphAt(x, my)}>
                          {#if art === 'staccato'}
                            <circle class="art-staccato" cx={ax} cy={ay} r={size * .12} />
                          {:else if art === 'tenuto'}
                            <line class="art-tenuto" x1={ax - size / 2} x2={ax + size / 2} y1={ay} y2={ay} />
                          {:else if art === 'accent'}
                            <polyline class="art-accent" fill="none" points={`${ax - size / 2},${ay - size / 3} ${ax + size / 2},${ay} ${ax - size / 2},${ay + size / 3}`} />
                          {:else if art === 'fermata'}
                            <path class="art-fermata" fill="none" d={`M ${ax - size / 2} ${ay + size / 4} A ${size / 2} ${size / 2} 0 0 1 ${ax + size / 2} ${ay + size / 4}`} />
                            <circle cx={ax} cy={ay + size / 6} r={size * .1} />
                          {:else if art === 'trill'}
                            <text class="art-trill" x={ax} y={ay} font-size={size * 1.1}>tr</text>
                          {:else if art === 'grace'}
                            <!-- Squished cross: a grace note takes (almost) no time. -->
                            <path class="art-grace" fill="none" d={`M ${ax - size / 2} ${ay - size / 5} L ${ax + size / 2} ${ay + size / 5} M ${ax - size / 2} ${ay + size / 5} L ${ax + size / 2} ${ay - size / 5}`} />
                          {/if}
                          </g>
                        {/each}
                        {#if note.art.includes('arpeggio')}
                          <!-- A rolled chord gets its own column just before the chord; transposed, the wiggle
                               runs down the lane beside the stream instead. -->
                          {@const h = (transposed ? L : ROW) / 2 - 1}
                          {@const [ax, ay] = transposed ? [0, -h] : [x - CELL, y - h]}
                          <path class="art-arpeggio" fill="none" transform={transposed ? glyphAt(x, flip(-LANE / 2, height)) : undefined}
                            d={`M ${ax} ${ay} q ${CELL * .15} ${h / 4} 0 ${h / 2} q ${-CELL * .15} ${h / 4} 0 ${h / 2} q ${CELL * .15} ${h / 4} 0 ${h / 2} q ${-CELL * .15} ${h / 4} 0 ${h / 2}`} />
                        {/if}
                      </g>
                    {/if}
                  {/if}
                  <!-- One dash per further cell of the note's own line. -->
                  {#each { length: Math.round(note.frames / note.step) - (note.tied ? 0 : 1) } as _, i}
                    {@const x0 = (note.frame + ((note.tied ? 0 : 1) + i) * note.step) * U}
                    {@const w = note.step * U}
                    <Hold symbol={holdSymbol} {x0} {w} {y} cell={L} upright={transposed} color={octaveLineColor(note.octave)} digit={note.digit} />
                  {/each}
                {/each}
              </g>
            {/each}
            </g>
          </svg>
          {/each}
          </div>
          {#if hasPedal && pedalPosition === 'below'}{@render pedalStream()}{/if}
          </div>
        {/each}
      </div>
      </InputFrame>
    {/if}
    </Document>
  </div>
</section>

<style>
  .sheet-screen {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    height: 100%;
    color: var(--primary);
    background: var(--background);
  }
  .sheet-scroll {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: 0 .5rem;
    -webkit-user-select: text;
    user-select: text;
  }
  .sheet-streams { display: flex; flex-direction: column; gap: calc(var(--min-box) / 2); padding-bottom: var(--min-box); }
  .sheet-stream { display: block; overflow: visible; }
  /* Separate hands: one mega stream, left hand above right hand, under a thick black bar
     (inverted: right hand above left hand, bar at the bottom). */
  .sheet-hands { display: flex; flex-direction: column; gap: calc(var(--min-box) / 4); width: fit-content; }
  .sheet-stream-box.hands .sheet-hands { border-top: calc(var(--min-box) / 8) solid var(--primary); padding-top: calc(var(--min-box) / 8); }
  .sheet-stream-box.hands.inverted .sheet-hands {
    border-top: 0;
    padding-top: 0;
    border-bottom: calc(var(--min-box) / 8) solid var(--primary);
    padding-bottom: calc(var(--min-box) / 8);
  }
  .sheet-marks { display: block; overflow: visible; }
  .sheet-mark {
    fill: currentColor;
    font-size: calc(var(--min-box) * .8);
    font-family: var(--font-mono, ui-monospace, monospace);
    dominant-baseline: central;
    white-space: pre;
  }
  .sheet-mark-part[data-kind='dynamic'] { font-style: italic; font-weight: bold; }
  .sheet-mark-part[data-kind='words'] { font-style: italic; }
  .hairpin { stroke: currentColor; stroke-width: 1.5; }
  .octave-zero, .octave-line { stroke: currentColor; }
  .measure-hit { fill: transparent; }
  .sheet-measure.seekable { cursor: pointer; }
  .sheet-measure.seekable:hover .measure-hit { fill: var(--tertiary); fill-opacity: .08; }
  .playhead { fill: var(--primary); fill-opacity: .15; }
  .articulations { stroke-width: 1.5; }
  .sheet-pedal { display: block; overflow: visible; }
  .pedal-span line, .pedal-span polyline { stroke: currentColor; stroke-width: 1.5; }
  .articulations polyline, .articulations path, .articulations line { stroke-linecap: round; stroke-linejoin: round; }
  .art-trill { stroke: none; font-style: italic; font-weight: bold; text-anchor: middle; dominant-baseline: central; font-family: serif; }
  .sheet-hands { position: relative; }
  .deleted-layer { position: absolute; top: 0; left: 0; pointer-events: none; overflow: visible; }
  .deleted-frame line { stroke: var(--tertiary); stroke-width: 1.5; stroke-linecap: round; }
  .section-stack {
    position: absolute;
    top: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    pointer-events: none;
    color: var(--primary);
    font-size: calc(var(--min-box) * .8);
    font-family: var(--font-mono, ui-monospace, monospace);
    line-height: var(--min-box);
  }
  .section-stack.inverted { top: auto; bottom: 0; }
  .section-stack.transposed { flex-direction: row; gap: .1em; line-height: 1; }
  .section-stack.transposed.inverted { bottom: auto; right: 0; }
  /* Transposed: the stream runs down the page. Markings, pedal and hands sit side by side;
     separate hands put the left hand left of the right hand, with the thick bar on the origin side. */
  .sheet-streams.transposed { width: fit-content; }
  .sheet-streams.transposed.across { flex-direction: row; align-items: flex-start; gap: var(--min-box); padding-bottom: 0; }
  .sheet-stream-box.transposed { display: flex; flex-direction: row; align-items: flex-start; gap: calc(var(--min-box) / 8); width: fit-content; }
  .sheet-stream-box.transposed .sheet-hands { flex-direction: row; }
  .sheet-stream-box.transposed .sheet-pedal { flex: none; }
  .sheet-stream-box.hands.transposed .sheet-hands {
    border-top: 0; padding-top: 0; border-bottom: 0; padding-bottom: 0;
    border-left: calc(var(--min-box) / 8) solid var(--primary); padding-left: calc(var(--min-box) / 8);
  }
  .sheet-stream-box.hands.transposed.inverted .sheet-hands {
    border-left: 0; padding-left: 0;
    border-right: calc(var(--min-box) / 8) solid var(--primary); padding-right: calc(var(--min-box) / 8);
  }
  .sheet-stream-box.transposed .pick-start { left: 0; }
  .octave-glyph line { stroke-linecap: round; }
  .repeat-sign line { stroke: var(--primary); stroke-width: 1.5; }
  .repeat-sign .repeat-thick { stroke-width: 4; }
  .repeat-sign circle { fill: var(--primary); }
  .volta { stroke: currentColor; stroke-width: 1.5; }
  .volta-label { font-size: calc(var(--min-box) * .5); dominant-baseline: central; }
  .pick-layer { position: absolute; inset: 0; pointer-events: none; z-index: 1; }
  .pick-start { position: absolute; top: 0; pointer-events: auto; font-size: calc(var(--min-box) * .5); line-height: 1; }
  .pick-start :global(button) { background: var(--background); border: 1px solid var(--primary); border-radius: .25rem; }
  .pick-banner { display: flex; align-items: center; gap: .5rem; padding: 0 0 .25rem; color: var(--primary); }
  .pick-banner :global(button) { border: 1px solid var(--primary); border-radius: .25rem; padding: 0 calc(var(--min-box) / 4); }
  .sheet-note {
    fill: currentColor;
    font-size: calc(var(--min-box) * .8);
    font-family: var(--font-mono, ui-monospace, monospace);
    text-anchor: middle;
    dominant-baseline: central;
  }
</style>
