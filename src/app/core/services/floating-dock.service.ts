import { DOCUMENT } from '@angular/common';
import { Injectable, computed, inject, signal } from '@angular/core';

/**
 * Medidas de la columna flotante de la esquina inferior derecha: la campana de alertas y, debajo, la ventana de la
 * regla en generación cuando está minimizada. Única fuente: el layout las publica como variables CSS
 * (`--dock-edge`, `--dock-gap`, `--alert-bell-size`, `--rule-pip-width`, `--rule-pip-height`) para la campana y la
 * ventana, y el PiP de monitoreo las usa para colocarse a su izquierda.
 */
export const FLOATING_DOCK_METRICS = {
  edgeRem: 1.5,
  gapRem: 0.75,
  alertBellPx: 48,
  rulePipWidthRem: 21.5,
  rulePipHeightRem: 4.25
} as const;

@Injectable({
  providedIn: 'root'
})
export class FloatingDockService {
  private readonly document = inject(DOCUMENT);
  private readonly rulePipDockedState = signal<boolean>(false);

  /** La regla en generación está minimizada como ventana flotante en la esquina inferior derecha. */
  readonly isRulePipDocked = this.rulePipDockedState.asReadonly();

  /** Distancia (px) desde el borde derecho de la página que ocupa la columna flotante, con su margen y separación. */
  readonly occupiedRightPx = computed(() => {
    const { edgeRem, gapRem, alertBellPx, rulePipWidthRem } = FLOATING_DOCK_METRICS;
    const remPx = parseFloat(getComputedStyle(this.document.documentElement).fontSize) || 16;
    const columnPx = this.isRulePipDocked() ? rulePipWidthRem * remPx : alertBellPx;
    return Math.round(edgeRem * remPx + columnPx + gapRem * remPx);
  });

  setRulePipDocked(docked: boolean): void {
    this.rulePipDockedState.set(docked);
  }
}
