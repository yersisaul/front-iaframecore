export interface PointXY {
  x: number;
  y: number;
}

/** El punto (+) no aparece pegado a los vértices: se ignora ese tramo (fracción) en cada extremo de la arista. */
const VERTEX_MARGIN_T = 0.08;

export interface PolygonBBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

export function roundNormalizedCoord(value: number, decimals = 4): number {
  const clamped = clamp01(value);
  const factor = Math.pow(10, decimals);
  return Math.round(clamped * factor) / factor;
}

export function normalizeSvgPoint(
  svgX: number,
  svgY: number,
  width: number,
  height: number
): PointXY {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { x: 0, y: 0 };
  }
  return {
    x: roundNormalizedCoord(svgX / width),
    y: roundNormalizedCoord(svgY / height)
  };
}

export function denormalizeToSvgPoint(
  pt: PointXY,
  width: number,
  height: number
): PointXY {
  const w = Number.isFinite(width) && width > 0 ? width : 0;
  const h = Number.isFinite(height) && height > 0 ? height : 0;
  return {
    x: clamp01(pt?.x ?? 0) * w,
    y: clamp01(pt?.y ?? 0) * h
  };
}

export function distanceBetweenPoints(a: PointXY, b: PointXY): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

export function projectPointOntoSegment(
  p: PointXY,
  a: PointXY,
  b: PointXY
): { point: PointXY; distance: number; t: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0) {
    return { point: { x: a.x, y: a.y }, distance: distanceBetweenPoints(p, a), t: 0 };
  }
  const rawT = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const proj: PointXY = {
    x: a.x + t * dx,
    y: a.y + t * dy
  };
  return {
    point: proj,
    distance: distanceBetweenPoints(p, proj),
    t
  };
}

export function findNearestPolygonEdge(
  mousePx: PointXY,
  polygonsPx: PointXY[][],
  thresholdPx: number
): { shapeIndex: number; edgeIndex: number; splitPointPx: PointXY; distance: number } | null {
  let best: {
    shapeIndex: number;
    edgeIndex: number;
    splitPointPx: PointXY;
    distance: number;
  } | null = null;

  for (let sIdx = 0; sIdx < polygonsPx.length; sIdx++) {
    const pts = polygonsPx[sIdx];
    if (!pts || pts.length < 2) {
      continue;
    }
    const edgeCount = pts.length;
    for (let eIdx = 0; eIdx < edgeCount; eIdx++) {
      const a = pts[eIdx];
      const b = pts[(eIdx + 1) % edgeCount];
      const { point, distance, t } = projectPointOntoSegment(mousePx, a, b);
      if (t < VERTEX_MARGIN_T || t > 1 - VERTEX_MARGIN_T) {
        continue;
      }
      if (distance <= thresholdPx && (!best || distance < best.distance)) {
        best = {
          shapeIndex: sIdx,
          edgeIndex: eIdx,
          splitPointPx: point,
          distance
        };
      }
    }
  }

  return best;
}

export function distanceToOtherPolygonEdges(
  pointPx: PointXY,
  polygonPx: PointXY[],
  excludeEdgeIndex: number
): number {
  if (!polygonPx || polygonPx.length < 3) {
    return Infinity;
  }

  let minDist = Infinity;
  const edgeCount = polygonPx.length;
  for (let eIdx = 0; eIdx < edgeCount; eIdx++) {
    if (eIdx === excludeEdgeIndex) {
      continue;
    }
    const a = polygonPx[eIdx];
    const b = polygonPx[(eIdx + 1) % edgeCount];
    const { distance } = projectPointOntoSegment(pointPx, a, b);
    if (distance < minDist) {
      minDist = distance;
    }
  }
  return minDist;
}

/** Promedio de los puntos (centro de los vértices). */
export function averagePoint(points: PointXY[]): PointXY {
  if (points.length === 0) {
    return { x: 0, y: 0 };
  }
  const sum = points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
  return { x: sum.x / points.length, y: sum.y / points.length };
}

export function calculatePolygonCentroid(points: PointXY[]): PointXY {
  if (points.length < 3) {
    return averagePoint(points);
  }

  let twiceArea = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    const cross = p1.x * p2.y - p2.x * p1.y;
    twiceArea += cross;
    cx += (p1.x + p2.x) * cross;
    cy += (p1.y + p2.y) * cross;
  }

  if (Math.abs(twiceArea) < 1e-6) {
    const sum = points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
    return { x: sum.x / points.length, y: sum.y / points.length };
  }

  return {
    x: cx / (3 * twiceArea),
    y: cy / (3 * twiceArea)
  };
}

export function calculatePolygonBBox(points: PointXY[]): PolygonBBox {
  if (!points || points.length === 0) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY)
  };
}

export function calculatePolygonArea(points: PointXY[]): number {
  if (!points || points.length < 3) {
    return 0;
  }
  let twiceArea = 0;
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    twiceArea += p1.x * p2.y - p2.x * p1.y;
  }
  return Math.abs(twiceArea) / 2;
}

