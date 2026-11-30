<script lang="ts">
  import { Button, SubKeyframe, ThemeToggle, interaction, lockstep_scrolling, min_box } from '@legitminh/keyflow';
  import { instruments } from './audio/instruments';
  import { parseOctaveRange } from './notes';
  import { MARGIN_MAX, MARGIN_STEP, SIDES, type Margins, type Side } from './margins';
  import { KEY_BORDER_MAX, LINE_MAX, LINE_MIN, LINE_STEP, type LineWidths } from './sheet/lines';
  import BoxInput from './BoxInput.svelte';
  import { REPEAT_MODES, REPEAT_NAMES, type RepeatMode } from './sheet/repeats';

  let { open = $bindable(false), transposed, instrumentId, range, margins, lineWidths,
    ontranspose, oninstrument, onrange, onmargin, online, keyBorder, onkeyborder, separateHands, onseparatehands, repeatMode, onrepeatmode, simplifyOctaveLine, onsimplifyoctaveline, inverted, oninverted, articulations, onarticulations, modifierPosition, onmodifiers, autoscroll, onautoscroll, pedalPosition, onpedal,
    playback, onplayback, playbackInstrumentId, onplaybackinstrument, onactivate }: {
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
  } = $props();
  const sideName = (side: Side) => side[0].toUpperCase() + side.slice(1);
  const LINES = [['origin', 'Origin line'], ['octave', 'Octave lines']] as const;
  let lower = $state('0');
  let upper = $state('8');
  let rangeError = $state('');
  // Keyflow's zoom step: min-box grows or shrinks by a factor of 1.25. Keyflow saves it.
  const ZOOM = 1.25;
  function zoom(direction: 1 | -1) {
    const next = min_box.value * ZOOM ** direction;
    min_box.set(Math.min(160, Math.max(12, Math.round(next * 100) / 100)));
  }
  const instrument = $derived(instruments.find((item) => item.id === instrumentId)!);
  const playbackInstrument = $derived(instruments.find((item) => item.id === playbackInstrumentId) ?? instruments[0]);
  const playbackChoices = instruments.map((option) => ({
    id: option.id, label: option.name, on_select: () => onplaybackinstrument(option.id),
  }));
  const choices = instruments.map((option) => ({
    id: option.id, label: option.name, on_select: () => oninstrument(option.id),
  }));

  function applyRange() {
    try {
      if (!lower || !upper) throw new Error('Enter both octave endpoints.');
      const value = `[${Number(lower)},${Number(upper)})`;
      const octaves = parseOctaveRange(value);
      if (value !== range) onrange(value, octaves);
      rangeError = '';
    } catch (cause) {
      rangeError = cause instanceof Error ? cause.message : 'Invalid octave range.';
    }
  }

  function digits(event: Event, endpoint: 'lower' | 'upper') {
    const input = event.currentTarget as HTMLInputElement;
    input.value = input.value.replace(/[^0-9]/g, '');
    if (endpoint === 'lower') lower = input.value;
    else upper = input.value;
    rangeError = '';
  }

  function confirm(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      event.preventDefault();
      applyRange();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      (event.currentTarget as HTMLInputElement).blur();
    }
  }
  // Menus are overlay pages moved to <body>, outside <main>, so presses in them report here to unlock mobile audio.
  const gesture = { on_pressed_up: (event: { cancelled: boolean }) => { if (!event.cancelled) onactivate?.(); } };
