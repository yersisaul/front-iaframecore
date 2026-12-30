import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import { OpenSearchRepository } from './opensearch.repository';
import { MetadataMapper } from '../mappers/metadata.mapper';
import { defaultFilterState } from '../../core/domain/entities/metadata.filters.models';
import { MetadataSearchError } from '../../core/domain/repositories/metadata.repository';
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
    repository.search('personas', filters, ['2026-11-12T09:00:00Z', 'img/a.jpg'], 60, {
      snapshotHasta,
      excludeIds: ['buf-1', 'buf-2']
    }).subscribe(res => {
      result = res;
    });

    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/personas/_search`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body.from).toBeUndefined();
    expect(req.request.body.search_after).toEqual(['2026-11-12T09:00:00Z', 'img/a.jpg']);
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

    repository.search('personas', filters, null, 60, {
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
        confidence: 0.82,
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
    // `confidence` es el parecido; `confiabilidad` sigue siendo la confianza de la detección
    expect(results[0]).toMatchObject({ confidence: 0.82, confiabilidad: 0.92 });
    expect(results[1].confidence).toBeUndefined();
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
        confidence: 0.855,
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
    expect(results[0].confidence).toBe(0.855);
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
        confidence: 0.893,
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
    expect(results[0].confidence).toBe(0.893);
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

    // Marca y modelo (mapping v4) solo cuando el backend los calculó
    expect(results[0]).toMatchObject({ marca: 'Chevrolet', marcaConfianza: 0.62, modeloVehiculo: 'Spark', modeloVehiculoConfianza: 0.41 });
    expect(results[1]).not.toHaveProperty('marca');
    expect(results[1]).not.toHaveProperty('modeloVehiculo');
  });

  it('should map brand and model on listed vehicles only when present', () => {
    const base = { camara: 'Entrada', timestamp: '2026-11-17T10:00:00Z', confiabilidad: 0.9, tipo_objeto: 'auto', colores: [], reconocimiento: '' };
    const withModel = MetadataMapper.toDomainVehiculo({
      _id: 'veh-m', _source: { ...base, marca: ' Mazda ', marca_confianza: 0.7, modelo_vehiculo: 'CX-5', modelo_vehiculo_confianza: 0.5 }
    } as any);
    expect(withModel).toMatchObject({ marca: 'Mazda', marcaConfianza: 0.7, modeloVehiculo: 'CX-5', modeloVehiculoConfianza: 0.5 });

    const empty = MetadataMapper.toDomainVehiculo({ _id: 'veh-e', _source: { ...base, marca: '', marca_confianza: 0.2, modelo_vehiculo: null } } as any);
    expect(empty).not.toHaveProperty('marca');
    expect(empty).not.toHaveProperty('marcaConfianza');
    expect(empty).not.toHaveProperty('modeloVehiculo');
  });

  it('should read brand and model menus from the catalog aggregations', () => {
    let options: any;
    repository.getFilterOptions('vehiculos', { desde: null, hasta: null }).subscribe(o => options = o);
    const req = httpMock.expectOne(r => r.url.includes('/vehiculos/_search'));
    expect(req.request.body.aggs.marca_vals).toEqual({ terms: { field: 'marca', size: 200 } });
    req.flush({ hits: { hits: [] }, aggregations: {
      marca_vals: { buckets: [{ key: 'Mazda', doc_count: 3 }] },
      modelo_vehiculo_vals: { buckets: [{ key: 'CX-5', doc_count: 2 }] }
    } });
    expect(options.marcas).toEqual(['Mazda']);
    expect(options.modelosVehiculo).toEqual(['CX-5']);
  });

  // ── Fase 0: contrato de índices por alias ──────────────────────────────────

  const lastHit = (id: string) => ({ _id: id, _score: null, _source: { camara: 'C', timestamp: '2026-11-12T10:00:00Z', confiabilidad: 0.9, colores: [] }, sort: [1762941600000, `img/${id}.jpg`] });

  it('getById should use _search with an ids query (works on aliases) instead of _doc', () => {
    let record: any;
    repository.getById('vehiculos', 'doc-42').subscribe(r => { record = r; });

    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/vehiculos/_search`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body.size).toBe(1);
    expect(req.request.body.query).toEqual({ ids: { values: ['doc-42'] } });
    expect(req.request.body._source).toEqual({ excludes: ['embedding'] });
    req.flush({ hits: { total: { value: 1, relation: 'eq' }, hits: [{ ...lastHit('doc-42'), _index: 'vehiculos-legacy' }] } });
    expect(record.id).toBe('doc-42');
  });

  it('getById should fail with not_found when the alias has no such document', () => {
    let error: any;
    repository.getById('personas', 'missing').subscribe({ error: e => { error = e; } });
    httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/personas/_search`)
      .flush({ hits: { total: { value: 0, relation: 'eq' }, hits: [] } });
    expect(error).toBeInstanceOf(MetadataSearchError);
    expect(error.kind).toBe('not_found');
  });

  it('findEmbedding should read only the stored vector of the record by id', () => {
    let embedding: number[] | null = null;
    repository.findEmbedding('vehiculos', 'veh-7').subscribe(v => { embedding = v; });

    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/vehiculos/_search`);
    expect(req.request.body.query).toEqual({ ids: { values: ['veh-7'] } });
    expect(req.request.body._source).toEqual(['embedding']);
    req.flush({ hits: { total: { value: 1, relation: 'eq' }, hits: [{ _id: 'veh-7', _source: { embedding: [0.1, 0.2] } }] } });
    expect(embedding).toEqual([0.1, 0.2]);
  });

  it('findEmbedding should return null when the record has no vector', () => {
    let embedding: number[] | null | undefined;
    repository.findEmbedding('personas', 'p-1').subscribe(v => { embedding = v; });
    httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/personas/_search`)
      .flush({ hits: { total: { value: 1, relation: 'eq' }, hits: [{ _id: 'p-1', _source: {} }] } });
    expect(embedding).toBeNull();
  });

  it('searchByEmbedding should send a plain k-NN query (no filter inside knn) and map the hits', () => {
    let records: any[] = [];
    repository.searchByEmbedding('vehiculos', [0.3, 0.4], 100).subscribe(r => { records = r; });

    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/vehiculos/_search`);
    expect(req.request.body.size).toBe(100);
    expect(req.request.body.query).toEqual({ knn: { embedding: { vector: [0.3, 0.4], k: 100 } } });
    expect(req.request.body._source).toEqual({ excludes: ['embedding'] });
    req.flush({ hits: { total: { value: 2, relation: 'eq' }, hits: [lastHit('veh-1'), lastHit('veh-2')] } });
    expect(records.map(r => r.id)).toEqual(['veh-1', 'veh-2']);
  });

  it.each(['rostros', 'personas', 'vehiculos'] as const)('searchByEmbedding should expose the k-NN score as confidence on %s, also for identical images', index => {
    let records: any[] = [];
    repository.searchByEmbedding(index, [0.3, 0.4], 100).subscribe(r => { records = r; });
    const hits = [1.0000001, 1, 0.74].map((_score, i) => ({ ...lastHit(`r-${i}`), _score }));
    httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/${index}/_search`).flush({ hits: { total: { value: 3, relation: 'eq' }, hits } });
    expect(records.map(r => r.confidence)).toEqual([1, 1, 0.74]);
    expect(records.map(r => r.confiabilidad)).toEqual([0.9, 0.9, 0.9]);
  });

  it('search should cap the count, sort with a tie-breaker, exclude embedding and never send aggregations', () => {
    let result: any;
    repository.search('vehiculos', defaultFilterState(), null, 2).subscribe(r => { result = r; });

    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/vehiculos/_search`);
    const body = req.request.body;
    expect(body.track_total_hits).toBe(10000);
    expect(body.timeout).toBe('10s');
    expect(body._source).toEqual({ excludes: ['embedding'] });
    expect(body.sort).toEqual([
      { timestamp: { order: 'desc' } },
      { img_minio_object_name: { order: 'asc', unmapped_type: 'keyword' } }
    ]);
    expect(body.aggs).toBeUndefined();
    expect(body.from).toBeUndefined();
    expect(body.search_after).toBeUndefined();
    expect(body.query).toEqual({ match_all: {} });

    req.flush({ hits: { total: { value: 10000, relation: 'gte' }, hits: [lastHit('a'), lastHit('b')] } });
    expect(result.total).toBe(10000);
    expect(result.totalIsLowerBound).toBe(true);
    expect(result.nextCursor).toEqual([1762941600000, 'img/b.jpg']);
  });

  it('search should report no next cursor on the last page', () => {
    let result: any;
    repository.search('vehiculos', defaultFilterState(), null, 60).subscribe(r => { result = r; });
    httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/vehiculos/_search`)
      .flush({ hits: { total: { value: 1, relation: 'eq' }, hits: [lastHit('only')] } });
    expect(result.nextCursor).toBeNull();
    expect(result.totalIsLowerBound).toBe(false);
  });

  it('search should use keyword fields with prefix/term case_insensitive: no .keyword, wildcard, fuzzy or query_string', () => {
    const filters = {
      ...defaultFilterState(),
      search: 'Entrada',
      reconocimiento: ['abc-123'],
      camaras: ['Portería Norte'],
      tipoObjeto: ['auto', 'camioneta'],
      colores: ['Rojo']
    };
    repository.search('vehiculos', filters, null, 60).subscribe();

    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/vehiculos/_search`);
    const json = JSON.stringify(req.request.body);
    expect(json).not.toContain('.keyword');
    expect(json).not.toContain('wildcard');
    expect(json).not.toContain('fuzziness');
    expect(json).not.toContain('query_string');
    expect(json).not.toContain('"global"');

    const clauses = req.request.body.query.bool.filter;
    expect(clauses).toContainEqual({ term: { camara: { value: 'Portería Norte', case_insensitive: true } } });
    expect(clauses).toContainEqual({
      bool: {
        should: [
          { term: { tipo_objeto: { value: 'auto', case_insensitive: true } } },
          { term: { tipo_objeto: { value: 'camioneta', case_insensitive: true } } }
        ],
        minimum_should_match: 1
      }
    });
    expect(clauses).toContainEqual({
      bool: {
        should: [
          { prefix: { reconocimiento: { value: 'abc-123', case_insensitive: true } } },
          { prefix: { reconocimiento: { value: 'abc123', case_insensitive: true } } }
        ],
        minimum_should_match: 1
      }
    });
    expect(clauses).toContainEqual({
      nested: { path: 'colores', query: { term: { 'colores.color_text': { value: 'Rojo', case_insensitive: true } } }, ignore_unmapped: true }
    });
    expect(clauses).toContainEqual({
      bool: {
        should: [
          { prefix: { camara: { value: 'Entrada', case_insensitive: true } } },
          { prefix: { reconocimiento: { value: 'Entrada', case_insensitive: true } } },
          { prefix: { tipo_objeto: { value: 'Entrada', case_insensitive: true } } }
        ],
        minimum_should_match: 1
      }
    });
    req.flush({ hits: { total: { value: 0, relation: 'eq' }, hits: [] } });
  });

  it('search should propagate errors without retrying a simplified query', () => {
    let error: any;
    repository.search('rostros', defaultFilterState(), null, 60).subscribe({ error: e => { error = e; } });
    httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/rostros/_search`)
      .flush({ error: 'down' }, { status: 503, statusText: 'Service Unavailable' });
    httpMock.expectNone(`${AppEnvironment.openSearchBaseUrl}/rostros/_search`);
    expect(error).toBeInstanceOf(MetadataSearchError);
    expect(error.kind).toBe('unavailable');
  });

  it('search should treat a timed_out response as an error', () => {
    let error: any;
    repository.search('rostros', defaultFilterState(), null, 60).subscribe({ error: e => { error = e; } });
    httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/rostros/_search`)
      .flush({ timed_out: true, hits: { total: { value: 3, relation: 'eq' }, hits: [] } });
    expect(error.kind).toBe('timeout');
  });

  it('skipCursor should advance with sort values only and return the last cursor', () => {
    let cursor: any;
    repository.skipCursor('vehiculos', defaultFilterState(), ['start'], 2).subscribe(c => { cursor = c; });

    const req = httpMock.expectOne(r => r.url === `${AppEnvironment.openSearchBaseUrl}/vehiculos/_search`);
    expect(req.request.body._source).toBe(false);
    expect(req.request.body.size).toBe(2);
    expect(req.request.body.search_after).toEqual(['start']);
    expect(req.request.params.get('filter_path')).toBe('timed_out,hits.hits.sort');
    req.flush({ hits: { hits: [{ sort: [2, 'x'] }, { sort: [1, 'y'] }] } });
    expect(cursor).toEqual([1, 'y']);
  });

  it('skipCursor should return null when there are fewer results than requested', () => {
    let cursor: any = 'unset';
    repository.skipCursor('vehiculos', defaultFilterState(), null, 5).subscribe(c => { cursor = c; });
    httpMock.expectOne(r => r.url === `${AppEnvironment.openSearchBaseUrl}/vehiculos/_search`)
      .flush({ hits: { hits: [{ sort: [2, 'x'] }] } });
    expect(cursor).toBeNull();
  });

  it('getFilterOptions should aggregate the last 24 h over the family alias without a range and never use global', () => {
    let options: any;
    repository.getFilterOptions('vehiculos', { desde: null, hasta: null }).subscribe(o => { options = o; });

    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/vehiculos/_search`);
    expect(req.request.body.size).toBe(0);
    expect(req.request.body.query).toEqual({ range: { timestamp: { gte: 'now-24h' } } });
    expect(JSON.stringify(req.request.body)).not.toContain('"global"');
    expect(req.request.body.aggs.camara_vals).toBeUndefined();
    req.flush({
      aggregations: {
        tipo_objeto_vals: { buckets: [{ key: 'auto' }] },
        reconocimiento_vals: { buckets: [{ key: 'ABC123' }] },
        colores_nested: { color_vals: { buckets: [{ key: 'rojo' }] } },
        confiabilidad_stats: { min: 0.2, max: 0.99 }
      }
    });
    expect(options.tipoObjeto).toEqual(['auto']);
    expect(options.reconocimientos).toEqual(['ABC123']);
    expect(options.colores).toEqual(['rojo']);
    expect(options.confiabilidadStats).toEqual({ min: 0.2, max: 0.99 });
  });

  it('getFilterOptions should aggregate over the family alias within the chosen range', () => {
    repository.getFilterOptions('personas', { desde: new Date('2026-11-01T00:00:00Z'), hasta: null }).subscribe();
    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/personas/_search`);
    expect(req.request.body.query).toEqual({ range: { timestamp: { gte: '2026-11-01T00:00:00.000Z' } } });
    req.flush({ aggregations: {} });
  });

  it('getAvailableIndices should count each family with GET _count', () => {
    let counts: any;
    repository.getAvailableIndices().subscribe(c => { counts = c; });
    for (const [name, count] of [['personas', 6], ['vehiculos', 22], ['rostros', 12], ['otros', 1]] as const) {
      const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/${name}/_count`);
      expect(req.request.method).toBe('GET');
      req.flush({ count });
    }
    expect(counts).toEqual([
      { name: 'personas', count: 6 },
      { name: 'vehiculos', count: 22 },
      { name: 'rostros', count: 12 },
      { name: 'otros', count: 1 }
    ]);
  });

  it('getOldestTimestamp should read the min aggregation', () => {
    let oldest: any;
    repository.getOldestTimestamp('rostros').subscribe(d => { oldest = d; });
    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/rostros/_search`);
    expect(req.request.body.aggs).toEqual({ min_ts: { min: { field: 'timestamp' } } });
    req.flush({ aggregations: { min_ts: { value: 1761955200000, value_as_string: '2026-11-01T00:00:00.000Z' } } });
    expect(oldest.toISOString()).toBe('2026-11-01T00:00:00.000Z');
  });
});