export function isPointInPolygon(
  point: PointXY,
  polygon: PointXY[],
  edgeTolerancePx = 1.5
): boolean {
  if (!polygon || polygon.length < 3) {
    return false;
  }

  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (projectPointOntoSegment(point, a, b).distance <= edgeTolerancePx) {
      return true;
    }
  }

  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersects =
      yi > point.y !== yj > point.y &&
      point.x < ((xj - xi) * (point.y - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

export function isNearFirstVertex(
  mousePx: PointXY,
  firstVertexPx: PointXY,
  thresholdPx: number
): boolean {
  return distanceBetweenPoints(mousePx, firstVertexPx) <= thresholdPx;
}

export function translatePolygonNormalized(
  points: PointXY[],
  dx: number,
  dy: number
): PointXY[] {
  if (!points || points.length === 0) {
    return [];
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of points) {
    const x = clamp01(pt.x);
    const y = clamp01(pt.y);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const safeDx = Math.max(-minX, Math.min(1 - maxX, Number.isFinite(dx) ? dx : 0));
  const safeDy = Math.max(-minY, Math.min(1 - maxY, Number.isFinite(dy) ? dy : 0));

  return points.map(pt => ({
    x: roundNormalizedCoord(clamp01(pt.x) + safeDx),
    y: roundNormalizedCoord(clamp01(pt.y) + safeDy)
  }));
}

/** Segmento entre A y B recortado `trim` px en cada extremo (para no tapar las insignias). */
export function trimSegment(
  a: PointXY,
  b: PointXY,
  trim: number
): { x1: number; y1: number; x2: number; y2: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= trim * 2) {
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  }
  const ux = dx / dist;
  const uy = dy / dist;
  return {
    x1: Math.round(a.x + ux * trim),
    y1: Math.round(a.y + uy * trim),
    x2: Math.round(b.x - ux * trim),
    y2: Math.round(b.y - uy * trim)
  };
}

/**
 * Posición de un badge de arista: en el punto medio, desplazado en perpendicular.
 * Con centroide, el desplazamiento apunta hacia el exterior del polígono.
 */
export function outwardEdgeBadgePosition(
  p1: PointXY,
  p2: PointXY,
  centroid: PointXY | null,
  offsetDist: number
): PointXY {
  const midX = (p1.x + p2.x) / 2;
  const midY = (p1.y + p2.y) / 2;
  let perpX = -(p2.y - p1.y);
  let perpY = p2.x - p1.x;
  if (centroid && perpX * (midX - centroid.x) + perpY * (midY - centroid.y) < 0) {
    perpX = -perpX;
    perpY = -perpY;
  }
  const perpLen = Math.hypot(perpX, perpY) || 1;
  return {
    x: Math.round(midX + (perpX / perpLen) * offsetDist),
    y: Math.round(midY + (perpY / perpLen) * offsetDist)
  };
}

/** Órbita del tooltip de coordenadas en dirección opuesta a las aristas conectadas al vértice arrastrado. */
export function computeDragTooltipOrbit(
  vertexSvg: PointXY,
  neighborSvgPoints: PointXY[],
  canvasWidth: number,
  canvasHeight: number
): { x: number; y: number; transX: number; transY: number } {
  let netLinesX = 0;
  let netLinesY = 0;

  for (const other of neighborSvgPoints) {
    const dx = other.x - vertexSvg.x;
    const dy = other.y - vertexSvg.y;
    const len = Math.hypot(dx, dy) || 1;
    netLinesX += dx / len;
    netLinesY += dy / len;
  }

  let orbitX = -netLinesX;
  let orbitY = -netLinesY;
  const lenOrbit = Math.hypot(orbitX, orbitY);
  if (lenOrbit < 0.1) {
    orbitX = 0;
    orbitY = -1;
  } else {
    orbitX /= lenOrbit;
    orbitY /= lenOrbit;
  }

  const gapDist = 26;
  let anchorX = Math.round(vertexSvg.x + orbitX * gapDist);
  let anchorY = Math.round(vertexSvg.y + orbitY * gapDist);
  const transX = Math.round((-50 + orbitX * 45) * 10) / 10;
  const transY = Math.round((-50 + orbitY * 45) * 10) / 10;

  const margin = 15;
  const canvasW = canvasWidth || 800;
  const canvasH = canvasHeight || 450;
  if (anchorX < margin || anchorX > canvasW - margin) {
    orbitX = -orbitX;
    anchorX = Math.round(vertexSvg.x + orbitX * gapDist);
  }
  if (anchorY < margin || anchorY > canvasH - margin) {
    orbitY = -orbitY;
    anchorY = Math.round(vertexSvg.y + orbitY * gapDist);
  }
  anchorX = Math.max(margin, Math.min(canvasW - margin, anchorX));
  anchorY = Math.max(margin, Math.min(canvasH - margin, anchorY));

  return { x: anchorX, y: anchorY, transX, transY };
}

export interface ZoneBadgeLayout {
  left: number;
  top: number;
  placement: 'center' | 'above' | 'below';
  maxWidth: number;
  isCompact: boolean;
  showType: boolean;
}

/** Posición de la micro-etiqueta de una zona cerrada dentro o junto al polígono en SVG. */
export function computeZoneBadgeLayout(
  ptsPx: PointXY[],
  canvasWidth: number,
  canvasHeight: number,
  showCompactType: boolean
): ZoneBadgeLayout {
  const w = canvasWidth || 800;
  const h = canvasHeight || 450;
  const bbox = calculatePolygonBBox(ptsPx);
  const centroid = calculatePolygonCentroid(ptsPx);

  const isCompact = bbox.width < 115 || bbox.height < 46;
  if (!isCompact) {
    return {
      left: Math.round(Math.max(54, Math.min(w - 54, centroid.x))),
      top: Math.round(Math.max(18, Math.min(h - 18, centroid.y))),
      placement: 'center',
      maxWidth: Math.max(96, Math.min(220, Math.round(bbox.width - 16))),
      isCompact: false,
      showType: true
    };
  }

  const anchorX = (bbox.minX + bbox.maxX) / 2;
  const left = Math.round(Math.max(56, Math.min(w - 56, anchorX)));
  const placeBelow = bbox.minY < 30;
  const top = Math.round(placeBelow ? Math.min(h - 24, bbox.maxY + 8) : Math.max(24, bbox.minY - 8));

  return {
    left,
    top,
    placement: placeBelow ? 'below' : 'above',
    maxWidth: 156,
    isCompact: true,
    showType: showCompactType
  };
}

