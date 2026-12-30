import { Injectable, Provider } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Observable, of, forkJoin, EMPTY, throwError } from 'rxjs';
import { map, catchError, expand, last } from 'rxjs/operators';
import { MetaFilterState, MetaFilterOptions, defaultFilterOptions } from '../../core/domain/entities/metadata.filters.models';
import { META_INDEX_NAMES, MetaIndexName, MetaImageSearchIndex, MetaRecord, MetaIndexInfo } from '../../core/domain/entities/metadata.models';
import {
  IMetadataRepository, IFilterCatalogRepository, IIndexStatsRepository,
  IMetadataSearchRepository, ISimilaritySearchRepository, MetadataSearchError, MetadataSearchOptions,
  MetadataSearchResult, MetadataTimeRange, SearchCursor
} from '../../core/domain/repositories/metadata.repository';
import { MetadataMapper } from '../mappers/metadata.mapper';
import { ExtraImageSearchBaseDto, OsResponse } from './dtos/opensearch-response.dto';
import { AppEnvironment } from '../../core/config/app-environment';
import { MAX_HITS_PER_REQUEST, OpenSearchQueryBuilder } from './opensearch-query.builder';

const IMAGE_SEARCH_ENDPOINTS: Record<MetaImageSearchIndex, string> = {
  rostros: '/frontend/extra/search_faces_by_img',
  personas: '/frontend/extra/search_persons_by_img',
  vehiculos: '/frontend/extra/search_vehicles_by_img'
};

/** Alias de cada familia. */

/**
 * Enlace de los puertos de metadatos: cada puerto reutiliza el adaptador registrado como
 * `IMetadataRepository`.
 */
export function provideMetadataPorts(): Provider[] {
  return [
    { provide: IMetadataSearchRepository, useExisting: IMetadataRepository },
    { provide: IFilterCatalogRepository, useExisting: IMetadataRepository },
    { provide: IIndexStatsRepository, useExisting: IMetadataRepository },
    { provide: ISimilaritySearchRepository, useExisting: IMetadataRepository }
  ];
}

@Injectable({
  providedIn: 'root'
})
export class OpenSearchRepository implements IMetadataRepository {
  constructor(private http: HttpClient) { }

  private url(target: string, endpoint: '_search' | '_count'): string {
    return `${AppEnvironment.openSearchBaseUrl}/${target}/${endpoint}`;
  }

  getAvailableIndices(): Observable<MetaIndexInfo[]> {
    const counts = META_INDEX_NAMES.map(name =>
      this.http.get<{ count?: number }>(this.url(name, '_count')).pipe(
        map(res => ({ name, count: res?.count ?? 0 })),
        // Una familia que no existe en la instalación cuenta 0; cualquier otro error se propaga
        catchError(err => err?.status === 404 ? of({ name, count: 0 }) : throwError(() => this.toSearchError(err)))
      )
    );
    return forkJoin(counts);
  }

  search(
    index: MetaIndexName,
    filters: MetaFilterState,
    cursor: SearchCursor | null,
    pageSize: number,
    options?: MetadataSearchOptions
  ): Observable<MetadataSearchResult> {
    const size = OpenSearchQueryBuilder.pageSize(pageSize);
    const body = OpenSearchQueryBuilder.searchBody(index, filters, cursor, size, options);
    const target = OpenSearchQueryBuilder.aliasFor(index, options?.scope);

    return this.http.post<OsResponse<any>>(this.url(target, '_search'), body).pipe(
      map(res => {
        this.assertComplete(res);
        const hits = res.hits?.hits || [];
        const rawTotal = res.hits?.total;
        const total = typeof rawTotal === 'number' ? rawTotal : (rawTotal?.value ?? hits.length);
        const totalIsLowerBound = typeof rawTotal === 'object' && rawTotal?.relation === 'gte';
        const lastSort = size > 0 && hits.length === size ? hits[hits.length - 1]?.sort : undefined;
        return {
          records: hits.map(h => MetadataMapper.toDomain(index, h)),
          total,
          totalIsLowerBound,
          nextCursor: Array.isArray(lastSort) && lastSort.length > 0 ? lastSort : null
        };
      }),
      catchError(err => throwError(() => this.toSearchError(err)))
    );
  }

