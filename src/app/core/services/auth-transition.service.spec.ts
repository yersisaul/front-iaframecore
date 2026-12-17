import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuthTransitionService,
  DEFAULT_MAX_HOLD_MS,
  DEFAULT_MIN_HOLD_MS,
  DEFAULT_REVEAL_DURATION_MS
} from './auth-transition.service';

describe('AuthTransitionService', () => {
  let service: AuthTransitionService;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [AuthTransitionService]
    });
    service = TestBed.inject(AuthTransitionService);
  });

  afterEach(() => {
    service.cancelTransition();
    vi.useRealTimers();
  });

  it('inicia en idle y respeta minHoldMs cuando el destino está listo rápido (caché caliente)', () => {
    const onComplete = vi.fn();
    expect(service.phase()).toBe('idle');
    expect(service.isZoomTransitioning()).toBe(false);

    service.startEyeZoomTransition({ dx: 0, dy: -40, s0: 0.1 }, { onComplete });

    expect(service.phase()).toBe('holding');
    expect(service.isZoomTransitioning()).toBe(true);

    // El destino carga rápido a los 100 ms -> sigue en holding hasta completar DEFAULT_MIN_HOLD_MS
    vi.advanceTimersByTime(100);
    service.notifyDestinationReady();
    expect(service.phase()).toBe('holding');

    vi.advanceTimersByTime(DEFAULT_MIN_HOLD_MS - 101);
    expect(service.phase()).toBe('holding');

    vi.advanceTimersByTime(1);
    expect(service.phase()).toBe('revealing');
    expect(onComplete).not.toHaveBeenCalled();

    service.completeTransition();
    expect(service.phase()).toBe('idle');
    expect(service.isZoomTransitioning()).toBe(false);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('espera en holding en caché fría hasta recibir notifyDestinationReady() y luego revela de inmediato', () => {
    service.startEyeZoomTransition({ dx: 0, dy: 0, s0: 0.12 });

    // Pasan 2000 ms (> minHoldMs) mientras el navegador descarga chunks lazy
    vi.advanceTimersByTime(2000);
    expect(service.phase()).toBe('holding');
    expect(service.isZoomTransitioning()).toBe(true);

    // Llega el primer frame del destino -> transición inmediata a revealing
    service.notifyDestinationReady();
    expect(service.phase()).toBe('revealing');

    // Si rAF no completa (pestaña en segundo plano), el fallback cierra la transición
    vi.advanceTimersByTime(DEFAULT_REVEAL_DURATION_MS + 150);
    expect(service.phase()).toBe('idle');
  });

  it('aplica el límite de seguridad maxHoldMs si el destino nunca notifica disponibilidad', () => {
    service.startEyeZoomTransition(undefined, { maxHoldMs: 3000, revealDurationMs: 1000 });
    expect(service.phase()).toBe('holding');

    vi.advanceTimersByTime(2999);
    expect(service.phase()).toBe('holding');

    vi.advanceTimersByTime(1);
    expect(service.phase()).toBe('revealing');

    vi.advanceTimersByTime(1150);
    expect(service.phase()).toBe('idle');
  });

  it('usa DEFAULT_MAX_HOLD_MS por defecto y cancelTransition vuelve a idle sin invocar onComplete', () => {
    const onComplete = vi.fn();
    service.startEyeZoomTransition(undefined, { onComplete });

    vi.advanceTimersByTime(DEFAULT_MAX_HOLD_MS - 100);
    expect(service.phase()).toBe('holding');

    service.cancelTransition();
    expect(service.phase()).toBe('idle');
    expect(service.isZoomTransitioning()).toBe(false);

    vi.advanceTimersByTime(5000);
    expect(onComplete).not.toHaveBeenCalled();
  });
});

