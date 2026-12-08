import '@angular/compiler';
import { Injector } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { of } from 'rxjs';
import { HostHttpRepository } from './host-http.repository';
import { AppEnvironment } from '../../core/config/app-environment';
import {
  HostParametersResponse,
  HostParametersUpdatePayload
} from '../../core/domain/entities/host.models';
import { LoggerService } from '../../core/services/logger.service';

describe('HostHttpRepository - Parameters', () => {
  let repository: HostHttpRepository;
  let mockHttp: {
    get: ReturnType<typeof vi.fn>;
    patch: ReturnType<typeof vi.fn>;
  };
  let mockLogger: {
    error: ReturnType<typeof vi.fn>;
  };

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
        HostHttpRepository
      ]
    });

    repository = injector.get(HostHttpRepository);
  });

  it('GET /frontend/hosts/{fingerprint}/parameters - should fetch host parameters', () => {
    const fingerprint = 'HOST-ABC123XYZ';
    const expectedUrl = `${AppEnvironment.apiUrl}/frontend/hosts/${fingerprint}/parameters`;
    const mockResponse: HostParametersResponse = {
      host_id: '8d0f7a52-3c1e-4b7a-9f2d-6e5a4c3b2a10',
      fingerprint,
      parameters: {
        formato_modelo: 'tensor_rt',
        grabacion_de_video: true
      },
      configured: true,
      restart_required: false
    };

    mockHttp.get.mockReturnValue(of(mockResponse));

    let received: HostParametersResponse | undefined;
    repository.getParameters(fingerprint).subscribe(res => {
      received = res;
    });

    expect(mockHttp.get).toHaveBeenCalledWith(expectedUrl);
    expect(received).toEqual(mockResponse);
  });

  it('PATCH /frontend/hosts/{fingerprint}/parameters - should send partial payload and return updated response', () => {
    const fingerprint = 'HOST-ABC123XYZ';
    const expectedUrl = `${AppEnvironment.apiUrl}/frontend/hosts/${fingerprint}/parameters`;
    const payload: HostParametersUpdatePayload = {
      formato_modelo: 'onnx'
    };
    const mockResponse: HostParametersResponse = {
      host_id: '8d0f7a52-3c1e-4b7a-9f2d-6e5a4c3b2a10',
      fingerprint,
      parameters: {
        formato_modelo: 'onnx',
        grabacion_de_video: true
      },
      configured: true,
      restart_required: true
    };

    mockHttp.patch.mockReturnValue(of(mockResponse));

    let received: HostParametersResponse | undefined;
    repository.updateParameters(fingerprint, payload).subscribe(res => {
      received = res;
    });

    expect(mockHttp.patch).toHaveBeenCalledWith(expectedUrl, payload);
    expect(received).toEqual(mockResponse);
  });
});

