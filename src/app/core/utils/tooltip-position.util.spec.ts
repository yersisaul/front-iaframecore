import { describe, it, expect } from 'vitest';
import { computeTooltipPosition, splitTooltipContent, TooltipRect } from './tooltip-position.util';

function makeRect(top: number, left: number, width: number, height: number): TooltipRect {
  return {
    top,
    left,
    width,
    height,
    right: left + width,
    bottom: top + height
  };
}

describe('tooltip-position.util', () => {
  const viewport = { width: 1280, height: 800 };
  const tooltipSize = { width: 240, height: 60 };

  it('flips from top to bottom when target is near the top edge', () => {
    const pos = computeTooltipPosition(makeRect(8, 200, 100, 30), tooltipSize, viewport, 'auto');
    expect(pos.placement).toBe('bottom');
    expect(pos.top).toBe(48);
  });

  it('flips from bottom to top when preferred bottom does not fit near bottom edge', () => {
    const pos = computeTooltipPosition(makeRect(760, 200, 100, 30), tooltipSize, viewport, 'bottom');
    expect(pos.placement).toBe('top');
    expect(pos.top).toBe(690);
  });

  it('clamps horizontally near left and right edges while keeping arrow within rounded corners', () => {
    const leftPos = computeTooltipPosition(makeRect(200, 4, 40, 28), tooltipSize, viewport, 'top');
    expect(leftPos.left).toBe(10);
    expect(leftPos.arrowLeftPx).toBeGreaterThanOrEqual(10);

    const rightPos = computeTooltipPosition(makeRect(200, 1236, 40, 28), tooltipSize, viewport, 'top');
    expect(rightPos.left + tooltipSize.width).toBeLessThanOrEqual(1270);
    expect(rightPos.arrowLeftPx).toBeLessThanOrEqual(tooltipSize.width - 20);
  });

  it('flips left/right placements when horizontal space is insufficient', () => {
    const nearLeft = computeTooltipPosition(makeRect(300, 10, 80, 32), tooltipSize, viewport, 'left');
    expect(nearLeft.placement).toBe('right');
    expect(nearLeft.left).toBe(100);

    const nearRight = computeTooltipPosition(makeRect(300, 1180, 80, 32), tooltipSize, viewport, 'right');
    expect(nearRight.placement).toBe('left');
    expect(nearRight.left).toBe(930);
  });

  it('splits AA param range suffixes into secondary hint line unless explicit hint is given', () => {
    expect(
      splitTooltipContent('Representa el tiempo(s) de abandono del área (min: 30 - max: 600).')
    ).toEqual({
      text: 'Representa el tiempo(s) de abandono del área',
      hint: 'Rango: 30 – 600'
    });

    expect(splitTooltipContent('Longitud negativa (min: -180 - max: 180).')).toEqual({
      text: 'Longitud negativa',
      hint: 'Rango: -180 – 180'
    });

    expect(
      splitTooltipContent('Texto con (min: 1 - max: 10).', 'Atajo · Ctrl+Z')
    ).toEqual({
      text: 'Texto con (min: 1 - max: 10).',
      hint: 'Atajo · Ctrl+Z'
    });

    expect(splitTooltipContent('Recapturar imagen de la cámara')).toEqual({
      text: 'Recapturar imagen de la cámara',
      hint: ''
    });
  });
});

