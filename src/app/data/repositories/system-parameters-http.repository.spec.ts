import '@angular/compiler';
import { Injector } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { of } from 'rxjs';
import { SystemParametersHttpRepository } from './system-parameters-http.repository';
import { AppEnvironment } from '../../core/config/app-environment';
import {
  DEFAULT_SYSTEM_PARAMETERS,
  SystemParametersResponse,
  SystemParametersUpdatePayload
} from '../../core/domain/entities/system-parameters.models';
import { LoggerService } from '../../core/services/logger.service';

describe('SystemParametersHttpRepository', () => {
  let repository: SystemParametersHttpRepository;
  let mockHttp: {
    get: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
  };
  let mockLogger: {
    error: ReturnType<typeof vi.fn>;
  };
  const endpointUrl = `${AppEnvironment.apiUrl}/frontend/system_parameters/`;

  beforeEach(() => {
    mockHttp = {
      get: vi.fn(),
      patch: vi.fn()
    };
    mockLogger = {
      error: vi.fn()
    };

    const injector = Injector.create({
      providers: [
        { provide: HttpClient, useValue: mockHttp },
        { provide: LoggerService, useValue: mockLogger },
        SystemParametersHttpRepository
      ]
    });

    repository = injector.get(SystemParametersHttpRepository);
  });

  it('GET /frontend/system_parameters/ - should fetch current system parameters', () => {
    const mockResponse: SystemParametersResponse = {
      parameters: { ...DEFAULT_SYSTEM_PARAMETERS },
      updated_by: 'admin@azor.local',
      updated_at: '2026-12-03T10:00:00Z'
    };

    mockHttp.get.mockReturnValue(of(mockResponse));

    let received: SystemParametersResponse | undefined;
    repository.getSystemParameters().subscribe(res => {
      received = res;
    });

    expect(mockHttp.get).toHaveBeenCalledWith(endpointUrl);
    expect(received).toEqual(mockResponse);
  });

  it('PATCH /frontend/system_parameters/ - should send partial update payload and return updated parameters', () => {
    const payload: SystemParametersUpdatePayload = {
      humbral_similitud_reid: 75,
      segundos_previos: 8
    };
    const mockResponse: SystemParametersResponse = {
      parameters: {
        ...DEFAULT_SYSTEM_PARAMETERS,
        ...payload
      },
      updated_by: 'admin@azor.local',
      updated_at: '2026-12-03T12:00:00Z'
    };

    mockHttp.patch.mockReturnValue(of(mockResponse));

    let received: SystemParametersResponse | undefined;
    repository.updateSystemParameters(payload).subscribe(res => {
      received = res;
    });

    expect(mockHttp.patch).toHaveBeenCalledWith(endpointUrl, payload);
    expect(received).toEqual(mockResponse);
  });
});

