import { MetaIndexName, MetaRecord } from './metadata.models';
import { parsePeruvianPlateWildcard } from '../../utils/peru-plate.util';

export interface MetaFilterState {
  tipoObjeto: string[];     // Multi-select OR
  edad: string[];           // Multi-select OR
  genero: string[];         // Multi-select OR
  reconocimiento: string[]; // Multi-select OR (sujetos / placas), "empieza por"; en placas, `*` es un carácter cualquiera
  colores: string[];        // Multi-select OR (nested)
  posturas: string[];       // Multi-select OR (nested)
  camaras: string[];        // Multi-select OR
  marca: string[];          // Multi-select OR (solo vehículos)
  modeloVehiculo: string[]; // Multi-select OR (solo vehículos)
  confiabilidadMin: number; // Range min
  confiabilidadMax: number; // Range max
  timestampDesde: Date | null;
  timestampHasta: Date | null;
  search: string;           // Búsqueda unificada, "empieza por"
  imageSearchUrl?: string | null;
  imageFile?: File | null;
  /** Id del registro cuyo vector guardado se usa en "Buscar similares" (k-NN directo en OpenSearch). */
  similarToRecordId?: string | null;
  coincidenciaFiltro?: 'all' | 'coincidencia' | 'sin_coincidencia' | null;
}

export interface MetaFilterOptions {
  tipoObjeto: string[];
  edades: string[];
  generos: string[];
  colores: string[];
  posturas: string[];
  camaras: string[];
  reconocimientos: string[];
  marcas: string[];
  modelosVehiculo: string[];
  confiabilidadStats: { min: number; max: number; };
}

export type MultiSelectFilterField =
  'tipoObjeto' | 'edad' | 'genero' | 'reconocimiento' | 'colores' | 'posturas' | 'camaras' | 'marca' | 'modeloVehiculo';

/** Filtros de selección múltiple, en el orden en que se comparan y se copian. */
export const MULTI_SELECT_FILTER_FIELDS: readonly MultiSelectFilterField[] = [
  'tipoObjeto', 'edad', 'genero', 'reconocimiento', 'colores', 'posturas', 'camaras', 'marca', 'modeloVehiculo'
];

/**
 * Familias en las que existe cada filtro. Cámaras, colores, confiabilidad, fechas y texto aplican
 * a todas. Un filtro fuera de su familia consulta un campo inexistente y deja la búsqueda vacía.
 */
const FILTER_FAMILIES: Partial<Record<MultiSelectFilterField | 'coincidenciaFiltro', readonly MetaIndexName[]>> = {
  tipoObjeto: ['personas', 'vehiculos', 'otros'],
  edad: ['personas', 'rostros'],
  genero: ['personas', 'rostros'],
  reconocimiento: ['vehiculos', 'rostros'],
  posturas: ['personas'],
  marca: ['vehiculos'],
  modeloVehiculo: ['vehiculos'],
  coincidenciaFiltro: ['rostros']
};

export function isFilterAvailable(index: MetaIndexName | null | undefined, field: MultiSelectFilterField | 'coincidenciaFiltro'): boolean {
  const families = FILTER_FAMILIES[field];
  return !families || (!!index && families.includes(index));
}

/**
 * Los mismos filtros sin los que no existen en `index` ni las placas de solo comodines, que no
 * descartan nada y son la consulta más lenta; sin cambios devuelve el mismo objeto.
 */
export function filtersForIndex(index: MetaIndexName, f: MetaFilterState): MetaFilterState {
  let result = f;
  for (const field of MULTI_SELECT_FILTER_FIELDS) {
    if (!isFilterAvailable(index, field) && (f[field] || []).length > 0) {
      result = { ...result, [field]: [] };
    }
  }
  if (!isFilterAvailable(index, 'coincidenciaFiltro') && (f.coincidenciaFiltro || 'all') !== 'all') {
    result = { ...result, coincidenciaFiltro: 'all' };
  }
  if (result.reconocimiento?.some(isOnlyWildcards)) {
    result = { ...result, reconocimiento: result.reconocimiento.filter(v => !isOnlyWildcards(v)) };
  }
  return result;
}

const isOnlyWildcards = (value: string): boolean => /^\*+$/.test(value);

