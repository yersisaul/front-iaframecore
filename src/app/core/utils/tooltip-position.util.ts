export type TooltipPlacement = 'top' | 'bottom' | 'left' | 'right' | 'auto';
export type ResolvedTooltipPlacement = 'top' | 'bottom' | 'left' | 'right';

export interface TooltipRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface TooltipSize {
  width: number;
  height: number;
}

export interface TooltipPositionOptions {
  offsetPx?: number;
  viewportMarginPx?: number;
}

export interface ResolvedTooltipPosition {
  top: number;
  left: number;
  placement: ResolvedTooltipPlacement;
  arrowLeftPx: number | null;
  arrowTopPx: number | null;
}

export interface TooltipContentParts {
  text: string;
  hint: string;
}

const RANGE_SUFFIX_RE = /\s*\(min:\s*(.+?)\s*-\s*max:\s*(.+?)\)\.?$/i;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Calcula la posición fija del tooltip dentro del viewport con auto-flip y ajuste de flecha.
 */
export function computeTooltipPosition(
  targetRect: TooltipRect,
  tooltipSize: TooltipSize,
  viewport: TooltipSize,
  preferred: TooltipPlacement = 'auto',
  options: TooltipPositionOptions = {}
): ResolvedTooltipPosition {
  const gap = options.offsetPx ?? 10;
  const margin = options.viewportMarginPx ?? 10;

  const fitsTop = targetRect.top - gap - tooltipSize.height >= margin;
  const fitsBottom = targetRect.bottom + gap + tooltipSize.height <= viewport.height - margin;
  const fitsRight = targetRect.right + gap + tooltipSize.width <= viewport.width - margin;
  const fitsLeft = targetRect.left - gap - tooltipSize.width >= margin;

  let placement: ResolvedTooltipPlacement;
  if (preferred === 'top') {
    placement = fitsTop || !fitsBottom ? 'top' : 'bottom';
  } else if (preferred === 'bottom') {
    placement = fitsBottom || !fitsTop ? 'bottom' : 'top';
  } else if (preferred === 'right') {
    placement = fitsRight || !fitsLeft ? 'right' : 'left';
  } else if (preferred === 'left') {
    placement = fitsLeft || !fitsRight ? 'left' : 'right';
  } else {
    placement = fitsTop ? 'top' : (fitsBottom ? 'bottom' : (fitsRight ? 'right' : 'top'));
  }

  if (placement === 'top' || placement === 'bottom') {
    const rawLeft = targetRect.left + targetRect.width / 2 - tooltipSize.width / 2;
    const maxLeft = Math.max(margin, viewport.width - margin - tooltipSize.width);
    const left = clamp(rawLeft, margin, maxLeft);

    const rawTop =
      placement === 'top'
        ? targetRect.top - gap - tooltipSize.height
        : targetRect.bottom + gap;
    const maxTop = Math.max(margin, viewport.height - margin - tooltipSize.height);
    const top = clamp(rawTop, margin, maxTop);

    const centerX = targetRect.left + targetRect.width / 2;
    const arrowLeftPx = clamp(centerX - left - 5, 10, Math.max(10, tooltipSize.width - 20));
    return {
      top: Math.round(top),
      left: Math.round(left),
      placement,
      arrowLeftPx: Math.round(arrowLeftPx),
      arrowTopPx: null
    };
  }

  const rawTop = targetRect.top + targetRect.height / 2 - tooltipSize.height / 2;
  const maxTop = Math.max(margin, viewport.height - margin - tooltipSize.height);
  const top = clamp(rawTop, margin, maxTop);

  const rawLeft =
    placement === 'right'
      ? targetRect.right + gap
      : targetRect.left - gap - tooltipSize.width;
  const maxLeft = Math.max(margin, viewport.width - margin - tooltipSize.width);
  const left = clamp(rawLeft, margin, maxLeft);

  const centerY = targetRect.top + targetRect.height / 2;
  const arrowTopPx = clamp(centerY - top - 5, 10, Math.max(10, tooltipSize.height - 20));
  return {
    top: Math.round(top),
    left: Math.round(left),
    placement,
    arrowLeftPx: null,
    arrowTopPx: Math.round(arrowTopPx)
  };
}

/**
 * Separa opcionalmente el sufijo `(min: X - max: Y).` generado por `analyticParamHint`
 * hacia la línea secundaria `.app-tooltip-hint` cuando no se indicó `data-tooltip-hint`.
 */
export function splitTooltipContent(rawText: string, explicitHint?: string | null): TooltipContentParts {
  const cleanText = (rawText || '').trim();
  const cleanExplicitHint = (explicitHint || '').trim();
  if (!cleanText || cleanExplicitHint) {
    return { text: cleanText, hint: cleanExplicitHint };
  }

  const match = cleanText.match(RANGE_SUFFIX_RE);
  if (!match) {
    return { text: cleanText, hint: '' };
  }

  const body = cleanText.slice(0, match.index).trim();
  if (!body) {
    return { text: cleanText, hint: '' };
  }

  return {
    text: body,
    hint: `Rango: ${match[1].trim()} – ${match[2].trim()}`
  };
}

