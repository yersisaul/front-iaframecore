import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';

import { MetadataService } from './metadata.service';
import { IMetadataRepository, MetadataSearchError } from '../domain/repositories/metadata.repository';
import { provideMetadataPorts } from '../../data/repositories/opensearch.repository';
import { SearchMetadataUseCase } from '../domain/use-cases/search-metadata.use-case';
import { defaultFilterOptions, defaultFilterState } from '../domain/entities/metadata.filters.models';

/**
 * Paginación, buffer y snapshot sobre el alias de la familia. La búsqueda progresiva (sin rango,
 * `-recientes` y luego `-historico`) tiene su propio bloque ("Fase 2").
 */
const useFamilyAliasOnly = () => {
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { spy = vi.spyOn(SearchMetadataUseCase, 'isProgressive').mockReturnValue(false); });
  afterEach(() => spy.mockRestore());
};

// Los conteos del sidebar se guardan en localStorage: cada prueba parte sin conteos previos
beforeEach(() => localStorage.removeItem('ia_available_indices_cache'));

describe('MetadataService (Pause & Buffer)', () => {
  useFamilyAliasOnly();
  let service: MetadataService;
  let mockMetadataRepo: any;

  const makeRecord = (id: string, timestamp: string) => ({
    id,
    camara: 'Cam 1',
    timestamp,
    confiabilidad: 0.95,
    colores: []
  }) as any;

  beforeEach(() => {
    mockMetadataRepo = {
      getAvailableIndices: vi.fn().mockReturnValue(of([])),
      search: vi.fn().mockReturnValue(of({
        records: [],
        total: 0,
        totalIsLowerBound: false,
        nextCursor: null
      })),
      skipCursor: vi.fn().mockReturnValue(of(['skip-cursor'])),
      getFilterOptions: vi.fn().mockReturnValue(of(defaultFilterOptions())),
      getOldestTimestamp: vi.fn().mockReturnValue(of(null)),
      searchByImage: vi.fn().mockReturnValue(of([])),
      findEmbedding: vi.fn().mockReturnValue(of([0.5, 0.5])),
      searchByEmbedding: vi.fn().mockReturnValue(of([])),
      getById: vi.fn().mockReturnValue(of(null))
    };

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        MetadataService,
        SearchMetadataUseCase,
        { provide: IMetadataRepository, useValue: mockMetadataRepo },
        ...provideMetadataPorts()
      ]
    });

    service = TestBed.inject(MetadataService);
    service.activeIndex.set('personas');
  });

  it('should start paused by default and buffer incoming records on page 1 without filters', () => {
    expect(service.isLivePaused()).toBe(true);

    service.addNewRecord(makeRecord('m-1', '2026-11-12T10:00:00Z'));

    expect(service.records().length).toBe(0);
    expect(service.totalRecords()).toBe(0);
    expect(service.bufferedEvents().map(r => r.id)).toEqual(['m-1']);
  });

  it('should insert records directly in real time when unpaused on page 1 without filters', () => {
    service.setLivePaused(false);

    service.addNewRecord(makeRecord('m-live', '2026-11-12T10:05:00Z'));

    expect(service.bufferedEvents().length).toBe(0);
    expect(service.records().map(r => r.id)).toEqual(['m-live']);
    expect(service.totalRecords()).toBe(1);
  });

  it('should flush buffered records and activate real-time when applyBufferedEvents is called while paused', () => {
    service.records.set([makeRecord('m-old', '2026-11-12T09:00:00Z')]);
    service.totalRecords.set(1);

    service.addNewRecord(makeRecord('m-buf-1', '2026-11-12T10:00:00Z'));
    service.addNewRecord(makeRecord('m-buf-2', '2026-11-12T10:01:00Z'));

    expect(service.isLivePaused()).toBe(true);
    expect(service.bufferedEvents().length).toBe(2);

    service.applyBufferedEvents();

    expect(service.isLivePaused()).toBe(false);
    expect(service.bufferedEvents().length).toBe(0);
    expect(service.records().map(r => r.id)).toEqual(['m-buf-2', 'm-buf-1', 'm-old']);
    expect(service.totalRecords()).toBe(3);
  });

  it('should flush buffer automatically when toggling from paused to active on page 1 without filters', () => {
    service.records.set([makeRecord('m-old', '2026-11-12T09:00:00Z')]);
    service.totalRecords.set(1);

    service.addNewRecord(makeRecord('m-buf-1', '2026-11-12T10:00:00Z'));

    service.toggleLivePause(); // true -> false

    expect(service.isLivePaused()).toBe(false);
    expect(service.bufferedEvents().length).toBe(0);
    expect(service.records().map(r => r.id)).toEqual(['m-buf-1', 'm-old']);
    expect(service.totalRecords()).toBe(2);
  });

  it('should return to page 1 and flush buffer when toggling from En espera to En vivo on page > 1 (with or without buffer)', () => {
    // Subcaso A: página 2 con eventos en buffer
    service.snapshotCutoff.set(new Date('2026-11-12T09:30:00.000Z'));
    service.currentPage.set(2);
    service.addNewRecord(makeRecord('m-page2', '2026-11-12T10:05:00Z'));
    mockMetadataRepo.search.mockReturnValue(of({
      records: [makeRecord('m-p1', '2026-11-12T10:00:00Z')],
      total: 120,
      totalIsLowerBound: false,
      nextCursor: ['cursor-next']
    }));

    service.toggleLivePause(); // true -> false

    expect(service.isLivePaused()).toBe(false);
    expect(service.currentPage()).toBe(1);
    expect(service.bufferedEvents().length).toBe(0);
    expect(service.snapshotCutoff()).toBeNull();
    expect(mockMetadataRepo.search).toHaveBeenLastCalledWith(
      'personas',
      expect.anything(),
      null,
      60,
      { scope: 'familia' }
    );
    expect(service.records().map(r => r.id)).toEqual(['m-page2', 'm-p1']);

    // Subcaso B: página 3 con buffer vacío también regresa a página 1 y recarga en vivo
    service.setLivePaused(true);
    service.snapshotCutoff.set(new Date('2026-11-12T10:05:00.000Z'));
    service.currentPage.set(3);
    mockMetadataRepo.search.mockClear();

    service.toggleLivePause(); // true -> false

    expect(service.isLivePaused()).toBe(false);
    expect(service.currentPage()).toBe(1);
    expect(service.snapshotCutoff()).toBeNull();
    expect(mockMetadataRepo.search).toHaveBeenLastCalledWith(
      'personas',
      expect.anything(),
      null,
      60,
      { scope: 'familia' }
    );
  });

  it('should NOT auto-flush buffer when resuming on page 1 with active filters', () => {
    service.currentPage.set(1);
    service.filters.set({ ...defaultFilterState(), camaras: ['Cam 1'] });
    service.addNewRecord(makeRecord('m-filt', '2026-11-12T10:00:00Z'));

    service.toggleLivePause(); // true -> false

    expect(service.isLivePaused()).toBe(false);
    expect(service.currentPage()).toBe(1);
    expect(service.bufferedEvents().map(r => r.id)).toEqual(['m-filt']);
  });

  it('should NOT auto-merge remainingBuffer in loadCurrentPage while paused', () => {
    mockMetadataRepo.search.mockReturnValue(of({
      records: [makeRecord('m-server', '2026-11-12T09:00:00Z')],
      total: 1,
      totalIsLowerBound: false,
      nextCursor: ['cursor-next']
    }));

    service.addNewRecord(makeRecord('m-buf', '2026-11-12T10:00:00Z'));
    service.loadCurrentPage();

    expect(service.records().map(r => r.id)).toEqual(['m-server']);
    expect(service.bufferedEvents().map(r => r.id)).toEqual(['m-buf']);
  });

  it('should clear bufferedEvents and previous snapshotCutoff when switching active index via initializeIndexAndState', () => {
    const oldSnapshot = new Date('2026-11-12T08:00:00.000Z');
    service.snapshotCutoff.set(oldSnapshot);
    service.addNewRecord(makeRecord('m-persona', '2026-11-12T10:00:00Z'));
    expect(service.bufferedEvents().length).toBe(1);

    mockMetadataRepo.search.mockReturnValue(of({
      records: [makeRecord('v-1', '2026-11-12T11:30:00Z')],
      total: 1,
      totalIsLowerBound: false,
      nextCursor: ['cursor-next']
    }));

    // La vista envía sus filtros aplicados (aquí, con un rango: consulta a la familia)
    service.initializeIndexAndState('vehiculos', 1, 60,
      { ...service.createDefaultFilters(), timestampDesde: new Date(Date.now() - 24 * 60 * 60 * 1000) });

    expect(service.activeIndex()).toBe('vehiculos');
    expect(service.bufferedEvents().length).toBe(0);
    // La consulta al nuevo índice no debe heredar el snapshot ni el buffer del índice anterior
    expect(mockMetadataRepo.search).toHaveBeenLastCalledWith(
      'vehiculos',
      expect.anything(),
      null,
      60,
      { scope: 'familia' }
    );
    // Mientras está pausado, el nuevo índice queda anclado a su propia carga inicial
    expect(service.snapshotCutoff()?.toISOString()).toBe('2026-11-12T11:30:00.000Z');
  });

  it('should anchor snapshotCutoff on initial load when paused and preserve snapshot + buffer across page 1 -> 2 -> 1', () => {
    mockMetadataRepo.search.mockReturnValue(of({
      records: [makeRecord('m-snap', '2026-11-12T10:00:00Z')],
      total: 120,
      totalIsLowerBound: false,
      nextCursor: ['cursor-next']
    }));

    service.loadCurrentPage();
    expect(service.snapshotCutoff()?.toISOString()).toBe('2026-11-12T10:00:00.000Z');

    // Nuevo metadato llega por WebSocket mientras está pausado
    service.addNewRecord(makeRecord('m-buf', '2026-11-12T10:05:00Z'));
    expect(service.bufferedEvents().map(r => r.id)).toEqual(['m-buf']);

    // Cambiar a página 2 y regresar a página 1 debe mantener el mismo snapshotCutoff y excluir m-buf
    service.setPage(2);
    expect(mockMetadataRepo.search).toHaveBeenLastCalledWith(
      'personas',
      expect.anything(),
      ['cursor-next'],
      60,
      {
        snapshotHasta: new Date('2026-11-12T10:00:00.000Z'),
        excludeIds: ['m-buf'],
        scope: 'familia'
      }
    );
    expect(service.bufferedEvents().map(r => r.id)).toEqual(['m-buf']);

    service.setPage(1);
    expect(mockMetadataRepo.search).toHaveBeenLastCalledWith(
      'personas',
      expect.anything(),
      null,
      60,
      {
        snapshotHasta: new Date('2026-11-12T10:00:00.000Z'),
        excludeIds: ['m-buf'],
        scope: 'familia'
      }
    );
    expect(service.bufferedEvents().map(r => r.id)).toEqual(['m-buf']);
  });

  it('should preserve snapshotCutoff and bufferedEvents when paging with active filters even if live mode is active', () => {
    service.setLivePaused(false);
    mockMetadataRepo.search.mockReturnValue(of({
      records: [makeRecord('m-filt-1', '2026-11-12T10:00:00Z')],
      total: 120,
      totalIsLowerBound: false,
      nextCursor: ['cursor-next']
    }));

    service.updateFilters({ camaras: ['Cam 1'] });
    expect(service.snapshotCutoff()?.toISOString()).toBe('2026-11-12T10:00:00.000Z');

    service.addNewRecord(makeRecord('m-filt-buf', '2026-11-12T10:02:00Z'));
    expect(service.bufferedEvents().map(r => r.id)).toEqual(['m-filt-buf']);

    service.setPage(2);
    service.setPage(1);

    expect(mockMetadataRepo.search).toHaveBeenLastCalledWith(
      'personas',
      expect.objectContaining({ camaras: ['Cam 1'] }),
      null,
      60,
      {
        snapshotHasta: new Date('2026-11-12T10:00:00.000Z'),
        excludeIds: ['m-filt-buf'],
        scope: 'familia'
      }
    );
    expect(service.bufferedEvents().map(r => r.id)).toEqual(['m-filt-buf']);
  });

  it('should reset snapshotCutoff when applying filters or returning to page 1 in real-time without filters', () => {
    service.setLivePaused(false);
    service.records.set([makeRecord('m-live-1', '2026-11-12T10:00:00Z')]);

    // Al ir a página 2 en tiempo real sin filtros, ancla snapshot para evitar offset drift
    service.setPage(2);
    expect(service.snapshotCutoff()?.toISOString()).toBe('2026-11-12T10:00:00.000Z');

    // Al regresar a página 1 en tiempo real sin filtros, libera el snapshot
    service.setPage(1);
    expect(service.snapshotCutoff()).toBeNull();

    // Aplicar filtros resetea el snapshot previo antes de consultar
    service.snapshotCutoff.set(new Date('2026-11-12T09:00:00.000Z'));
    mockMetadataRepo.search.mockReturnValue(of({
      records: [makeRecord('m-new-filt', '2026-11-12T11:00:00Z')],
      total: 1,
      totalIsLowerBound: false,
      nextCursor: ['cursor-next']
    }));
    service.updateFilters({ camaras: ['Cam 2'] });
    expect(service.snapshotCutoff()?.toISOString()).toBe('2026-11-12T11:00:00.000Z');
  });

  it('should reset all other filters when searchByImage runs on rostros and allow stacking filters on top without re-uploading', () => {
    service.activeIndex.set('rostros');
    service.filters.set({
      ...defaultFilterState(),
      camaras: ['Cam Vieja'],
      edad: ['joven'],
      genero: ['femenino'],
      colores: ['Claro'],
      reconocimiento: ['Maria'],
      coincidenciaFiltro: 'coincidencia',
      confiabilidadMin: 0.5,
      confiabilidadMax: 0.9,
      timestampDesde: new Date('2026-11-01T00:00:00Z'),
      timestampHasta: new Date('2026-11-10T00:00:00Z'),
      search: 'previo'
    });

    const mockImageResults = [
      {
        id: 'face-img-1',
        camara: 'Cam A',
        timestamp: new Date('2026-11-20T10:00:00Z'),
        confiabilidad: 0.95,
        imgMinioObjectName: 'faces/1.jpg',
        urlImg: 'faces/1.jpg',
        edad: 'adulto',
        genero: 'masculino',
        reconocimiento: 'Carlos',
        colores: []
      },
      {
        id: 'face-img-2',
        camara: 'Cam B',
        timestamp: new Date('2026-11-21T10:00:00Z'),
        confiabilidad: 0.82,
        imgMinioObjectName: 'faces/2.jpg',
        urlImg: 'faces/2.jpg',
        edad: 'joven',
        genero: 'femenino',
        reconocimiento: 'Desconocido',
        colores: [{ colorText: 'Moreno', r: 120, g: 80, b: 60, porcentaje: 0.9 }]
      }
    ];
    mockMetadataRepo.searchByImage.mockReturnValue(of(mockImageResults));

    const file = new File(['abc'], 'query.jpg', { type: 'image/jpeg' });
    service.searchByImage(file, 'blob:face-query').subscribe();

    expect(mockMetadataRepo.searchByImage).toHaveBeenCalledWith('rostros', file, 100);
    expect(service.filters()).toEqual({
      ...defaultFilterState(),
      imageFile: file,
      imageSearchUrl: 'blob:face-query'
    });
    expect(service.records().map(r => r.id)).toEqual(['face-img-1', 'face-img-2']);
    expect(service.totalRecords()).toBe(2);

    // Ahora aplicar filtros adicionales encima de la muestra filtrada por imagen
    mockMetadataRepo.searchByImage.mockClear();
    mockMetadataRepo.search.mockClear();

    service.updateFilters({ camaras: ['Cam B'], genero: ['femenino'] });

    expect(mockMetadataRepo.searchByImage).not.toHaveBeenCalled();
    expect(mockMetadataRepo.search).not.toHaveBeenCalled();
    expect(service.filters().imageFile).toBe(file);
    expect(service.records().map(r => r.id)).toEqual(['face-img-2']);
    expect(service.totalRecords()).toBe(1);

    // Solo coincidencias sobre la misma muestra
    service.updateFilters({ camaras: [], genero: [], coincidenciaFiltro: 'coincidencia' });
    expect(service.records().map(r => r.id)).toEqual(['face-img-1']);
    expect(service.totalRecords()).toBe(1);
  });

  it('should support searchByImage on personas and filter locally by tipoObjeto, posturas, and search text', () => {
    service.activeIndex.set('personas');
    const mockPersonResults = [
      {
        id: 'pers-1',
        camara: 'Acceso principal',
        timestamp: new Date('2026-12-01T10:35:00Z'),
        confiabilidad: 0.91,
        imgMinioObjectName: 'personas/1.jpg',
        urlImg: 'personas/1.jpg',
        tipoObjeto: 'persona',
        edad: 'adulto',
        genero: 'masculino',
        colores: [{ colorText: 'azul', r: 30, g: 60, b: 160, porcentaje: 42.5 }],
        posturas: [{ postura: 'Caminando', conteo: 12 }]
      },
      {
        id: 'pers-2',
        camara: 'Pasillo sur',
        timestamp: new Date('2026-12-01T10:36:00Z'),
        confiabilidad: 0.84,
        imgMinioObjectName: 'personas/2.jpg',
        urlImg: 'personas/2.jpg',
        tipoObjeto: 'ciclista',
        edad: 'joven',
        genero: 'femenino',
        colores: [{ colorText: 'negro', r: 20, g: 20, b: 20, porcentaje: 50 }],
        posturas: [{ postura: 'De pie', conteo: 3 }]
      }
    ];
    mockMetadataRepo.searchByImage.mockReturnValue(of(mockPersonResults));

    const file = new File(['p'], 'persona.jpg', { type: 'image/jpeg' });
    service.searchByImage(file, 'blob:person-query').subscribe();

    expect(mockMetadataRepo.searchByImage).toHaveBeenCalledWith('personas', file, 100);
    expect(service.records().map(r => r.id)).toEqual(['pers-1', 'pers-2']);

    mockMetadataRepo.searchByImage.mockClear();
    service.updateFilters({ tipoObjeto: ['persona'], posturas: ['Caminando'] });
    expect(mockMetadataRepo.searchByImage).not.toHaveBeenCalled();
    expect(service.records().map(r => r.id)).toEqual(['pers-1']);

    service.updateFilters({ tipoObjeto: [], posturas: [], search: 'ciclista' });
    expect(service.records().map(r => r.id)).toEqual(['pers-2']);
  });

  it('should support searchByImage on vehiculos and filter locally by tipoObjeto, reconocimiento, coincidenciaFiltro, and search', () => {
    service.activeIndex.set('vehiculos');
    const mockVehicleResults = [
      {
        id: 'veh-1',
        camara: 'Portería norte',
        timestamp: new Date('2026-12-01T10:35:00Z'),
        confiabilidad: 0.87,
        imgMinioObjectName: 'vehiculos/1.jpg',
        urlImg: 'vehiculos/1.jpg',
        tipoObjeto: 'auto',
        reconocimiento: 'ABC123',
        colores: [{ colorText: 'rojo', r: 170, g: 20, b: 25, porcentaje: 61 }]
      },
      {
        id: 'veh-2',
        camara: 'Acceso oeste',
        timestamp: new Date('2026-12-01T10:36:00Z'),
        confiabilidad: 0.81,
        imgMinioObjectName: 'vehiculos/2.jpg',
        urlImg: 'vehiculos/2.jpg',
        tipoObjeto: 'camioneta',
        reconocimiento: '',
        colores: [{ colorText: 'blanco', r: 235, g: 235, b: 235, porcentaje: 70 }]
      }
    ];
    mockMetadataRepo.searchByImage.mockReturnValue(of(mockVehicleResults));

    const file = new File(['v'], 'vehiculo.jpg', { type: 'image/jpeg' });
    service.searchByImage(file, 'blob:vehicle-query').subscribe();

    expect(mockMetadataRepo.searchByImage).toHaveBeenCalledWith('vehiculos', file, 100);
    expect(service.records().map(r => r.id)).toEqual(['veh-1', 'veh-2']);

    mockMetadataRepo.searchByImage.mockClear();
    service.updateFilters({ tipoObjeto: ['auto'], reconocimiento: ['ABC123'] });
    expect(mockMetadataRepo.searchByImage).not.toHaveBeenCalled();
    expect(service.records().map(r => r.id)).toEqual(['veh-1']);

    // "Coincidencia" solo existe en rostros: en vehículos se descarta, igual que en la consulta al servidor
    service.updateFilters({ tipoObjeto: [], reconocimiento: [], coincidenciaFiltro: 'sin_coincidencia' });
    expect(service.filters().coincidenciaFiltro).toBe('all');
    expect(service.records().map(r => r.id)).toEqual(['veh-1', 'veh-2']);

    service.updateFilters({ coincidenciaFiltro: 'all', search: 'camioneta' });
    expect(service.records().map(r => r.id)).toEqual(['veh-2']);
  });

  it('should be a no-op returning [] when searchByImage is called on unsupported index otros', () => {
    service.activeIndex.set('otros');
    const file = new File(['o'], 'otro.jpg', { type: 'image/jpeg' });
    let result: any[] = ['sentinel'];

    service.searchByImage(file, 'blob:other-query').subscribe(res => {
      result = res;
    });

    expect(result).toEqual([]);
    expect(mockMetadataRepo.searchByImage).not.toHaveBeenCalled();
  });

  it('should search similar records with the stored vector of the record, directly in OpenSearch', () => {
    service.activeIndex.set('vehiculos');
    service.filters.set({ ...defaultFilterState(), camaras: ['Cam 1'], search: 'algo' });
    mockMetadataRepo.searchByEmbedding.mockReturnValue(of([makeRecord('sim-1', '2026-11-25T10:00:00Z')]));

    service.searchSimilarToRecord({ ...makeRecord('rec-1', '2026-11-20T10:00:00Z'), imgMinioObjectName: 'veh/1.jpg' }).subscribe();

    expect(mockMetadataRepo.findEmbedding).toHaveBeenCalledWith('vehiculos', 'rec-1');
    expect(mockMetadataRepo.searchByEmbedding).toHaveBeenCalledWith('vehiculos', [0.5, 0.5], 100);
    expect(mockMetadataRepo.searchByImage).not.toHaveBeenCalled();
    expect(mockMetadataRepo.search).not.toHaveBeenCalled();
    expect(service.filters().camaras).toEqual([]);
    expect(service.filters().similarToRecordId).toBe('rec-1');
    expect(service.filters().imageSearchUrl).toBe('veh/1.jpg');
    expect(service.records().map(r => r.id)).toEqual(['sim-1']);

    // Cambiar de página reutiliza los resultados sin volver a consultar
    const queriesBefore = mockMetadataRepo.searchByEmbedding.mock.calls.length;
    service.setPage(1);
    expect(mockMetadataRepo.searchByEmbedding.mock.calls.length).toBe(queriesBefore);
  });

  it('should show a search error (not an empty list) when the record has no stored vector', () => {
    service.activeIndex.set('personas');
    mockMetadataRepo.findEmbedding.mockReturnValue(of(null));

    service.searchSimilarToRecord(makeRecord('rec-2', '2026-11-20T10:00:00Z')).subscribe();

    expect(service.isLoading()).toBe(false);
    expect(service.searchError()).toContain('no tiene vector');
    expect(mockMetadataRepo.searchByEmbedding).not.toHaveBeenCalled();
  });

  it('should clear the similarity results when the similarity search is removed', () => {
    service.activeIndex.set('personas');
    mockMetadataRepo.searchByEmbedding.mockReturnValue(of([makeRecord('sim-1', '2026-11-25T10:00:00Z')]));
    service.searchSimilarToRecord(makeRecord('rec-3', '2026-11-20T10:00:00Z')).subscribe();
    expect(service.allImageSearchResults().length).toBe(1);

    service.updateFilters({ similarToRecordId: null, imageSearchUrl: null });

    expect(service.allImageSearchResults()).toEqual([]);
    expect(mockMetadataRepo.search).toHaveBeenCalled();
  });
});

