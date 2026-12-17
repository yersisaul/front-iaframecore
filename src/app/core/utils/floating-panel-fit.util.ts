/**
 * Ajuste de paneles flotantes (menús de filtros, selectores, calendarios, popovers) al área visible.
 *
 * Cada panel se ancla por CSS a un lado de su botón (`left: 0` o `right: 0`). Cuando una barra de
 * filtros se parte en varias filas, ese lado deja de ser el correcto y el panel queda detrás del
 * sidebar o fuera de la pantalla. Aquí se mide cada panel al abrirse, y de nuevo al cambiar el
 * tamaño de la ventana, y se desplaza con la propiedad `translate`, que se suma al `transform` de
 * la animación de apertura sin reemplazarlo. El CSS sigue decidiendo el anclaje; esto solo corrige
 * el desborde.
 */

/** Paneles que se abren anclados a un botón. */
export const FLOATING_PANEL_SELECTOR = [
  '.filter-dropdown-menu',
  '.dropdown-menu.show',
  '.custom-calendar-popover',
  '.custom-time-popover',
  '.add-schedule-dropdown-menu',
  '.ptz-presets-popover',
  '.timeline-popover',
  '.timeline-cluster-popover'
].join(', ');

/** Separación mínima entre un panel y el borde del área visible. */
const EDGE_MARGIN_PX = 8;
/** Alto mínimo de un panel con scroll recortado por el borde inferior. */
const MIN_PANEL_HEIGHT_PX = 120;

export interface HorizontalBounds {
  left: number;
  right: number;
}

export interface HorizontalFit {
  /** Desplazamiento horizontal en px (negativo hacia la izquierda). */
  shiftX: number;
  /** Ancho máximo cuando el panel no cabe entero; null si cabe. */
  maxWidth: number | null;
}

/** Desplazamiento mínimo para que un panel quede dentro de `bounds`. */
export function fitHorizontally(left: number, width: number, bounds: HorizontalBounds): HorizontalFit {
  const available = bounds.right - bounds.left;
  if (width >= available) {
    return { shiftX: bounds.left - left, maxWidth: available };
  }
  if (left < bounds.left) {
    return { shiftX: bounds.left - left, maxWidth: null };
  }
  const overflowRight = left + width - bounds.right;
  return { shiftX: overflowRight > 0 ? -overflowRight : 0, maxWidth: null };
}

export interface FloatingPanelFitOptions {
  /** Área de contenido (a la derecha del sidebar). Los paneles fuera de ella usan la ventana. */
  boundary: HTMLElement;
}

/**
 * Mantiene dentro del área visible los paneles flotantes que se abran bajo `root`.
 * Devuelve la función que detiene el ajuste.
 */
export function keepFloatingPanelsInView(root: HTMLElement, options: FloatingPanelFitOptions): () => void {
  const doc = root.ownerDocument;
  const win = doc.defaultView as Window;
  /** Paneles a los que se les limitó el ancho o el alto (se restauran antes de volver a medir). */
  const sized = new WeakSet<HTMLElement>();
  let resizeFrame: number | null = null;

  const boundsFor = (panel: HTMLElement): HorizontalBounds => {
    const viewport = { left: EDGE_MARGIN_PX, right: doc.documentElement.clientWidth - EDGE_MARGIN_PX };
    if (!options.boundary.contains(panel)) return viewport;
    const area = options.boundary.getBoundingClientRect();
    return {
      left: Math.max(viewport.left, area.left + EDGE_MARGIN_PX),
      right: Math.min(viewport.right, area.right - EDGE_MARGIN_PX)
    };
  };

  const fit = (panel: HTMLElement): void => {
    panel.style.translate = '';
    if (sized.has(panel)) {
      panel.style.maxWidth = '';
      panel.style.maxHeight = '';
      sized.delete(panel);
    }
    const rect = panel.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return; // cerrado u oculto

    const { shiftX, maxWidth } = fitHorizontally(rect.left, rect.width, boundsFor(panel));
    if (maxWidth !== null) {
      panel.style.maxWidth = `${maxWidth}px`;
      sized.add(panel);
    }
    if (shiftX !== 0) {
      panel.style.translate = `${Math.round(shiftX)}px`;
    }

    // Por abajo solo se recortan los paneles con scroll propio; el resto (p. ej. el de fechas, con
    // calendarios dentro) se alcanza con el scroll de la página
    const bottomLimit = win.innerHeight - EDGE_MARGIN_PX;
    const overflowY = win.getComputedStyle(panel).overflowY;
    if (rect.bottom > bottomLimit && (overflowY === 'auto' || overflowY === 'scroll')) {
      panel.style.maxHeight = `${Math.max(MIN_PANEL_HEIGHT_PX, bottomLimit - rect.top)}px`;
      sized.add(panel);
    }
  };

  // En orden del documento: un panel contenedor se ajusta antes que los popovers que lleva dentro
  const fitAll = (): void => root.querySelectorAll<HTMLElement>(FLOATING_PANEL_SELECTOR).forEach(fit);

  const opensPanel = (record: MutationRecord): boolean => {
    if (record.type === 'attributes') {
      return (record.target as Element).matches(FLOATING_PANEL_SELECTOR);
    }
    return Array.from(record.addedNodes).some(node =>
      node.nodeType === Node.ELEMENT_NODE &&
      ((node as Element).matches(FLOATING_PANEL_SELECTOR) || (node as Element).querySelector(FLOATING_PANEL_SELECTOR) !== null));
  };

  const observer = new MutationObserver(records => {
    if (records.some(opensPanel)) fitAll();
  });
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });

  const onResize = (): void => {
    if (resizeFrame !== null) return;
    resizeFrame = win.requestAnimationFrame(() => {
      resizeFrame = null;
      fitAll();
    });
  };
  win.addEventListener('resize', onResize);

  return () => {
    observer.disconnect();
    win.removeEventListener('resize', onResize);
    if (resizeFrame !== null) win.cancelAnimationFrame(resizeFrame);
  };
}
