import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SimpleChange } from '@angular/core';
import { NEVER, of, throwError } from 'rxjs';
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

  describe('cambio de nodo verificado desde el nodo nuevo', () => {
    const nxCamera: Camera = {
      ...baseCamera, name: 'Portón Norte', streamType: 'nx', ipAddress: '10.0.0.5', httpPort: 7001, user: 'u', password: 'p',
      nxId: 'bbb', streamUrl: 'rtsp://u:p@10.0.0.5:7001/bbb?stream=0&'
    };
    const onvifCamera: Camera = {
      ...baseCamera, streamType: 'Onvif', ipAddress: '10.0.0.6', httpPort: 80, user: 'u', password: 'p', decoder: 'ffmpeg',
      streams: ['P1', 'P2'], selectedStream: 1, selectedProfileToken: 'P2', forcedResolution: '640x480', forcedFps: 10
    };
    const nxList = (...ids: string[]) => of({ data: ids.map(id => ({ id, name: 'Cámara ' + id })) });
    const onvifList = (...tokens: string[]) => of({ data: { tokens, perfiles: tokens.map(() => ({ resolucion: '1920x1080', fps: 25 })) } });

    const open = (camera: Camera, probeByHost: Record<string, () => unknown>) => {
      cameraServiceMock.probeCamera.mockImplementation((req: { fingerprint_host: string }) => probeByHost[req.fingerprint_host]());
      component.camera = { ...camera };
      component.ngOnChanges({ show: new SimpleChange(false, true, false) });
      cameraServiceMock.probeCamera.mockClear();
    };
    const offline = () => of({ data: { status: 'Offline' } });
    const online = () => of({ data: { status: 'Online' } });

    it('verifica una sola vez y contra el nodo nuevo', () => {
      open(baseCamera, { 'HOST-1': online, 'HOST-2': online });
      component.selectHost('HOST-2');
      expect(cameraServiceMock.probeCamera.mock.calls.map(c => c[0].fingerprint_host)).toEqual(['HOST-2']);
      expect(component.connectionNotice).toBeNull();
    });

    it('si el probe falla y solo cambió el nodo, advierte con el motivo y permite migrar', () => {
      open(baseCamera, { 'HOST-1': online, 'HOST-2': () => throwError(() => ({ error: { detail: 'Host no conectado' } })) });
      component.selectHost('HOST-2');
      fixture.changeDetectorRef.markForCheck();
      fixture.detectChanges();

      expect(component.connectionNotice?.tone).toBe('warning');
      expect(fixture.nativeElement.textContent).toContain('Host no conectado. Puedes moverla igual');
      expect(component.canSubmit).toBe(true);
      component.onSubmit();
      expect(cameraServiceMock.updateCamera).not.toHaveBeenCalled();
      expect(hostServiceMock.migrateCamera).toHaveBeenCalledWith('cam-1', 'HOST-2');
    });

    it('si además cambió la URL, el probe fallido sigue bloqueando el guardado', () => {
      open(baseCamera, { 'HOST-1': online, 'HOST-2': offline });
      component.cameraForm.patchValue({ stream_url: 'rtsp://192.168.1.99/otro' });
      component.selectHost('HOST-2');
      expect(component.connectionNotice?.tone).toBe('danger');
      expect(component.canSubmit).toBe(false);
      component.onSubmit();
      expect(hostServiceMock.migrateCamera).not.toHaveBeenCalled();
    });

    it('no permite guardar mientras la verificación sigue en curso', () => {
      open(baseCamera, { 'HOST-1': online, 'HOST-2': () => NEVER });
      component.selectHost('HOST-2');
      expect(component.isProbing()).toBe(true);
      expect(component.canSubmit).toBe(false);
    });

    it('NX: conserva la cámara asignada y solo migra', () => {
      open(nxCamera, { 'HOST-1': () => nxList('aaa', 'bbb'), 'HOST-2': () => nxList('aaa', 'bbb') });
      component.selectHost('HOST-2');
      expect(component.cameraForm.value).toMatchObject({ nx_id: 'bbb', camera_name: 'Portón Norte' });
      component.onSubmit();
      expect(cameraServiceMock.updateCamera).not.toHaveBeenCalled();
      expect(hostServiceMock.migrateCamera).toHaveBeenCalledWith('cam-1', 'HOST-2');
    });

    it('NX: si la cámara ya no existe pide elegir, y al volver al nodo original la recupera', () => {
      open(nxCamera, { 'HOST-1': () => nxList('aaa', 'bbb'), 'HOST-2': () => nxList('aaa', 'ccc') });
      component.selectHost('HOST-2');
      expect(component.cameraForm.value).toMatchObject({ nx_id: '', camera_name: 'Portón Norte' });
      expect(component.isFieldInvalid('nx_id')).toBe(true);
      expect(component.connectionNotice?.text).toContain('Portón Norte');
      expect(component.canSubmit).toBe(false);

      component.retryProbe();
      expect(component.cameraForm.value.nx_id).toBe('');

      component.selectHost('HOST-1');
      expect(component.cameraForm.value).toMatchObject({ nx_id: 'bbb', stream_url: nxCamera.streamUrl });
      expect(component.connectionNotice).toBeNull();
      expect(component.canSubmit).toBe(true);
    });

    it('ONVIF: conserva perfil, resolución y FPS, y solo migra', () => {
      open(onvifCamera, { 'HOST-1': () => onvifList('P1', 'P2'), 'HOST-2': () => onvifList('P1', 'P2') });
      component.selectHost('HOST-2');
      expect(component.cameraForm.value).toMatchObject({
        selected_profile_token: 'P2', selected_stream: 1, forced_resolution: '640x480', forced_fps: 10
      });
      component.onSubmit();
      expect(cameraServiceMock.updateCamera).not.toHaveBeenCalled();
      expect(hostServiceMock.migrateCamera).toHaveBeenCalledWith('cam-1', 'HOST-2');
    });

    it('ONVIF: si el perfil ya no existe pide elegir en lugar de tomar el primero', () => {
      open(onvifCamera, { 'HOST-1': () => onvifList('P1', 'P2'), 'HOST-2': () => onvifList('X1', 'X2') });
      component.selectHost('HOST-2');
      expect(component.cameraForm.value.selected_profile_token).toBe('');
      expect(component.canSubmit).toBe(false);
      fixture.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('button[aria-label="Perfil ONVIF"]').textContent).toContain('Seleccionar perfil');

      component.onOnvifProfileIndexSelected(1);
      expect(component.cameraForm.value.selected_profile_token).toBe('X2');
      expect(component.connectionNotice).toBeNull();
      expect(component.canSubmit).toBe(true);
    });

    it('NX: si el servidor no devuelve cámaras, advierte antes de permitir la migración', () => {
      open(nxCamera, { 'HOST-1': () => nxList('aaa', 'bbb'), 'HOST-2': () => nxList() });
      component.selectHost('HOST-2');
      expect(component.connectionNotice?.tone).toBe('warning');
      expect(component.connectionNotice?.text).toContain('no se encontraron cámaras');
      expect(component.canSubmit).toBe(true);
    });

    it('NX: conserva la cámara al reescribir la contraseña y actualiza su URL', () => {
      vi.useFakeTimers();
      try {
        open(nxCamera, { 'HOST-1': () => nxList('aaa', 'bbb'), 'HOST-2': () => nxList('aaa', 'bbb') });
        component.selectHost('HOST-2');
        component.cameraForm.get('password')?.setValue('nueva');
        vi.advanceTimersByTime(800);
        expect(component.cameraForm.value).toMatchObject({
          nx_id: 'bbb', camera_name: 'Portón Norte', stream_url: 'rtsp://u:nueva@10.0.0.5:7001/bbb?stream=0&'
        });
        component.cameraForm.get('password')?.setValue('p');
        vi.advanceTimersByTime(800);
        expect(component.cameraForm.value).toMatchObject({ nx_id: 'bbb', stream_url: nxCamera.streamUrl });
        expect(component.connectionNotice).toBeNull();

        component.onNxCameraSelected('aaa');
        component.cameraForm.get('password')?.setValue('nueva');
        vi.advanceTimersByTime(800);
        expect(component.cameraForm.value).toMatchObject({ nx_id: 'bbb', camera_name: 'Portón Norte' });
      } finally {
        vi.useRealTimers();
      }
    });

    it('NX: si falta otra cámara elegida, la nombra en el aviso y recupera el nombre guardado', () => {
      open(nxCamera, { 'HOST-1': () => nxList('aaa', 'bbb'), 'HOST-2': () => nxList('aaa'), 'HOST-3': () => nxList('ddd') });
      component.selectHost('HOST-2');
      component.onNxCameraSelected('aaa');
      component.selectHost('HOST-3');
      expect(component.connectionNotice?.text).toContain('Cámara aaa');
      component.selectHost('HOST-1');
      expect(component.cameraForm.value).toMatchObject({ nx_id: 'bbb', camera_name: 'Portón Norte' });
    });

    it('ONVIF: si el nodo lista los perfiles en otro orden, el índice sigue al token', () => {
      open(onvifCamera, { 'HOST-1': () => onvifList('P1', 'P2'), 'HOST-2': () => onvifList('P2', 'P1') });
      component.selectHost('HOST-2');
      component.onSubmit();
      expect(cameraServiceMock.updateCamera).toHaveBeenCalledWith('cam-1', { selected_stream: 0, streams: ['P2', 'P1'] });
      expect(hostServiceMock.migrateCamera).toHaveBeenCalledWith('cam-1', 'HOST-2');
    });

    it('sin cambios, una cámara fuera de línea advierte el motivo sin bloquear el guardado', () => {
      open(baseCamera, { 'HOST-1': offline });
      expect(component.connectionNotice?.tone).toBe('warning');
      expect(component.canSubmit).toBe(true);
    });
  });
});
