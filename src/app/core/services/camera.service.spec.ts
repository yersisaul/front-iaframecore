import { TestBed } from '@angular/core/testing';
import { CameraService } from './camera.service';
import { ICameraRepository } from '../domain/repositories/camera.repository';
import { GetCamerasUseCase } from '../domain/use-cases/get-cameras.use-case';
import { ISceneRuleRepository } from '../domain/repositories/scene-rule.repository';
import { SceneZoneMap } from '../domain/entities/scene-rule.models';
import { of, throwError } from 'rxjs';
import {
  Camera,
  CameraProbeRequest,
  CameraRegisterRequest,
  CameraUpdateRequest,
  buildCameraVisualizationPatch,
  resolveCameraVisualization
} from '../domain/entities/camera.models';
import { describe, it, expect, beforeEach, vi } from 'vitest';

describe('CameraService', () => {
  let service: CameraService;
  let mockRepo: any;
  let mockUseCase: any;
  let mockSceneRuleRepo: { renameZone: ReturnType<typeof vi.fn> };

  const dummyCam1: Camera = {
    id: 'cam-01',
    name: 'Cámara 1',
    hostFingerprint: 'HOST-01',
    streamType: 'rtsp',
    status: 'online',
    decoder: 'opencv',
    location: { lat: 10, lon: 20 },
    createdAt: new Date(),
    nxId: 'NX-01'
  };

  const dummyCam2: Camera = {
    id: 'cam-02',
    name: 'Cámara 2',
    hostFingerprint: 'HOST-02',
    streamType: 'Onvif',
    status: 'online',
    decoder: 'opencv',
    location: { lat: 10, lon: 20 },
    createdAt: new Date(),
    streams: ['Profile_1']
  };

  beforeEach(() => {
    mockRepo = {
      getAll: vi.fn().mockReturnValue(of([dummyCam1, dummyCam2])),
      getByHost: vi.fn().mockReturnValue(of([dummyCam1])),
      getById: vi.fn().mockReturnValue(of(dummyCam1)),
      register: vi.fn().mockReturnValue(of(dummyCam1)),
      update: vi.fn().mockReturnValue(of(dummyCam1)),
      updateSceneZones: vi.fn().mockReturnValue(of(dummyCam1)),
      updateVisualization: vi.fn().mockReturnValue(of(dummyCam1)),
      probe: vi.fn().mockReturnValue(of({ data: { valido: true } })),
      delete: vi.fn().mockReturnValue(of(void 0))
    };

    mockUseCase = {
      execute: vi.fn().mockReturnValue(of([dummyCam1]))
    };

    mockSceneRuleRepo = {
      renameZone: vi.fn((req: any) => of({ camera_id: req.camera_id, anterior: req.anterior, nuevo: req.nuevo, actualizadas: [] }))
    };

    TestBed.configureTestingModule({
      providers: [
        CameraService,
        { provide: ICameraRepository, useValue: mockRepo },
        { provide: GetCamerasUseCase, useValue: mockUseCase },
        { provide: ISceneRuleRepository, useValue: mockSceneRuleRepo }
      ]
    });

    service = TestBed.inject(CameraService);
  });

  it('should update camera in place with upsertCameraLocal when it already exists', () => {
    service.cameras.set([dummyCam1]);

    const updatedCam1: Camera = {
      ...dummyCam1,
      name: 'Cámara 1 Modificada',
      nxId: 'NX-NEW-ID'
    };

    service.upsertCameraLocal(updatedCam1);

    expect(service.cameras().length).toBe(1);
    expect(service.cameras()[0].name).toBe('Cámara 1 Modificada');
    expect(service.cameras()[0].nxId).toBe('NX-NEW-ID');
  });

  it('should insert new camera with upsertCameraLocal when it matches active host or in global mode', () => {
    service.cameras.set([dummyCam1]);
    (service as any).activeHostFingerprint.set(null); // modo global

    service.upsertCameraLocal(dummyCam2);

    expect(service.cameras().length).toBe(2);
    expect(service.cameras()[0].id).toBe('cam-02');
  });

  it('should getCameraById and update local reactive state', () => {
    service.cameras.set([]);

    service.getCameraById('cam-01').subscribe(cam => {
      expect(cam.id).toBe('cam-01');
      expect(mockRepo.getById).toHaveBeenCalledWith('cam-01');
      expect(service.cameras().length).toBe(1);
    });
  });

  it('should updateCamera using backend response and update local reactive state', () => {
    service.cameras.set([dummyCam1]);
    const returnedFromBackend: Camera = {
      ...dummyCam1,
      name: 'Nuevo Nombre Backend'
    };
    mockRepo.update.mockReturnValue(of(returnedFromBackend));

    const body: CameraUpdateRequest = { camera_name: 'Nuevo Nombre Backend' };
    service.updateCamera('cam-01', body).subscribe(res => {
      expect(res.name).toBe('Nuevo Nombre Backend');
      expect(service.cameras()[0].name).toBe('Nuevo Nombre Backend');
    });
  });

  it('should probeCamera by delegating directly to repository', () => {
    const probeReq: CameraProbeRequest = {
      fingerprint_host: 'HOST-01',
      probe_type: 'validate_stream',
      params: { url: 'rtsp://test' }
    };

    service.probeCamera(probeReq).subscribe(res => {
      expect(res.data.valido).toBe(true);
      expect(mockRepo.probe).toHaveBeenCalledWith(probeReq);
    });
  });

  describe('saveSceneZones', () => {
    const zoneMap: SceneZoneMap = {
      version: 1,
      catalogo: 1,
      zonas: [{ nombre: 'Acera', tipo: 'acera', puntos: [{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.1 }, { x: 0.8, y: 0.6 }] }]
    };
    const renames = [{ anterior: 'A', nuevo: 'B' }, { anterior: 'C', nuevo: 'D' }];
    const updatedCam = (): Camera => ({ ...dummyCam1, sceneZones: zoneMap });

    beforeEach(() => {
      service.cameras.set([dummyCam1]);
      mockRepo.updateSceneZones.mockReturnValue(of(updatedCam()));
    });

    it('guarda las zonas, actualiza la cámara en el store y propaga los renombres uno tras otro', () => {
      let result: any;
      service.saveSceneZones('cam-01', zoneMap, renames, { propagateRenames: true }).subscribe(r => (result = r));

      expect(mockRepo.updateSceneZones).toHaveBeenCalledWith('cam-01', zoneMap);
      expect(mockSceneRuleRepo.renameZone.mock.calls.map(c => c[0])).toEqual([
        { camera_id: 'cam-01', anterior: 'A', nuevo: 'B' },
        { camera_id: 'cam-01', anterior: 'C', nuevo: 'D' }
      ]);
      expect(result).toEqual({ camera: updatedCam(), renamed: true, renameError: null });
      expect(service.cameras()[0].sceneZones).toEqual(zoneMap);
    });

    it('sin permiso para propagar (o sin renombres) solo guarda las zonas', () => {
      let result: any;
      service.saveSceneZones('cam-01', zoneMap, renames, { propagateRenames: false }).subscribe(r => (result = r));
      service.saveSceneZones('cam-01', zoneMap, [], { propagateRenames: true }).subscribe();
      expect(mockSceneRuleRepo.renameZone).not.toHaveBeenCalled();
      expect(result.renamed).toBe(false);
    });

    it('un error al renombrar no anula el guardado; un error del guardado se propaga', () => {
      const renameErr = { status: 500 };
      mockSceneRuleRepo.renameZone.mockReturnValue(throwError(() => renameErr));
      let result: any;
      service.saveSceneZones('cam-01', zoneMap, renames, { propagateRenames: true }).subscribe(r => (result = r));
      expect(result).toEqual({ camera: updatedCam(), renamed: true, renameError: renameErr });

      const patchErr = { status: 422, error: { detail: ['zona 1: nombre vacío'] } };
      mockRepo.updateSceneZones.mockReturnValue(throwError(() => patchErr));
      let caught: unknown;
      service.saveSceneZones('cam-01', zoneMap, renames, { propagateRenames: true }).subscribe({ error: e => (caught = e) });
      expect(caught).toBe(patchErr);
    });
  });

  describe('updateCameraVisualization', () => {
    it('envía cambios parciales y sincroniza visualizacion en el store', () => {
      service.cameras.set([dummyCam1]);
      const updated = {
        ...dummyCam1,
        visualizacion: { detecciones: true, configuracion: true, escalados: true, mapa_calor: false }
      };
      mockRepo.updateVisualization.mockReturnValue(of(updated));

      let result: Camera | undefined;
      service.updateCameraVisualization('cam-01', { configuracion: true, escalados: true }).subscribe(r => (result = r));

      expect(mockRepo.updateVisualization).toHaveBeenCalledWith('cam-01', { configuracion: true, escalados: true });
      expect(result?.visualizacion).toEqual({ detecciones: true, configuracion: true, escalados: true, mapa_calor: false });
      expect(service.cameras()[0].visualizacion).toEqual({ detecciones: true, configuracion: true, escalados: true, mapa_calor: false });
    });

    it('updateCameraVisualizationLocal parchea visualizacion localmente', () => {
      service.cameras.set([dummyCam1]);
      service.updateCameraVisualizationLocal('cam-01', { detecciones: false, configuracion: true, escalados: false, mapa_calor: false });
      expect(service.cameras()[0].visualizacion).toEqual({ detecciones: false, configuracion: true, escalados: false, mapa_calor: false });
    });

    it('resolveCameraVisualization normaliza valores por defecto y buildCameraVisualizationPatch aplica regla escalados -> detecciones', () => {
      expect(resolveCameraVisualization(null)).toEqual({
        detecciones: true,
        configuracion: false,
        escalados: false,
        mapa_calor: false
      });
      expect(resolveCameraVisualization({ configuracion: true })).toEqual({
        detecciones: true,
        configuracion: true,
        escalados: false,
        mapa_calor: false
      });

      // Bloquea escalados si detecciones está en false
      expect(buildCameraVisualizationPatch({ detecciones: false, configuracion: false, escalados: false, mapa_calor: false }, 'escalados')).toBeNull();
      // Permite toggle de escalados si detecciones está en true
      expect(buildCameraVisualizationPatch({ detecciones: true, configuracion: false, escalados: false, mapa_calor: false }, 'escalados')).toEqual({
        escalados: true
      });
      // Apagar detecciones con escalados activo apaga ambos en el PATCH
      expect(buildCameraVisualizationPatch({ detecciones: true, configuracion: true, escalados: true, mapa_calor: false }, 'detecciones')).toEqual({
        detecciones: false,
        escalados: false
      });
      // Apagar detecciones sin escalados activo envía solo detecciones
      expect(buildCameraVisualizationPatch({ detecciones: true, configuracion: false, escalados: false, mapa_calor: false }, 'detecciones')).toEqual({
        detecciones: false
      });
      // Toggle configuracion independiente de detecciones
      expect(buildCameraVisualizationPatch({ detecciones: false, configuracion: false, escalados: false, mapa_calor: false }, 'configuracion')).toEqual({
        configuracion: true
      });
    });

    it('mapa_calor está apagado por defecto y se alterna sin depender de detecciones', () => {
      const guardadaAntesDeLaClave = resolveCameraVisualization({ detecciones: false, configuracion: false, escalados: false });
      expect(guardadaAntesDeLaClave.mapa_calor).toBe(false);
      expect(buildCameraVisualizationPatch(guardadaAntesDeLaClave, 'mapa_calor')).toEqual({ mapa_calor: true });
      expect(buildCameraVisualizationPatch({ ...guardadaAntesDeLaClave, mapa_calor: true }, 'mapa_calor')).toEqual({ mapa_calor: false });
      // Apagar detecciones no apaga el mapa de calor
      expect(
        buildCameraVisualizationPatch({ detecciones: true, configuracion: false, escalados: false, mapa_calor: true }, 'detecciones')
      ).toEqual({ detecciones: false });
    });
  });
});
