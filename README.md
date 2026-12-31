# nhacode

A full-screen sampled instrument grid: **12 rows × 8 octave columns** by default, built with Svelte 5,
Vite and Keyflow's `KeyboardDisplay` / `KeyboardKeyDisplay` components.
Every column repeats hexadecimal labels **0–b**. Press and hold with a mouse,
glide across keys, or use multiple touch contacts for chords.

**Play:** https://legitminh.com/nha.code/

```sh
npm ci
npm run dev
```

Requires Node 22.18+ (Node 24 recommended). Open the local URL printed by Vite.

## Playing

- Rows, top to bottom: A, A♯, B, C, C♯, D, D♯, E, F, F♯, G, G♯.
- Columns run from the lowest octave on the left to the highest on the right.
- Keys use centered, unbracketed hexadecimal labels at Keyflow's `--min-box` font
  size (48px, reduced only to fit smaller cells). Color marks the octave, not the
  note: octave n uses Keyflow's `distribute_color` index n for the key's text and
  border, shared with the sheet screen. The hex label alone names the note.
- Hold the primary mouse button and glide between keys, or drag a finger across
  them. Notes stop when the cursor/contact leaves, lifts, or is cancelled.
  Hovering without pressing is silent.
- Every font size follows Keyflow's `--min-box` (glyphs at 0.8 box, one box per
  line). **settings → box size** scales it with **× 0.75** and **× 1.25** buttons (whole
  pixels, 12 to 160 px) and **reset** (48 px); Keyflow remembers the value.
- **settings**, at the top left, is a regular Keyflow button: it opens with a click or
  **Escape**, shown by its keypath in front. Settings has a **keyboard pane** submenu
  (instrument, octave range, transpose, key border width and margins), a **sheet
  pane** submenu (hands, order, lockstep scrolling, line widths), and the shared
  box size, Keyflow **theme** (light, dark, sepia) and **keypaths** controls. Every control is a
  Keyflow default one with its default look (`SubKeyframe` pages, `Button`, `NumberBox`,
  `ThemeToggle`, `KeypathToggle`), and the interface text is lowercase.
- **Keypaths** shows or hides the shortcut labels in front of every Keyflow button. The default
  follows the device (Keyflow's `keypathVisible: 'auto'`): shown on computers with a mouse and
  keyboard, hidden on phones and tablets. Once chosen here, Keyflow remembers the choice; shortcuts
  keep working while the labels are hidden.
- **keyboard pane → key border** and **margins** are Keyflow `NumberBox`es in min-box units:
  border width 0–0.25 (default 0.04), margins 0–10 in steps of 0.25. Keys shrink
  to fit.
- In the default
  layout, each octave runs down a column. Transposed, the twelve notes run left
  to right, and higher octaves follow in rows below. The pitches stay unchanged.
- The octave range is two Keyflow `NumberBox`es, **octaves from** _a_ **to before** _b_, the range
  **[a,b)**: include the first octave, exclude the last. It defaults to **[0,8)**. Enter applies
  it immediately (a first octave at or past the last shows an error and keeps the keyboard). **[6,8)** renders only
  two octave columns, 6 and 7 (or two rows when transposed). Endpoints may be 0
  through 8; an invalid or empty interval leaves the previous range intact.
  Escape leaves an endpoint field; Escape/Back then returns one menu level.
- The play area cannot be text-selected. Settings text and endpoint fields
  remain selectable for copying and editing.
- Tab to a note and hold **Enter** or **Space** for Keyflow's native keyboard
  activation. Keyflow also owns menu shortcuts, navigation and focus restoration.
- Audio unlocks on a user gesture. Samples preload in the background; a later key
  press retries after a loading failure. Leaving the window stops held notes.
  On supported platforms the engine requests a playback audio session, activating
  the system-selected output route instead of relying on another Safari page to
  initialize it. Touch release and click retry activation for stricter iOS gesture
  policies. Headphone pairing and output-device selection remain system settings.

### Toolbar

One toolbar sits on top, in two modes:

- **App tools**: **settings** (Escape), **views** (V) and an enter button for each shown pane
  that has tools: **sheet ▸** (S) and **editor ▸** (W). **views** is a menu of three toggles,
  **sheet** (S), **editor** (W) and **keyboard** (K), each marked ✓ while its pane is shown; any
  number can be on, side by side, and the choice is remembered per browser. The keyboard pane
  has no tools.
- **Pane tools**: the tools of the active pane, the sheet's or the editor's. **Escape** (the
  **◂ sheet** / **◂ editor** button; in the editor it first cancels a pending **i**) goes back
  to the app tools.

The **active pane** is the one last activated: shown from the views menu, entered from the
toolbar or clicked (its enter button is underlined). While a pane's tools are showing, moving the
mouse onto the other pane makes it active and shows its tools instead (the editor takes the
keyboard then, and gives it back when the mouse moves to the sheet).

### Sheet screen

The sheet's tools include a **▶/■** play button (P) and the song title, a 16-character Keyflow
`BoundedText` that scrolls itself in a loop when longer (no scrollbar); the title (M) opens the song screen.

Playback works like MuseScore's: ▶ plays the song from the playhead with the
app's instrument pack, following the score's speed (f) changes, and ■ (a shaded square) pauses. The
current time frame is highlighted, and clicking any measure moves the playhead
there (playback continues from it). **Sheet pane → Playback** hides the tool and
**Playback instrument** picks grand piano, violin, cello or flute.

The sheet's tools read, left to right: **◂ sheet** (Escape), **play** (O), ▶/■ (P), the song title (M),
**metronome** (T), the metronome's ▶/■ (N) and **export** (E). When the window is too narrow, the toolbar
wraps whole items onto new rows rather than squeezing them, and its menus open below the last row.

- **export** saves the sheet as a PDF (the only format for now) on A4 paper, drawn as
  vectors with the sheet's settings and theme colours. The PDF is another paginated viewport:
  the paper inside its margins. An offscreen copy of the sheet lays out for that box as the
  sheet does for the screen, so streams run along the page as far as it goes before they fold.
  Keyflow then cuts that copy into pages the way paging through it would. A stream segment (a
  folded line, or a measure of an unfolded stream) is never cut: one that would cross a page's
  edge starts the next page. **Auto scaling** (default) matches the paper to the sheet on
  screen across the way it scrolls. When the sheet scrolls down, the printable width shows
  what the view's width shows; when it scrolls sideways, the printable height shows what the
  view's height shows. **Scaling** sets a percentage of the on-screen size instead.
  **Margins** are in millimetres per side (default one inch, 25.4 mm). The panel shows the
  page count and scale. **Preview** shows every page as it will print, with **export pdf**
  there. The settings are remembered.

- **play → Start playback from** puts a ▶ triangle (a Keyflow `ButtonPositional`)
  at the start of every measure in its own input frame: click one or type its
  shortcut to start there, Escape cancels, and the sheet keeps scrolling.
- The metronome follows the score's meter and speed from the playhead (or along with
  playback): a strong click on each measure's downbeat, weaker clicks on the other
  beats (the time signature only says how many beats split a measure; compound meters
  such as 6/8 beat in dotted quarters; pickups have no downbeat), and optional in-between clicks. Its dashed cursor moves across the
  sheet. **metronome** sets Strong beat, Beat and In-between strength (0–8, 0 is
  silent) and In-between beats per beat (0–7) with Keyflow `NumberBox` fields.