  skipCursor(
    index: MetaIndexName,
    filters: MetaFilterState,
    cursor: SearchCursor | null,
    skip: number,
    options?: MetadataSearchOptions
  ): Observable<SearchCursor | null> {
    if (skip <= 0) return of(cursor);
    const query = OpenSearchQueryBuilder.query(index, filters, options);
    const target = OpenSearchQueryBuilder.aliasFor(index, options?.scope);

    // Cada salto trae solo los valores `sort` (sin _source), en tramos de hasta 10 000
    const hop = (after: SearchCursor | null, remaining: number) => {
      const size = Math.min(remaining, MAX_HITS_PER_REQUEST);
      const body = OpenSearchQueryBuilder.skipBody(query, after, size);
      return this.http.post<OsResponse<any>>(this.url(target, '_search'), body, {
        params: { filter_path: 'timed_out,hits.hits.sort' }
      }).pipe(
        map(res => {
          this.assertComplete(res);
          const hits = res.hits?.hits || [];
          const exhausted = hits.length < size;
          const lastSort = hits[hits.length - 1]?.sort;
          return {
            after: exhausted || !Array.isArray(lastSort) ? null : lastSort as SearchCursor,
            remaining: remaining - hits.length,
            done: exhausted || remaining - hits.length <= 0
          };
        })
      );
    };

    return hop(cursor, skip).pipe(
      expand(step => step.done ? EMPTY : hop(step.after, step.remaining)),
      last(),
      map(step => step.after),
      catchError(err => throwError(() => this.toSearchError(err)))
    );
  }

  count(index: MetaIndexName, filters: MetaFilterState, options?: MetadataSearchOptions): Observable<number> {
    const body = OpenSearchQueryBuilder.countBody(index, filters, options);
    const target = OpenSearchQueryBuilder.aliasFor(index, options?.scope);
    return this.http.post<OsResponse<any>>(this.url(target, '_search'), body, {
      params: { filter_path: 'timed_out,hits.total' }
    }).pipe(
      map(res => {
        this.assertComplete(res);
        const rawTotal = res.hits?.total;
        return typeof rawTotal === 'number' ? rawTotal : (rawTotal?.value ?? 0);
      }),
      catchError(err => throwError(() => this.toSearchError(err)))
    );
  }

  getFilterOptions(index: MetaIndexName, range: MetadataTimeRange): Observable<MetaFilterOptions> {
    const body = OpenSearchQueryBuilder.catalogBody(index, range);
    return this.http.post<OsResponse<any>>(this.url(index, '_search'), body).pipe(
      map(res => this.parseFilterOptions(res.aggregations)),
      catchError(err => throwError(() => this.toSearchError(err)))
    );
  }

  getOldestTimestamp(index: MetaIndexName): Observable<Date | null> {
    const body = OpenSearchQueryBuilder.oldestTimestampBody();
    return this.http.post<OsResponse<any>>(this.url(index, '_search'), body).pipe(
      map(res => {
        const agg = res.aggregations?.min_ts;
        const raw = agg?.value_as_string ?? agg?.value;
        if (raw === null || raw === undefined) return null;
        const date = new Date(raw);
        return isNaN(date.getTime()) ? null : date;
      }),
      catchError(err => throwError(() => this.toSearchError(err)))
    );
  }

  /** `size` ya validado por `SearchSimilarMetadataUseCase` (el backend acepta 1–100). */
  searchByImage(index: MetaImageSearchIndex, file: File, size: number): Observable<MetaRecord[]> {
    const formData = new FormData();
    formData.append('file', file, file.name);

    const endpoint = IMAGE_SEARCH_ENDPOINTS[index];
    return this.http.post<ExtraImageSearchBaseDto[]>(`${AppEnvironment.apiUrl}${endpoint}?size=${size}`, formData).pipe(
      map(items => (items || []).map((item, idx) => MetadataMapper.toDomainFromImageSearch(index, item, idx)))
    );
  }

