<script lang="ts">
  import { StaticButton } from '@legitminh/keyflow';

  let { label, shortcut, on, disabled = false, ontoggle }: {
    /** The screen's name, written in lowercase like all Keyflow interface text. */
    label: string;
    /** A fixed letter outside the piano's 0–b labels. */
    shortcut: string;
    on: boolean;
    disabled?: boolean;
    ontoggle: () => void;
  } = $props();
</script>

<!-- A regular Keyflow button (keypath in front) that shows and hides one screen; ✓ marks a shown screen. -->
<div class="view-toggle" class:on data-view={label} data-on={on} aria-pressed={on}>
  <StaticButton keys={shortcut} on_close={ontoggle} {disabled}>{label}{on ? ' ✓' : ''}</StaticButton>
</div>