describe('MetadataService (Fase 0: filtros iniciales, errores, cursores y cachés)', () => {
  useFamilyAliasOnly();
  let service: MetadataService;
  let repo: any;

  const makeRecord = (id: string, timestamp: string) => ({
    id, camara: 'Cam 1', timestamp, confiabilidad: 0.9, colores: []
  }) as any;
  const page = (ids: string[], extra: Partial<any> = {}) => of({
    records: ids.map(id => makeRecord(id, '2026-11-12T10:00:00Z')),
    total: 500,
    totalIsLowerBound: false,
    nextCursor: [`after-${ids[ids.length - 1]}`],
    ...extra
  });

  beforeEach(() => {
    repo = {
      getAvailableIndices: vi.fn().mockReturnValue(of([{ name: 'personas', count: 10 }])),
      search: vi.fn().mockReturnValue(page(['a'])),
      skipCursor: vi.fn().mockReturnValue(of(['skipped'])),
      getFilterOptions: vi.fn().mockReturnValue(of({ ...defaultFilterOptions(), tipoObjeto: ['persona'] })),
      getOldestTimestamp: vi.fn().mockReturnValue(of(new Date('2026-11-01T00:00:00Z'))),
      searchByImage: vi.fn().mockReturnValue(of([])),
      getById: vi.fn()
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        MetadataService,
        SearchMetadataUseCase,
        { provide: IMetadataRepository, useValue: repo },
        ...provideMetadataPorts()
      ]
    });
    service = TestBed.inject(MetadataService);
  });

  it('should start without a date range (whole history) and count any range as a filter', () => {
    const f = service.filters();
    expect(f.timestampDesde).toBeNull();
    expect(f.timestampHasta).toBeNull();
    expect(service.hasActiveFilters(f)).toBe(false);
    expect(service.hasActiveFilters({ ...f, timestampDesde: new Date(Date.now() - 24 * 60 * 60 * 1000) })).toBe(true);
  });

  it('should show the exact family count instead of "10 000+" when nothing is filtered', () => {
    service.availableIndices.set([{ name: 'vehiculos', count: 22_700_000 }]);
    repo.search.mockReturnValue(page(['a'], { total: 10000, totalIsLowerBound: true }));
    service.initializeIndexAndState('vehiculos', 1, 60, service.filters());
    expect(service.totalRecords()).toBe(22_700_000);
    expect(service.totalIsLowerBound()).toBe(false);
  });

  describe('total exacto sin filtros con metadatos en vivo', () => {
    const live = (id: string) => ({ ...makeRecord(id, new Date().toISOString()) });

    beforeEach(() => {
      service.isViewActive.set(true);
      service.availableIndices.set([{ name: 'vehiculos', count: 15000 }]);
      repo.search.mockReturnValue(page(['a'], { total: 10000, totalIsLowerBound: true }));
      service.initializeIndexAndState('vehiculos', 1, 60, service.filters());
    });

    it('counts a live record once in the sidebar and in the subtitle', () => {
      service.setLivePaused(false);
      service.incrementIndexCount('vehiculos');
      service.addNewRecord(live('nuevo'));
      expect(service.availableIndices()[0].count).toBe(15001);
      expect(service.totalRecords()).toBe(15001);
    });

    it('keeps the paused total still and adds the waiting records once when shown', () => {
      service.setLivePaused(true);
      service.incrementIndexCount('vehiculos');
      service.addNewRecord(live('nuevo'));
      expect(service.totalRecords()).toBe(15000);

      service.applyBufferedEvents();
      expect(service.totalRecords()).toBe(15001);
    });

    it('does not count waiting records twice when a fresh _count arrives during the pause', () => {
      // Búsqueda resuelta antes de conocer el `_count` de la familia: queda "más de 10 000"
      service.availableIndices.set([{ name: 'vehiculos', count: 0 }]);
      service.retryLastSearch();
      expect(service.totalIsLowerBound()).toBe(true);
      service.setLivePaused(true);
      service.incrementIndexCount('vehiculos');
      service.addNewRecord(live('nuevo'));

      repo.getAvailableIndices.mockReturnValue(of([{ name: 'vehiculos', count: 15001 }]));
      service.loadAvailableIndices(true).subscribe();
      expect(service.totalRecords()).toBe(15000);
      expect(service.totalIsLowerBound()).toBe(false);

      service.applyBufferedEvents();
      expect(service.totalRecords()).toBe(15001);
    });
  });

  it('should keep the "10 000+" lower bound with filters (no full count, PRD-OSR-01)', () => {
    service.availableIndices.set([{ name: 'vehiculos', count: 22_700_000 }]);
    repo.search.mockReturnValue(page(['a'], { total: 10000, totalIsLowerBound: true }));
    service.initializeIndexAndState('vehiculos', 1, 60, { ...service.filters(), camaras: ['Patio'] });
    expect(service.totalRecords()).toBe(10000);
    expect(service.totalIsLowerBound()).toBe(true);
    expect(repo.search).toHaveBeenCalledTimes(1);
  });

  it('should insert live records directly with the default range (no buffer)', () => {
    service.activeIndex.set('personas');
    service.setLivePaused(false);
    service.addNewRecord(makeRecord('live-1', new Date().toISOString()));
    expect(service.bufferedEvents()).toEqual([]);
    expect(service.records().map(r => r.id)).toEqual(['live-1']);
  });

  it('should show an explicit error instead of empty results when the search fails', () => {
    repo.search.mockReturnValue(throwError(() => new MetadataSearchError('unavailable')));
    service.initializeIndexAndState('vehiculos', 1, 60, service.filters());

    expect(service.records()).toEqual([]);
    expect(service.searchError()).toContain('No se pudo consultar OpenSearch');
    expect(service.isLoading()).toBe(false);

    repo.search.mockReturnValue(page(['ok']));
    service.updateFilters({ camaras: ['Cam 1'] });
    expect(service.searchError()).toBeNull();
  });

  it('should expose the lower-bound total reported by OpenSearch', () => {
    repo.search.mockReturnValue(page(['a'], { total: 10000, totalIsLowerBound: true }));
    service.initializeIndexAndState('vehiculos', 1, 60, service.filters());
    expect(service.totalRecords()).toBe(10000);
    expect(service.totalIsLowerBound()).toBe(true);
    expect(service.hasMoreResults()).toBe(true);
  });

  it('should paginate with search_after: next page reuses the cursor, a jump skips from the last known page', () => {
    service.initializeIndexAndState('vehiculos', 1, 60, service.filters());
    expect(repo.search.mock.lastCall.slice(0, 4)).toEqual(['vehiculos', expect.anything(), null, 60]);

    repo.search.mockReturnValue(page(['b']));
    service.setPage(2);
    expect(repo.skipCursor).not.toHaveBeenCalled();
    expect(repo.search).toHaveBeenLastCalledWith('vehiculos', expect.anything(), ['after-a'], 60, expect.anything());

    service.setPage(5);
    expect(repo.skipCursor).toHaveBeenCalledWith('vehiculos', expect.anything(), ['after-b'], 120, expect.anything());
    expect(repo.search).toHaveBeenLastCalledWith('vehiculos', expect.anything(), ['skipped'], 60, expect.anything());

    // Volver a una página visitada no vuelve a saltar
    repo.skipCursor.mockClear();
    service.setPage(2);
    expect(repo.skipCursor).not.toHaveBeenCalled();
    expect(repo.search).toHaveBeenLastCalledWith('vehiculos', expect.anything(), ['after-a'], 60, expect.anything());
  });

  it('should restart cursors when the filters change', () => {
    service.initializeIndexAndState('vehiculos', 1, 60, service.filters());
    service.setPage(2);
    service.updateFilters({ camaras: ['Cam 9'] });
    expect(repo.search.mock.lastCall.slice(0, 4)).toEqual(['vehiculos', expect.objectContaining({ camaras: ['Cam 9'] }), null, 60]);
    service.setPage(2);
    expect(repo.search).toHaveBeenLastCalledWith('vehiculos', expect.anything(), ['after-a'], 60, expect.anything());
  });

  it('should go back to the last page with results when a jump lands past the end', () => {
    service.initializeIndexAndState('vehiculos', 1, 60, service.filters());
    repo.skipCursor.mockReturnValue(of(null));
    service.totalRecords.set(100);
    service.setPage(9);
    expect(service.currentPage()).toBe(2);
  });

  it('should load filter menus apart, without a range for the default window, and cache them', () => {
    service.initializeIndexAndState('personas', 1, 60, service.filters());
    expect(repo.getFilterOptions).toHaveBeenCalledTimes(1);
    expect(repo.getFilterOptions).toHaveBeenCalledWith('personas', { desde: null, hasta: null });
    expect(service.filterOptions().tipoObjeto).toEqual(['persona']);

    service.setPage(2);
    service.updateFilters({ camaras: ['Cam 1'] });
    expect(repo.getFilterOptions).toHaveBeenCalledTimes(1);

    const desde = new Date('2026-11-10T00:00:00Z');
    service.updateFilters({ timestampDesde: desde, timestampHasta: null });
    expect(repo.getFilterOptions).toHaveBeenLastCalledWith('personas', { desde, hasta: null });
  });

  it('should load the retention window when the index changes', () => {
    service.initializeIndexAndState('rostros', 1, 60, service.filters());
    expect(repo.getOldestTimestamp).toHaveBeenCalledWith('rostros');
    expect(service.retentionStart()?.toISOString()).toBe('2026-11-01T00:00:00.000Z');
  });

  it('should cache family counts for 5 minutes and keep the last values on error', () => {
    service.loadAvailableIndices().subscribe();
    service.loadAvailableIndices().subscribe();
    expect(repo.getAvailableIndices).toHaveBeenCalledTimes(1);
    expect(service.availableIndices()).toEqual([{ name: 'personas', count: 10 }]);

    repo.getAvailableIndices.mockReturnValue(throwError(() => new Error('down')));
    service.loadAvailableIndices(true).subscribe();
    expect(service.availableIndices()).toEqual([{ name: 'personas', count: 10 }]);
  });
});

