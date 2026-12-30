import {
  MetaFilterState, NON_MATCH_RECOGNITION_PREFIXES, filtersForIndex, normalizeRecognitionText
} from '../../core/domain/entities/metadata.filters.models';
import { MetaIndexName } from '../../core/domain/entities/metadata.models';
import {
  MetadataSearchOptions, MetadataSearchScope, MetadataTimeRange, SearchCursor
} from '../../core/domain/repositories/metadata.repository';
import { parsePeruvianPlateWildcard } from '../../core/utils/peru-plate.util';

/** Conteo acotado: por encima del tope OpenSearch responde `relation: "gte"`. */
export const TOTAL_HITS_CAP = 10000;
/** Tope de documentos por petición (`index.max_result_window`). */
export const MAX_HITS_PER_REQUEST = 10000;
export const MAX_PAGE_SIZE = 500;
export const SEARCH_TIMEOUT = '10s';
/** Ventana de los menús de filtros sin rango explícito (fecha relativa de OpenSearch). */
export const CATALOG_DEFAULT_WINDOW = 'now-24h';
export const MAX_EXCLUDED_IDS = 500;

/** Orden estable para `search_after`: fecha y desempate por objeto de imagen (nunca `_id`). */
export const SEARCH_SORT = [
  { timestamp: { order: 'desc' } },
  { img_minio_object_name: { order: 'asc', unmapped_type: 'keyword' } }
];

/** Los listados no necesitan el vector de características. */
export const LIST_SOURCE = { excludes: ['embedding'] };

/**
 * DSL de OpenSearch para metadatos: funciones puras y sin estado. El repositorio solo envía
 * estos cuerpos e interpreta las respuestas; ninguna otra capa conoce el DSL.
 *
 * Criterios sobre el campo keyword real (sin `.keyword`, sin variantes de mayúsculas ni
 * fuzzy; `wildcard` solo para placas con `*`); la misma semántica aplica `matchesMetadataFilters` en el navegador.
 */
export class OpenSearchQueryBuilder {
  /** Único punto que arma los nombres de alias: `<familia>`, `<familia>-recientes` o `<familia>-historico`. */
  static aliasFor(index: MetaIndexName, scope: MetadataSearchScope = 'familia'): string {
    return scope === 'familia' ? index : `${index}-${scope}`;
  }

  /** Tamaño de página entre 0 y `MAX_PAGE_SIZE`; 0 pide solo el conteo. */
  static pageSize(size: number): number {
    return Math.min(Math.max(0, Math.floor(size) || 0), MAX_PAGE_SIZE);
  }

  /** Conteo exacto, sin documentos ni tope de `track_total_hits`. */
  static countBody(index: MetaIndexName, filters: MetaFilterState, options?: MetadataSearchOptions): Record<string, unknown> {
    return {
      size: 0,
      track_total_hits: true,
      timeout: SEARCH_TIMEOUT,
      query: OpenSearchQueryBuilder.query(index, filters, options)
    };
  }

  /** Página de resultados ordenada, con conteo acotado y `search_after` cuando hay cursor. */
  static searchBody(
    index: MetaIndexName,
    filters: MetaFilterState,
    cursor: SearchCursor | null,
    size: number,
    options?: MetadataSearchOptions
  ): Record<string, unknown> {
    return {
      size,
      track_total_hits: TOTAL_HITS_CAP,
      timeout: SEARCH_TIMEOUT,
      _source: LIST_SOURCE,
      sort: SEARCH_SORT,
      query: OpenSearchQueryBuilder.query(index, filters, options),
      ...(cursor ? { search_after: cursor } : {})
    };
  }

  /** Salto de cursor: solo valores `sort`, sin documentos ni conteo. */
  static skipBody(query: unknown, after: SearchCursor | null, size: number): Record<string, unknown> {
    return {
      size,
      track_total_hits: false,
      timeout: SEARCH_TIMEOUT,
      _source: false,
      sort: SEARCH_SORT,
      query,
      ...(after ? { search_after: after } : {})
    };
  }

  /** Menús de filtros: sin rango explícito, las últimas 24 h de la familia; nunca todo el alias. */
  static catalogBody(index: MetaIndexName, range: MetadataTimeRange): Record<string, unknown> {
    const timeRange = OpenSearchQueryBuilder.timestampRange(range.desde, range.hasta) ?? { gte: CATALOG_DEFAULT_WINDOW };
    return {
      size: 0,
      track_total_hits: false,
      timeout: SEARCH_TIMEOUT,
      query: { range: { timestamp: timeRange } },
      aggs: OpenSearchQueryBuilder.catalogAggs(index)
    };
  }

