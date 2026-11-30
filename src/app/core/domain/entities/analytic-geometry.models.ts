import { type PointXY } from '../../utils/canvas-geometry.util';

/** Valores por defecto de la geometría de la analítica (lienzo, drawer y formulario de parámetros). */
export const ANALYTIC_GEOMETRY_DEFAULTS = {
  /** Escala del área exterior (outer_area) respecto del área dibujada. */
  scaleFactor: 1.2,
  /** Ancho en píxeles de la franja de análisis (analysis_zone) de una línea de cruce. */
  zoneWidthPx: 40,
  /** Distancias reales en metros del cuadrilátero de velocidad: anchos A-B / C-D y largos B-C / D-A. */
  speedDistAbM: 14,
  speedDistBcM: 60
} as const;

/** Figura que dibuja la analítica: áreas (polígono o cuadrilátero de velocidad) o líneas de cruce. */
export type AnalyticGeometryType = 'polygon' | 'speed_quad' | 'line';

/** Sentido de cruce de una línea (`str_direction`). */
export type LineDirection = 'Bidireccional' | 'De A a B' | 'De B a A';

/** Punto en píxeles reales de la imagen (formato en que se guarda la geometría de la analítica). */
export type PixelPoint = PointXY;

/** Resolución de la imagen: los puntos calculados se recortan a ella. */
export interface ImageBounds {
  width: number;
  height: number;
}

function toPixel(x: number, y: number, bounds?: ImageBounds): PixelPoint {
  const px = Math.round(x);
  const py = Math.round(y);
  return bounds
    ? { x: Math.max(0, Math.min(bounds.width, px)), y: Math.max(0, Math.min(bounds.height, py)) }
    : { x: px, y: py };
}

/** outer_area: el polígono escalado desde el promedio de sus vértices por el factor de escala. */
export function calculateOuterArea(points: PixelPoint[], scale: number, bounds: ImageBounds): PixelPoint[] {
  if (points.length < 3) return points;
  const factor = Number(scale) > 0 ? Number(scale) : ANALYTIC_GEOMETRY_DEFAULTS.scaleFactor;
  if (Math.abs(factor - 1) < 0.001) return points.map(p => ({ x: p.x, y: p.y }));
  const cx = points.reduce((acc, p) => acc + p.x, 0) / points.length;
  const cy = points.reduce((acc, p) => acc + p.y, 0) / points.length;
  return points.map(p => toPixel(cx + factor * (p.x - cx), cy + factor * (p.y - cy), bounds));
}

/** analysis_zone: franja alrededor de la línea, `halfWidth` píxeles a cada lado (sin `bounds` no se recorta). */
export function calculateAnalysisZone(
  p1: PixelPoint,
  p2: PixelPoint,
  halfWidth: number,
  bounds?: ImageBounds
): PixelPoint[] {
  const vx = p2.x - p1.x;
  const vy = p2.y - p1.y;
  const len = Math.hypot(vx, vy);
  if (len === 0) return [p1, p1, p2, p2];
  const hw = halfWidth > 0 ? halfWidth : ANALYTIC_GEOMETRY_DEFAULTS.zoneWidthPx / 2;
  const ox = (-vy / len) * hw;
  const oy = (vx / len) * hw;
  return [
    toPixel(p1.x - ox, p1.y - oy, bounds),
    toPixel(p1.x + ox, p1.y + oy, bounds),
    toPixel(p2.x + ox, p2.y + oy, bounds),
    toPixel(p2.x - ox, p2.y - oy, bounds)
  ];
}

/** Puntos A y B: a `offset` píxeles a cada lado del punto medio de la línea, en perpendicular. */
export function calculateDirectionPoints(
  p1: PixelPoint,
  p2: PixelPoint,
  offset: number,
  bounds: ImageBounds
): [PixelPoint, PixelPoint] {
  const mx = (p1.x + p2.x) / 2;
  const my = (p1.y + p2.y) / 2;
  const vx = p2.x - p1.x;
  const vy = p2.y - p1.y;
  const len = Math.hypot(vx, vy);
  if (len === 0) {
    return [toPixel(mx, my, bounds), toPixel(mx, my, bounds)];
  }
  const nx = (-vy / len) * offset;
  const ny = (vx / len) * offset;
  return [toPixel(mx + nx, my + ny, bounds), toPixel(mx - nx, my - ny, bounds)];
}

