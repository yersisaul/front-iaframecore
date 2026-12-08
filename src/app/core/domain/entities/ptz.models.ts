export type PtzMoveMode = 'pulso' | 'continuo';

export type PtzCommandName = 'ptz_move' | 'ptz_stop' | 'ptz_goto_preset';

export interface PtzAxes {
  pan: number;
  tilt: number;
  zoom: number;
}

export interface PtzMoveBody {
  camera_id: string;
  pan: number;
  tilt: number;
  zoom: number;
  modo?: PtzMoveMode;
  request_id?: string;
}

export interface PtzStopBody {
  camera_id: string;
  request_id?: string;
}

export interface PtzGotoPresetBody {
  camera_id: string;
  preset_token: string;
  request_id?: string;
}

export interface PtzResultBody {
  camera_id: string;
  comando: PtzCommandName | string;
  ok: boolean;
  codigo?: string;
  error?: string;
  request_id?: string;
  user_id?: string;
  fingerprint_host?: string;
}

export const PTZ_DEFAULT_SPEED = 0.5;
export const PTZ_MAX_REQUEST_ID_LENGTH = 128;

/** Recorta un eje PTZ numérico al rango [-1, 1]; valores no finitos devuelven 0. */
export function clampPtzAxis(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }
  const clamped = Math.max(-1, Math.min(1, value));
  return clamped === 0 ? 0 : clamped;
}

/** Normaliza y acota un `request_id` opcional al máximo permitido de 128 caracteres. */
export function sanitizePtzRequestId(requestId?: string | null): string | undefined {
  if (typeof requestId !== 'string') return undefined;
  const trimmed = requestId.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, PTZ_MAX_REQUEST_ID_LENGTH);
}

/** Genera un `request_id` único (≤ 128 caracteres) para confirmar éxitos y errores PTZ. */
export function createPtzRequestId(prefix = 'ptz'): string {
  const safePrefix = (prefix || 'ptz').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'ptz';
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${safePrefix}-${uuid}`.slice(0, PTZ_MAX_REQUEST_ID_LENGTH);
}

