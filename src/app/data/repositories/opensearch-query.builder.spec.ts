import { describe, it, expect } from 'vitest';
import {
  MetaFilterState, defaultFilterState, matchesMetadataFilters, NON_MATCH_RECOGNITION_PREFIXES
} from '../../core/domain/entities/metadata.filters.models';
import {
  OpenSearchQueryBuilder, CATALOG_DEFAULT_WINDOW, LIST_SOURCE, MAX_EXCLUDED_IDS, MAX_PAGE_SIZE,
  SEARCH_SORT, SEARCH_TIMEOUT, TOTAL_HITS_CAP
} from './opensearch-query.builder';

const filtersWith = (patch: Partial<MetaFilterState>): MetaFilterState => ({ ...defaultFilterState(), ...patch });
const ci = (kind: 'term' | 'prefix', field: string, value: string) => ({ [kind]: { [field]: { value, case_insensitive: true } } });
const contains = (field: string, value: string) => ({ wildcard: { [field]: { value, case_insensitive: true } } });
const anyOf = (...clauses: unknown[]) => ({ bool: { should: clauses, minimum_should_match: 1 } });

describe('OpenSearchQueryBuilder', () => {
  describe('query', () => {
    it('uses match_all when no criterion is active', () => {
      expect(OpenSearchQueryBuilder.query('vehiculos', defaultFilterState())).toEqual({ match_all: {} });
    });

    it('wraps every criterion in a bool filter (no scoring)', () => {
      const query: any = OpenSearchQueryBuilder.query('vehiculos', filtersWith({ tipoObjeto: ['auto'] }));
      expect(query).toEqual({ bool: { filter: [ci('term', 'tipo_objeto', 'auto')] } });
    });
  });

  describe('filterClauses', () => {
    it('matches attributes and cameras with term case_insensitive, trimmed and deduplicated', () => {
      const clauses = OpenSearchQueryBuilder.filterClauses('personas', filtersWith({
        tipoObjeto: ['persona'],
        edad: ['adulto', ' adulto ', ''],
        genero: ['masculino', 'femenino'],
        camaras: ['Entrada']
      }));
      expect(clauses).toEqual([
        ci('term', 'tipo_objeto', 'persona'),
        ci('term', 'edad', 'adulto'),
        anyOf(ci('term', 'genero', 'masculino'), ci('term', 'genero', 'femenino')),
        ci('term', 'camara', 'Entrada')
      ]);
    });

    it('matches plates by "contains" and live records with the same rule', () => {
      const filters = filtersWith({ reconocimiento: ['C12'] });
      expect(OpenSearchQueryBuilder.filterClauses('vehiculos', filters)).toEqual([
        contains('reconocimiento', '*C12*')
      ]);
      const live = (reconocimiento: string) => matchesMetadataFilters({ reconocimiento } as any, filters, 'vehiculos');
      expect(['C12345', 'ABC123', 'abc123', 'A1BC12', 'AB1C23', 'C1A2', ''].filter(live)).toEqual(['C12345', 'ABC123', 'abc123', 'A1BC12']);
    });

    it('ignores an empty plate instead of matching everything with a value', () => {
      expect(OpenSearchQueryBuilder.query('vehiculos', filtersWith({ reconocimiento: [' '] }))).toEqual({ match_all: {} });
    });

    it('keeps matching face subjects by prefix', () => {
      const filters = filtersWith({ reconocimiento: ['Ana'] });
      expect(OpenSearchQueryBuilder.filterClauses('rostros', filters)).toEqual([ci('prefix', 'reconocimiento', 'Ana')]);
      const live = (reconocimiento: string) => matchesMetadataFilters({ reconocimiento } as any, filters, 'rostros');
      expect(['Ana Torres', 'Susana Ruiz'].filter(live)).toEqual(['Ana Torres']);
    });

    it('queries colors inside the nested path', () => {
      const clauses = OpenSearchQueryBuilder.filterClauses('vehiculos', filtersWith({ colores: ['rojo'] }));
      expect(clauses).toEqual([
        { nested: { path: 'colores', query: ci('term', 'colores.color_text', 'rojo'), ignore_unmapped: true } }
      ]);
    });

    it('applies postures only to personas', () => {
      const filters = filtersWith({ posturas: ['Caminando'] });
      expect(OpenSearchQueryBuilder.filterClauses('personas', filters)).toEqual([
        { nested: { path: 'posturas', query: ci('term', 'posturas.postura', 'Caminando'), ignore_unmapped: true } }
      ]);
      expect(OpenSearchQueryBuilder.filterClauses('vehiculos', filters)).toEqual([]);
    });

    it('matches vehicle brand and model with term case_insensitive', () => {
      const filters = filtersWith({ marca: ['Mazda'], modeloVehiculo: ['CX-5', 'CX-30'] });
      expect(OpenSearchQueryBuilder.filterClauses('vehiculos', filters)).toEqual([
        ci('term', 'marca', 'Mazda'),
        { bool: { should: [ci('term', 'modelo_vehiculo', 'CX-5'), ci('term', 'modelo_vehiculo', 'CX-30')], minimum_should_match: 1 } }
      ]);
    });

    it('ignores filters of another family instead of emptying the search', () => {
      // edad, genero y posturas no existen en vehículos; marca no existe en personas
      const filters = filtersWith({ edad: ['adulto'], genero: ['F'], posturas: ['Caminando'], camaras: ['Patio'] });
      expect(OpenSearchQueryBuilder.filterClauses('vehiculos', filters)).toEqual([ci('term', 'camara', 'Patio')]);
      expect(OpenSearchQueryBuilder.filterClauses('personas', filtersWith({ marca: ['Mazda'] }))).toEqual([]);
    });

    it('adds a confidence range only when it narrows 0–1', () => {
      expect(OpenSearchQueryBuilder.filterClauses('otros', filtersWith({ confiabilidadMin: 0, confiabilidadMax: 1 }))).toEqual([]);
      expect(OpenSearchQueryBuilder.filterClauses('otros', filtersWith({ confiabilidadMin: 0.5, confiabilidadMax: 1 }))).toEqual([
        { range: { confiabilidad: { gte: 0.5, lte: 1 } } }
      ]);
    });

    it('caps "hasta" with the snapshot when it is earlier', () => {
      const desde = new Date('2026-12-10T00:00:00.000Z');
      const hasta = new Date('2026-12-12T00:00:00.000Z');
      const snapshot = new Date('2026-12-11T00:00:00.000Z');
      const filters = filtersWith({ timestampDesde: desde, timestampHasta: hasta });

      expect(OpenSearchQueryBuilder.filterClauses('personas', filters, { snapshotHasta: snapshot })).toEqual([
        { range: { timestamp: { gte: desde.toISOString(), lte: snapshot.toISOString() } } }
      ]);
      expect(OpenSearchQueryBuilder.filterClauses('personas', filters, { snapshotHasta: new Date('2026-12-13T00:00:00.000Z') })).toEqual([
        { range: { timestamp: { gte: desde.toISOString(), lte: hasta.toISOString() } } }
      ]);
    });

    it(`excludes at most ${MAX_EXCLUDED_IDS} ids`, () => {
      const ids = Array.from({ length: MAX_EXCLUDED_IDS + 20 }, (_, i) => `id-${i}`);
      const [clause]: any[] = OpenSearchQueryBuilder.filterClauses('personas', defaultFilterState(), { excludeIds: ids });
      expect(clause.bool.must_not[0].ids.values).toHaveLength(MAX_EXCLUDED_IDS);
    });

    it('searches free text by "contains" on camera, recognition and object type, and live records with the same rule', () => {
      const clauses = OpenSearchQueryBuilder.filterClauses('vehiculos', filtersWith({ search: '  ent ' }));
      expect(clauses).toEqual([anyOf(
        contains('camara', '*ent*'),
        contains('reconocimiento', '*ent*'),
        contains('tipo_objeto', '*ent*')
      )]);
      const live = (record: object) => matchesMetadataFilters(record as any, filtersWith({ search: 'ent' }), 'vehiculos');
      expect(live({ camara: 'Puerta ENTRADA' })).toBe(true);
      expect(live({ camara: 'Patio', reconocimiento: 'XENT12' })).toBe(true);
      expect(live({ camara: 'Patio', reconocimiento: 'ABC123', tipoObjeto: 'auto' })).toBe(false);
    });

    it('searches free text as typed and without spaces or dashes, keeping accents', () => {
      const recognition = (search: string) => {
        const [clause]: any[] = OpenSearchQueryBuilder.filterClauses('vehiculos', filtersWith({ search }));
        return clause.bool.should.map((c: any) => c.wildcard.reconocimiento?.value).filter(Boolean);
      };
      expect(recognition('BC-12')).toEqual(['*BC-12*', '*BC12*']);
      // OpenSearch no iguala "Ú" con "ú" aunque se pida ignorar mayúsculas
      expect(recognition('PERÚ')).toEqual(['*PERÚ*', '*perú*']);
      expect(recognition('Perú')).toEqual(['*Perú*', '*perú*', '*PERÚ*']);
    });

    it('treats "*", "?" and "\\" in free text as literal characters', () => {
      const [clause]: any[] = OpenSearchQueryBuilder.filterClauses('vehiculos', filtersWith({ search: 'a*b?c\\d' }));
      expect(clause.bool.should[0]).toEqual(contains('camara', '*a\\*b\\?c\\\\d*'));
      const live = (camara: string) => matchesMetadataFilters({ camara } as any, filtersWith({ search: 'a*b' }), 'vehiculos');
      expect(live('xa*bx')).toBe(true);
      expect(live('axxb')).toBe(false);
    });

    it('defines a face "match" as the negation of the non-match set, only for rostros', () => {
      const nonMatch = {
        bool: {
          should: [
            { bool: { must_not: [{ exists: { field: 'reconocimiento' } }] } },
            { term: { reconocimiento: '' } },
            ...NON_MATCH_RECOGNITION_PREFIXES.map(p => ci('prefix', 'reconocimiento', p))
          ],
          minimum_should_match: 1
        }
      };
      expect(OpenSearchQueryBuilder.filterClauses('rostros', filtersWith({ coincidenciaFiltro: 'sin_coincidencia' }))).toEqual([nonMatch]);
      expect(OpenSearchQueryBuilder.filterClauses('rostros', filtersWith({ coincidenciaFiltro: 'coincidencia' }))).toEqual([
        { bool: { must_not: [nonMatch] } }
      ]);
      expect(OpenSearchQueryBuilder.filterClauses('personas', filtersWith({ coincidenciaFiltro: 'coincidencia' }))).toEqual([]);
    });

    it('never emits expensive or nonexistent constructs without free text or plate filters', () => {
      const body = JSON.stringify(OpenSearchQueryBuilder.searchBody('vehiculos', filtersWith({
        camaras: ['Patio'], colores: ['azul'], tipoObjeto: ['auto']
      }), null, 60));
      for (const forbidden of ['.keyword', 'wildcard', 'fuzziness', 'query_string', 'knn', '"global"']) {
        expect(body).not.toContain(forbidden);
      }
    });
  });

  describe('bodies', () => {
    it('builds a capped, sorted page without the embedding', () => {
      const body = OpenSearchQueryBuilder.searchBody('personas', defaultFilterState(), null, 60);
      expect(body).toEqual({
        size: 60,
        track_total_hits: TOTAL_HITS_CAP,
        timeout: SEARCH_TIMEOUT,
        _source: LIST_SOURCE,
        sort: SEARCH_SORT,
        query: { match_all: {} }
      });
      expect(body).not.toHaveProperty('from');
    });

    it('adds search_after only with a cursor', () => {
      const cursor = [1797073151675, 'images/personas/a.jpg'];
      expect(OpenSearchQueryBuilder.searchBody('personas', defaultFilterState(), cursor, 60)['search_after']).toEqual(cursor);
    });

    it(`clamps the page size between 0 (count only) and ${MAX_PAGE_SIZE}`, () => {
      expect(OpenSearchQueryBuilder.pageSize(0)).toBe(0);
      expect(OpenSearchQueryBuilder.pageSize(-3)).toBe(0);
      expect(OpenSearchQueryBuilder.pageSize(60.7)).toBe(60);
      expect(OpenSearchQueryBuilder.pageSize(5000)).toBe(MAX_PAGE_SIZE);
    });

    it('builds alias names only for the family and its age tiers', () => {
      expect(OpenSearchQueryBuilder.aliasFor('vehiculos')).toBe('vehiculos');
      expect(OpenSearchQueryBuilder.aliasFor('vehiculos', 'familia')).toBe('vehiculos');
      expect(OpenSearchQueryBuilder.aliasFor('vehiculos', 'recientes')).toBe('vehiculos-recientes');
      expect(OpenSearchQueryBuilder.aliasFor('rostros', 'historico')).toBe('rostros-historico');
    });

    it('counts exactly, without documents', () => {
      const body: any = OpenSearchQueryBuilder.countBody('personas', filtersWith({ camaras: ['Patio'] }));
      expect(body).toMatchObject({ size: 0, track_total_hits: true, timeout: SEARCH_TIMEOUT });
      expect(body.query).toEqual({ bool: { filter: [ci('term', 'camara', 'Patio')] } });
      expect(body).not.toHaveProperty('sort');
    });

    it('skips without documents or counting', () => {
      const body = OpenSearchQueryBuilder.skipBody({ match_all: {} }, ['x'], 120);
      expect(body).toMatchObject({ size: 120, track_total_hits: false, _source: false, sort: SEARCH_SORT, search_after: ['x'] });
    });

    it('computes menus over the last 24 h of the family without a range', () => {
      const body: any = OpenSearchQueryBuilder.catalogBody('vehiculos', { desde: null, hasta: null });
      expect(body.size).toBe(0);
      expect(body.query).toEqual({ range: { timestamp: { gte: CATALOG_DEFAULT_WINDOW } } });
      expect(Object.keys(body.aggs).sort()).toEqual([
        'colores_nested', 'confiabilidad_stats', 'marca_vals', 'modelo_vehiculo_vals', 'reconocimiento_vals', 'tipo_objeto_vals'
      ]);
    });

    it('computes menus over the chosen range', () => {
      const desde = new Date('2026-12-01T00:00:00.000Z');
      const body: any = OpenSearchQueryBuilder.catalogBody('personas', { desde, hasta: null });
      expect(body.query).toEqual({ range: { timestamp: { gte: desde.toISOString() } } });
      expect(body.aggs.posturas_nested).toBeDefined();
      expect(body.aggs.camara_vals).toBeUndefined();
    });

    it('selects menu aggregations per family', () => {
      expect(Object.keys(OpenSearchQueryBuilder.catalogAggs('rostros')).sort())
        .toEqual(['colores_nested', 'confiabilidad_stats', 'edad_vals', 'genero_vals', 'reconocimiento_vals']);
      expect(Object.keys(OpenSearchQueryBuilder.catalogAggs('otros')).sort())
        .toEqual(['colores_nested', 'confiabilidad_stats', 'tipo_objeto_vals']);
    });

    it('reads one document by id through _search', () => {
      expect(OpenSearchQueryBuilder.byIdBody('abc')).toEqual({
        size: 1, track_total_hits: false, _source: LIST_SOURCE, query: { ids: { values: ['abc'] } }
      });
    });

    it('asks only for the oldest timestamp', () => {
      expect(OpenSearchQueryBuilder.oldestTimestampBody()).toMatchObject({
        size: 0, aggs: { min_ts: { min: { field: 'timestamp' } } }
      });
    });

    it('ignores invalid dates in a range', () => {
      expect(OpenSearchQueryBuilder.timestampRange(new Date('invalid'), null)).toBeNull();
    });
  });
});