/** Puntos A/B que se guardan con cada línea: a esta distancia (px) del punto medio. */
const SAVED_DIRECTION_POINTS_OFFSET_PX = 15;

export interface AnalyticPolygonGeometry {
  label: string;
  original_area: PixelPoint[];
  outer_area: PixelPoint[];
  world_points_to_speed?: PixelPoint[];
}

export interface AnalyticLineGeometry {
  camera_id: string;
  label: string;
  str_direction: LineDirection;
  extreme_points: PixelPoint[];
  direction_points: PixelPoint[];
  analysis_zone: PixelPoint[];
}

/** Geometría de la analítica con el formato que guarda el backend (`geometric_objects`). */
export interface AnalyticGeometryPayload {
  canvas_resolution: ImageBounds;
  polygons: AnalyticPolygonGeometry[];
  lines: AnalyticLineGeometry[];
}

export interface AnalyticGeometryOptions {
  geometryType: AnalyticGeometryType;
  bounds: ImageBounds;
  scaleFactor: number;
  zoneWidthPx: number;
  speedDistAbM: number;
  speedDistBcM: number;
  cameraId: string;
  direction: LineDirection;
}

/** Arma `geometric_objects` a partir de las figuras en píxeles: áreas con outer_area o líneas con su franja y sentido. */
export function buildAnalyticGeometryPayload(shapes: PixelPoint[][], options: AnalyticGeometryOptions): AnalyticGeometryPayload {
  const { bounds } = options;
  const clampPt = (p: PixelPoint) => toPixel(p.x, p.y, bounds);
  const payload: AnalyticGeometryPayload = { canvas_resolution: { ...bounds }, polygons: [], lines: [] };

  if (options.geometryType === 'line') {
    const halfWidth = (options.zoneWidthPx > 0 ? options.zoneWidthPx : ANALYTIC_GEOMETRY_DEFAULTS.zoneWidthPx) / 2;
    payload.lines = shapes.map((points, idx) => {
      const p1 = points[0] ?? { x: 0, y: 0 };
      const p2 = points[1] ?? p1;
      return {
        camera_id: options.cameraId,
        label: `Linea${idx}`,
        str_direction: options.direction,
        extreme_points: points.map(clampPt),
        direction_points: calculateDirectionPoints(p1, p2, SAVED_DIRECTION_POINTS_OFFSET_PX, bounds),
        analysis_zone: calculateAnalysisZone(p1, p2, halfWidth, bounds)
      };
    });
    return payload;
  }

  payload.polygons = shapes.map((points, idx) => {
    const originalArea = points.map(clampPt);
    const polygon: AnalyticPolygonGeometry = {
      label: `Polygon${idx}`,
      original_area: originalArea,
      outer_area: calculateOuterArea(originalArea, options.scaleFactor, bounds)
    };
    if (options.geometryType === 'speed_quad') {
      polygon.world_points_to_speed = calculateWorldPointsToSpeed(options.speedDistAbM, options.speedDistBcM);
    }
    return polygon;
  });
  return payload;
}

/** Resoluciones de referencia para trazados antiguos guardados sin `canvas_resolution`. */
const LEGACY_REFERENCE_RESOLUTIONS: ImageBounds[] = [
  { width: 1000, height: 1000 },
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 }
];

/** Tolerancia para reconocer coordenadas ya normalizadas 0..1. */
const NORMALIZED_COORD_TOLERANCE = 1.05;

function readRawPoints(raw: unknown): PixelPoint[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(pt => {
    if (Array.isArray(pt) && pt.length >= 2) return { x: Number(pt[0]), y: Number(pt[1]) };
    if (pt && typeof pt === 'object' && 'x' in pt && 'y' in pt) return { x: Number(pt.x), y: Number(pt.y) };
    return { x: 0, y: 0 };
  });
}

