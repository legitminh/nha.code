/**
 * PDF export. The PDF is another paginated viewport: a print copy of the sheet (Sheet with
 * `print`) lays out in a box the size of the paper inside its margins, and Keyflow cuts that
 * viewport into pages (`page_windows`), never splitting a folded line or (unfolded) a measure.
 * The copy is drawn into one standalone SVG, every computed style written onto its elements;
 * each page is a window on it, drawn as vectors with jsPDF + svg2pdf.js (loaded only when
 * exporting). The preview shows the same windows.
 */
import { css_color_to_rgb, type PageWindow } from '@legitminh/keyflow';
import { A4, PX_MM, type PdfSettings } from './pdf-layout';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Screen-only layers: hit areas, the playback/metronome pointer, measure pickers. */
const SKIP = '.measure-hit, .playhead, .pick-layer';
const STYLES = [
  'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'opacity', 'font-size', 'font-style', 'font-weight', 'text-anchor', 'dominant-baseline', 'visibility',
] as const;

/** One page: a window on the sheet as an SVG, placed on A4 in millimetres. */
export interface PrintPage { svg: SVGSVGElement; x: number; y: number; width: number; height: number }
export interface PrintPlan {
  pages: PrintPage[];
  /** The page colour: the sheet's theme background. */
  background: string;
  title: string;
}

