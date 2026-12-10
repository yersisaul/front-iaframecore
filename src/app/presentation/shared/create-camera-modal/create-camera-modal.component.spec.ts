import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SimpleChange } from '@angular/core';
import { of, throwError } from 'rxjs';
import { CreateCameraModalComponent } from './create-camera-modal.component';
import { CameraService } from '../../../core/services/camera.service';
import { HostService } from '../../../core/services/host.service';
import { Camera } from '../../../core/domain/entities/camera.models';
import { Host } from '../../../core/domain/entities/host.models';

const mockHosts: Host[] = [
  {
    id: 'host-1',
    fingerprint: 'HOST-1',
    hostname: 'Nodo 1',
    ipAddress: '192.168.1.10',
    version: '1.0.0',
    status: 'online',
    hwInfo: null,
    gpuInfo: null
  },
  {
    id: 'host-2',
    fingerprint: 'HOST-2',
    hostname: 'Nodo 2',
    ipAddress: '192.168.1.20',
    version: '1.0.0',
    status: 'online',
    hwInfo: null,
    gpuInfo: null
  }
];

const baseCamera: Camera = {
  id: 'cam-1',
  name: 'Cámara Acceso',
  hostFingerprint: 'HOST-1',
  streamType: 'rtsp',
  streamUrl: 'rtsp://192.168.1.50/stream1',
  status: 'online',
  decoder: 'opencv',
  location: { lat: '-12.126308', lon: '-76.975727' },
  createdAt: new Date('2026-01-01T00:00:00Z'),
  compatibilityMode: false,
  ptzMode: 'auto',
  proveedorDetecciones: 'servidor',
  forcedResolution: ''
};

