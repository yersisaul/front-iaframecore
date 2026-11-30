import { Injectable, inject } from '@angular/core';
import { LoggerService } from '../../core/services/logger.service';
import { HttpClient } from '@angular/common/http';
import { Observable, of, forkJoin, EMPTY } from 'rxjs';
import { map, catchError, expand, reduce } from 'rxjs/operators';
import { MetaFilterState, MetaFilterOptions, defaultFilterOptions } from '../../core/domain/entities/metadata.filters.models';
import { MetaIndexName, MetaRecord, MetaIndexInfo, MetaRostro } from '../../core/domain/entities/metadata.models';
import { IMetadataRepository, MetadataSearchOptions, MetadataSearchResult } from '../../core/domain/repositories/metadata.repository';
import { MetadataMapper } from '../mappers/metadata.mapper';
import { OsResponse } from './dtos/opensearch-response.dto';
import { AppEnvironment } from '../../core/config/app-environment';
import { parseUtcDate } from '../../core/utils/date-utils';
import { toEpochMs } from '../../core/utils/nx-timestamp.utils';

interface InternalMetadataSearchResult extends MetadataSearchResult {
  lastSort?: any[];
}

@Injectable({
  providedIn: 'root'
})
export class OpenSearchRepository implements IMetadataRepository {
  private readonly logger = inject(LoggerService);
  constructor(private http: HttpClient) { }

  getAvailableIndices(): Observable<MetaIndexInfo[]> {
    const validNames: MetaIndexName[] = ['personas', 'vehiculos', 'rostros', 'otros'];
    const countRequests = validNames.map(name =>
      this.http.post<OsResponse<any>>(`${AppEnvironment.openSearchBaseUrl}/${name}/_search`, {
        track_total_hits: true,
        size: 0
      }).pipe(
        map(res => {
          let count = 0;
          if (res.hits?.total) {
            count = typeof res.hits.total === 'number' ? res.hits.total : (res.hits.total.value || 0);
          }
          return { name, count };
        }),
        catchError(err => {
          this.logger.warn(`[OpenSearchRepository] No se pudo consultar _search para índice "${name}":`, err);
          return of({ name, count: 0 });
        })
      )
    );

    return forkJoin(countRequests);
  }

  search(
    index: MetaIndexName,
    filters: MetaFilterState,
    page: number,
    pageSize: number,
    options?: MetadataSearchOptions
  ): Observable<MetadataSearchResult> {
    if (pageSize >= 10000 || pageSize <= 0) {
      return this.fetchAllMetadataInRange(index, filters, options);
    }
    return this.searchPage(index, filters, page, pageSize, options);
  }

  private fetchAllMetadataInRange(
    index: MetaIndexName,
    filters: MetaFilterState,
    options?: MetadataSearchOptions
  ): Observable<MetadataSearchResult> {
    const fetchChunkSize = 5000;

    return this.searchPageWithSearchAfter(index, filters, fetchChunkSize, null, options).pipe(
      expand(prevResult => {
        const currentCount = prevResult.records.length;
        if (currentCount === 0 || currentCount >= prevResult.total || !prevResult.lastSort) {
          return EMPTY;
        }
        return this.searchPageWithSearchAfter(index, filters, fetchChunkSize, prevResult.lastSort, options).pipe(
          map(nextResult => ({
            records: [...prevResult.records, ...nextResult.records],
            total: nextResult.total,
            filterOptions: nextResult.filterOptions,
            lastSort: nextResult.lastSort
          }))
        );
      }),
      reduce((acc, current) => current)
    );
  }

