import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SystemParametersService } from './system-parameters.service';
import { ISystemParametersRepository } from '../domain/repositories/system-parameters.repository';
import { SystemParametersHttpRepository } from '../../data/repositories/system-parameters-http.repository';
import {
  DEFAULT_SYSTEM_PARAMETERS,
  SystemParametersResponse
} from '../domain/entities/system-parameters.models';
import { AppEnvironment } from '../config/app-environment';

describe('SystemParametersService', () => {
  let service: SystemParametersService;
  let http: HttpTestingController;
  const endpointUrl = `${AppEnvironment.apiUrl}/frontend/system_parameters/`;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ISystemParametersRepository, useClass: SystemParametersHttpRepository }
      ]
    });
    service = TestBed.inject(SystemParametersService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('should load system parameters and update signals', () => {
    const mockResponse: SystemParametersResponse = {
      parameters: {
        humbral_similitud_color: 180,
        humbral_similitud_reid: 80,
        max_frames_to_delete: 120,
        segundos_previos: 7,
        segundos_posteriores: 6
      },
      updated_by: 'operador@azor.local',
      updated_at: '2026-12-03T11:30:00Z'
    };

    service.loadParameters().subscribe();
    expect(service.isLoading()).toBe(true);

    const req = http.expectOne(r => r.method === 'GET' && r.url === endpointUrl);
    req.flush(mockResponse);

    expect(service.isLoading()).toBe(false);
    expect(service.error()).toBeNull();
    expect(service.parameters()).toEqual(mockResponse.parameters);
    expect(service.updatedBy()).toBe('operador@azor.local');
    expect(service.updatedAt()).toBe('2026-12-03T11:30:00Z');
  });

  it('should update partial parameters via PATCH and refresh signals', () => {
    const patchPayload = { humbral_similitud_reid: 85 };
    const mockResponse: SystemParametersResponse = {
      parameters: {
        ...DEFAULT_SYSTEM_PARAMETERS,
        humbral_similitud_reid: 85
      },
      updated_by: 'admin@azor.local',
      updated_at: '2026-12-03T12:15:00Z'
    };

    service.updateParameters(patchPayload).subscribe();
    expect(service.isSaving()).toBe(true);

    const req = http.expectOne(r => r.method === 'PATCH' && r.url === endpointUrl);
    expect(req.request.body).toEqual(patchPayload);
    req.flush(mockResponse);

    expect(service.isSaving()).toBe(false);
    expect(service.parameters()).toEqual(mockResponse.parameters);
  });

  it('should send DEFAULT_SYSTEM_PARAMETERS when resetToDefaults() is called', () => {
    const mockResponse: SystemParametersResponse = {
      parameters: { ...DEFAULT_SYSTEM_PARAMETERS },
      updated_by: 'admin@azor.local',
      updated_at: '2026-12-03T12:30:00Z'
    };

    service.resetToDefaults().subscribe();

    const req = http.expectOne(r => r.method === 'PATCH' && r.url === endpointUrl);
    expect(req.request.body).toEqual(DEFAULT_SYSTEM_PARAMETERS);
    req.flush(mockResponse);

    expect(service.parameters()).toEqual(DEFAULT_SYSTEM_PARAMETERS);
  });

  it('should set error signal and clear flags when GET fails', () => {
    let errored = false;
    service.loadParameters().subscribe({
      error: () => {
        errored = true;
      }
    });

    const req = http.expectOne(r => r.method === 'GET' && r.url === endpointUrl);
    req.flush({ detail: 'Error interno al consultar parámetros' }, { status: 500, statusText: 'Server Error' });

    expect(errored).toBe(true);
    expect(service.isLoading()).toBe(false);
    expect(service.error()).toBe('Error interno al consultar parámetros');
  });
});

