import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PTZ_HOLD_THRESHOLD_MS,
  PtzControlKey,
  computeCursorAnchoredPosition,
  computePtzVector,
  createPtzKeyboardController,
  isPtzKeyAllowedForMode,
  mapKeyboardEventToPtzKey
} from './monitoreo-ptz.util';

describe('monitoreo-ptz.util', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('mapea WASD y ZX de forma insensible a mayúsculas', () => {
    expect(mapKeyboardEventToPtzKey({ code: 'KeyW', key: 'W' })).toBe('w');
    expect(mapKeyboardEventToPtzKey({ code: 'KeyA', key: 'a' })).toBe('a');
    expect(mapKeyboardEventToPtzKey({ code: 'KeyS', key: 'S' })).toBe('s');
    expect(mapKeyboardEventToPtzKey({ code: 'KeyD', key: 'd' })).toBe('d');
    expect(mapKeyboardEventToPtzKey({ code: 'KeyZ', key: 'Z' })).toBe('z');
    expect(mapKeyboardEventToPtzKey({ code: 'KeyX', key: 'x' })).toBe('x');
    expect(mapKeyboardEventToPtzKey({ code: 'KeyQ', key: 'q' })).toBeNull();
  });

  it('respeta los permisos de ptzMode (completa, solo_zoom, desactivado)', () => {
    expect(isPtzKeyAllowedForMode('w', 'completa')).toBe(true);
    expect(isPtzKeyAllowedForMode('w', 'auto')).toBe(true);
    expect(isPtzKeyAllowedForMode('w', 'solo_zoom')).toBe(false);
    expect(isPtzKeyAllowedForMode('z', 'solo_zoom')).toBe(true);
    expect(isPtzKeyAllowedForMode('x', 'solo_zoom')).toBe(true);
    expect(isPtzKeyAllowedForMode('z', 'desactivado')).toBe(false);
  });

  it('calcula vectores combinados (diagonales) y cancela teclas opuestas', () => {
    expect(computePtzVector(new Set<PtzControlKey>(['w', 'd']), 0.5)).toEqual({
      pan: 0.5,
      tilt: 0.5,
      zoom: 0
    });
    expect(computePtzVector(new Set<PtzControlKey>(['a', 'd', 'z']), 0.5)).toEqual({
      pan: 0,
      tilt: 0,
      zoom: 0.5
    });
    expect(computePtzVector(new Set<PtzControlKey>(['x']), 0.5)).toEqual({
      pan: 0,
      tilt: 0,
      zoom: -0.5
    });
  });

  it('envía modo "pulso" en toques cortos sin enviar ptz_stop', () => {
    const onMove = vi.fn();
    const onStop = vi.fn();
    const ctrl = createPtzKeyboardController({ onMove, onStop });

    expect(ctrl.handleKeyDown('cam-1', 'd', 'completa')).toBe(true);
    vi.advanceTimersByTime(PTZ_HOLD_THRESHOLD_MS - 30);
    expect(ctrl.handleKeyUp('d')).toBe(true);

    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith('cam-1', { pan: 0.5, tilt: 0, zoom: 0 }, 'pulso');
    expect(onStop).not.toHaveBeenCalled();
  });

  it('cambia a modo "continuo" al mantener presionado y envía ptz_stop al soltar', () => {
    const onMove = vi.fn();
    const onStop = vi.fn();
    const ctrl = createPtzKeyboardController({ onMove, onStop });

    ctrl.handleKeyDown('cam-1', 'w', 'completa');
    vi.advanceTimersByTime(PTZ_HOLD_THRESHOLD_MS);

    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenLastCalledWith('cam-1', { pan: 0, tilt: 0.5, zoom: 0 }, 'continuo');

    // Añadir D mientras W sigue presionado: diagonal en continuo
    ctrl.handleKeyDown('cam-1', 'd', 'completa');
    expect(onMove).toHaveBeenCalledTimes(2);
    expect(onMove).toHaveBeenLastCalledWith('cam-1', { pan: 0.5, tilt: 0.5, zoom: 0 }, 'continuo');

    // Soltar D: vuelve a solo W en continuo
    ctrl.handleKeyUp('d');
    expect(onMove).toHaveBeenCalledTimes(3);
    expect(onMove).toHaveBeenLastCalledWith('cam-1', { pan: 0, tilt: 0.5, zoom: 0 }, 'continuo');
    expect(onStop).not.toHaveBeenCalled();

    // Soltar W: detiene movimiento continuo
    ctrl.handleKeyUp('w');
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onStop).toHaveBeenCalledWith('cam-1');
  });

  it('detiene el movimiento continuo activo al invocar stopAndReset (blur / cambio de cámara)', () => {
    const onMove = vi.fn();
    const onStop = vi.fn();
    const activeSnapshots: PtzControlKey[][] = [];
    const ctrl = createPtzKeyboardController({
      onMove,
      onStop,
      onActiveKeysChange: (keys) => activeSnapshots.push(Array.from(keys))
    });

    ctrl.handleKeyDown('cam-1', 'z', 'solo_zoom');
    vi.advanceTimersByTime(PTZ_HOLD_THRESHOLD_MS);
    expect(onMove).toHaveBeenCalledWith('cam-1', { pan: 0, tilt: 0, zoom: 0.5 }, 'continuo');

    ctrl.stopAndReset();
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onStop).toHaveBeenCalledWith('cam-1');
    expect(ctrl.getActiveKeys().size).toBe(0);
    expect(activeSnapshots[activeSnapshots.length - 1]).toEqual([]);
  });

  it('posiciona el popover de presets pegado al cursor y voltea cuando está cerca de los bordes del lienzo', () => {
    expect(computeCursorAnchoredPosition({
      x: 300,
      y: 250,
      width: 256,
      height: 150,
      viewportWidth: 1280,
      viewportHeight: 800
    })).toEqual({
      left: 306,
      top: 256,
      transformOrigin: 'top left'
    });

    expect(computeCursorAnchoredPosition({
      x: 400,
      y: 740,
      width: 256,
      height: 140,
      viewportWidth: 1280,
      viewportHeight: 800
    })).toEqual({
      left: 406,
      top: 594,
      transformOrigin: 'bottom left'
    });

    expect(computeCursorAnchoredPosition({
      x: 760,
      y: 480,
      width: 256,
      height: 160,
      viewportWidth: 800,
      viewportHeight: 520
    })).toEqual({
      left: 760 - 256 - 6,
      top: 480 - 160 - 6,
      transformOrigin: 'bottom right'
    });
  });
});

