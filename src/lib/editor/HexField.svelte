<!--
  A whole number typed in base 16. Its key opens a page with one button per hex digit (keys 0–f,
  named by their base-10 value) and a row of digit boxes, one to start, each showing the current
  value's digit grayed. Typing a digit fills the next box; once every box is filled the number
  applies at once, with no Enter. Space adds a box (up to as many as `max` needs). Digits that
  cannot lead to a number in [min, max] are disabled. Escape or back keeps the value.
-->
<script lang="ts">
  import { StaticButton, SubKeyframe } from '@legitminh/keyflow';

  let { value, min = 0, max, label, enterTrigger, onchange }: {
    value: number;
    min?: number;
    max: number;
    label: string;
    enterTrigger: string;
    onchange: (value: number) => void;
  } = $props();

  const DIGITS = Array.from({ length: 16 }, (_, d) => d);
  /** Hex digits the largest value takes. */
  const maxDigits = $derived(Math.max(1, Math.floor(max).toString(16).length));
  let menu = $state<{ exit: () => void }>();
  let count = $state(1);
  let typed = $state<number[]>([]);

  /** The current value's first `count` hex digits (padded with leading zeros). */
  const shown = $derived.by(() => {
    const hex = Math.max(0, Math.round(value)).toString(16).padStart(count, '0');
    return hex.slice(0, count).split('');
  });
  /** Whether `digit` typed next can still give a number in [min, max]. */
  function possible(digit: number) {
    const rest = 16 ** (count - typed.length - 1);
    const prefix = typed.reduce((n, d) => n * 16 + d, 0) * 16 + digit;
    return prefix * rest <= max && prefix * rest + rest - 1 >= min;
  }
  function type(digit: number) {
    if (!possible(digit)) return;
    typed = [...typed, digit];
    if (typed.length < count) return;
    const next = typed.reduce((n, d) => n * 16 + d, 0);
    menu?.exit();
    onchange(Math.min(max, Math.max(min, next)));
  }
  function addDigit() {
    if (count < maxDigits) count += 1;
  }
  function reset() {
    count = 1;
    typed = [];
  }
</script>

<SubKeyframe bind:this={menu} {label} {enterTrigger} class="toolbar-menu hex-field" onopen={reset} onclose={reset}>
  {#snippet triggerContent()}<span class="hex-value" data-value={value}>{value}</span>{/snippet}
  {#snippet children()}
    <div class="hex-picker" data-digits={count} data-typed={typed.length}>
      <div class="hex-digits" role="group" aria-label={`${label} digit`}>
        {#each DIGITS as d}
          <StaticButton keys={d.toString(16)} disabled={!possible(d)} on_close={() => type(d)}>{d}</StaticButton>
        {/each}
      </div>
      <div class="hex-boxes" aria-label={`${label}: ${count} digit${count === 1 ? '' : 's'}`}>
        {#each { length: count } as _, i}
          <span class="hex-box" data-filled={i < typed.length}>{i < typed.length ? typed[i].toString(16) : shown[i]}</span>
        {/each}
      </div>
      <StaticButton keys="space" disabled={count >= maxDigits} on_close={addDigit}>digits: {count}</StaticButton>
    </div>
  {/snippet}
</SubKeyframe>

<style>
  .hex-picker { display: flex; flex-direction: column; align-items: flex-start; gap: .5rem; }
  /* A stream: buttons keep their size and wrap whole onto new rows. */
  .hex-digits { display: flex; flex-wrap: wrap; gap: .25rem; }
  .hex-digits > :global(*) { flex: none; }
  .hex-boxes { display: flex; gap: .25rem; }
  .hex-box {
    display: inline-flex; align-items: center; justify-content: center;
    min-width: var(--min-box, 2.5rem); min-height: var(--min-box, 2.5rem);
    border: 2px solid currentColor; border-radius: .25rem;
    font-family: monospace; font-size: 1.25em; opacity: .4;
  }
  .hex-box[data-filled='true'] { opacity: 1; }
</style>
