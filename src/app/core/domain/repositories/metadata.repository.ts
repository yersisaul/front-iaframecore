import { Observable } from 'rxjs';
import { MetaIndexName, MetaImageSearchIndex, MetaRecord, MetaIndexInfo } from '../entities/metadata.models';
import { MetaFilterState, MetaFilterOptions } from '../entities/metadata.filters.models';

/** Valores `sort` del último resultado de una página; se envían como `search_after` para la siguiente. */
export type SearchCursor = (string | number | null)[];

export interface MetadataSearchResult {
  records: MetaRecord[];
  /** Total contado por OpenSearch; con `totalIsLowerBound` es un mínimo (tope de 10 000). */
  total: number;
  totalIsLowerBound: boolean;
  /** Cursor de la página siguiente; null cuando no hay más resultados. */
  nextCursor: SearchCursor | null;
}

/**
 * Alcance de una consulta: el alias de la familia completo, o sus particiones por antigüedad
 * (`-recientes` y `-historico`) para la búsqueda progresiva sin rango de fechas.
 */
export type MetadataSearchScope = 'familia' | 'recientes' | 'historico';

export interface MetadataSearchOptions {
  snapshotHasta?: Date | null;
  excludeIds?: string[];
  /** Alias consultado; por defecto, la familia completa. */
  scope?: MetadataSearchScope;
}

/** Dónde empieza una página: alcance y valores `sort` del último resultado anterior en ese alcance. */
export interface MetadataPagePosition {
  scope: MetadataSearchScope;
  after: SearchCursor | null;
}

/**
 * Página de la búsqueda (progresiva o no). Con `pending` es un adelanto con los resultados de
 * `-recientes`; la emisión final trae el histórico, el total sumado y la posición siguiente.
 */
export interface MetadataPage {
  records: MetaRecord[];
  total: number;
  totalIsLowerBound: boolean;
  /** Inicio de la página siguiente; null cuando no hay más resultados. */
  next: MetadataPagePosition | null;
  pending: boolean;
}

export interface MetadataTimeRange {
  desde: Date | null;
  hasta: Date | null;
}

export type MetadataSearchErrorKind = 'not_found' | 'forbidden' | 'timeout' | 'invalid_query' | 'no_vector' | 'unavailable';

/** Error de búsqueda explícito: la vista lo muestra en lugar de "0 resultados". */
export class MetadataSearchError extends Error {
  constructor(readonly kind: MetadataSearchErrorKind, message?: string) {
    super(message || kind);
    this.name = 'MetadataSearchError';
  }
}

/** Búsqueda paginada por cursor, detalle y retención sobre los alias de familia. */
export abstract class IMetadataSearchRepository {
  /** Una página ordenada por fecha; `cursor` null pide la primera. */
  abstract search(
    index: MetaIndexName,
    filters: MetaFilterState,
    cursor: SearchCursor | null,
    pageSize: number,
    options?: MetadataSearchOptions
  ): Observable<MetadataSearchResult>;
  /** Avanza `skip` resultados desde `cursor` sin traer documentos; null si no hay tantos. */
  abstract skipCursor(
    index: MetaIndexName,
    filters: MetaFilterState,
    cursor: SearchCursor | null,
    skip: number,
    options?: MetadataSearchOptions
  ): Observable<SearchCursor | null>;
  /** Conteo exacto (sin tope) de los documentos que cumplen los filtros en el alcance pedido. */
  abstract count(index: MetaIndexName, filters: MetaFilterState, options?: MetadataSearchOptions): Observable<number>;
  abstract getById(index: MetaIndexName, docId: string): Observable<MetaRecord>;
  /** Fecha del documento más antiguo retenido en la familia. */
  abstract getOldestTimestamp(index: MetaIndexName): Observable<Date | null>;
}

/** Valores de los menús de filtros, calculados aparte de la búsqueda. */
export abstract class IFilterCatalogRepository {
  abstract getFilterOptions(index: MetaIndexName, range: MetadataTimeRange): Observable<MetaFilterOptions>;
}

/** Documentos por familia (`GET /{familia}/_count`). */
export abstract class IIndexStatsRepository {
  abstract getAvailableIndices(): Observable<MetaIndexInfo[]>;
}

/**
 * Búsqueda por similitud. Una imagen subida necesita el modelo del backend para obtener su vector;
 * un registro ya indexado trae su vector guardado y se compara directo en OpenSearch (k-NN).
 */
export abstract class ISimilaritySearchRepository {
  abstract searchByImage(index: MetaImageSearchIndex, file: File, size: number): Observable<MetaRecord[]>;
  /** Vector guardado de un registro; `null` si el registro no existe o no tiene vector. */
  abstract findEmbedding(index: MetaImageSearchIndex, docId: string): Observable<number[] | null>;
  /** Registros más parecidos a `embedding`, del más al menos similar. */
  abstract searchByEmbedding(index: MetaImageSearchIndex, embedding: number[], size: number): Observable<MetaRecord[]>;
}

/**
 * Adaptador único de metadatos: implementa los cuatro puertos de consulta. Se enlaza una vez
 * (`app.config.ts`) y cada puerto lo reutiliza con `useExisting`.
 */
export interface IMetadataRepository
  extends IMetadataSearchRepository, IFilterCatalogRepository, IIndexStatsRepository, ISimilaritySearchRepository {}
export abstract class IMetadataRepository {}