describe('MetadataService (Fase 2: búsqueda progresiva)', () => {
  let service: MetadataService;
  let repo: any;
  let history$: Subject<any>;

  const makeRecord = (id: string) => ({ id, camara: 'Cam 1', timestamp: '2026-11-12T10:00:00Z', confiabilidad: 0.9, colores: [] }) as any;
  const result = (ids: string[], total: number, nextCursor: any[] | null, totalIsLowerBound = false) =>
    ({ records: ids.map(makeRecord), total, totalIsLowerBound, nextCursor });
  const noRange = () => ({ ...defaultFilterState(), timestampDesde: null, timestampHasta: null });

  beforeEach(() => {
    history$ = new Subject<any>();
    repo = {
      getAvailableIndices: vi.fn().mockReturnValue(of([])),
      search: vi.fn().mockImplementation((_i: any, _f: any, _c: any, _s: any, o?: any) => {
        if (o?.scope === 'recientes') return of(result(['r1', 'r2'], 2, null));
        if (o?.scope === 'historico') return history$;
        return of(result(['f1'], 1, null));
      }),
      skipCursor: vi.fn().mockReturnValue(of(['skipped'])),
      count: vi.fn().mockReturnValue(of(0)),
      getFilterOptions: vi.fn().mockReturnValue(of(defaultFilterOptions())),
      getOldestTimestamp: vi.fn().mockReturnValue(of(null)),
      searchByImage: vi.fn().mockReturnValue(of([])),
      getById: vi.fn()
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        MetadataService,
        { provide: IMetadataRepository, useValue: repo },
        ...provideMetadataPorts()
      ]
    });
    service = TestBed.inject(MetadataService);
  });

  it('should keep the family alias with the 24 h shortcut', () => {
    service.initializeIndexAndState('vehiculos', 1, 4,
      { ...noRange(), timestampDesde: new Date(Date.now() - 24 * 60 * 60 * 1000) });
    expect(repo.search).toHaveBeenCalledTimes(1);
    expect(repo.search.mock.calls[0][4]).toEqual({ scope: 'familia' });
    expect(service.isLoadingHistory()).toBe(false);
  });

  it('should paint -recientes first and complete page and total when -historico answers', () => {
    service.initializeIndexAndState('vehiculos', 1, 4, noRange());

    expect(service.records().map(r => r.id)).toEqual(['r1', 'r2']);
    expect(service.isLoading()).toBe(false);
    expect(service.isLoadingHistory()).toBe(true);
    expect(repo.search.mock.calls[1].slice(2)).toEqual([null, 2, { scope: 'historico' }]);

    history$.next(result(['h1', 'h2'], 700, ['h-cursor']));
    history$.complete();

    expect(service.records().map(r => r.id)).toEqual(['r1', 'r2', 'h1', 'h2']);
    expect(service.totalRecords()).toBe(702);
    expect(service.hasMoreResults()).toBe(true);
    expect(service.isLoadingHistory()).toBe(false);
  });

  it('should continue page 2 inside -historico with its own cursor', () => {
    service.initializeIndexAndState('vehiculos', 1, 4, noRange());
    history$.next(result(['h1', 'h2'], 700, ['h-cursor']));
    history$.complete();

    repo.search.mockClear();
    repo.search.mockImplementation((_i: any, _f: any, _c: any, _s: any, o?: any) =>
      of(o?.scope === 'historico' ? result(['h3', 'h4', 'h5', 'h6'], 700, ['h-cursor-2']) : result([], 2, null)));
    service.setPage(2);

    const historyCall = repo.search.mock.calls.find((c: any[]) => c[4]?.scope === 'historico');
    expect(historyCall.slice(2, 4)).toEqual([['h-cursor'], 4]);
    expect(service.records().map(r => r.id)).toEqual(['h3', 'h4', 'h5', 'h6']);
    expect(service.totalRecords()).toBe(702);
  });

  it('should cancel the pending -historico request when filters change', () => {
    const requests: Subject<any>[] = [];
    repo.search.mockImplementation((_i: any, _f: any, _c: any, _s: any, o?: any) => {
      if (o?.scope !== 'historico') return of(result(['r1'], 1, null));
      const request = new Subject<any>();
      requests.push(request);
      return request;
    });
    service.initializeIndexAndState('vehiculos', 1, 4, noRange());
    expect(requests[0].observed).toBe(true);

    service.updateFilters({ camaras: ['Patio'] });

    expect(requests[0].observed).toBe(false);
    expect(requests[1].observed).toBe(true);
    expect(service.isLoadingHistory()).toBe(true); // la nueva búsqueda progresiva espera su propio histórico
    expect(repo.search.mock.calls.at(-1)[1]).toEqual(expect.objectContaining({ camaras: ['Patio'] }));
  });

  it('should cancel and discard a half-loaded page when leaving the view', () => {
    service.initializeIndexAndState('vehiculos', 1, 4, noRange());
    service.cancelPendingSearch();

    expect(history$.observed).toBe(false);
    expect(service.isLoadingHistory()).toBe(false);
    expect(service.records()).toEqual([]);
  });

  it('should fall back to the family alias without an error when -recientes is not exposed', () => {
    repo.search.mockImplementation((_i: any, _f: any, _c: any, _s: any, o?: any) => o?.scope === 'recientes'
      ? throwError(() => new MetadataSearchError('forbidden'))
      : of(result(['f1'], 1, null)));

    service.initializeIndexAndState('vehiculos', 1, 4, noRange());

    expect(service.searchError()).toBeNull();
    expect(service.records().map(r => r.id)).toEqual(['f1']);
    expect(repo.search.mock.calls.at(-1)[4]).toEqual({ scope: 'familia' });
  });
});