</script>

  <SubKeyframe label="Settings" enterTrigger="esc" class="settings-menu" bind:open
    onopen={() => {
      const endpoints = range.match(/\d+/g)!;
      [lower, upper] = endpoints;
      rangeError = '';
    }} onclose={applyRange}>
    {#snippet triggerContent()}
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
        <path stroke-linejoin="round" d="m9.5 3-.6 2.1-1.6.9-2.1-.5L2.7 9.8l1.5 1.6v1.8l-1.5 1.6 2.5 4.3 2.1-.5 1.6.9.6 2.1h5l.6-2.1 1.6-.9 2.1.5 2.5-4.3-1.5-1.6v-1.8l1.5-1.6-2.5-4.3-2.1.5-1.6-.9L14.5 3z" />
        <circle cx="12" cy="12.2" r="3" />
      </svg>
    {/snippet}
    {#snippet children(menu)}
      <div class="menu-gesture" use:interaction={gesture}>
      <!-- Settings for the keyboard pane -->
      <SubKeyframe label="Keyboard pane" class="margin-menu pane-menu" onclose={applyRange}>
        {#snippet children(kb)}
          <div class="menu-gesture" use:interaction={gesture}>
          <SubKeyframe label={`Instrument: ${instrument.name}`} items={choices} class="instrument-select" />
          <div class="octave-range">
            <span>Octave range</span>
            <div class="range-endpoints">
              <span aria-hidden="true">[</span>
              <input aria-label="First octave (included)" type="text" inputmode="numeric" pattern="[0-9]*"
                enterkeyhint="done" autocomplete="off" spellcheck={false} value={lower} disabled={!kb.active}
                use:interaction={{ disabled: !kb.active }}
                oninput={(event) => digits(event, 'lower')} onkeydown={confirm} onblur={applyRange} />
              <span aria-hidden="true">,</span>
              <input aria-label="Last octave (excluded)" type="text" inputmode="numeric" pattern="[0-9]*"
                enterkeyhint="done" autocomplete="off" spellcheck={false} value={upper} disabled={!kb.active}
                use:interaction={{ disabled: !kb.active }}
                oninput={(event) => digits(event, 'upper')} onkeydown={confirm} onblur={applyRange} />
              <span aria-hidden="true">)</span>
            </div>
            {#if rangeError}<p class="range-error" role="alert">{rangeError}</p>{/if}
          </div>
          <Button on_close={() => ontranspose(!transposed)}>Transpose display: {transposed ? 'On' : 'Off'}</Button>
          <BoxInput label="Key border" value={keyBorder} min={0} max={KEY_BORDER_MAX} step={0.01}
            disabled={!kb.active} onchange={onkeyborder} />
          <SubKeyframe label="Margins" class="margin-menu">
            {#snippet children(sub)}
              <div class="menu-gesture" use:interaction={gesture}>
              {#each SIDES as side}
                <BoxInput label={sideName(side)} value={margins[side]} min={0} max={MARGIN_MAX} step={MARGIN_STEP}
                  disabled={!sub.active} onchange={(value) => onmargin(side, value)} />
              {/each}
              </div>
            {/snippet}
          </SubKeyframe>
          </div>
        {/snippet}
      </SubKeyframe>
      <!-- Settings for the sheet pane -->
      <SubKeyframe label="Sheet pane" class="margin-menu pane-menu">
        {#snippet children(sh)}
          <div class="menu-gesture" use:interaction={gesture}>
          <Button on_close={() => onseparatehands(!separateHands)}>Hands: {separateHands ? 'Separate' : 'Together'}</Button>
          <Button on_close={() => onrepeatmode(REPEAT_MODES[(REPEAT_MODES.indexOf(repeatMode) + 1) % REPEAT_MODES.length])}
            >Repetition: {REPEAT_NAMES[repeatMode]}</Button>
          <Button on_close={() => onsimplifyoctaveline(!simplifyOctaveLine)}>Simplify octave line: {simplifyOctaveLine ? 'On' : 'Off'}</Button>
          <Button on_close={() => oninverted(!inverted)}>Order: {inverted ? 'Inverted' : 'Normal'}</Button>
          <Button on_close={() => onarticulations(!articulations)}>Articulations: {articulations ? 'On' : 'Off'}</Button>
          <Button on_close={() => onmodifiers(modifierPosition === 'above' ? 'below' : 'above')}
            >Modifiers: {modifierPosition === 'above' ? 'Above' : 'Below'}</Button>
          <Button on_close={() => onautoscroll(!autoscroll)}>Autoscroll: {autoscroll ? 'On' : 'Off'}</Button>
          <Button on_close={() => onpedal(pedalPosition === 'below' ? 'above' : 'below')}
            >Pedal: {pedalPosition === 'below' ? 'Below' : 'Above'}</Button>
          <Button on_close={() => onplayback(!playback)}>Playback: {playback ? 'On' : 'Off'}</Button>
          <SubKeyframe label={`Playback instrument: ${playbackInstrument.name}`} items={playbackChoices} class="instrument-select" />
          <Button on_close={() => lockstep_scrolling.set(!lockstep_scrolling.enabled)}
            >Lockstep scrolling: {lockstep_scrolling.enabled ? 'On' : 'Off'}</Button>
          {#each LINES as [line, name]}
            <BoxInput label={name} value={lineWidths[line]} min={LINE_MIN} max={LINE_MAX} step={LINE_STEP}
              disabled={!sh.active} onchange={(value) => online(line, value)} />
          {/each}
          </div>
        {/snippet}
      </SubKeyframe>
      <!-- Settings for the whole app -->
      <div class="min-box-setting">
        <span>Min box: {Math.round(min_box.value)}px</span>
        <Button on_close={() => zoom(1)} disabled={min_box.value >= 160}>Increase</Button>
        <Button on_close={() => zoom(-1)} disabled={min_box.value <= 12}>Decrease</Button>
      </div>
      <div class="theme-setting"><span>Theme:</span> <ThemeToggle /></div>
      </div>
    {/snippet}
  </SubKeyframe>
