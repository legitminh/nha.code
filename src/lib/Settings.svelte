<script lang="ts">
  import { Button, KeypathToggle, NumberBox, SubKeyframe, ThemeToggle, interaction, lockstep_scrolling, min_box } from '@legitminh/keyflow';
  import { instruments } from './audio/instruments';
  import { parseOctaveRange } from './notes';
  import type { TextDirection } from './sheet/layout';
  import { MARGIN_MAX, MARGIN_STEP, SIDES, type Margins, type Side } from './margins';
  import { KEY_BORDER_MAX, LINE_MAX, LINE_MIN, LINE_STEP, UNDIVIDED_MAX, UNDIVIDED_MIN, type LineWidths } from './sheet/lines';
  import BoxInput from './BoxInput.svelte';
  import { REPEAT_MODES, REPEAT_NAMES, type RepeatMode } from './sheet/repeats';
  import { HOLD_NAMES, HOLD_SYMBOLS, type HoldSymbol } from './sheet/Hold.svelte';

  let { open = $bindable(false), transposed, instrumentId, range, margins, lineWidths,
    ontranspose, oninstrument, onrange, onmargin, online, keyBorder, onkeyborder, separateHands, onseparatehands, repeatMode, onrepeatmode, simplifyOctaveLine, onsimplifyoctaveline, inverted, oninverted, sheetTransposed, onsheettransposed, textDirection, ontextdirection, fold, onfold, articulations, onarticulations, modifierPosition, onmodifiers, autoscroll, onautoscroll, pedalPosition, onpedal,
    playback, onplayback, playbackInstrumentId, onplaybackinstrument, holdSymbol, onholdsymbol, persistentLines, onpersistentlines, onactivate }: {
    open?: boolean;
    /** Runs inside each completed press in Settings, which opens as an overlay page outside the app's own element. */
    onactivate?: () => void;
    transposed: boolean;
    instrumentId: string;
    range: string;
    ontranspose: (value: boolean) => void;
    oninstrument: (id: string) => void;
    onrange: (value: string, octaves: number[]) => void;
    margins: Margins;
    onmargin: (side: Side, value: number) => void;
    lineWidths: LineWidths;
    online: (line: keyof LineWidths, value: number) => void;
    keyBorder: number;
    onkeyborder: (value: number) => void;
    separateHands: boolean;
    onseparatehands: (value: boolean) => void;
    repeatMode: RepeatMode;
    onrepeatmode: (value: RepeatMode) => void;
    simplifyOctaveLine: boolean;
    onsimplifyoctaveline: (value: boolean) => void;
    inverted: boolean;
    oninverted: (value: boolean) => void;
    /** The sheet (and editor, and PDF) runs down the page. */
    sheetTransposed: boolean;
    onsheettransposed: (value: boolean) => void;
    /** Transposed: marking text along the stream or across it. */
    textDirection: TextDirection;
    ontextdirection: (value: TextDirection) => void;
    /** Streams wrap to the view, or run on and scroll along themselves. */
    fold: boolean;
    onfold: (value: boolean) => void;
    articulations: boolean;
    onarticulations: (value: boolean) => void;
    modifierPosition: 'above' | 'below';
    onmodifiers: (value: 'above' | 'below') => void;
    autoscroll: boolean;
    onautoscroll: (value: boolean) => void;
    pedalPosition: 'below' | 'above';
    onpedal: (value: 'below' | 'above') => void;
    playback: boolean;
    onplayback: (value: boolean) => void;
    playbackInstrumentId: string;
    onplaybackinstrument: (id: string) => void;
    holdSymbol: HoldSymbol;
    onholdsymbol: (value: HoldSymbol) => void;
    persistentLines: boolean;
    onpersistentlines: (value: boolean) => void;
  } = $props();
  const holdChoices = $derived(HOLD_SYMBOLS.map((symbol) => ({
    id: symbol, label: `${HOLD_NAMES[symbol]}${symbol === holdSymbol ? ' ✓' : ''}`, on_select: () => onholdsymbol(symbol),
  })));
  const LINES = [['origin', 'origin line'], ['octave', 'octave lines'], ['measure', 'measure lines'], ['subdivision', 'subdivision lines']] as const;
  let lower = $state(0);
  let upper = $state(8);
  let rangeError = $state('');
  // Box size scales by multiplying (Keyflow saves it): × 0.75, × 1.25, and back to the default.
  const DEFAULT_BOX = 48;
  const scale = (factor: number) => min_box.set(Math.min(160, Math.max(12, Math.round(min_box.value * factor))));
  const instrument = $derived(instruments.find((item) => item.id === instrumentId)!);
  const playbackInstrument = $derived(instruments.find((item) => item.id === playbackInstrumentId) ?? instruments[0]);
  const playbackChoices = instruments.map((option) => ({
    id: option.id, label: option.name, on_select: () => onplaybackinstrument(option.id),
  }));
  const choices = instruments.map((option) => ({
    id: option.id, label: option.name, on_select: () => oninstrument(option.id),
  }));

  /** The octave range [first, last): applied when either end changes and both make a range. */
  function applyRange() {
    try {
      const value = `[${lower},${upper})`;
      const octaves = parseOctaveRange(value);
      if (value !== range) onrange(value, octaves);
      rangeError = '';
    } catch {
      rangeError = 'the first octave must come before the last (0 to 8)';
    }
  }
  const onOff = (on: boolean) => (on ? 'on' : 'off');
  /** Transposed, "above" and "below" the stream are its left and right. */
  const SIDE = { above: 'left', below: 'right' } as const;
  // Menus are overlay pages moved to <body>, outside <main>, so presses in them report here to unlock mobile audio.
  const gesture = { on_pressed_up: (event: { cancelled: boolean }) => { if (!event.cancelled) onactivate?.(); } };
