export interface OsHit<T> {
  _id: string;
  _score: number;
  _source: T;
  sort?: any[];
}

export interface OsResponseTotal {
  value: number;
  relation: string;
}

export interface OsResponseHits<T> {
  total: OsResponseTotal | number;
  max_score: number | null;
  hits: OsHit<T>[];
}

export interface OsResponse<T> {
  hits: OsResponseHits<T>;
  aggregations?: any;
}

export interface CatIndexResponse {
  health: string;
  status: string;
  index: string;
  uuid: string;
  pri: string;
  rep: string;
  'docs.count': string;
  'docs.deleted': string;
  'store.size': string;
  'pri.store.size': string;
}

// Source DTO definitions
export interface OsColorDto {
  color_text: string;
  r: number;
  g: number;
  b: number;
  porcentaje: number;
}

export interface OsPosturaDto {
  postura: string;
  conteo: number;
}

export interface OsBaseDocDto {
  camara: string;
  camara_id?: string;
  camara_id_nx?: string;
  timestamp: string;
  timestamp_real?: string;
  confiabilidad: number;
  img_minio_object_name?: string;
  video_minio_object_name?: string;
  embedding?: number[];
}

export interface OsPersonaDto extends OsBaseDocDto {
  tipo_objeto: string;
  edad: string;
  genero: string;
  colores: OsColorDto[];
  posturas: OsPosturaDto[];
}

export interface OsVehiculoDto extends OsBaseDocDto {
  tipo_objeto: string;
  colores: OsColorDto[];
  reconocimiento: string;
  img_plate_crop_minio_object_name?: string;
  marca?: string | null;
  marca_confianza?: number | null;
  modelo_vehiculo?: string | null;
  modelo_vehiculo_confianza?: number | null;
}

export interface OsRostroDto extends OsBaseDocDto {
  edad: string;
  genero: string;
  colores: OsColorDto[];
  reconocimiento: string;
}

export interface OsOtroDto extends OsBaseDocDto {
  tipo_objeto: string;
  colores: OsColorDto[];
}

export type OsDocDto = OsPersonaDto | OsVehiculoDto | OsRostroDto | OsOtroDto;

// Image-search endpoint DTO definitions (/frontend/extra/search_*_by_img)
export interface ExtraImageSearchBaseDto {
  id?: string;
  _id?: string;
  similitud?: number | null;
  score?: number | null;
  /** Parecido con la imagen buscada: score k-NN de OpenSearch (1 = idéntica). */
  confidence?: number | null;
  confiabilidad?: number | null;
  camara?: string | null;
  camara_id?: string | null;
  camara_id_nx?: string | null;
  timestamp?: string | null;
  timestamp_real?: string | number | null;
  img_minio_object_name?: string | null;
  url_img?: string | null;
  permanencia?: number | null;
  direccion?: string | null;
  modelo_embedding?: string | null;
  colores?: OsColorDto[] | null;
  embedding?: number[];
}

export interface ExtraFaceSearchDto extends ExtraImageSearchBaseDto {
  edad?: string | null;
  genero?: string | null;
  reconocimiento?: string | null;
}

export interface ExtraPersonSearchDto extends ExtraImageSearchBaseDto {
  tipo_objeto?: string | null;
  edad?: string | null;
  genero?: string | null;
  posturas?: OsPosturaDto[] | null;
}

export interface ExtraVehicleSearchDto extends ExtraImageSearchBaseDto {
  tipo_objeto?: string | null;
  reconocimiento?: string | null;
  img_plate_crop_minio_object_name?: string | null;
  marca?: string | null;
  marca_confianza?: number | null;
  modelo_vehiculo?: string | null;
  modelo_vehiculo_confianza?: number | null;
}