  findEmbedding(index: MetaImageSearchIndex, docId: string): Observable<number[] | null> {
    return this.http.post<OsResponse<{ embedding?: number[] }>>(this.url(index, '_search'), OpenSearchQueryBuilder.embeddingByIdBody(docId)).pipe(
      map(res => {
        const embedding = res.hits?.hits?.[0]?._source?.embedding;
        return Array.isArray(embedding) && embedding.length > 0 ? embedding : null;
      }),
      catchError(err => throwError(() => this.toSearchError(err)))
    );
  }

  searchByEmbedding(index: MetaImageSearchIndex, embedding: number[], size: number): Observable<MetaRecord[]> {
    return this.http.post<OsResponse<any>>(this.url(index, '_search'), OpenSearchQueryBuilder.similarByEmbeddingBody(embedding, size)).pipe(
      map(res => (res.hits?.hits || []).map(hit => MetadataMapper.toDomainFromSimilar(index, hit))),
      catchError(err => throwError(() => this.toSearchError(err)))
    );
  }

  /** Detalle por id con `_search` + `ids`: `_doc` no funciona sobre un alias con varios índices. */
  getById(index: MetaIndexName, docId: string): Observable<MetaRecord> {
    const body = OpenSearchQueryBuilder.byIdBody(docId);
    return this.http.post<OsResponse<any>>(this.url(index, '_search'), body).pipe(
      map(res => {
        const hit = res.hits?.hits?.[0];
        if (!hit) {
          throw new MetadataSearchError('not_found', `El registro "${docId}" no existe en "${index}"`);
        }
        return MetadataMapper.toDomain(index, hit);
      }),
      catchError(err => throwError(() => this.toSearchError(err)))
    );
  }

  // ── Respuestas y errores ───────────────────────────────────────────────────

  private parseFilterOptions(aggs: any): MetaFilterOptions {
    const options = defaultFilterOptions();
    if (!aggs) return options;
    const keys = (agg: any): string[] => (agg?.buckets || []).map((b: any) => String(b.key));

    options.tipoObjeto = keys(aggs.tipo_objeto_vals);
    options.edades = keys(aggs.edad_vals);
    options.generos = keys(aggs.genero_vals);
    options.reconocimientos = keys(aggs.reconocimiento_vals);
    options.marcas = keys(aggs.marca_vals);
    options.modelosVehiculo = keys(aggs.modelo_vehiculo_vals);
    options.colores = keys(aggs.colores_nested?.color_vals);
    options.posturas = keys(aggs.posturas_nested?.postura_vals);

    const stats = aggs.confiabilidad_stats;
    if (stats) {
      options.confiabilidadStats = {
        min: typeof stats.min === 'number' ? stats.min : 0,
        max: typeof stats.max === 'number' ? stats.max : 1
      };
    }
    return options;
  }

  /** Una respuesta cortada por `timeout` trae resultados parciales: se trata como error. */
  private assertComplete(res: OsResponse<any> & { timed_out?: boolean }): void {
    if (res?.timed_out) {
      throw new MetadataSearchError('timeout', 'OpenSearch no terminó la búsqueda a tiempo');
    }
  }

  private toSearchError(err: unknown): MetadataSearchError {
    if (err instanceof MetadataSearchError) return err;
    const status = err instanceof HttpErrorResponse ? err.status : (err as any)?.status;
    const message = err instanceof HttpErrorResponse ? err.message : String((err as any)?.message || err);
    if (status === 404) return new MetadataSearchError('not_found', message);
    // 403 de OpenSearch: el rol de solo lectura no incluye ese alias (el 401 de sesión lo resuelve nginx)
    if (status === 403) return new MetadataSearchError('forbidden', message);
    if (status === 400) return new MetadataSearchError('invalid_query', message);
    if (status === 408 || status === 504) return new MetadataSearchError('timeout', message);
    return new MetadataSearchError('unavailable', message);
  }
}
