export interface BadgeRowOverflowOptions {
  badgeSelector?: string;
  overflowSelector?: string;
  singularLabel?: string;
  pluralLabel?: string;
  safetyPx?: number;
}

export interface BadgeRowOverflowSyncOptions extends BadgeRowOverflowOptions {
  scrollContainerSelector?: string;
  rowSelector?: string;
}

export interface BadgeRowOverflowController {
  schedule(): void;
  sync(): void;
  destroy(): void;
}

/**
 * Mide el ancho disponible de una fila de badges y oculta los sobrantes al final,
 * mostrando un badge resumen (`+1 otro` / `+N otros`) con el detalle completo en `title`.
 */
export function fitBadgeOverflowRow(
  container: HTMLElement,
  options: BadgeRowOverflowOptions = {}
): void {
  const {
    badgeSelector = '.camera-analytic-badge:not(.camera-analytic-overflow)',
    overflowSelector = '.camera-analytic-overflow',
    singularLabel = 'otro',
    pluralLabel = 'otros',
    safetyPx = 4
  } = options;

  const containerWidth = Math.floor(container.getBoundingClientRect().width);
  const badges = Array.from(container.querySelectorAll<HTMLElement>(badgeSelector));
  const overflowEl = container.querySelector<HTMLElement>(overflowSelector);

  if (!overflowEl || containerWidth <= 0) {
    return;
  }

  for (const badge of badges) {
    badge.style.display = '';
  }
  overflowEl.style.display = 'none';

  if (badges.length <= 1) {
    return;
  }

  const computedStyle = typeof getComputedStyle === 'function' ? getComputedStyle(container) : null;
  const gap = Math.ceil(parseFloat(computedStyle?.columnGap || computedStyle?.gap || '6') || 6);

  const widths = badges.map(b => Math.ceil(b.getBoundingClientRect().width) || b.offsetWidth);
  const totalWidth = widths.reduce((sum, w, idx) => sum + w + (idx > 0 ? gap : 0), 0);

  if (totalWidth <= containerWidth - safetyPx) {
    return;
  }

  overflowEl.textContent = `+${badges.length - 1} ${pluralLabel}`;
  overflowEl.style.display = '';
  const overflowWidth = Math.ceil(overflowEl.getBoundingClientRect().width) || overflowEl.offsetWidth || 64;
  const available = containerWidth - overflowWidth - gap - safetyPx;

  let usedWidth = 0;
  let visibleCount = 0;

  for (let i = 0; i < badges.length; i++) {
    const nextCost = widths[i] + (visibleCount > 0 ? gap : 0);
    if (visibleCount === 0 || usedWidth + nextCost <= available) {
      badges[i].style.display = '';
      usedWidth += nextCost;
      visibleCount++;
    } else {
      for (let j = i; j < badges.length; j++) {
        badges[j].style.display = 'none';
      }
      break;
    }
  }

  const hiddenLabels = badges
    .slice(visibleCount)
    .map(b => (b.textContent || '').trim())
    .filter(Boolean);
  const hiddenCount = hiddenLabels.length;

  if (hiddenCount <= 0) {
    overflowEl.style.display = 'none';
    return;
  }

  overflowEl.textContent = `+${hiddenCount} ${hiddenCount === 1 ? singularLabel : pluralLabel}`;
  overflowEl.title = hiddenLabels.join(', ');
  overflowEl.style.display = '';
}

/**
 * Crea un sincronizador con `requestAnimationFrame` y `ResizeObserver` para mantener
 * alineados los badges con overflow dinámico dentro de modales o contenedores con scroll.
 */
export function createBadgeRowOverflowSync(
  rootEl: HTMLElement,
  options: BadgeRowOverflowSyncOptions = {}
): BadgeRowOverflowController {
  const {
    scrollContainerSelector = '.modal-body-content',
    rowSelector = '.camera-meta-details',
    ...rowOptions
  } = options;

  let resizeObserver: ResizeObserver | null = null;
  let observedContainer: HTMLElement | null = null;
  let rafId: number | null = null;

  const sync = (): void => {
    const scrollBody = rootEl.querySelector<HTMLElement>(scrollContainerSelector);

    if (typeof ResizeObserver !== 'undefined' && scrollBody && scrollBody !== observedContainer) {
      resizeObserver?.disconnect();
      resizeObserver = new ResizeObserver(() => schedule());
      resizeObserver.observe(scrollBody);
      observedContainer = scrollBody;
    }

    const rows = rootEl.querySelectorAll<HTMLElement>(rowSelector);
    rows.forEach(row => fitBadgeOverflowRow(row, rowOptions));
  };

  const schedule = (): void => {
    if (typeof requestAnimationFrame === 'undefined') {
      sync();
      return;
    }
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = requestAnimationFrame(() => {
      rafId = null;
      sync();
    });
  };

  const destroy = (): void => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    resizeObserver?.disconnect();
    resizeObserver = null;
    observedContainer = null;
  };

  return { schedule, sync, destroy };
}

