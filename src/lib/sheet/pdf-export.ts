/**
 * PDF export of the sheet as drawn on screen: same text size, same line width (the lines
 * wrap where they wrap on screen), same theme colours. Each stream line is copied into one
 * standalone SVG, with every computed style written onto its elements, and drawn as vectors
 * with jsPDF + svg2pdf.js (loaded only when exporting).
 */
import { css_color_to_rgb } from '@legitminh/keyflow';
import { A4, PX_MM, layoutPdf, printable, sliceLine, transposedScale, unfoldedScale, type LineSize, type PdfLayout, type PdfSettings } from './pdf-layout';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Screen-only layers: hit areas, the playback/metronome pointer, measure pickers. */
const SKIP = '.measure-hit, .playhead, .pick-layer';
const STYLES = [
  'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'opacity', 'font-size', 'font-style', 'font-weight', 'text-anchor', 'dominant-baseline', 'visibility',
] as const;

export interface SheetLine extends LineSize {
  svg: SVGSVGElement;
  /** Where measures start along the stream (px: down it, transposed, or across it), so pieces break at barlines. */
  cuts?: number[];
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

/** One stream line (a `.sheet-stream-box`) as a standalone SVG in CSS pixels. */
function lineSvg(box: HTMLElement, transposed = false, cut = false): SheetLine {
  const origin = box.getBoundingClientRect();
  const out = document.createElementNS(SVG_NS, 'svg');
  let width = 0;
  const parts = [...box.querySelectorAll('svg')].filter((svg) => !svg.parentElement?.closest('svg'));
  for (const part of parts) {
    const r = part.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const clone = part.cloneNode(true) as SVGSVGElement;
    if (cut) tagExtents(part, clone, origin);
    // Drop screen-only layers before inlining, which strips the classes that find them.
    const skipped = clone.querySelectorAll(SKIP);
    inlineStyles(part, clone);
    skipped.forEach((element) => element.remove());
    clone.setAttribute('x', String(r.left - origin.left));
    clone.setAttribute('y', String(r.top - origin.top));
    clone.setAttribute('width', String(r.width));
    clone.setAttribute('height', String(r.height));
    clone.setAttribute('overflow', 'visible');
    resolvePercents(clone, r.width, r.height);
    baselineToAlphabetic(clone);
    out.append(clone);
    width = Math.max(width, r.right - origin.left);
  }
  // The thick bar between the left and right streams is a CSS border on the hands box.
  for (const hands of box.querySelectorAll<HTMLElement>('.sheet-hands')) {
    const r = hands.getBoundingClientRect();
    const style = getComputedStyle(hands);
    const top = parseFloat(style.borderTopWidth);
    const bottom = parseFloat(style.borderBottomWidth);
    if (top) out.append(rect(r.left - origin.left, r.top - origin.top, r.width, top, style.borderTopColor));
    if (bottom) out.append(rect(r.left - origin.left, r.bottom - origin.top - bottom, r.width, bottom, style.borderBottomColor));
    // Transposed, the bar runs down the origin side of the hands.
    const left = parseFloat(style.borderLeftWidth);
    const right = parseFloat(style.borderRightWidth);
    if (left) out.append(rect(r.left - origin.left, r.top - origin.top, left, r.height, style.borderLeftColor));
    if (right) out.append(rect(r.right - origin.left - right, r.top - origin.top, right, r.height, style.borderRightColor));
    width = Math.max(width, r.right - origin.left);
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
    out.append(text);
  }
  baselineToAlphabetic(out);
  const height = origin.height;
  out.setAttribute('xmlns', SVG_NS);
  out.setAttribute('width', String(width));
  out.setAttribute('height', String(height));
  out.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const first = box.querySelector('.sheet-stream');
  const cuts = !first ? [] : [...first.querySelectorAll('.sheet-measure')].map((measure) => {
    const r = measure.getBoundingClientRect();
    return transposed ? r.top - origin.top : r.left - origin.left;
  });
  return { svg: out, width, height, cuts };
}

let clipId = 0;
/** The piece [from, to) of a line, down it (transposed) or across it, as its own SVG clipped to that window. */
function sliceSvg(line: SheetLine, from: number, to: number, down: boolean): SheetLine {
  const [x, y] = down ? [0, from] : [from, 0];
  const [width, height] = down ? [line.width, to - from] : [to - from, line.height];
  const out = document.createElementNS(SVG_NS, 'svg');
  for (const [name, value] of Object.entries({ xmlns: SVG_NS, width, height, viewBox: `${x} ${y} ${width} ${height}` })) {
    out.setAttribute(name, String(value));
  }
  const id = `sheet-piece-${++clipId}`;
  const clip = document.createElementNS(SVG_NS, 'clipPath');
  clip.setAttribute('id', id);
  clip.append(rect(x, y, width, height, 'black'));
  const defs = document.createElementNS(SVG_NS, 'defs');
  defs.append(clip);
  const group = document.createElementNS(SVG_NS, 'g');
  group.setAttribute('clip-path', `url(#${id})`);
  for (const child of line.svg.childNodes) group.append(child.cloneNode(true));
  // Keep only what reaches this piece (a page drawing the whole song would be huge).
  const [near, far] = down ? ['data-top', 'data-bottom'] : ['data-left', 'data-right'];
  for (const shape of group.querySelectorAll(`[${near}]`)) {
    if (Number(shape.getAttribute(far)) < from - 1 || Number(shape.getAttribute(near)) > to + 1) shape.remove();
  }
  out.append(defs, group);
  return { svg: out, width, height };
}

/**
 * The lines to print. Folded, the sheet's own lines (transposed: columns, placed left to right).
 * Unfolded, the sheet is one long line: it is cut at barlines into pieces as long as the page
 * allows (transposed: page-tall pieces; otherwise page-wide lines stacked down the page), at the
 * scale its other side allows.
 */
function printLines(sheet: NonNullable<ReturnType<typeof readSheet>>, settings: PdfSettings): SheetLine[] {
  const area = printable(settings.margins);
  if (sheet.fold && sheet.transposed) {
    // Folded columns print at the scale the widest allows; a column longer than the page (one
    // measure longer than the view) is cut into page-tall pieces, which go on as more columns.
    const scale = transposedScale(Math.max(0, ...sheet.lines.map((line) => line.width)), settings);
    const room = area.height / (scale * PX_MM);
    return sheet.lines.flatMap((line) => (line.height <= room ? [line]
      : sliceLine(line.height, line.cuts ?? [], room).map(([from, to]) => sliceSvg(line, from, to, true))));
  }
  if (sheet.fold) return sheet.lines;
  return sheet.lines.flatMap((line) => {
    const down = sheet.transposed;
    const room = down ? area.height / (transposedScale(line.width, settings) * PX_MM) : area.width / (unfoldedScale(line.height, settings) * PX_MM);
    return sliceLine(down ? line.height : line.width, line.cuts ?? [], room).map(([from, to]) => sliceSvg(line, from, to, down));
  });
}

/** Reads the rendered sheet: its stream lines, the gap between them, and the page colour. */
export function readSheet(root: ParentNode = document) {
  const streams = root.querySelector<HTMLElement>('.sheet-streams');
  if (!streams) return undefined;
  const transposed = streams.dataset.transposed === 'true';
  const fold = streams.dataset.fold !== 'false';
  const lines = [...streams.querySelectorAll<HTMLElement>(':scope > .sheet-stream-box')].map((box) => lineSvg(box, transposed, !fold || transposed));
  const gap = parseFloat(getComputedStyle(streams).rowGap) || 0;
  const screen = streams.closest('.sheet-screen') ?? streams;
  const background = getComputedStyle(screen).backgroundColor;
  return { lines, gap, background, title: streams.dataset.song ?? 'sheet', transposed, fold };
}

/** Measures the rendered sheet and lays it out on pages, without drawing anything. */
export function previewPdf(settings: PdfSettings): PdfLayout | undefined {
  const sheet = readSheet();
  return sheet && layoutPdf(printLines(sheet, settings), sheet.gap, settings, sheet.transposed && sheet.fold);
}

/** Builds the PDF of the rendered sheet and starts its download. */
export async function exportPdf(settings: PdfSettings) {
  const sheet = readSheet();
  if (!sheet?.lines.length) throw new Error('There is no sheet to export.');
  const lines = printLines(sheet, settings);
  const layout = layoutPdf(lines, sheet.gap, settings, sheet.transposed && sheet.fold);
  const [{ jsPDF }] = await Promise.all([import('jspdf'), import('svg2pdf.js')]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  for (const [index, page] of layout.pages.entries()) {
    if (index) doc.addPage('a4', 'portrait');
    // The page takes the sheet's theme background, so colours read as they do on screen.
    const [r, g, b, a = 1] = (sheet.background.match(/[\d.]+/g) ?? []).map(Number);
    if (a > 0 && Number.isFinite(b)) {
      doc.setFillColor(r, g, b);
      doc.rect(0, 0, A4.width, A4.height, 'F');
    }
    for (const placed of page) {
      await doc.svg(lines[placed.line].svg, { x: placed.x, y: placed.y, width: placed.width, height: placed.height });
    }
  }
  doc.save(`${sheet.title}.pdf`);
  return layout;
}
