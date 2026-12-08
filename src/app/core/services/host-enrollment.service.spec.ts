import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ActivationRequestResponse,
  EnrollmentTokenCreated,
  EnrollmentTokenResponse,
  getEnrollmentTokenLifecycle,
  parseAndValidateLicenseFile
} from '../domain/entities/host-enrollment.models';
import { IHostEnrollmentRepository } from '../domain/repositories/host-enrollment.repository';
import { HostEnrollmentService } from './host-enrollment.service';

describe('HostEnrollmentService & Helpers', () => {
  let service: HostEnrollmentService;
  let mockRepo: {
    getTokens: ReturnType<typeof vi.fn>;
    createToken: ReturnType<typeof vi.fn>;
    revokeToken: ReturnType<typeof vi.fn>;
    getActivationRequests: ReturnType<typeof vi.fn>;
    uploadLicense: ReturnType<typeof vi.fn>;
    deleteActivationRequest: ReturnType<typeof vi.fn>;
  };

  const sampleToken: EnrollmentTokenResponse = {
    token_id: 'tok-1',
    descripcion: 'Host Norte',
    rol: 'ADMIN',
    created_by: 'admin@test.com',
    created_at: '2026-12-04T10:00:00Z',
    expires_at: '2026-12-10T10:00:00Z',
    max_uses: 2,
    uses: 0,
    last_used_at: null,
    revoked: false,
    active: true
  };

  const sampleReq: ActivationRequestResponse = {
    request_id: 'req-1',
    fingerprint: 'FP-001',
    hostname: 'nodo-01',
    solicitud: { fingerprint: 'FP-001' },
    status: 'pending',
    motivo: null,
    issued_by: null,
    created_at: '2026-12-04T10:00:00Z',
    updated_at: '2026-12-04T10:00:00Z'
  };

  beforeEach(() => {
    mockRepo = {
      getTokens: vi.fn().mockReturnValue(of([sampleToken])),
      createToken: vi.fn(),
      revokeToken: vi.fn(),
      getActivationRequests: vi.fn().mockReturnValue(of([sampleReq])),
      uploadLicense: vi.fn(),
      deleteActivationRequest: vi.fn().mockReturnValue(of({ ok: true }))
    };

    TestBed.configureTestingModule({
      providers: [HostEnrollmentService, { provide: IHostEnrollmentRepository, useValue: mockRepo }]
    });

    service = TestBed.inject(HostEnrollmentService);
  });

  it('sincroniza señales al cargar, crear (sin guardar el secreto en la lista) y revocar tokens', () => {
    service.loadTokens().subscribe();
    expect(service.tokens()).toEqual([sampleToken]);
    expect(service.activeTokensCount()).toBe(1);

    const created: EnrollmentTokenCreated = {
      ...sampleToken,
      token_id: 'tok-2',
      descripcion: 'Host Sur',
      token: 'secret_once'
    };
    mockRepo.createToken.mockReturnValue(of(created));

    service.createToken({ descripcion: 'Host Sur' }).subscribe();
    expect(service.tokens()[0].token_id).toBe('tok-2');
    expect((service.tokens()[0] as any).token).toBeUndefined();
    expect(service.activeTokensCount()).toBe(2);

    const revoked: EnrollmentTokenResponse = { ...sampleToken, revoked: true, active: false };
    mockRepo.revokeToken.mockReturnValue(of(revoked));
    service.revokeToken('tok-1').subscribe();

    expect(service.tokens().find(t => t.token_id === 'tok-1')?.revoked).toBe(true);
    expect(service.activeTokensCount()).toBe(1);
  });

  it('ordena tokens por fecha de creación descendente al cargar y crear', () => {
    const older: EnrollmentTokenResponse = {
      ...sampleToken,
      token_id: 'tok-older',
      created_at: '2026-12-01T08:00:00Z'
    };
    const newer: EnrollmentTokenResponse = {
      ...sampleToken,
      token_id: 'tok-newer',
      created_at: '2026-12-04T12:00:00Z'
    };
    mockRepo.getTokens.mockReturnValue(of([older, newer]));

    service.loadTokens().subscribe();
    expect(service.tokens().map(t => t.token_id)).toEqual(['tok-newer', 'tok-older']);

    const newest: EnrollmentTokenCreated = {
      ...sampleToken,
      token_id: 'tok-newest',
      created_at: '2026-12-05T09:00:00Z',
      token: 'secret_newest'
    };
    mockRepo.createToken.mockReturnValue(of(newest));
    service.createToken({ descripcion: 'Newest' }).subscribe();

    expect(service.tokens().map(t => t.token_id)).toEqual(['tok-newest', 'tok-newer', 'tok-older']);
  });

  it('sincroniza señales de solicitudes pendientes, subida de licencia y eliminación', () => {
    service.loadActivationRequests().subscribe();
    expect(service.activationRequests()).toEqual([sampleReq]);
    expect(service.pendingRequestsCount()).toBe(1);

    const issued: ActivationRequestResponse = { ...sampleReq, status: 'issued', issued_by: 'admin@test.com' };
    mockRepo.uploadLicense.mockReturnValue(of(issued));
    service.uploadLicense('req-1', { licencia: { hardware: {} }, firma: 'f'.repeat(20) }).subscribe();

    expect(service.activationRequests()[0].status).toBe('issued');
    expect(service.pendingRequestsCount()).toBe(0);

    service.deleteActivationRequest('req-1').subscribe();
    expect(service.activationRequests()).toEqual([]);
  });

  it('parseAndValidateLicenseFile valida JSON, licencia, longitud de firma y elimina propiedades extra', () => {
    expect(parseAndValidateLicenseFile('')).toEqual({
      ok: false,
      error: 'El archivo de licencia está vacío.'
    });
    expect(parseAndValidateLicenseFile('{mal-json')).toEqual({
      ok: false,
      error: 'El contenido no es un JSON válido.'
    });
    expect(parseAndValidateLicenseFile(JSON.stringify({ licencia: {}, firma: 'corta' }))).toEqual({
      ok: false,
      error: 'La "firma" debe tener entre 16 y 4096 caracteres.'
    });

    const valid = parseAndValidateLicenseFile(
      JSON.stringify({
        licencia: { tipo: 'pro', hardware: { fp: 'abc' } },
        firma: '1234567890abcdef',
        extraProp: 'debe_ignorarse'
      })
    );
    expect(valid).toEqual({
      ok: true,
      payload: {
        licencia: { tipo: 'pro', hardware: { fp: 'abc' } },
        firma: '1234567890abcdef'
      }
    });
  });

  it('getEnrollmentTokenLifecycle distingue active, revoked, expired y exhausted', () => {
    const now = new Date('2026-12-05T12:00:00Z');
    expect(getEnrollmentTokenLifecycle({ ...sampleToken, revoked: true, active: false }, now)).toBe('revoked');
    expect(getEnrollmentTokenLifecycle({ ...sampleToken, active: true }, now)).toBe('active');
    expect(
      getEnrollmentTokenLifecycle(
        { ...sampleToken, active: false, expires_at: '2026-12-05T11:00:00Z' },
        now
      )
    ).toBe('expired');
    expect(
      getEnrollmentTokenLifecycle(
        { ...sampleToken, active: false, expires_at: '2026-12-08T12:00:00Z', uses: 2, max_uses: 2 },
        now
      )
    ).toBe('exhausted');
  });
});