/** Igualdad de dos listas de selección sin importar el orden. */
export function sameSelection(a: readonly string[] | null | undefined, b: readonly string[] | null | undefined): boolean {
  const x = [...(a || [])].sort();
  const y = [...(b || [])].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/** Copia independiente (listas y fechas nuevas) para usar como borrador del panel. */
export function copyFilters(f: MetaFilterState): MetaFilterState {
  const copy: MetaFilterState = {
    ...f,
    timestampDesde: f.timestampDesde ? new Date(f.timestampDesde) : null,
    timestampHasta: f.timestampHasta ? new Date(f.timestampHasta) : null,
    search: f.search || '',
    imageSearchUrl: f.imageSearchUrl || null,
    imageFile: f.imageFile || null,
    similarToRecordId: f.similarToRecordId || null,
    coincidenciaFiltro: f.coincidenciaFiltro || 'all'
  };
  for (const field of MULTI_SELECT_FILTER_FIELDS) {
    copy[field] = [...(f[field] || [])];
  }
  return copy;
}

const sameInstant = (a: Date | null | undefined, b: Date | null | undefined): boolean =>
  (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null);

/**
 * Borrador del panel tras un cambio de los filtros aplicados. Lo que el usuario editó sin aplicar
 * (distinto de lo aplicado antes) se conserva; el resto toma el valor nuevo. Texto e imagen se
 * aplican al instante y siempre vienen de lo aplicado. Sin aplicados previos, el borrador es la copia.
 */
export function rebaseFilterDraft(
  draft: MetaFilterState | null,
  previous: MetaFilterState | null,
  applied: MetaFilterState
): MetaFilterState {
  const result = copyFilters(applied);
  if (!draft || !previous) return result;

  for (const field of MULTI_SELECT_FILTER_FIELDS) {
    if (!sameSelection(draft[field], previous[field])) result[field] = [...(draft[field] || [])];
  }
  if (draft.confiabilidadMin !== previous.confiabilidadMin) result.confiabilidadMin = draft.confiabilidadMin;
  if (draft.confiabilidadMax !== previous.confiabilidadMax) result.confiabilidadMax = draft.confiabilidadMax;
  if (!sameInstant(draft.timestampDesde, previous.timestampDesde)) {
    result.timestampDesde = draft.timestampDesde ? new Date(draft.timestampDesde) : null;
  }
  if (!sameInstant(draft.timestampHasta, previous.timestampHasta)) {
    result.timestampHasta = draft.timestampHasta ? new Date(draft.timestampHasta) : null;
  }
  if ((draft.coincidenciaFiltro || 'all') !== (previous.coincidenciaFiltro || 'all')) {
    result.coincidenciaFiltro = draft.coincidenciaFiltro || 'all';
  }
  return result;
}

/** Ventana de la búsqueda inicial: la vista abre con las últimas 24 h, sin fecha "hasta". */
export const DEFAULT_SEARCH_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Valores de `reconocimiento` que significan "sin coincidencia". Se comparan con "empieza por",
 * sin distinguir mayúsculas, igual en el navegador y en OpenSearch.
 */
export const NON_MATCH_RECOGNITION_PREFIXES: readonly string[] = [
  'desconocid', 'pendient', 'unknown', 'none', 'null',
  'sin_coincidencia', 'sin coincidencia', 'no_match', 'no match', 'n/a', '-'
];

export function isRecognizedValue(value?: string | null): boolean {
  const norm = (value || '').trim().toLowerCase();
  if (!norm) return false;
  return !NON_MATCH_RECOGNITION_PREFIXES.some(prefix => norm.startsWith(prefix));
}

/** Placa o nombre sin espacios, guiones ni símbolos ("ABC-123" → "ABC123"). */
export function normalizeRecognitionText(value: string): string {
  return value.replace(/[^A-Za-z0-9]/g, '');
}

export function defaultFilterState(): MetaFilterState {
  return {
    tipoObjeto: [],
    edad: [],
    genero: [],
    reconocimiento: [],
    colores: [],
    posturas: [],
    camaras: [],
    marca: [],
    modeloVehiculo: [],
    confiabilidadMin: 0,
    confiabilidadMax: 1,
    timestampDesde: null,
    timestampHasta: null,
    search: '',
    imageSearchUrl: null,
    imageFile: null,
    similarToRecordId: null,
    coincidenciaFiltro: 'all'
  };
}

/**
 * Origen de la búsqueda por similitud activa: el archivo subido (vector calculado por el backend)
 * o el id del registro cuyo vector guardado se compara en OpenSearch. `null` sin similitud.
 */
export function similaritySourceOf(f: MetaFilterState | null | undefined): File | string | null {
  return f?.imageFile || f?.similarToRecordId || null;
}

export function defaultFilterOptions(): MetaFilterOptions {
  return {
    tipoObjeto: [],
    edades: [],
    generos: [],
    colores: [],
    posturas: [],
    camaras: [],
    reconocimientos: [],
    marcas: [],
    modelosVehiculo: [],
    confiabilidadStats: { min: 0, max: 1 }
  };
}

const lower = (value: unknown): string => (typeof value === 'string' ? value : '').trim().toLowerCase();

function timestampMs(value: unknown): number | null {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value) {
    const ms = new Date(value).getTime();
    return isNaN(ms) ? null : ms;
  }
  return null;
}

