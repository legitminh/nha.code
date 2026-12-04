<svelte:options namespace="svg" />

<script lang="ts" module>
  /** How a held cell is drawn (settings → sheet pane → hold symbol). */
  export type HoldSymbol = 'dash' | 'dot' | 'digit';
  export const HOLD_SYMBOLS: HoldSymbol[] = ['dash', 'dot', 'digit'];
  export const HOLD_NAMES: Record<HoldSymbol, string> = { dash: 'dash', dot: 'dot', digit: 'faded digit' };
</script>

<script lang="ts">
  /**
   * One held cell of a note: a dash across the cell, a dot in its middle, or the note's own
   * digit in its colour at half opacity.
   */
  let { symbol = 'dash', x0, w, y, cell, color, digit, unconfirmed = false, upright = false, live }: {
    symbol?: HoldSymbol;
    /** The cell's left edge and width, and the row's centre (px). */
    x0: number;
    w: number;
    y: number;
    /** A plain cell's width (px): the dash's inset and the dot's size follow it. */
    cell: number;
    color: string;
    digit: string;
    /** The stream's drawing swaps its axes (transposed): keep the faded digit upright. The dash then runs down the stream. */
    upright?: boolean;
    /** Editor live playing: this cell is not confirmed yet. */
    unconfirmed?: boolean;
    live?: string;
  } = $props();
  const inset = $derived(Math.min(w, cell) / 5);
</script>

{#if symbol === 'dot'}
  <circle class="hold hold-dot" class:unconfirmed data-live={live} style:fill={color} cx={x0 + w / 2} cy={y} r={Math.max(1.5, cell / 10)} />
{:else if symbol === 'digit'}
  {#if upright}
    <text class="hold hold-digit" class:unconfirmed data-live={live} style:fill={color} x="0" y="0"
      transform={`translate(${x0 + w / 2} ${y}) matrix(0 1 1 0 0 0)`}>{digit}</text>
  {:else}
    <text class="hold hold-digit" class:unconfirmed data-live={live} style:fill={color} x={x0 + w / 2} {y}>{digit}</text>
  {/if}
{:else}
  <line class="hold" class:unconfirmed data-live={live} style:stroke={color} x1={x0 + inset} x2={x0 + w - inset} y1={y} y2={y} />
{/if}

<style>
  line.hold { stroke-width: 1.5; }
  line.hold.unconfirmed { stroke-opacity: .5; }
  .hold-dot { stroke: none; }
  .hold-digit {
    fill-opacity: .5;
    stroke-width: 0;
    font-size: calc(var(--min-box) * .8);
    font-family: var(--font-mono, ui-monospace, monospace);
    text-anchor: middle;
    dominant-baseline: central;
    pointer-events: none;
  }
  .hold-dot.unconfirmed { fill-opacity: .5; }
  .hold-digit.unconfirmed { fill-opacity: .25; }
</style>