/**
 * Lleva los puntos guardados a píxeles de la imagen actual: normalizados 0..1, guardados con otra resolución
 * conocida, trazados antiguos fuera de la imagen (resolución de referencia) o coordenadas nativas.
 */
function scaleSavedPoints(
  raw: PixelPoint[],
  bounds: ImageBounds,
  saved: ImageBounds | null,
  resolutionKnown: boolean
): PixelPoint[] {
  if (raw.length === 0) return [];
  const scale = (from: ImageBounds) => raw.map(p => toPixel((p.x / from.width) * bounds.width, (p.y / from.height) * bounds.height, bounds));

  const isNormalized = raw.every(
    p => p.x >= 0 && p.y >= 0 && p.x <= NORMALIZED_COORD_TOLERANCE && p.y <= NORMALIZED_COORD_TOLERANCE
  );
  if (isNormalized) {
    return scale({ width: 1, height: 1 });
  }
  if (saved && resolutionKnown && (saved.width !== bounds.width || saved.height !== bounds.height)) {
    return scale(saved);
  }
  const maxX = Math.max(...raw.map(p => p.x));
  const maxY = Math.max(...raw.map(p => p.y));
  if (maxX > bounds.width || maxY > bounds.height) {
    const [square, hd, fullHd] = LEGACY_REFERENCE_RESOLUTIONS;
    const reference =
      maxX > hd.width || maxY > hd.height ? fullHd : maxX > square.width || maxY > square.height ? hd : square;
    return scale(reference);
  }
  return raw.map(p => toPixel(p.x, p.y, bounds));
}

/** Figura leída de la geometría guardada. */
export interface ParsedAnalyticShape {
  points: PixelPoint[];
  isClosed: boolean;
}

/**
 * Lee la geometría guardada (formato actual y nombres heredados: poligonos, areas, lineas, puntos…) en píxeles de la
 * imagen actual. `null` si no trae figuras.
 */
export function parseAnalyticGeometry(
  data: Record<string, any>,
  bounds: ImageBounds,
  resolutionKnown: boolean
): ParsedAnalyticShape[] | null {
  const savedResolution = data['canvas_resolution'] || data['resolution'] || data['image_resolution'] || data['imageResolution'];
  const saved =
    Number(savedResolution?.width) > 0 && Number(savedResolution?.height) > 0
      ? { width: Number(savedResolution.width), height: Number(savedResolution.height) }
      : null;
  const parse = (raw: unknown) => scaleSavedPoints(readRawPoints(raw), bounds, saved, resolutionKnown);

  const polygons = data['polygons'] || data['poligonos'] || data['speed_quads'] || data['areas'];
  const lines = data['lines'] || data['lineas'];
  const points = data['points'] || data['puntos'];

  if (Array.isArray(polygons) && polygons.length > 0) {
    return polygons.map((p: any) => ({
      points: parse(p.original_area || p.outer_area || p.points || []),
      isClosed: p.isClosed ?? true
    }));
  }
  if (Array.isArray(lines) && lines.length > 0) {
    return lines.map((l: any) => {
      const pts = parse(l.extreme_points || l.points || l.analysis_zone || []);
      return { points: pts, isClosed: pts.length >= 2 };
    });
  }
  if (Array.isArray(points) && points.length > 0) {
    return [{ points: parse(points), isClosed: data['isClosed'] ?? true }];
  }
  return null;
}

/** world_points_to_speed: el cuadrilátero de velocidad en metros reales (A-B de ancho, B-C de largo). */
export function calculateWorldPointsToSpeed(distAB: number, distBC: number): PixelPoint[] {
  const ab = distAB > 0 ? distAB : ANALYTIC_GEOMETRY_DEFAULTS.speedDistAbM;
  const bc = distBC > 0 ? distBC : ANALYTIC_GEOMETRY_DEFAULTS.speedDistBcM;
  return [
    { x: 0, y: 0 },
    { x: ab, y: 0 },
    { x: ab, y: bc },
    { x: 0, y: bc }
  ];
}

