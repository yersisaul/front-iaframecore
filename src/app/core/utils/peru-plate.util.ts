export const PERU_PLATE_MAX_ALNUM = 7;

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

/**
 * Elimina caracteres no alfanuméricos, convierte a mayúsculas y limita a 7 caracteres.
 */
export function cleanPeruvianPlate(raw: string | null | undefined): string {
  return (raw ?? '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, PERU_PLATE_MAX_ALNUM);
}

/**
 * Devuelve el índice donde debe insertarse el guion ('-') según las reglas de Perú,
 * o -1 si no corresponde mostrar guion.
 */
export function getPeruvianPlateHyphenIndex(cleanPlate: string): number {
  const len = cleanPlate.length;
  if (len <= 2) return -1;
  if (len === PERU_PLATE_MAX_ALNUM) return 3;
  // Entre 3 y 6 caracteres: 3.º carácter numérico -> XX-XXXX; letra -> XXX-XXX
  return /[0-9]/.test(cleanPlate[2]) ? 2 : 3;
}

/**
 * Formatea una placa vehicular de Perú en tiempo real según la longitud y el 3.º carácter.
 */
export function formatPeruvianPlate(raw: string | null | undefined): string {
  const clean = cleanPeruvianPlate(raw);
  const hyphenIndex = getPeruvianPlateHyphenIndex(clean);
  if (hyphenIndex === -1) return clean;
  return `${clean.slice(0, hyphenIndex)}-${clean.slice(hyphenIndex)}`;
}

/**
 * Valida que una placa contenga exactamente 6 o 7 caracteres alfanuméricos válidos.
 */
export function isValidPeruvianPlate(raw: string | null | undefined): boolean {
  const clean = (raw ?? '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return /^[A-Z0-9]{6,7}$/.test(clean);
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

  const alnumBeforeCaret = effectiveRaw.slice(0, effectiveCaret).replace(/[^a-zA-Z0-9]/g, '').length;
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
