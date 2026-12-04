/**
 * Page layout for PDF export, kept free of the DOM so it can be tested on its own.
 *
 * Lengths on the page are in millimetres; lengths on screen are CSS pixels (96 per inch).
 * A scale of 1 prints the sheet at its on-screen size.
 */

export const A4 = { width: 210, height: 297 } as const;
/** One CSS pixel in millimetres. */
export const PX_MM = 25.4 / 96;
/** Standard A4 margins: one inch (25.4 mm) on every side. */
export const DEFAULT_PDF_MARGIN = 25.4;
export const PDF_MARGIN_MIN = 0;
export const PDF_MARGIN_MAX = 80;
/** Scaling bounds, in percent of on-screen size. */
export const PDF_SCALE_MIN = 10;
export const PDF_SCALE_MAX = 400;

export type PdfSide = 'top' | 'right' | 'bottom' | 'left';
export type PdfMargins = Record<PdfSide, number>;
export const PDF_SIDES: readonly PdfSide[] = ['top', 'right', 'bottom', 'left'];

export interface PdfSettings {
  /** Requested scaling in percent of on-screen size; `null` means automatic. */
  scale: number | null;
  margins: PdfMargins;
}

export const DEFAULT_PDF_SETTINGS: PdfSettings = {
  scale: null,
  margins: { top: DEFAULT_PDF_MARGIN, right: DEFAULT_PDF_MARGIN, bottom: DEFAULT_PDF_MARGIN, left: DEFAULT_PDF_MARGIN },
};

export const clampPdfMargin = (value: number) =>
  Math.min(PDF_MARGIN_MAX, Math.max(PDF_MARGIN_MIN, Number.isFinite(value) ? value : DEFAULT_PDF_MARGIN));

export function isPdfSettings(value: unknown): value is PdfSettings {
  if (typeof value !== 'object' || value === null) return false;
  const { scale, margins } = value as PdfSettings;
  const scaleOk = scale === null || (typeof scale === 'number' && scale >= PDF_SCALE_MIN && scale <= PDF_SCALE_MAX);
  return scaleOk && typeof margins === 'object' && margins !== null
    && PDF_SIDES.every((side) => typeof margins[side] === 'number' && margins[side] >= PDF_MARGIN_MIN && margins[side] <= PDF_MARGIN_MAX);
}

/** The area inside the margins, in millimetres. */
export function printable(margins: PdfMargins) {
  return {
    width: Math.max(0, A4.width - margins.left - margins.right),
    height: Math.max(0, A4.height - margins.top - margins.bottom),
  };
}

/** A size on screen, in CSS pixels. */
export interface Size { width: number; height: number }

/**
 * The PDF is another paginated viewport: the paper inside its margins. It prints at `scale` (of
 * on-screen size), so it is `width` × `height` CSS px; the sheet lays out for that box as it does
 * for the screen, and the box's pages become the PDF's pages.
 *
 * Automatic scaling matches the paper to the sheet on screen across the way it scrolls: the
 * printable width shows what the view's width shows when the sheet scrolls down (`across` false),
 * the printable height what its height shows when it scrolls sideways. The other side is as long
 * as the paper allows, so streams run on along the page as far as it goes before folding.
 */
export function printViewport(screen: Size, across: boolean, settings: PdfSettings) {
  const area = printable(settings.margins);
  const [paper, view] = across ? [area.height, screen.height] : [area.width, screen.width];
  const auto = view > 0 && paper > 0 ? paper / (view * PX_MM) : 1;
  const scale = settings.scale === null ? auto : settings.scale / 100;
  return { scale, width: area.width / (scale * PX_MM), height: area.height / (scale * PX_MM) };
}
