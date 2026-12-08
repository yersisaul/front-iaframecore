import { describe, expect, it } from 'vitest';
import { fitBadgeOverflowRow } from './badge-row-overflow.util';

function mockRectWidth(el: HTMLElement, width: number): void {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      width,
      height: 24,
      top: 0,
      left: 0,
      right: width,
      bottom: 24,
      x: 0,
      y: 0,
      toJSON: () => ({})
    })
  });
}

function buildRow(labels: string[], containerWidth: number, badgeWidths: number[], overflowWidth = 64): HTMLElement {
  const container = document.createElement('div');
  container.className = 'camera-meta-details';
  container.style.gap = '6px';
  mockRectWidth(container, containerWidth);

  labels.forEach((label, idx) => {
    const badge = document.createElement('span');
    badge.className = 'camera-analytic-badge';
    badge.textContent = label;
    mockRectWidth(badge, badgeWidths[idx] ?? 60);
    container.appendChild(badge);
  });

  const overflow = document.createElement('span');
  overflow.className = 'camera-analytic-badge camera-analytic-overflow';
  overflow.style.display = 'none';
  mockRectWidth(overflow, overflowWidth);
  container.appendChild(overflow);

  return container;
}

describe('fitBadgeOverflowRow', () => {
  it('mantiene todos los badges visibles y oculta el contador cuando caben en el contenedor', () => {
    const row = buildRow(['Facial', 'LPR', 'Intrusión'], 300, [60, 50, 75]);
    fitBadgeOverflowRow(row);

    const badges = Array.from(row.querySelectorAll<HTMLElement>('.camera-analytic-badge:not(.camera-analytic-overflow)'));
    const overflow = row.querySelector<HTMLElement>('.camera-analytic-overflow')!;

    expect(badges.every(b => b.style.display === '')).toBe(true);
    expect(overflow.style.display).toBe('none');
  });

  it('muestra "+1 otro" y el tooltip cuando exactamente un badge no cabe', () => {
    const row = buildRow(['Facial', 'LPR', 'Intrusión'], 210, [70, 55, 95], 60);
    fitBadgeOverflowRow(row);

    const badges = Array.from(row.querySelectorAll<HTMLElement>('.camera-analytic-badge:not(.camera-analytic-overflow)'));
    const overflow = row.querySelector<HTMLElement>('.camera-analytic-overflow')!;

    expect(badges[0].style.display).toBe('');
    expect(badges[1].style.display).toBe('');
    expect(badges[2].style.display).toBe('none');
    expect(overflow.style.display).toBe('');
    expect(overflow.textContent).toBe('+1 otro');
    expect(overflow.title).toBe('Intrusión');
  });

  it('muestra "+N otros" cuando dos o más badges no caben y mantiene al menos el primero visible', () => {
    const row = buildRow(['Aglomeración', 'Merodeo', 'Intrusión', 'Objeto'], 180, [110, 90, 90, 80], 65);
    fitBadgeOverflowRow(row);

    const badges = Array.from(row.querySelectorAll<HTMLElement>('.camera-analytic-badge:not(.camera-analytic-overflow)'));
    const overflow = row.querySelector<HTMLElement>('.camera-analytic-overflow')!;

    expect(badges[0].style.display).toBe('');
    expect(badges[1].style.display).toBe('none');
    expect(badges[2].style.display).toBe('none');
    expect(badges[3].style.display).toBe('none');
    expect(overflow.style.display).toBe('');
    expect(overflow.textContent).toBe('+3 otros');
    expect(overflow.title).toBe('Merodeo, Intrusión, Objeto');
  });

  it('no muestra el contador cuando solo hay un badge aunque sea ancho', () => {
    const row = buildRow(['Reconocimiento Facial'], 140, [160]);
    fitBadgeOverflowRow(row);

    const badges = Array.from(row.querySelectorAll<HTMLElement>('.camera-analytic-badge:not(.camera-analytic-overflow)'));
    const overflow = row.querySelector<HTMLElement>('.camera-analytic-overflow')!;

    expect(badges[0].style.display).toBe('');
    expect(overflow.style.display).toBe('none');
  });
});

