import { GridSlot } from '../../../../core/services/monitoring-state.service';

export interface MinimapWorldBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
}

export interface PercentRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function computeUiCompensatedScale(isCanvasMode: boolean, zoom: number): number {
  if (!isCanvasMode || !zoom || zoom <= 0.01) return 1.0;
  if (zoom >= 1.0) {
    return Math.max(0.24, Math.min(1.0, 1 / Math.pow(zoom, 0.82)));
  }
  return Math.max(1.0, Math.min(1.85, 1 / Math.pow(zoom, 0.45)));
}

export function computeDockCompensatedScale(isCanvasMode: boolean, uiScale: number): number {
  return isCanvasMode ? Math.min(uiScale, 1.0) * 1.85 : 1.85;
}

export function computeBadgeCompensatedScale(isCanvasMode: boolean, uiScale: number): number {
  if (!isCanvasMode) return 1.18;
  const uiScaleAt150 = 1 / Math.pow(1.5, 0.82);
  return Math.min(uiScale, uiScaleAt150) * 1.65;
}

export function computeTimeCompensatedScale(isCanvasMode: boolean, uiScale: number): number {
  if (!isCanvasMode) return 1.0;
  const uiScaleAt75 = 1 / Math.pow(0.75, 0.45);
  return Math.min(uiScale, uiScaleAt75);
}

export function computeEmptySlotCompensatedScale(isCanvasMode: boolean, uiScale: number): number {
  return isCanvasMode ? Math.min(uiScale, 1.0) : 1.0;
}

export function computeCanvasLodMode(isCanvasMode: boolean, zoom: number): 'compact' | 'normal' | 'detailed' {
  if (!isCanvasMode) return 'normal';
  if (zoom < 0.45) return 'compact';
  if (zoom > 1.35) return 'detailed';
  return 'normal';
}

export function constrainCanvasPan(
  panX: number,
  panY: number,
  zoom: number,
  totalW: number,
  totalH: number,
  viewportW: number,
  viewportH: number
): { x: number; y: number } {
  const marginX = Math.max(40, viewportW * 0.12);
  const marginY = Math.max(30, viewportH * 0.12);
  const minX = viewportW - totalW * zoom - marginX;
  const maxX = marginX;
  const minY = viewportH - totalH * zoom - marginY;
  const maxY = marginY;

  const clampRange = (val: number, bound1: number, bound2: number): number => {
    const min = Math.min(bound1, bound2);
    const max = Math.max(bound1, bound2);
    return Math.max(min, Math.min(max, val));
  };

  return {
    x: clampRange(panX, minX, maxX),
    y: clampRange(panY, minY, maxY)
  };
}

export function computeFitCanvasTransform(
  totalW: number,
  totalH: number,
  viewportW: number,
  viewportH: number,
  padding = 0.94,
  minZoom = 0.05,
  maxZoom = 3.0
): { zoom: number; panX: number; panY: number } | null {
  if (totalW <= 0 || totalH <= 0 || viewportW <= 0 || viewportH <= 0) return null;
  const zoomToFitX = (viewportW * padding) / totalW;
  const zoomToFitY = (viewportH * padding) / totalH;
  const zoom = Math.max(minZoom, Math.min(maxZoom, zoomToFitX, zoomToFitY));
  return {
    zoom,
    panX: (viewportW - totalW * zoom) / 2,
    panY: (viewportH - totalH * zoom) / 2
  };
}

export function computeMinimapWorldBounds(
  layoutW: number,
  layoutH: number,
  viewportW: number,
  viewportH: number,
  zoom: number,
  panX: number,
  panY: number
): MinimapWorldBounds {
  const vpMinX = -panX / zoom;
  const vpMaxX = (viewportW - panX) / zoom;
  const vpMinY = -panY / zoom;
  const vpMaxY = (viewportH - panY) / zoom;

  const minXUnpadded = Math.min(0, vpMinX);
  const maxXUnpadded = Math.max(layoutW, vpMaxX);
  const minYUnpadded = Math.min(0, vpMinY);
  const maxYUnpadded = Math.max(layoutH, vpMaxY);

  const padX = Math.max(40, (maxXUnpadded - minXUnpadded) * 0.06);
  const padY = Math.max(40, (maxYUnpadded - minYUnpadded) * 0.06);

  const minX = minXUnpadded - padX;
  const maxX = maxXUnpadded + padX;
  const minY = minYUnpadded - padY;
  const maxY = maxYUnpadded + padY;

  return {
    minX,
    maxX,
    minY,
    maxY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY)
  };
}

export function computeMinimapSlotRect(
  slot: GridSlot,
  world: MinimapWorldBounds,
  cellW: number,
  cellH: number
): PercentRect {
  const slotX = 10 + (slot.col - 1) * (cellW + 12);
  const slotY = 10 + (slot.row - 1) * (cellH + 12);
  const slotW = slot.spanX * cellW + (slot.spanX - 1) * 12;
  const slotH = slot.spanY * cellH + (slot.spanY - 1) * 12;

  return {
    left: ((slotX - world.minX) / world.width) * 100,
    top: ((slotY - world.minY) / world.height) * 100,
    width: (slotW / world.width) * 100,
    height: (slotH / world.height) * 100
  };
}

export function computeMinimapViewportRect(
  world: MinimapWorldBounds,
  viewportW: number,
  viewportH: number,
  zoom: number,
  panX: number,
  panY: number
): PercentRect {
  const vpMinX = -panX / zoom;
  const vpMaxX = (viewportW - panX) / zoom;
  const vpMinY = -panY / zoom;
  const vpMaxY = (viewportH - panY) / zoom;

  return {
    left: Math.max(0, Math.min(100, ((vpMinX - world.minX) / world.width) * 100)),
    top: Math.max(0, Math.min(100, ((vpMinY - world.minY) / world.height) * 100)),
    width: Math.max(2, Math.min(100, ((vpMaxX - vpMinX) / world.width) * 100)),
    height: Math.max(2, Math.min(100, ((vpMaxY - vpMinY) / world.height) * 100))
  };
}

