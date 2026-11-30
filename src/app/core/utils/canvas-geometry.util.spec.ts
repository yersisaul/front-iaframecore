import { describe, expect, it } from 'vitest';
import {
  calculatePolygonArea,
  calculatePolygonBBox,
  calculatePolygonCentroid,
  clamp01,
  denormalizeToSvgPoint,
  distanceToOtherPolygonEdges,
  findNearestPolygonEdge,
  isNearFirstVertex,
  isPointInPolygon,
  normalizeSvgPoint,
  projectPointOntoSegment,
  roundNormalizedCoord,
  translatePolygonNormalized
} from './canvas-geometry.util';

describe('canvas-geometry.util', () => {
  it('should clamp and round normalized coordinates strictly inside 0..1', () => {
    expect(clamp01(-0.25)).toBe(0);
    expect(clamp01(1.4)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
    expect(roundNormalizedCoord(0.123456)).toBe(0.1235);
    expect(roundNormalizedCoord(-2)).toBe(0);
    expect(roundNormalizedCoord(3)).toBe(1);
  });

  it('should normalize SVG pixel coordinates to 0..1 (4 decimals) and denormalize back', () => {
    const norm = normalizeSvgPoint(200, 225, 800, 450);
    expect(norm).toEqual({ x: 0.25, y: 0.5 });

    const svg = denormalizeToSvgPoint(norm, 1000, 500);
    expect(svg).toEqual({ x: 250, y: 250 });

    expect(normalizeSvgPoint(100, 100, 0, 450)).toEqual({ x: 0, y: 0 });
  });

  it('should project points onto segment and find nearest polygon edge within threshold', () => {
    const proj = projectPointOntoSegment({ x: 50, y: 20 }, { x: 0, y: 0 }, { x: 100, y: 0 });
    expect(proj.point).toEqual({ x: 50, y: 0 });
    expect(proj.distance).toBe(20);
    expect(proj.t).toBe(0.5);

    const polygons = [
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 }
      ]
    ];
    const hit = findNearestPolygonEdge({ x: 50, y: 5 }, polygons, 12);
    expect(hit).not.toBeNull();
    expect(hit!.shapeIndex).toBe(0);
    expect(hit!.edgeIndex).toBe(0);
    expect(hit!.splitPointPx).toEqual({ x: 50, y: 0 });

    // Muy cerca de un vértice (t < 0.08) no debe ofrecer split
    expect(findNearestPolygonEdge({ x: 2, y: 3 }, polygons, 12)).toBeNull();
    // Fuera de umbral tampoco
    expect(findNearestPolygonEdge({ x: 50, y: 30 }, polygons, 12)).toBeNull();
  });

  it('should calculate polygon centroid and detect magnetic close near first vertex', () => {
    const centroid = calculatePolygonCentroid([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ]);
    expect(centroid.x).toBeCloseTo(50, 4);
    expect(centroid.y).toBeCloseTo(50, 4);

    expect(isNearFirstVertex({ x: 105, y: 104 }, { x: 100, y: 100 }, 16)).toBe(true);
    expect(isNearFirstVertex({ x: 130, y: 100 }, { x: 100, y: 100 }, 16)).toBe(false);
  });

  it('should compute polygon bounding box and shoelace area accurately', () => {
    const rect = [
      { x: 10, y: 20 },
      { x: 110, y: 20 },
      { x: 110, y: 70 },
      { x: 10, y: 70 }
    ];
    expect(calculatePolygonBBox(rect)).toEqual({
      minX: 10,
      minY: 20,
      maxX: 110,
      maxY: 70,
      width: 100,
      height: 50
    });
    expect(calculatePolygonArea(rect)).toBe(5000);
    expect(calculatePolygonBBox([])).toEqual({
      minX: 0,
      minY: 0,
      maxX: 0,
      maxY: 0,
      width: 0,
      height: 0
    });
    expect(calculatePolygonArea([{ x: 0, y: 0 }, { x: 10, y: 0 }])).toBe(0);
  });

  it('should translate normalized polygons without deforming shape against 0..1 boundaries', () => {
    const triangle = [
      { x: 0.7, y: 0.2 },
      { x: 0.9, y: 0.2 },
      { x: 0.8, y: 0.4 }
    ];
    const moved = translatePolygonNormalized(triangle, 0.5, -0.5);
    expect(moved).toEqual([
      { x: 0.8, y: 0 },
      { x: 1, y: 0 },
      { x: 0.9, y: 0.2 }
    ]);
  });

  it('should compute distance from a candidate split point to other polygon edges (wide square vs acute wedge)', () => {
    const wideSquare = [
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 200 },
      { x: 100, y: 200 }
    ];
    expect(distanceToOtherPolygonEdges({ x: 150, y: 100 }, wideSquare, 0)).toBe(50);

    const acuteWedge = [
      { x: 100, y: 200 },
      { x: 100, y: 224 },
      { x: 460, y: 212 }
    ];
    // Punto medio sobre arista larga B->C (índice 1): (280, 218), muy próximo a la arista opuesta C->A
    const wedgeDist = distanceToOtherPolygonEdges({ x: 280, y: 218 }, acuteWedge, 1);
    expect(wedgeDist).toBeLessThan(22);
    expect(distanceToOtherPolygonEdges({ x: 10, y: 10 }, [{ x: 0, y: 0 }, { x: 20, y: 0 }], 0)).toBe(Infinity);
  });

  it('should test point-in-polygon membership for convex, edge, concave L-shape and concentric polygons', () => {
    const outerRect = [
      { x: 10, y: 10 },
      { x: 200, y: 10 },
      { x: 200, y: 200 },
      { x: 10, y: 200 }
    ];
    expect(isPointInPolygon({ x: 100, y: 100 }, outerRect)).toBe(true);
    expect(isPointInPolygon({ x: 5, y: 100 }, outerRect)).toBe(false);
    // Sobre borde dentro de edgeTolerancePx
    expect(isPointInPolygon({ x: 10, y: 100 }, outerRect)).toBe(true);
    expect(isPointInPolygon({ x: 11, y: 100 }, outerRect)).toBe(true);

    // Polígono cóncavo en forma de L
    const lShape = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 40 },
      { x: 40, y: 40 },
      { x: 40, y: 100 },
      { x: 0, y: 100 }
    ];
    expect(isPointInPolygon({ x: 20, y: 80 }, lShape)).toBe(true);
    expect(isPointInPolygon({ x: 80, y: 80 }, lShape)).toBe(false);

    // Polígonos concéntricos
    const innerRect = [
      { x: 50, y: 50 },
      { x: 120, y: 50 },
      { x: 120, y: 120 },
      { x: 50, y: 120 }
    ];
    expect(isPointInPolygon({ x: 80, y: 80 }, outerRect)).toBe(true);
    expect(isPointInPolygon({ x: 80, y: 80 }, innerRect)).toBe(true);
    expect(isPointInPolygon({ x: 20, y: 20 }, outerRect)).toBe(true);
    expect(isPointInPolygon({ x: 20, y: 20 }, innerRect)).toBe(false);

    // Degenerado (< 3 puntos)
    expect(isPointInPolygon({ x: 50, y: 50 }, [{ x: 0, y: 0 }, { x: 100, y: 100 }])).toBe(false);
  });
});

