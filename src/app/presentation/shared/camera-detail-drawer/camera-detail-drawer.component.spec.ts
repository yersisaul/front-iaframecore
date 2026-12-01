import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Subject, of, throwError, EMPTY } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CameraDetailDrawerComponent } from './camera-detail-drawer.component';
import { CameraService } from '../../../core/services/camera.service';
import { ScheduleService } from '../../../core/services/schedule.service';
import { AnalyticService } from '../../../core/services/analytic.service';
import { HostService } from '../../../core/services/host.service';
import { ListService } from '../../../core/services/list.service';
import { ReportTypeService } from '../../../core/services/report-type.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { WebsocketService } from '../../../core/services/websocket.service';
import { WebRtcService } from '../../../core/services/webrtc.service';
import { CameraFrameCaptureService } from '../../../core/services/camera-frame-capture.service';
import { MediaFileService } from '../../../core/services/media-file.service';
import { SceneRuleService } from '../../../core/services/scene-rule.service';
import { mapAnalyticErrorToField } from '../../../core/domain/entities/analytic.models';
import { FloatingDockService } from '../../../core/services/floating-dock.service';
import { IEventRepository } from '../../../core/domain/repositories/event.repository';
import { ISceneRuleRepository } from '../../../core/domain/repositories/scene-rule.repository';
import { IReliabilityCommandRepository } from '../../../core/domain/repositories/reliability-command.repository';
import { Camera } from '../../../core/domain/entities/camera.models';
import { Analytic } from '../../../core/domain/entities/analytic.models';