- Playback follows the notated dynamics (pp … ff set the loudness, sf/sfz accent a
  single note, and hairpins ramp to the next dynamic or one step), accents play
  louder, staccato notes sound half as long, and arpeggiated chords roll low to high.
- The sustain pedal gets its own thin stream (a bracket while held, a notch on a
  pedal change) when the score has pedal marks: below the music by default, or above
  via **Sheet pane → Pedal**. Playback presses and lifts the pedal too.
- **play** and **metronome** each have a Keyflow `HorizontalSlider` for speed
  (×0.25–×2, step 0.05), remembered per browser.
- **Sheet pane → Articulations** (on by default) shows note modifiers: staccato
  dots, tenuto lines, accents, trills (*tr*), fermatas and, on grace notes, a
  squished cross (they take almost no time). A lane with modifiers gets an extra
  half row for them, above the digit by default or below via **Modifiers**,
  whatever the order. Grace notes get their own columns just before the note they
  lead into, and a rolled chord gets a column for its wavy arpeggio line.
- Playback plays grace notes quickly just before the beat, alternates trills with
  the note a whole step up, leans on tenuto notes, and pauses on fermatas (the
  metronome pauses with it).
- **Sheet pane → Autoscroll** (on by default) keeps the line holding the playback
  or metronome cursor at the top of the view.
