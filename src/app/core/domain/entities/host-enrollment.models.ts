export type EnrollmentHostRole = 'ADMIN' | 'SUPERVISOR' | 'OBSERVADOR';

export type EnrollmentTokenLifecycle = 'active' | 'revoked' | 'expired' | 'exhausted';

export type ActivationRequestStatus = 'pending' | 'issued' | 'activated' | 'rejected';

export interface EnrollmentTokenCreateRequest {
  descripcion: string;
  ttl_horas?: number;
  max_usos?: number;
  rol?: EnrollmentHostRole;
}

export interface EnrollmentTokenResponse {
  token_id: string;
  descripcion: string;
  rol: EnrollmentHostRole | string;
  created_by: string;
  created_at: string;
  expires_at: string;
  max_uses: number;
  uses: number;
  last_used_at?: string | null;
  revoked: boolean;
  active: boolean;
}

export interface EnrollmentTokenCreated extends EnrollmentTokenResponse {
  token: string;
}

export interface ActivationRequestResponse {
  request_id: string;
  fingerprint: string;
  hostname: string;
  solicitud: Record<string, any>;
  status: ActivationRequestStatus;
  motivo?: string | null;
  issued_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface LicenseUploadRequest {
  licencia: Record<string, any>;
  firma: string;
}

export const ENROLLMENT_TOKEN_CONSTRAINTS = {
  descripcionMinLength: 1,
  descripcionMaxLength: 120,
  ttlHorasMin: 1,
  ttlHorasMax: 720,
  ttlHorasDefault: 24,
  maxUsosMin: 1,
  maxUsosMax: 1000,
  maxUsosDefault: 1,
  defaultRole: 'ADMIN' as EnrollmentHostRole,
  firmaMinLength: 16,
  firmaMaxLength: 4096
} as const;

export const ENROLLMENT_HOST_ROLES: ReadonlyArray<{ label: string; value: EnrollmentHostRole }> = [
  { label: 'ADMIN', value: 'ADMIN' },
  { label: 'SUPERVISOR', value: 'SUPERVISOR' },
  { label: 'OBSERVADOR', value: 'OBSERVADOR' }
];

function isPlainRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Valida y normaliza el contenido JSON de un archivo Licencia.lic para PUT .../license.
 * Respeta additionalProperties: false extrayendo únicamente { licencia, firma }.
 */
export function parseAndValidateLicenseFile(
  rawJson: string
): { ok: true; payload: LicenseUploadRequest } | { ok: false; error: string } {
  const trimmed = (rawJson || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'El archivo de licencia está vacío.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: 'El contenido no es un JSON válido.' };
  }

  if (!isPlainRecord(parsed)) {
    return { ok: false, error: 'La licencia debe ser un objeto JSON con "licencia" y "firma".' };
  }

  if (!isPlainRecord(parsed['licencia'])) {
    return { ok: false, error: 'Falta el objeto "licencia" o no tiene un formato válido.' };
  }

  const firma = typeof parsed['firma'] === 'string' ? parsed['firma'].trim() : '';
  if (!firma) {
    return { ok: false, error: 'Falta la clave "firma" en el archivo de licencia.' };
  }

  if (
    firma.length < ENROLLMENT_TOKEN_CONSTRAINTS.firmaMinLength ||
    firma.length > ENROLLMENT_TOKEN_CONSTRAINTS.firmaMaxLength
  ) {
    return {
      ok: false,
      error: `La "firma" debe tener entre ${ENROLLMENT_TOKEN_CONSTRAINTS.firmaMinLength} y ${ENROLLMENT_TOKEN_CONSTRAINTS.firmaMaxLength} caracteres.`
    };
  }

  return {
    ok: true,
    payload: {
      licencia: parsed['licencia'],
      firma
    }
  };
}

/**
 * Determina el estado efectivo del ciclo de vida de un token de enrolamiento.
 */
export function getEnrollmentTokenLifecycle(
  token: EnrollmentTokenResponse,
  now: Date = new Date()
): EnrollmentTokenLifecycle {
  if (token.revoked) {
    return 'revoked';
  }
  if (token.active) {
    return 'active';
  }
  const expiresMs = token.expires_at ? Date.parse(token.expires_at) : Number.NaN;
  if (!Number.isNaN(expiresMs) && expiresMs <= now.getTime()) {
    return 'expired';
  }
  if (token.uses >= token.max_uses) {
    return 'exhausted';
  }
  return 'expired';
}

