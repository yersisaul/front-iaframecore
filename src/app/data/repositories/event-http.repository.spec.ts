import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import { EventHttpRepository } from './event-http.repository';
import { defaultEventFilters } from '../../core/domain/entities/event.models';
import { AppEnvironment } from '../../core/config/app-environment';
import { LoggerService } from '../../core/services/logger.service';

describe('EventHttpRepository (Excluded analytics defense)', () => {
  let repository: EventHttpRepository;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        EventHttpRepository,
        { provide: LoggerService, useValue: { debug: () => {}, warn: () => {}, error: () => {}, recover: () => (s: any) => s } }
      ]
    });

    repository = TestBed.inject(EventHttpRepository);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('includes accented and unaccented traffic clauses in OpenSearch must_not', () => {
    let result: any;
    repository.search(defaultEventFilters(), 1, 20).subscribe(res => (result = res));

    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/eventos/_search`);
    const mustNot = req.request.body.query.bool.must_not as any[];

    expect(mustNot).toContainEqual({ wildcard: { analitica: { value: '*trafico*', case_insensitive: true } } });
    expect(mustNot).toContainEqual({ wildcard: { analitica: { value: '*tráfico*', case_insensitive: true } } });
    expect(mustNot).toContainEqual({ wildcard: { 'analitica.keyword': { value: '*tráfico*', case_insensitive: true } } });
    expect(mustNot).toContainEqual({ match_phrase: { analitica: 'analisis_de_trafico' } });

    req.flush({
      hits: {
        total: { value: 3 },
        hits: [
          { _id: '1', _source: { analitica: 'Cruce de Línea', nombre_camara: 'Cam 1', timestamp: '2026-11-30T10:00:00Z' } },
          { _id: '2', _source: { analitica: 'Análisis de Tráfico', nombre_camara: 'Cam 1', timestamp: '2026-11-30T10:01:00Z' } },
          { _id: '3', _source: { analitica: 'Permanencia de objeto', nombre_camara: 'Cam 1', timestamp: '2026-11-30T10:02:00Z' } }
        ]
      },
      aggregations: {}
    });

    expect(result.records.map((r: any) => r.analitica)).toEqual(['Cruce de Línea']);
    expect(result.total).toBe(1);
  });

  it('filters out traffic and permanence records in massive monitoring fetch (pageSize=10000)', () => {
    let result: any;
    repository.search(defaultEventFilters(), 1, 10000).subscribe(res => (result = res));

    const req = httpMock.expectOne(`${AppEnvironment.openSearchBaseUrl}/eventos/_search`);
    req.flush({
      hits: {
        total: { value: 3 },
        hits: [
          { _id: '10', _source: { analitica: 'Análisis de Tráfico', nombre_camara: 'Cam A', timestamp: '2026-11-30T11:00:00Z' }, sort: [1] },
          { _id: '11', _source: { analitica: 'Objeto en área', nombre_camara: 'Cam A', timestamp: '2026-11-30T11:01:00Z' }, sort: [2] },
          { _id: '12', _source: { analitica: 'analisis_de_trafico', nombre_camara: 'Cam B', timestamp: '2026-11-30T11:02:00Z' }, sort: [3] }
        ]
      },
      aggregations: {}
    });

    expect(result.records.map((r: any) => r.id)).toEqual(['11']);
    expect(result.total).toBe(1);
  });
});

