import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi, describe, it, expect, beforeEach } from 'vitest';

import { MetadataService } from './metadata.service';
import { IMetadataRepository } from '../domain/repositories/metadata.repository';
import { SearchMetadataUseCase } from '../domain/use-cases/search-metadata.use-case';
import { defaultFilterOptions, defaultFilterState } from '../domain/entities/metadata.filters.models';

describe('MetadataService (Pause & Buffer)', () => {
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
        filterOptions: defaultFilterOptions()
      })),
      searchByImage: vi.fn().mockReturnValue(of([])),
      getById: vi.fn().mockReturnValue(of(null))
    };

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        MetadataService,
        SearchMetadataUseCase,
        { provide: IMetadataRepository, useValue: mockMetadataRepo }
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
      filterOptions: defaultFilterOptions()
    }));

    service.toggleLivePause(); // true -> false

    expect(service.isLivePaused()).toBe(false);
    expect(service.currentPage()).toBe(1);
    expect(service.bufferedEvents().length).toBe(0);
    expect(service.snapshotCutoff()).toBeNull();
    expect(mockMetadataRepo.search).toHaveBeenLastCalledWith(
      'personas',
      expect.anything(),
      1,
      60,
      undefined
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
      1,
      60,
      undefined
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
      filterOptions: defaultFilterOptions()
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
      filterOptions: defaultFilterOptions()
    }));

    service.initializeIndexAndState('vehiculos', 1, 60, defaultFilterState());

    expect(service.activeIndex()).toBe('vehiculos');
    expect(service.bufferedEvents().length).toBe(0);
    // La consulta al nuevo índice no debe heredar el snapshot ni el buffer del índice anterior
    expect(mockMetadataRepo.search).toHaveBeenLastCalledWith(
      'vehiculos',
      expect.anything(),
      1,
      60,
      undefined
    );
    // Mientras está pausado, el nuevo índice queda anclado a su propia carga inicial
    expect(service.snapshotCutoff()?.toISOString()).toBe('2026-11-12T11:30:00.000Z');
  });

  it('should anchor snapshotCutoff on initial load when paused and preserve snapshot + buffer across page 1 -> 2 -> 1', () => {
    mockMetadataRepo.search.mockReturnValue(of({
      records: [makeRecord('m-snap', '2026-11-12T10:00:00Z')],
      total: 120,
      filterOptions: defaultFilterOptions()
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
      2,
      60,
      {
        snapshotHasta: new Date('2026-11-12T10:00:00.000Z'),
        excludeIds: ['m-buf']
      }
    );
    expect(service.bufferedEvents().map(r => r.id)).toEqual(['m-buf']);

    service.setPage(1);
    expect(mockMetadataRepo.search).toHaveBeenLastCalledWith(
      'personas',
      expect.anything(),
      1,
      60,
      {
        snapshotHasta: new Date('2026-11-12T10:00:00.000Z'),
        excludeIds: ['m-buf']
      }
    );
    expect(service.bufferedEvents().map(r => r.id)).toEqual(['m-buf']);
  });

  it('should preserve snapshotCutoff and bufferedEvents when paging with active filters even if live mode is active', () => {
    service.setLivePaused(false);
    mockMetadataRepo.search.mockReturnValue(of({
      records: [makeRecord('m-filt-1', '2026-11-12T10:00:00Z')],
      total: 120,
      filterOptions: defaultFilterOptions()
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
      1,
      60,
      {
        snapshotHasta: new Date('2026-11-12T10:00:00.000Z'),
        excludeIds: ['m-filt-buf']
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
      filterOptions: defaultFilterOptions()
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
      search: 'previo',
      imageEmbedding: [0.9, 0.8]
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

    service.updateFilters({ tipoObjeto: [], reconocimiento: [], coincidenciaFiltro: 'sin_coincidencia' });
    expect(service.records().map(r => r.id)).toEqual(['veh-2']);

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

  it('should reset all other filters and imageFile when applySimilarityByEmbedding is invoked', () => {
    service.activeIndex.set('rostros');
    const prevFile = new File(['abc'], 'old.jpg', { type: 'image/jpeg' });
    service.allImageSearchResults.set([makeRecord('img-res', '2026-11-20T10:00:00Z') as any]);
    service.filters.set({
      ...defaultFilterState(),
      camaras: ['Cam 1'],
      search: 'algo',
      coincidenciaFiltro: 'sin_coincidencia',
      imageFile: prevFile,
      imageSearchUrl: 'blob:old'
    });

    mockMetadataRepo.search.mockReturnValue(of({
      records: [makeRecord('knn-1', '2026-11-25T10:00:00Z')],
      total: 1,
      filterOptions: defaultFilterOptions()
    }));

    service.applySimilarityByEmbedding([0.11, 0.22], 'faces/target.jpg');

    expect(service.allImageSearchResults()).toEqual([]);
    expect(service.filters()).toEqual({
      ...defaultFilterState(),
      imageEmbedding: [0.11, 0.22],
      imageSearchUrl: 'faces/target.jpg',
      imageFile: null
    });
    expect(mockMetadataRepo.search).toHaveBeenCalledWith(
      'rostros',
      expect.objectContaining({
        camaras: [],
        search: '',
        coincidenciaFiltro: 'all',
        imageEmbedding: [0.11, 0.22],
        imageSearchUrl: 'faces/target.jpg',
        imageFile: null
      }),
      1,
      60,
      undefined
    );
  });
});

