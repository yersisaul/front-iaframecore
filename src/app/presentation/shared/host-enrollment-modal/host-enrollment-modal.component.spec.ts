import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SimpleChange } from '@angular/core';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EnrollmentTokenCreated,
  EnrollmentTokenResponse
} from '../../../core/domain/entities/host-enrollment.models';
import { IHostEnrollmentRepository } from '../../../core/domain/repositories/host-enrollment.repository';
import { HostEnrollmentService } from '../../../core/services/host-enrollment.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { HostEnrollmentModalComponent } from './host-enrollment-modal.component';

describe('HostEnrollmentModalComponent', () => {
  let fixture: ComponentFixture<HostEnrollmentModalComponent>;
  let component: HostEnrollmentModalComponent;
  let mockRepo: {
    getTokens: ReturnType<typeof vi.fn>;
    createToken: ReturnType<typeof vi.fn>;
    revokeToken: ReturnType<typeof vi.fn>;
    getActivationRequests: ReturnType<typeof vi.fn>;
    uploadLicense: ReturnType<typeof vi.fn>;
    deleteActivationRequest: ReturnType<typeof vi.fn>;
  };

  const olderToken: EnrollmentTokenResponse = {
    token_id: 'tok-old',
    descripcion: 'Nodo Antiguo',
    rol: 'OBSERVADOR',
    created_by: 'admin@test.com',
    created_at: '2026-12-01T10:00:00Z',
    expires_at: '2026-12-10T10:00:00Z',
    max_uses: 1,
    uses: 0,
    last_used_at: null,
    revoked: false,
    active: true
  };

  const middleToken: EnrollmentTokenResponse = {
    token_id: 'tok-mid',
    descripcion: 'Nodo Intermedio',
    rol: 'ADMIN',
    created_by: 'admin@test.com',
    created_at: '2026-12-03T10:00:00Z',
    expires_at: '2026-12-10T10:00:00Z',
    max_uses: 2,
    uses: 0,
    last_used_at: null,
    revoked: false,
    active: true
  };

  beforeEach(async () => {
    TestBed.resetTestingModule();
    mockRepo = {
      getTokens: vi.fn().mockReturnValue(of([olderToken, middleToken])),
      createToken: vi.fn(),
      revokeToken: vi.fn().mockReturnValue(of({ ...middleToken, revoked: true, active: false })),
      getActivationRequests: vi.fn().mockReturnValue(of([])),
      uploadLicense: vi.fn(),
      deleteActivationRequest: vi.fn()
    };

    await TestBed.configureTestingModule({
      imports: [HostEnrollmentModalComponent],
      providers: [
        HostEnrollmentService,
        { provide: IHostEnrollmentRepository, useValue: mockRepo },
        { provide: PermissionsService, useValue: { hasPermission: () => true } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(HostEnrollmentModalComponent);
    component = fixture.componentInstance;
    component.show = true;
    component.ngOnChanges({ show: new SimpleChange(false, true, true) });
    fixture.detectChanges();
  });

  it('deshabilita Nuevo Token en cabecera sin botón cerrar y coloca Cancelar y Generar Token en el encabezado del formulario con title en labels', () => {
    const hostEl = fixture.nativeElement as HTMLElement;
    const headerBtn = hostEl.querySelector('.enrollment-modal-header .btn-header-primary') as HTMLButtonElement | null;
    const closeBtn = hostEl.querySelector('.enrollment-modal-header .btn-modal-close');
    const toolbarBtn = hostEl.querySelector('.enrollment-toolbar .btn-header-primary');

    expect(closeBtn).toBeNull();
    expect(toolbarBtn).toBeNull();
    expect(headerBtn).not.toBeNull();
    expect(headerBtn?.textContent).toContain('Nuevo Token');
    expect(headerBtn?.disabled).toBe(false);

    headerBtn!.click();
    fixture.detectChanges();

    expect(headerBtn?.disabled).toBe(true);
    expect(headerBtn?.textContent).toContain('Nuevo Token');
    expect(hostEl.querySelector('.enrollment-modal-header .btn-header-danger')).toBeNull();

    const createHeader = hostEl.querySelector('form.create-token-card .create-token-header');
    const formCancelBtn = createHeader?.querySelector('.btn-enroll-cancel');
    const formSubmitBtn = createHeader?.querySelector('button[type="submit"]');
    expect(createHeader?.querySelector('.create-token-header-title')?.textContent?.trim()).toBe('Creación de token');
    expect(formCancelBtn?.textContent).toContain('Cancelar');
    expect(formSubmitBtn?.textContent).toContain('Generar Token');

    expect(hostEl.querySelector('form.create-token-card .field-info-tip')).toBeNull();
    const fieldsRow = hostEl.querySelector('form.create-token-card .create-token-fields-row');
    expect(fieldsRow).not.toBeNull();
    const labelTitles = Array.from(
      fieldsRow!.querySelectorAll('label[title]')
    ).map(el => el.getAttribute('title') || '');
    expect(labelTitles.length).toBe(3);
    expect(labelTitles.join(' | ')).toContain('min: 1 h - max: 720 h');
    expect(labelTitles.join(' | ')).toContain('min: 1 equipo - max: 1000 equipos');
  });

  it('integra el token creado en una fila inferior dentro de la misma tarjeta y ordena badges a la izquierda de la papelera SVG', () => {
    const created: EnrollmentTokenCreated = {
      token_id: 'tok-new',
      descripcion: 'Sede Principal',
      rol: 'SUPERVISOR',
      created_by: 'admin@test.com',
      created_at: '2026-12-04T15:00:00Z',
      expires_at: '2026-12-10T15:00:00Z',
      max_uses: 3,
      uses: 0,
      last_used_at: null,
      revoked: false,
      active: true,
      token: 'enroll_secret_xyz'
    };
    mockRepo.createToken.mockReturnValue(of(created));

    component.openCreateTokenForm();
    component.tokenForm.patchValue({
      descripcion: 'Sede Principal',
      rol: 'SUPERVISOR',
      ttl_horas: 24,
      max_usos: 3
    });
    component.submitCreateToken();
    fixture.detectChanges();

    const hostEl = fixture.nativeElement as HTMLElement;
    expect(hostEl.querySelector('.app-alert')).toBeNull();
    expect(hostEl.querySelector('.created-token-banner')).toBeNull();
    expect(hostEl.querySelector('.inline-token-secret-box')).toBeNull();

    const cards = Array.from(hostEl.querySelectorAll('.enrollment-item-card.is-token-card'));
    expect(cards.length).toBe(3);
    expect(cards[0].querySelector('.enrollment-item-title')?.textContent?.trim()).toBe('Sede Principal');
    expect(cards[0].querySelector('.enrollment-item-title')?.getAttribute('title')).toBe('Sede Principal');
    expect(cards[1].querySelector('.enrollment-item-title')?.textContent?.trim()).toBe('Nodo Intermedio');
    expect(cards[2].querySelector('.enrollment-item-title')?.textContent?.trim()).toBe('Nodo Antiguo');

    expect(cards[0].classList.contains('is-newly-created')).toBe(false);
    const statusDot = cards[0].querySelector('.token-card-shell > .card-status-dot.is-active');
    expect(statusDot).not.toBeNull();
    expect(statusDot?.getAttribute('title')).toBe('Activo');
    expect(cards[0].querySelector('.token-card-headline .usage-badge-pill')?.textContent).toContain('0/3 usos');
    expect(cards[0].querySelector('.token-card-headline .role-chip')?.textContent?.trim()).toBe('SUPERVISOR');

    expect(hostEl.querySelector('.modal-tabs-pill .tab-count-badge')).toBeNull();
    const filterCounts = Array.from(hostEl.querySelectorAll('.status-pills-filter .status-pill-count')).map(
      el => el.textContent?.trim()
    );
    expect(filterCounts).toEqual(['3', '3', '0']);
    expect(hostEl.querySelector('.status-pills-filter .filter-status-dot.is-active')).not.toBeNull();
    expect(hostEl.querySelector('.status-pills-filter .filter-status-dot.is-inactive')).not.toBeNull();

    component.setTab('requests');
    fixture.detectChanges();
    expect(hostEl.querySelector('.status-pills-filter .filter-status-dot.is-req-pending')).not.toBeNull();
    expect(hostEl.querySelector('.status-pills-filter .filter-status-dot.is-req-issued')).not.toBeNull();
    expect(hostEl.querySelector('.status-pills-filter .filter-status-dot.is-req-activated')).not.toBeNull();
    expect(hostEl.querySelector('.status-pills-filter .filter-status-dot.is-req-rejected')).not.toBeNull();

    component.setTab('tokens');
    fixture.detectChanges();

    const secretSection = cards[0].querySelector('.token-secret-section');
    expect(secretSection).not.toBeNull();
    expect(secretSection?.querySelector('.token-secret-notice .token-notice-lead')?.textContent).toContain(
      'Guárdalo ahora:'
    );
    expect(secretSection?.querySelector('.token-secret-badge')?.textContent?.trim()).toBe(
      'IAFRAME_ENROLLMENT_TOKEN = enroll_secret_xyz'
    );
    expect(secretSection?.querySelectorAll('.token-secret-actions button').length).toBe(2);
    expect(cards[1].querySelector('.token-secret-section')).toBeNull();

    const trashBtn = cards[0].querySelector('.token-card-shell > button.btn-token-trash.icon-svg.icon-trash');
    expect(trashBtn).not.toBeNull();
    expect(cards[0].querySelector('.enrollment-item-actions')).toBeNull();
  });

  it('no renderiza toast superior tras revocar o fallar, mostrando errores en contexto', () => {
    mockRepo.revokeToken.mockReturnValueOnce(throwError(() => ({ error: { detail: 'No se pudo revocar' } })));
    component.openRevokeModal(middleToken);
    component.confirmRevokeToken();
    fixture.detectChanges();

    const hostEl = fixture.nativeElement as HTMLElement;
    expect(hostEl.querySelector('.app-alert')).toBeNull();
    expect(hostEl.querySelector('.enrollment-item-card .field-error-text')?.textContent).toContain(
      'No se pudo revocar'
    );
  });
});

