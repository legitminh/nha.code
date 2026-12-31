<script lang="ts">
  import { REPEAT_MODES, type RepeatMode } from './lib/sheet/repeats';
  import { TEXT_DIRECTIONS, type TextDirection } from './lib/sheet/layout';
  import { onMount, onDestroy, untrack } from 'svelte';
  import { Keyflow, KeyboardDisplay, StaticButton, SubKeyframe, interaction, type InteractionEvent } from '@legitminh/keyflow';
  import PianoKey from './lib/PianoKey.svelte';
  import Settings from './lib/Settings.svelte';
  import ViewToggle from './lib/ViewToggle.svelte';
  import Sheet from './lib/sheet/Sheet.svelte';
  import { HOLD_SYMBOLS, type HoldSymbol } from './lib/sheet/Hold.svelte';
  import type EditorPane from './lib/editor/EditorPane.svelte';
  import { loadEditor } from './lib/editor/load';
  import SongMenu from './lib/sheet/SongMenu.svelte';
  import PlayButton from './lib/sheet/PlayButton.svelte';
  import { Player } from './lib/sheet/player.svelte';
  import { DEFAULT_METRONOME, Metronome, type MetronomeSettings } from './lib/sheet/metronome.svelte';
  import PlaybackMenu from './lib/sheet/PlaybackMenu.svelte';
  import MetronomeMenu from './lib/sheet/MetronomeMenu.svelte';
  import ExportMenu from './lib/sheet/ExportMenu.svelte';
  import { songs } from './lib/sheet/songs';
  import { NOTE_NAMES, noteAt, parseOctaveRange, type PianoNote } from './lib/notes';
  import { AudioEngine } from './lib/audio/engine';
  import { instruments } from './lib/audio/instruments';
  import type { InstrumentDefinition } from './lib/audio/types';
  import { clampMargin, loadMargins, saveMargins, type Side } from './lib/margins';
  import { clampKeyBorder, clampLines, loadKeyBorder, loadLineWidths, saveKeyBorder, saveLineWidths, type LineWidths } from './lib/sheet/lines';
  import { isBoolean, isString, readPref, writePref } from './lib/preferences';

  // Every user setting is read from, and written to, permanent browser storage.
  const savedInstrument = instruments.find((item) => item.id === readPref('instrument', '', isString)) ?? instruments[0];
  const savedRange = readPref('range', '[0,8)', (value): value is string => {
    try { return isString(value) && parseOctaveRange(value).length > 0; } catch { return false; }
  });
  const engine = new AudioEngine(savedInstrument);
  let held = $state(new Map<string, PianoNote>());
  let mouseDown = $state(false);
  let instrumentId = $state(savedInstrument.id);
  let range = $state(savedRange);
  let octaves = $state(parseOctaveRange(savedRange));
  let status = $state<'loading' | 'ready' | 'playing' | 'error'>('loading');
  let settingsOpen = $state(false);
  let transposed = $state(readPref('transposed', false, isBoolean));
  let showKeyboard = $state(readPref('view:keyboard', true, isBoolean));
  let showSheet = $state(readPref('view:sheet', false, isBoolean));
  let showEditor = $state(readPref('view:editor', false, isBoolean));
  let editorPane = $state<EditorPane>();

  // ── Toolbar ──────────────────────────────────────────────────────────────
  // One toolbar on top, in two modes. App mode shows the app's tools: settings, the views menu
  // and a button to enter each shown pane that has tools. Pane mode shows the active pane's
  // tools (the sheet's, or the editor's, which keep their own input frame); Escape goes back.
  // The keyboard pane has no tools. The active pane is the one last activated (shown from the
  // views menu, entered, clicked) or, while showing a pane's tools, the one under the mouse.
  type Pane = 'sheet' | 'editor';
  let toolbar = $state<'app' | 'pane'>('app');
  let active = $state<Pane | undefined>();
  let editorTools = $state<HTMLElement>();
  // The editor loads when it is first shown; its tools may have been entered meanwhile.
  $effect(() => { if (editorPane) untrack(() => { if (toolbar === 'pane' && active === 'editor') editorPane?.focus(); }); });
  const shown = (pane: Pane) => (pane === 'sheet' ? showSheet : showEditor);

  function enter(pane: Pane) {
    if (!shown(pane)) return;
    active = pane;
    toolbar = 'pane';
    if (pane === 'editor') editorPane?.focus();
    else editorPane?.leave();
  }
  function exitPane() {
    toolbar = 'app';
    editorPane?.leave();
  }
  /** The editor gave up the keyboard (Escape): back to the app's tools. */
  function editorLeft() {
    if (toolbar === 'pane' && active === 'editor') toolbar = 'app';
  }
  /** The mouse moved onto a pane: it becomes active, and its tools show if a pane's tools are showing. */
  function hover(pane: Pane) {
    if (active === pane) return;
    if (toolbar === 'pane') enter(pane);
    else active = pane;
  }
  let margins = $state(loadMargins());
  let lineWidths = $state(loadLineWidths());
  let keyBorder = $state(loadKeyBorder());
  let separateHands = $state(readPref('sheet:separate-hands', false, isBoolean));
  let simplifyOctaveLine = $state(readPref('sheet:simplify-octave-line', true, isBoolean));
  let persistentLines = $state(readPref('sheet:persistent-octave-lines', false, isBoolean));
  let holdSymbol = $state<HoldSymbol>(readPref('sheet:hold-symbol', 'dash', (value): value is HoldSymbol => HOLD_SYMBOLS.includes(value as HoldSymbol)));
  let repeatMode = $state(readPref('sheet:repetition', 'expand', (value): value is RepeatMode => REPEAT_MODES.includes(value as RepeatMode)));
  let inverted = $state(readPref('sheet:inverted', false, isBoolean));
  /** Sheet pane → transpose: the sheet, the editor and the PDF run down the page. */
  let sheetTransposed = $state(readPref('sheet:transposed', false, isBoolean));
  /** Sheet pane → fold: streams wrap to the view (default), or run on and scroll along themselves. */
  let fold = $state(readPref('sheet:fold', true, isBoolean));
  function setFold(value: boolean) {
    fold = value;
    writePref('sheet:fold', value);
  }
  /** Transposed: marking text runs along the stream (parallel, default) or across it. */
  let textDirection = $state<TextDirection>(readPref('sheet:text-direction', 'parallel', (value): value is TextDirection => TEXT_DIRECTIONS.includes(value as TextDirection)));
  let articulations = $state(readPref('sheet:articulations', true, isBoolean));
  let modifierPosition = $state(readPref('sheet:modifiers', 'above', (value): value is 'above' | 'below' => value === 'above' || value === 'below'));
  let autoscroll = $state(readPref('sheet:autoscroll', true, isBoolean));
  let playback = $state(readPref('sheet:playback', true, isBoolean));
  const savedPlaybackInstrument = instruments.find((item) => item.id === readPref('sheet:playback-instrument', '', isString)) ?? instruments[0];
  let playbackInstrumentId = $state(savedPlaybackInstrument.id);
  const isSpeed = (value: unknown): value is number => typeof value === 'number' && value >= 0.25 && value <= 2;
  let playbackSpeed = $state(readPref('sheet:playback-speed', 1, isSpeed));
  let pedalPosition = $state(readPref('sheet:pedal', 'below', (value): value is 'below' | 'above' => value === 'below' || value === 'above'));
  const isMetronome = (value: unknown): value is MetronomeSettings => typeof value === 'object' && value !== null
    && (['strong', 'weak', 'between', 'sub'] as const).every((key) => Number.isInteger((value as MetronomeSettings)[key]));
  const savedMetronome = readPref('sheet:metronome', DEFAULT_METRONOME, isMetronome);
  let metronomeSettings = $state(savedMetronome);
  // One transport and pointer for the music and the metronome (see Player).
  const player = new Player(savedPlaybackInstrument, new Metronome(savedMetronome));
  player.setSpeed(readPref('sheet:playback-speed', 1, isSpeed));
  let picking = $state(false);
  /** The shared pointer shows with the playback tool, or while the metronome moves it. */
  const pointer = $derived(playback || player.playing);
  // Playback only runs while the sheet and its playback tool are shown.
  // The music only plays while the sheet and its playback tool are shown; the metronome while the sheet is.
  $effect(() => { if (!showSheet) player.stop(); });
  $effect(() => { if (!playback) { untrack(() => { if (player.notes) player.pause(); }); picking = false; } });
  $effect(() => { if (!showSheet) picking = false; });
  let songId = $state(readPref('song', (songs.find((song) => song.id === 'fur-elise') ?? songs[0])?.id ?? '', (value): value is string => songs.some((song) => song.id === value)));
  let generation = 0;
  const noteRows = $derived(NOTE_NAMES.map((_, row) => octaves.map((octave) => noteAt(octave, row))));
  const displayRows = $derived(transposed
    ? octaves.map((_, index) => noteRows.map((row) => row[index]))
    : noteRows);
  const sounding = $derived(new Set([...held.values()].map((note) => note.id)));
  $effect(() => { if (settingsOpen) stopAll(); });

  async function prepare(definition?: InstrumentDefinition) {
    const request = ++generation;
    status = 'loading';
    try {
      await (definition ? engine.selectInstrument(definition) : engine.prepare());
      if (request === generation) status = 'ready';
    } catch {
      if (request === generation) status = 'error';
    }
  }

  async function press(source: string, note: PianoNote) {
    if (settingsOpen || held.has(source)) return;
    // Holding a key plays live from the cursor: the engine writes it on release.
    if (showEditor && editorPane?.writing()) editorPane.liveOn(note.midi);
    held = new Map(held).set(source, note);
    try {
      await engine.unlock();
      if (held.get(source) !== note) return;
      engine.noteOn(source, note.midi);
      status = 'playing';
    } catch {
      if (held.get(source) === note) {
        release(source);
        status = 'error';
      }
    }
  }

  function release(source: string) {
    if (!held.has(source)) return;
    const note = held.get(source)!;
    if (showEditor && ![...held].some(([other, item]) => other !== source && item.midi === note.midi)) editorPane?.liveOff(note.midi);
    const next = new Map(held);
    next.delete(source);
    held = next;
    engine.noteOff(source);
  }

  function activateAudio() {
    // Safari may allow activation at touch release/click but not pointer down.
    void engine.unlock().then(() => {
      if (status === 'error') status = held.size ? 'playing' : 'ready';
    }).catch(() => { status = 'error'; });
  }

  function stopAll() {
    editorPane?.liveCancel();
    held = new Map();
    mouseDown = false;
    engine.setSustain(false);
    engine.stopAll();
  }

  function selectInstrument(id: string) {
    stopAll();
    instrumentId = id;
    writePref('instrument', id);
    void prepare(instruments.find((item) => item.id === id)!);
  }

  function selectRange(value: string, selected: number[]) {
    stopAll();
    range = value;
    octaves = selected;
    writePref('range', value);
  }

  function releaseMouse() {
    for (const source of held.keys()) if (source.startsWith('mouse:')) release(source);
  }

  function pointerDown(event: InteractionEvent) {
    if (event.source === 'pointer' && event.pointer_type !== 'touch') mouseDown = true;
  }

  function pointerUp(event: InteractionEvent) {
    if (!event.cancelled) activateAudio();
    if (event.source === 'pointer' && event.pointer_type !== 'touch') {
      mouseDown = false;
      releaseMouse();
    }
  }

  function setMargin(side: Side, value: number) {
    margins = { ...margins, [side]: clampMargin(value) };
    saveMargins(margins);
  }

  function selectSong(id: string) {
    songId = id;
    writePref('song', id);
  }

  function toggleView(view: 'keyboard' | 'sheet' | 'editor') {
    if (view === 'keyboard') { stopAll(); showKeyboard = !showKeyboard; }
    else if (view === 'sheet') showSheet = !showSheet;
    else showEditor = !showEditor;
    writePref(`view:${view}`, view === 'keyboard' ? showKeyboard : view === 'sheet' ? showSheet : showEditor);
    if (view === 'keyboard') return;
    // A pane just shown is the newly activated one; a hidden active pane hands over to the other.
    if (shown(view)) active = view;
    else if (active === view) {
      if (toolbar === 'pane') exitPane();
      const other: Pane = view === 'sheet' ? 'editor' : 'sheet';
      active = shown(other) ? other : undefined;
    }
  }

  function setTransposed(value: boolean) {
    stopAll();
    transposed = value;
    writePref('transposed', value);
  }

  function setMetronome(settings: MetronomeSettings) {
    metronomeSettings = settings;
    player.configureMetronome(settings);
    writePref('sheet:metronome', settings);
  }

  function toggleMetronome() {
    player.toggleMetronome();
  }

  function setPlaybackSpeed(speed: number) {
    playbackSpeed = speed;
    player.setSpeed(speed);
    writePref('sheet:playback-speed', speed);
  }

  function setPedalPosition(value: 'below' | 'above') {
    pedalPosition = value;
    writePref('sheet:pedal', value);
  }

  function pickStart(measure: number) {
    picking = false;
    player.seek(measure);
  }

  function setPlayback(value: boolean) {
    playback = value;
    writePref('sheet:playback', value);
  }

  function setPlaybackInstrument(id: string) {
    playbackInstrumentId = id;
    writePref('sheet:playback-instrument', id);
    player.setInstrument(instruments.find((item) => item.id === id)!);
  }

  function setModifierPosition(value: 'above' | 'below') {
    modifierPosition = value;
    writePref('sheet:modifiers', value);
  }

  function setAutoscroll(value: boolean) {
    autoscroll = value;
    writePref('sheet:autoscroll', value);
  }

  function setArticulations(value: boolean) {
    articulations = value;
    writePref('sheet:articulations', value);
  }

  function setInverted(value: boolean) {
    inverted = value;
    writePref('sheet:inverted', value);
  }

  function setTextDirection(value: TextDirection) {
    textDirection = value;
    writePref('sheet:text-direction', value);
  }

  function setSheetTransposed(value: boolean) {
    sheetTransposed = value;
    writePref('sheet:transposed', value);
  }

  function setPersistentLines(value: boolean) {
    persistentLines = value;
    writePref('sheet:persistent-octave-lines', value);
  }

  function setHoldSymbol(value: HoldSymbol) {
    holdSymbol = value;
    writePref('sheet:hold-symbol', value);
  }

  function setSimplifyOctaveLine(value: boolean) {
    simplifyOctaveLine = value;
    writePref('sheet:simplify-octave-line', value);
  }

  function setRepeatMode(value: RepeatMode) {
    repeatMode = value;
    writePref('sheet:repetition', value);
  }

  function setSeparateHands(value: boolean) {
    separateHands = value;
    writePref('sheet:separate-hands', value);
  }

  function setKeyBorder(value: number) {
    keyBorder = clampKeyBorder(value);
    saveKeyBorder(keyBorder);
  }

  function setLineWidth(line: keyof LineWidths, value: number) {
    lineWidths = { ...lineWidths, [line]: clampLines(line, value) };
    saveLineWidths(lineWidths);
  }

  onMount(() => { void prepare(); });
  onDestroy(() => { engine.dispose(); player.dispose(); });
