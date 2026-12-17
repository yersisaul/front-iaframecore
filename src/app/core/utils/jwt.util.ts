/**
 * Identidad del token de acceso. Son los claims que emite el backend al iniciar sesión
 * (`sub` = email, `user_id`, `role` = id del rol, `exp`).
 */
export interface JwtIdentity {
  userId?: string;
  email?: string;
  roleId?: string;
  exp?: number;
}

function stringClaim(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function decodeBase64UrlToUtf8(segment: string): string {
  const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Payload de un JWT (Base64Url + UTF-8). `null` para tokens que no son JWT (p. ej. el mock de
 * desarrollo) o con formato inválido.
 */
export function decodeJwtPayload(token: string | null | undefined): Record<string, unknown> | null {
  if (typeof token !== 'string') return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3 || !parts[1]) return null;

  try {
    const parsed: unknown = JSON.parse(decodeBase64UrlToUtf8(parts[1]));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Identidad del usuario del token; `null` si no es un JWT decodificable. */
export function extractJwtIdentity(token: string | null | undefined): JwtIdentity | null {
  const payload = decodeJwtPayload(token);
  if (!payload) return null;

  const rawExp = payload['exp'];
  return {
    userId: stringClaim(payload, 'user_id'),
    email: stringClaim(payload, 'sub'),
    roleId: stringClaim(payload, 'role'),
    exp: typeof rawExp === 'number' && Number.isFinite(rawExp) ? rawExp : undefined
  };
}

/** El token tiene `exp` y ya venció. Sin `exp` (o sin JWT) no se considera vencido. */
export function isJwtExpired(token: string | null | undefined, nowMs = Date.now()): boolean {
  const exp = extractJwtIdentity(token)?.exp;
  if (exp === undefined) return false;
  return exp * 1000 <= nowMs;
}
