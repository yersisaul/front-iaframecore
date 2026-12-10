import { describe, expect, it } from 'vitest';
import { computeExpanderDimensions, shouldShowSlotActionDock } from './monitoreo-canvas.util';

describe('computeExpanderDimensions', () => {
  it('mantiene tamaño visual, borde y escala neta de contenido constantes al hacer zoom in y zoom out', () => {
    const zooms = [0.5, 1.0, 1.5, 2.5, 3.0];

    for (const z of zooms) {
      const dim = computeExpanderDimensions(true, z, 320, 200, 2, 2);

      // Tamaño en pantalla: width * z ≈ 38 px
      expect(dim.width * z).toBeCloseTo(38, 0);
      expect(dim.height * z).toBeCloseTo(38, 0);

      // Factor neto de icono/texto en pantalla: contentScale * z ≈ 1.0
      expect(dim.contentScale * z).toBeCloseTo(1, 2);

      // Borde y radio compensados en pantalla
      expect(dim.borderWidth * z).toBeCloseTo(1.5, 1);
      expect(dim.borderRadius * z).toBeCloseTo(10, 0);
      expect(dim.showVertLabel).toBe(true);
      expect(dim.showHorizLabel).toBe(true);
    }
  });

  it('oculta las etiquetas de texto y acota el grosor cuando el zoom out vuelve el track demasiado compacto', () => {
    const extremeOut = computeExpanderDimensions(true, 0.2, 240, 150, 1, 1);

    expect(extremeOut.width).toBeLessThanOrEqual(220);
    expect(extremeOut.contentScale).toBeCloseTo(extremeOut.width / 38, 2);
    expect(extremeOut.showVertLabel).toBe(false);
    expect(extremeOut.showHorizLabel).toBe(false);
  });

  it('devuelve valores base sin compensación cuando no está en modo lienzo', () => {
    const flat = computeExpanderDimensions(false, 2.5, 320, 200, 1, 1);

    expect(flat).toEqual({
      width: 38,
      height: 38,
      contentScale: 1,
      borderRadius: 10,
      borderWidth: 1.5,
      showVertLabel: true,
      showHorizLabel: true
    });
  });
});

describe('shouldShowSlotActionDock', () => {
  it('oculta la barra cuando zoom es menor a 0.65 aunque la celda sea grande', () => {
    expect(shouldShowSlotActionDock(true, 0.64, 420, 260, true)).toBe(false);
    expect(shouldShowSlotActionDock(true, 0.5, 420, 260, false)).toBe(false);
  });

  it('oculta la barra si el tamaño visible en pantalla es menor al mínimo necesario', () => {
    expect(shouldShowSlotActionDock(true, 0.8, 219, 150, true)).toBe(false);
    expect(shouldShowSlotActionDock(true, 0.8, 260, 124, true)).toBe(false);
    expect(shouldShowSlotActionDock(true, 0.8, 119, 150, false)).toBe(false);
    expect(shouldShowSlotActionDock(true, 0.8, 160, 134, false)).toBe(false);
  });

  it('muestra la barra con zoom suficiente y espacio adecuado o fuera de modo lienzo', () => {
    expect(shouldShowSlotActionDock(true, 0.65, 220, 125, true)).toBe(true);
    expect(shouldShowSlotActionDock(true, 0.75, 120, 135, false)).toBe(true);
    expect(shouldShowSlotActionDock(false, 0.4, 100, 80, true)).toBe(true);
  });
});

