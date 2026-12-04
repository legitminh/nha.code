<script lang="ts">
  import type { SystemMarks } from './layout';

  /**
   * Transposed markings: columns beside a stream that runs down the page (see layoutMarks with
   * `wrap`). Column 0 is next to the stream; further columns go outward. Normally they sit left of
   * the stream, text aligned toward it; `mirrored` (inverted order) puts them on its right.
   */
  let { marks, length, cell, line, row, mirrored = false, order = 0 }: {
    marks: SystemMarks;
    /** The stream's length in px. */
    length: number;
    /** One character's width in px. */
    cell: number;
    /** One display cell along the stream in px (a wrapped line of text is one). */
    line: number;
    /** One box in px. */
    row: number;
    mirrored?: boolean;
    /** Flex order in the system's row. */
    order?: number;
  } = $props();

  const PAD = $derived(cell / 2);
  const widths = $derived((marks.columns ?? []).map((chars) => chars * cell + PAD));
  const total = $derived(widths.reduce((sum, w) => sum + w, 0));
  /** Left edge of each column. */
  const lefts = $derived(widths.map((_, i) => {
    const inner = widths.slice(0, i).reduce((sum, w) => sum + w, 0);
    return mirrored ? inner : total - inner - widths[i];
  }));
  /** The column edge next to the stream, and the one away from it. */
  const innerEdge = (column: number) => (mirrored ? lefts[column] : lefts[column] + widths[column]);
  const outerEdge = (column: number) => (mirrored ? lefts[column] + widths[column] : lefts[column]);
  /** Toward the stream from x by d. */
  const inward = (x: number, d: number) => (mirrored ? x - d : x + d);
  /** Parallel text: a marking's characters in order (parts joined by a space), each with its part's kind. */
  const chars = (parts: SystemMarks['texts'][number]['parts']) =>
    parts.flatMap((part, i) => [...(i ? ' ' : ''), ...part.text].map((char) => ({ char, kind: part.kind })));
  const center = (column: number) => lefts[column] + widths[column] / 2;
</script>

<svg class="side-marks" width={total} height={length} viewBox={`0 0 ${total} ${length}`} style:order={order} role="img" aria-label="Markings"
  data-columns={marks.columns?.length ?? 0} data-direction={marks.parallel ? 'parallel' : 'perpendicular'}>
  {#if marks.parallel}
    <!-- Parallel: each character upright, one per display cell down its column. -->
    {#each marks.texts as mark}
      <g class="side-mark-text" data-row={mark.row} data-text={chars(mark.parts).map((c) => c.char).join('')}>
        {#each chars(mark.parts) as { char, kind }, k}
          {#if char !== ' '}
            <text class="sheet-mark sheet-mark-part side-char" data-kind={kind} text-anchor="middle" x={center(mark.row)} y={(mark.frame + k + .5) * line}>{char}</text>
          {/if}
        {/each}
      </g>
    {/each}
  {:else}
  {#each marks.texts as mark}
    {#each mark.lines ?? [mark.parts] as parts, k}
      <text class="sheet-mark" data-row={mark.row} data-line={k} text-anchor={mirrored ? 'start' : 'end'}
        x={inward(innerEdge(mark.row), -PAD / 2)} y={(mark.frame + k + .5) * line}
        >{#each parts as part}<tspan class="sheet-mark-part" data-kind={part.kind}>{part.text}</tspan>{/each}</text>
    {/each}
  {/each}
  {/if}
  {#each marks.voltas as volta}
    {@const y1 = volta.from * line + 2}
    {@const y2 = volta.to * line - 3}
    {@const xi = inward(innerEdge(volta.row), -2)}
    {@const xo = inward(outerEdge(volta.row), 2)}
    <polyline class="volta" fill="none" points={`${xi},${y1} ${xo},${y1} ${xo},${y2}${volta.closed ? ` ${xi},${y2}` : ''}`} />
    {#if marks.parallel}
      {#each [...volta.label] as char, k}
        <text class="sheet-mark volta-label" text-anchor="middle" x={center(volta.row)} y={y1 + (k + .6) * line * .7}>{char}</text>
      {/each}
    {:else}
      <text class="sheet-mark volta-label" text-anchor={mirrored ? 'end' : 'start'} x={inward(xo, cell / 3)} y={y1 + line * .6}>{volta.label}</text>
    {/if}
  {/each}
  {#each marks.hairpins as pin}
    {@const y1 = pin.from * line + line / 4}
    {@const y2 = Math.max(y1 + line, pin.to * line - line / 4)}
    <!-- A hairpin takes two characters' width, at the column's edge next to the stream. -->
    {@const cx = inward(innerEdge(pin.row), -cell - PAD / 2)}
    {@const wide = Math.min(row * .3, cell - 1)}
    {@const narrow = pin.continued ? wide / 2 : 0}
    {@const [a, b] = pin.kind === 'crescendo' ? [narrow, pin.open ? wide / 2 : wide] : [pin.continued ? wide / 2 : wide, pin.open ? wide / 2 : 0]}
    <polyline class="hairpin" data-kind={pin.kind} fill="none" points={`${cx - a},${y1} ${cx - b},${y2}`} />
    <polyline class="hairpin" data-kind={pin.kind} fill="none" points={`${cx + a},${y1} ${cx + b},${y2}`} />
  {/each}
</svg>

<style>
  .side-marks { display: block; overflow: visible; flex: none; }
  .sheet-mark {
    fill: currentColor;
    font-size: calc(var(--min-box) * .8);
    font-family: var(--font-mono, ui-monospace, monospace);
    dominant-baseline: central;
    white-space: pre;
  }
  .sheet-mark-part[data-kind='dynamic'] { font-style: italic; font-weight: bold; }
  .sheet-mark-part[data-kind='words'] { font-style: italic; }
  .hairpin, .volta { stroke: currentColor; stroke-width: 1.5; }
  .volta-label { font-size: calc(var(--min-box) * .5); }
</style>
