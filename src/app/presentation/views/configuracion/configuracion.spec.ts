import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { of } from 'rxjs';
import { Configuracion } from './configuracion';
import { ISystemParametersRepository } from '../../../core/domain/repositories/system-parameters.repository';
import {
  DEFAULT_SYSTEM_PARAMETERS,
  SystemParametersResponse
} from '../../../core/domain/entities/system-parameters.models';
import { PermissionsService } from '../../../core/services/permissions.service';

describe('Configuracion', () => {
  let fixture: ComponentFixture<Configuracion>;
  let component: Configuracion;
  let mockRepo: {
    getSystemParameters: ReturnType<typeof vi.fn>;
    updateSystemParameters: ReturnType<typeof vi.fn>;
  };
  let mockPermissionsService: {
    hasPermission: ReturnType<typeof vi.fn>;
  };

  const nonDefaultResponse: SystemParametersResponse = {
    parameters: {
      humbral_similitud_color: 180,
      humbral_similitud_reid: 80,
      max_frames_to_delete: 120,
      segundos_previos: 7,
      segundos_posteriores: 5
    },
    updated_by: 'admin@azor.local',
    updated_at: '2026-12-03T12:00:00Z'
  };

  beforeEach(async () => {
    mockRepo = {
      getSystemParameters: vi.fn().mockReturnValue(of(nonDefaultResponse)),
      updateSystemParameters: vi.fn()
    };
    mockPermissionsService = {
      hasPermission: vi.fn().mockReturnValue(true)
    };

    await TestBed.configureTestingModule({
      imports: [Configuracion],
      providers: [
        { provide: ISystemParametersRepository, useValue: mockRepo },
        { provide: PermissionsService, useValue: mockPermissionsService }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Configuracion);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should place reset button on the left bar and keep save/discard disabled when no changes', () => {
    const el: HTMLElement = fixture.nativeElement;
    const resetBtn = el.querySelector('.config-bar-left .btn-config-reset') as HTMLButtonElement;
    const cancelBtn = el.querySelector('.config-submit-pair .btn-config-cancel') as HTMLButtonElement;
    const saveBtn = el.querySelector('.config-submit-pair .btn-config-save') as HTMLButtonElement;

    expect(resetBtn).not.toBeNull();
    expect(resetBtn.disabled).toBe(false);
    expect(cancelBtn.disabled).toBe(true);
    expect(saveBtn.disabled).toBe(true);
  });

  it('should enable save/discard when a parameter changes and send only modified keys in PATCH', () => {
    const updatedResponse: SystemParametersResponse = {
      ...nonDefaultResponse,
      parameters: {
        ...nonDefaultResponse.parameters,
        segundos_previos: 10
      }
    };
    mockRepo.updateSystemParameters.mockReturnValue(of(updatedResponse));

    component.form.controls.segundos_previos.setValue(10);
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const cancelBtn = el.querySelector('.config-submit-pair .btn-config-cancel') as HTMLButtonElement;
    const saveBtn = el.querySelector('.config-submit-pair .btn-config-save') as HTMLButtonElement;

    expect(cancelBtn.disabled).toBe(false);
    expect(saveBtn.disabled).toBe(false);
    expect(component.changedPayload()).toEqual({ segundos_previos: 10 });

    component.onSubmit();
    fixture.detectChanges();

    expect(mockRepo.updateSystemParameters).toHaveBeenCalledWith({ segundos_previos: 10 });
    expect(component.hasChanges()).toBe(false);
    expect(saveBtn.disabled).toBe(true);
  });

  it('should open reset confirmation modal and send DEFAULT_SYSTEM_PARAMETERS on confirm', () => {
    mockRepo.updateSystemParameters.mockReturnValue(
      of({
        parameters: { ...DEFAULT_SYSTEM_PARAMETERS },
        updated_by: 'admin@azor.local',
        updated_at: '2026-12-03T15:00:00Z'
      })
    );

    component.openResetModal();
    fixture.detectChanges();
    expect(component.showResetModal()).toBe(true);

    component.confirmResetDefaults();
    fixture.detectChanges();

    expect(mockRepo.updateSystemParameters).toHaveBeenCalledWith(DEFAULT_SYSTEM_PARAMETERS);
    expect(component.showResetModal()).toBe(false);
    expect(component.isAlreadyDefault()).toBe(true);
  });
});