describe('CreateCameraModalComponent (edición y migración de nodo)', () => {
  let fixture: ComponentFixture<CreateCameraModalComponent>;
  let component: CreateCameraModalComponent;
  let cameraServiceMock: {
    updateCamera: ReturnType<typeof vi.fn>;
    createCamera: ReturnType<typeof vi.fn>;
    probeCamera: ReturnType<typeof vi.fn>;
    migrateCamerasLocal: ReturnType<typeof vi.fn>;
    countCamerasByHost: ReturnType<typeof vi.fn>;
  };
  let hostServiceMock: {
    migrateCamera: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    cameraServiceMock = {
      updateCamera: vi.fn((id, payload) => of({ ...baseCamera, id, name: payload.camera_name || baseCamera.name })),
      createCamera: vi.fn(),
      probeCamera: vi.fn(() => of({ ok: true, message: 'OK' })),
      migrateCamerasLocal: vi.fn(),
      countCamerasByHost: vi.fn(() => of({}))
    };
    hostServiceMock = {
      migrateCamera: vi.fn(() => of(void 0))
    };

    await TestBed.configureTestingModule({
      imports: [CreateCameraModalComponent],
      providers: [
        { provide: CameraService, useValue: cameraServiceMock },
        { provide: HostService, useValue: hostServiceMock }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(CreateCameraModalComponent);
    component = fixture.componentInstance;
    component.mode = 'edit';
    component.hosts = mockHosts;
    component.camera = { ...baseCamera };
    component.show = true;
    fixture.detectChanges();
    component.ngOnChanges({
      show: new SimpleChange(false, true, false),
      camera: new SimpleChange(null, component.camera, false)
    });
    fixture.detectChanges();
  });

  it('edición sin cambio de nodo solo llama a updateCamera y nunca a migrateCamera', () => {
    const updatedSpy = vi.fn();
    const closeSpy = vi.fn();
    component.cameraUpdated.subscribe(updatedSpy);
    component.close.subscribe(closeSpy);

    component.cameraForm.patchValue({ camera_name: 'Cámara Renombrada' });
    component.onSubmit();

    expect(cameraServiceMock.updateCamera).toHaveBeenCalledTimes(1);
    expect(cameraServiceMock.updateCamera).toHaveBeenCalledWith('cam-1', { camera_name: 'Cámara Renombrada' });
    expect(hostServiceMock.migrateCamera).not.toHaveBeenCalled();
    expect(cameraServiceMock.migrateCamerasLocal).not.toHaveBeenCalled();
    expect(updatedSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'cam-1', name: 'Cámara Renombrada' }));
    expect(closeSpy).toHaveBeenCalled();
  });

  it('edición cambiando solo el nodo ejecuta migrateCamera y migrateCamerasLocal sin llamar a updateCamera', () => {
    const updatedSpy = vi.fn();
    const closeSpy = vi.fn();
    component.cameraUpdated.subscribe(updatedSpy);
    component.close.subscribe(closeSpy);

    component.cameraForm.patchValue({ fingerprint_host: 'HOST-2' });
    component.probeStatus.set('success');
    component.onSubmit();

    expect(cameraServiceMock.updateCamera).not.toHaveBeenCalled();
    expect(hostServiceMock.migrateCamera).toHaveBeenCalledTimes(1);
    expect(hostServiceMock.migrateCamera).toHaveBeenCalledWith('cam-1', 'HOST-2');
    expect(cameraServiceMock.migrateCamerasLocal).toHaveBeenCalledWith(['cam-1'], 'HOST-2');
    expect(updatedSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'cam-1', hostFingerprint: 'HOST-2' }));
    expect(closeSpy).toHaveBeenCalled();
  });

  it('edición cambiando nodo y otros campos ejecuta updateCamera primero y luego migrateCamera', () => {
    const callOrder: string[] = [];
    cameraServiceMock.updateCamera.mockImplementation((id, payload) => {
      callOrder.push('updateCamera');
      return of({ ...baseCamera, id, name: payload.camera_name });
    });
    hostServiceMock.migrateCamera.mockImplementation(() => {
      callOrder.push('migrateCamera');
      return of(void 0);
    });

    const updatedSpy = vi.fn();
    component.cameraUpdated.subscribe(updatedSpy);

    component.cameraForm.patchValue({
      camera_name: 'Cámara Migrada',
      fingerprint_host: 'HOST-2'
    });
    component.probeStatus.set('success');
    component.onSubmit();

    expect(callOrder).toEqual(['updateCamera', 'migrateCamera']);
    expect(cameraServiceMock.updateCamera).toHaveBeenCalledWith('cam-1', { camera_name: 'Cámara Migrada' });
    expect(hostServiceMock.migrateCamera).toHaveBeenCalledWith('cam-1', 'HOST-2');
    expect(cameraServiceMock.migrateCamerasLocal).toHaveBeenCalledWith(['cam-1'], 'HOST-2');
    expect(updatedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cam-1', name: 'Cámara Migrada', hostFingerprint: 'HOST-2' })
    );
  });

  it('si migrateCamera falla tras updateCamera, muestra el error sin cerrar y en el reintento solo reintenta migrateCamera', () => {
    hostServiceMock.migrateCamera
      .mockReturnValueOnce(throwError(() => ({ error: { detail: 'Nodo destino sin conexión' } })))
      .mockReturnValueOnce(of(void 0));

    const closeSpy = vi.fn();
    const updatedSpy = vi.fn();
    component.close.subscribe(closeSpy);
    component.cameraUpdated.subscribe(updatedSpy);

    component.cameraForm.patchValue({
      camera_name: 'Cámara Parcial',
      fingerprint_host: 'HOST-2'
    });
    component.probeStatus.set('success');
    component.onSubmit();

    expect(cameraServiceMock.updateCamera).toHaveBeenCalledTimes(1);
    expect(hostServiceMock.migrateCamera).toHaveBeenCalledTimes(1);
    expect(component.errorMessage()).toBe('Nodo destino sin conexión');
    expect(component.isSubmitting()).toBe(false);
    expect(closeSpy).not.toHaveBeenCalled();

    // Segundo intento: los cambios de nombre ya quedaron aplicados en el snapshot, solo reintenta migrateCamera
    component.onSubmit();

    expect(cameraServiceMock.updateCamera).toHaveBeenCalledTimes(1);
    expect(hostServiceMock.migrateCamera).toHaveBeenCalledTimes(2);
    expect(cameraServiceMock.migrateCamerasLocal).toHaveBeenCalledWith(['cam-1'], 'HOST-2');
    expect(updatedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'cam-1', name: 'Cámara Parcial', hostFingerprint: 'HOST-2' })
    );
    expect(closeSpy).toHaveBeenCalled();
  });
});

