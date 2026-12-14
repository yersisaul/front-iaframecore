export type MetaIndexName = 'personas' | 'vehiculos' | 'rostros' | 'otros';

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
  confiabilidad: number;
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
