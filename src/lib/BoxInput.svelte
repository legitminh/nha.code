<script lang="ts">
  import { NumberBox } from '@legitminh/keyflow';

  /** A labelled Keyflow NumberBox measured in min-box units (key border, margins, line widths). */
  let { label, value, min, max, step, disabled = false, onchange }: {
    label: string;
    value: number;
    min: number;
    max: number;
    step: number;
    disabled?: boolean;
    onchange: (value: number) => void;
  } = $props();
</script>

<div class="setting-row box-input" data-field={label}>
  <span>{label}</span>
  <NumberBox {label} {value} {min} {max} {step} {disabled} onchange={(next) => { if (next !== value) onchange(next); }} />
</div>
