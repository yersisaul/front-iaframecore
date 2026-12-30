export type MetaIndexName = 'personas' | 'vehiculos' | 'rostros' | 'otros';

/** Familias de metadatos: nombres de alias, nunca índices físicos (`personas-000001`). */
export const META_INDEX_NAMES: readonly MetaIndexName[] = ['personas', 'vehiculos', 'rostros', 'otros'];

export function isMetaIndexName(value: unknown): value is MetaIndexName {
  return typeof value === 'string' && (META_INDEX_NAMES as readonly string[]).includes(value);
}

export type MetaImageSearchIndex = 'rostros' | 'personas' | 'vehiculos';

export const IMAGE_SEARCHABLE_INDICES: readonly MetaImageSearchIndex[] = [
  'rostros',
  'personas',
  'vehiculos'
] as const;

export function isImageSearchableIndex(
  index: MetaIndexName | null | undefined
): index is MetaImageSearchIndex {
  return index !== null && index !== undefined && (IMAGE_SEARCHABLE_INDICES as readonly string[]).includes(index);
}

const SYNTHETIC_IMAGE_SEARCH_ID_PREFIX = 'img-search-';

export function buildSyntheticImageSearchId(index: MetaImageSearchIndex, idx: number): string {
  return `${SYNTHETIC_IMAGE_SEARCH_ID_PREFIX}${index}-${idx}-${Date.now()}`;
}

export function isSyntheticImageSearchId(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.startsWith(SYNTHETIC_IMAGE_SEARCH_ID_PREFIX);
}

export interface MetaIndexInfo {
  name: MetaIndexName;
  count: number;
}

export interface MetaColor {
  colorText: string;
  r: number;
  g: number;
  b: number;
  porcentaje: number;
}

export interface MetaPostura {
  postura: string;
  conteo: number;
}

export interface MetaBaseRecord {
  id: string;
  camara: string;
  camara_id?: string;
  camaraIdNx?: string;
  timestamp: Date;
  timestampReal?: number;
  /** Confianza de la detección en el nodo (0–1); no mide el parecido. */
  confiabilidad: number;
  /** Parecido con la imagen buscada (0–1, 1 = idéntica); solo en búsqueda por imagen y similares. */
  confidence?: number;
  imgMinioObjectName?: string;
  videoMinioObjectName?: string;
  urlImg?: string;
  urlVideo?: string;
  embedding?: number[];
}

export interface MetaPersona extends MetaBaseRecord {
  tipoObjeto: string;
  edad: string;
  genero: string;
  colores: MetaColor[];
  posturas: MetaPostura[];
}

export interface MetaVehiculo extends MetaBaseRecord {
  tipoObjeto: string;
  colores: MetaColor[];
  reconocimiento: string;
  imgPlateCropMinioObjectName?: string;
  /** Mapping v4; vacío mientras el backend no lo calcule. */
  marca?: string;
  marcaConfianza?: number;
  modeloVehiculo?: string;
  modeloVehiculoConfianza?: number;
}

export interface MetaRostro extends MetaBaseRecord {
  edad: string;
  genero: string;
  colores: MetaColor[];
  reconocimiento: string;
}

export interface MetaOtro extends MetaBaseRecord {
  tipoObjeto: string;
  colores: MetaColor[];
}

export type MetaRecord = MetaPersona | MetaVehiculo | MetaRostro | MetaOtro;