- Playback, instrument and metronome settings are saved in the browser. Its search
box is Keyflow's `TextBox`: the screen opens with its tag and song shortcuts live,
**/** starts typing (results filter as you type), Escape stops typing, and Enter
picks the first match.
Search covers titles and composers; toggle the **classical**, **western**, **eastern**, **electronic** and
**orchestral** tags to filter. Selected tags must all match; classical covers
both western and eastern classical music. Each result has a Keyflow shortcut.

The sheet has no stave; it only shows which key is pressed when:

- Each measure is divided into time frames of its *resolution*, the smallest
  note or rest unit in that measure. One frame is one character cell.
- A note's start shows its pitch class in lowercase hex (0 = A … b = G♯); each
  further frame it is held shows a dash. Ties from the previous measure show
  dashes only. Empty frames are blank.
- Each column stacks on its own, outward from the origin line: octave lines and
  notes in pitch order (lower nearer the origin), each note as close to the origin
  as it can sit. A note keeps one height for its digit and its dashes, so it clears
  everything lower in pitch in every column it covers: a held 8 pushes a later 0 of
  a higher octave above its dash, and a 0 in the same octave pushes the held 8 up.
  Notes of the same octave need not share a row across the line.
- Each stream (line of measures) starts with one thick line above octave 0. Each
  higher octave adds a thin line just before its first note in a column, drawn only
  over the columns that reach that octave (so lines step between columns), and the
  number of lines above a digit is its octave. Lines are
  colored with Keyflow's `distribute_color` by index: the thick origin line is 0,
  the line above octave n is n. Digits and hold dashes take their octave's color
  too, so each octave block matches the line above it.
- A measure shorter than its time signature keeps its full width: each missing time
  frame shows a tall cross over the whole stream (that time is removed, played
  instantly). A pickup loses its start; any other short measure, such as a first
  ending that hands its last beat back to the pickup, loses its end. The importer
  finds such a measure by rule: one that ends in a backward repeat going back to a
  pickup, written as a full bar with nothing starting in its last pickup-length, is
  cut by the pickup's length (Für Elise's measure 8). In Expand, that measure and the
  pickup copied after it show as one full measure.
- Measures wrap to a new stream at the screen edge.
- Score markings sit above each line: the measure frequency as `f=N` (measures per
  second) where it is set or changes, dynamics
  (bold italic), short directions such as *dim.* or *a tempo*, and crescendo/
  diminuendo hairpins (which continue onto the next line when needed). Time
  signatures are left out. Markings that would overlap move to a new row, and text
  near the right edge slides left to stay inside the line.
- **Sheet pane → Hands** switches between one stream per line (Together) and one
  mega stream per line (Separate): the left-hand stream above the right-hand
  stream under a thick bar, both wrapped at the same measures. The left and right
  streams share their columns, so a column is the same moment in both: when one hand
  needs extra columns (grace notes, a rolled chord), the other hand skips them, and
  each skipped column shows the grace cross on its origin line, like an invisible
  grace note in octave 0. Hands come from the score: a piano grand staff's
  lower staff is the left hand; other staves count as left hand when in bass clef.
- **Sheet pane → Repetition** picks how repeated sections show (playback and the
  metronome always follow the repeats, like MuseScore):
  - **Expand** (default): repeats are written out as one continuous stream. A
    pickup copied after a short first ending is shown merged with it as one full
    measure, with no crosses and no barline between them.
  - **Traditional**: the score as written, with repeat signs (thick and thin
    lines, two dots on each hand's stream), 1st/2nd ending brackets, and segno,
    coda, Fine, D.C. and D.S. markings.
  - **Programmatic**: each replayed section is drawn once, marked `[§ id` above its
    first time frame and `]` above its last (below other markings on the same
    frame). Each replay is a one-column § measure: § stacked over the id's digits
    on the stream's border, with no octave lines. Ids count from 0 in order of first
    use, in lowercase hexadecimal with the least significant digit first (16 is
    `01`). Replacing every § measure with its section gives the expanded stream.
  Repeats, endings and D.C./D.S./Coda/Fine come from the score's MusicXML. After a
  D.C. or D.S. repeats are not taken again and only the last ending plays.
- **Sheet pane → Simplify octave line** (on by default) shortens runs of octave lines
  in each column. Every four lines in a row past the red origin line, with no notes
  between them, become a diamond whose sides take their colors (green, blue, yellow,
  cyan: top left, top right, bottom left, bottom right). What remains becomes one shape:
  three lines a triangle pointing toward the lower octaves (left edge the lowest line,
  right edge the next, base the highest), two a wedge pointing toward the higher octaves
  (the lower line on the left), and one stays a line. So 5 = 4+1, 6 = 4+2, 7 = 4+3. Each
  diamond, triangle, wedge or lone line takes the same room across the stream: half a
  character (half a min box).
- **sheet pane → persistent octave lines** (off by default) keeps the octaves apart for
  readability: each octave, up to the highest in a stream line, gets its own band at one height
  along the whole line, as tall as its tallest column, and its octave line runs straight across.
  Off, every column stacks its notes as tightly as it can, so lines step between columns. With
  simplify on, only octaves with no notes anywhere in the line become diamonds, triangles and wedges.
- **sheet pane → hold symbol** picks how a held cell is drawn: a **dash** (default), a **dot**
  in the middle of the cell, or the note's **faded digit** (its digit and colour at half
  opacity). It applies to the sheet, the editor and the PDF export.
- **Sheet pane → Order: Inverted** flips each stream vertically: octave 0 and its
  thick line go to the bottom, higher octaves sit above, and in a mega stream the
  left hand and the thick bar go to the bottom.
- **sheet pane → transpose** (off by default) runs the music down the page instead of across
  it, in the sheet, the editor and the PDF export. Time goes down, one display cell per row,
  and octaves rise from left to right, with the origin line on the left border. With **fold**
  on, the stream folds into columns as tall as the view, left to right, and the sheet scrolls
  sideways; with fold off it is one stream scrolled down the page (lockstep paging never splits a
  measure). Digits and modifier marks stay upright. Modifiers sit left of the digit
  (**modifiers: right** puts them on its right). Barlines run across, and held cells
  are drawn as a short vertical bar. Markings sit left of the stream in columns.
  **text direction: parallel** (default) runs their text along the stream, one upright character
  per cell, so a marking forms a vertical line, and markings stack into columns the way rows
  stack above an untransposed stream. **perpendicular** runs text across the page instead. Each
  marking then takes the width it needs and wraps when the screen is too narrow. A marking that
  would run into an earlier one moves one column further out. The arpeggio wiggle moves out of the stream into
  a lane left of the origin line, so a rolled chord no longer needs a column of its own. The pedal
  lane goes left or right of the stream (**pedal: left/right**). Separate hands sit side by side,
  left hand on the left, under a thick bar on the origin side. **Order: inverted** mirrors all of
  it left to right. In the PDF, folded columns run down each page and go left to right across it;
  an unfolded stream runs down page after page.
- **sheet pane → fold** (on by default) wraps streams to the view, and the sheet scrolls across
  them: down the page, or sideways for transposed columns. Off, the whole song is one stream that
  runs on and scrolls along itself: sideways, or down when transposed. Sideways scrolling is
  Keyflow's horizontal `Document`. A vertical wheel scrolls sideways there unless the content is
  also taller than the view. It applies to the editor too. The PDF pages the same way: an
  unfolded stream runs across page after page. Paging (lockstep or the → ← ↓ ↑ controls) never
  leaves a stream segment cut off: one that the view cuts starts the next page, in either
  direction, as long as it fits in the view. A segment the view cuts off shows at half opacity (Keyflow's
  must_view default), a hint of which one paging anchors next; it fades in with the page turn,
  reaching full opacity as it settles at the start of the view.
- **Sheet pane → Origin line / Octave lines / Measure lines / Subdivision lines** are number fields
  for those lines' stroke widths, in min-box units (0.01–0.25; defaults 0.06, 0.03, 0.02 and 0.01).
- **Subdivision lines** split long measures, in the sheet and the editor. **Sheet pane → Max
  undivided cells** (default 4, at least 3) is how many cells may follow each other with no line
  between them. While a part of a measure holds more cells than that, it is split by its smallest
  prime factor: 6 cells split once into 3 + 3; 30 cells split by 2 (a line at 15), then by 3 (lines
  at 5, 10, 20, 25), then by 5 (a line at every other cell). Each line is dashed, in as many dashes
  as parts of the measure at its level (2 at 15/30, 6 at 5/30, 30 for the finest), in every
  stream of the system (two hands: twice the lines).
- The sheet sits in Keyflow's `Document`. **Sheet pane → Lockstep scrolling** switches
  between native scrolling and Keyflow's lockstep paging (wheel, swipe, or the ↓/↑
  buttons move one page, landing on a stream's top). Keyflow remembers the mode.

Scores come from [PDMX](https://github.com/pnlong/PDMX) (Zenodo record
15571083). PDMX only ships as large archives with no per-score download, so the
app cannot fetch songs on demand; requested songs are added to the song db
instead. `scripts/songs.json` lists every requested song (PDMX path, title, and
optional composer/tag overrides). `scripts/pdmx.py` searches `PDMX.csv`, reads
each score from `mxl.tar.gz` (a local copy in `data/pdmx/` makes this take
seconds), caches the raw MXL and tags in `data/pdmx/pdmx.sqlite` (gitignored),
and writes the simplified song to `src/songs/<id>.json` plus the searchable
`src/songs/index.json`, both committed. Tags come from PDMX genres, tags, title
and instruments: classical genre (or eastern folk/world music), eastern for
Chinese/Japanese/Korean/Indian/Middle Eastern and similar keywords (otherwise
western), electronic genre, and orchestral for symphonic keywords or orchestral
instrumentation.

```bash
python3 scripts/pdmx.py search "fur elise"   # candidates with their tags
python3 scripts/pdmx.py sync                  # fetch + simplify everything in scripts/songs.json
```

Repeats are shown as written, not unrolled. Grace notes are omitted.
Ties are joined by pitch and time, whatever voice or staff each end is written
in, so a note tied to the same pitch is one held key, not a short note plus a
held one. The same pitch struck at once by one hand in two voices (a shared
notehead) is kept once, at the longer length. Converter tests:
`python3 -m unittest discover scripts`.
An entry's `tempo_scale` corrects a score whose tempo marking is off: PDMX's
Für Elise marks ♩=100 in 3/8 (about twice a usual *Poco moto*), so it is scaled
by 0.65 to ♩=65.

### Editor screen

The **editor** view (views → W) edits a project in one of two editors, picked from the first tool
(**q**): **nha.code**, described first, or **piano-roll** ([below](#piano-roll)). Both work on the same
notes and share one undo history (**u** undoes, **r** redoes), so changing over converts nothing.
Everything that is not drawing or input is done by a separate engine,
[nha.code.editor](https://github.com/legitminh/nha.code.editor) (Rust, run as WebAssembly, loaded when the
editor is first shown). `editor.config.ts` says what nhacode makes of it: the editors, the
instruments, the piano roll's grids and zoom, and limits.

**nha.code** is a fully keyboard-driven editor of nha.code notation. It draws
like the sheet would export (it follows **Sheet pane → Order**, line widths and **Simplify octave
line**). Its tools, with its status line, show on the app toolbar while it is the active pane
(**editor ▸**, W, or click it); the note keys 0–b, typed straight into the sheet, have no buttons.
The editor takes the keyboard in its own Keyflow input frame while its tools show, so app
shortcuts wait until you leave it. There is one mode: every tool is always at hand. A new
project is one measure of 4 cells at `f=0.5`, with the cursor at its start. The project is
saved in the browser.

The measure is the unit: each measure is split into cells of its **resolution**, and speed is
**f**, the measure frequency in measures per second (shown like a tempo mark; there are no beats
per minute). The resolution is not set by hand: each measure takes the grid its notes need, the
least common multiple of the denominators of every note's start and end in it and of the cursor's
place there, and every line of the measure uses it. Quarter notes make a measure of 4 cells, halves
2, one whole note 1, triplets 3; 1/3 and 1/4 notes in the same measure make it 12, and when the
triplets go it is 4 again. An empty measure with the cursor at its start is one cell.
Inside a measure's stream, notes stack on **lines**: a line holds notes one after another, and a
line above holds higher pitches.

Writing:

The editor writes one **timeframe** (cell) at a time, and the cursor works like a text cursor:
timeframes are the document's lines and the notes starting in a frame are its characters, from
low to high. Dashes only draw how long a note lasts, so the cursor skips them. The cursor is
always **on a note** (it selects that note) or **at the end of its frame** (just above the notes
there), where new notes go.

- **0–9, a, b** with the cursor on a note **replace** it: the new pitch class in that note's own
  octave, keeping its length (moved by octaves if the lines' pitch order needs it); the cursor
  stays on it. At the end of a frame they write a new note in the current octave, placed where its
  pitch belongs among the notes sounding there (like a piano key: a 7 of octave 2 typed over an 8
  of octave 4 goes below the 8, it is not raised over it), and the cursor waits just after it, so
  **3 4** is the chord 3,4 (the cursor waits above the 4).
- **i** then a key **inserts** a new note at the selected one, like text: that note and the ones
  above move up a line, and the cursor stays on the note it was on. **Escape** cancels a pending
  **i**.
- **Enter** moves one **step** on: 1 over the duration's denominator (a quarter at 1/4 or 3/4, a
  third at 1/3), whatever notes start in between. On an empty frame Enter leaves a rest; past the
  measure's end it goes into the next measure (a new one past the last). The cursor lands above
  the notes still sounding there.
- **k** and **j** with the cursor on a note raise and lower it an octave, unless that would break
  the lines' pitch order.
- **Backspace** deletes the note before the cursor, like text. Above the chord 3 4 that is the 4;
  with the cursor on the 4 it is the 3, and the notes above move down a line to close the gap
  (the 4 keeps its length). With nothing below the cursor in its frame, it deletes the top note
  of the previous frame; from an empty frame (or one with only dashes) the cursor also goes back
  into that frame, undoing the Enter.
- **Left** and **Right** go to the previous and next frame: one step back or on, or the nearer
  note start in between, so every note can be reached (like Up and Down in a text document), keeping the cursor's place in the stack counted from the bottom. **Up** and
  **Down** go to the next higher or lower note in the frame; past the last one, on into the
  next shown stream above or below at the same moment (landing on its nearest note), and past
  the last stream into the next or previous frame (like Left and Right in text). They follow the screen: with the default Order (octave 0
  on top) the higher note is below, so Down goes higher. Transposed, time runs down the page, so **Up** and **Down** go to
  the previous and next timeframe, and **Left** and **Right** go to the lower and higher note
  (reversed with Order: inverted).
- Your output, the octave and duration new notes are written in, shows on the toolbar as
  **lower** [octave] **higher** and **shorter** [numerator]/[denominator] **longer**.
- The **duration** is a fraction of measures, 1/4 at first. **w** sets its numerator and **d** its
  denominator (**w 3** is 3/4 at a denominator of 4; **d 8** makes it 3/8; up to 16 measures,
  denominators up to 96). With the cursor on a note it sets that note's duration too; either way it
  becomes the duration of new notes. The duration is kept as written (2/4 stays 2/4): only **d**
  sets the denominator. **h** and **l** (shorter, longer) step the numerator down or up by one
  (2/4 → 1/4 or 3/4; 1 at least), of the selected note's duration counted in that denominator when
  on a note (which then becomes the default). The measures the note covers take the finer grid it
  needs (up to 96 cells). A note runs on across barlines and is never cut short: a note already
  further along its line moves up a line.
- The octave for new notes starts at 4 and goes from 0 to 7. **o** sets it (**o 5**: octave 5); at
  the end of a frame, **j** and **k** (lower, higher) step it.
- **Hex fields** (octave, numerator, denominator) are typed in base 16 with no Enter. The field's
  key opens a page with a button per digit, keys **0**–**f**, each named by its base-10 value (**f**
  is 15), and below them one digit box showing the current value's digit grayed. The typed digit
  fills the box and the number applies at once. **Space** adds a digit box first (shown as
  "digits: 2"), up to as many as the field's largest value needs: **d** Space **1 0** is a
  denominator of 16. Digits that cannot give a number in range are disabled; Escape or back keeps
  the value.
- The status line's number fields (measure, line, f) open showing their number selected, so typing
  replaces it; Enter applies it (even the same number). They take fractions like 4/3 too.
- **Octave invariant**: a higher line always sounds higher: a note that would break that moves by
  octaves (3 written over 3 becomes the next octave's 3).
- **Live playing**: holding keys on the keyboard pane plays live from the cursor. The engine
  guesses what is being played: every note starts and ends at the nearest cell (at least
  one cell), keys played together stack on lines like a chord. Its cells are steps of the duration
  (1 over its denominator: quarters at 1/4) from the cursor, at each measure's f. While keys are down the guess is drawn on the sheet, cells time has passed
  filled in and the rest as a half-opaque outline, with a line at the head (how long the keys have
  been held). Hold 5.0 and 5.b for 2.75 cells and 0 and b show filled for the first cell, two filled
  dashes for the second and two outlined dashes for the third (2.75 rounds to 3); release, and three
  cells of 0 and b in octave 5 are written and the cursor moves past them. Releasing the last key
  writes; a pause between separate notes is not written (use Enter or the arrows for rests). The
  played key's octave becomes the current octave. With the cursor on a note, a single key (one note
  played on its own) **replaces** that note, like typing its digit (it keeps its length and the
  cursor stays on it); after **i** it is inserted there instead. Several keys are written from
  the cursor as above. Typed digits sound briefly.

Everything else:

- **p** (▶, ■ while playing) plays the project, each stream with its instrument (there is no
  metronome in the editor), and **p** again stops it. Play starts at the cursor by default and
  never moves it: a highlight follows the music, and stopping (or any key that edits or moves)
  puts the highlight back on the cursor, so **p** plays from there again.
- **y** opens the **play** menu (just before ▶): start from the cursor or the beginning, and the speed. Both
  are saved in the browser.
- The cursor is a highlight like the playhead, grey while the editor does not have the keyboard.
- **Escape** leaves the editor (back to the app tools).
- **g** jumps to a measure (a Keyflow `NumberBox`; Enter applies), then asks for a line of it
  (**n** asks for a line directly).
- **f** sets the measure's f (later measures keep it). It takes a fraction too: **4/3** is 1.33
  (f is rounded to 2 decimal places). An f marks only a change: setting the f already in effect
  removes that measure's marking, and a later marking that no longer changes anything goes too.
- **ma** adds a measure after this one, **md** deletes it, **x** removes the note under the cursor (on a dash, cuts its note there).
- **t** opens the **timeframe** menu:
  - **add grace frame** adds a timeframe for grace notes just before the cursor's frame (in the
    cursor's stream) and puts the cursor in it. Its notes are typed like a chord and sound
    together, so quickly before the moment that they take no time; several grace frames before
    one moment play one after another. **Left**/**Right** go through grace frames like other
    frames; an empty one left behind is removed, and backspace in an empty one removes it.
  - **delete grace frame** removes the cursor's grace frame with its notes.
  - **skip / unskip this frame**: a skipped frame (the cursor's, up to the next frame) takes no
    time, so the measure is that much shorter. It is drawn with the tall cross of a missing frame
    in every stream. Only a frame where no note starts can be skipped (a note held through it is
    fine), and nothing is written into a skipped frame until it is unskipped.
- **Streams** are organized in **folders**. A new project has the left and right hands (left
  above right) in a root folder; the cursor starts in the right hand. Each shown stream is drawn
  as its own stream, top to bottom in folder order (reversed with Order: inverted). **s** opens
  the **stream** menu. Its tools act on its **current** item: the cursor's stream, or a stream
  or folder picked from its list.
  - **current**: the stream or folder the tools act on.
  - **stream**: the list of folders and streams, indented. Picking a stream moves the cursor
    into it, to edit it (a hidden one shows again). Picking a folder makes it current.
  - **instrument** is what the stream plays with: one of the app's, one of the project's own, or
    the default (Settings → Sheet pane's playback instrument).
  - **add samples** makes an instrument of your own from a
    [sample pack](https://github.com/legitminh/nha.code.editor/blob/main/docs/sample-packs.md) (`.zip` with a
    `pack.json`) or one recording (WAV, MP3, FLAC, Ogg; its pitch is read from a name like
    `bell-A4.wav`), and gives it to the current stream. From a **file**, the samples are kept in the project.
    From an **address**, they stay there and the project keeps the address; the site must allow
    other sites to read it. A project you open that names samples at other addresses
    loads none of them until you press **load samples from …**.
  - **rename**, then **move up** / **move down** among the items of its folder (the order
    shown in the editor).
  - **en-folder** puts it into a new folder in its place; **de-folder** takes it out of its
    folder into the folder above.
  - **add folder** and **add stream** add into the current folder, or after the current stream;
    a new stream becomes the cursor's.
  - **relocate** moves it into another folder (the list of folders).
  - **hide** / **show** (a folder hides everything in it; one stream always stays shown).
  - **delete** removes a stream with its notes, or a folder with everything in it. One that
    holds notes asks first (**delete (press again)**). The root folder and the last shown
    stream stay; the cursor moves to a shown stream if its own is deleted.
  - The speaker (🔈, 🔇 when muted) mutes it in playback, and the **volume** slider scales its
    playback as a fraction of the instrument's output. A folder's mute and volume apply to
    everything in it (volumes multiply).
- **e** opens the **project** menu:
  - **open / import** takes a project (`.nha`), song JSON, or a score as **MIDI**, **MusicXML**
    or compressed MusicXML (`.mxl`); the kind comes from the file's content. Scores are converted as
    `scripts/song_import.py` converts them for the song library (with its default options). Undo
    brings the project before back.
  - **save project (.nha)** keeps everything, attached samples included
    ([format](https://github.com/legitminh/nha.code.editor/blob/main/docs/project-format.md)).
  - **export midi**, **musicxml**, **audio (wav)** (every stream with its instrument, brought to full
    loudness), and **json (notes only)**: the [song format](#song-format) without instruments,
    samples or effects.
- The open project is kept in the browser: in localStorage, or IndexedDB when it is too large for
  that, with attached samples in IndexedDB. Projects kept by older versions still open.
- The engine also plays effects (a stream's `effects` in a project file); there are no controls for them yet.

#### Piano roll

Time runs right and pitch runs up, whatever the sheet's order and transpose settings. Rows are
labeled with their digit and octave and notes colored by octave, as everywhere. The current stream
is solid, the other shown streams faint; pressing a faint note goes to its stream.

- **Press** an empty place to begin a note and lift to end it, to either side. A click without
  moving (or a finger's tap: a moving finger scrolls) adds a note of the duration. Past the last
  measure, that adds one.
- **Drag** a note up and down in pitch and left and right in time (with everything selected), or
  its end to change its length.
- **Shift**-drag over an empty place adds what the box touches to the selection, shift-click on a
  note adds or takes out that note, and shift-click on an empty place selects nothing.
- **quantize** (**z**) is whether all of this goes by grid steps (on at first) or freely, and
  **grid** (**n**) is the step, in parts of a measure (1/16 at first). **-** and **=** zoom.
- **Typing** works as in nha.code, at the cursor: **0**–**9**, **a**, **b** write notes in the octave
  (**o**, **j**/**k**) and duration (**w**/**d**, **h**/**l**), stacking a chord; **Enter** goes one step of the
  duration on, and **backspace** takes back the last note there, or else goes a step back. Typed
  notes are not selected, and typing never replaces a note. The step is the duration's, whatever the grid.
- With notes selected, the arrows move them by a grid step or a semitone, **j**/**k** by an octave,
  **h**/**l** shorten and lengthen them, **backspace** deletes, **c**/**x** copy and cut, and **t** has
  quantizing, loudness and moving to the current stream. **i** selects the whole stream.
- The **ruler** puts the cursor where typing goes, playing starts and **v** pastes. With nothing selected,
  **Left**/**Right** move it too.

### Song format

Songs (`src/songs/*.json`) are in a simplified format for pure notes: no instruments, samples or
effects, which need a project file (`.nha`). It is measure-centric JSON, version 2. Each measure has `resolution` (cells in a full measure), optional `cells` (a shorter
measure: a pickup or a cut first ending), optional `f` (measures per second from there on) and
`rates` (f changes inside the measure), and `notes` with `at` and `len` in cells, `midi`, and
optional `hand`, `stream`, `tied`, `grace`, `art` and `level` (the editor's line). A note of an
editor stream that is not a hand names it in `stream`; the song's `streams` keeps the editor's
tree of folders and streams (names, order, hidden, muted, volume), and playback mutes and scales
notes by it. `levels.<stream>` (`levels.right`, `levels.left`, …) list a measure's lines' own
resolutions (0 for the measure's); a note on such a line counts its cells in that resolution. `marks`, `pedals` and `rates` may sit between cells.
A grace note may name its `graceFrame` (its frame's place among the grace frames before its
moment; notes of one frame sound together, frames in order), and `graceFrames` (`{at, stream,
count}`) keeps room for grace frames that have no notes yet. `skips` (`{at, len}` in cells) are
skipped frames: they take no time, so the measure is that much shorter.
`time` only groups the metronome's clicks into beats. `scripts/measure_format.py` documents the
format and converts the older tick-based form (`python3 scripts/measure_format.py src/songs/*.json`);
both song importers write version 2.

### Songs from your own files

`scripts/song_import.py` adds a song from a MIDI or MusicXML file (`.mid`, `.mxl`,
`.musicxml`; the format is read from the content, so extensionless uploads work).
MusicXML goes through the same parser as PDMX. MIDI is quantized to a grid (the
coarsest that fits, triplets included, unless set), split into hands by track (a
track named left/LH/bass, or else the lower track) or by pitch for a one-track file,
and keeps its tempo, time signature and sustain pedal.

```sh
python3 scripts/song_import.py info  ~/Downloads/song.mid            # dry run: grid, hands, measures
python3 scripts/song_import.py add   ~/Downloads/song.mid --id qi-feng-le --title "Qi Feng Le" --tags eastern
python3 scripts/song_import.py set   qi-feng-le grid=12 split=62     # change one song's options, rebuild it
python3 scripts/song_import.py rebuild                               # redo every import after a converter change
python3 scripts/song_import.py list | remove ID
```

`add` copies the file to `scripts/imports/` and records it with its options in
`scripts/imports.json`, so a change to the converter only needs `rebuild`.

### Saved settings

Every setting (views, song, instrument, octave range, transpose, margins, sheet
line widths, min-box and lockstep scrolling) is stored in `localStorage` under
`nhacode:`, which an installed PWA keeps across launches. On start the app calls
`navigator.storage.persist()` so the browser does not evict that storage;
`<html data-storage>` reports `persistent` or `best-effort`. Keyflow 0.7 itself
writes its preferences to `sessionStorage`, so `src/lib/preferences.ts` mirrors
min-box, lockstep and theme into `localStorage` and seeds them back before
Keyflow starts.

### Octave convention

Displayed octaves are **A-based**, matching the requested A0 → G♯0 → A1 layout.
A0 is MIDI 21 / 27.5 Hz. Each step down a column is one semitone and each
column advances twelve semitones. The bottom-right key is G♯7 in this layout,
MIDI 116 (G♯8 in conventional C-based scientific pitch notation). C0 in this
layout is conventional C1. The 96 keys span eight complete octaves.

## Instruments and samples

`src/lib/audio/types.ts` defines the `Instrument` and `Voice` interfaces.
`src/lib/audio/instruments.ts` is the instrument registry; add another bank or
an implementation of the same interface to try a different instrument.
`SampledInstrument` handles decoding, nearest-sample pitch shifting and release
envelopes. `AudioEngine` owns the output, volume, polyphony and sustain.
The grid only sends note-on and note-off events and does not depend on sample format.

The instrument dropdown offers **Grand piano, Violin, Cello and Flute** from
FluidR3. The piano includes 88 samples, with 30 samples each for the other three
instruments. Other pitches use the nearest sample at an adjusted playback rate.
Strings and winds crossfade into a sustain loop until release; piano notes use
their natural decay. Switching instruments stops current voices and cancels old
sample loads. All samples are bundled locally (about 4.5 MB); playing does not
require an external audio service.
See [sample attribution](public/audio/ATTRIBUTION.md) for source and CC BY 3.0 credits.
Regenerate the sample files with `npm run samples:fetch`; the script pins the
upstream revision and parses the data without evaluating downloaded JavaScript.

## Keyflow

Version **0.44.0**, latest release verified on 2026-12-31, from upstream revision
`9ceb135` (archive SHA-256 `078fda3e5c8f1a7df119e172271f8a32607668e3525e89acdbd04ed3f7303e2e`).
0.22.0 added horizontal scrolling (`Document direction="horizontal"`), which the sheet uses;
0.23.0 gives every viewport its own scroll tracker, so the sheet and the editor scroll apart;
0.24.0 adds `page_windows` and offscreen cameras, which the PDF export pages with;
0.25.0 dims a stream segment the view cuts off to 50%, fading it in as paging anchors it;
0.26 hides a keypath that would push its button off screen and keeps keypaths from narrowing;
0.27.0 makes shortcut tints opaque and stronger in dark color schemes, so each theme here
declares its `colorScheme` (sepia is light);
0.44.0 makes Noto Sans the default font.
The interface uses Keyflow's Noto Sans. The sheet and the piano roll, whose digits line up in
columns, use Noto Sans Mono, which Keyflow ships too (`--font-mono`). Octave
colors come from Keyflow's color library: `bucket_hue(12, 3, n)` rendered by its color
engine (OKLCH by default) in the `ink` role; PDF export converts them to sRGB with
`css_color_to_rgb`.
The official release archive is committed in `vendor/` and locked in
`package-lock.json`, so a clean checkout needs no Keyflow source build.
Source: https://github.com/legitminh/keyflow

`PianoKey.svelte` connects Keyflow's four press/cursor callbacks to audio voices.
Keyflow handles mouse/pen tracking, touch hit testing under implicit capture,
contact aggregation, cancellation and native keyboard activation. Its interaction
action ends a mouse hold even after gliding away from the key where it began.
`SubKeyframe` owns the settings, song, playback, metronome, export and instrument
menus, each opened as a full-width overlay page stacked over the app, with item
buttons, Back/Escape behavior and focus restoration. Native single-line endpoint
inputs use Keyflow's interaction action and menu activation state; input handlers
filter digits and commit on Enter/blur. The app adds no document/window input
listeners or custom button gesture implementation.

## Validation

```sh
npm run check
npm test
npm run test:browser
npm run build
```

Browser tests use installed Google Chrome by default. Set `CHROME_PATH` to use
another Chromium executable. They exercise real sample decoding and nonzero Web
Audio output for each instrument, note onset before release, mouse/finger gliding,
touch chords and cancellation, pitch shifting, focus loss, octave intervals,
nested menus, hover shortcuts and no-scroll layouts at desktop,
mobile and landscape dimensions. `npm run build` produces a static site in `dist/`.
Use `PLAYWRIGHT_BROWSER=webkit npm run test:browser -- -g 'mobile audio|octave endpoint'`
to run the Safari-engine touch tests. CI runs these alongside the full Chromium
suite, including its mouse-selection and glide checks. These checks do
not emulate physical iOS headphone routing; that still requires an iPhone/iPad.

## Deployment

GitHub Pages publishes the site at https://legitminh.com/nha.code/.
`.github/workflows/pages.yml` runs type checks, note-mapping tests, browser tests
and a production build on pull requests and pushes to `main`. Successful pushes
to `main` deploy automatically; the workflow can also be run manually from Actions.
Only the deployment job has permission to publish. Pull requests never deploy.

The workflow uses Node 24, `npm ci` with the committed lockfile, and the bundled
Keyflow and nha.code.editor archives (`vendor/`) and samples. To take a new version of the engine, run
`npm pack --pack-destination ../nhacode/vendor` in its folder, then
`npm install ./vendor/legitminh-nha.code.editor-<version>.tgz` here. No deployment secret is required. Repository
Settings → Pages must use **GitHub Actions** as its source.

`BASE_PATH=/nha.code/ npm run build` sets the production asset prefix. Local
development uses `/` by default. To run the browser suite against a deployed
site or a production preview, set `PLAYWRIGHT_BASE_URL` to its full URL, including
the trailing slash; the tests will use that site without starting a dev server.
