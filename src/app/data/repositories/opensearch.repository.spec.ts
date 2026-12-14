import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import { OpenSearchRepository } from './opensearch.repository';
import { MetadataMapper } from '../mappers/metadata.mapper';
import { defaultFilterState } from '../../core/domain/entities/metadata.filters.models';
import { AppEnvironment } from '../../core/config/app-environment';

describe('OpenSearchRepository (Snapshot query options)', () => {
  let repository: OpenSearchRepository;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        OpenSearchRepository
      ]
    });

    repository = TestBed.inject(OpenSearchRepository);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should apply snapshotHasta and excludeIds without altering user filters', () => {
    const snapshotHasta = new Date('2026-11-12T10:00:00.000Z');
    const filters = {
      ...defaultFilterState(),
      timestampDesde: new Date('2026-11-12T08:00:00.000Z'),
      timestampHasta: new Date('2026-11-12T23:59:59.000Z')
    };

    let result: any;
    repository.search('personas', filters, 2, 60, {
      snapshotHasta,
      excludeIds: ['buf-1', 'buf-2']
    }).subscribe(res => {
      result = res;
    });

    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/personas/_search`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body.from).toBe(60);
    expect(req.request.body.size).toBe(60);

    const filterClauses = req.request.body.query.bool.filter;
    expect(filterClauses).toContainEqual({
      range: {
        timestamp: {
          gte: '2026-11-12T08:00:00.000Z',
          lte: '2026-11-12T10:00:00.000Z'
        }
      }
    });
    expect(filterClauses).toContainEqual({
      bool: {
        must_not: [
          { ids: { values: ['buf-1', 'buf-2'] } }
        ]
      }
    });

    req.flush({ hits: { total: { value: 0 }, hits: [] }, aggregations: {} });
    expect(result.total).toBe(0);
  });

  it('should preserve user timestampHasta when it is earlier than snapshotHasta', () => {
    const filters = {
      ...defaultFilterState(),
      timestampHasta: new Date('2026-11-10T12:00:00.000Z')
    };

    repository.search('personas', filters, 1, 60, {
      snapshotHasta: new Date('2026-11-12T10:00:00.000Z'),
      excludeIds: []
    }).subscribe();

    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/personas/_search`);
    const filterClauses = req.request.body.query.bool.filter;
    expect(filterClauses).toContainEqual({
      range: {
        timestamp: {
          lte: '2026-11-10T12:00:00.000Z'
        }
      }
    });

    req.flush({ hits: { total: { value: 0 }, hits: [] }, aggregations: {} });
  });

  it('should map img_plate_crop_minio_object_name on vehicle records when present and default to empty string', () => {
    const withPlate = MetadataMapper.toDomainVehiculo({
      _id: 'veh-1',
      _score: 0.95,
      _source: {
        camara: 'Entrada',
        timestamp: '2026-11-17T10:00:00Z',
        confiabilidad: 0.95,
        img_minio_object_name: 'vehicles/veh-1.jpg',
        img_plate_crop_minio_object_name: 'plates/plate-1.jpg',
        tipo_objeto: 'automovil',
        colores: [],
        reconocimiento: 'ABC123'
      }
    });
    expect(withPlate.imgMinioObjectName).toBe('vehicles/veh-1.jpg');
    expect(withPlate.imgPlateCropMinioObjectName).toBe('plates/plate-1.jpg');

    const withoutPlate = MetadataMapper.toDomainVehiculo({
      _id: 'veh-2',
      _score: 0.9,
      _source: {
        camara: 'Entrada',
        timestamp: '2026-11-17T10:01:00Z',
        confiabilidad: 0.9,
        img_minio_object_name: 'vehicles/veh-2.jpg',
        tipo_objeto: 'camioneta',
        colores: [],
        reconocimiento: ''
      }
    });
    expect(withoutPlate.imgMinioObjectName).toBe('vehicles/veh-2.jpg');
    expect(withoutPlate.imgPlateCropMinioObjectName).toBe('');
  });

  it('should sanitize snake_case colors, drop empty colors, and map fields in searchByImage for rostros', () => {
    const file = new File(['face-bytes'], 'rostro.jpg', { type: 'image/jpeg' });
    let results: any[] = [];

    repository.searchByImage('rostros', file, 50).subscribe(res => {
      results = res;
    });

    const req = httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/extra/search_faces_by_img?size=50`);
    expect(req.request.method).toBe('POST');

    req.flush([
      {
        id: 'face-1',
        camara: 'Entrada',
        camara_id: 'cam-1',
        camara_id_nx: 'nx-uuid-1',
        timestamp: '2026-11-30T10:00:00Z',
        confiabilidad: 0.92,
        img_minio_object_name: 'faces/face-1.jpg',
        edad: 'adulto',
        genero: 'masculino',
        reconocimiento: 'Juan',
        colores: [
          { color_text: 'Claro', r: 220, g: 200, b: 180, porcentaje: 0.8 },
          { color_text: '   ', r: 0, g: 0, b: 0, porcentaje: 0.1 },
          null
        ],
        embedding: [0.1, 0.2, 0.3]
      },
      {
        id: 'face-2',
        camara: 'Salida',
        timestamp: '2026-11-30T10:05:00Z',
        confiabilidad: 0.85,
        url_img: 'faces/face-2.jpg',
        colores: [{}, { color_text: '' }]
      }
    ]);

    expect(results.length).toBe(2);
    expect(results[0].id).toBe('face-1');
    expect(results[0].camara_id).toBe('cam-1');
    expect(results[0].camaraIdNx).toBe('nx-uuid-1');
    expect(results[0].imgMinioObjectName).toBe('faces/face-1.jpg');
    expect(results[0].embedding).toEqual([0.1, 0.2, 0.3]);
    expect(results[0].colores).toEqual([
      { colorText: 'Claro', r: 220, g: 200, b: 180, porcentaje: 0.8 }
    ]);

    expect(results[1].id).toBe('face-2');
    expect(results[1].imgMinioObjectName).toBe('faces/face-2.jpg');
    expect(results[1].embedding).toBeUndefined();
    expect(results[1].colores).toEqual([]);
  });

  it('should call /frontend/extra/search_persons_by_img and map PersonSearchResponse fields', () => {
    const file = new File(['person-bytes'], 'persona.jpg', { type: 'image/jpeg' });
    let results: any[] = [];

    repository.searchByImage('personas', file, 25).subscribe(res => {
      results = res;
    });

    const req = httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/extra/search_persons_by_img?size=25`);
    expect(req.request.method).toBe('POST');

    req.flush([
      {
        id: 'Qk3n9ZMBx1',
        similitud: 0.83,
        score: 0.855,
        tipo_objeto: 'persona',
        confiabilidad: 0.91,
        camara: 'Acceso principal',
        camara_id: 'camara_001',
        camara_id_nx: 'nx-cam-1',
        timestamp: '2026-12-01T10:35:00',
        img_minio_object_name: 'images/personas/2026/12/01/abc.jpg',
        edad: 'adulto',
        genero: 'masculino',
        colores: [
          { color_text: 'azul', r: 30, g: 60, b: 160, porcentaje: 42.5 },
          { color_text: '  ', r: 0, g: 0, b: 0, porcentaje: 1 }
        ],
        posturas: [
          { postura: 'Caminando', conteo: 12 },
          { postura: '   ', conteo: 1 },
          null
        ]
      },
      {
        id: 'pers-sim-fallback',
        similitud: 0.77,
        confiabilidad: null,
        camara: 'Pasillo',
        timestamp: '2026-12-01T10:40:00',
        img_minio_object_name: 'images/personas/2.jpg',
        colores: null,
        posturas: null
      }
    ]);

    expect(results.length).toBe(2);
    expect(results[0].id).toBe('Qk3n9ZMBx1');
    expect(results[0].tipoObjeto).toBe('persona');
    expect(results[0].confiabilidad).toBe(0.91);
    expect(results[0].edad).toBe('adulto');
    expect(results[0].genero).toBe('masculino');
    expect(results[0].camaraIdNx).toBe('nx-cam-1');
    expect(results[0].imgMinioObjectName).toBe('images/personas/2026/12/01/abc.jpg');
    expect(results[0].colores).toEqual([
      { colorText: 'azul', r: 30, g: 60, b: 160, porcentaje: 42.5 }
    ]);
    expect(results[0].posturas).toEqual([
      { postura: 'Caminando', conteo: 12 }
    ]);

    expect(results[1].id).toBe('pers-sim-fallback');
    expect(results[1].confiabilidad).toBe(0.77);
    expect(results[1].colores).toEqual([]);
    expect(results[1].posturas).toEqual([]);
  });

  it('should call /frontend/extra/search_vehicles_by_img and map VehicleSearchResponse fields', () => {
    const file = new File(['veh-bytes'], 'vehiculo.jpg', { type: 'image/jpeg' });
    let results: any[] = [];

    repository.searchByImage('vehiculos', file, 40).subscribe(res => {
      results = res;
    });

    const req = httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/extra/search_vehicles_by_img?size=40`);
    expect(req.request.method).toBe('POST');

    req.flush([
      {
        id: 'Zp2m1ZMBx7',
        similitud: 0.88,
        score: 0.893,
        tipo_objeto: 'auto',
        confiabilidad: 0.87,
        camara: 'Portería norte',
        camara_id: 'camara_007',
        timestamp: '2026-12-01T10:35:00',
        img_minio_object_name: 'images/vehiculos/2026/12/01/def.jpg',
        img_plate_crop_minio_object_name: 'images/vehiculos/2026/12/01/plate.jpg',
        reconocimiento: 'ABC123',
        marca: 'Chevrolet',
        marca_confianza: 0.62,
        modelo_vehiculo: 'Spark',
        modelo_vehiculo_confianza: 0.41,
        colores: [
          { color_text: 'rojo', r: 170, g: 20, b: 25, porcentaje: 61.0 },
          { color_text: '', r: 0, g: 0, b: 0, porcentaje: 0 }
        ]
      },
      {
        id: 'veh-sim-fallback',
        similitud: 0.81,
        confiabilidad: null,
        camara: 'Acceso sur',
        timestamp: '2026-12-01T10:42:00',
        img_minio_object_name: 'images/vehiculos/2.jpg',
        reconocimiento: null,
        img_plate_crop_minio_object_name: null,
        colores: []
      }
    ]);

    expect(results.length).toBe(2);
    expect(results[0].id).toBe('Zp2m1ZMBx7');
    expect(results[0].tipoObjeto).toBe('auto');
    expect(results[0].confiabilidad).toBe(0.87);
    expect(results[0].reconocimiento).toBe('ABC123');
    expect(results[0].imgMinioObjectName).toBe('images/vehiculos/2026/12/01/def.jpg');
    expect(results[0].imgPlateCropMinioObjectName).toBe('images/vehiculos/2026/12/01/plate.jpg');
    expect(results[0].colores).toEqual([
      { colorText: 'rojo', r: 170, g: 20, b: 25, porcentaje: 61.0 }
    ]);

    expect(results[1].id).toBe('veh-sim-fallback');
    expect(results[1].confiabilidad).toBe(0.81);
    expect(results[1].reconocimiento).toBe('');
    expect(results[1].imgPlateCropMinioObjectName).toBe('');
  });
});