function matchesAnyExact(recordValue: unknown, selected: string[]): boolean {
  const value = lower(recordValue);
  return Boolean(value) && selected.some(s => lower(s) === value);
}

/** "Empieza por" sin distinguir mayúsculas; también contra la versión normalizada (placas). */
function startsWithIgnoringCase(recordValue: unknown, prefix: string): boolean {
  const value = lower(recordValue);
  const wanted = prefix.trim().toLowerCase();
  if (!value || !wanted) return false;
  if (value.startsWith(wanted)) return true;
  const wantedNorm = normalizeRecognitionText(wanted);
  return Boolean(wantedNorm) && wantedNorm !== wanted && value.startsWith(wantedNorm);
}

/** Placa con comodines ("CN*-*73"); sin ellos, "empieza por". */
function matchesRecognition(recordValue: unknown, wanted: string): boolean {
  const wildcard = parsePeruvianPlateWildcard(wanted);
  if (!wildcard) return startsWithIgnoringCase(recordValue, wanted);
  const regex = wildcard.pattern.replace(/\*/g, '.') + (wildcard.incomplete ? '' : '$');
  return new RegExp(`^${regex}`, 'i').test(lower(recordValue));
}

/**
 * Regla única de filtrado en el navegador. Reproduce la semántica de la consulta a OpenSearch
 * (`OpenSearchRepository.buildFilterClauses`): igualdad sin mayúsculas en atributos y cámaras,
 * "empieza por" en texto y placas. La usan el modo en vivo y la búsqueda por imagen.
 */
export function matchesMetadataFilters(record: MetaRecord | null | undefined, f: MetaFilterState | null | undefined): boolean {
  if (!record || !f) return true;
  const r = record as any;

  if (f.camaras?.length && !matchesAnyExact(r.camara, f.camaras)) return false;
  if (f.tipoObjeto?.length && !matchesAnyExact(r.tipoObjeto, f.tipoObjeto)) return false;
  if (f.edad?.length && !matchesAnyExact(r.edad, f.edad)) return false;
  if (f.genero?.length && !matchesAnyExact(r.genero, f.genero)) return false;
  if (f.marca?.length && !matchesAnyExact(r.marca, f.marca)) return false;
  if (f.modeloVehiculo?.length && !matchesAnyExact(r.modeloVehiculo, f.modeloVehiculo)) return false;

  if (f.reconocimiento?.length && !f.reconocimiento.some(v => matchesRecognition(r.reconocimiento, v || ''))) {
    return false;
  }

  if (f.colores?.length) {
    const colors: unknown[] = Array.isArray(r.colores) ? r.colores.map((c: any) => c?.colorText) : [];
    if (!colors.some(c => matchesAnyExact(c, f.colores))) return false;
  }

  if (f.posturas?.length) {
    const posturas: unknown[] = Array.isArray(r.posturas) ? r.posturas.map((p: any) => p?.postura) : [];
    if (!posturas.some(p => matchesAnyExact(p, f.posturas))) return false;
  }

  if (f.confiabilidadMin > 0 || f.confiabilidadMax < 1) {
    // En búsqueda por imagen y similares se filtra por el parecido, que es el valor que muestra la tarjeta
    const shown = r.confidence ?? r.confiabilidad;
    const raw = typeof shown === 'number' ? shown : 0;
    const conf = raw > 1 ? raw / 100 : raw;
    if (conf < f.confiabilidadMin || conf > f.confiabilidadMax) return false;
  }

  const desde = timestampMs(f.timestampDesde);
  const hasta = timestampMs(f.timestampHasta);
  if (desde !== null || hasta !== null) {
    const ts = timestampMs(r.timestamp);
    if (ts === null) return false;
    if (desde !== null && ts < desde) return false;
    if (hasta !== null && ts > hasta) return false;
  }

  if (f.coincidenciaFiltro === 'coincidencia' || f.coincidenciaFiltro === 'sin_coincidencia') {
    const recognized = isRecognizedValue(r.reconocimiento);
    if (f.coincidenciaFiltro === 'coincidencia' && !recognized) return false;
    if (f.coincidenciaFiltro === 'sin_coincidencia' && recognized) return false;
  }

  const q = (f.search || '').trim();
  if (q && ![r.camara, r.reconocimiento, r.tipoObjeto].some(v => startsWithIgnoringCase(v, q))) {
    return false;
  }

  return true;
}
