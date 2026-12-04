<script lang="ts">
  import { Button, NumberBox, SubKeyframe, create_camera, page_windows, type ScrollCamera } from '@legitminh/keyflow';
  import type { Snippet } from 'svelte';
  import { readPref, writePref } from '../preferences';
  import { A4, DEFAULT_PDF_SETTINGS, PDF_MARGIN_MAX, PDF_MARGIN_MIN, PDF_SCALE_MAX, PDF_SCALE_MIN, PDF_SIDES, clampPdfMargin,
    isPdfSettings, printViewport, type PdfSettings, type PdfSide } from './pdf-layout';
  import { exportPdf, printPages, type PrintPlan } from './pdf-export';

  let { disabled = false, printSheet }: {
    disabled?: boolean;
    /** The print copy of the sheet: a Sheet with `print`, this camera and this layout callback. */
    printSheet: Snippet<[{ camera: ScrollCamera; onlayout: (root: HTMLElement) => void }]>;
  } = $props();

  let settings = $state<PdfSettings>(readPref('sheet:pdf', DEFAULT_PDF_SETTINGS, isPdfSettings));
  let busy = $state(false);
  let error = $state('');
  let open = $state(false);
  let plan = $state<PrintPlan>();

  function save(next: PdfSettings) {
    settings = next;
    writePref('sheet:pdf', next);
  }
  const setScale = (value: number | null) => save({ ...settings, scale: value });
  const setMargin = (side: PdfSide) => (value: number) => save({ ...settings, margins: { ...settings.margins, [side]: clampPdfMargin(value) } });
  const percent = (scale: number) => Math.round(scale * 1000) / 10;

  /** The sheet on screen: its view's size and the way it scrolls, measured as the menu opens. */
  let screen = $state({ width: 0, height: 0, across: false });
  function measureScreen() {
    const box = document.querySelector<HTMLElement>('section[aria-label="Sheet"] .sheet-scroll');
    const viewport = box?.querySelector<HTMLElement>('[data-keyflow-scroll-viewport]');
    if (box) screen = { width: box.clientWidth, height: box.clientHeight, across: viewport?.dataset.keyflowScrollDirection === 'horizontal' };
  }
  /** The PDF's viewport: the printable box, in CSS px at the print scale. */
  const print = $derived(printViewport(screen, screen.across, settings));
  // The print copy is its own Keyflow viewport; its pages are the PDF's.
  const camera = create_camera({ offscreen: true });
  function layout(root: HTMLElement) {
    plan = printPages(root, page_windows(camera), print.scale, settings);
  }

  async function run() {
    if (!plan) return;
    busy = true;
    error = '';
    try { await exportPdf(plan); } catch (cause) { error = cause instanceof Error ? cause.message : 'could not export the sheet'; }
    finally { busy = false; }
  }
  /** Shows a page's drawing (a copy: the plan keeps its own for the PDF). */
  function drawing(node: HTMLElement, svg: SVGSVGElement) {
    const show = (next: SVGSVGElement) => {
      const copy = next.cloneNode(true) as SVGSVGElement;
      copy.setAttribute('width', '100%');
      copy.setAttribute('height', '100%');
      node.replaceChildren(copy);
    };
    show(svg);
    return { update: show };
  }
  const at = (mm: number, of: number) => `${(mm / of) * 100}%`;
</script>

<!-- "export" panel (E): PDF on A4. The paper inside its margins is another paginated viewport: the
     sheet lays out for it, and a preview shows its pages before anything downloads. -->
<SubKeyframe label="export" enterTrigger="e" {disabled} class="toolbar-menu export-menu" bind:open onopen={measureScreen}>
  {#snippet children()}
    <div class="export-settings">
      <div class="export-row" data-field="format"><span>format</span><span class="export-value">PDF</span></div>
      <div class="export-row" data-field="paper"><span>paper</span><span class="export-value">A4 {A4.width}×{A4.height} mm</span></div>
      <div class="export-row" data-field="scale">
        <span>scaling %</span>
        <NumberBox label="scaling" value={settings.scale ?? percent(print.scale)} min={PDF_SCALE_MIN} max={PDF_SCALE_MAX} step={0.1} digits={1}
          onchange={(value) => setScale(value)} class="export-field" />
      </div>
      <Button on_close={() => setScale(null)}>auto scaling{settings.scale === null ? ' ✓' : ''}</Button>
      <span class="export-heading">margins (mm)</span>
      {#each PDF_SIDES as side}
        <div class="export-row" data-field={`margin-${side}`}>
          <span>{side}</span>
          <NumberBox label={`${side} margin`} value={settings.margins[side]} min={PDF_MARGIN_MIN} max={PDF_MARGIN_MAX} step={0.1} digits={1}
            onchange={setMargin(side)} class="export-field" />
        </div>
      {/each}
      {#if plan}
        <p class="export-summary" role="status" data-pages={plan.pages.length} data-scale={percent(print.scale)}>
          {plan.pages.length} {plan.pages.length === 1 ? 'page' : 'pages'} at {percent(print.scale)}%
        </p>
      {/if}
      <SubKeyframe label="preview" disabled={!plan?.pages.length} class="toolbar-menu pdf-preview">
        {#snippet children()}
          {#if plan}
            <Button on_close={run} disabled={busy}>{busy ? 'exporting…' : 'export pdf'}</Button>
            {#if error}<p class="range-error" role="alert">{error}</p>{/if}
            <div class="pdf-pages">
              {#each plan.pages as page, index}
                <div class="pdf-page" style:background={plan.background} data-page={index + 1} role="img" aria-label={`page ${index + 1} of ${plan.pages.length}`}>
                  <div class="pdf-window" style:left={at(page.x, A4.width)} style:top={at(page.y, A4.height)}
                    style:width={at(page.width, A4.width)} style:height={at(page.height, A4.height)} use:drawing={page.svg}></div>
                </div>
              {/each}
            </div>
          {/if}
        {/snippet}
      </SubKeyframe>
    </div>
  {/snippet}
</SubKeyframe>
{#if open && screen.width}
  <!-- The print copy, laid out in the printable box, off screen. -->
  <div class="print-copy" aria-hidden="true" inert style:width={`${print.width}px`} style:height={`${print.height}px`}>
    {@render printSheet({ camera, onlayout: layout })}
  </div>
{/if}

<style>
  .print-copy { position: fixed; left: -100000px; top: 0; pointer-events: none; overflow: hidden; }
  :global(.pdf-pages) { display: flex; flex-direction: column; align-items: center; gap: var(--min-box); padding: calc(var(--min-box) / 2) 0; }
  :global(.pdf-page) {
    position: relative; flex: none; overflow: hidden;
    width: min(100%, calc(80vh * 210 / 297)); aspect-ratio: 210 / 297;
    outline: 1px solid var(--tertiary);
  }
  :global(.pdf-window) { position: absolute; }
  :global(.pdf-window > svg) { display: block; overflow: hidden; }
</style>
