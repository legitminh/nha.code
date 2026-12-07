<!--
  The editor's number field: a single-line Keyflow TextBox. Entering it shows the current number
  selected, so typing replaces it. Enter parses the draft (a number, or a fraction like 4/3), clamps it to [min, max], snaps it to
  `step` and passes it to `onchange`, even when it equals the current number (an unparsable or
  empty draft is dropped). ArrowUp and ArrowDown nudge the draft by one step.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { TextBox } from '@legitminh/keyflow';

  let { value, min = -Infinity, max = Infinity, step = 1, label, enterTrigger, width = '8ch', onchange }: {
    value: number;
    min?: number;
    max?: number;
    step?: number;
    label: string;
    /** Key that opens the field; null for one only opened by `enter()`. */
    enterTrigger?: string | null;
    width?: string;
    onchange: (value: number) => void;
  } = $props();

  let box = $state<{ enter: () => Promise<void> }>();
  let root = $state<HTMLSpanElement>();
  let editing = $state(false);
  let draft = $state('');
  const places = $derived(Math.max(0, (String(step).split('.')[1] ?? '').length));
  const show = (n: number) => (Number.isFinite(n) ? n.toFixed(places) : '');
  const snap = (n: number) => {
    const clamped = Math.min(max, Math.max(min, n));
    const base = Number.isFinite(min) ? min : 0;
    return Math.min(max, Number((base + Math.round((clamped - base) / step) * step).toFixed(places)));
  };
  // Shows the current number while not editing.
  $effect(() => { const current = value; if (!editing) draft = show(current); });

  async function entered() {
    editing = true;
    draft = show(value);
    await tick();
    root?.querySelector('textarea')?.select();
  }
  /** A number, or a fraction like 4/3. */
  function parse(text: string) {
    const [top, bottom, ...rest] = text.trim().replaceAll(',', '.').split('/');
    if (rest.length) return NaN;
    const a = Number(top);
    return bottom === undefined ? a : a / Number(bottom);
  }
  function commit(text: string) {
    editing = false;
    const parsed = parse(text);
    draft = show(value);
    if (text.trim() === '' || !Number.isFinite(parsed)) return;
    const next = snap(parsed);
    draft = show(next);
    onchange(next);
  }

  export async function enter() { await box?.enter(); }
</script>

<!-- The keydown only nudges the draft of the textarea inside. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<span class="number-field" bind:this={root} style:--textbox-width={width}
  onkeydown={(event) => {
    if (!editing || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const base = parse(draft);
    draft = show(snap((Number.isFinite(base) ? base : value) + (event.key === 'ArrowUp' ? step : -step)));
  }}>
  <TextBox bind:this={box} bind:value={draft} singleLine {label} {enterTrigger}
    inputmode="decimal" spellcheck={false} onenter={entered} onexit={commit} />
</span>

<style>
  .number-field { display: inline-block; vertical-align: middle; }
</style>
