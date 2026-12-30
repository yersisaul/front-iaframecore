import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  IFilterCatalogRepository, IIndexStatsRepository, IMetadataSearchRepository,
  ISimilaritySearchRepository, MetadataPage, MetadataSearchError, MetadataSearchOptions, MetadataSearchResult
} from '../repositories/metadata.repository';
import {
  defaultFilterOptions, defaultFilterState, filtersForIndex, isFilterAvailable, matchesMetadataFilters, rebaseFilterDraft
} from '../entities/metadata.filters.models';
import { isMetaIndexName } from '../entities/metadata.models';
import { MetaRecord } from '../entities/metadata.models';
import { SearchMetadataUseCase, TIER_RETRY_MS } from './search-metadata.use-case';
import { GetMetadataByIdUseCase, JUST_INDEXED_RETRY_MS } from './get-metadata-by-id.use-case';
import { SearchSimilarMetadataUseCase, MAX_SIMILAR_RESULTS } from './search-similar-metadata.use-case';
import { GetMetadataFilterCatalogUseCase, FILTER_CATALOG_TTL_MS } from './get-metadata-filter-catalog.use-case';
import { GetMetadataIndexCountsUseCase, INDEX_COUNTS_TTL_MS } from './get-metadata-index-counts.use-case';
import { GetMetadataRetentionWindowUseCase, RETENTION_TTL_MS } from './get-metadata-retention-window.use-case';

describe('Metadata filter rules (domain)', () => {
  const f = (patch: any = {}) => ({ ...defaultFilterState(), ...patch });

  it('knows which filters exist in each family', () => {
    expect(isFilterAvailable('vehiculos', 'marca')).toBe(true);
    expect(isFilterAvailable('personas', 'marca')).toBe(false);
    expect(isFilterAvailable('vehiculos', 'edad')).toBe(false);
    expect(isFilterAvailable('rostros', 'coincidenciaFiltro')).toBe(true);
    expect(isFilterAvailable('vehiculos', 'coincidenciaFiltro')).toBe(false);
    expect(isFilterAvailable('otros', 'camaras')).toBe(true);
    expect(isFilterAvailable(null, 'edad')).toBe(false);
  });

  it('drops the filters of another family and keeps the shared ones', () => {
    const personas = f({ edad: ['adulto'], posturas: ['Caminando'], colores: ['rojo'], camaras: ['Patio'], coincidenciaFiltro: 'coincidencia' });
    const vehiculos = filtersForIndex('vehiculos', personas);
    expect(vehiculos).toMatchObject({ edad: [], posturas: [], coincidenciaFiltro: 'all', colores: ['rojo'], camaras: ['Patio'] });

    const clean = f({ camaras: ['Patio'] });
    expect(filtersForIndex('vehiculos', clean)).toBe(clean);
  });

  it('keeps unapplied panel edits when other filters are applied', () => {
    const applied = f({ colores: [], search: '' });
    const draft = f({ colores: ['rojo'], search: '' });   // color elegido sin aplicar
    const next = f({ colores: [], search: 'ABC' });       // se aplicó el texto
    const rebased = rebaseFilterDraft(draft, applied, next);
    expect(rebased.colores).toEqual(['rojo']);
    expect(rebased.search).toBe('ABC');
  });

  it('takes the applied value for every field the user did not touch', () => {
    const desde = new Date('2026-12-16T00:00:00Z');
    const applied = f({ camaras: ['A'] });
    const next = f({ camaras: ['B'], timestampDesde: desde, confiabilidadMin: 0.7 });
    const rebased = rebaseFilterDraft(f({ camaras: ['A'] }), applied, next);
    expect(rebased.camaras).toEqual(['B']);
    expect(rebased.timestampDesde?.getTime()).toBe(desde.getTime());
    expect(rebased.confiabilidadMin).toBe(0.7);
    expect(rebased.camaras).not.toBe(next.camaras); // copia, no la misma lista
  });

  it('copies the applied filters when there is nothing to keep', () => {
    const next = f({ colores: ['azul'] });
    expect(rebaseFilterDraft(f({ colores: ['rojo'] }), null, next).colores).toEqual(['azul']);
  });

  it('applies brand and model in the browser with the same rule as the server', () => {
    const record = { id: 'v', camara: 'C', timestamp: new Date(), confiabilidad: 0.9, colores: [], marca: 'Mazda', modeloVehiculo: 'CX-5' } as any;
    expect(matchesMetadataFilters(record, f({ marca: ['mazda'] }))).toBe(true);
    expect(matchesMetadataFilters(record, f({ marca: ['Kia'] }))).toBe(false);
    expect(matchesMetadataFilters(record, f({ modeloVehiculo: ['cx-5'] }))).toBe(true);
    expect(matchesMetadataFilters({ ...record, modeloVehiculo: undefined }, f({ modeloVehiculo: ['CX-5'] }))).toBe(false);
  });

  it('filters image-search results by the similarity shown on the card, and the rest by detection confidence', () => {
    const record = { id: 'v', camara: 'C', timestamp: new Date(), confiabilidad: 0.95, colores: [] } as any;
    const min = f({ confiabilidadMin: 0.9 });
    expect(matchesMetadataFilters(record, min)).toBe(true);
    expect(matchesMetadataFilters({ ...record, confidence: 0.82 }, min)).toBe(false);
    expect(matchesMetadataFilters({ ...record, confiabilidad: 0.4, confidence: 1 }, min)).toBe(true);
  });

  it('accepts only family names as metadata indices', () => {
    expect(isMetaIndexName('personas')).toBe(true);
    expect(isMetaIndexName('personas-000001')).toBe(false);
    expect(isMetaIndexName('personas-recientes')).toBe(false);
    expect(isMetaIndexName(undefined)).toBe(false);
  });
});