  /** Documento más antiguo retenido en la familia. */
  static oldestTimestampBody(): Record<string, unknown> {
    return {
      size: 0,
      track_total_hits: false,
      timeout: SEARCH_TIMEOUT,
      aggs: { min_ts: { min: { field: 'timestamp' } } }
    };
  }

  /**
   * `GET /{alias}/_doc/{id}` falla sobre un alias con varios índices; la consulta `ids`
   * funciona igual para registros del índice legado y de los índices nuevos.
   */
  /** Solo el vector guardado de un registro. */
  static embeddingByIdBody(docId: string): Record<string, unknown> {
    return {
      size: 1,
      track_total_hits: false,
      _source: ['embedding'],
      query: { ids: { values: [docId] } }
    };
  }

  /**
   * k-NN sobre el vector guardado, sin otros criterios: el motor (nmslib) no admite `filter` dentro
   * de `knn`. Los demás filtros se aplican después sobre estos resultados, como en la búsqueda por imagen.
   */
  static similarByEmbeddingBody(embedding: number[], size: number): Record<string, unknown> {
    return {
      size,
      track_total_hits: false,
      timeout: SEARCH_TIMEOUT,
      _source: LIST_SOURCE,
      query: { knn: { embedding: { vector: embedding, k: size } } }
    };
  }

  static byIdBody(docId: string): Record<string, unknown> {
    return {
      size: 1,
      track_total_hits: false,
      _source: LIST_SOURCE,
      query: { ids: { values: [docId] } }
    };
  }

  static query(index: MetaIndexName, filters: MetaFilterState, options?: MetadataSearchOptions): unknown {
    const clauses = OpenSearchQueryBuilder.filterClauses(index, filters, options);
    return clauses.length > 0 ? { bool: { filter: clauses } } : { match_all: {} };
  }

  /**
   * Una cláusula por criterio activo, todas en contexto `filter` (sin puntuación). Los filtros que
   * no existen en la familia se ignoran (`filtersForIndex`) en lugar de vaciar la búsqueda.
   */
  static filterClauses(index: MetaIndexName, rawFilters: MetaFilterState, options?: MetadataSearchOptions): unknown[] {
    const filters = filtersForIndex(index, rawFilters);
    const clauses: unknown[] = [];
    const push = (clause: unknown | null) => { if (clause) clauses.push(clause); };

    push(anyOfIgnoringCase('tipo_objeto', filters.tipoObjeto));
    push(anyOfIgnoringCase('edad', filters.edad));
    push(anyOfIgnoringCase('genero', filters.genero));
    push(anyOfIgnoringCase('camara', filters.camaras));
    push(anyOfIgnoringCase('marca', filters.marca));
    push(anyOfIgnoringCase('modelo_vehiculo', filters.modeloVehiculo));

    push(anyOf((filters.reconocimiento || []).flatMap(v => recognitionClauses(v))));

    const colors = anyOfIgnoringCase('colores.color_text', filters.colores);
    if (colors) push({ nested: { path: 'colores', query: colors, ignore_unmapped: true } });

    const posturas = anyOfIgnoringCase('posturas.postura', filters.posturas);
    if (posturas) push({ nested: { path: 'posturas', query: posturas, ignore_unmapped: true } });

    if (filters.confiabilidadMin > 0 || filters.confiabilidadMax < 1) {
      push({ range: { confiabilidad: { gte: filters.confiabilidadMin, lte: filters.confiabilidadMax } } });
    }

    // El techo del snapshot acota "hasta" para que la paginación no se desplace con registros nuevos
    let hasta: Date | null = filters.timestampHasta ? new Date(filters.timestampHasta) : null;
    const snapshot = options?.snapshotHasta ? new Date(options.snapshotHasta) : null;
    if (snapshot && !isNaN(snapshot.getTime()) && (!hasta || snapshot.getTime() < hasta.getTime())) {
      hasta = snapshot;
    }
    const timeRange = OpenSearchQueryBuilder.timestampRange(filters.timestampDesde, hasta);
    if (timeRange) push({ range: { timestamp: timeRange } });

    if (options?.excludeIds?.length) {
      push({ bool: { must_not: [{ ids: { values: options.excludeIds.slice(0, MAX_EXCLUDED_IDS) } }] } });
    }

    const q = (filters.search || '').trim();
    if (q) {
      const variants = prefixVariants(q);
      push(anyOf(['camara', 'reconocimiento', 'tipo_objeto'].flatMap(field =>
        variants.map(v => prefixIgnoringCase(field, v))
      )));
    }

    if (filters.coincidenciaFiltro === 'coincidencia' || filters.coincidenciaFiltro === 'sin_coincidencia') {
      const nonMatch = {
        bool: {
          should: [
            { bool: { must_not: [{ exists: { field: 'reconocimiento' } }] } },
            { term: { reconocimiento: '' } },
            ...NON_MATCH_RECOGNITION_PREFIXES.map(p => prefixIgnoringCase('reconocimiento', p))
          ],
          minimum_should_match: 1
        }
      };
      push(filters.coincidenciaFiltro === 'sin_coincidencia' ? nonMatch : { bool: { must_not: [nonMatch] } });
    }

    return clauses;
  }