describe('MetadataService (Fase 3: reintento y filtros por familia)', () => {
  let service: MetadataService;
  let repo: any;

  const makeRecord = (id: string) => ({ id, camara: 'Cam 1', timestamp: '2026-11-12T10:00:00Z', confiabilidad: 0.9, colores: [] }) as any;
  const page = (ids: string[]) => of({ records: ids.map(makeRecord), total: ids.length, totalIsLowerBound: false, nextCursor: null });

  beforeEach(() => {
    repo = {
      getAvailableIndices: vi.fn().mockReturnValue(of([])),
      search: vi.fn().mockReturnValue(page(['a'])),
      skipCursor: vi.fn().mockReturnValue(of(null)),
      count: vi.fn().mockReturnValue(of(0)),
      getFilterOptions: vi.fn().mockReturnValue(of(defaultFilterOptions())),
      getOldestTimestamp: vi.fn().mockReturnValue(of(null)),
      searchByImage: vi.fn().mockReturnValue(of([])),
      getById: vi.fn()
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        MetadataService,
        { provide: IMetadataRepository, useValue: repo },
        ...provideMetadataPorts()
      ]
    });
    service = TestBed.inject(MetadataService);
  });

  it('should repeat the same page and filters when retrying after an error', () => {
    repo.search.mockReturnValueOnce(throwError(() => new MetadataSearchError('unavailable')));
    // Con rango: una sola consulta a la familia por intento
    service.initializeIndexAndState('vehiculos', 1, 20,
      { ...service.createDefaultFilters(), camaras: ['Patio'], timestampDesde: new Date(Date.now() - 24 * 60 * 60 * 1000) });
    expect(service.searchError()).not.toBeNull();

    service.retryLastSearch();

    expect(service.searchError()).toBeNull();
    expect(service.records().map(r => r.id)).toEqual(['a']);
    const [first, second] = repo.search.mock.calls;
    expect(second.slice(0, 4)).toEqual(first.slice(0, 4));
    expect(second[1].camaras).toEqual(['Patio']);
  });

  it('should retry an image search with the same file', () => {
    repo.searchByImage.mockReturnValueOnce(throwError(() => new MetadataSearchError('unavailable')));
    service.initializeIndexAndState('personas', 1, 20, service.createDefaultFilters());
    const file = new File(['x'], 'x.jpg', { type: 'image/jpeg' });
    service.searchByImage(file).subscribe();
    expect(service.searchError()).not.toBeNull();

    service.retryLastSearch();

    expect(repo.searchByImage).toHaveBeenCalledTimes(2);
    expect(repo.searchByImage.mock.calls[1][1]).toBe(file);
    expect(service.searchError()).toBeNull();
  });

  it('should ignore the given filters that do not exist in the index being opened', () => {
    service.initializeIndexAndState('personas', 1, 20, { ...service.createDefaultFilters(), edad: ['adulto'], colores: ['rojo'] });
    service.initializeIndexAndState('vehiculos', 1, 20, service.filters());

    expect(service.filters().edad).toEqual([]);
    expect(service.filters().colores).toEqual(['rojo']);
    expect(repo.search.mock.calls.at(-1)[1].edad).toEqual([]);
  });

  it('should never apply a filter that does not exist in the active family', () => {
    service.initializeIndexAndState('vehiculos', 1, 20, service.createDefaultFilters());
    service.updateFilters({ genero: ['F'], marca: ['Mazda'] });
    expect(service.filters().genero).toEqual([]);
    expect(service.filters().marca).toEqual(['Mazda']);
  });

  it('should count the "24 h" shortcut as a filter and clear it back to the whole history', () => {
    service.initializeIndexAndState('vehiculos', 1, 20, service.createDefaultFilters());
    service.updateFilters({ timestampDesde: new Date(Date.now() - 24 * 60 * 60 * 1000), timestampHasta: null });
    expect(service.hasActiveFilters(service.filters())).toBe(true);

    service.resetFilters();
    expect(service.filters().timestampDesde).toBeNull();
    expect(service.hasActiveFilters(service.filters())).toBe(false);
  });

  it('should add live brand and model values to the menus', () => {
    service.initializeIndexAndState('vehiculos', 1, 20, service.createDefaultFilters());
    service.incorporateRecordIntoFilterOptions({ ...makeRecord('v'), marca: 'Mazda', modeloVehiculo: 'CX-5' });
    expect(service.filterOptions().marcas).toEqual(['Mazda']);
    expect(service.filterOptions().modelosVehiculo).toEqual(['CX-5']);
  });

  it('should NOT increment totalRecords above 10000 when totalIsLowerBound is true', () => {
    service.activeIndex.set('vehiculos');
    service.isViewActive.set(true);
    service.filters.set({ ...service.createDefaultFilters(), camaras: ['Patio'] });
    service.totalRecords.set(10000);
    service.totalIsLowerBound.set(true);

    service.addNewRecord(makeRecord('v-buf'));
    expect(service.bufferedEvents().length).toBe(1);

    service.applyBufferedEvents();
    expect(service.totalRecords()).toBe(10000);
    expect(service.totalIsLowerBound()).toBe(true);

    service.filters.set(service.createDefaultFilters());
    service.totalRecords.set(10000);
    service.totalIsLowerBound.set(true);
    service.setLivePaused(false);
    service.addNewRecord(makeRecord('v-live'));
    expect(service.totalRecords()).toBe(10000);
    expect(service.totalIsLowerBound()).toBe(true);
  });

  it('should resolve lower-bound total once loadAvailableIndices finishes after search (race condition)', () => {
    service.isViewActive.set(true);
    repo.search.mockImplementation((_i: any, _f: any, _c: any, _s: any, o?: any) => {
      if (o?.scope === 'recientes') {
        return of({ records: [makeRecord('v-1')], total: 10000, totalIsLowerBound: true, nextCursor: ['after-v-1'] });
      }
      return of({ records: [], total: 10000, totalIsLowerBound: true, nextCursor: null });
    });

    service.initializeIndexAndState('vehiculos', 1, 20, service.createDefaultFilters());
    expect(service.totalRecords()).toBe(20000);
    expect(service.totalIsLowerBound()).toBe(true);

    repo.getAvailableIndices.mockReturnValue(of([{ name: 'vehiculos', count: 25432 }]));
    service.loadAvailableIndices(true).subscribe();

    expect(service.totalRecords()).toBe(25432);
    expect(service.totalIsLowerBound()).toBe(false);
  });

  it('should catch up to sidebar count and refresh page 1 when switching to live if sidebar is ahead', () => {
    service.isViewActive.set(true);
    repo.search.mockImplementation((_i: any, _f: any, _c: any, _s: any, o?: any) => {
      if (o?.scope === 'recientes') {
        return of({ records: [makeRecord('p-9000')], total: 1000, totalIsLowerBound: false, nextCursor: ['after-9000'] });
      }
      return of({ records: [], total: 8000, totalIsLowerBound: false, nextCursor: null });
    });

    service.initializeIndexAndState('personas', 1, 20, service.createDefaultFilters());
    expect(service.totalRecords()).toBe(9000);
    expect(service.isLivePaused()).toBe(true);

    // Simula que el sidebar recibió 500 incrementos mientras el buffer no pudo cargarlos todos
    for (let i = 0; i < 500; i++) {
      service.incrementIndexCount('personas');
    }
    expect(service.availableIndices().find(i => i.name === 'personas')?.count).toBe(9500);

    repo.search.mockImplementation((_i: any, _f: any, _c: any, _s: any, o?: any) => {
      if (o?.scope === 'recientes') {
        return of({ records: [makeRecord('p-9500')], total: 1500, totalIsLowerBound: false, nextCursor: ['after-9500'] });
      }
      return of({ records: [], total: 8000, totalIsLowerBound: false, nextCursor: null });
    });

    service.toggleLivePause();

    expect(service.isLivePaused()).toBe(false);
    expect(service.totalRecords()).toBe(9500);
    expect(service.records().map(r => r.id)).toEqual(['p-9500']);
  });

  it('should sync sidebar count when an unrestricted search returns an exact total (<= 10000)', () => {
    service.availableIndices.set([{ name: 'personas', count: 150 }]);
    repo.search.mockImplementation((_i: any, _f: any, _c: any, _s: any, o?: any) => {
      if (o?.scope === 'recientes') {
        return of({ records: [makeRecord('p-1')], total: 55, totalIsLowerBound: false, nextCursor: null });
      }
      return of({ records: [], total: 100, totalIsLowerBound: false, nextCursor: null });
    });

    service.initializeIndexAndState('personas', 1, 20, service.createDefaultFilters());

    expect(service.totalRecords()).toBe(155);
    expect(service.availableIndices().find(i => i.name === 'personas')?.count).toBe(155);
  });
});
