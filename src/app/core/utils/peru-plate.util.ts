export const PERU_PLATE_MIN_ALNUM = 6;
export const PERU_PLATE_MAX_ALNUM = 7;

/** Todo lo que no forma parte de una placa. `*` se conserva: en el filtro es el comodín de un carácter. */
const NON_PLATE_CHARS = /[^a-zA-Z0-9*]/g;

/**
 * Formas de placa de Perú, sin guion:
 * - Empieza por letra (zona registral): autos ABC-123 / A1B-234 / AB1-234 / C60-667 y motos desde diciembre de 2026, ABC-1234.
 * - Empieza por cuatro números: motos hasta noviembre de 2026, 1234-5A / 1234-AB.
 */
const PERU_PLATE_SHAPE = /^(?:[A-Z][A-Z0-9]{2}\d{3,4}|\d{4}[A-Z0-9][A-Z])$/;

/** Motos anteriores a 2013 (AB-1234): sin guion son idénticas a un auto con número en el tercer lugar (AB1-234). */
const FIRST_MOTORCYCLE_SHAPE = /^[A-Z][A-Z0-9]\d{4}$/;

export interface PeruvianPlateEditOptions {
  keepBeforeHyphen?: boolean;
  previousFormatted?: string;
  inputType?: string;
}

export interface PeruvianPlateEditResult {
  clean: string;
  formatted: string;
  nextCaret: number;
}

export interface PeruvianPlateWildcard {
  /** Placa sin guion en la que cada `*` es un carácter cualquiera. */
  pattern: string;
  /** Faltan caracteres por escribir: el patrón es solo el comienzo de la placa. */
  incomplete: boolean;
}

/**
 * Deja solo letras, números y comodines, convierte a mayúsculas y limita a 7 caracteres.
 */
export function cleanPeruvianPlate(raw: string | null | undefined): string {
  return (raw ?? '')
    .replace(NON_PLATE_CHARS, '')
    .toUpperCase()
    .slice(0, PERU_PLATE_MAX_ALNUM);
}

/** Búsqueda con comodines ("CN*-*73"), o null si el texto no lleva ninguno. */
export function parsePeruvianPlateWildcard(raw: string | null | undefined): PeruvianPlateWildcard | null {
  const pattern = cleanPeruvianPlate(raw);
  return pattern.includes('*') ? { pattern, incomplete: pattern.length < PERU_PLATE_MIN_ALNUM } : null;
}

/**
 * Devuelve el índice donde debe insertarse el guion ('-') según las reglas de Perú,
 * o -1 si no corresponde mostrar guion.
 */
export function getPeruvianPlateHyphenIndex(cleanPlate: string): number {
  const len = cleanPlate.length;
  // Solo las motos empiezan por números: el guion espera al cuarto para no saltar mientras se escribe
  if (/^\d[\d*]{3}/.test(cleanPlate)) return 4;
  // Con el inicio oculto, la letra final delata a la moto (****-5A)
  if (/^[\d*]{4}[A-Z0-9*][A-Z]$/.test(cleanPlate)) return 4;
  return len <= 2 || /^(?:\d[\d*]*|\*+)$/.test(cleanPlate) ? -1 : 3;
}

/**
 * Formatea una placa de Perú mientras se escribe, aunque esté incompleta.
 * Para mostrar un valor guardado, usar `displayPeruvianPlate`.
 */
export function formatPeruvianPlate(raw: string | null | undefined): string {
  const clean = cleanPeruvianPlate(raw);
  const hyphenIndex = getPeruvianPlateHyphenIndex(clean);
  if (hyphenIndex === -1) return clean;
  return `${clean.slice(0, hyphenIndex)}-${clean.slice(hyphenIndex)}`;
}

/**
 * Indica si el texto completo corresponde a una placa de Perú, con o sin guion.
 */
export function isValidPeruvianPlate(raw: string | null | undefined): boolean {
  const clean = (raw ?? '').replace(NON_PLATE_CHARS, '').toUpperCase();
  return PERU_PLATE_SHAPE.test(clean);
}

/**
 * Placa guardada, lista para mostrar. Lo que no es una placa de Perú (lecturas incompletas,
 * "desconocido", placas extranjeras) se devuelve como llegó, sin inventar un guion.
 * @param vehicleType Tipo detectado ("moto", "auto"...). Decide entre AB-1234 y AB1-234; sin él, se respeta
 * el guion guardado y, si no hay, se asume auto.
 */
export function displayPeruvianPlate(raw: string | null | undefined, vehicleType = ''): string {
  const text = (raw ?? '').trim();
  if (!isValidPeruvianPlate(text)) return text;
  const clean = cleanPeruvianPlate(text);
  const isMotorcycle = vehicleType ? /^moto/i.test(vehicleType) : text[2] === '-';
  return isMotorcycle && FIRST_MOTORCYCLE_SHAPE.test(clean) ? `${clean.slice(0, 2)}-${clean.slice(2)}` : formatPeruvianPlate(clean);
}

/**
 * Calcula el texto formateado y la nueva posición del cursor tras una edición o pegado,
 * evitando bloqueos al borrar el guion con Backspace en cualquier navegador o teclado virtual.
 */
export function computePeruvianPlateEdit(
  rawValue: string,
  caretIndex: number,
  options?: PeruvianPlateEditOptions
): PeruvianPlateEditResult {
  let effectiveRaw = rawValue;
  let effectiveCaret = Math.max(0, Math.min(caretIndex, rawValue.length));
  let keepBeforeHyphen = Boolean(options?.keepBeforeHyphen);

  // Respaldo para teclados virtuales (ej. Android) donde keydown no reporta 'Backspace'
  if (options?.inputType === 'deleteContentBackward' && options.previousFormatted) {
    const prev = options.previousFormatted;
    const dashIdx = prev.indexOf('-');
    if (
      dashIdx > 0 &&
      prev.length === rawValue.length + 1 &&
      effectiveCaret === dashIdx &&
      rawValue === prev.slice(0, dashIdx) + prev.slice(dashIdx + 1)
    ) {
      effectiveRaw = rawValue.slice(0, dashIdx - 1) + rawValue.slice(dashIdx);
      effectiveCaret = dashIdx - 1;
      keepBeforeHyphen = true;
    }
  }

  if (
    !keepBeforeHyphen &&
    (options?.inputType === 'deleteContentBackward' || options?.inputType === 'deleteContentForward') &&
    effectiveRaw[effectiveCaret - 1] !== '-'
  ) {
    keepBeforeHyphen = true;
  }

  const alnumBeforeCaret = effectiveRaw.slice(0, effectiveCaret).replace(NON_PLATE_CHARS, '').length;
  const clean = cleanPeruvianPlate(effectiveRaw);
  const hyphenIndex = getPeruvianPlateHyphenIndex(clean);
  const formatted = hyphenIndex === -1 ? clean : `${clean.slice(0, hyphenIndex)}-${clean.slice(hyphenIndex)}`;

  const clampedAlnum = Math.min(alnumBeforeCaret, clean.length);
  let nextCaret = clampedAlnum;
  if (hyphenIndex !== -1) {
    if (clampedAlnum > hyphenIndex) {
      nextCaret = clampedAlnum + 1;
    } else if (clampedAlnum === hyphenIndex) {
      nextCaret = keepBeforeHyphen ? hyphenIndex : hyphenIndex + 1;
    }
  }

  return { clean, formatted, nextCaret };
}