</script>

<Keyflow options={{ storagePrefix: 'nhacode:', language: 'en', lockstep: false, keypathVisible: 'auto', themes: [
  { name: 'light', colorScheme: 'light', name_to_color: { '--primary': '#000000', '--secondary': '#000000', '--tertiary': '#808080', '--background': '#ffffff' } },
  { name: 'dark', colorScheme: 'dark', name_to_color: { '--primary': '#ffffff', '--secondary': '#ffffff', '--tertiary': '#8c8c8c', '--background': '#000000' } },
  { name: 'sepia', colorScheme: 'light', name_to_color: { '--primary': '#3b2f1e', '--secondary': '#3b2f1e', '--tertiary': '#9a8b73', '--background': '#f4ecd8' } },
] }}>
  <main class:transposed aria-label="Piano keyboard" aria-busy={status === 'loading'}
    data-audio-state={status} data-instrument={instrumentId} data-range={range}
    data-views={[showKeyboard && 'keyboard', showSheet && 'sheet', showEditor && 'editor'].filter(Boolean).join(' ')}
    use:interaction={{ on_pressed_down: pointerDown, on_pressed_up: pointerUp,
      on_cursor_exit: (event) => { if (event.pointer_type !== 'touch') releaseMouse(); } }}
    style:--key-border={keyBorder} style:--rows={transposed ? octaves.length : 12} style:--columns={transposed ? 12 : octaves.length}>
    <div class="settings-bar" data-toolbar={toolbar} data-active={active}>
      {#if toolbar === 'app'}
        <Settings bind:open={settingsOpen} onactivate={activateAudio} {transposed} {instrumentId} {range}
          ontranspose={setTransposed} oninstrument={selectInstrument} onrange={selectRange}
          {margins} onmargin={setMargin} {lineWidths} online={setLineWidth}
          {keyBorder} onkeyborder={setKeyBorder} {separateHands} onseparatehands={setSeparateHands} {repeatMode} onrepeatmode={setRepeatMode} {simplifyOctaveLine} onsimplifyoctaveline={setSimplifyOctaveLine}
          {inverted} oninverted={setInverted} {sheetTransposed} onsheettransposed={setSheetTransposed} {textDirection} ontextdirection={setTextDirection} {fold} onfold={setFold} {articulations} onarticulations={setArticulations} {modifierPosition} onmodifiers={setModifierPosition}
          {autoscroll} onautoscroll={setAutoscroll} {pedalPosition} onpedal={setPedalPosition}
          {playback} onplayback={setPlayback} {playbackInstrumentId} onplaybackinstrument={setPlaybackInstrument}
          {holdSymbol} onholdsymbol={setHoldSymbol} {persistentLines} onpersistentlines={setPersistentLines} />
        <!-- views: which panes are shown (any number of them). -->
        <SubKeyframe label="views" enterTrigger="v" disabled={settingsOpen} class="toolbar-menu views-menu">
          {#snippet children()}
            <ViewToggle label="sheet" shortcut="s" on={showSheet} ontoggle={() => toggleView('sheet')} />
            <ViewToggle label="editor" shortcut="w" on={showEditor} ontoggle={() => toggleView('editor')} />
            <ViewToggle label="keyboard" shortcut="k" on={showKeyboard} ontoggle={() => toggleView('keyboard')} />
          {/snippet}
        </SubKeyframe>
        <!-- Enter a shown pane's tools. -->
        {#if showSheet}
          <div class="pane-enter" data-pane="sheet" class:active={active === 'sheet'}>
            <StaticButton keys="s" disabled={settingsOpen} on_close={() => enter('sheet')}>sheet ▸</StaticButton></div>
        {/if}
        {#if showEditor}
          <div class="pane-enter" data-pane="editor" class:active={active === 'editor'}>
            <StaticButton keys="w" disabled={settingsOpen} on_close={() => enter('editor')}>editor ▸</StaticButton></div>
        {/if}
      {:else if active === 'sheet'}
        <div class="pane-exit"><StaticButton keys="escape" on_close={exitPane}>◂ sheet</StaticButton></div>
        {#if playback}
          <PlaybackMenu speed={playbackSpeed} onspeed={setPlaybackSpeed} onpick={() => { picking = true; }} />
          <PlayButton playing={player.notes} ontoggle={() => player.toggle()} />
        {/if}
        <SongMenu {songId} onselect={selectSong} />
        <MetronomeMenu settings={metronomeSettings} onchange={setMetronome} />
        <PlayButton playing={player.clicks} ontoggle={toggleMetronome} keys="n" name="metronome" class="metronome-toggle" />
        <ExportMenu>
          {#snippet printSheet({ camera, onlayout })}
            <Sheet {songId} {lineWidths} {separateHands} {repeatMode} {simplifyOctaveLine} {persistentLines} {holdSymbol} {inverted} transposed={sheetTransposed} {fold} {textDirection} {articulations} {modifierPosition} {pedalPosition}
              print {camera} {onlayout} />
          {/snippet}
        </ExportMenu>
      {:else if !editorPane}
        <!-- The editor is still loading: its own way back is not here yet. -->
        <div class="pane-exit"><StaticButton keys="escape" on_close={exitPane}>◂ editor</StaticButton></div>
      {/if}
      <!-- The editor's tools live here (moved in by the editor, which keeps their keys in its input frame). -->
      <div class="editor-tools" bind:this={editorTools} hidden={!(toolbar === 'pane' && active === 'editor')}></div>
    </div>
    <div class="views">
      {#if showKeyboard}
        <section class="keyboard-view" aria-label="Keyboard"
          style:padding={(['top', 'right', 'bottom', 'left'] as const).map((side) => `calc(var(--min-box) * ${margins[side]})`).join(' ')}>
          <KeyboardDisplay class="piano-matrix">
            {#each displayRows as row}
              <div class="piano-row">
                {#each row as note (note.id)}
                  <PianoKey {note} pressed={sounding.has(note.id)} {mouseDown}
                    disabled={settingsOpen} onpress={press} onrelease={release} onactivate={activateAudio} />
                {/each}
              </div>
            {/each}
          </KeyboardDisplay>
        </section>
      {/if}
      {#if showEditor}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="editor-view" onpointerenter={(event) => { if (event.pointerType === 'mouse') hover('editor'); }}>
          {#await loadEditor() then Editor}
            <Editor bind:this={editorPane} {lineWidths} {inverted} transposed={sheetTransposed} {fold} {textDirection} {simplifyOctaveLine} {persistentLines} {holdSymbol} disabled={settingsOpen}
          toolsTarget={editorTools} onactivate={() => enter('editor')} onleave={editorLeft}
          instrumentId={playbackInstrumentId} />
          {:catch}
            <p class="editor-failed" role="alert">the editor could not load. reload the page to try again.</p>
          {/await}
        </div>
      {/if}
      {#if showSheet}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="sheet-view" onpointerenter={(event) => { if (event.pointerType === 'mouse') hover('sheet'); }}
          onpointerdown={() => { if (toolbar !== 'pane' || active !== 'sheet') enter('sheet'); }}><Sheet {songId} {lineWidths} {separateHands} {repeatMode} {simplifyOctaveLine} {persistentLines} {holdSymbol} {inverted} transposed={sheetTransposed} {fold} {textDirection} {articulations} {modifierPosition} {pedalPosition}
          follow={autoscroll && player.playing ? player.position : undefined}
          playhead={pointer ? player.position : undefined} onseek={pointer ? (measure) => player.seek(measure) : undefined}
          {picking} onpick={pickStart} oncancelpick={() => { picking = false; }}
          onsong={(song) => player.load(song)} /></div>
      {/if}
    </div>
  </main>
</Keyflow>
