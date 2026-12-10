import { PtzMode } from '../../../../core/domain/entities/camera.models';
import {
  PTZ_DEFAULT_SPEED,
  PtzAxes,
  PtzMoveMode,
  clampPtzAxis
} from '../../../../core/domain/entities/ptz.models';

export type PtzControlKey = 'w' | 'a' | 's' | 'd' | 'z' | 'x';

export const PTZ_HOLD_THRESHOLD_MS = 180;

const KEY_CODE_MAP: Record<string, PtzControlKey> = {
  KeyW: 'w',
  KeyA: 'a',
  KeyS: 's',
  KeyD: 'd',
  KeyZ: 'z',
  KeyX: 'x'
};

const KEY_CHAR_MAP: Record<string, PtzControlKey> = {
  w: 'w',
  a: 'a',
  s: 's',
  d: 'd',
  z: 'z',
  x: 'x'
};

/** Mapea un KeyboardEvent a una tecla PTZ (`w/a/s/d/z/x`) o `null` si no aplica. */
export function mapKeyboardEventToPtzKey(event: Pick<KeyboardEvent, 'code' | 'key'>): PtzControlKey | null {
  if (event.code && KEY_CODE_MAP[event.code]) {
    return KEY_CODE_MAP[event.code];
  }
  const lower = (event.key || '').toLowerCase();
  return KEY_CHAR_MAP[lower] ?? null;
}

/** Valida si la tecla PTZ está permitida según el `ptzMode` de la cámara. */
export function isPtzKeyAllowedForMode(key: PtzControlKey, ptzMode?: PtzMode | null): boolean {
  if (ptzMode === 'desactivado') {
    return false;
  }
  if (ptzMode === 'solo_zoom') {
    return key === 'z' || key === 'x';
  }
  return true;
}

/** Calcula el vector (pan, tilt, zoom) resultante de las teclas presionadas, acotado a [-1, 1]. */
export function computePtzVector(
  activeKeys: ReadonlySet<PtzControlKey>,
  speed: number = PTZ_DEFAULT_SPEED
): PtzAxes {
  const step = clampPtzAxis(Math.abs(speed));
  const panDir = (activeKeys.has('d') ? 1 : 0) - (activeKeys.has('a') ? 1 : 0);
  const tiltDir = (activeKeys.has('w') ? 1 : 0) - (activeKeys.has('s') ? 1 : 0);
  const zoomDir = (activeKeys.has('z') ? 1 : 0) - (activeKeys.has('x') ? 1 : 0);

  return {
    pan: clampPtzAxis(panDir * step),
    tilt: clampPtzAxis(tiltDir * step),
    zoom: clampPtzAxis(zoomDir * step)
  };
}

export function isZeroPtzVector(v: PtzAxes): boolean {
  return v.pan === 0 && v.tilt === 0 && v.zoom === 0;
}

function vectorsEqual(a: PtzAxes | null, b: PtzAxes | null): boolean {
  if (!a || !b) return false;
  return a.pan === b.pan && a.tilt === b.tilt && a.zoom === b.zoom;
}

export interface PtzKeyboardControllerCallbacks {
  onMove(cameraId: string, vector: PtzAxes, modo: PtzMoveMode): void;
  onStop(cameraId: string): void;
  onActiveKeysChange?(keys: Set<PtzControlKey>): void;
  holdThresholdMs?: number;
  speed?: number;
}

export interface PtzKeyboardController {
  handleKeyDown(cameraId: string, key: PtzControlKey, ptzMode?: PtzMode | null): boolean;
  handleKeyUp(key: PtzControlKey): boolean;
  stopAndReset(): void;
  destroy(): void;
  getActiveKeys(): Set<PtzControlKey>;
}

/**
 * Controlador de teclado PTZ que diferencia toques cortos (`pulso`) de pulsación
 * sostenida (`continuo` + `ptz_stop` al soltar o perder foco/selección).
 */