describe('Metadata use cases', () => {
  let now: number;
  let searchRepo: { [K in keyof IMetadataSearchRepository]: ReturnType<typeof vi.fn> };
  let catalogRepo: { getFilterOptions: ReturnType<typeof vi.fn> };
  let statsRepo: { getAvailableIndices: ReturnType<typeof vi.fn> };
  let similarityRepo: { [K in keyof ISimilaritySearchRepository]: ReturnType<typeof vi.fn> };

  const advance = (ms: number) => { now += ms; };

  beforeEach(() => {
    now = Date.UTC(2026, 11, 17, 12, 0, 0);
    vi.spyOn(Date, 'now').mockImplementation(() => now);

    searchRepo = {
      search: vi.fn().mockReturnValue(of({ records: [], total: 0, totalIsLowerBound: false, nextCursor: null })),
      skipCursor: vi.fn().mockReturnValue(of(['next'])),
      count: vi.fn().mockReturnValue(of(0)),
      getById: vi.fn().mockReturnValue(of({ id: 'doc-1' })),
      getOldestTimestamp: vi.fn().mockReturnValue(of(new Date('2026-11-01T00:00:00.000Z')))
    };
    catalogRepo = { getFilterOptions: vi.fn().mockReturnValue(of({ ...defaultFilterOptions(), colores: ['rojo'] })) };
    statsRepo = { getAvailableIndices: vi.fn().mockReturnValue(of([{ name: 'personas', count: 10 }, { name: 'vehiculos', count: 5 }])) };
    similarityRepo = {
      searchByImage: vi.fn().mockReturnValue(of([])),
      findEmbedding: vi.fn().mockReturnValue(of([0.1, 0.2, 0.3])),
      searchByEmbedding: vi.fn().mockReturnValue(of([]))
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: IMetadataSearchRepository, useValue: searchRepo },
        { provide: IFilterCatalogRepository, useValue: catalogRepo },
        { provide: IIndexStatsRepository, useValue: statsRepo },
        { provide: ISimilaritySearchRepository, useValue: similarityRepo }
      ]
    });
  });

  afterEach(() => vi.restoreAllMocks());

  describe('SearchMetadataUseCase', () => {
    const noRange = () => ({ ...defaultFilterState(), timestampDesde: null, timestampHasta: null });
    const withRange = () => ({ ...defaultFilterState(), timestampDesde: new Date('2026-12-16T12:00:00.000Z') });
    const recs = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}` }) as MetaRecord);
    const result = (records: MetaRecord[], total: number, nextCursor: any[] | null, totalIsLowerBound = false): MetadataSearchResult =>
      ({ records, total, totalIsLowerBound, nextCursor });
    /** Respuestas por alcance; cada alcance recibe las respuestas en orden. */
    const respondByScope = (responses: Partial<Record<string, any[]>>) => {
      searchRepo.search.mockImplementation((_i: any, _f: any, _c: any, _s: any, o?: MetadataSearchOptions) => {
        const queue = responses[o?.scope ?? 'familia'] || [];
        const next = queue.shift();
        return next instanceof Error ? throwError(() => next) : of(next ?? result([], 0, null));
      });
    };
    const collect = (obs: any) => {
      const pages: MetadataPage[] = [];
      let error: unknown;
      obs.subscribe({ next: (p: MetadataPage) => pages.push(p), error: (e: unknown) => error = e });
      return { pages, error };
    };

    it('starts on -recientes only without a date range (the default 24 h range uses the family)', () => {
      const useCase = TestBed.inject(SearchMetadataUseCase);
      expect(useCase.firstPosition('personas', withRange())).toEqual({ scope: 'familia', after: null });
      expect(useCase.firstPosition('personas', noRange())).toEqual({ scope: 'recientes', after: null });
    });

    it('queries the family alias once with a date range', () => {
      respondByScope({ familia: [result(recs('f', 2), 2, null)] });
      const { pages } = collect(TestBed.inject(SearchMetadataUseCase)
        .page('personas', withRange(), { scope: 'familia', after: null }, 60));

      expect(pages).toEqual([{ records: recs('f', 2), total: 2, totalIsLowerBound: false, next: null, pending: false }]);
      expect(searchRepo.search).toHaveBeenCalledTimes(1);
      expect(searchRepo.search.mock.calls[0][4]).toEqual({ scope: 'familia' });
    });

    it('paints -recientes first and only counts -historico when the page is full', () => {
      respondByScope({
        recientes: [result(recs('r', 3), 40, ['r-cursor'])],
        historico: [result([], 9000, null, true)]
      });
      const { pages } = collect(TestBed.inject(SearchMetadataUseCase)
        .page('vehiculos', noRange(), { scope: 'recientes', after: null }, 3));

      expect(pages[0]).toEqual({ records: recs('r', 3), total: 40, totalIsLowerBound: false, next: null, pending: true });
      expect(pages[1]).toEqual({
        records: recs('r', 3), total: 9040, totalIsLowerBound: true,
        next: { scope: 'recientes', after: ['r-cursor'] }, pending: false
      });
      const historyCall = searchRepo.search.mock.calls[1];
      expect(historyCall[2]).toBeNull();
      expect(historyCall[3]).toBe(0);
      expect(historyCall[4]).toEqual({ scope: 'historico' });
    });

    it('fills the rest of the page from the start of -historico when -recientes runs out', () => {
      respondByScope({
        recientes: [result(recs('r', 2), 2, null)],
        historico: [result(recs('h', 3), 500, ['h-cursor'])]
      });
      const { pages } = collect(TestBed.inject(SearchMetadataUseCase)
        .page('vehiculos', noRange(), { scope: 'recientes', after: ['prev'] }, 5));

      expect(searchRepo.search.mock.calls[0][2]).toEqual(['prev']);
      expect(searchRepo.search.mock.calls[1].slice(2, 4)).toEqual([null, 3]);
      expect(pages[1].records.map(r => r.id)).toEqual(['r-0', 'r-1', 'h-0', 'h-1', 'h-2']);
      expect(pages[1].total).toBe(502);
      expect(pages[1].next).toEqual({ scope: 'historico', after: ['h-cursor'] });
    });

    it('pages inside -historico with its own cursor and adds the -recientes total', () => {
      respondByScope({
        historico: [result(recs('h', 2), 300, null)],
        recientes: [result([], 25, null)]
      });
      const { pages } = collect(TestBed.inject(SearchMetadataUseCase)
        .page('personas', noRange(), { scope: 'historico', after: ['h-prev'] }, 60));

      expect(pages).toEqual([{ records: recs('h', 2), total: 325, totalIsLowerBound: false, next: null, pending: false }]);
      expect(searchRepo.search.mock.calls[0][2]).toEqual(['h-prev']);
      expect(searchRepo.search.mock.calls[1][3]).toBe(0);
    });

    it('falls back to the family alias with the same cursor when -recientes is not exposed', () => {
      respondByScope({
        recientes: [new MetadataSearchError('forbidden')],
        familia: [result(recs('f', 1), 1, null), result([], 0, null)]
      });
      const useCase = TestBed.inject(SearchMetadataUseCase);
      const { pages, error } = collect(useCase.page('personas', noRange(), { scope: 'recientes', after: ['c'] }, 60));

      expect(error).toBeUndefined();
      expect(pages).toEqual([{ records: recs('f', 1), total: 1, totalIsLowerBound: false, next: null, pending: false }]);
      expect(searchRepo.search.mock.calls[1].slice(2)).toEqual([['c'], 60, { scope: 'familia' }]);

      // Se recuerda durante 5 minutos: la siguiente búsqueda va directo a la familia
      expect(useCase.firstPosition('personas', noRange()).scope).toBe('familia');
      advance(TIER_RETRY_MS);
      expect(useCase.firstPosition('personas', noRange()).scope).toBe('recientes');
    });

    it('propagates any other error instead of falling back', () => {
      respondByScope({ recientes: [new MetadataSearchError('timeout')] });
      const { error } = collect(TestBed.inject(SearchMetadataUseCase)
        .page('personas', noRange(), { scope: 'recientes', after: null }, 60));
      expect((error as MetadataSearchError).kind).toBe('timeout');
      expect(searchRepo.search).toHaveBeenCalledTimes(1);
    });

    it('jumps within -recientes while the target offset is inside it', () => {
      searchRepo.count.mockReturnValue(of(100));
      let position: any;
      TestBed.inject(SearchMetadataUseCase)
        .advance('vehiculos', noRange(), { scope: 'recientes', after: ['a'] }, 20, 60).subscribe(p => position = p);

      expect(searchRepo.count.mock.calls[0][2]).toEqual({ scope: 'recientes' });
      expect(searchRepo.skipCursor.mock.calls[0].slice(2)).toEqual([['a'], 60, { scope: 'recientes' }]);
      expect(position).toEqual({ scope: 'recientes', after: ['next'] });
    });

    it('crosses into -historico when the target offset passes -recientes', () => {
      searchRepo.count.mockReturnValue(of(100));
      const useCase = TestBed.inject(SearchMetadataUseCase);
      let crossed: any;
      let atBoundary: any;
      useCase.advance('vehiculos', noRange(), { scope: 'recientes', after: null }, 0, 130).subscribe(p => crossed = p);
      useCase.advance('vehiculos', noRange(), { scope: 'recientes', after: null }, 40, 60).subscribe(p => atBoundary = p);

      expect(searchRepo.skipCursor.mock.calls[0].slice(2)).toEqual([null, 30, { scope: 'historico' }]);
      expect(crossed).toEqual({ scope: 'historico', after: ['next'] });
      expect(atBoundary).toEqual({ scope: 'historico', after: null });
    });

    it('reports the end of the results when a jump runs out', () => {
      searchRepo.skipCursor.mockReturnValue(of(null));
      let position: any = 'unset';
      TestBed.inject(SearchMetadataUseCase)
        .advance('otros', withRange(), { scope: 'familia', after: null }, 0, 600).subscribe(p => position = p);
      expect(searchRepo.skipCursor.mock.calls[0][4]).toEqual({ scope: 'familia' });
      expect(position).toBeNull();
    });
  });

  describe('GetMetadataByIdUseCase', () => {
    it('reads one record from the family', () => {
      let record: MetaRecord | undefined;
      TestBed.inject(GetMetadataByIdUseCase).execute('vehiculos', 'doc-1').subscribe(r => record = r);
      expect(searchRepo.getById).toHaveBeenCalledWith('vehiculos', 'doc-1');
      expect(record?.id).toBe('doc-1');
    });

    it('asks once more for a just-indexed record that is not visible yet', () => {
      vi.useFakeTimers();
      try {
        searchRepo.getById
          .mockReturnValueOnce(throwError(() => new MetadataSearchError('not_found')))
          .mockReturnValueOnce(of({ id: 'doc-2' }));
        let record: MetaRecord | undefined;
        TestBed.inject(GetMetadataByIdUseCase).executeJustIndexed('vehiculos', 'doc-2').subscribe(r => record = r);
        expect(record).toBeUndefined();

        vi.advanceTimersByTime(JUST_INDEXED_RETRY_MS);
        expect(searchRepo.getById).toHaveBeenCalledTimes(2);
        expect(record?.id).toBe('doc-2');
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not retry other errors', () => {
      searchRepo.getById.mockReturnValueOnce(throwError(() => new MetadataSearchError('unavailable')));
      let failed: unknown;
      TestBed.inject(GetMetadataByIdUseCase).executeJustIndexed('vehiculos', 'doc-3').subscribe({ error: e => failed = e });
      expect((failed as MetadataSearchError).kind).toBe('unavailable');
      expect(searchRepo.getById).toHaveBeenCalledTimes(1);
    });
  });

  describe('SearchSimilarMetadataUseCase', () => {
    it(`clamps the result size between 1 and ${MAX_SIMILAR_RESULTS}`, () => {
      const useCase = TestBed.inject(SearchSimilarMetadataUseCase);
      const file = new File(['x'], 'q.jpg');

      useCase.execute('rostros', file).subscribe();
      useCase.execute('personas', file, 500).subscribe();
      useCase.execute('vehiculos', file, 0).subscribe();

      expect(similarityRepo.searchByImage.mock.calls.map(c => c[2])).toEqual([MAX_SIMILAR_RESULTS, MAX_SIMILAR_RESULTS, MAX_SIMILAR_RESULTS]);
    });

    it('rejects families without image search instead of returning an empty list', () => {
      let error: unknown;
      TestBed.inject(SearchSimilarMetadataUseCase).execute('otros' as any, new File(['x'], 'q.jpg')).subscribe({ error: e => error = e });
      expect(error).toBeInstanceOf(MetadataSearchError);
      expect((error as MetadataSearchError).kind).toBe('invalid_query');
      expect(similarityRepo.searchByImage).not.toHaveBeenCalled();
    });

    it('propagates backend errors', () => {
      similarityRepo.searchByImage.mockReturnValue(throwError(() => new MetadataSearchError('unavailable')));
      let error: unknown;
      TestBed.inject(SearchSimilarMetadataUseCase).execute('rostros', new File(['x'], 'q.jpg')).subscribe({ error: e => error = e });
      expect((error as MetadataSearchError).kind).toBe('unavailable');
    });

    it('searches similar records with the stored vector of the record, without the backend model', () => {
      const similar = [{ id: 'veh-2' }] as MetaRecord[];
      similarityRepo.searchByEmbedding.mockReturnValue(of(similar));
      let result: MetaRecord[] = [];

      TestBed.inject(SearchSimilarMetadataUseCase).similarTo('vehiculos', 'veh-1').subscribe(r => result = r);

      expect(similarityRepo.findEmbedding).toHaveBeenCalledWith('vehiculos', 'veh-1');
      expect(similarityRepo.searchByEmbedding).toHaveBeenCalledWith('vehiculos', [0.1, 0.2, 0.3], MAX_SIMILAR_RESULTS);
      expect(similarityRepo.searchByImage).not.toHaveBeenCalled();
      expect(result).toBe(similar);
    });

    it('fails with no_vector when the record has no stored vector', () => {
      similarityRepo.findEmbedding.mockReturnValue(of(null));
      let error: unknown;
      TestBed.inject(SearchSimilarMetadataUseCase).similarTo('personas', 'p-1').subscribe({ error: e => error = e });
      expect((error as MetadataSearchError).kind).toBe('no_vector');
      expect(similarityRepo.searchByEmbedding).not.toHaveBeenCalled();
    });

    it('rejects families without similarity search', () => {
      let error: unknown;
      TestBed.inject(SearchSimilarMetadataUseCase).similarTo('otros' as any, 'o-1').subscribe({ error: e => error = e });
      expect((error as MetadataSearchError).kind).toBe('invalid_query');
      expect(similarityRepo.findEmbedding).not.toHaveBeenCalled();
    });
  });

  describe('GetMetadataFilterCatalogUseCase', () => {
    const noRange = { desde: null, hasta: null };

    it('reuses menus per family and range for 5 minutes', () => {
      const useCase = TestBed.inject(GetMetadataFilterCatalogUseCase);
      useCase.execute('vehiculos', noRange).subscribe();
      advance(FILTER_CATALOG_TTL_MS - 1);
      useCase.execute('vehiculos', noRange).subscribe();
      expect(catalogRepo.getFilterOptions).toHaveBeenCalledTimes(1);

      advance(1);
      useCase.execute('vehiculos', noRange).subscribe();
      expect(catalogRepo.getFilterOptions).toHaveBeenCalledTimes(2);
    });

    it('keeps separate entries per family and range', () => {
      const useCase = TestBed.inject(GetMetadataFilterCatalogUseCase);
      useCase.execute('vehiculos', noRange).subscribe();
      useCase.execute('personas', noRange).subscribe();
      useCase.execute('vehiculos', { desde: new Date('2026-12-01T00:00:00.000Z'), hasta: null }).subscribe();
      expect(catalogRepo.getFilterOptions).toHaveBeenCalledTimes(3);
    });

    it('does not cache failures', () => {
      catalogRepo.getFilterOptions.mockReturnValueOnce(throwError(() => new MetadataSearchError('timeout')));
      const useCase = TestBed.inject(GetMetadataFilterCatalogUseCase);
      useCase.execute('vehiculos', noRange).subscribe({ error: () => undefined });
      useCase.execute('vehiculos', noRange).subscribe();
      expect(catalogRepo.getFilterOptions).toHaveBeenCalledTimes(2);
    });
  });

  describe('GetMetadataIndexCountsUseCase', () => {
    it('counts once every 5 minutes unless forced', () => {
      const useCase = TestBed.inject(GetMetadataIndexCountsUseCase);
      useCase.execute().subscribe();
      useCase.execute().subscribe();
      expect(statsRepo.getAvailableIndices).toHaveBeenCalledTimes(1);

      useCase.execute(true).subscribe();
      expect(statsRepo.getAvailableIndices).toHaveBeenCalledTimes(2);

      advance(INDEX_COUNTS_TTL_MS);
      useCase.execute().subscribe();
      expect(statsRepo.getAvailableIndices).toHaveBeenCalledTimes(3);
    });

    it('adds live documents to the cached counts', () => {
      const useCase = TestBed.inject(GetMetadataIndexCountsUseCase);
      useCase.execute().subscribe();
      useCase.recordNewDocument('personas');

      let counts: any;
      useCase.execute().subscribe(c => counts = c);
      expect(counts).toEqual([{ name: 'personas', count: 11 }, { name: 'vehiculos', count: 5 }]);
    });

    it('synchronizes cached counts with an exact total from OpenSearch', () => {
      const useCase = TestBed.inject(GetMetadataIndexCountsUseCase);
      useCase.execute().subscribe();
      useCase.syncIndexCount('personas', 42);

      let counts: any;
      useCase.execute().subscribe(c => counts = c);
      expect(counts).toEqual([{ name: 'personas', count: 42 }, { name: 'vehiculos', count: 5 }]);
    });

    it('propagates errors so the caller keeps its last known counts', () => {
      statsRepo.getAvailableIndices.mockReturnValue(throwError(() => new MetadataSearchError('unavailable')));
      let error: unknown;
      TestBed.inject(GetMetadataIndexCountsUseCase).execute().subscribe({ error: e => error = e });
      expect((error as MetadataSearchError).kind).toBe('unavailable');
    });
  });

  describe('GetMetadataRetentionWindowUseCase', () => {
    it('reuses the oldest timestamp per family for 1 hour', () => {
      const useCase = TestBed.inject(GetMetadataRetentionWindowUseCase);
      let value: Date | null = null;
      useCase.execute('personas').subscribe(v => value = v);
      useCase.execute('personas').subscribe();
      useCase.execute('vehiculos').subscribe();
      expect(value).toEqual(new Date('2026-11-01T00:00:00.000Z'));
      expect(searchRepo.getOldestTimestamp).toHaveBeenCalledTimes(2);

      advance(RETENTION_TTL_MS);
      useCase.execute('personas').subscribe();
      expect(searchRepo.getOldestTimestamp).toHaveBeenCalledTimes(3);
    });
  });
});
