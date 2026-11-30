/**
 * Lectura de errores HTTP del backend (FastAPI/Pydantic) y nativos. Sin textos de interfaz: el mensaje por defecto lo
 * decide quien llama.
 */

/**
 * Mensajes de un `detail` de FastAPI/Pydantic: un texto, una lista de textos u objetos `{ loc, msg }`, o un objeto con
 * `message`. Con `withLocation`, cada `msg` va precedido de su ruta (`scene_zones.zonas.0: …`, sin el segmento `body`).
 */
export function flattenHttpErrorDetail(detail: unknown, options: { withLocation?: boolean } = {}): string[] {
  const withLocation = options.withLocation ?? true;
  if (typeof detail === 'string') {
    const text = detail.trim();
    return text ? [text] : [];
  }
  if (Array.isArray(detail)) {
    return detail.map(item => describeDetailItem(item, withLocation)).filter(Boolean);
  }
  if (detail && typeof detail === 'object') {
    const message = (detail as { message?: unknown }).message;
    return [typeof message === 'string' && message ? message : JSON.stringify(detail)];
  }
  return [];
}

function describeDetailItem(item: unknown, withLocation: boolean): string {
  if (typeof item === 'string') {
    return item.trim();
  }
  if (item && typeof item === 'object') {
    const { msg, loc } = item as { msg?: unknown; loc?: unknown };
    if (typeof msg === 'string' && msg.trim()) {
      const location = withLocation && Array.isArray(loc) ? loc.filter(segment => segment !== 'body').join('.') : '';
      return location ? `${location}: ${msg.trim()}` : msg.trim();
    }
    return JSON.stringify(item);
  }
  return '';
}

/** Status HTTP del error, si lo trae. */
export function getHttpErrorStatus(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
}

/** Detalle legible de un error HTTP o nativo; `fallback` si no trae ninguno. */
export function extractHttpErrorDetail(err: unknown, fallback: string): string {
  if (typeof err === 'string' && err.trim()) {
    return err;
  }
  const e = err as { error?: unknown; detail?: unknown; message?: unknown } | null;
  const body = e?.error as { detail?: unknown; message?: unknown } | string | undefined;
  const messages = flattenHttpErrorDetail(typeof body === 'object' && body ? body.detail ?? e?.detail : e?.detail);
  if (messages.length > 0) {
    return messages.join('; ');
  }
  if (typeof body === 'string' && body.trim()) {
    return body;
  }
  if (typeof body === 'object' && body && typeof body.message === 'string' && body.message.trim()) {
    return body.message;
  }
  if (typeof e?.message === 'string' && e.message.trim()) {
    return e.message;
  }
  return fallback;
}