  /** Rango ISO de `timestamp`; null si no hay ningún límite válido. */
  static timestampRange(desde: Date | null | undefined, hasta: Date | null | undefined): Record<string, string> | null {
    const range: Record<string, string> = {};
    const from = desde ? new Date(desde) : null;
    const to = hasta ? new Date(hasta) : null;
    if (from && !isNaN(from.getTime())) range['gte'] = from.toISOString();
    if (to && !isNaN(to.getTime())) range['lte'] = to.toISOString();
    return Object.keys(range).length > 0 ? range : null;
  }

  /** Menús sobre campos keyword; las cámaras salen de la API (`/frontend/cameras/`). */
  static catalogAggs(index: MetaIndexName): Record<string, unknown> {
    const aggs: Record<string, unknown> = {
      confiabilidad_stats: { stats: { field: 'confiabilidad' } },
      colores_nested: {
        nested: { path: 'colores' },
        aggs: { color_vals: { terms: { field: 'colores.color_text', size: 100 } } }
      }
    };

    if (index === 'personas' || index === 'vehiculos' || index === 'otros') {
      aggs['tipo_objeto_vals'] = { terms: { field: 'tipo_objeto', size: 100 } };
    }
    if (index === 'personas' || index === 'rostros') {
      aggs['edad_vals'] = { terms: { field: 'edad', size: 50 } };
      aggs['genero_vals'] = { terms: { field: 'genero', size: 10 } };
    }
    if (index === 'vehiculos' || index === 'rostros') {
      aggs['reconocimiento_vals'] = { terms: { field: 'reconocimiento', size: 1000 } };
    }
    if (index === 'vehiculos') {
      aggs['marca_vals'] = { terms: { field: 'marca', size: 200 } };
      aggs['modelo_vehiculo_vals'] = { terms: { field: 'modelo_vehiculo', size: 500 } };
    }
    if (index === 'personas') {
      aggs['posturas_nested'] = {
        nested: { path: 'posturas' },
        aggs: { postura_vals: { terms: { field: 'posturas.postura', size: 100 } } }
      };
    }
    return aggs;
  }
}

/** Texto tal cual y sin espacios ni guiones ("ABC-123" → "ABC-123", "ABC123"). */
function prefixVariants(raw: string): string[] {
  const value = (raw || '').trim();
  if (!value) return [];
  const normalized = normalizeRecognitionText(value);
  return normalized && normalized !== value ? [value, normalized] : [value];
}

/** Las placas se guardan sin guion: con comodines basta el patrón limpio. En `wildcard`, `?` es un carácter y `*`, el resto. */
function recognitionClauses(raw: string): unknown[] {
  const wildcard = parsePeruvianPlateWildcard(raw);
  if (!wildcard) return prefixVariants(raw).map(v => prefixIgnoringCase('reconocimiento', v));
  const value = wildcard.pattern.replace(/\*/g, '?') + (wildcard.incomplete ? '*' : '');
  return [{ wildcard: { reconocimiento: { value, case_insensitive: true } } }];
}

function termIgnoringCase(field: string, value: string): unknown {
  return { term: { [field]: { value, case_insensitive: true } } };
}

function prefixIgnoringCase(field: string, value: string): unknown {
  return { prefix: { [field]: { value, case_insensitive: true } } };
}

function anyOfIgnoringCase(field: string, values: string[] | null | undefined): unknown | null {
  const unique = Array.from(new Set((values || []).map(v => String(v ?? '').trim()).filter(Boolean)));
  return anyOf(unique.map(v => termIgnoringCase(field, v)));
}

function anyOf(clauses: unknown[]): unknown | null {
  if (clauses.length === 0) return null;
  if (clauses.length === 1) return clauses[0];
  return { bool: { should: clauses, minimum_should_match: 1 } };
}