</script>

  <SubKeyframe label="settings" enterTrigger="esc" class="settings-menu" bind:open
    onopen={() => {
      const octaves = parseOctaveRange(range);
      [lower, upper] = [octaves[0] ?? 0, (octaves.at(-1) ?? 7) + 1];
      rangeError = '';
    }}>
    {#snippet children(menu)}
      <div class="menu-gesture" use:interaction={gesture}>
      <!-- Settings for the keyboard pane -->
      <SubKeyframe label="keyboard pane" class="pane-menu">
        {#snippet children(kb)}
          <div class="menu-gesture" use:interaction={gesture}>
          <SubKeyframe label={`instrument: ${instrument.name}`} items={choices} class="instrument-select" />
          <div class="setting-row octave-range"><span>octaves from</span>
            <span data-field="first octave"><NumberBox label="first octave" value={lower} min={0} max={8} step={1}
              onchange={(value) => { lower = value; applyRange(); }} /></span>
            <span>to before</span>
            <span data-field="last octave (excluded)"><NumberBox label="last octave (excluded)" value={upper} min={1} max={9} step={1}
              onchange={(value) => { upper = value; applyRange(); }} /></span>
          </div>
          {#if rangeError}<p class="range-error" role="alert">{rangeError}</p>{/if}
          <Button on_close={() => ontranspose(!transposed)}>transpose display: {onOff(transposed)}</Button>
          <BoxInput label="key border" value={keyBorder} min={0} max={KEY_BORDER_MAX} step={0.01}
            onchange={onkeyborder} />
          <SubKeyframe label="margins" class="margin-menu">
            {#snippet children(sub)}
              <div class="menu-gesture" use:interaction={gesture}>
              {#each SIDES as side}
                <BoxInput label={side} value={margins[side]} min={0} max={MARGIN_MAX} step={MARGIN_STEP}
                  onchange={(value) => onmargin(side, value)} />
              {/each}
              </div>
            {/snippet}
          </SubKeyframe>
          </div>
        {/snippet}
      </SubKeyframe>
      <!-- Settings for the sheet pane -->
      <SubKeyframe label="sheet pane" class="pane-menu">
        {#snippet children(sh)}
          <div class="menu-gesture" use:interaction={gesture}>
          <Button on_close={() => onseparatehands(!separateHands)}>hands: {separateHands ? 'separate' : 'together'}</Button>
          <Button on_close={() => onrepeatmode(REPEAT_MODES[(REPEAT_MODES.indexOf(repeatMode) + 1) % REPEAT_MODES.length])}
            >repetition: {REPEAT_NAMES[repeatMode].toLowerCase()}</Button>
          <Button on_close={() => onsimplifyoctaveline(!simplifyOctaveLine)}>simplify octave line: {onOff(simplifyOctaveLine)}</Button>
          <Button on_close={() => onpersistentlines(!persistentLines)}>persistent octave lines: {onOff(persistentLines)}</Button>
          <SubKeyframe label={`hold symbol: ${HOLD_NAMES[holdSymbol]}`} items={holdChoices} class="hold-select" />
          <Button on_close={() => onsheettransposed(!sheetTransposed)}>transpose: {onOff(sheetTransposed)}</Button>
          <Button on_close={() => onfold(!fold)}>fold: {onOff(fold)}</Button>
          {#if sheetTransposed}
            <Button on_close={() => ontextdirection(textDirection === 'parallel' ? 'perpendicular' : 'parallel')}>text direction: {textDirection}</Button>
          {/if}
          <Button on_close={() => oninverted(!inverted)}>order: {inverted ? 'inverted' : 'normal'}</Button>
          <Button on_close={() => onarticulations(!articulations)}>articulations: {onOff(articulations)}</Button>
          <Button on_close={() => onmodifiers(modifierPosition === 'above' ? 'below' : 'above')}>modifiers: {sheetTransposed ? SIDE[modifierPosition] : modifierPosition}</Button>
          <Button on_close={() => onautoscroll(!autoscroll)}>autoscroll: {onOff(autoscroll)}</Button>
          <Button on_close={() => onpedal(pedalPosition === 'below' ? 'above' : 'below')}>pedal: {sheetTransposed ? SIDE[pedalPosition] : pedalPosition}</Button>
          <Button on_close={() => onplayback(!playback)}>playback: {onOff(playback)}</Button>
          <SubKeyframe label={`playback instrument: ${playbackInstrument.name}`} items={playbackChoices} class="instrument-select" />
          <Button on_close={() => lockstep_scrolling.set(!lockstep_scrolling.enabled)}>lockstep scrolling: {onOff(lockstep_scrolling.enabled)}</Button>
          {#each LINES as [line, name]}
            <BoxInput label={name} value={lineWidths[line]} min={LINE_MIN} max={LINE_MAX} step={LINE_STEP}
              onchange={(value) => online(line, value)} />
          {/each}
          <BoxInput label="max undivided cells" value={lineWidths.undivided} min={UNDIVIDED_MIN} max={UNDIVIDED_MAX} step={1}
            onchange={(value) => online('undivided', value)} />
          </div>
        {/snippet}
      </SubKeyframe>
      <!-- Settings for the whole app: Keyflow's box size, theme and keypaths (Keyflow saves them). -->
      <div class="setting-row box-size"><span>box size {Math.round(min_box.value)} px</span>
        <Button on_close={() => scale(0.75)} disabled={min_box.value <= 12}>× 0.75</Button>
        <Button on_close={() => scale(1.25)} disabled={min_box.value >= 160}>× 1.25</Button>
        <Button on_close={() => min_box.set(DEFAULT_BOX)}>reset</Button>
      </div>
      <div class="setting-row"><span>theme</span> <ThemeToggle /></div>
      <KeypathToggle />
      </div>
    {/snippet}
  </SubKeyframe>