/** The PDF's built-in fonts: monospace text in Courier, serif (the trill's *tr*) in Times. */
function pdfFont(family: string) {
  const first = family.split(',')[0].trim().replace(/["']/g, '').toLowerCase();
  // Monospace families (Keyflow's default Noto Sans Mono included) map to Courier.
  if (/mono|code|courier/.test(first)) return 'courier';
  return /serif/.test(first) && !/sans/.test(first) ? 'times' : /sans/.test(first) ? 'helvetica' : 'courier';
}

const COLORS = new Set(['fill', 'stroke']);

/** svg2pdf.js reads only sRGB colors; Keyflow's OKLCH (and any other CSS color) is converted. */
function srgb(value: string) {
  return value === 'none' || value.startsWith('url(') ? value : css_color_to_rgb(value) ?? value;
}

/** Copies the computed style of each element onto its clone, as presentation attributes. */
function inlineStyles(source: Element, clone: Element) {
  const style = getComputedStyle(source);
  for (const name of STYLES) {
    const value = style.getPropertyValue(name);
    if (value) clone.setAttribute(name, COLORS.has(name) ? srgb(value) : value);
  }
  if (source instanceof SVGTextElement || source instanceof SVGTSpanElement) clone.setAttribute('font-family', pdfFont(style.fontFamily));
  clone.removeAttribute('style');
  clone.removeAttribute('class');
  for (let i = 0; i < source.children.length; i++) inlineStyles(source.children[i], clone.children[i]);
}

/**
 * The sheet centres its glyphs on their row (`dominant-baseline: central`); PDF fonts are placed
 * by their baseline, so each centred text moves down by half a digit's height in Courier
 * (cap height 0.562 em), which puts the digit's middle on the row's centre as on screen.
 */
function baselineToAlphabetic(svg: SVGSVGElement) {
  for (const text of svg.querySelectorAll('text, tspan')) {
    const baseline = text.getAttribute('dominant-baseline');
    if (baseline !== 'central' && baseline !== 'middle') continue;
    text.setAttribute('dominant-baseline', 'alphabetic');
    const y = text.getAttribute('y');
    if (text.tagName === 'text' && y !== null) text.setAttribute('y', String(parseFloat(y) + 0.281 * parseFloat(text.getAttribute('font-size') ?? '0')));
  }
}

/** Percent lengths (the deleted-frame crosses span 2%–98% of the stream) become pixels. */
function resolvePercents(svg: SVGSVGElement, width: number, height: number) {
  for (const element of svg.querySelectorAll('*')) {
    for (const [name, size] of [['x1', width], ['x2', width], ['x', width], ['width', width], ['y1', height], ['y2', height], ['y', height], ['height', height]] as const) {
      const value = element.getAttribute(name);
      if (value?.endsWith('%')) element.setAttribute(name, String((parseFloat(value) / 100) * size));
    }
  }
}

function rect(x: number, y: number, width: number, height: number, fill: string) {
  const r = document.createElementNS(SVG_NS, 'rect');
  for (const [name, value] of Object.entries({ x, y, width, height, fill: srgb(fill) })) r.setAttribute(name, String(value));
  return r;
}

const SHAPES = 'line, rect, circle, polyline, path, text';
/** Tags each drawn shape of a clone with where its source spans in the line, so a piece keeps only its own. */
function tagExtents(source: Element, clone: Element, origin: DOMRect) {
  const sources = source.querySelectorAll(SHAPES);
  const clones = clone.querySelectorAll(SHAPES);
  sources.forEach((element, i) => {
    const r = element.getBoundingClientRect();
    for (const [name, value] of [['top', r.top - origin.top], ['bottom', r.bottom - origin.top], ['left', r.left - origin.left], ['right', r.right - origin.left]] as const) {
      clones[i]?.setAttribute(`data-${name}`, String(value));
    }
  });
}

/** One stream box's drawing appended to `out`, in px from `origin` (the scroll world). */
function appendBox(box: HTMLElement, origin: DOMRect, out: SVGSVGElement) {
  const parts = [...box.querySelectorAll('svg')].filter((svg) => !svg.parentElement?.closest('svg'));
  for (const part of parts) {
    const r = part.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const clone = part.cloneNode(true) as SVGSVGElement;
    tagExtents(part, clone, origin);
    // Drop screen-only layers before inlining, which strips the classes that find them.
    const skipped = clone.querySelectorAll(SKIP);
    inlineStyles(part, clone);
    skipped.forEach((element) => element.remove());
    for (const [name, value] of [['x', r.left - origin.left], ['y', r.top - origin.top], ['width', r.width], ['height', r.height]] as const) {
      clone.setAttribute(name, String(value));
    }
    clone.setAttribute('overflow', 'visible');
    resolvePercents(clone, r.width, r.height);
    baselineToAlphabetic(clone);
    out.append(clone);
  }
  // The thick bar between the left and right streams is a CSS border on the hands box.
  for (const hands of box.querySelectorAll<HTMLElement>('.sheet-hands')) {
    const r = hands.getBoundingClientRect();
    const style = getComputedStyle(hands);
    const [x, y] = [r.left - origin.left, r.top - origin.top];
    const top = parseFloat(style.borderTopWidth), bottom = parseFloat(style.borderBottomWidth);
    const left = parseFloat(style.borderLeftWidth), right = parseFloat(style.borderRightWidth);
    // Transposed, the bar runs down the origin side of the hands.
    const bars = [
      top && rect(x, y, r.width, top, style.borderTopColor),
      bottom && rect(x, y + r.height - bottom, r.width, bottom, style.borderBottomColor),
      left && rect(x, y, left, r.height, style.borderLeftColor),
      right && rect(x + r.width - right, y, right, r.height, style.borderRightColor),
    ];
    for (const bar of bars) if (bar) { tag(bar, x, y, r.width, r.height); out.append(bar); }
  }
  // § measures stack § over the section id in HTML; each glyph becomes centred SVG text.
  for (const span of box.querySelectorAll<HTMLElement>('.section-stack > span')) {
    const r = span.getBoundingClientRect();
    const style = getComputedStyle(span);
    const text = document.createElementNS(SVG_NS, 'text');
    for (const [name, value] of Object.entries({
      x: r.left - origin.left + r.width / 2, y: r.top - origin.top + r.height / 2, fill: srgb(style.color),
      'font-size': style.fontSize, 'font-family': pdfFont(style.fontFamily), 'text-anchor': 'middle', 'dominant-baseline': 'central',
    })) text.setAttribute(name, String(value));
    text.textContent = span.textContent;
    tag(text, r.left - origin.left, r.top - origin.top, r.width, r.height);
    out.append(text);
  }
}

/** Marks a shape's extent (see tagExtents). */
function tag(element: Element, x: number, y: number, width: number, height: number) {
  for (const [name, value] of [['top', y], ['bottom', y + height], ['left', x], ['right', x + width]] as const) element.setAttribute(`data-${name}`, String(value));
}

let clipId = 0;
/** The window (x, y, width, height) of a drawing as its own SVG, clipped to it, keeping only shapes that reach it. */
function windowSvg(drawing: SVGSVGElement, x: number, y: number, width: number, height: number): SVGSVGElement {
  const out = document.createElementNS(SVG_NS, 'svg');
  for (const [name, value] of Object.entries({ xmlns: SVG_NS, width, height, viewBox: `${x} ${y} ${width} ${height}` })) {
    out.setAttribute(name, String(value));
  }
  const id = `sheet-page-${++clipId}`;
  const clip = document.createElementNS(SVG_NS, 'clipPath');
  clip.setAttribute('id', id);
  clip.append(rect(x, y, width, height, 'black'));
  const defs = document.createElementNS(SVG_NS, 'defs');
  defs.append(clip);
  const group = document.createElementNS(SVG_NS, 'g');
  group.setAttribute('clip-path', `url(#${id})`);
  for (const child of drawing.childNodes) group.append(child.cloneNode(true));
  // Keep only what reaches this page (every page drawing the whole song would be huge).
  for (const shape of group.querySelectorAll('[data-top]')) {
    const [top, bottom, left, right] = ['top', 'bottom', 'left', 'right'].map((side) => Number(shape.getAttribute(`data-${side}`)));
    if (bottom < y - 1 || top > y + height + 1 || right < x - 1 || left > x + width + 1) shape.remove();
  }
  // Drawings left with nothing to draw go too.
  for (const part of [...group.querySelectorAll('svg')].reverse()) if (!part.querySelector('[data-top]')) part.remove();
  out.append(defs, group);
  return out;
}

/**
 * The PDF's pages: the print copy of the sheet under `root` (a Sheet with `print`, laid out in the
 * printable box at `scale`), cut into `windows`, the pages of its Keyflow viewport.
 */
export function printPages(root: HTMLElement, windows: PageWindow[], scale: number, settings: PdfSettings): PrintPlan | undefined {
  const box = root.querySelector<HTMLElement>('.sheet-scroll');
  const viewport = root.querySelector<HTMLElement>('[data-keyflow-scroll-viewport]');
  const world = root.querySelector<HTMLElement>('[data-keyflow-scroll-world]');
  const streams = root.querySelector<HTMLElement>('.sheet-streams');
  if (!box || !viewport || !world || !streams) return undefined;
  const origin = world.getBoundingClientRect();
  const drawing = document.createElementNS(SVG_NS, 'svg');
  for (const line of streams.querySelectorAll<HTMLElement>(':scope > .sheet-stream-box')) appendBox(line, origin, drawing);
  baselineToAlphabetic(drawing);
  const sideways = viewport.dataset.keyflowScrollDirection === 'horizontal';
  // The viewport's content box, in the drawing's coordinates at scroll 0 and on the printable box.
  const view = viewport.getBoundingClientRect(), outer = box.getBoundingClientRect();
  const left = view.left + viewport.clientLeft - origin.left - viewport.scrollLeft;
  const top = view.top + viewport.clientTop - origin.top - viewport.scrollTop;
  const k = scale * PX_MM;
  const [x, y] = [settings.margins.left + (view.left + viewport.clientLeft - outer.left) * k, settings.margins.top + (view.top + viewport.clientTop - outer.top) * k];
  // A page ends where the next one starts: a line that moved on whole is not also cut off here.
  const pages = windows.map(({ start, end: last }, index) => {
    const end = Math.min(last, windows[index + 1]?.start ?? last);
    const [wx, wy] = sideways ? [left + start, top] : [left, top + start];
    const [width, height] = sideways ? [end - start, viewport.clientHeight] : [viewport.clientWidth, end - start];
    return { svg: windowSvg(drawing, wx, wy, width, height), x, y, width: width * k, height: height * k };
  });
  const background = getComputedStyle(root).backgroundColor;
  return { pages, background, title: streams.dataset.song ?? 'sheet' };
}

/** Draws the pages into an A4 PDF and starts its download. */
export async function exportPdf(plan: PrintPlan) {
  if (!plan.pages.length) throw new Error('There is no sheet to export.');
  const [{ jsPDF }] = await Promise.all([import('jspdf'), import('svg2pdf.js')]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  for (const [index, page] of plan.pages.entries()) {
    if (index) doc.addPage('a4', 'portrait');
    // The page takes the sheet's theme background, so colours read as they do on screen.
    const [r, g, b, a = 1] = (plan.background.match(/[\d.]+/g) ?? []).map(Number);
    if (a > 0 && Number.isFinite(b)) {
      doc.setFillColor(r, g, b);
      doc.rect(0, 0, A4.width, A4.height, 'F');
    }
    await doc.svg(page.svg, { x: page.x, y: page.y, width: page.width, height: page.height });
  }
  doc.save(`${plan.title}.pdf`);
}
