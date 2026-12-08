import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { of, throwError } from 'rxjs';
import {
  DEFAULT_HOST_PARAMETERS,
  HostParametersResponse
} from '../../../core/domain/entities/host.models';
import { HostService } from '../../../core/services/host.service';
import { HostParametersModalComponent } from './host-parameters-modal.component';

describe('HostParametersModalComponent', () => {
  let fixture: ComponentFixture<HostParametersModalComponent>;
  let component: HostParametersModalComponent;
  let mockHostService: {
    getHostParameters: ReturnType<typeof vi.fn>;
    updateHostParameters: ReturnType<typeof vi.fn>;
  };

  const targetHost = { fingerprint: 'HOST-XYZ', hostname: 'Nodo Norte' };

  beforeEach(async () => {
    mockHostService = {
      getHostParameters: vi.fn(),
      updateHostParameters: vi.fn()
    };

    await TestBed.configureTestingModule({
      imports: [HostParametersModalComponent],
      providers: [{ provide: HostService, useValue: mockHostService }]
    }).compileComponents();

    fixture = TestBed.createComponent(HostParametersModalComponent);
    component = fixture.componentInstance;
  });

  function openWithResponse(response: HostParametersResponse): void {
    mockHostService.getHostParameters.mockReturnValue(of(response));
    fixture.componentRef.setInput('host', targetHost);
    fixture.componentRef.setInput('show', true);
    fixture.detectChanges();
  }

  it('should load host parameters when opened and compute non-default preview', () => {
    openWithResponse({
      host_id: 'h-1',
      fingerprint: 'HOST-XYZ',
      parameters: { formato_modelo: 'tensor_rt', grabacion_de_video: false },
      configured: true,
      restart_required: false
    });

    expect(mockHostService.getHostParameters).toHaveBeenCalledWith('HOST-XYZ');
    expect(component.isAlreadyDefault()).toBe(false);
    expect(component.changedDefaultsPreview()).toEqual([
      {
        key: 'formato_modelo',
        label: 'Formato de Modelo IA',
        currentLabel: 'TensorRT',
        defaultLabel: 'YOLO'
      },
      {
        key: 'grabacion_de_video',
        label: 'Grabación de Video',
        currentLabel: 'Desactivada',
        defaultLabel: 'Activada'
      }
    ]);
  });

  it('should disable reset modal when saved parameters already match defaults', () => {
    openWithResponse({
      host_id: 'h-1',
      fingerprint: 'HOST-XYZ',
      parameters: { ...DEFAULT_HOST_PARAMETERS },
      configured: true,
      restart_required: false
    });

    expect(component.isAlreadyDefault()).toBe(true);
    component.openResetModal();
    expect(component.showResetModal()).toBe(false);
  });

  it('should close only the reset confirmation modal on Escape when open', () => {
    openWithResponse({
      host_id: 'h-1',
      fingerprint: 'HOST-XYZ',
      parameters: { formato_modelo: 'onnx', grabacion_de_video: true },
      configured: true,
      restart_required: false
    });

    const closedSpy = vi.fn();
    component.closed.subscribe(closedSpy);

    component.openResetModal();
    expect(component.showResetModal()).toBe(true);

    component.onEscapeKey();
    expect(component.showResetModal()).toBe(false);
    expect(closedSpy).not.toHaveBeenCalled();

    component.onEscapeKey();
    expect(closedSpy).toHaveBeenCalledTimes(1);
  });

  it('should send DEFAULT_HOST_PARAMETERS on confirmResetDefaults and close reset modal', () => {
    openWithResponse({
      host_id: 'h-1',
      fingerprint: 'HOST-XYZ',
      parameters: { formato_modelo: 'tensor_rt', grabacion_de_video: false },
      configured: true,
      restart_required: false
    });

    mockHostService.updateHostParameters.mockReturnValue(
      of({
        host_id: 'h-1',
        fingerprint: 'HOST-XYZ',
        parameters: { ...DEFAULT_HOST_PARAMETERS },
        configured: true,
        restart_required: true
      })
    );

    component.openResetModal();
    expect(component.showResetModal()).toBe(true);

    component.confirmResetDefaults();

    expect(mockHostService.updateHostParameters).toHaveBeenCalledWith(
      'HOST-XYZ',
      DEFAULT_HOST_PARAMETERS
    );
    expect(component.showResetModal()).toBe(false);
    expect(component.savedParameters()).toEqual(DEFAULT_HOST_PARAMETERS);
    expect(component.restartRequired()).toBe(true);
    expect(component.isAlreadyDefault()).toBe(true);
  });

  it('should close reset modal and set errorMessage when confirmResetDefaults fails', () => {
    openWithResponse({
      host_id: 'h-1',
      fingerprint: 'HOST-XYZ',
      parameters: { formato_modelo: 'onnx', grabacion_de_video: true },
      configured: true,
      restart_required: false
    });

    mockHostService.updateHostParameters.mockReturnValue(
      throwError(() => ({ error: { detail: 'Permiso denegado' } }))
    );

    component.openResetModal();
    component.confirmResetDefaults();

    expect(component.showResetModal()).toBe(false);
    expect(component.isSaving()).toBe(false);
    expect(component.errorMessage()).toBe('Permiso denegado');
  });

  it('should send only modified fields on save()', () => {
    openWithResponse({
      host_id: 'h-1',
      fingerprint: 'HOST-XYZ',
      parameters: { formato_modelo: 'yolo', grabacion_de_video: true },
      configured: true,
      restart_required: false
    });

    mockHostService.updateHostParameters.mockReturnValue(
      of({
        host_id: 'h-1',
        fingerprint: 'HOST-XYZ',
        parameters: { formato_modelo: 'yolo', grabacion_de_video: false },
        configured: true,
        restart_required: false
      })
    );

    component.onRecordVideoToggle({ target: { checked: false } } as unknown as Event);
    expect(component.changedPayload()).toEqual({ grabacion_de_video: false });

    component.save();

    expect(mockHostService.updateHostParameters).toHaveBeenCalledWith('HOST-XYZ', {
      grabacion_de_video: false
    });
    expect(component.hasChanges()).toBe(false);
  });

  it('should disable save button when values match current saved parameters and render reset in header without close button', () => {
    openWithResponse({
      host_id: 'h-1',
      fingerprint: 'HOST-XYZ',
      parameters: { formato_modelo: 'tensor_rt', grabacion_de_video: true },
      configured: true,
      restart_required: false
    });

    const el: HTMLElement = fixture.nativeElement;
    const saveBtn = el.querySelector('.btn-host-params-save') as HTMLButtonElement;
    const cancelBtn = el.querySelector('.btn-host-params-cancel') as HTMLButtonElement;
    const resetBtn = el.querySelector('.btn-host-params-reset') as HTMLButtonElement;
    const closeBtn = el.querySelector('.host-params-close-btn');

    expect(closeBtn).toBeNull();
    expect(resetBtn).not.toBeNull();
    expect(resetBtn.disabled).toBe(false);
    expect(cancelBtn).not.toBeNull();
    expect(saveBtn.disabled).toBe(true);
  });
});

