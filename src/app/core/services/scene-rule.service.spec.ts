import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SceneRuleService } from './scene-rule.service';
import { ISceneRuleRepository } from '../domain/repositories/scene-rule.repository';
import {
  SceneRuleCatalogResponse,
  SceneRuleCreateResponse,
  SceneRuleTemplateResponse
} from '../domain/entities/scene-rule.models';

describe('SceneRuleService', () => {
  let service: SceneRuleService;
  let mockRepo: any;

  const mockCatalog: SceneRuleCatalogResponse = {
    dsl_version: 1,
    predicates_version: 1,
    zone_map_version: 1,
    analytic_type: 'Regla de escena',
    compiler_enabled: true,
    catalogo: {
      dsl_version: 1,
      predicates_version: 1,
      zone_map_version: 1,
      zone_catalog_version: 1,
      tipos_zona: { acera: 'Acera peatonal' },
      grupos_clases: { '@persona': ['persona'] },
      modos: ['track', 'escena'],
      operadores: ['>=', '=='],
      metricas: {},
      predicados: {},
      no_soportadas: {},
      limites: {
        max_nodos: 64,
        max_profundidad: 16,
        max_duracion_s: 86400,
        max_largo_mensaje: 200,
        radio_m: [0.1, 50],
        tolerancia_s: [0, 60],
        max_zonas: 64,
        max_puntos_zona: 64
      },
      plantillas: {}
    }
  };

  beforeEach(() => {
    mockRepo = {
      getCatalog: vi.fn().mockReturnValue(of(mockCatalog)),
      compile: vi.fn().mockReturnValue(of({ estado: 'ok', propuestas: [], pregunta: '', motivo: '', intentos: 1, duracion_s: 1, descartadas: [], errores: [] })),
      resolveModel: vi.fn().mockReturnValue(of({ modelo: 'yolo26m.pt', modelo_accion: null, cobertura: {}, motivo: '' })),
      createSceneRule: vi.fn(),
      getErrors: vi.fn().mockReturnValue(of({})),
      fromTemplate: vi.fn(),
      listTemplates: vi.fn().mockReturnValue(of([])),
      createTemplate: vi.fn(),
      getTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      deleteTemplate: vi.fn().mockReturnValue(of({ deleted: true, template_id: 'tpl-1' })),
      getCameraZonesStatus: vi.fn().mockReturnValue(of({ camera_id: 'cam-1', afectadas: 0, reglas: [] })),
      renameZone: vi.fn().mockReturnValue(of({ camera_id: 'cam-1', anterior: 'A', nuevo: 'B', actualizadas: [] }))
    };

    TestBed.configureTestingModule({
      providers: [
        SceneRuleService,
        { provide: ISceneRuleRepository, useValue: mockRepo }
      ]
    });

    service = TestBed.inject(SceneRuleService);
  });

  it('should cache loadCatalog() unless forceRefresh=true and expose compilerEnabled()', () => {
    expect(service.compilerEnabled()).toBe(false);

    service.loadCatalog().subscribe();
    expect(mockRepo.getCatalog).toHaveBeenCalledTimes(1);
    expect(service.compilerEnabled()).toBe(true);

    service.loadCatalog().subscribe();
    expect(mockRepo.getCatalog).toHaveBeenCalledTimes(1);

    service.loadCatalog(true).subscribe();
    expect(mockRepo.getCatalog).toHaveBeenCalledTimes(2);
  });

  it('should mark rule as pending ACK and record missing zones on createRule()', () => {
    const response: SceneRuleCreateResponse = {
      analytic: {
        analytic_id: 'an-99',
        fingerprint_host: 'HOST-1',
        analytic_type: 'Regla de escena',
        analytic_status: 'inactive',
        target_cameras: [],
        detection_classes: [],
        parameters: {},
        geometric_objects: {},
        acciones: {}
      },
      zonas_faltantes: ['tipo=acera']
    };
    mockRepo.createSceneRule.mockReturnValue(of(response));

    service.createRule({ camera_id: 'cam-1', nombre: 'Regla X', regla: { version: 1 } }).subscribe();

    expect(service.validationStatus()['an-99']).toEqual({ state: 'pending' });
    expect(service.missingZonesByAnalytic()['an-99']).toEqual(['tipo=acera']);
  });

  it('should handle WS scene_rule_status for accepted, failed and origen="zonas"', () => {
    service.markPendingAck('an-1');
    service.handleWsSceneRuleStatus({
      analytic_id: 'an-1',
      result: 'failed',
      error: 'invalid_rule',
      detail: 'Falta zona puerta',
      host_outdated: true
    });

    expect(service.validationStatus()['an-1']).toMatchObject({
      state: 'failed',
      detail: 'Falta zona puerta',
      hostOutdated: true
    });

    service.handleWsSceneRuleStatus({
      analytic_id: 'an-1',
      result: 'accepted',
      host_outdated: false
    });

    expect(service.validationStatus()['an-1']).toMatchObject({
      state: 'accepted',
      hostOutdated: false
    });

    service.handleWsSceneRuleStatus({
      analytic_id: 'an-1',
      origen: 'zonas',
      zonas_faltantes: ['nombre=Acera norte']
    });
    expect(service.missingZonesByAnalytic()['an-1']).toEqual(['nombre=Acera norte']);

    service.handleWsSceneRuleStatus({
      analytic_id: 'an-1',
      origen: 'zonas',
      zonas_faltantes: []
    });
    expect(service.missingZonesByAnalytic()['an-1']).toBeUndefined();
  });

  it('should sync loadErrors() and clear stale failures no longer present', () => {
    service.handleWsSceneRuleStatus({
      analytic_id: 'old-rule',
      result: 'failed',
      detail: 'Old error'
    });
    mockRepo.getErrors.mockReturnValue(
      of({
        'persisted-rule': {
          analytic_id: 'persisted-rule',
          detail: 'Host rechazó regla',
          host_outdated: true
        }
      })
    );

    service.loadErrors().subscribe();

    expect(service.validationStatus()['old-rule']).toBeUndefined();
    expect(service.validationStatus()['persisted-rule']).toMatchObject({
      state: 'failed',
      detail: 'Host rechazó regla',
      hostOutdated: true
    });
  });

  it('should update missingZonesByAnalytic on loadCameraZonesStatus()', () => {
    service.missingZonesByAnalytic.set({ 'an-ok': ['stale-zone'] });
    mockRepo.getCameraZonesStatus.mockReturnValue(
      of({
        camera_id: 'cam-1',
        afectadas: 1,
        reglas: [
          { analytic_id: 'an-ok', nombre: 'OK', analytic_status: 'active', zonas_faltantes: [] },
          { analytic_id: 'an-bad', nombre: 'Bad', analytic_status: 'inactive', zonas_faltantes: ['tipo=calzada'] }
        ]
      })
    );

    service.loadCameraZonesStatus('cam-1').subscribe();

    expect(service.missingZonesByAnalytic()['an-ok']).toBeUndefined();
    expect(service.missingZonesByAnalytic()['an-bad']).toEqual(['tipo=calzada']);
  });

  it('should track pending status toggles until they are cleared', () => {
    service.markStatusTogglePending('an-7');
    expect(service.pendingStatusToggleIds().has('an-7')).toBe(true);

    service.clearStatusTogglePending('an-7');
    expect(service.pendingStatusToggleIds().has('an-7')).toBe(false);
  });

  it('should manage templates signal across load, create, update and delete', () => {
    const tpl1: SceneRuleTemplateResponse = {
      template_id: 'tpl-1',
      nombre: 'Aglomeración',
      descripcion: 'Desc 1',
      regla: { version: 1 },
      supuestos: []
    };
    const tpl1Updated: SceneRuleTemplateResponse = {
      ...tpl1,
      nombre: 'Aglomeración Editada'
    };

    mockRepo.listTemplates.mockReturnValue(of([]));
    mockRepo.createTemplate.mockReturnValue(of(tpl1));
    mockRepo.updateTemplate.mockReturnValue(of(tpl1Updated));

    service.loadTemplates('cam-1').subscribe();
    expect(service.templates()).toEqual([]);

    service.createTemplate({ nombre: 'Aglomeración', regla: { version: 1 } }).subscribe();
    expect(service.templates()).toEqual([tpl1]);

    service.updateTemplate('tpl-1', { nombre: 'Aglomeración Editada', regla: { version: 1 } }).subscribe();
    expect(service.templates()[0].nombre).toBe('Aglomeración Editada');

    service.deleteTemplate('tpl-1').subscribe();
    expect(service.templates()).toEqual([]);
  });
});