  private searchPageWithSearchAfter(
    index: MetaIndexName,
    filters: MetaFilterState,
    pageSize: number,
    searchAfter: any[] | null,
    options?: MetadataSearchOptions
  ): Observable<InternalMetadataSearchResult> {
    const mustFilters = this.buildMustFilters(index, filters, options);
    const aggs = this.buildAggs(index);

    const queryBody: any = {
      track_total_hits: true,
      size: pageSize,
      sort: [
        { timestamp: { order: 'desc' } }
      ],
      query: mustFilters.length > 0 ? { bool: { filter: mustFilters } } : { match_all: {} },
      aggs: aggs
    };

    if (searchAfter) {
      queryBody.search_after = searchAfter;
    }

    return this.http.post<OsResponse<any>>(`${AppEnvironment.openSearchBaseUrl}/${index}/_search`, queryBody).pipe(
      map(res => {
        const hits = res.hits?.hits || [];
        const records = hits.map((h: any) => MetadataMapper.toDomain(index, h));
        let total = 0;
        if (res.hits?.total) {
          total = typeof res.hits.total === 'number' ? res.hits.total : res.hits.total.value;
        }
        const lastHit = hits[hits.length - 1];
        const lastSort = lastHit ? lastHit.sort : undefined;

        return {
          records,
          total,
          filterOptions: this.parseFilterOptions(res.aggregations),
          lastSort
        };
      }),
      catchError(err => {
        this.logger.error(`Error fetching metadata chunk from index "${index}":`, err);
        return of({
          records: [],
          total: 0,
          filterOptions: defaultFilterOptions()
        });
      })
    );
  }

  private searchPage(
    index: MetaIndexName,
    filters: MetaFilterState,
    page: number,
    pageSize: number,
    options?: MetadataSearchOptions
  ): Observable<MetadataSearchResult> {
    const mustFilters = this.buildMustFilters(index, filters, options);
    const aggs = this.buildAggs(index);

    let queryBody: any;
    if (filters.imageEmbedding && filters.imageEmbedding.length > 0) {
      queryBody = {
        track_total_hits: true,
        from: (page - 1) * pageSize,
        size: pageSize,
        query: {
          knn: {
            embedding: {
              vector: filters.imageEmbedding,
              k: Math.max(100, (page * pageSize) + pageSize),
              ...(mustFilters.length > 0 ? { filter: { bool: { filter: mustFilters } } } : {})
            }
          }
        },
        aggs: aggs
      };
    } else {
      queryBody = {
        track_total_hits: true,
        from: (page - 1) * pageSize,
        size: pageSize,
        sort: [
          { timestamp: { order: 'desc' } }
        ],
        query: mustFilters.length > 0 ? { bool: { filter: mustFilters } } : { match_all: {} },
        aggs: aggs
      };
    }

    const fallbackQuery = {
      track_total_hits: true,
      from: (page - 1) * pageSize,
      size: pageSize,
      sort: [
        { timestamp: { order: 'desc' } }
      ],
      query: mustFilters.length > 0 ? { bool: { filter: mustFilters } } : { match_all: {} }
    };

    const parseResult = (res: OsResponse<any>): MetadataSearchResult => {
      const hits = res.hits?.hits || [];
      const records = hits.map((h: any) => MetadataMapper.toDomain(index, h));
      let total = 0;
      if (res.hits?.total) {
        total = typeof res.hits.total === 'number' ? res.hits.total : res.hits.total.value;
      }
      return { records, total, filterOptions: this.parseFilterOptions(res.aggregations) };
    };

    return this.http.post<OsResponse<any>>(`${AppEnvironment.openSearchBaseUrl}/${index}/_search`, queryBody).pipe(
      map(res => parseResult(res)),
      catchError(err => {
        this.logger.warn(`[OpenSearch] Query falló en índice "${index}" (${err?.status || err?.message}). Intentando consulta simplificada sin agregaciones...`);
        return this.http.post<OsResponse<any>>(`${AppEnvironment.openSearchBaseUrl}/${index}/_search`, fallbackQuery).pipe(
          map(res => ({ ...parseResult(res), filterOptions: defaultFilterOptions() })),
          catchError(err2 => {
            this.logger.error(`[OpenSearch] Consulta en índice "${index}" falló:`, err2?.error || err2);
            return of<MetadataSearchResult>({ records: [], total: 0, filterOptions: defaultFilterOptions() });
          })
        );
      })
    );
  }