export function createPtzKeyboardController(
  callbacks: PtzKeyboardControllerCallbacks
): PtzKeyboardController {
  const holdThresholdMs = callbacks.holdThresholdMs ?? PTZ_HOLD_THRESHOLD_MS;
  const speed = callbacks.speed ?? PTZ_DEFAULT_SPEED;

  const pressedKeys = new Set<PtzControlKey>();
  let activeCameraId: string | null = null;
  let isContinuousActive = false;
  let holdTimer: ReturnType<typeof setTimeout> | null = null;
  let lastContinuousVector: PtzAxes | null = null;
  let pendingTapVector: PtzAxes | null = null;

  const notifyKeys = (): void => {
    callbacks.onActiveKeysChange?.(new Set(pressedKeys));
  };

  const clearHoldTimer = (): void => {
    if (holdTimer !== null) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  };

  const syncContinuousMovement = (cameraId: string): void => {
    const vector = computePtzVector(pressedKeys, speed);
    if (isZeroPtzVector(vector)) {
      if (lastContinuousVector !== null) {
        lastContinuousVector = null;
        callbacks.onStop(cameraId);
      }
      return;
    }
    if (!vectorsEqual(lastContinuousVector, vector)) {
      lastContinuousVector = vector;
      callbacks.onMove(cameraId, vector, 'continuo');
    }
  };

  const stopAndReset = (): void => {
    clearHoldTimer();
    const shouldStop = isContinuousActive && activeCameraId && lastContinuousVector !== null;
    const stopCamId = activeCameraId;

    pressedKeys.clear();
    isContinuousActive = false;
    lastContinuousVector = null;
    pendingTapVector = null;
    activeCameraId = null;

    if (shouldStop && stopCamId) {
      callbacks.onStop(stopCamId);
    }
    notifyKeys();
  };

  const handleKeyDown = (cameraId: string, key: PtzControlKey, ptzMode?: PtzMode | null): boolean => {
    if (!cameraId || !isPtzKeyAllowedForMode(key, ptzMode)) {
      return false;
    }
    if (pressedKeys.has(key)) {
      return true;
    }

    if (activeCameraId && activeCameraId !== cameraId) {
      stopAndReset();
    }

    activeCameraId = cameraId;
    pressedKeys.add(key);
    notifyKeys();

    if (isContinuousActive) {
      syncContinuousMovement(cameraId);
      return true;
    }

    pendingTapVector = computePtzVector(pressedKeys, speed);

    if (holdTimer === null) {
      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (!activeCameraId || pressedKeys.size === 0) return;
        isContinuousActive = true;
        pendingTapVector = null;
        syncContinuousMovement(activeCameraId);
      }, holdThresholdMs);
    }

    return true;
  };

  const handleKeyUp = (key: PtzControlKey): boolean => {
    if (!pressedKeys.has(key)) {
      return false;
    }

    const currentVectorBeforeRelease = computePtzVector(pressedKeys, speed);
    pressedKeys.delete(key);
    notifyKeys();

    const camId = activeCameraId;
    if (!camId) {
      clearHoldTimer();
      return true;
    }

    if (!isContinuousActive) {
      if (pressedKeys.size === 0) {
        clearHoldTimer();
        const tapVector = pendingTapVector ?? currentVectorBeforeRelease;
        pendingTapVector = null;
        activeCameraId = null;
        if (!isZeroPtzVector(tapVector)) {
          callbacks.onMove(camId, tapVector, 'pulso');
        }
      }
      return true;
    }

    if (pressedKeys.size === 0) {
      const shouldStop = lastContinuousVector !== null;
      isContinuousActive = false;
      lastContinuousVector = null;
      activeCameraId = null;
      if (shouldStop) {
        callbacks.onStop(camId);
      }
      return true;
    }

    syncContinuousMovement(camId);
    return true;
  };

  return {
    handleKeyDown,
    handleKeyUp,
    stopAndReset,
    destroy: stopAndReset,
    getActiveKeys: () => new Set(pressedKeys)
  };
}

export interface PtzPopoverFeedback {
  text: string;
  type: 'success' | 'danger';
}

export const DEFAULT_PTZ_POPOVER_WIDTH_PX = 256;
export const DEFAULT_PTZ_POPOVER_HEIGHT_PX = 160;
const PTZ_POPOVER_CURSOR_OFFSET_PX = 6;
const PTZ_POPOVER_VIEWPORT_MARGIN_PX = 10;

/** Calcula la posición anclada al cursor del popover de presets, volteando si toca los bordes del contenedor. */
export function computeCursorAnchoredPosition(params: {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}): { left: number; top: number; transformOrigin: string } {
  const width = Math.max(120, params.width);
  const height = Math.max(48, params.height);
  const maxLeft = Math.max(PTZ_POPOVER_VIEWPORT_MARGIN_PX, params.viewportWidth - width - PTZ_POPOVER_VIEWPORT_MARGIN_PX);
  const maxTop = Math.max(PTZ_POPOVER_VIEWPORT_MARGIN_PX, params.viewportHeight - height - PTZ_POPOVER_VIEWPORT_MARGIN_PX);

  let left = params.x + PTZ_POPOVER_CURSOR_OFFSET_PX;
  let originX: 'left' | 'right' = 'left';
  if (left + width > params.viewportWidth - PTZ_POPOVER_VIEWPORT_MARGIN_PX) {
    const flippedLeft = params.x - width - PTZ_POPOVER_CURSOR_OFFSET_PX;
    if (flippedLeft >= PTZ_POPOVER_VIEWPORT_MARGIN_PX) {
      left = flippedLeft;
      originX = 'right';
    } else {
      left = Math.min(Math.max(PTZ_POPOVER_VIEWPORT_MARGIN_PX, left), maxLeft);
    }
  } else if (left < PTZ_POPOVER_VIEWPORT_MARGIN_PX) {
    left = PTZ_POPOVER_VIEWPORT_MARGIN_PX;
  }

  let top = params.y + PTZ_POPOVER_CURSOR_OFFSET_PX;
  let originY: 'top' | 'bottom' = 'top';
  if (top + height > params.viewportHeight - PTZ_POPOVER_VIEWPORT_MARGIN_PX) {
    const flippedTop = params.y - height - PTZ_POPOVER_CURSOR_OFFSET_PX;
    if (flippedTop >= PTZ_POPOVER_VIEWPORT_MARGIN_PX) {
      top = flippedTop;
      originY = 'bottom';
    } else {
      top = Math.min(Math.max(PTZ_POPOVER_VIEWPORT_MARGIN_PX, top), maxTop);
    }
  } else if (top < PTZ_POPOVER_VIEWPORT_MARGIN_PX) {
    top = PTZ_POPOVER_VIEWPORT_MARGIN_PX;
  }

  return {
    left: Math.round(left),
    top: Math.round(top),
    transformOrigin: `${originY} ${originX}`
  };
}

