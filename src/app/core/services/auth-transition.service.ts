import { Injectable, computed, signal } from '@angular/core';

export type AuthTransitionPhase = 'idle' | 'holding' | 'revealing';

export interface TransitionTransformParams {
  dx: number;
  dy: number;
  s0: number;
}

export interface TransitionTimingOptions {
  minHoldMs?: number;
  revealDurationMs?: number;
  maxHoldMs?: number;
  onComplete?: () => void;
}

export const DEFAULT_MIN_HOLD_MS = 450;
export const DEFAULT_REVEAL_DURATION_MS = 1250;
export const DEFAULT_MAX_HOLD_MS = 8000;

@Injectable({
  providedIn: 'root'
})
export class AuthTransitionService {
  /** Fase actual de la máquina de estados de transición post-login. */
  readonly phase = signal<AuthTransitionPhase>('idle');

  /** Indica si la transición visual del ojo de Azor está activa (`holding` o `revealing`). */
  readonly isZoomTransitioning = computed(() => this.phase() !== 'idle');

  /** Parámetros de transformación inicial calculados para coincidir al píxel con el logo del login. */
  readonly transformParams = signal<TransitionTransformParams>({ dx: 0, dy: 0, s0: 0.09 });

  /** Duración mínima de la fase de enfoque antes de abrir la máscara. */
  readonly minHoldMs = signal<number>(DEFAULT_MIN_HOLD_MS);

  /** Duración de la fase de apertura y desvanecimiento sobre el panel ya renderizado. */
  readonly revealDurationMs = signal<number>(DEFAULT_REVEAL_DURATION_MS);

  private startedAt = 0;
  private destinationReady = false;
  private onCompleteCallback: (() => void) | undefined;
  private minHoldTimer: ReturnType<typeof setTimeout> | null = null;
  private maxHoldTimer: ReturnType<typeof setTimeout> | null = null;
  private revealFallbackTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Inicia la transición en fase `'holding'` (enfoque sobre el backdrop opaco del login)
   * esperando la señal real de renderizado del panel destino (`notifyDestinationReady()`).
   */
  startEyeZoomTransition(
    params?: TransitionTransformParams,
    options?: TransitionTimingOptions
  ): void {
    this.clearTimers();

    if (params) {
      this.transformParams.set(params);
    }

    const minHold = Math.max(0, options?.minHoldMs ?? DEFAULT_MIN_HOLD_MS);
    const revealDuration = Math.max(100, options?.revealDurationMs ?? DEFAULT_REVEAL_DURATION_MS);
    const maxHold = Math.max(minHold, options?.maxHoldMs ?? DEFAULT_MAX_HOLD_MS);

    this.minHoldMs.set(minHold);
    this.revealDurationMs.set(revealDuration);
    this.onCompleteCallback = options?.onComplete;
    this.destinationReady = false;
    this.startedAt = Date.now();
    this.phase.set('holding');

    // Límite de seguridad en caso de que la ruta destino nunca notifique su primer pintado.
    this.maxHoldTimer = setTimeout(() => {
      this.maxHoldTimer = null;
      this.enterRevealPhase();
    }, maxHold);
  }

  /**
   * Notifica que la navegación finalizó y el componente destino ya pintó su primer frame.
   * Pasa a `'revealing'` respetando `minHoldMs` para evitar cortes bruscos si la caché estaba caliente.
   */
  notifyDestinationReady(): void {
    if (this.phase() !== 'holding' || this.destinationReady) {
      return;
    }
    this.destinationReady = true;

    const elapsed = Date.now() - this.startedAt;
    const remaining = Math.max(0, this.minHoldMs() - elapsed);

    if (remaining === 0) {
      this.enterRevealPhase();
    } else {
      this.minHoldTimer = setTimeout(() => {
        this.minHoldTimer = null;
        this.enterRevealPhase();
      }, remaining);
    }
  }

  /** Finaliza la transición tras completar la fase de apertura (`'revealing'`) y ejecuta `onComplete`. */
  completeTransition(): void {
    if (this.phase() === 'idle') {
      return;
    }
    const cb = this.onCompleteCallback;
    this.resetState();
    cb?.();
  }

  /** Cancela la transición en curso (p. ej. si la navegación fue rechazada) sin ejecutar `onComplete`. */
  cancelTransition(): void {
    if (this.phase() === 'idle') {
      return;
    }
    this.resetState();
  }

  private enterRevealPhase(): void {
    if (this.phase() !== 'holding') {
      return;
    }
    this.clearHoldTimers();
    this.phase.set('revealing');

    // Fallback por si la pestaña queda en segundo plano y requestAnimationFrame se detiene.
    this.revealFallbackTimer = setTimeout(() => {
      this.revealFallbackTimer = null;
      this.completeTransition();
    }, this.revealDurationMs() + 150);
  }

  private clearHoldTimers(): void {
    if (this.minHoldTimer !== null) {
      clearTimeout(this.minHoldTimer);
      this.minHoldTimer = null;
    }
    if (this.maxHoldTimer !== null) {
      clearTimeout(this.maxHoldTimer);
      this.maxHoldTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearHoldTimers();
    if (this.revealFallbackTimer !== null) {
      clearTimeout(this.revealFallbackTimer);
      this.revealFallbackTimer = null;
    }
  }

  private resetState(): void {
    this.clearTimers();
    this.destinationReady = false;
    this.onCompleteCallback = undefined;
    this.phase.set('idle');
  }
}
