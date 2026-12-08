import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppEnvironment } from '../../core/config/app-environment';
import {
  ActivationRequestResponse,
  EnrollmentTokenCreated,
  EnrollmentTokenResponse
} from '../../core/domain/entities/host-enrollment.models';
import { HostEnrollmentHttpRepository } from './host-enrollment-http.repository';

describe('HostEnrollmentHttpRepository', () => {
  let repository: HostEnrollmentHttpRepository;
  let httpMock: HttpTestingController;
  const baseUrl = `${AppEnvironment.apiUrl}/frontend/host_enrollment`;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), HostEnrollmentHttpRepository]
    });
    repository = TestBed.inject(HostEnrollmentHttpRepository);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('GET /frontend/host_enrollment/tokens lista tokens', () => {
    const mockTokens: EnrollmentTokenResponse[] = [
      {
        token_id: 'tok-1',
        descripcion: 'Sede Norte',
        rol: 'ADMIN',
        created_by: 'admin@test.com',
        created_at: '2026-12-04T10:00:00Z',
        expires_at: '2026-12-05T10:00:00Z',
        max_uses: 2,
        uses: 1,
        last_used_at: '2026-12-04T11:00:00Z',
        revoked: false,
        active: true
      }
    ];

    let result: EnrollmentTokenResponse[] = [];
    repository.getTokens().subscribe(res => (result = res));

    const req = httpMock.expectOne(`${baseUrl}/tokens`);
    expect(req.request.method).toBe('GET');
    req.flush(mockTokens);

    expect(result).toEqual(mockTokens);
  });

  it('POST /frontend/host_enrollment/tokens crea un token y retorna el secreto una sola vez', () => {
    const payload = {
      descripcion: 'Servidor Analítica',
      ttl_horas: 48,
      max_usos: 3,
      rol: 'SUPERVISOR' as const
    };
    const mockCreated: EnrollmentTokenCreated = {
      token_id: 'tok-2',
      descripcion: payload.descripcion,
      rol: 'SUPERVISOR',
      created_by: 'admin@test.com',
      created_at: '2026-12-04T12:00:00Z',
      expires_at: '2026-12-06T12:00:00Z',
      max_uses: 3,
      uses: 0,
      last_used_at: null,
      revoked: false,
      active: true,
      token: 'enr_secret_value_abc123'
    };

    let result: EnrollmentTokenCreated | undefined;
    repository.createToken(payload).subscribe(res => (result = res));

    const req = httpMock.expectOne(`${baseUrl}/tokens`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(payload);
    req.flush(mockCreated);

    expect(result).toEqual(mockCreated);
  });

  it('DELETE /frontend/host_enrollment/tokens/{token_id} revoca el token', () => {
    const revokedToken: EnrollmentTokenResponse = {
      token_id: 'tok-1',
      descripcion: 'Sede Norte',
      rol: 'ADMIN',
      created_by: 'admin@test.com',
      created_at: '2026-12-04T10:00:00Z',
      expires_at: '2026-12-05T10:00:00Z',
      max_uses: 2,
      uses: 1,
      last_used_at: null,
      revoked: true,
      active: false
    };

    let result: EnrollmentTokenResponse | undefined;
    repository.revokeToken('tok-1').subscribe(res => (result = res));

    const req = httpMock.expectOne(`${baseUrl}/tokens/tok-1`);
    expect(req.request.method).toBe('DELETE');
    req.flush(revokedToken);

    expect(result?.revoked).toBe(true);
    expect(result?.active).toBe(false);
  });

  it('GET /frontend/host_enrollment/activation_requests lista solicitudes', () => {
    const mockRequests: ActivationRequestResponse[] = [
      {
        request_id: 'req-1',
        fingerprint: 'FP-ABC-123',
        hostname: 'nodo-norte',
        solicitud: { fingerprint: 'FP-ABC-123', hardware: { cpu: 'i9' } },
        status: 'pending',
        motivo: null,
        issued_by: null,
        created_at: '2026-12-04T09:00:00Z',
        updated_at: '2026-12-04T09:00:00Z'
      }
    ];

    let result: ActivationRequestResponse[] = [];
    repository.getActivationRequests().subscribe(res => (result = res));

    const req = httpMock.expectOne(`${baseUrl}/activation_requests`);
    expect(req.request.method).toBe('GET');
    req.flush(mockRequests);

    expect(result).toEqual(mockRequests);
  });

  it('PUT /frontend/host_enrollment/activation_requests/{request_id}/license sube licencia', () => {
    const body = {
      licencia: { tipo: 'enterprise', hardware: { fingerprint: 'FP-ABC-123' } },
      firma: 'a'.repeat(32)
    };
    const updated: ActivationRequestResponse = {
      request_id: 'req-1',
      fingerprint: 'FP-ABC-123',
      hostname: 'nodo-norte',
      solicitud: { fingerprint: 'FP-ABC-123' },
      status: 'issued',
      motivo: null,
      issued_by: 'admin@test.com',
      created_at: '2026-12-04T09:00:00Z',
      updated_at: '2026-12-04T12:15:00Z'
    };

    let result: ActivationRequestResponse | undefined;
    repository.uploadLicense('req-1', body).subscribe(res => (result = res));

    const req = httpMock.expectOne(`${baseUrl}/activation_requests/req-1/license`);
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual(body);
    req.flush(updated);

    expect(result?.status).toBe('issued');
    expect(result?.issued_by).toBe('admin@test.com');
  });

  it('DELETE /frontend/host_enrollment/activation_requests/{request_id} elimina solicitud', () => {
    let result: Record<string, unknown> | undefined;
    repository.deleteActivationRequest('req-1').subscribe(res => (result = res));

    const req = httpMock.expectOne(`${baseUrl}/activation_requests/req-1`);
    expect(req.request.method).toBe('DELETE');
    req.flush({ deleted: true });

    expect(result).toEqual({ deleted: true });
  });
});