  private buildMustFilters(index: MetaIndexName, filters: MetaFilterState, options?: MetadataSearchOptions): any[] {
    const mustFilters: any[] = [];

    if (filters.tipoObjeto && filters.tipoObjeto.length > 0) {
      mustFilters.push(this.buildTermsFilter('tipo_objeto', filters.tipoObjeto));
    }

    if (filters.edad && filters.edad.length > 0) {
      mustFilters.push(this.buildTermsFilter('edad', filters.edad));
    }

    if (filters.genero && filters.genero.length > 0) {
      mustFilters.push(this.buildTermsFilter('genero', filters.genero));
    }

    if (filters.reconocimiento && filters.reconocimiento.length > 0) {
      const allVariants = new Set<string>();
      const wildcards: any[] = [];

      filters.reconocimiento.forEach(rawVal => {
        const val = (rawVal || '').trim();
        if (!val) return;
        const valClean = val.replace(/[^A-Za-z0-9]/g, '');
        const variants = [
          val,
          val.toLowerCase(),
          val.toUpperCase(),
          valClean,
          valClean.toLowerCase(),
          valClean.toUpperCase()
        ].filter(Boolean);

        variants.forEach(v => {
          allVariants.add(v);
          wildcards.push({ wildcard: { 'reconocimiento.keyword': { value: `*${v}*`, case_insensitive: true } } });
          wildcards.push({ wildcard: { 'reconocimiento': { value: `*${v}*`, case_insensitive: true } } });
        });
      });

      if (allVariants.size > 0) {
        const variantsArr = Array.from(allVariants);
        const shouldClause: any[] = [
          { terms: { 'reconocimiento': variantsArr } },
          { terms: { 'reconocimiento.keyword': variantsArr } },
          ...wildcards
        ];

        mustFilters.push({
          bool: {
            should: shouldClause,
            minimum_should_match: 1
          }
        });
      }
    }

    if (filters.colores && filters.colores.length > 0) {
      const rawList = Array.isArray(filters.colores) ? filters.colores : [filters.colores];
      const expandedVariants = new Set<string>();
      rawList.forEach(v => {
        const s = String(v).trim();
        if (!s) return;
        expandedVariants.add(s);
        expandedVariants.add(s.toLowerCase());
        expandedVariants.add(s.toUpperCase());
        expandedVariants.add(s.charAt(0).toUpperCase() + s.slice(1).toLowerCase());
      });
      const variantsList = Array.from(expandedVariants);

      mustFilters.push({
        bool: {
          should: [
            // 1. Mapeo Nested (si el índice tiene colores como nested)
            {
              nested: {
                path: 'colores',
                query: {
                  bool: {
                    should: [
                      { terms: { 'colores.color_text': variantsList } },
                      { terms: { 'colores.color_text.keyword': variantsList } },
                      { match: { 'colores.color_text': variantsList.join(' ') } }
                    ],
                    minimum_should_match: 1
                  }
                },
                ignore_unmapped: true
              }
            },
            // 2. Mapeo Object / Array estándar (no nested)
            { terms: { 'colores.color_text': variantsList } },
            { terms: { 'colores.color_text.keyword': variantsList } },
            { terms: { 'colores.color': variantsList } },
            { terms: { 'colores.color.keyword': variantsList } },
            { terms: { 'color_text': variantsList } },
            { terms: { 'color_text.keyword': variantsList } },
            { terms: { 'color': variantsList } },
            { terms: { 'color.keyword': variantsList } },
            { terms: { 'tez': variantsList } },
            { terms: { 'tez.keyword': variantsList } },
            { match: { 'colores.color_text': variantsList.join(' ') } }
          ],
          minimum_should_match: 1
        }
      });
    }

    if (filters.posturas && filters.posturas.length > 0 && index === 'personas') {
      const rawPosturas = Array.isArray(filters.posturas) ? filters.posturas : [filters.posturas];
      const expandedPosturas = new Set<string>();
      rawPosturas.forEach(v => {
        const s = String(v).trim();
        if (!s) return;
        expandedPosturas.add(s);
        expandedPosturas.add(s.toLowerCase());
        expandedPosturas.add(s.toUpperCase());
        expandedPosturas.add(s.charAt(0).toUpperCase() + s.slice(1).toLowerCase());
      });
      const posturasList = Array.from(expandedPosturas);

      mustFilters.push({
        bool: {
          should: [
            {
              nested: {
                path: 'posturas',
                query: {
                  bool: {
                    should: [
                      { terms: { 'posturas.postura': posturasList } },
                      { terms: { 'posturas.postura.keyword': posturasList } }
                    ],
                    minimum_should_match: 1
                  }
                },
                ignore_unmapped: true
              }
            },
            { terms: { 'posturas.postura': posturasList } },
            { terms: { 'posturas.postura.keyword': posturasList } },
            { terms: { 'postura': posturasList } },
            { terms: { 'postura.keyword': posturasList } }
          ],
          minimum_should_match: 1
        }
      });
    }

    if (filters.camaras && filters.camaras.length > 0) {
      mustFilters.push(this.buildTermsFilter('camara', filters.camaras));
    }

    const confiabilidadIsFiltered = filters.confiabilidadMin > 0 || filters.confiabilidadMax < 1;
    if (confiabilidadIsFiltered) {
      mustFilters.push({
        range: {
          confiabilidad: {
            gte: filters.confiabilidadMin,
            lte: filters.confiabilidadMax
          }
        }
      });
    }

    const timestampRange: any = {};
    if (filters.timestampDesde) {
      timestampRange.gte = filters.timestampDesde.toISOString();
    }
    let effectiveHasta: Date | null = filters.timestampHasta ? new Date(filters.timestampHasta) : null;
    if (options?.snapshotHasta) {
      const snapDate = new Date(options.snapshotHasta);
      if (!isNaN(snapDate.getTime()) && (!effectiveHasta || snapDate.getTime() < effectiveHasta.getTime())) {
        effectiveHasta = snapDate;
      }
    }
    if (effectiveHasta) {
      timestampRange.lte = effectiveHasta.toISOString();
    }
    if (Object.keys(timestampRange).length > 0) {
      mustFilters.push({ range: { timestamp: timestampRange } });
    }

    if (options?.excludeIds && options.excludeIds.length > 0) {
      mustFilters.push({
        bool: {
          must_not: [
            { ids: { values: options.excludeIds.slice(0, 500) } }
          ]
        }
      });
    }

    if (filters.search && filters.search.trim()) {
      const q = filters.search.trim();
      const escapedQ = q.replace(/[-[\]{}()*+?View^$|#\\]/g, '\\$&');

      mustFilters.push({
        bool: {
          should: [
            // 1.ª prioridad — nombre de cámara
            { wildcard: { 'camara': { value: `*${q}*`, case_insensitive: true } } },
            { wildcard: { 'camara.keyword': { value: `*${q}*`, case_insensitive: true } } },
            // 2.ª prioridad — reconocimiento (nombre de persona o placa)
            { wildcard: { 'reconocimiento': { value: `*${q}*`, case_insensitive: true } } },
            { wildcard: { 'reconocimiento.keyword': { value: `*${q}*`, case_insensitive: true } } },
            // 3.ª prioridad — tipo de objeto
            { wildcard: { 'tipo_objeto': { value: `*${q}*`, case_insensitive: true } } },
            { wildcard: { 'tipo_objeto.keyword': { value: `*${q}*`, case_insensitive: true } } },

            {
              multi_match: {
                query: q,
                fields: [
                  'camara^3',
                  'camara.keyword^3',
                  'reconocimiento^2',
                  'reconocimiento.keyword^2',
                  'tipo_objeto',
                  'tipo_objeto.keyword'
                ],
                type: 'best_fields',
                fuzziness: 'AUTO'
              }
            },

            {
              query_string: {
                query: `*${escapedQ}*`,
                fields: [
                  'camara^3',
                  'camara.keyword^3',
                  'reconocimiento^2',
                  'reconocimiento.keyword^2',
                  'tipo_objeto',
                  'tipo_objeto.keyword'
                ],
                default_operator: 'OR',
                analyze_wildcard: true
              }
            }
          ],
          minimum_should_match: 1
        }
      });
    }

    if (index === 'rostros' && filters.coincidenciaFiltro && filters.coincidenciaFiltro !== 'all') {
      const nonMatchTerms = [
        '',
        'desconocido', 'Desconocido', 'DESCONOCIDO',
        'pendiente', 'Pendiente', 'PENDIENTE',
        'unknown', 'Unknown', 'UNKNOWN',
        'none', 'None', 'NONE',
        'null', 'NULL',
        'sin coincidencia', 'Sin Coincidencia', 'sin_coincidencia', 'SIN_COINCIDENCIA',
        'no match', 'No Match', 'no_match', 'NO_MATCH',
        'n/a', 'N/A', '-'
      ];

      const nonMatchWildcards = [
        { wildcard: { 'reconocimiento.keyword': { value: '*desconocid*', case_insensitive: true } } },
        { wildcard: { 'reconocimiento.keyword': { value: '*pendient*', case_insensitive: true } } },
        { wildcard: { 'reconocimiento.keyword': { value: '*unknown*', case_insensitive: true } } },
        { wildcard: { 'reconocimiento': { value: '*desconocid*', case_insensitive: true } } },
        { wildcard: { 'reconocimiento': { value: '*pendient*', case_insensitive: true } } }
      ];

      if (filters.coincidenciaFiltro === 'coincidencia') {
        mustFilters.push({
          bool: {
            must: [
              { exists: { field: 'reconocimiento' } }
            ],
            must_not: [
              { terms: { 'reconocimiento.keyword': nonMatchTerms } },
              { terms: { 'reconocimiento': ['desconocido', 'pendiente', 'unknown', 'none', 'null', 'sin_coincidencia', 'no_match'] } },
              ...nonMatchWildcards
            ]
          }
        });
      } else if (filters.coincidenciaFiltro === 'sin_coincidencia') {
        mustFilters.push({
          bool: {
            should: [
              { bool: { must_not: { exists: { field: 'reconocimiento' } } } },
              { terms: { 'reconocimiento.keyword': nonMatchTerms } },
              { terms: { 'reconocimiento': ['desconocido', 'pendiente', 'unknown', 'none', 'null', 'sin_coincidencia', 'no_match'] } },
              ...nonMatchWildcards
            ],
            minimum_should_match: 1
          }
        });
      }
    }

    return mustFilters;
  }

  private buildAggs(index: MetaIndexName): any {
    const innerAggs: any = {};

    innerAggs.camara_vals = { terms: { field: 'camara', size: 1000 } };
    innerAggs.confiabilidad_stats = { stats: { field: 'confiabilidad' } };

    // Colores como campo nested en personas, vehiculos, rostros, otros
    innerAggs.colores_nested = {
      nested: { path: 'colores' },
      aggs: {
        color_vals: { terms: { field: 'colores.color_text', size: 100 } },
        color_vals_raw: { terms: { field: 'colores.color_text', size: 100 } }
      }
    };

    if (index === 'personas') {
      innerAggs.tipo_objeto_vals = { terms: { field: 'tipo_objeto', size: 100 } };
      innerAggs.edad_vals = { terms: { field: 'edad', size: 50 } };
      innerAggs.genero_vals = { terms: { field: 'genero', size: 10 } };
      innerAggs.posturas_nested = {
        nested: { path: 'posturas' },
        aggs: {
          postura_vals: { terms: { field: 'posturas.postura', size: 100 } },
          postura_vals_raw: { terms: { field: 'posturas.postura', size: 100 } }
        }
      };
    } else if (index === 'vehiculos') {
      innerAggs.tipo_objeto_vals = { terms: { field: 'tipo_objeto', size: 100 } };
      innerAggs.reconocimiento_vals = { terms: { field: 'reconocimiento', size: 1000 } };
    } else if (index === 'rostros') {
      innerAggs.edad_vals = { terms: { field: 'edad', size: 50 } };
      innerAggs.genero_vals = { terms: { field: 'genero', size: 10 } };
      innerAggs.reconocimiento_vals = { terms: { field: 'reconocimiento', size: 1000 } };
    } else if (index === 'otros') {
      innerAggs.tipo_objeto_vals = { terms: { field: 'tipo_objeto', size: 100 } };
    }

    return {
      global_options: {
        global: {},
        aggs: innerAggs
      }
    };
  }

  private parseFilterOptions(aggs: any): MetaFilterOptions {
    const options = defaultFilterOptions();
    if (!aggs) return options;

    const source = aggs.global_options || aggs;

    if (source.tipo_objeto_vals && source.tipo_objeto_vals.buckets) {
      options.tipoObjeto = source.tipo_objeto_vals.buckets.map((b: any) => b.key);
    }
    if (source.edad_vals && source.edad_vals.buckets) {
      options.edades = source.edad_vals.buckets.map((b: any) => b.key);
    }
    if (source.genero_vals && source.genero_vals.buckets) {
      options.generos = source.genero_vals.buckets.map((b: any) => b.key);
    }
    if (source.camara_vals && source.camara_vals.buckets) {
      options.camaras = source.camara_vals.buckets.map((b: any) => b.key);
    }
    if (source.reconocimiento_vals && source.reconocimiento_vals.buckets) {
      options.reconocimientos = source.reconocimiento_vals.buckets.map((b: any) => b.key);
    }

    // Extracción tolerante de opciones de color
    const colorBuckets = source.colores_nested?.color_vals?.buckets ||
      source.colores_nested?.color_vals_raw?.buckets ||
      source.colores_vals?.buckets ||
      source.colores_vals_raw?.buckets;
    if (colorBuckets && colorBuckets.length > 0) {
      options.colores = colorBuckets.map((b: any) => b.key);
    }

    // Extracción tolerante de opciones de postura
    const posturaBuckets = source.posturas_nested?.postura_vals?.buckets ||
      source.posturas_nested?.postura_vals_raw?.buckets ||
      source.postura_vals?.buckets ||
      source.postura_vals_raw?.buckets;
    if (posturaBuckets && posturaBuckets.length > 0) {
      options.posturas = posturaBuckets.map((b: any) => b.key);
    }

    const confStats = source.confiabilidad_stats || aggs.confiabilidad_stats;
    if (confStats) {
      options.confiabilidadStats = {
        min: typeof confStats.min === 'number' ? confStats.min : 0,
        max: typeof confStats.max === 'number' ? confStats.max : 1
      };
    }

    return options;
  }

  searchFacesByImage(file: File, size: number = 100): Observable<MetaRostro[]> {
    const safeSize = Math.min(Math.max(1, size || 100), 100);
    const formData = new FormData();
    formData.append('file', file, file.name);

    return this.http.post<any[]>(`${AppEnvironment.apiUrl}/frontend/extra/search_faces_by_img?size=${safeSize}`, formData).pipe(
      map(items => (items || []).map((item, idx) => {
        const imgObjectName = item.img_minio_object_name || item.url_img || '';
        return {
          id: item.id || item._id || `face-img-search-${idx}-${Date.now()}`,
          camara: item.camara || '',
          camara_id: item.camara_id,
          camaraIdNx: typeof item.camara_id_nx === 'string' ? item.camara_id_nx.trim() || undefined : undefined,
          timestamp: parseUtcDate(item.timestamp),
          timestampReal: toEpochMs(item.timestamp_real),
          confiabilidad: typeof item.confiabilidad === 'number' ? item.confiabilidad : 0,
          imgMinioObjectName: imgObjectName,
          urlImg: imgObjectName,
          edad: item.edad || '',
          genero: item.genero || '',
          colores: MetadataMapper.toDomainColors(item.colores),
          reconocimiento: item.reconocimiento || '',
          embedding: Array.isArray(item.embedding) && item.embedding.length > 0 ? item.embedding : undefined
        } as MetaRostro;
      }))
    );
  }

  getById(index: MetaIndexName, docId: string): Observable<MetaRecord> {
    return this.http.get<any>(`${AppEnvironment.openSearchBaseUrl}/${index}/_doc/${docId}`).pipe(
      map(res => MetadataMapper.toDomain(index, res))
    );
  }

  private buildTermFilter(field: string, value: any): any {
    const strVal = String(value);
    const variants = Array.from(new Set([
      strVal,
      strVal.toLowerCase(),
      strVal.toUpperCase(),
      strVal.charAt(0).toUpperCase() + strVal.slice(1).toLowerCase()
    ]));

    return {
      bool: {
        should: [
          { terms: { [field]: variants } },
          { terms: { [`${field}.keyword`]: variants } },
          { term: { [field]: { value: strVal, case_insensitive: true } } },
          { term: { [`${field}.keyword`]: { value: strVal, case_insensitive: true } } }
        ],
        minimum_should_match: 1
      }
    };
  }

  private buildTermsFilter(field: string, values: any[]): any {
    const rawList = Array.isArray(values) ? values : [values];
    const expandedVariants = new Set<string>();
    rawList.forEach(v => {
      const s = String(v);
      expandedVariants.add(s);
      expandedVariants.add(s.toLowerCase());
      expandedVariants.add(s.toUpperCase());
      expandedVariants.add(s.charAt(0).toUpperCase() + s.slice(1).toLowerCase());
    });
    const variantsList = Array.from(expandedVariants);

    return {
      bool: {
        should: [
          { terms: { [field]: variantsList } },
          { terms: { [`${field}.keyword`]: variantsList } }
        ],
        minimum_should_match: 1
      }
    };
  }
}