import { CompileResponse, SceneRuleCatalogResponse } from '../../../core/domain/entities/scene-rule.models';
describe('CameraDetailDrawerComponent - Fase 1 Reglas de Escena y Compatibilidad', () => {
  let fixture: ComponentFixture<CameraDetailDrawerComponent>;
  let component: CameraDetailDrawerComponent;
  let sceneRuleService: SceneRuleService;
  let analyticServiceMock: any;
  let cameraServiceMock: any;
  let hostServiceMock: any;
  let permissionsServiceMock: any;
  let sceneRuleRepoMock: any;
  let scheduleServiceMock: any;
  const permissionOverrides = signal<Record<string, boolean>>({});

  const baseCamera: Camera = {
    id: 'cam-100',
    name: 'Acceso Peatonal',
    hostFingerprint: 'HOST-1',
    streamType: 'rtsp',
    status: 'online',
    decoder: 'opencv',
    location: { lat: '-12.04', lon: '-77.03' },
    createdAt: null,
    sceneZones: {
      version: 1,
      catalogo: 1,
      zonas: [
        {
          nombre: 'Acera norte',
          tipo: 'acera',
          puntos: [
            { x: 0, y: 0.5 },
            { x: 1, y: 0.5 },
            { x: 1, y: 0.9 }
          ]
        }
      ]
    }
  };

  const traditionalAnalytic: Analytic = {
    id: 'an-trad-1',
    hostFingerprint: 'HOST-1',
    type: 'Cruce de Línea',
    status: 'inactive',
    targetCameraIds: ['cam-100'],
    targetCameraNames: ['Acceso Peatonal'],
    detectionClasses: ['persona'],
    parameters: {},
    geometricObjects: {
      lines: [
        {
          extreme_points: [
            { x: 10, y: 10 },
            { x: 100, y: 10 }
          ],
          str_direction: 'Ambos sentidos'
        }
      ]
    },
    acciones: {}
  };

  const sceneRulePromptAnalytic: Analytic = {
    id: 'sr-1',
    hostFingerprint: 'HOST-1',
    type: 'Regla de escena',
    status: 'inactive',
    targetCameraIds: ['cam-100'],
    targetCameraNames: ['Acceso Peatonal'],
    detectionClasses: [],
    parameters: {
      nombre_regla: 'Aglomeración en acera',
      Modelo: 'dependencias/weights/objetc_detection/yolo26m.pt',
      modelo_accion: 'dependencias/weights/action/generic_stgcn_model.pth',
      tiempo_reactivacion: 5,
      regla: { version: 1, modo: 'escena' },
      origen: {
        prompt: 'avísame si se juntan más de 3 personas en la acera',
        coincide_con_regla: true
      }
    },
    geometricObjects: {},
    acciones: {}
  };

  beforeEach(async () => {
    TestBed.resetTestingModule();
    permissionOverrides.set({});

    const camerasSig = signal<Camera[]>([baseCamera]);
    cameraServiceMock = {
      cameras: camerasSig,
      isViewActive: signal(false),
      refreshCamera: vi.fn(),
      getCameraById: vi.fn().mockReturnValue(of(baseCamera)),
      saveSceneZones: vi.fn().mockImplementation((_camId: string, sceneZones: any, renames: unknown[]) =>
        of({ camera: { ...baseCamera, sceneZones }, renamed: renames.length > 0, renameError: null })
      )
    };

    const analyticsSig = signal<Analytic[]>([traditionalAnalytic, sceneRulePromptAnalytic]);
    analyticServiceMock = {
      analytics: analyticsSig,
      isViewActive: signal(false),
      newRecordIds: signal(new Set<string>()),
      updatedRecordIds: signal(new Set<string>()),
      deletingRecordIds: signal(new Set<string>()),
      activeStatusIds: signal(new Set<string>()),
      inactiveStatusIds: signal(new Set<string>()),
      getAnalyticsByHost: vi.fn().mockReturnValue(of([])),
      getAllAnalytics: vi.fn().mockReturnValue(of([])),
      updateAnalytic: vi.fn().mockReturnValue(of({})),
      registerAnalytic: vi.fn().mockReturnValue(of({ analytic_id: 'an-new' })),
      upsertAnalyticLocal: vi.fn((created: Analytic) =>
        analyticsSig.update(list => [...list.filter(a => a.id !== created.id), created])
      ),
      updateAnalyticStatus: vi.fn().mockReturnValue(of({})),
      updateAnalyticStatusLocal: vi.fn((id: string, status: string) => {
        analyticsSig.update(list => list.map(a => (a.id === id ? { ...a, status } : a)));
      }),
      deleteAnalytic: vi.fn().mockReturnValue(of(void 0))
    };

    hostServiceMock = {
      allHosts: signal([{ id: 'h-1', fingerprint: 'HOST-1', hostname: 'Nodo 1', status: 'online' }]),
      isViewActive: signal(false),
      getHostInfoModels: vi.fn().mockReturnValue(of(null))
    };

    permissionsServiceMock = {
      hasPermission: vi.fn((module: string, action: string) => {
        const key = `${module}.${action}`;
        const overrides = permissionOverrides();
        if (key in overrides) {
          return overrides[key];
        }
        return true;
      })
    };

    sceneRuleRepoMock = {
      getCatalog: vi.fn().mockReturnValue(
        of({
          dsl_version: 1,
          predicates_version: 1,
          zone_map_version: 1,
          analytic_type: 'Regla de escena',
          compiler_enabled: true,
          catalogo: {
            tipos_zona: { acera: 'Acera peatonal', puerta: 'Puerta' },
            limites: { max_zonas: 64, max_puntos_zona: 64 }
          }
        })
      ),
      compile: vi.fn(),
      resolveModel: vi.fn(),
      createSceneRule: vi.fn(),
      getErrors: vi.fn().mockReturnValue(of({})),
      fromTemplate: vi.fn(),
      listTemplates: vi.fn().mockReturnValue(of([])),
      createTemplate: vi.fn(),
      getTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      deleteTemplate: vi.fn(),
      getCameraZonesStatus: vi.fn().mockReturnValue(of({ camera_id: 'cam-100', afectadas: 0, reglas: [] })),
      renameZone: vi.fn()
    };

    scheduleServiceMock = {
      schedules: signal<any[]>([]),
      isViewActive: signal(false),
      getAllSchedules: vi.fn().mockReturnValue(of([])),
      updateSchedule: vi.fn().mockReturnValue(of({})),
      addOrUpdateScheduleLocal: vi.fn(),
      setAnalyticAssociation: vi.fn().mockReturnValue(of(undefined)),
      assignAnalyticSchedule: vi.fn().mockReturnValue(of(undefined))
    };

    await TestBed.configureTestingModule({
      imports: [CameraDetailDrawerComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        SceneRuleService,
        { provide: CameraFrameCaptureService, useValue: { captureLiveFrame: () => EMPTY, lastEventImage: () => EMPTY } },
        { provide: ISceneRuleRepository, useValue: sceneRuleRepoMock },
        // Terminal de comandos que se monta al expandir una analítica
        { provide: IReliabilityCommandRepository, useValue: { getCommands: vi.fn().mockReturnValue(of([])) } },
        { provide: CameraService, useValue: cameraServiceMock },
        { provide: AnalyticService, useValue: analyticServiceMock },
        { provide: HostService, useValue: hostServiceMock },
        { provide: PermissionsService, useValue: permissionsServiceMock },
        { provide: ScheduleService, useValue: scheduleServiceMock },
        {
          provide: ListService,
          useValue: {
            lists: signal([]),
            loadLists: vi.fn().mockReturnValue(of([]))
          }
        },
        {
          provide: ReportTypeService,
          useValue: { loadReportTypes: vi.fn().mockReturnValue(of([])) }
        },
        {
          provide: WebsocketService,
          useValue: {
            isWebRtcActive: vi.fn().mockReturnValue(false),
            sendWebRtcStart: vi.fn(),
            sendWebRtcStop: vi.fn()
          }
        },
        {
          provide: WebRtcService,
          useValue: {
            startStream: vi.fn().mockRejectedValue(new Error('skip webrtc in unit test')),
            stopStream: vi.fn()
          }
        },
        {
          provide: MediaFileService,
          useValue: { getFileUrl: vi.fn().mockReturnValue(of('')) }
        },
        {
          provide: IEventRepository,
          useValue: { search: vi.fn().mockReturnValue(of({ records: [], total: 0 })) }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(CameraDetailDrawerComponent);
    component = fixture.componentInstance;
    sceneRuleService = TestBed.inject(SceneRuleService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function openDrawerWithCamera(cam: Camera = baseCamera): void {
    fixture.componentRef.setInput('camera', cam);
    fixture.componentRef.setInput('hostId', cam.hostFingerprint);
    fixture.componentRef.setInput('show', true);
    fixture.detectChanges();
  }

  it('should call getCameraById, loadErrors and loadCameraZonesStatus when drawer opens', () => {
    openDrawerWithCamera();

    expect(cameraServiceMock.refreshCamera).toHaveBeenCalledWith('cam-100');
    expect(sceneRuleRepoMock.getErrors).toHaveBeenCalledTimes(1);
    expect(sceneRuleRepoMock.getCameraZonesStatus).toHaveBeenCalledWith('cam-100');
  });

  it('should show Editar Zonas / Crear Zona right-aligned beside Crear Regla and Crear Analítica, and make Zonas row copiable with Cámaras/Nodos badge style', () => {
    openDrawerWithCamera();

    const hostEl: HTMLElement = fixture.nativeElement;
    const actionsRow = hostEl.querySelector('.ai-header-actions') as HTMLElement;
    expect(actionsRow.classList.contains('justify-content-end')).toBe(true);
    expect(actionsRow.classList.contains('ms-auto')).toBe(true);

    const zonesBtn = actionsRow.querySelector('.btn-drawer-create-zones') as HTMLButtonElement | null;
    const ruleBtn = actionsRow.querySelector('.btn-drawer-create-rule') as HTMLButtonElement | null;
    const analyticBtn = actionsRow.querySelector('.btn-drawer-create-analytic') as HTMLButtonElement | null;

    expect(zonesBtn).not.toBeNull();
    expect(zonesBtn?.textContent).toContain('Editar Zonas');
    expect(ruleBtn?.textContent).toContain('Crear Regla');
    expect(analyticBtn?.textContent).toContain('Crear Analítica');
    expect(
      Boolean(zonesBtn!.compareDocumentPosition(ruleBtn!) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);

    const zonesRow = hostEl.querySelector('.scene-zones-spec-row') as HTMLElement;
    expect(zonesRow).not.toBeNull();
    expect(zonesRow.textContent).toContain('1 zona');
    expect(zonesRow.classList.contains('is-informative')).toBe(false);

    const copySpy = vi.spyOn(component, 'copyRowContent').mockImplementation(() => {
      component.copiedRowId.set('cam-100-drawer-zones');
    });
    zonesRow.click();
    fixture.detectChanges();

    expect(component.showSceneZonesDrawer()).toBe(false);
    expect(copySpy).toHaveBeenCalledWith('1 zona', 'cam-100-drawer-zones');
    expect(zonesRow.classList.contains('copied-flash')).toBe(true);
    const badge = zonesRow.querySelector('.copied-badge') as HTMLElement | null;
    expect(badge?.textContent?.trim()).toBe('¡Copiado!');
    expect(badge?.getAttribute('style')).toBeNull();

    zonesBtn!.click();
    fixture.detectChanges();
    expect(component.showSceneZonesDrawer()).toBe(true);
    component.closeSceneZonesDrawer();
    fixture.detectChanges();

    permissionOverrides.set({
      'Analíticas.crear': false,
      'Cámaras.editar': true
    });
    fixture.detectChanges();

    expect(hostEl.querySelector('.btn-drawer-create-zones')).not.toBeNull();
    expect(hostEl.querySelector('.btn-drawer-create-rule')).toBeNull();
    expect(hostEl.querySelector('.btn-drawer-create-analytic')).toBeNull();

    permissionOverrides.set({
      'Analíticas.crear': false,
      'Cámaras.editar': false
    });
    fixture.detectChanges();

    expect(hostEl.querySelector('.ai-header-actions')).toBeNull();
    expect(hostEl.querySelector('.btn-drawer-create-zones')).toBeNull();
    expect(hostEl.querySelector('.btn-drawer-create-rule')).toBeNull();
    expect(hostEl.querySelector('.btn-drawer-create-analytic')).toBeNull();
  });

  it('should show Crear Zona and disable Crear Regla while the camera has no zones, then switch to Editar Zonas once a zone exists', () => {
    const noZonesCamera: Camera = {
      ...baseCamera,
      sceneZones: { ...baseCamera.sceneZones!, zonas: [] }
    };
    cameraServiceMock.cameras.set([noZonesCamera]);
    openDrawerWithCamera(noZonesCamera);

    const hostEl: HTMLElement = fixture.nativeElement;
    const zonesBtn = hostEl.querySelector('.btn-drawer-create-zones') as HTMLButtonElement;
    const btn = hostEl.querySelector('.btn-drawer-create-rule') as HTMLButtonElement;
    const wrapper = hostEl.querySelector('.create-rule-btn-wrapper') as HTMLElement;
    expect(zonesBtn.textContent).toContain('Crear Zona');
    expect(zonesBtn.classList.contains('is-empty')).toBe(true);
    expect(btn.disabled).toBe(true);
    expect(wrapper.getAttribute('title')).toContain('al menos una zona');

    component.openCreateSceneRule();
    expect(component.showSceneRuleDrawer()).toBe(false);

    cameraServiceMock.cameras.set([baseCamera]);
    fixture.componentRef.setInput('camera', baseCamera);
    fixture.detectChanges();

    expect(zonesBtn.textContent).toContain('Editar Zonas');
    expect(zonesBtn.classList.contains('is-empty')).toBe(false);
    expect(btn.disabled).toBe(false);
    expect(wrapper.getAttribute('title')).not.toContain('al menos una zona');
  });

  it('should render Scene Rule cards with title, clean models, origin/ACK badges, errors and missing zones while keeping traditional analytics intact', () => {
    sceneRuleRepoMock.getErrors.mockReturnValue(
      of({
        'sr-2': {
          analytic_id: 'sr-2',
          detail: "La cámara no tiene zona tipo='puerta'",
          host_outdated: true
        }
      })
    );
    sceneRuleRepoMock.getCameraZonesStatus.mockReturnValue(
      of({
        camera_id: 'cam-100',
        afectadas: 1,
        reglas: [
          {
            analytic_id: 'sr-2',
            nombre: 'Puerta nocturna',
            analytic_status: 'inactive',
            zonas_faltantes: ["tipo='puerta'"]
          }
        ]
      })
    );

    const rejectedManualRule: Analytic = {
      id: 'sr-2',
      hostFingerprint: 'HOST-1',
      type: 'Regla de escena',
      status: 'inactive',
      targetCameraIds: ['cam-100'],
      targetCameraNames: ['Acceso Peatonal'],
      detectionClasses: [],
      parameters: {
        nombre_regla: 'Puerta nocturna',
        Modelo: 'dependencias/weights/yolo26m.pt',
        origen: {
          prompt: 'alguien en la puerta',
          coincide_con_regla: false
        }
      },
      geometricObjects: {},
      acciones: {}
    };

    analyticServiceMock.analytics.set([traditionalAnalytic, sceneRulePromptAnalytic, rejectedManualRule]);
    sceneRuleService.markPendingAck('sr-1');

    openDrawerWithCamera();

    const text = fixture.nativeElement.textContent as string;
    // Sin pills de escena
    // Analítica tradicional intacta
    expect(text).toContain('Cruce de Línea');
    expect(text).toContain('persona');
    // Regla 1 (por prompt + pending en la misma fila que el modelo y con title del prompt al hacer hover)
    expect(text).toContain('Regla de escena: Aglomeración en acera');
    expect(text).toContain('yolo26m.pt · generic_stgcn_model.pth - Creada desde prompt');
    expect(text).toContain('Pendiente de validar por el host');
    const titledEls = Array.from(
      fixture.nativeElement.querySelectorAll('[title*="avísame si se juntan más de 3 personas en la acera"]')
    );
    expect(titledEls.length).toBeGreaterThanOrEqual(2);
    // Regla 2 (editada a mano + failed + host_outdated + zonas_faltantes)
    expect(text).toContain('Regla de escena: Puerta nocturna');
    expect(text).toContain('Editada a mano');
    expect(text).toContain('Host desactualizado');
    expect(text).toContain("La cámara no tiene zona tipo='puerta'");
    expect(text).toContain("Zonas faltantes en la cámara: tipo='puerta'");
  });

  it('should keep traditional Edit and optimistic switch untouched while routing Scene Rule Edit separately', () => {
    openDrawerWithCamera();

    const editTradSpy = vi.spyOn(component, 'openEditAnalytic').mockImplementation(() => {});
    const editRuleSpy = vi.spyOn(component, 'openEditSceneRule');

    component.onEditAnalyticClick(traditionalAnalytic);
    expect(editTradSpy).toHaveBeenCalledWith(traditionalAnalytic);
    expect(editRuleSpy).not.toHaveBeenCalled();

    component.onEditAnalyticClick(sceneRulePromptAnalytic);
    fixture.detectChanges();
    expect(editRuleSpy).toHaveBeenCalledWith(sceneRulePromptAnalytic);
    expect(component.showAnalyticConfigDrawer()).toBe(false);
    expect(component.showSceneRuleDrawer()).toBe(true);
    expect(component.selectedSceneRuleForEdit()).toEqual(sceneRulePromptAnalytic);
    expect(fixture.nativeElement.querySelector('app-scene-rule-params-form')).not.toBeNull();

    // Cerrar edición antes de probar el switch tradicional
    component.closeSceneRuleDrawer();
    fixture.detectChanges();

    // Toggle optimista tradicional intacto
    component.toggleAnalyticStatus(traditionalAnalytic);
    expect(analyticServiceMock.updateAnalyticStatus).toHaveBeenCalledWith('an-trad-1', 'active');
    const updatedTrad = analyticServiceMock.analytics().find((a: Analytic) => a.id === 'an-trad-1');
    expect(updatedTrad?.status).toBe('active');
  });

  it('should block Scene Rule switch before ACK accepted and update only upon WS analytic_status', () => {
    sceneRuleService.markPendingAck('sr-1');
    openDrawerWithCamera();

    const srSwitch = fixture.nativeElement.querySelector('#switch-sr-1') as HTMLInputElement;
    expect(srSwitch.disabled).toBe(true);

    // Si falla el ACK sigue bloqueado
    sceneRuleService.handleWsSceneRuleStatus({
      analytic_id: 'sr-1',
      result: 'failed',
      detail: 'Modelo incompatible'
    });
    fixture.detectChanges();
    expect((fixture.nativeElement.querySelector('#switch-sr-1') as HTMLInputElement).disabled).toBe(true);

    // Al llegar ACK accepted se habilita el switch
    sceneRuleService.handleWsSceneRuleStatus({
      analytic_id: 'sr-1',
      result: 'accepted',
      host_outdated: false
    });
    fixture.detectChanges();
    expect((fixture.nativeElement.querySelector('#switch-sr-1') as HTMLInputElement).disabled).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Validada por el host');

    // Al accionar el switch: llama PATCH, NO muta status optimísticamente, marca Aplicando...
    component.toggleAnalyticStatus(sceneRulePromptAnalytic);
    fixture.detectChanges();

    expect(analyticServiceMock.updateAnalyticStatus).toHaveBeenCalledWith('sr-1', 'active');
    expect(analyticServiceMock.analytics().find((a: Analytic) => a.id === 'sr-1')?.status).toBe('inactive');
    expect(sceneRuleService.pendingStatusToggleIds().has('sr-1')).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Aplicando…');
    expect((fixture.nativeElement.querySelector('#switch-sr-1') as HTMLInputElement).disabled).toBe(true);

    // Al llegar WS analytic_status: se actualiza el estado real y se desbloquea el switch
    analyticServiceMock.updateAnalyticStatusLocal('sr-1', 'active');
    sceneRuleService.clearStatusTogglePending('sr-1');
    fixture.detectChanges();

    expect(analyticServiceMock.analytics().find((a: Analytic) => a.id === 'sr-1')?.status).toBe('active');
    expect(sceneRuleService.pendingStatusToggleIds().has('sr-1')).toBe(false);
    expect((fixture.nativeElement.querySelector('#switch-sr-1') as HTMLInputElement).disabled).toBe(false);
  });

  it('should clear pending toggle and alert detail when Scene Rule status PATCH fails', () => {
    sceneRuleService.handleWsSceneRuleStatus({ analytic_id: 'sr-1', result: 'accepted' });
    analyticServiceMock.updateAnalyticStatus.mockReturnValueOnce(
      throwError(() => ({ status: 422, error: { detail: 'Host desconectado' } }))
    );
    openDrawerWithCamera();
    component.toggleAnalyticStatus(sceneRulePromptAnalytic);
    fixture.detectChanges();

    expect(sceneRuleService.pendingStatusToggleIds().has('sr-1')).toBe(false);
    expect(component.drawerError()).toBe('Host desconectado');
    expect(fixture.nativeElement.querySelector('.ai-control-panel-drawer .app-alert-text')?.textContent?.trim()).toBe('Host desconectado');
  });

  it('should open scene zones sub-drawer with 75%/25% layout matching analytic drawer and handle Escape priority', () => {
    openDrawerWithCamera();

    component.openCameraZonesEditor();
    fixture.detectChanges();

    expect(component.showSceneZonesDrawer()).toBe(true);
    expect(component.showAnalyticConfigDrawer()).toBe(false);
    expect(sceneRuleRepoMock.getCatalog).toHaveBeenCalledTimes(1);

    const hostEl: HTMLElement = fixture.nativeElement;
    expect(hostEl.querySelector('.analytic-sub-drawer .sub-drawer-body')).not.toBeNull();
    expect(hostEl.querySelector('.analytic-sub-drawer .col-drawer-75.left-column-container .analytic-column-header')).not.toBeNull();
    expect(hostEl.querySelector('.analytic-sub-drawer .col-drawer-25.right-column-container .right-column-actions')).not.toBeNull();
    expect(hostEl.querySelector('app-analytic-canvas[data-mode="edit-zones"]')).not.toBeNull();
    expect(hostEl.querySelector('app-scene-zones-params-form')).not.toBeNull();
    const toolbar = hostEl.querySelector('.zones-header-toolbar') as HTMLElement;
    expect(toolbar).not.toBeNull();
    expect(toolbar.textContent).not.toContain('Preset A-B-C-D');
    expect(toolbar.querySelectorAll('.btn-canvas-tool').length).toBe(3);
    expect(toolbar.querySelector('button[title="Limpiar el lienzo"]')).toBeNull();
    expect(hostEl.textContent).toContain('Acceso Peatonal - Zonas de Escena');

    // Escape limpia selección activa del lienzo primero antes de cerrar el modal
    component.zonesCanvasRef?.selectZone(0);
    fixture.detectChanges();
    expect(component.zonesCanvasRef?.selectedZoneIndexes().size).toBe(1);

    component.handleEscapeKey();
    fixture.detectChanges();
    expect(component.showSceneZonesDrawer()).toBe(true);
    expect(component.zonesCanvasRef?.selectedZoneIndexes().size).toBe(0);

    // Segundo Escape en estado limpio cierra el modal
    component.handleEscapeKey();
    fixture.detectChanges();
    expect(component.showSceneZonesDrawer()).toBe(false);
  });

  it('should render recapture image button in traditional analytics toolbar and trigger recapture', () => {
    openDrawerWithCamera();
    component.openCreateAnalytic();
    fixture.detectChanges();

    const hostEl: HTMLElement = fixture.nativeElement;
    const recaptureBtn = hostEl.querySelector('.canvas-header-toolbar button[title="Recapturar imagen de la cámara"]') as HTMLButtonElement | null;
    expect(recaptureBtn).not.toBeNull();
    expect(recaptureBtn?.querySelector('.icon-refresh')).not.toBeNull();
    expect(hostEl.querySelector('.canvas-header-toolbar button[title="Limpiar el lienzo"]')).toBeNull();

    const frameCapture = TestBed.inject(CameraFrameCaptureService);
    const recaptureSpy = vi.spyOn(frameCapture, 'captureLiveFrame');
    recaptureBtn?.click();
    fixture.detectChanges();

    expect(recaptureSpy).toHaveBeenCalledWith(baseCamera.id, baseCamera.hostFingerprint);
  });

  it('should keep all zones visible upon selection without Ver todas button and clear zone or calibration selection on Escape', () => {
    const twoZonesCamera: Camera = {
      ...baseCamera,
      sceneZones: {
        version: 1,
        catalogo: 1,
        zonas: [
          ...baseCamera.sceneZones!.zonas,
          {
            nombre: 'Puerta sur',
            tipo: 'puerta',
            puntos: [
              { x: 0.1, y: 0.1 },
              { x: 0.4, y: 0.1 },
              { x: 0.4, y: 0.3 }
            ]
          }
        ]
      }
    };
    cameraServiceMock.cameras.set([twoZonesCamera]);
    cameraServiceMock.getCameraById.mockReturnValue(of(twoZonesCamera));

    openDrawerWithCamera(twoZonesCamera);
    component.openCameraZonesEditor();
    fixture.detectChanges();

    const hostEl: HTMLElement = fixture.nativeElement;
    const findShowAllToolbarBtn = () =>
      Array.from(hostEl.querySelectorAll('.canvas-header-toolbar .btn-canvas-tool')).find(btn =>
        btn.textContent?.includes('Ver todas')
      ) as HTMLButtonElement | undefined;

    expect(findShowAllToolbarBtn()).toBeUndefined();
    expect(hostEl.querySelectorAll('polygon.svg-polygon-fill').length).toBe(2);

    // Al seleccionar zona 0 todas las zonas permanecen visibles y no aparece Ver todas
    component.zonesCanvasRef?.selectZone(0);
    fixture.detectChanges();

    expect(findShowAllToolbarBtn()).toBeUndefined();
    expect(hostEl.querySelectorAll('polygon.svg-polygon-fill').length).toBe(2);

    // Escape limpia la selección activa sin cerrar el sub-drawer
    component.handleEscapeKey();
    fixture.detectChanges();
    expect(component.showSceneZonesDrawer()).toBe(true);
    expect(component.zonesCanvasRef?.selectedZoneIndexes().size).toBe(0);

    // Calibración unificada en edit-zones: Escape deselecciona primero el cuadrilátero antes de cerrar
    component.zonesCanvasRef?.generateDefaultCalibrationQuad();
    fixture.detectChanges();
    expect(component.zonesCanvasRef?.currentMode()).toBe('edit-zones');
    expect(component.zonesCanvasRef?.isCalibrationSelected()).toBe(true);

    component.handleEscapeKey();
    fixture.detectChanges();
    expect(component.showSceneZonesDrawer()).toBe(true);
    expect(component.zonesCanvasRef?.isCalibrationSelected()).toBe(false);

    // Segundo Escape cierra el modal
    component.handleEscapeKey();
    fixture.detectChanges();
    expect(component.showSceneZonesDrawer()).toBe(false);
  });

  it('should save scene zones with their renames (propagated by CameraService) and close the editor', () => {
    openDrawerWithCamera();
    component.openCameraZonesEditor();
    fixture.detectChanges();

    const updatedMap = {
      version: 1 as const,
      catalogo: 1 as const,
      zonas: [
        {
          nombre: 'Vereda peatonal',
          tipo: 'acera',
          puntos: [
            { x: 0, y: 0.5 },
            { x: 1, y: 0.5 },
            { x: 1, y: 0.9 }
          ]
        }
      ]
    };

    component.onSaveSceneZones({
      sceneZones: updatedMap,
      renames: [{ anterior: 'Acera norte', nuevo: 'Vereda peatonal' }]
    });

    expect(cameraServiceMock.saveSceneZones).toHaveBeenCalledWith(
      'cam-100',
      updatedMap,
      [{ anterior: 'Acera norte', nuevo: 'Vereda peatonal' }],
      { propagateRenames: true }
    );
    expect(sceneRuleRepoMock.getCameraZonesStatus).toHaveBeenCalledWith('cam-100');
    // Al guardar con éxito no se muestra mensaje: el editor de zonas se cierra directamente
    expect(component.sceneZonesFeedback()).toBeNull();
    expect(component.showSceneZonesDrawer()).toBe(false);
    expect(component.isSavingSceneZones()).toBe(false);
  });

  it('should close the zones drawer without any message after saving zones without renames', () => {
    openDrawerWithCamera();
    component.openCameraZonesEditor();
    fixture.detectChanges();
    expect(component.showSceneZonesDrawer()).toBe(true);

    component.onSaveSceneZones({ sceneZones: baseCamera.sceneZones!, renames: [] });

    expect(cameraServiceMock.saveSceneZones).toHaveBeenCalled();
    expect(component.sceneZonesFeedback()).toBeNull();
    expect(component.showSceneZonesDrawer()).toBe(false);
  });

  it('should parse 422 zone errors into sceneZonesErrorsByZone and keep the editor open when saving fails', () => {
    cameraServiceMock.saveSceneZones.mockReturnValueOnce(
      throwError(() => ({
        status: 422,
        error: { detail: ["zona 1: tipo desconocido: 'nave'"] }
      }))
    );

    openDrawerWithCamera();
    component.openCameraZonesEditor();
    fixture.detectChanges();

    component.onSaveSceneZones({
      sceneZones: {
        version: 1,
        catalogo: 1,
        zonas: [
          {
            nombre: 'Nave',
            tipo: 'nave',
            puntos: [
              { x: 0.1, y: 0.1 },
              { x: 0.5, y: 0.1 },
              { x: 0.5, y: 0.5 }
            ]
          }
        ]
      },
      renames: [{ anterior: 'Acera norte', nuevo: 'Nave' }]
    });

    expect(component.showSceneZonesDrawer()).toBe(true);
    expect(component.sceneZonesErrorsByZone()[0]).toEqual(["zona 1: tipo desconocido: 'nave'"]);
    expect(component.sceneZonesFeedback()?.type).toBe('danger');
  });

  it('Fase 3: openCreateSceneRule abre el sub-drawer de reglas sin abrir el modal tradicional de analíticas', () => {
    openDrawerWithCamera();

    component.openCreateSceneRule();
    fixture.detectChanges();

    expect(component.showSceneRuleDrawer()).toBe(true);
    expect(component.showAnalyticConfigDrawer()).toBe(false);
    expect(scheduleServiceMock.getAllSchedules).toHaveBeenCalled();
    const drawerEl = fixture.nativeElement.querySelector('app-scene-rule-params-form');
    expect(drawerEl).not.toBeNull();
  });

  describe('tarjeta de horario asociado a una analítica', () => {
    const sched = (overrides: Record<string, any> = {}) => ({
      id: 'sched-1',
      name: 'Turno Día',
      hostFingerprint: 'HOST-1',
      analyticIds: [traditionalAnalytic.id],
      start: new Date(2026, 10, 25, 8, 0),
      end: new Date(2026, 10, 30, 18, 0),
      frequency: 'semanal',
      status: 'activo',
      ...overrides
    });

    function renderCard(schedule: Record<string, any>): HTMLElement {
      analyticServiceMock.analytics.set([traditionalAnalytic]);
      scheduleServiceMock.schedules.set([schedule]);
      openDrawerWithCamera();
      component.toggleAnalyticDetails(traditionalAnalytic.id);
      fixture.detectChanges();
      return fixture.nativeElement.querySelector('.schedule-bento-card') as HTMLElement;
    }

    it('muestra nombre, horario, rango de fechas y frecuencia con su color; con permiso es un botón que quita el horario', () => {
      const toggle = vi.spyOn(component, 'toggleScheduleAssociation').mockImplementation(() => {});
      const card = renderCard(sched());

      expect(card.classList).toContain('freq-semanal');
      expect(card.querySelector('.schedule-bento-name')?.textContent?.trim()).toBe('Turno Día');
      const metaParts = Array.from(card.querySelectorAll('.schedule-bento-meta > span:not(.icon-svg)'))
        .map(el => el.textContent?.trim());
      expect(metaParts).toEqual(['08:00 a 18:00', '·', '25/11/26 al 30/11/26']);
      expect(card.querySelector('.schedule-bento-freq')?.textContent?.trim()).toBe('Semanal');
      expect(card.querySelector('.schedule-bento-remove')?.textContent?.trim()).toBe('Quitar');
      expect(card.getAttribute('role')).toBe('button');
      expect(card.getAttribute('tabindex')).toBe('0');
      expect(card.title).toBe('Quitar este horario de la analítica');

      card.click();
      card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      expect(toggle).toHaveBeenCalledTimes(2);
      expect(toggle).toHaveBeenCalledWith(expect.objectContaining({ id: 'sched-1' }), traditionalAnalytic.id, false);
    });

    it('desactivado muestra la pastilla «Desactivado» en lugar de la frecuencia (sin velo encima del contenido)', () => {
      const card = renderCard(sched({ status: 'inactivo' }));
      expect(card.classList).toContain('schedule-bento-card--desactivado');
      expect(card.querySelector('.schedule-bento-status')?.textContent?.trim()).toBe('Desactivado');
      expect(card.querySelector('.schedule-bento-freq')).toBeNull();
      expect(card.querySelector('.schedule-bento-name')?.textContent?.trim()).toBe('Turno Día');
    });

    it('sin permiso de edición es de solo lectura: no es botón, no ofrece «Quitar» y el clic no hace nada', () => {
      permissionOverrides.set({ 'Analíticas.editar': false });
      const toggle = vi.spyOn(component, 'toggleScheduleAssociation').mockImplementation(() => {});
      const card = renderCard(sched());
      expect(card.classList).toContain('readonly-card');
      expect(card.getAttribute('role')).toBeNull();
      expect(card.getAttribute('tabindex')).toBeNull();
      expect(card.querySelector('.schedule-bento-remove')).toBeNull();
      card.click();
      expect(toggle).not.toHaveBeenCalled();
    });
  });

  describe('botón y popover contextual «Añadir Horario» en tarjeta expandida sin horario', () => {
    const activeSchedule = {
      id: 'sched-active-1',
      name: 'Horario Nocturno',
      hostFingerprint: 'HOST-1',
      analyticIds: [],
      start: new Date(2026, 10, 25, 20, 0),
      end: new Date(2026, 10, 30, 6, 0),
      frequency: 'diario',
      status: 'activo'
    };

    const inactiveSchedule = {
      ...activeSchedule,
      id: 'sched-inactive-1',
      name: 'Horario Inactivo',
      status: 'inactivo'
    };

    function expandAnalyticWithoutSchedules(schedules: any[] = [activeSchedule, inactiveSchedule]): HTMLElement {
      analyticServiceMock.analytics.set([traditionalAnalytic]);
      scheduleServiceMock.schedules.set(schedules);
      openDrawerWithCamera();
      component.toggleAnalyticDetails(traditionalAnalytic.id);
      fixture.detectChanges();
      return fixture.nativeElement.querySelector('.analytic-details-expanded') as HTMLElement;
    }

    it('muestra el botón punteado «Añadir Horario» sin <app-custom-select> ni enlace «Gestionar Horarios»', () => {
      const detailsEl = expandAnalyticWithoutSchedules();
      const addBtn = detailsEl.querySelector('.btn-add-schedule-dashed') as HTMLButtonElement | null;

      expect(addBtn).not.toBeNull();
      expect(addBtn?.textContent).toContain('Añadir Horario');
      expect(detailsEl.querySelector('app-custom-select')).toBeNull();
      expect(detailsEl.querySelector('.add-schedule-dropdown-menu')).toBeNull();
      expect(detailsEl.querySelector('.dropdown-manage-link')).toBeNull();
    });

    it('al hacer clic abre .add-schedule-dropdown-menu con cabecera, contador, horarios activos con franja y frecuencia, y sin «Gestionar Horarios»', () => {
      const detailsEl = expandAnalyticWithoutSchedules();
      const addBtn = detailsEl.querySelector('.btn-add-schedule-dashed') as HTMLButtonElement;

      addBtn.click();
      fixture.detectChanges();

      const menu = detailsEl.querySelector('.add-schedule-dropdown-menu') as HTMLElement | null;
      expect(menu).not.toBeNull();
      expect(menu?.querySelector('.dropdown-header-title')?.textContent?.trim()).toBe('Asociar Horario');
      expect(menu?.querySelector('.dropdown-header-count')?.textContent?.trim()).toBe('1');
      expect(menu?.querySelector('.dropdown-manage-link')).toBeNull();

      const items = Array.from(menu!.querySelectorAll('.add-schedule-dropdown-item'));
      expect(items.length).toBe(1);
      expect(items[0].classList.contains('freq-diario')).toBe(true);
      expect(items[0].querySelector('.item-name')?.textContent?.trim()).toBe('Horario Nocturno');
      expect(items[0].querySelector('.item-meta')?.textContent).toContain('20:00 a 06:00');
      expect(items[0].querySelector('.dropdown-item-freq')?.textContent?.trim()).toBe('Diario');
    });

    it('sin horarios activos disponibles muestra el estado vacío estético sin enlace de navegación', () => {
      const detailsEl = expandAnalyticWithoutSchedules([inactiveSchedule]);
      (detailsEl.querySelector('.btn-add-schedule-dashed') as HTMLButtonElement).click();
      fixture.detectChanges();

      const menu = detailsEl.querySelector('.add-schedule-dropdown-menu') as HTMLElement | null;
      expect(menu).not.toBeNull();
      expect(menu?.querySelector('.dropdown-header-count')?.textContent?.trim()).toBe('0');
      expect(menu?.querySelector('.dropdown-empty-state')).not.toBeNull();
      expect(menu?.querySelector('.dropdown-empty-title')?.textContent?.trim()).toBe('Sin horarios activos');
      expect(menu?.querySelector('.dropdown-manage-link')).toBeNull();
    });

    it('al seleccionar un horario del menú llama a setAnalyticAssociation y cierra el popover', () => {
      const detailsEl = expandAnalyticWithoutSchedules([activeSchedule]);
      (detailsEl.querySelector('.btn-add-schedule-dashed') as HTMLButtonElement).click();
      fixture.detectChanges();

      const item = detailsEl.querySelector('.add-schedule-dropdown-item') as HTMLElement;
      item.click();
      fixture.detectChanges();

      expect(scheduleServiceMock.setAnalyticAssociation).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'sched-active-1' }),
        traditionalAnalytic.id,
        true
      );
      expect(component.activeAddScheduleDropdown()).toBeNull();
      expect(detailsEl.querySelector('.add-schedule-dropdown-menu')).toBeNull();
    });

    it('al pulsar Escape con el menú abierto cierra el popover sin cerrar el drawer', () => {
      const closeDrawerSpy = vi.spyOn(component, 'closeDrawer');
      const detailsEl = expandAnalyticWithoutSchedules([activeSchedule]);
      (detailsEl.querySelector('.btn-add-schedule-dashed') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(detailsEl.querySelector('.add-schedule-dropdown-menu')).not.toBeNull();

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      fixture.detectChanges();

      expect(component.activeAddScheduleDropdown()).toBeNull();
      expect(detailsEl.querySelector('.add-schedule-dropdown-menu')).toBeNull();
      expect(closeDrawerSpy).not.toHaveBeenCalled();
    });
  });

  describe('marco del drawer de reglas (cabecera, generación en segundo plano y confirmaciones)', () => {
    const propuesta = {
      nombre: 'Aglomeración en acera',
      descripcion: 'd',
      regla: { version: 1, modo: 'escena' },
      tiempo_reactivacion_min: 5,
      supuestos: ['Más de 3 personas'],
      modelo: 'dependencias/weights/yolo26m.pt',
      modelo_accion: null,
      origen: { prompt: 'x', coincide_con_regla: true }
    };
    const okResponse = {
      estado: 'ok',
      propuestas: [propuesta],
      pregunta: '',
      motivo: '',
      intentos: 1,
      duracion_s: 1,
      descartadas: [],
      errores: []
    };

    const host = () => fixture.nativeElement as HTMLElement;
    const shell = () => host().querySelector('.analytic-sub-drawer') as HTMLElement;
    const pip = () => host().querySelector('.rule-pip') as HTMLElement;
    const headerButtons = () =>
      Array.from(host().querySelectorAll('.right-column-actions > button') as NodeListOf<HTMLButtonElement>).map(b =>
        b.textContent?.trim()
      );

    function openRuleDrawer(): void {
      openDrawerWithCamera();
      component.openCreateSceneRule();
      fixture.detectChanges();
    }

    function startGeneration(): Subject<CompileResponse> {
      openRuleDrawer();
      vi.useFakeTimers();
      const compile$ = new Subject<CompileResponse>();
      sceneRuleRepoMock.compile.mockReturnValue(compile$.asObservable());
      const textarea = host().querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement;
      textarea.value = 'avísame si hay 4 personas en la acera';
      textarea.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      (host().querySelector('.btn-compile-prompt') as HTMLButtonElement).click();
      fixture.detectChanges();
      return compile$;
    }

    afterEach(() => {
      vi.useRealTimers();
    });

    it('usa el mismo marco 75%/25% que Nueva Analítica: lienzo de solo lectura, cabecera y Guardar deshabilitado sin regla', () => {
      openRuleDrawer();
      const text = host().textContent as string;
      expect(text).toContain('Acceso Peatonal - Nueva Regla de Escena');
      expect(text.toLowerCase()).toContain('1 zona · solo lectura');
      expect(text).not.toContain('Editar zonas');
      expect(host().querySelector('.analytic-sub-drawer .col-drawer-75.left-column-container .analytic-column-header')).not.toBeNull();
      expect(host().querySelector('.analytic-sub-drawer .col-drawer-25.right-column-container app-scene-rule-params-form')).not.toBeNull();
      expect(headerButtons()).toEqual(['Cancelar', 'Guardar']);
      expect((host().querySelector('.right-column-actions .btn-header-save') as HTMLButtonElement).disabled).toBe(true);
      expect(host().querySelector('app-scene-zones-params-form')).toBeNull();
    });

    it('al editar muestra un único badge con el ID de la regla en la cabecera izquierda', () => {
      openDrawerWithCamera();
      component.openEditSceneRule(sceneRulePromptAnalytic);
      fixture.detectChanges();
      expect(host().querySelector('.analytic-sub-drawer .analytic-header-title')?.textContent).toContain('Editar Regla de Escena');
      expect(host().querySelector('.analytic-sub-drawer .analytic-id-badge')?.textContent).toContain('sr-1');
      expect(host().querySelectorAll('.analytic-sub-drawer .analytic-id-badge').length).toBe(1);
    });

    it('mientras genera solo hay «Minimizar»; Cancelar la generación pide confirmación y al confirmarla vuelven Cancelar y Guardar', () => {
      const compile$ = startGeneration();
      expect(sceneRuleRepoMock.compile).toHaveBeenCalledWith({ camera_id: 'cam-100', prompt: 'avísame si hay 4 personas en la acera' });
      expect(host().textContent).toContain('Generando reglas… 00:00');
      vi.advanceTimersByTime(5000);
      fixture.detectChanges();
      expect(host().textContent).toContain('Generando reglas… 00:05');
      expect(headerButtons()).toEqual(['Minimizar']);

      (host().querySelector('.btn-outline-danger') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(component.ruleConfirmDialog()).toBe('cancel-generation');
      expect(host().querySelector('.delete-camera-modal-card')?.textContent).toContain('Cancelar la generación');
      expect((host().querySelector('.delete-modal-btn-confirm') as HTMLButtonElement).textContent?.trim()).toBe('Cancelar');
      expect((host().querySelector('.delete-modal-btn-cancel') as HTMLButtonElement).textContent?.trim()).toBe('Seguir esperando');
      expect(compile$.observed).toBe(true);

      // «Seguir esperando» la deja como estaba
      (host().querySelector('.delete-modal-btn-cancel') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(component.ruleConfirmDialog()).toBeNull();
      expect(compile$.observed).toBe(true);
      expect(headerButtons()).toEqual(['Minimizar']);

      // Confirmar aborta la suscripción, mantiene el prompt y los botones de la cabecera vuelven
      (host().querySelector('.btn-outline-danger') as HTMLButtonElement).click();
      fixture.detectChanges();
      (host().querySelector('.delete-modal-btn-confirm') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(compile$.observed).toBe(false);
      expect(host().textContent).not.toContain('Generando reglas…');
      expect(headerButtons()).toEqual(['Cancelar', 'Guardar']);
      expect((host().querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement).value).toContain('4 personas');
    });

    it('«Minimizar» reduce el panel a una ventana flotante que sigue contando, y tocarla lo vuelve a abrir', () => {
      startGeneration();
      expect(shell().classList.contains('is-minimized')).toBe(false);

      (host().querySelector('.btn-header-minimize') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(component.sceneRuleMinimized()).toBe(true);
      expect(shell().classList.contains('is-minimized')).toBe(true);
      expect(pip().getAttribute('aria-hidden')).toBe('false');
      expect(pip().querySelector('.rule-pip-title')?.textContent?.trim()).toBe('Generando regla…');
      expect(pip().querySelector('.rule-pip-sub')?.textContent).toContain('00:00');
      expect(pip().querySelector('.spinner-border')).not.toBeNull();
      expect(pip().querySelector('.rule-pip-bar')).not.toBeNull();

      // El tiempo sigue corriendo en segundo plano y se refleja en la ventana flotante
      vi.advanceTimersByTime(7000);
      fixture.detectChanges();
      expect(pip().querySelector('.rule-pip-sub')?.textContent).toContain('00:07');

      // Tocar la ventana flotante vuelve a abrir el panel
      shell().click();
      fixture.detectChanges();
      expect(component.sceneRuleMinimized()).toBe(false);
      expect(shell().classList.contains('is-minimized')).toBe(false);
      expect(pip().getAttribute('aria-hidden')).toBe('true');
      expect(component.isRuleGenerating()).toBe(true);
    });

    it('al terminar la generación minimizada el PiP avisa («Regla generada») y no se abre solo; los botones de la cabecera vuelven', () => {
      const compile$ = startGeneration();
      component.minimizeSceneRule();
      fixture.detectChanges();

      compile$.next(okResponse as unknown as CompileResponse);
      compile$.complete();
      fixture.detectChanges();

      expect(component.ruleGeneration().phase).toBe('done');
      expect(shell().classList.contains('is-minimized')).toBe(true);
      expect(shell().classList.contains('is-ready')).toBe(true);
      expect(pip().querySelector('.rule-pip-title')?.textContent?.trim()).toBe('Regla generada');
      expect(pip().querySelector('.icon-check')).not.toBeNull();
      expect(pip().querySelector('.rule-pip-bar')).toBeNull();

      shell().click();
      fixture.detectChanges();
      expect(shell().classList.contains('is-minimized')).toBe(false);
      expect(headerButtons()).toEqual(['Cancelar', 'Guardar']);
      expect(host().querySelector('.proposal-card')).not.toBeNull();
    });

    it('si la IA falla o pide aclaración con el PiP minimizado, avisa que necesita atención', () => {
      const compile$ = startGeneration();
      component.minimizeSceneRule();
      fixture.detectChanges();
      compile$.next({ estado: 'rechazado', propuestas: [], pregunta: '', motivo: '', intentos: 1, duracion_s: 1, descartadas: [], errores: [] } as unknown as CompileResponse);
      compile$.complete();
      fixture.detectChanges();
      expect(component.ruleGeneration().phase).toBe('attention');
      expect(pip().querySelector('.rule-pip-title')?.textContent?.trim()).toBe('La IA necesita tu atención');
      expect(pip().querySelector('.icon-warning')).not.toBeNull();
    });

    it('con una respuesta de la IA, Cancelar y Esc piden confirmación para no perderla; sin respuesta cierran directo', () => {
      // Sin respuesta de la IA: cierra directo
      openRuleDrawer();
      component.requestCloseSceneRule();
      expect(component.showSceneRuleDrawer()).toBe(false);

      // Con respuesta: el botón Cancelar abre la confirmación y no cierra
      const compile$ = startGeneration();
      compile$.next(okResponse as unknown as CompileResponse);
      compile$.complete();
      fixture.detectChanges();
      expect(component.ruleHasAiResponse()).toBe(true);
      (host().querySelector('.analytic-sub-drawer .btn-header-cancel') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(component.showSceneRuleDrawer()).toBe(true);
      expect(component.ruleConfirmDialog()).toBe('discard-response');
      expect(host().querySelector('.delete-camera-modal-card')?.textContent).toContain('Descartar la respuesta de la IA');

      // «Volver» conserva la respuesta
      (host().querySelector('.delete-modal-btn-cancel') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(component.ruleConfirmDialog()).toBeNull();
      expect(host().querySelector('.proposal-card')).not.toBeNull();

      // Esc con respuesta también pide confirmación; un segundo Esc cierra la confirmación
      component.handleEscapeKey();
      expect(component.ruleConfirmDialog()).toBe('discard-response');
      component.handleEscapeKey();
      expect(component.ruleConfirmDialog()).toBeNull();
      expect(component.showSceneRuleDrawer()).toBe(true);

      // Confirmar descarta y cierra
      component.requestCloseSceneRule();
      fixture.detectChanges();
      (host().querySelector('.delete-modal-btn-confirm') as HTMLButtonElement).click();
      expect(component.showSceneRuleDrawer()).toBe(false);
    });

    it('Esc mientras genera minimiza; ya minimizado Esc no hace nada (solo tocar el PiP lo reabre); las pestañas se bloquean', () => {
      startGeneration();
      const tabs = () => Array.from(host().querySelectorAll('.flow-mode-tab') as NodeListOf<HTMLButtonElement>);
      expect(tabs().every(t => t.disabled)).toBe(true);

      component.handleEscapeKey();
      fixture.detectChanges();
      expect(component.sceneRuleMinimized()).toBe(true);
      component.handleEscapeKey();
      fixture.detectChanges();
      expect(component.sceneRuleMinimized()).toBe(true);
      expect(component.isRuleGenerating()).toBe(true);

      shell().click();
      fixture.detectChanges();
      expect(component.sceneRuleMinimized()).toBe(false);
    });

    it('al editar, Guardar de la cabecera envía el PUT de la regla de trabajo (sin origen) cuando el modelo está resuelto', () => {
      vi.useFakeTimers();
      sceneRuleRepoMock.resolveModel.mockReturnValue(
        of({
          modelo: 'dependencias/weights/objetc_detection/yolo26m.pt',
          modelo_accion: null,
          cobertura: { 'dependencias/weights/objetc_detection/yolo26m.pt': { cubre: ['@persona'], faltan: [] } },
          motivo: ''
        })
      );
      openDrawerWithCamera();
      component.openEditSceneRule(sceneRulePromptAnalytic);
      fixture.detectChanges();
      vi.advanceTimersByTime(400);
      fixture.detectChanges();

      const updatedSpy = vi.spyOn(component, 'onSceneRuleUpdated');
      const saveBtn = host().querySelector('.analytic-sub-drawer .btn-header-save') as HTMLButtonElement;
      expect(saveBtn.disabled).toBe(false);
      saveBtn.click();
      fixture.detectChanges();

      expect(analyticServiceMock.updateAnalytic).toHaveBeenCalledWith(
        'sr-1',
        expect.objectContaining({ parameters: expect.not.objectContaining({ origen: expect.anything() }) })
      );
      expect(updatedSpy).toHaveBeenCalledWith(expect.objectContaining({ analyticId: 'sr-1', mode: 'manual' }));
    });
  });

  describe('regla minimizada en la ventana flotante (PiP)', () => {
    const otherCam = { ...baseCamera, id: 'otra-camara', name: 'Otra', hostFingerprint: 'otro-host' } as Camera;

    beforeEach(() => {
      // El detalle fresco de cada cámara corresponde a la cámara pedida
      cameraServiceMock.getCameraById.mockImplementation((id: string) => of(id === otherCam.id ? otherCam : baseCamera));
    });

    function setPanel(show: boolean, cam: Camera = baseCamera): void {
      fixture.componentRef.setInput('show', show);
      fixture.componentRef.setInput('camera', cam);
      fixture.componentRef.setInput('hostId', cam.hostFingerprint);
      fixture.detectChanges();
    }

    it('al minimizar cierra el panel de la cámara (página libre) pero el drawer de reglas sigue vivo; ni Esc ni el fondo lo cierran', () => {
      openDrawerWithCamera();
      component.openCreateSceneRule();
      fixture.detectChanges();
      const closed = vi.fn();
      component.close.subscribe(closed);

      component.onSceneRuleMinimizedChange(true);
      expect(component.sceneRuleMinimized()).toBe(true);
      expect(TestBed.inject(FloatingDockService).isRulePipDocked()).toBe(true);
      expect(closed).toHaveBeenCalledTimes(1);

      // El host cierra el panel: sin velo de fondo, pero la regla sigue montada
      setPanel(false);
      expect(fixture.nativeElement.querySelector('.drawer-backdrop')).toBeNull();
      expect(fixture.nativeElement.querySelector('app-scene-rule-params-form')).not.toBeNull();

      component.handleEscapeKey();
      fixture.detectChanges();
      expect(component.showSceneRuleDrawer()).toBe(true);
      expect(component.sceneRuleMinimized()).toBe(true);
    });

    it('con la regla minimizada se puede abrir el panel de otra cámara; la regla queda fijada a la suya y no se puede crear ni editar otra', () => {
      openDrawerWithCamera();
      component.openCreateSceneRule();
      fixture.detectChanges();
      const snapshotAtMinimize = component.ruleDrawerImageUrl;
      component.onSceneRuleMinimizedChange(true);
      setPanel(false);

      setPanel(true, otherCam);
      const rightDrawer = fixture.nativeElement.querySelector('.right-drawer') as HTMLElement;
      expect(rightDrawer.classList.contains('open')).toBe(true);
      expect(component.ruleDrawerCamera?.id).toBe(baseCamera.id);
      expect(component.ruleDrawerHostFingerprint).toBe(baseCamera.hostFingerprint);
      expect(component.ruleDrawerImageUrl).toBe(snapshotAtMinimize);

      const createBtn = fixture.nativeElement.querySelector('.btn-drawer-create-rule') as HTMLButtonElement;
      expect(createBtn.disabled).toBe(true);
      expect((createBtn.parentElement as HTMLElement).title).toBe(component.sceneRuleBusyTitle);
      component.openCreateSceneRule();
      expect(component.selectedSceneRuleForEdit()).toBeNull();
      expect(component.sceneRuleMinimized()).toBe(true);

      // El fondo cierra solo el panel de la otra cámara
      const closed = vi.fn();
      component.close.subscribe(closed);
      component.onBackdropClick();
      expect(closed).toHaveBeenCalledTimes(1);
      expect(component.showSceneRuleDrawer()).toBe(true);
    });

    it('al restaurar pide reabrir el panel con la cámara de la regla; al cerrar la regla se libera todo', () => {
      openDrawerWithCamera();
      component.openCreateSceneRule();
      fixture.detectChanges();
      component.onSceneRuleMinimizedChange(true);
      setPanel(false);
      setPanel(true, otherCam);

      const reopen = vi.fn();
      component.reopenRequest.subscribe(reopen);
      component.onSceneRuleMinimizedChange(false);
      expect(component.sceneRuleMinimized()).toBe(false);
      expect(reopen).toHaveBeenCalledWith({ camera: expect.objectContaining({ id: baseCamera.id }), hostId: baseCamera.hostFingerprint });

      setPanel(true, baseCamera);
      expect(component.ruleDrawerCamera?.id).toBe(baseCamera.id);

      component.closeSceneRuleDrawer();
      fixture.detectChanges();
      expect(TestBed.inject(FloatingDockService).isRulePipDocked()).toBe(false);
      expect(component.showSceneRuleDrawer()).toBe(false);
    });

    it('si el panel ya muestra la cámara de la regla, restaurar no pide reabrirlo', () => {
      openDrawerWithCamera();
      component.openCreateSceneRule();
      fixture.detectChanges();
      component.onSceneRuleMinimizedChange(true);
      const reopen = vi.fn();
      component.reopenRequest.subscribe(reopen);
      // Sin host que lo cierre, el panel sigue abierto con la misma cámara
      component.onSceneRuleMinimizedChange(false);
      expect(reopen).not.toHaveBeenCalled();
    });
  });

  it('Fase 3: onSceneRuleCreated añade la regla al store sin recargar, asocia horario opcional, cierra sub-drawer y avisa zonas_faltantes', () => {
    const startDate = new Date('2026-11-25T08:00:00');
    const endDate = new Date('2026-11-25T18:00:00');
    scheduleServiceMock.schedules.set([
      {
        id: 'sched-99',
        name: 'Turno Día',
        hostFingerprint: 'HOST-1',
        analyticIds: [],
        start: startDate,
        end: endDate,
        frequency: 'diario',
        status: 'active'
      }
    ]);

    openDrawerWithCamera();

    component.openCreateSceneRule();
    fixture.detectChanges();

    analyticServiceMock.getAnalyticsByHost.mockClear();
    sceneRuleRepoMock.getCameraZonesStatus.mockClear();

    component.onSceneRuleCreated({
      response: {
        analytic: {
          analytic_id: 'sr-created-1',
          fingerprint_host: 'HOST-1',
          analytic_type: 'Regla de escena',
          analytic_status: 'inactive',
          target_cameras: [{ camera_id: 'cam-100', camera_name: 'Cam' }],
          detection_classes: [],
          parameters: {},
          geometric_objects: {},
          acciones: {}
        },
        zonas_faltantes: ['Puerta sur']
      },
      scheduleId: 'sched-99'
    });
    fixture.detectChanges();

    expect(component.showSceneRuleDrawer()).toBe(false);
    expect(scheduleServiceMock.assignAnalyticSchedule).toHaveBeenCalledWith('sr-created-1', 'sched-99');
    expect(analyticServiceMock.upsertAnalyticLocal).toHaveBeenCalledWith(expect.objectContaining({ id: 'sr-created-1' }));
    expect(analyticServiceMock.getAnalyticsByHost).not.toHaveBeenCalled();
    expect(sceneRuleRepoMock.getCameraZonesStatus).not.toHaveBeenCalled();
    expect(component.sceneRulePhaseNotice()).toContain('Puerta sur');
  });

  it('Fase 5: onSceneRuleUpdated marca pending ACK si cambió regla/modelo, sincroniza horario y recarga analíticas, zonas y errores', () => {
    const startDate = new Date('2026-11-25T08:00:00');
    const endDate = new Date('2026-11-25T18:00:00');
    scheduleServiceMock.schedules.set([
      {
        id: 'sched-old',
        name: 'Turno Anterior',
        hostFingerprint: 'HOST-1',
        analyticIds: ['sr-1'],
        start: startDate,
        end: endDate,
        frequency: 'diario',
        status: 'active'
      },
      {
        id: 'sched-new',
        name: 'Turno Nuevo',
        hostFingerprint: 'HOST-1',
        analyticIds: [],
        start: startDate,
        end: endDate,
        frequency: 'diario',
        status: 'active'
      }
    ]);

    openDrawerWithCamera();
    component.openEditSceneRule(sceneRulePromptAnalytic);
    fixture.detectChanges();

    expect(component.selectedSceneRuleScheduleId()).toBe('sched-old');
    expect(fixture.nativeElement.querySelector('app-scene-rule-params-form')).not.toBeNull();

    analyticServiceMock.getAnalyticsByHost.mockClear();
    sceneRuleRepoMock.getCameraZonesStatus.mockClear();
    sceneRuleRepoMock.getErrors.mockClear();

    component.onSceneRuleUpdated({
      analyticId: 'sr-1',
      scheduleId: 'sched-new',
      ruleOrModelChanged: true,
      mode: 'manual'
    });
    fixture.detectChanges();

    expect(component.showSceneRuleDrawer()).toBe(false);
    expect(sceneRuleService.validationStatus()['sr-1']?.state).toBe('pending');
    expect(scheduleServiceMock.assignAnalyticSchedule).toHaveBeenCalledWith('sr-1', 'sched-new');
    expect(analyticServiceMock.getAnalyticsByHost).toHaveBeenCalledWith('HOST-1');
    expect(sceneRuleRepoMock.getCameraZonesStatus).toHaveBeenCalledWith('cam-100');
    expect(sceneRuleRepoMock.getErrors).toHaveBeenCalledTimes(1);
  });

  describe('errores de validación bajo su propio componente (no arriba del drawer)', () => {
    // jsdom no implementa ResizeObserver y el lienzo lo usa al montarse
    beforeEach(() => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe(): void {}
          unobserve(): void {}
          disconnect(): void {}
        }
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    function openAnalyticDrawer(): HTMLElement {
      openDrawerWithCamera();
      component.openCreateAnalytic();
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    it('el error del lienzo aparece bajo el lienzo y se quita al haber una geometría válida; no hay aviso arriba', () => {
      const host = openAnalyticDrawer();
      expect(host.querySelector('app-analytic-canvas')).not.toBeNull();
      expect(host.querySelector('.app-alert')).toBeNull();

      // Fuerza la validación de geometría (la de parámetros pasa porque no hay formulario con errores)
      vi.spyOn(component['paramsFormComponent'] as any, 'validateAllParams').mockReturnValue({ valid: true });
      component.drawnGeometryData.set(null);
      component.submitAnalyticForm();
      fixture.detectChanges();

      expect(component.canvasError()).toContain('dibuja');
      expect(component.validationMessage()).toBeNull();
      const canvasAlert = Array.from(host.querySelectorAll('.app-alert')).find(a =>
        a.textContent?.includes('en el lienzo')
      ) as HTMLElement;
      expect(canvasAlert).not.toBeNull();
      // Está justo después del lienzo (mismo contenedor de la columna izquierda), no en la columna de controles
      const canvas = host.querySelector('app-analytic-canvas') as HTMLElement;
      expect(canvas.closest('.canvas-col')!.nextElementSibling).toBe(canvasAlert);
      expect(canvasAlert.closest('.right-column-container')).toBeNull();

      // Al dibujar una geometría válida el mensaje desaparece solo
      component.onGeometryChanged({ polygons: [{ points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }], hasUserModified: true });
      fixture.detectChanges();
      expect(component['isGeometryValid']()).toBe(true);
      expect(component.canvasError()).toBeNull();
      expect(Array.from(host.querySelectorAll('.app-alert')).some(a => a.textContent?.includes('en el lienzo'))).toBe(false);
    });

    it('el error de las clases se queda bajo su selector y el drawer no lo repite arriba', () => {
      const host = openAnalyticDrawer();
      const form = component['paramsFormComponent'] as any;
      expect(form).toBeTruthy();
      form.availableModelsSignal.set({
        objeto: { 'dependencias/weights/yolo26m.pt': { 0: 'persona', 1: 'auto' } }
      });
      form.selectedType.set('object_counting');
      fixture.detectChanges();

      component.submitAnalyticForm();
      fixture.detectChanges();

      expect(component.validationMessage()).toBeNull();
      const formEl = host.querySelector('app-analytic-params-form') as HTMLElement;
      const err = formEl.querySelector('.classes-multiselect-container .app-alert') as HTMLElement;
      expect(err?.textContent).toContain('selecciona al menos un objeto o clase');
      // No hay un aviso de validación duplicado arriba de la columna de controles
      expect(host.querySelector('.right-column-container > .app-alert')).toBeNull();
    });

    it('un error del servidor atribuido a un campo se muestra bajo ese campo (no arriba) y se va al cambiar el formulario', () => {
      const host = openAnalyticDrawer();
      const form = component['paramsFormComponent'] as any;
      form.selectedType.set('object_in_area');
      fixture.detectChanges();
      const msg = 'tiempo_permanencia: el valor no es compatible con el modelo seleccionado';

      component.placeServerError(msg, 'tiempo_permanencia');
      fixture.detectChanges();

      expect(component.validationMessage()).toBeNull();
      expect(component.serverFieldError()).toEqual({ target: 'tiempo_permanencia', message: msg });
      const formEl = host.querySelector('app-analytic-params-form') as HTMLElement;
      const fieldErr = Array.from(formEl.querySelectorAll('.app-field-error')).find(e => e.textContent?.includes(msg)) as HTMLElement;
      expect(fieldErr).toBeTruthy();
      expect(fieldErr.getAttribute('title')).toBe(msg);
      // Aparece en la misma columna del campo «Tiempo de Permanencia», justo tras su control
      expect(fieldErr.previousElementSibling?.tagName.toLowerCase()).toBe('app-metric-input');
      expect(fieldErr.closest('.col-4')?.textContent).toContain('Tiempo');
      expect(host.querySelector('.right-column-container > .app-alert')).toBeNull();

      // Al cambiar el formulario, el error del servidor desaparece
      component.onAnalyticFormChanged({ ...(component.analyticFormState() ?? {}), cambio: Date.now() });
      fixture.detectChanges();
      expect(component.serverFieldError()).toBeNull();
      expect(Array.from(formEl.querySelectorAll('.app-field-error')).some(e => e.textContent?.includes(msg))).toBe(false);
    });

    it('un error del servidor sobre las clases va bajo el selector y uno sobre la geometría, bajo el lienzo', () => {
      const host = openAnalyticDrawer();
      const form = component['paramsFormComponent'] as any;
      form.availableModelsSignal.set({ objeto: { 'dependencias/weights/yolo26m.pt': { 0: 'persona' } } });
      form.selectedType.set('object_counting');
      fixture.detectChanges();

      component.placeServerError('clases: modelo sin la clase indicada', 'classes');
      fixture.detectChanges();
      const classErr = host.querySelector('.classes-multiselect-container .app-alert') as HTMLElement;
      expect(classErr?.textContent).toContain('modelo sin la clase indicada');
      expect(component.validationMessage()).toBeNull();

      component.placeServerError('geometría inválida: polígono fuera de la imagen', 'canvas');
      fixture.detectChanges();
      expect(component.canvasError()).toContain('polígono fuera de la imagen');
      const canvas = host.querySelector('app-analytic-canvas') as HTMLElement;
      expect(canvas.closest('.canvas-col')!.nextElementSibling?.textContent).toContain('polígono fuera de la imagen');
      expect(component.validationMessage()).toBeNull();
    });

    it('un error del servidor sobre las acciones programadas se muestra bajo el constructor de acciones y se quita al editarlas', () => {
      const host = openAnalyticDrawer();
      const messages = [
        "acciones.0.accion.analitica: la analítica objetivo no existe en este nodo",
        'body.acciones.1.accion.endpoint: URL inválida',
        'Acción 2: id_report_type desconocido',
        'actions[0].preset: preset no encontrado'
      ];
      // Se atribuyen a las acciones aunque su texto mencione claves de otros campos («lista», «tiempo», «area»…)
      for (const msg of messages) {
        expect(mapAnalyticErrorToField(msg)).toBe('actions');
      }
      expect(mapAnalyticErrorToField('acciones: no se encontró la lista de control en el area')).toBe('actions');
      // …sin romper el mapeo de campos que no son acciones
      expect(mapAnalyticErrorToField('tiempo_permanencia fuera de rango')).toBe('tiempo_permanencia');
      expect(mapAnalyticErrorToField('clase no encontrada en el modelo')).toBe('classes');
      expect(mapAnalyticErrorToField('Conexión rechazada por el nodo')).toBeNull();

      component.placeServerError(messages[0], 'actions');
      fixture.detectChanges();
      expect(component.validationMessage()).toBeNull();
      expect(component.serverFieldError()).toBeNull();
      const builder = host.querySelector('app-analytic-actions-builder') as HTMLElement;
      const alert = builder.nextElementSibling as HTMLElement;
      expect(alert.classList.contains('app-alert')).toBe(true);
      expect(alert.querySelector('.app-alert-text')?.getAttribute('title')).toBe(messages[0]);
      expect(alert.textContent).toContain('la analítica objetivo no existe');

      component.onActionsChanged({});
      fixture.detectChanges();
      expect(component.actionsError()).toBeNull();
      expect(builder.nextElementSibling?.classList.contains('app-alert') ?? false).toBe(false);
    });

    it('un error del servidor sin campo identificable sigue mostrándose en el aviso general', () => {
      openAnalyticDrawer();
      component.placeServerError('Conexión rechazada por el nodo', null);
      fixture.detectChanges();
      expect(component.validationMessage()).toBe('Error del Servidor: Conexión rechazada por el nodo');
      expect(component.serverFieldError()).toBeNull();
    });

    it('el error de las acciones programadas aparece bajo el constructor de acciones y se quita al editar las acciones', () => {
      const host = openAnalyticDrawer();
      component.actionsError.set('Selecciona la analítica objetivo de la acción.');
      fixture.detectChanges();

      const builder = host.querySelector('app-analytic-actions-builder') as HTMLElement;
      const alert = builder.nextElementSibling as HTMLElement;
      expect(alert?.classList.contains('app-alert')).toBe(true);
      expect(alert.textContent).toContain('Selecciona la analítica objetivo');

      component.onActionsChanged({});
      fixture.detectChanges();
      expect(component.actionsError()).toBeNull();
      expect(builder.nextElementSibling?.classList.contains('app-alert') ?? false).toBe(false);
    });
  });
  describe('caracterización: guardado, host destino, horario y estado (comportamiento actual)', () => {
    beforeEach(() => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          observe(): void {}
          unobserve(): void {}
          disconnect(): void {}
        }
      );
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    const triangle = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 200, y: 300 }];

    function prepareCreate(cam: Camera, formState: Record<string, any>, geometry: Record<string, any>): void {
      openDrawerWithCamera(cam);
      component.openCreateAnalytic();
      fixture.detectChanges();
      vi.spyOn(component['paramsFormComponent'] as any, 'validateAllParams').mockReturnValue({ valid: true });
      component.analyticFormState.set(formState);
      component.drawnGeometryData.set(geometry);
    }

    it('crear: modelo y tipo por defecto, sin scale_area ni str_direction, y sin camera_id en los polígonos', () => {
      prepareCreate(
        baseCamera,
        {
          detection_classes: [{ class_index: 0, class_name: 'persona' }],
          tracker: { conf_thres: 0.5 },
          detection_params: { scale_area: 1.2, zona_analisis: 40 },
          specific_params: { str_direction: 'Bidireccional', Tiempo: 5 }
        },
        {
          canvas_resolution: { width: 1920, height: 1080 },
          polygons: [{ label: 'Polygon0', original_area: triangle, outer_area: triangle, camera_id: 'otra' }],
          lines: []
        }
      );
      component.analyticActionsState.set({});

      component.submitAnalyticForm();

      expect(analyticServiceMock.registerAnalytic).toHaveBeenCalledWith({
        camera_id: baseCamera.id,
        fingerprint_host: 'HOST-1',
        target_cameras: [{ camera_id: baseCamera.id, camera_name: baseCamera.name }],
        analytic_type: 'Objeto en area',
        analytic_status: 'active',
        detection_classes: [{ class_index: 0, class_name: 'persona' }],
        parameters: {
          Modelo: 'dependencias/weights/objetc_detection/yolo26m.pt',
          conf_thres: 0.5,
          zona_analisis: 40,
          Tiempo: 5
        },
        geometric_objects: {
          canvas_resolution: { width: 1920, height: 1080 },
          polygons: [{ label: 'Polygon0', original_area: triangle, outer_area: triangle }],
          lines: []
        },
        acciones: {}
      });
      expect(analyticServiceMock.getAnalyticsByHost).toHaveBeenCalledWith('HOST-1', true);
    });

    it('crear una línea: recalcula la franja de análisis con la mitad de zona_analisis y aplica el sentido elegido', () => {
      prepareCreate(
        baseCamera,
        {
          analytic_type: 'Cruce de línea',
          model: 'modelo.pt',
          detection_classes: [],
          detection_params: { zona_analisis: 40 },
          str_direction: 'De A a B'
        },
        { lines: [{ label: 'Linea0', extreme_points: [{ x: 0, y: 100 }, { x: 200, y: 100 }] }], polygons: [] }
      );
      component.canvasGeometryType.set('line');

      component.submitAnalyticForm();

      const payload = analyticServiceMock.registerAnalytic.mock.calls[0][0];
      expect(payload.analytic_type).toBe('Cruce de línea');
      expect(payload.parameters.Modelo).toBe('modelo.pt');
      expect(payload.geometric_objects.lines[0]).toEqual({
        label: 'Linea0',
        extreme_points: [{ x: 0, y: 100 }, { x: 200, y: 100 }],
        camera_id: baseCamera.id,
        str_direction: 'De A a B',
        analysis_zone: [{ x: 0, y: 80 }, { x: 0, y: 120 }, { x: 200, y: 120 }, { x: 200, y: 80 }]
      });
    });

    it('editar sin tocar el lienzo conserva la geometría guardada, reescribe el sentido y usa PUT con su estado', () => {
      const editing: Analytic = {
        ...traditionalAnalytic,
        status: 'inactive',
        geometricObjects: { lines: [{ label: 'Linea0', extreme_points: [[0, 0], [10, 10]], str_direction: 'Bidireccional' }] }
      };
      prepareCreate(baseCamera, { detection_classes: [], str_direction: 'De B a A' }, {
        lines: [{ extreme_points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }]
      });
      component.selectedAnalyticForConfig.set(editing);
      component.canvasGeometryType.set('line');
      component.hasUserModifiedCanvas.set(false);

      component.submitAnalyticForm();

      expect(analyticServiceMock.updateAnalytic).toHaveBeenCalledTimes(1);
      const [id, payload] = analyticServiceMock.updateAnalytic.mock.calls[0];
      expect(id).toBe(editing.id);
      expect(payload.analytic_id).toBe(editing.id);
      expect(payload.analytic_status).toBe('inactive');
      expect(payload.geometric_objects).toEqual({
        lines: [{ label: 'Linea0', extreme_points: [[0, 0], [10, 10]], str_direction: 'De B a A' }]
      });
    });

    it('host destino: sin hostFingerprint en la cámara, ni hostId, ni en el store, no guarda en otro host', () => {
      const orphan = { ...baseCamera, id: 'cam-sin-host', hostFingerprint: undefined } as unknown as Camera;
      prepareCreate(orphan, { detection_classes: [] }, { polygons: [{ original_area: triangle }], lines: [] });

      component.submitAnalyticForm();

      expect(analyticServiceMock.registerAnalytic).not.toHaveBeenCalled();
      expect(component.validationMessage()).toContain('Fingerprint del Nodo');
    });

    it('ScheduleService: asociar un horario lo guarda con fechas locales y quita la analítica de los otros también en el backend', () => {
      const repo = { update: vi.fn().mockReturnValue(of({})) };
      const service = TestBed.runInInjectionContext(() => new ScheduleService(repo as any));
      const other = {
        id: 'sched-old', name: 'Viejo', hostFingerprint: 'HOST-1', analyticIds: ['an-x'],
        start: new Date(2026, 0, 1, 0, 0), end: new Date(2026, 0, 2, 0, 0), frequency: 'diario', status: 'activo'
      };
      const target = {
        id: 'sched-1', name: 'Turno Día', hostFingerprint: 'HOST-1', analyticIds: [] as string[],
        start: new Date(2026, 10, 25, 8, 5), end: new Date(2026, 10, 30, 18, 0), frequency: 'semanal', status: 'activo'
      };
      service.schedules.set([other, target]);

      service.setAnalyticAssociation(target, 'an-x', true).subscribe();

      expect(repo.update).toHaveBeenCalledWith('sched-old', expect.objectContaining({ analytics_ids: [] }));
      expect(repo.update).toHaveBeenCalledWith('sched-1', {
        nombre: 'Turno Día',
        fingerprint_host: 'HOST-1',
        analytics_ids: [{ id_analytic: 'an-x' }],
        timestamp_inicio: '25/11/2026 08:05',
        timestamp_fin: '30/11/2026 18:00',
        frecuencia: 'semanal',
        estado: 'activo'
      });
      expect(service.schedules().map(s => [s.id, s.analyticIds])).toEqual([
        ['sched-old', []],
        ['sched-1', ['an-x']]
      ]);

      // Ya en ese horario no se vuelve a guardar; si el destino no existe no borra los actuales; sin horario se quita
      repo.update.mockClear();
      service.assignAnalyticSchedule('an-x', 'sched-1').subscribe();
      expect(repo.update).not.toHaveBeenCalled();
      service.assignAnalyticSchedule('an-x', 'sched-missing').subscribe();
      expect(repo.update).not.toHaveBeenCalled();
      expect(service.schedules().find(s => s.id === 'sched-1')?.analyticIds).toEqual(['an-x']);
      service.assignAnalyticSchedule('an-x', null).subscribe();
      expect(repo.update).toHaveBeenCalledWith('sched-1', expect.objectContaining({ analytics_ids: [] }));
    });

    it('lista solo las analíticas de la cámara, ordenadas por su título', () => {
      const a = (id: string, type: string, camera = baseCamera.id): Analytic => ({
        ...traditionalAnalytic,
        id,
        type,
        targetCameraIds: [camera]
      });
      analyticServiceMock.analytics.set([a('z', 'Merodeo'), a('y', 'Aglomeración'), a('x', 'Otra', 'cam-otra')]);
      openDrawerWithCamera();

      const listed = component.cameraAnalytics();
      expect(listed.map(an => an.id)).not.toContain('x');
      const titles = listed.map(an => component.getAnalyticCardTitle(an));
      expect(titles).toEqual([...titles].sort((p, q) => p.localeCompare(q)));
    });

    it('cambio de estado de una regla: queda pendiente y el seguro de 15 s lo libera si el host no responde', () => {
      vi.useFakeTimers();
      openDrawerWithCamera();
      component.toggleAnalyticStatus(sceneRulePromptAnalytic);
      expect(component.isAnalyticSwitchPending(sceneRulePromptAnalytic.id)).toBe(true);
      vi.advanceTimersByTime(14_999);
      expect(component.isAnalyticSwitchPending(sceneRulePromptAnalytic.id)).toBe(true);
      vi.advanceTimersByTime(1);
      expect(component.isAnalyticSwitchPending(sceneRulePromptAnalytic.id)).toBe(false);
    });
  });
});

describe('Fase 6 — Pruebas de Aceptación E2E (PRD §10)', () => {
  let fixture: ComponentFixture<CameraDetailDrawerComponent>;
  let component: CameraDetailDrawerComponent;
  let sceneRuleService: SceneRuleService;
  let sceneRuleRepoMock: any;
  let analyticServiceMock: any;
  let cameraServiceMock: any;
  let analyticsSig: ReturnType<typeof signal<Analytic[]>>;
  let camerasSig: ReturnType<typeof signal<Camera[]>>;

  const cameraAcera: Camera = {
    id: 'cam-acc-1',
    name: 'Vereda Principal',
    hostFingerprint: 'HOST-ACC-1',
    streamType: 'rtsp',
    status: 'online',
    decoder: 'opencv',
    location: { lat: '-12.04', lon: '-77.03' },
    createdAt: null,
    sceneZones: {
      version: 1,
      catalogo: 1,
      zonas: [
        {
          nombre: 'Acera norte',
          tipo: 'acera',
          puntos: [
            { x: 0.0, y: 0.5 },
            { x: 1.0, y: 0.5 },
            { x: 1.0, y: 0.9 }
          ]
        },
        {
          nombre: 'Puerta hall',
          tipo: 'puerta',
          puntos: [
            { x: 0.2, y: 0.1 },
            { x: 0.4, y: 0.1 },
            { x: 0.4, y: 0.4 }
          ]
        }
      ]
    }
  };

  const fullCatalog: SceneRuleCatalogResponse = {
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
      tipos_zona: { acera: 'Acera peatonal', puerta: 'Puerta de acceso' },
      grupos_clases: { '@persona': ['persona'] },
      modos: ['track', 'escena'],
      operadores: ['>='],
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
      plantillas: {
        merodeo: {
          titulo: 'Merodeo en zona',
          descripcion: 'Detecta una persona merodeando en la zona.',
          parametros: [
            {
              clave: 'zona',
              etiqueta: 'Tipo de zona',
              tipo: ['acera', 'puerta', '(cualquiera)'],
              defecto: 'puerta'
            },
            {
              clave: 'duracion_s',
              etiqueta: 'Duración (s)',
              tipo: 'entero',
              defecto: 25,
              minimo: 5,
              maximo: 600
            }
          ],
          ejemplo: { zona: 'puerta', duracion_s: 25 }
        }
      }
    }
  };

  beforeEach(async () => {
    TestBed.resetTestingModule();

    camerasSig = signal<Camera[]>([cameraAcera]);
    cameraServiceMock = {
      cameras: camerasSig,
      isViewActive: signal(false),
      refreshCamera: vi.fn(),
      getCameraById: vi.fn((id: string) =>
        of(camerasSig().find(c => c.id === id) || cameraAcera)
      ),
      saveSceneZones: vi.fn((camId: string, sceneZones: any, renames: unknown[]) => {
        const updated = { ...(camerasSig().find(c => c.id === camId) || cameraAcera), sceneZones };
        camerasSig.update(list => list.map(c => (c.id === camId ? updated : c)));
        return of({ camera: updated, renamed: renames.length > 0, renameError: null });
      })
    };

    analyticsSig = signal<Analytic[]>([]);
    analyticServiceMock = {
      analytics: analyticsSig,
      isViewActive: signal(false),
      newRecordIds: signal(new Set<string>()),
      updatedRecordIds: signal(new Set<string>()),
      deletingRecordIds: signal(new Set<string>()),
      activeStatusIds: signal(new Set<string>()),
      inactiveStatusIds: signal(new Set<string>()),
      getAnalyticsByHost: vi.fn().mockReturnValue(of([])),
      getAllAnalytics: vi.fn().mockReturnValue(of([])),
      updateAnalytic: vi.fn().mockReturnValue(of({})),
      registerAnalytic: vi.fn().mockReturnValue(of({ analytic_id: 'an-new' })),
      upsertAnalyticLocal: vi.fn((created: Analytic) =>
        analyticsSig.update(list => [...list.filter(a => a.id !== created.id), created])
      ),
      updateAnalyticStatus: vi.fn().mockReturnValue(of({})),
      updateAnalyticStatusLocal: vi.fn((id: string, status: string) => {
        analyticsSig.update(list => list.map(a => (a.id === id ? { ...a, status } : a)));
      }),
      deleteAnalytic: vi.fn().mockReturnValue(of(void 0))
    };

    sceneRuleRepoMock = {
      getCatalog: vi.fn().mockReturnValue(of(fullCatalog)),
      compile: vi.fn(),
      resolveModel: vi.fn().mockReturnValue(
        of({
          modelo: 'dependencias/weights/objetc_detection/yolo26m.pt',
          modelo_accion: null,
          cobertura: {
            'dependencias/weights/objetc_detection/yolo26m.pt': { cubre: ['@persona'], faltan: [] }
          },
          motivo: ''
        })
      ),
      createSceneRule: vi.fn(),
      getErrors: vi.fn().mockReturnValue(of({})),
      fromTemplate: vi.fn(),
      listTemplates: vi.fn().mockReturnValue(of([])),
      createTemplate: vi.fn(),
      getTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      deleteTemplate: vi.fn(),
      getCameraZonesStatus: vi.fn().mockReturnValue(of({ camera_id: 'cam-acc-1', afectadas: 0, reglas: [] })),
      renameZone: vi.fn()
    };

    await TestBed.configureTestingModule({
      imports: [CameraDetailDrawerComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        SceneRuleService,
        { provide: CameraFrameCaptureService, useValue: { captureLiveFrame: () => EMPTY, lastEventImage: () => EMPTY } },
        { provide: ISceneRuleRepository, useValue: sceneRuleRepoMock },
        { provide: CameraService, useValue: cameraServiceMock },
        { provide: AnalyticService, useValue: analyticServiceMock },
        {
          provide: HostService,
          useValue: {
            allHosts: signal([
              { id: 'h-acc', fingerprint: 'HOST-ACC-1', hostname: 'Nodo Aceptación', status: 'online' }
            ]),
            isViewActive: signal(false),
            getHostInfoModels: vi.fn().mockReturnValue(of(null))
          }
        },
        {
          provide: PermissionsService,
          useValue: { hasPermission: vi.fn().mockReturnValue(true) }
        },
        {
          provide: ScheduleService,
          useValue: {
            schedules: signal([]),
            isViewActive: signal(false),
            getAllSchedules: vi.fn().mockReturnValue(of([])),
            updateSchedule: vi.fn().mockReturnValue(of({})),
            addOrUpdateScheduleLocal: vi.fn(),
            setAnalyticAssociation: vi.fn().mockReturnValue(of(undefined)),
            assignAnalyticSchedule: vi.fn().mockReturnValue(of(undefined))
          }
        },
        { provide: ListService, useValue: { lists: signal([]), loadLists: vi.fn().mockReturnValue(of([])) } },
        { provide: ReportTypeService, useValue: { loadReportTypes: vi.fn().mockReturnValue(of([])) } },
        {
          provide: WebsocketService,
          useValue: {
            isWebRtcActive: vi.fn().mockReturnValue(false),
            sendWebRtcStart: vi.fn(),
            sendWebRtcStop: vi.fn()
          }
        },
        {
          provide: WebRtcService,
          useValue: {
            startStream: vi.fn().mockRejectedValue(new Error('skip webrtc in acceptance test')),
            stopStream: vi.fn()
          }
        },
        { provide: MediaFileService, useValue: { getFileUrl: vi.fn().mockReturnValue(of('')) } },
        { provide: IEventRepository, useValue: { search: vi.fn().mockReturnValue(of({ records: [], total: 0 })) } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(CameraDetailDrawerComponent);
    component = fixture.componentInstance;
    sceneRuleService = TestBed.inject(SceneRuleService);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function openDrawer(cam: Camera = cameraAcera): void {
    fixture.componentRef.setInput('camera', cam);
    fixture.componentRef.setInput('hostId', cam.hostFingerprint);
    fixture.componentRef.setInput('show', true);
    fixture.detectChanges();
  }

  it('PRD §10.1: Prompt aglomeración en acera -> propuesta solo lectura -> crear inactiva -> ACK accepted -> activar -> WS analytic_status active', () => {
    openDrawer();
    component.openCreateSceneRule();
    fixture.detectChanges();

    const promptFlowEl = fixture.nativeElement.querySelector('app-scene-rule-params-form') as HTMLElement;
    expect(promptFlowEl).not.toBeNull();
    // PRD §9: SIN selector de modelo en flujo con prompt
    expect(promptFlowEl.querySelector('select')).toBeNull();

    const propuesta = {
      nombre: 'Aglomeración en acera',
      descripcion: '4 o más personas juntas en la acera durante 10s',
      regla: { version: 1, modo: 'escena', plantilla: 'aglomeracion', zona: { tipo: 'acera' } },
      tiempo_reactivacion_min: 5,
      supuestos: ['Más de 3 personas a menos de 2 m'],
      modelo: 'dependencias/weights/objetc_detection/yolo26m.pt',
      modelo_accion: null,
      origen: { prompt: 'avísame si se juntan más de 3 personas en la acera', coincide_con_regla: true }
    };
    sceneRuleRepoMock.compile.mockReturnValueOnce(
      of({
        estado: 'ok',
        propuestas: [propuesta],
        pregunta: '',
        motivo: '',
        intentos: 1,
        duracion_s: 1.8,
        descartadas: [],
        errores: []
      })
    );

    const createdAnalytic: Analytic = {
      id: 'sr-e2e-1',
      hostFingerprint: 'HOST-ACC-1',
      type: 'Regla de escena',
      status: 'inactive',
      targetCameraIds: ['cam-acc-1'],
      targetCameraNames: ['Vereda Principal'],
      detectionClasses: [],
      parameters: {
        nombre_regla: 'Aglomeración en acera',
        Modelo: propuesta.modelo,
        regla: propuesta.regla,
        tiempo_reactivacion: 5,
        origen: propuesta.origen
      },
      geometricObjects: {},
      acciones: {}
    };

    // La respuesta de crear trae la analítica completa: el drawer la añade al store sin recargar
    sceneRuleRepoMock.createSceneRule.mockReturnValueOnce(
      of({
        analytic: {
          analytic_id: createdAnalytic.id,
          fingerprint_host: createdAnalytic.hostFingerprint,
          analytic_type: createdAnalytic.type,
          analytic_status: createdAnalytic.status,
          target_cameras: [{ camera_id: 'cam-acc-1', camera_name: 'Vereda Principal' }],
          detection_classes: [],
          parameters: createdAnalytic.parameters!,
          geometric_objects: {},
          acciones: {}
        },
        zonas_faltantes: []
      })
    );

    const textarea = promptFlowEl.querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement;
    textarea.value = 'avísame si se juntan más de 3 personas en la acera';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    (promptFlowEl.querySelector('.btn-compile-prompt') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(sceneRuleRepoMock.compile).toHaveBeenCalledWith({
      camera_id: 'cam-acc-1',
      prompt: 'avísame si se juntan más de 3 personas en la acera'
    });
    expect(promptFlowEl.textContent).toContain('yolo26m.pt');

    const saveBtn = fixture.nativeElement.querySelector('.analytic-sub-drawer .btn-header-save') as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
    saveBtn.click();
    fixture.detectChanges();

    // Cierra sub-drawer, muestra inactiva y bloqueada en Pendiente ACK
    expect(component.showSceneRuleDrawer()).toBe(false);
    expect(sceneRuleService.validationStatus()['sr-e2e-1']?.state).toBe('pending');
    const swBefore = fixture.nativeElement.querySelector('#switch-sr-e2e-1') as HTMLInputElement;
    expect(swBefore.disabled).toBe(true);
    expect(swBefore.checked).toBe(false);

    // Llega ACK accepted por WS -> habilita switch
    sceneRuleService.handleWsSceneRuleStatus({ analytic_id: 'sr-e2e-1', result: 'accepted' });
    fixture.detectChanges();
    expect((fixture.nativeElement.querySelector('#switch-sr-e2e-1') as HTMLInputElement).disabled).toBe(false);

    // Activar -> no cambia optimísticamente hasta WS analytic_status
    component.toggleAnalyticStatus(createdAnalytic);
    fixture.detectChanges();
    expect(analyticServiceMock.updateAnalyticStatus).toHaveBeenCalledWith('sr-e2e-1', 'active');
    expect(analyticsSig()[0].status).toBe('inactive');

    // Llega WS analytic_status active
    analyticServiceMock.updateAnalyticStatusLocal('sr-e2e-1', 'active');
    sceneRuleService.clearStatusTogglePending('sr-e2e-1');
    fixture.detectChanges();
    expect(analyticsSig()[0].status).toBe('active');
    expect(sceneRuleService.pendingStatusToggleIds().has('sr-e2e-1')).toBe(false);
  });

  it('PRD §10.2: Cámara sin zona puerta -> aclaracion vacía -> botón cierra regla y abre el drawer dedicado de Zonas de Escena', () => {
    const camWithoutDoor: Camera = {
      ...cameraAcera,
      sceneZones: { version: 1, catalogo: 1, zonas: [cameraAcera.sceneZones!.zonas[0]] }
    };
    camerasSig.set([camWithoutDoor]);
    openDrawer(camWithoutDoor);
    component.openCreateSceneRule();
    fixture.detectChanges();

    sceneRuleRepoMock.compile.mockReturnValueOnce(
      of({
        estado: 'aclaracion',
        propuestas: [],
        pregunta: 'Dibuja en esta cámara una zona de tipo "puerta".',
        motivo: '',
        intentos: 1,
        duracion_s: 1,
        descartadas: [],
        errores: []
      })
    );

    const promptFlowEl = fixture.nativeElement.querySelector('app-scene-rule-params-form') as HTMLElement;
    const textarea = promptFlowEl.querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement;
    textarea.value = 'alguien se queda en la puerta';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (promptFlowEl.querySelector('.btn-compile-prompt') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(promptFlowEl.textContent).toContain('Dibuja en esta cámara una zona de tipo "puerta".');
    const ruleDrawerEl = fixture.nativeElement.querySelector('.analytic-sub-drawer') as HTMLElement;
    expect(ruleDrawerEl.textContent).not.toContain('Editar zonas');
    expect(ruleDrawerEl.textContent).not.toContain('Guardar zonas');

    const drawBtn = promptFlowEl.querySelector('.app-alert .btn-zones-redirect') as HTMLButtonElement;
    expect(drawBtn).not.toBeNull();
    expect(drawBtn.textContent).toContain('Ir a Zonas de Escena');
    drawBtn.click();
    fixture.detectChanges();

    expect(component.showSceneRuleDrawer()).toBe(false);
    expect(component.showSceneZonesDrawer()).toBe(true);
    expect(fixture.nativeElement.querySelector('app-analytic-canvas[data-mode="edit-zones"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('app-scene-zones-params-form')).not.toBeNull();
  });

  it('PRD §10.3: Host con COCO y encubiertos.pt -> aclaracion con 2 alternativas, cada una con perdida y modelo', () => {
    openDrawer();
    component.openCreateSceneRule();
    fixture.detectChanges();

    sceneRuleRepoMock.compile.mockReturnValueOnce(
      of({
        estado: 'aclaracion',
        propuestas: [
          {
            nombre: 'Persona en acera (sin capucha)',
            descripcion: 'Detecta personas con COCO',
            regla: { version: 1, modo: 'track' },
            tiempo_reactivacion_min: 5,
            supuestos: [],
            modelo: 'dependencias/weights/yolo26m.pt',
            perdida: 'No distingue si lleva capucha'
          },
          {
            nombre: 'Encubiertos en escena',
            descripcion: 'Detecta personas con capucha global',
            regla: { version: 1, modo: 'escena' },
            tiempo_reactivacion_min: 5,
            supuestos: [],
            modelo: 'dependencias/weights/encubiertos.pt',
            perdida: 'No acota específicamente a la acera'
          }
        ],
        pregunta: 'Ningún modelo detecta a la vez @persona y Capucha; elige una alternativa:',
        motivo: '',
        intentos: 1,
        duracion_s: 2,
        descartadas: [],
        errores: []
      })
    );

    const promptFlowEl = fixture.nativeElement.querySelector('app-scene-rule-params-form') as HTMLElement;
    const textarea = promptFlowEl.querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement;
    textarea.value = 'persona con capucha en la acera';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    (promptFlowEl.querySelector('.btn-compile-prompt') as HTMLButtonElement).click();
    fixture.detectChanges();

    const cards = promptFlowEl.querySelectorAll('.proposal-card');
    expect(cards.length).toBe(2);
    expect(cards[0].textContent).toContain('Qué se pierde');
    expect(cards[0].textContent).toContain('No distingue si lleva capucha');
    expect(cards[0].textContent).toContain('yolo26m.pt');
    expect(cards[1].textContent).toContain('No acota específicamente a la acera');
    expect(cards[1].textContent).toContain('encubiertos.pt');
  });

  it('PRD §10.4: Pelea muestra modelo_accion en solo lectura y en host sin acción muestra no_soportado con motivo', () => {
    openDrawer();
    component.openCreateSceneRule();
    fixture.detectChanges();

    const promptFlowEl = fixture.nativeElement.querySelector('app-scene-rule-params-form') as HTMLElement;
    const textarea = promptFlowEl.querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement;
    textarea.value = 'avísame si hay una pelea en la acera';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    // Con modelo de acción
    sceneRuleRepoMock.compile.mockReturnValueOnce(
      of({
        estado: 'ok',
        propuestas: [
          {
            nombre: 'Pelea en acera',
            descripcion: 'Detecta pelea con modelo de acción corporal',
            regla: { version: 1, modo: 'escena', accion: 'pelea' },
            tiempo_reactivacion_min: 5,
            supuestos: [],
            modelo: 'dependencias/weights/yolo26m.pt',
            modelo_accion: 'dependencias/weights/action/generic_stgcn_model.pth'
          }
        ],
        pregunta: '',
        motivo: '',
        intentos: 1,
        duracion_s: 2,
        descartadas: [],
        errores: []
      })
    );
    (promptFlowEl.querySelector('.btn-compile-prompt') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(promptFlowEl.textContent).toContain('generic_stgcn_model.pth');

    // Host sin modelos de acción -> no_soportado con motivo
    sceneRuleRepoMock.compile.mockReturnValueOnce(
      of({
        estado: 'no_soportado',
        propuestas: [],
        pregunta: '',
        motivo: 'Ningún modelo de acción del host reconoce Pelea.',
        intentos: 1,
        duracion_s: 1,
        descartadas: [],
        errores: []
      })
    );
    (promptFlowEl.querySelector('.btn-compile-prompt') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(promptFlowEl.textContent).toContain('Ningún modelo de acción del host reconoce Pelea.');
  });

  it('PRD §10.5: Flujo B plantilla merodeo en puerta -> from_template -> resolve_model preselecciona modelo -> crear sin prompt ni supuestos', () => {
    vi.useFakeTimers();
    openDrawer();
    component.openCreateSceneRule();
    fixture.detectChanges();

    sceneRuleRepoMock.fromTemplate.mockReturnValueOnce(
      of({
        regla: { version: 1, modo: 'track', plantilla: 'merodeo', zona: { tipo: 'puerta' } },
        nombre: 'Merodeo en puerta',
        descripcion: 'Persona permanece >25s en puerta',
        zonas_faltantes: []
      })
    );
    sceneRuleRepoMock.createSceneRule.mockReturnValueOnce(
      of({ analytic: { analytic_id: 'sr-tpl-1', analytic_status: 'inactive' }, zonas_faltantes: [] })
    );

    // Cambiar a Flujo B (pestaña Plantillas)
    const tabBtns = Array.from(fixture.nativeElement.querySelectorAll('.flow-mode-tab')) as HTMLButtonElement[];
    const noPromptBtn = tabBtns.find(b => b.textContent?.trim() === 'Plantillas')!;
    noPromptBtn.click();
    fixture.detectChanges();

    const catForm = fixture.nativeElement.querySelector('app-scene-rule-params-form') as HTMLElement;
    (catForm.querySelector('app-custom-select .custom-select-trigger') as HTMLButtonElement).click();
    fixture.detectChanges();
    (catForm.querySelector('app-custom-select .custom-select-menu .dropdown-item') as HTMLButtonElement).click();
    fixture.detectChanges();

    vi.advanceTimersByTime(400);
    fixture.detectChanges();

    expect(sceneRuleRepoMock.fromTemplate).toHaveBeenCalled();
    expect(sceneRuleRepoMock.resolveModel).toHaveBeenCalled();

    const saveBtn = fixture.nativeElement.querySelector('.analytic-sub-drawer .btn-header-save') as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
    saveBtn.click();
    fixture.detectChanges();

    const body = sceneRuleRepoMock.createSceneRule.mock.calls[0][0];
    expect(body.modelo).toBe('dependencias/weights/objetc_detection/yolo26m.pt');
    expect(body.prompt).toBeUndefined();
    expect(body.supuestos).toBeUndefined();
  });

  it('PRD §10.6: Renombrar zona Acera norte -> Vereda peatonal ejecuta PATCH scene_zones seguido de POST rename_zone y limpia zonas_faltantes', () => {
    openDrawer();

    const updatedMap = {
      ...cameraAcera.sceneZones!,
      zonas: [
        { ...cameraAcera.sceneZones!.zonas[0], nombre: 'Vereda peatonal' },
        cameraAcera.sceneZones!.zonas[1]
      ]
    };

    component.onSaveSceneZones({
      sceneZones: updatedMap,
      renames: [{ anterior: 'Acera norte', nuevo: 'Vereda peatonal' }]
    });

    expect(cameraServiceMock.saveSceneZones).toHaveBeenCalledWith(
      'cam-acc-1',
      updatedMap,
      [{ anterior: 'Acera norte', nuevo: 'Vereda peatonal' }],
      { propagateRenames: true }
    );
    expect(sceneRuleRepoMock.getCameraZonesStatus).toHaveBeenCalledWith('cam-acc-1');
  });

  it('PRD §10.7: Regla rechazada por host al recargar muestra motivo desde GET /errors y switch deshabilitado', () => {
    const rejectedRule: Analytic = {
      id: 'sr-rej-7',
      hostFingerprint: 'HOST-ACC-1',
      type: 'Regla de escena',
      status: 'inactive',
      targetCameraIds: ['cam-acc-1'],
      targetCameraNames: ['Vereda Principal'],
      detectionClasses: [],
      parameters: {
        nombre_regla: 'Regla fallida',
        Modelo: 'dependencias/weights/yolo26m.pt'
      },
      geometricObjects: {},
      acciones: {}
    };
    analyticsSig.set([rejectedRule]);
    sceneRuleRepoMock.getErrors.mockReturnValueOnce(
      of({
        'sr-rej-7': { analytic_id: 'sr-rej-7', detail: 'Host sin modelo compatible instalado' }
      })
    );

    openDrawer();

    expect(fixture.nativeElement.textContent).toContain('Host sin modelo compatible instalado');
    expect((fixture.nativeElement.querySelector('#switch-sr-rej-7') as HTMLInputElement).disabled).toBe(true);
  });

  it('PRD §10.8: Editar a mano regla creada desde prompt omite origen en PUT y muestra Editada a mano al recargar', () => {
    vi.useFakeTimers();
    const promptRule: Analytic = {
      id: 'sr-hand-8',
      hostFingerprint: 'HOST-ACC-1',
      type: 'Regla de escena',
      status: 'inactive',
      targetCameraIds: ['cam-acc-1'],
      targetCameraNames: ['Vereda Principal'],
      detectionClasses: [],
      parameters: {
        nombre_regla: 'Control acera',
        tiempo_reactivacion: 5,
        Modelo: 'dependencias/weights/objetc_detection/yolo26m.pt',
        regla: { version: 1, modo: 'escena', minimo: 3 },
        origen: { prompt: '3 personas en la acera', coincide_con_regla: true }
      },
      geometricObjects: {},
      acciones: {}
    };
    analyticsSig.set([promptRule]);

    openDrawer();
    component.onEditAnalyticClick(promptRule);
    fixture.detectChanges();

    vi.advanceTimersByTime(400);
    fixture.detectChanges();

    const saveBtn = fixture.nativeElement.querySelector('.analytic-sub-drawer .btn-header-save') as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
    saveBtn.click();
    fixture.detectChanges();

    const putPayload = analyticServiceMock.updateAnalytic.mock.calls[0][1];
    expect('origen' in putPayload.parameters).toBe(false);

    // Simular respuesta recargada del backend con coincide_con_regla: false
    analyticsSig.set([
      {
        ...promptRule,
        parameters: {
          ...promptRule.parameters,
          origen: { prompt: '3 personas en la acera', coincide_con_regla: false }
        }
      }
    ]);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Editada a mano');
  });
});
