import { SessionStore } from './session-store.service';
import { LoggerService } from './logger.service';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { defer, of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { WebsocketService } from './websocket.service';
import { WebsocketConnectionService } from './websocket-connection.service';
import { AuthService } from './auth.service';
import { MetadataService } from './metadata.service';
import { EventService } from './event.service';
import { CameraService } from './camera.service';
import { AnalyticService } from './analytic.service';
import { ScheduleService } from './schedule.service';
import { ListService } from './list.service';
import { UserService } from './user.service';
import { HostService } from './host.service';
import { PermissionsService } from './permissions.service';
import { SceneRuleService } from './scene-rule.service';
import { IMetadataRepository, MetadataSearchError } from '../domain/repositories/metadata.repository';
import { JUST_INDEXED_RETRY_MS } from '../domain/use-cases/get-metadata-by-id.use-case';
import { provideMetadataPorts } from '../../data/repositories/opensearch.repository';
import { IEventRepository } from '../domain/repositories/event.repository';
import { IUserRepository } from '../domain/repositories/user.repository';
import { IScheduleRepository } from '../domain/repositories/schedule.repository';
import { IListRepository } from '../domain/repositories/list.repository';
import { DashboardService } from './dashboard.service';
import { IDashboardRepository } from '../domain/repositories/dashboard.repository';
import { IReliabilityAlertRepository } from '../domain/repositories/reliability-alert.repository';

describe('WebsocketService Handlers', () => {
  let service: WebsocketService;
  
  // Spies / Mocks
  let authServiceSpy: any;
  let metadataServiceSpy: any;
  let eventServiceSpy: any;
  let cameraServiceSpy: any;
  let analyticServiceSpy: any;
  let scheduleServiceSpy: any;
  let listServiceSpy: any;
  let userServiceSpy: any;
  let hostServiceSpy: any;
  let dashboardServiceSpy: any;
  let permissionsServiceSpy: any;
  let sceneRuleServiceSpy: any;
  let metadataRepoSpy: any;
  let eventRepoSpy: any;
  let userRepoSpy: any;
  let scheduleRepoSpy: any;
  let listRepoSpy: any;
  let dashboardRepoSpy: any;
  let websocketConnectionServiceSpy: any;

  beforeEach(() => {
    vi.useFakeTimers();

    authServiceSpy = {
      currentUser: signal<any>({ id: 'u111', email: 'admin@test.com', roleId: 'role-old' }),
      logout: vi.fn().mockReturnValue(of(undefined))
    };

    metadataServiceSpy = {
      activeIndex: vi.fn().mockReturnValue('personas'),
      records: { update: vi.fn() },
      totalRecords: { update: vi.fn() },
      pageSize: vi.fn().mockReturnValue(24),
      markAsNew: vi.fn(),
      incrementIndexCount: vi.fn(),
      hasRecordId: vi.fn().mockReturnValue(false),
      filters: vi.fn().mockReturnValue({ imageSearchUrl: null, imageFile: null }),
      isViewActive: vi.fn().mockReturnValue(true),
      matchesActiveFilters: vi.fn().mockReturnValue(true),
      addNewRecord: vi.fn()
    };

    eventServiceSpy = {
      records: { update: vi.fn() },
      totalRecords: { update: vi.fn() },
      pageSize: vi.fn().mockReturnValue(24),
      markAsNew: vi.fn(),
      addNewEvent: vi.fn(),
      notifyPopup: vi.fn(),
      isViewActive: vi.fn().mockReturnValue(true)
    };

    cameraServiceSpy = {
      cameras: vi.fn().mockReturnValue([]),
      activeHostFingerprint: vi.fn().mockReturnValue('host-123'),
      getCamerasByHost: vi.fn().mockReturnValue(of([])),
      updateCameraStatusLocal: vi.fn(),
      updateCameraVisualizationLocal: vi.fn(),
      refreshCamera: vi.fn(),
      deleteCameraLocal: vi.fn(),
      isViewActive: vi.fn().mockReturnValue(true),
      markAsNew: vi.fn(),
      markAsUpdated: vi.fn(),
      markAsDeleting: vi.fn(),
      markAsStatusActive: vi.fn(),
      markAsStatusInactive: vi.fn(),
      migrateHostLocal: vi.fn()
    };

    analyticServiceSpy = {
      analytics: vi.fn().mockReturnValue([]),
      activeHostFingerprint: vi.fn().mockReturnValue('host-123'),
      getAnalyticsByHost: vi.fn().mockReturnValue(of([])),
      getCatalog: vi.fn().mockReturnValue(of([])),
      invalidateCatalog: vi.fn(),
      updateAnalyticStatusLocal: vi.fn(),
      deleteAnalyticLocal: vi.fn(),
      isViewActive: vi.fn().mockReturnValue(true),
      markAsNew: vi.fn(),
      markAsUpdated: vi.fn(),
      markAsDeleting: vi.fn(),
      markAsStatusActive: vi.fn(),
      markAsStatusInactive: vi.fn(),
      migrateHostLocal: vi.fn()
    };

    scheduleServiceSpy = {
      schedules: vi.fn().mockReturnValue([]),
      getAllSchedules: vi.fn().mockReturnValue(of([])),
      updateScheduleStatusLocal: vi.fn(),
      deleteScheduleLocal: vi.fn(),
      addOrUpdateScheduleLocal: vi.fn(),
      isViewActive: vi.fn().mockReturnValue(true),
      markAsNew: vi.fn(),
      markAsUpdated: vi.fn(),
      markAsDeleting: vi.fn(),
      markAsStatusActive: vi.fn(),
      markAsStatusInactive: vi.fn(),
      migrateHostLocal: vi.fn()
    };

    listServiceSpy = {
      lists: vi.fn().mockReturnValue([]),
      listDetails: vi.fn().mockReturnValue([]),
      activeListId: vi.fn().mockReturnValue('list-999'),
      loadLists: vi.fn().mockReturnValue(of([])),
      loadListDetails: vi.fn().mockReturnValue(of([])),
      deleteListLocal: vi.fn(),
      deleteSubjectLocal: vi.fn(),
      addOrUpdateListLocal: vi.fn(),
      addOrUpdateListDetailLocal: vi.fn(),
      isViewActive: vi.fn().mockReturnValue(true),
      markAsNew: vi.fn(),
      markAsUpdated: vi.fn(),
      markAsDeleting: vi.fn()
    };

    permissionsServiceSpy = {
      isViewActive: vi.fn().mockReturnValue(true),
      allRoles: { update: vi.fn() },
      newRoleIds: vi.fn().mockReturnValue(new Set()),
      updatedRoleIds: vi.fn().mockReturnValue(new Set()),
      deletingRoleIds: vi.fn().mockReturnValue(new Set()),
      markAsNewRole: vi.fn(),
      markAsUpdatedRole: vi.fn(),
      markAsDeletingRole: vi.fn(),
      deleteRoleLocal: vi.fn(),
      addOrUpdateRoleLocal: vi.fn(),
      getRoleById: vi.fn().mockReturnValue(of({ rol_id: 'role-new', nombre: 'NEW_ROLE', descripcion: 'test' })),
      loadAllRoles: vi.fn().mockReturnValue(of(undefined)),
      loadUserPermissions: vi.fn().mockReturnValue(of(undefined))
    };

    userServiceSpy = {
      isViewActive: vi.fn().mockReturnValue(true),
      users: { set: vi.fn(), update: vi.fn() },
      newRecordIds: vi.fn().mockReturnValue(new Set()),
      updatedRecordIds: vi.fn().mockReturnValue(new Set()),
      deletingRecordIds: vi.fn().mockReturnValue(new Set()),
      addUserLocal: vi.fn(),
      updateUserLocal: vi.fn(),
      deleteUserLocal: vi.fn(),
      markAsNew: vi.fn(),
      markAsUpdated: vi.fn(),
      markAsDeleting: vi.fn()
    };

    hostServiceSpy = {
      isViewActive: vi.fn().mockReturnValue(true),
      newHostIds: vi.fn().mockReturnValue(new Set()),
      updatedHostIds: vi.fn().mockReturnValue(new Set()),
      deletingHostIds: vi.fn().mockReturnValue(new Set()),
      migrateHostLocal: vi.fn(),
      deleteHostLocal: vi.fn(),
      markAsNewHost: vi.fn(),
      markAsUpdatedHost: vi.fn(),
      markAsDeletingHost: vi.fn(),
      updateHostMetrics: vi.fn(),
      loadReliabilityHosts: vi.fn().mockReturnValue(of([]))
    };

    dashboardServiceSpy = {
      dashboards: vi.fn().mockReturnValue([]),
      isViewActive: vi.fn().mockReturnValue(true),
      newRecordIds: vi.fn().mockReturnValue(new Set()),
      updatedRecordIds: vi.fn().mockReturnValue(new Set()),
      deletingRecordIds: vi.fn().mockReturnValue(new Set()),
      addOrUpdateDashboardLocal: vi.fn(),
      deleteDashboardLocal: vi.fn(),
      loadDashboards: vi.fn().mockReturnValue(of([])),
      markAsNew: vi.fn(),
      markAsUpdated: vi.fn(),
      markAsDeleting: vi.fn()
    };

    dashboardRepoSpy = {
      getById: vi.fn().mockReturnValue(of({ id: 'dash-1', nombre: 'Dashboard 1', url: 'http://test.com' })),
      getAll: vi.fn().mockReturnValue(of([]))
    };

    userRepoSpy = {
      getById: vi.fn().mockReturnValue(of({ id: 'u111', roleId: 'role-new' })),
      getAll: vi.fn().mockReturnValue(of([]))
    };

    scheduleRepoSpy = {
      getById: vi.fn().mockReturnValue(of({ id: 's111', name: 'Sched 1', hostFingerprint: 'h1' }))
    };

    listRepoSpy = {
      getListById: vi.fn().mockReturnValue(of({ list_id: 'l111', name: 'List 1' })),
      getListDetailById: vi.fn().mockReturnValue(of({ detail_id: 'd111', list_id: 'l111', nombre_asociado: 'Name' }))
    };

    metadataRepoSpy = {
      getById: vi.fn().mockReturnValue(of({ id: 'm123' }))
    };

    eventRepoSpy = {
      getById: vi.fn().mockReturnValue(of({ id: 'e456' }))
    };

    websocketConnectionServiceSpy = {
      messages$: new Subject<any>(),
      connected$: new Subject<void>(),
      send: vi.fn()
    };

    sceneRuleServiceSpy = {
      handleWsSceneRuleStatus: vi.fn(),
      clearStatusTogglePending: vi.fn(),
      clearAnalyticState: vi.fn()
    };

    TestBed.configureTestingModule({
      providers: [
        WebsocketService,
        { provide: WebsocketConnectionService, useValue: websocketConnectionServiceSpy },
        { provide: AuthService, useValue: authServiceSpy },
        { provide: MetadataService, useValue: metadataServiceSpy },
        { provide: EventService, useValue: eventServiceSpy },
        { provide: CameraService, useValue: cameraServiceSpy },
        { provide: AnalyticService, useValue: analyticServiceSpy },
        { provide: ScheduleService, useValue: scheduleServiceSpy },
        { provide: ListService, useValue: listServiceSpy },
        { provide: UserService, useValue: userServiceSpy },
        { provide: HostService, useValue: hostServiceSpy },
        { provide: DashboardService, useValue: dashboardServiceSpy },
        { provide: PermissionsService, useValue: permissionsServiceSpy },
        { provide: SceneRuleService, useValue: sceneRuleServiceSpy },
        { provide: IMetadataRepository, useValue: metadataRepoSpy },
        ...provideMetadataPorts(),
        { provide: IEventRepository, useValue: eventRepoSpy },
        { provide: IUserRepository, useValue: userRepoSpy },
        { provide: IScheduleRepository, useValue: scheduleRepoSpy },
        { provide: IListRepository, useValue: listRepoSpy },
        { provide: IDashboardRepository, useValue: dashboardRepoSpy },
        {
          provide: IReliabilityAlertRepository,
          useValue: {
            getAlerts: vi.fn().mockReturnValue(of([])),
            dismissAlert: vi.fn().mockReturnValue(of(undefined)),
            dismissAllAlerts: vi.fn().mockReturnValue(of(undefined)),
            retryCommand: vi.fn().mockReturnValue(of({}))
          }
        }
      ]
    });

    service = TestBed.inject(WebsocketService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should process "nuevo_metadato" and update local collections & sidebars if active', () => {
    const payload = {
      action: 'nuevo_metadato',
      body: { indice: 'personas', doc_id: 'm123' }
    };

    (service as any).handleMessage(payload);

    expect(metadataServiceSpy.incrementIndexCount).toHaveBeenCalledWith('personas');
    expect(metadataRepoSpy.getById).toHaveBeenCalledWith('personas', 'm123');
  });

  it('should discard "nuevo_metadato" whose indice is a physical index and warn once per value', () => {
    const warn = vi.spyOn(TestBed.inject(LoggerService), 'warn').mockImplementation(() => {});
    const payload = { action: 'nuevo_metadato', body: { indice: 'personas-000001', doc_id: 'm123' } };

    (service as any).handleMessage(payload);
    (service as any).handleMessage({ ...payload, body: { ...payload.body, doc_id: 'm124' } });

    expect(metadataServiceSpy.incrementIndexCount).not.toHaveBeenCalled();
    expect(metadataRepoSpy.getById).not.toHaveBeenCalled();
    const warnings = warn.mock.calls.filter(args => String(args[0]).includes('personas-000001'));
    expect(warnings.length).toBe(1);
  });

  it('should increment metadata count but NOT fetch details if index is inactive', () => {
    metadataServiceSpy.activeIndex.mockReturnValue('vehiculos');
    
    const payload = {
      action: 'nuevo_metadato',
      body: { indice: 'personas', doc_id: 'm123' }
    };

    (service as any).handleMessage(payload);

    expect(metadataServiceSpy.incrementIndexCount).toHaveBeenCalledWith('personas');
    expect(metadataRepoSpy.getById).not.toHaveBeenCalled();
  });

  it('should skip duplicate "nuevo_metadato" if doc_id is already loaded in the active index', () => {
    metadataServiceSpy.hasRecordId.mockReturnValue(true);

    (service as any).handleMessage({
      action: 'nuevo_metadato',
      body: { indice: 'personas', doc_id: 'm123' }
    });

    expect(metadataServiceSpy.incrementIndexCount).not.toHaveBeenCalled();
    expect(metadataRepoSpy.getById).not.toHaveBeenCalled();
  });

  it('should retry getById once after not_found on "nuevo_metadato" (OpenSearch refresh lag)', () => {
    metadataRepoSpy.getById
      .mockReturnValueOnce(throwError(() => new MetadataSearchError('not_found', 'not ready')))
      .mockReturnValueOnce(of({ id: 'm-retry', camara: 'Cam 1' }));

    (service as any).handleMessage({
      action: 'nuevo_metadato',
      body: { indice: 'personas', doc_id: 'm-retry' }
    });

    expect(metadataRepoSpy.getById).toHaveBeenCalledTimes(1);
    expect(metadataServiceSpy.addNewRecord).not.toHaveBeenCalled();

    vi.advanceTimersByTime(JUST_INDEXED_RETRY_MS);

    expect(metadataRepoSpy.getById).toHaveBeenCalledTimes(2);
    expect(metadataServiceSpy.addNewRecord).toHaveBeenCalledWith({ id: 'm-retry', camara: 'Cam 1' });
  });

  it('should process "nuevo_evento" and request detailed event from repository', () => {
    const payload = {
      action: 'nuevo_evento',
      body: { doc_id: 'e456' }
    };

    (service as any).handleMessage(payload);

    expect(eventRepoSpy.getById).toHaveBeenCalledWith('e456');
  });

  describe('ventana emergente de "nuevo_evento"', () => {
    const event = { id: 'e456', analitica: 'Cruce de Linea', idCamara: 'cam-1', nombreCamara: 'Entrada' };
    const analytic = (tipo: string) => ({
      id: 'a-1',
      type: 'Cruce de Linea',
      status: 'active',
      targetCameraIds: ['cam-1'],
      targetCameraNames: ['Entrada'],
      acciones: { '0': { tipo, accion: {} } }
    });
    let reads: number;

    beforeEach(() => {
      reads = 0;
      eventRepoSpy.getById.mockReturnValue(defer(() => { reads++; return of(event); }));
    });

    const receive = () => (service as any).handleMessage({ action: 'nuevo_evento', body: { doc_id: 'e456' } });

    it('avisa en cualquier vista y lee el evento una sola vez', () => {
      analyticServiceSpy.getCatalog.mockReturnValue(of([analytic('Ventana emergente-00')]));

      receive();
      expect(eventServiceSpy.notifyPopup).toHaveBeenCalledExactlyOnceWith(event);
      expect(eventServiceSpy.addNewEvent).toHaveBeenCalledWith(event);
      expect(reads).toBe(1);

      eventServiceSpy.isViewActive.mockReturnValue(false);
      receive();
      expect(eventServiceSpy.notifyPopup).toHaveBeenCalledTimes(2);
      expect(eventServiceSpy.addNewEvent).toHaveBeenCalledTimes(1);
    });

    it('sin analíticas con la acción no avisa ni lee el evento', () => {
      eventServiceSpy.isViewActive.mockReturnValue(false);
      analyticServiceSpy.getCatalog.mockReturnValue(of([analytic('Grabar video-00')]));

      receive();

      expect(eventServiceSpy.notifyPopup).not.toHaveBeenCalled();
      expect(reads).toBe(0);
    });

    it('renueva el catálogo al cambiar una analítica y al reconectar', () => {
      (service as any).handleMessage({ action: 'analytic_updated', body: { analytic_id: 'a-1' } });
      expect(analyticServiceSpy.invalidateCatalog).toHaveBeenCalledTimes(1);

      websocketConnectionServiceSpy.connected$.next();
      expect(analyticServiceSpy.invalidateCatalog).toHaveBeenCalledTimes(2);
    });
  });

  it('should process "camera_created" and "camera_updated" by triggering a list refresh if active', () => {
    const payload = {
      action: 'camera_created',
      body: { camera_id: 'cam-xyz' }
    };

    (service as any).handleMessage(payload);

    expect(cameraServiceSpy.activeHostFingerprint).toHaveBeenCalled();
    expect(cameraServiceSpy.getCamerasByHost).toHaveBeenCalledWith('host-123');
  });

  it('should ignore "camera_created" if camera view is inactive', () => {
    cameraServiceSpy.isViewActive.mockReturnValue(false);

    const payload = {
      action: 'camera_created',
      body: { camera_id: 'cam-xyz' }
    };

    (service as any).handleMessage(payload);

    expect(cameraServiceSpy.getCamerasByHost).not.toHaveBeenCalled();
    expect(cameraServiceSpy.markAsNew).not.toHaveBeenCalled();
  });

  it('should process "camera_deleted" strictly in memory with zero network requests if active', () => {
    const payload = {
      action: 'camera_deleted',
      body: { camera_id: 'cam-xyz' }
    };

    (service as any).handleMessage(payload);

    expect(cameraServiceSpy.markAsDeleting).toHaveBeenCalledWith('cam-xyz');
    
    // Fast-forward timers
    vi.runAllTimers();
    expect(cameraServiceSpy.deleteCameraLocal).toHaveBeenCalledWith('cam-xyz');
    expect(cameraServiceSpy.getCamerasByHost).not.toHaveBeenCalled();
  });

  it('should ignore "camera_deleted" if view is inactive', () => {
    cameraServiceSpy.isViewActive.mockReturnValue(false);

    const payload = {
      action: 'camera_deleted',
      body: { camera_id: 'cam-xyz' }
    };

    (service as any).handleMessage(payload);

    expect(cameraServiceSpy.markAsDeleting).not.toHaveBeenCalled();
    expect(cameraServiceSpy.deleteCameraLocal).toHaveBeenCalledWith('cam-xyz');
  });

  it('should process "camera_status" and trigger status update & change flash if active', () => {
    const payload = {
      action: 'camera_status',
      body: { camera_id: 'cam-xyz', estado: 'online' }
    };

    (service as any).handleMessage(payload);

    expect(cameraServiceSpy.updateCameraStatusLocal).toHaveBeenCalledWith('cam-xyz', 'online');
    expect(cameraServiceSpy.markAsStatusActive).toHaveBeenCalledWith('cam-xyz');
    expect(cameraServiceSpy.getCamerasByHost).not.toHaveBeenCalled();
  });

  it('should process "camera_visualization_updated" and patch local visualization state', () => {
    const payload = {
      action: 'camera_visualization_updated',
      body: {
        camera_id: 'cam-xyz',
        visualizacion: { detecciones: true, configuracion: true, escalados: false }
      }
    };

    (service as any).handleMessage(payload);

    expect(cameraServiceSpy.updateCameraVisualizationLocal).toHaveBeenCalledWith('cam-xyz', {
      detecciones: true,
      configuracion: true,
      escalados: false,
      mapa_calor: false
    });
  });

  it('should process "analytic_created" and "analytic_updated" by triggering a list refresh if active', () => {
    const payload = {
      action: 'analytic_updated',
      body: { analytic_id: 'an-789' }
    };

    (service as any).handleMessage(payload);

    expect(analyticServiceSpy.activeHostFingerprint).toHaveBeenCalled();
    expect(analyticServiceSpy.getAnalyticsByHost).toHaveBeenCalledWith('host-123');
  });

  it('should ignore "analytic_updated" if analytic view is inactive', () => {
    analyticServiceSpy.isViewActive.mockReturnValue(false);

    const payload = {
      action: 'analytic_updated',
      body: { analytic_id: 'an-789' }
    };

    (service as any).handleMessage(payload);

    expect(analyticServiceSpy.getAnalyticsByHost).not.toHaveBeenCalled();
    expect(analyticServiceSpy.markAsUpdated).not.toHaveBeenCalled();
  });

  it('should process "analytic_deleted" strictly in memory with zero network requests if active', () => {
    const payload = {
      action: 'analytic_deleted',
      body: { analytic_id: 'an-789' }
    };

    (service as any).handleMessage(payload);

    expect(analyticServiceSpy.markAsDeleting).toHaveBeenCalledWith('an-789');
    
    vi.runAllTimers();
    expect(analyticServiceSpy.deleteAnalyticLocal).toHaveBeenCalledWith('an-789');
    expect(analyticServiceSpy.getAnalyticsByHost).not.toHaveBeenCalled();
  });

  it('should process "analytic_status" and flash status update if active', () => {
    const payload = {
      action: 'analytic_status',
      body: { analytic_id: 'an-789', status: 'active' }
    };

    (service as any).handleMessage(payload);

    expect(analyticServiceSpy.updateAnalyticStatusLocal).toHaveBeenCalledWith('an-789', 'active');
    expect(analyticServiceSpy.markAsStatusActive).toHaveBeenCalledWith('an-789');
  });

  it('should process "schedule_created" and "schedule_updated" by fetching individual schedule if active', () => {
    const payload = {
      action: 'schedule_created',
      body: { schedule_id: 'sch-555' }
    };

    const mockSchedule = { id: 'sch-555', name: 'New Sched', hostFingerprint: 'host-123' };
    scheduleRepoSpy.getById.mockReturnValue(of(mockSchedule));

    (service as any).handleMessage(payload);

    expect(scheduleRepoSpy.getById).toHaveBeenCalledWith('sch-555');
    expect(scheduleServiceSpy.addOrUpdateScheduleLocal).toHaveBeenCalledWith(mockSchedule);
    expect(scheduleServiceSpy.markAsNew).toHaveBeenCalledWith('sch-555');
  });

  it('should ignore visual updates of "schedule_created" if schedule view is inactive', () => {
    scheduleServiceSpy.isViewActive.mockReturnValue(false);

    const payload = {
      action: 'schedule_created',
      body: { schedule_id: 'sch-555' }
    };

    const mockSchedule = { id: 'sch-555', name: 'New Sched', hostFingerprint: 'host-123' };
    scheduleRepoSpy.getById.mockReturnValue(of(mockSchedule));

    (service as any).handleMessage(payload);

    expect(scheduleRepoSpy.getById).toHaveBeenCalledWith('sch-555');
    expect(scheduleServiceSpy.addOrUpdateScheduleLocal).toHaveBeenCalledWith(mockSchedule);
    expect(scheduleServiceSpy.markAsNew).not.toHaveBeenCalled();
  });

  it('should process "schedule_deleted" strictly in memory with zero network requests if active', () => {
    const payload = {
      action: 'schedule_deleted',
      body: { schedule_id: 'sch-555' }
    };

    (service as any).handleMessage(payload);

    expect(scheduleServiceSpy.markAsDeleting).toHaveBeenCalledWith('sch-555');
    
    vi.runAllTimers();
    expect(scheduleServiceSpy.deleteScheduleLocal).toHaveBeenCalledWith('sch-555');
  });

  it('should process "schedule_status" and flash update if active', () => {
    const payload = {
      action: 'schedule_status',
      body: { schedule_id: 'sch-555', status: 'activo' }
    };

    (service as any).handleMessage(payload);

    expect(scheduleServiceSpy.updateScheduleStatusLocal).toHaveBeenCalledWith('sch-555', 'activo');
    expect(scheduleServiceSpy.markAsStatusActive).toHaveBeenCalledWith('sch-555');
  });

  it('should process "list_created" and "list_updated" by fetching individual list if active', () => {
    const payload = {
      action: 'list_created',
      body: { list_id: 'lst-111' }
    };

    const mockList = { list_id: 'lst-111', name: 'New List' };
    listRepoSpy.getListById.mockReturnValue(of(mockList));

    (service as any).handleMessage(payload);

    expect(listRepoSpy.getListById).toHaveBeenCalledWith('lst-111');
    expect(listServiceSpy.addOrUpdateListLocal).toHaveBeenCalledWith(mockList);
    expect(listServiceSpy.markAsNew).toHaveBeenCalledWith('lst-111');
  });

  it('should ignore visual updates of "list_created" if list view is inactive', () => {
    listServiceSpy.isViewActive.mockReturnValue(false);

    const payload = {
      action: 'list_created',
      body: { list_id: 'lst-111' }
    };

    (service as any).handleMessage(payload);

    expect(listRepoSpy.getListById).not.toHaveBeenCalled();
    expect(listServiceSpy.addOrUpdateListLocal).not.toHaveBeenCalled();
    expect(listServiceSpy.markAsNew).not.toHaveBeenCalled();
  });

  it('should process "list_deleted" strictly in memory with zero network requests if active', () => {
    const payload = {
      action: 'list_deleted',
      body: { list_id: 'lst-111' }
    };

    (service as any).handleMessage(payload);

    expect(listServiceSpy.markAsDeleting).toHaveBeenCalledWith('lst-111');
    
    vi.runAllTimers();
    expect(listServiceSpy.deleteListLocal).toHaveBeenCalledWith('lst-111');
  });
  it('should process "list_detail_created" / "list_detail_updated" by fetching individual detail and syncing active list detail state', () => {
    const payload = {
      action: 'list_detail_created',
      body: { detail_id: 'det-222' }
    };

    const mockDetail = { detail_id: 'det-222', list_id: 'list-999', nombre_asociado: 'Test' };
    listRepoSpy.getListDetailById.mockReturnValue(of(mockDetail));

    (service as any).handleMessage(payload);

    expect(listRepoSpy.getListDetailById).toHaveBeenCalledWith('det-222');
    expect(listServiceSpy.addOrUpdateListDetailLocal).toHaveBeenCalledWith(mockDetail);
    expect(listServiceSpy.markAsNew).toHaveBeenCalledWith('det-222');
  });

  it('should ignore visual updates of "list_detail_created" if view is inactive', () => {
    listServiceSpy.isViewActive.mockReturnValue(false);

    const payload = {
      action: 'list_detail_created',
      body: { detail_id: 'det-222' }
    };

    (service as any).handleMessage(payload);

    expect(listRepoSpy.getListDetailById).not.toHaveBeenCalled();
    expect(listServiceSpy.addOrUpdateListDetailLocal).not.toHaveBeenCalled();
    expect(listServiceSpy.markAsNew).not.toHaveBeenCalled();
  });

  it('should process "list_detail_deleted" strictly in memory with zero network requests if active', () => {
    const payload = {
      action: 'list_detail_deleted',
      body: { detail_id: 'det-222' }
    };

    (service as any).handleMessage(payload);

    expect(listServiceSpy.markAsDeleting).toHaveBeenCalledWith('det-222');
    
    vi.runAllTimers();
    expect(listServiceSpy.deleteSubjectLocal).toHaveBeenCalledWith('det-222');
  });

  it('should ignore "nuevo_metadato" document fetch if an image search is active', () => {
    metadataServiceSpy.activeIndex.mockReturnValue('personas');
    metadataServiceSpy.filters.mockReturnValue({ imageSearchUrl: 'some-image-url', imageFile: null });
    
    const payload = {
      action: 'nuevo_metadato',
      body: { indice: 'personas', doc_id: 'm123' }
    };

    (service as any).handleMessage(payload);

    expect(metadataServiceSpy.incrementIndexCount).toHaveBeenCalledWith('personas');
    expect(metadataRepoSpy.getById).not.toHaveBeenCalled();
  });

  it('should process "user_updated" and sync permissions if user matches', () => {
    const sessionStore = TestBed.inject(SessionStore);
    sessionStore.start('token', { id: 'u111', email: 'admin@test.com', roleId: 'role-old' } as any);
    const mockUpdatedUser = {
      id: 'u111',
      email: 'admin@test.com',
      name: 'Admin Nuevo',
      firstName: 'Admin',
      lastName: 'Nuevo',
      roleId: 'role-new'
    };
    userRepoSpy.getAll.mockReturnValue(of([mockUpdatedUser]));

    const payload = {
      action: 'user_updated',
      body: { user_id: 'u111' }
    };

    (service as any).handleMessage(payload);

    expect(userRepoSpy.getAll).toHaveBeenCalled();
    expect(userServiceSpy.users.set).toHaveBeenCalledWith([mockUpdatedUser]);
    expect(userServiceSpy.markAsUpdated).toHaveBeenCalledWith('u111');
    expect(sessionStore.user()?.firstName).toBe('Admin');
    expect(sessionStore.user()?.lastName).toBe('Nuevo');
    expect(permissionsServiceSpy.loadUserPermissions).toHaveBeenCalledWith('role-new');
  });

  it('should process "role_updated" and sync permissions if role matches', () => {
    TestBed.inject(SessionStore).start('token', { id: 'u111', email: 'admin@test.com', roleId: 'role-match' } as any);

    const payload = {
      action: 'role_updated',
      body: { rol_id: 'role-match' }
    };

    (service as any).handleMessage(payload);

    expect(permissionsServiceSpy.loadAllRoles).toHaveBeenCalled();
    expect(permissionsServiceSpy.markAsUpdatedRole).toHaveBeenCalledWith('role-match');
    expect(permissionsServiceSpy.loadUserPermissions).toHaveBeenCalledWith('role-match');
  });

  it('should process "user_created" in real time without lists refreshes', () => {
    const mockCreatedUser = { id: 'u222', roleId: 'role-x' };
    userRepoSpy.getAll.mockReturnValue(of([mockCreatedUser]));

    const payload = {
      action: 'user_created',
      body: { user_id: 'u222' }
    };

    (service as any).handleMessage(payload);

    expect(userRepoSpy.getAll).toHaveBeenCalled();
    expect(userServiceSpy.users.set).toHaveBeenCalledWith([mockCreatedUser]);
    expect(userServiceSpy.markAsNew).toHaveBeenCalledWith('u222');
  });

  it('should process "role_created" and add to roles list in memory', () => {
    permissionsServiceSpy.isViewActive.mockReturnValue(true);

    const payload = {
      action: 'role_created',
      body: { rol_id: 'r555' }
    };

    (service as any).handleMessage(payload);

    expect(permissionsServiceSpy.loadAllRoles).toHaveBeenCalled();
    expect(permissionsServiceSpy.markAsNewRole).toHaveBeenCalledWith('r555');
  });

  it('should process "host_migrated" instantly in memory if active view fingerprint is not source host', () => {
    cameraServiceSpy.activeHostFingerprint.mockReturnValue('other-host');
    const payload = {
      action: 'host_migrated',
      body: { old_fingerprint: 'fp-old', new_fingerprint: 'fp-new' }
    };

    (service as any).handleMessage(payload);

    expect(hostServiceSpy.migrateHostLocal).toHaveBeenCalledWith('fp-old', 'fp-new');
    expect(cameraServiceSpy.migrateHostLocal).toHaveBeenCalledWith('fp-old', 'fp-new');
    expect(analyticServiceSpy.migrateHostLocal).toHaveBeenCalledWith('fp-old', 'fp-new');
    expect(scheduleServiceSpy.migrateHostLocal).toHaveBeenCalledWith('fp-old', 'fp-new');
    expect(hostServiceSpy.markAsUpdatedHost).toHaveBeenCalledWith('fp-new');
  });

  it('should delay local "host_migrated" migration if active view fingerprint is source host to allow exit animation', () => {
    cameraServiceSpy.activeHostFingerprint.mockReturnValue('fp-old');
    cameraServiceSpy.cameras.mockReturnValue([{ id: 'c1', hostFingerprint: 'fp-old' }]);
    analyticServiceSpy.analytics.mockReturnValue([{ id: 'a1', hostFingerprint: 'fp-old' }]);

    const payload = {
      action: 'host_migrated',
      body: { old_fingerprint: 'fp-old', new_fingerprint: 'fp-new' }
    };

    (service as any).handleMessage(payload);

    // Should mark as deleting first
    expect(cameraServiceSpy.markAsDeleting).toHaveBeenCalledWith('c1');
    expect(analyticServiceSpy.markAsDeleting).toHaveBeenCalledWith('a1');

    // Should NOT have run migration methods yet
    expect(hostServiceSpy.migrateHostLocal).not.toHaveBeenCalled();

    // Fast-forward timers
    vi.runAllTimers();

    // Now should run migration methods
    expect(hostServiceSpy.migrateHostLocal).toHaveBeenCalledWith('fp-old', 'fp-new');
    expect(cameraServiceSpy.migrateHostLocal).toHaveBeenCalledWith('fp-old', 'fp-new');
    expect(analyticServiceSpy.migrateHostLocal).toHaveBeenCalledWith('fp-old', 'fp-new');
    expect(scheduleServiceSpy.migrateHostLocal).toHaveBeenCalledWith('fp-old', 'fp-new');
    expect(hostServiceSpy.markAsUpdatedHost).toHaveBeenCalledWith('fp-new');
  });

  it('should trigger animated refresh of destination host elements on "host_migrated" if destination host is active', () => {
    cameraServiceSpy.activeHostFingerprint.mockReturnValue('fp-new');

    const payload = {
      action: 'host_migrated',
      body: { old_fingerprint: 'fp-old', new_fingerprint: 'fp-new' }
    };

    (service as any).handleMessage(payload);

    expect(cameraServiceSpy.getCamerasByHost).toHaveBeenCalledWith('fp-new', true);
    expect(analyticServiceSpy.getAnalyticsByHost).toHaveBeenCalledWith('fp-new', true);
    expect(scheduleServiceSpy.getAllSchedules).toHaveBeenCalled();
  });

  it('should process "host_deleted" using transitions in memory', () => {
    const payload = {
      action: 'host_deleted',
      body: { fingerprint: 'fp-del' }
    };

    (service as any).handleMessage(payload);

    expect(hostServiceSpy.markAsDeletingHost).toHaveBeenCalledWith('fp-del');
    vi.runAllTimers();
    expect(hostServiceSpy.deleteHostLocal).toHaveBeenCalledWith('fp-del');
  });

  it('should handle "dashboard_created" and mark it as new', () => {
    dashboardServiceSpy.dashboards.mockReturnValue([]);
    const payload = {
      action: 'dashboard_created',
      body: { dashboard_id: 'dash-new-123' }
    };

    (service as any).handleMessage(payload);

    expect(dashboardRepoSpy.getById).toHaveBeenCalledWith('dash-new-123');
    expect(dashboardServiceSpy.addOrUpdateDashboardLocal).toHaveBeenCalled();
    expect(dashboardServiceSpy.markAsNew).toHaveBeenCalledWith('dash-new-123');
  });

  it('should handle "dashboard_updated" and mark it as updated', () => {
    dashboardServiceSpy.dashboards.mockReturnValue([{ id: 'dash-upd-456' }]);
    const payload = {
      action: 'dashboard_updated',
      body: { dashboard_id: 'dash-upd-456' }
    };

    (service as any).handleMessage(payload);

    expect(dashboardRepoSpy.getById).toHaveBeenCalledWith('dash-upd-456');
    expect(dashboardServiceSpy.addOrUpdateDashboardLocal).toHaveBeenCalled();
    expect(dashboardServiceSpy.markAsUpdated).toHaveBeenCalledWith('dash-upd-456');
  });

  it('should handle "dashboard_deleted" and delete local item after delay', () => {
    const payload = {
      action: 'dashboard_deleted',
      body: { dashboard_id: 'dash-del-789' }
    };

    (service as any).handleMessage(payload);

    expect(dashboardServiceSpy.markAsDeleting).toHaveBeenCalledWith('dash-del-789');
    vi.runAllTimers();
    expect(dashboardServiceSpy.deleteDashboardLocal).toHaveBeenCalledWith('dash-del-789');
  });

  it('should delegate "scene_rule_status" accepted with host_outdated to SceneRuleService', () => {
    const payload = {
      action: 'scene_rule_status',
      body: {
        analytic_id: 'sr-1',
        result: 'accepted',
        host_outdated: true,
        analytic_status: 'inactive'
      }
    };

    (service as any).handleMessage(payload);

    expect(sceneRuleServiceSpy.handleWsSceneRuleStatus).toHaveBeenCalledWith({
      analytic_id: 'sr-1',
      result: 'accepted',
      host_outdated: true,
      analytic_status: 'inactive'
    });
    expect(analyticServiceSpy.updateAnalyticStatusLocal).toHaveBeenCalledWith('sr-1', 'inactive');
  });

  it('should delegate "scene_rule_status" failed and sync analytic_status locally', () => {
    const payload = {
      action: 'scene_rule_status',
      body: {
        analytic_id: 'sr-2',
        result: 'failed',
        detail: 'La cámara no tiene zona tipo=puerta',
        analytic_status: 'inactive'
      }
    };

    (service as any).handleMessage(payload);

    expect(sceneRuleServiceSpy.handleWsSceneRuleStatus).toHaveBeenCalledWith({
      analytic_id: 'sr-2',
      result: 'failed',
      detail: 'La cámara no tiene zona tipo=puerta',
      analytic_status: 'inactive'
    });
    expect(analyticServiceSpy.updateAnalyticStatusLocal).toHaveBeenCalledWith('sr-2', 'inactive');
  });

  it('should delegate "scene_rule_status" with origen="zonas" without overwriting analytic status', () => {
    const payload = {
      action: 'scene_rule_status',
      body: {
        analytic_id: 'sr-3',
        origen: 'zonas',
        camera_id: 'cam-1',
        zonas_faltantes: ['nombre=Acera norte']
      }
    };

    (service as any).handleMessage(payload);

    expect(sceneRuleServiceSpy.handleWsSceneRuleStatus).toHaveBeenCalledWith(payload.body);
    expect(analyticServiceSpy.updateAnalyticStatusLocal).not.toHaveBeenCalled();
  });

  it('should notify SceneRuleService on "analytic_status" and "analytic_deleted"', () => {
    (service as any).handleMessage({
      action: 'analytic_status',
      body: { analytic_id: 'sr-4', status: 'active' }
    });
    expect(analyticServiceSpy.updateAnalyticStatusLocal).toHaveBeenCalledWith('sr-4', 'active');
    expect(sceneRuleServiceSpy.clearStatusTogglePending).toHaveBeenCalledWith('sr-4');

    (service as any).handleMessage({
      action: 'analytic_deleted',
      body: { analytic_id: 'sr-4' }
    });
    expect(sceneRuleServiceSpy.clearAnalyticState).toHaveBeenCalledWith('sr-4');
  });

  it('should throttle loadReliabilityHosts calls on bursty "metrics" messages', () => {
    const payload = { action: 'metrics', body: { fingerprint_host: 'fp-1', cpu: 10 } };

    (service as any).handleMessage(payload);
    (service as any).handleMessage(payload);
    (service as any).handleMessage(payload);

    expect(hostServiceSpy.updateHostMetrics).toHaveBeenCalledTimes(3);
    expect(hostServiceSpy.loadReliabilityHosts).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(10_000);
    expect(hostServiceSpy.loadReliabilityHosts).toHaveBeenCalledTimes(2);
  });

  it('should send webrtc_start with request_id and reference-count webrtc_stop across multiple consumers', () => {
    const req1 = service.sendWebRtcStart('cam-1', 'fp-1');
    const req2 = service.sendWebRtcStart('cam-1', { incrementRef: false });

    expect(req1).toBeTruthy();
    expect(req2).toBeTruthy();
    expect(req2).not.toBe(req1);
    expect(websocketConnectionServiceSpy.send).toHaveBeenCalledTimes(2);
    expect(websocketConnectionServiceSpy.send).toHaveBeenNthCalledWith(1, {
      action: 'webrtc_start',
      body: { camera_id: 'cam-1', request_id: req1 }
    });
    expect(websocketConnectionServiceSpy.send).toHaveBeenNthCalledWith(2, {
      action: 'webrtc_start',
      body: { camera_id: 'cam-1', request_id: req2 }
    });
    expect(service.isWebRtcActive('cam-1')).toBe(true);

    // Segundo consumidor incrementa refCount
    service.sendWebRtcStart('cam-1', { incrementRef: true });
    expect(websocketConnectionServiceSpy.send).toHaveBeenCalledTimes(3);

    // Al salir el primer consumidor no emite webrtc_stop todavía
    service.sendWebRtcStop('cam-1', 'fp-1');
    expect(websocketConnectionServiceSpy.send).toHaveBeenCalledTimes(3);
    expect(service.isWebRtcActive('cam-1')).toBe(true);

    // Al salir el último consumidor sí emite webrtc_stop sin fingerprint_host
    service.sendWebRtcStop('cam-1', 'fp-1');
    expect(websocketConnectionServiceSpy.send).toHaveBeenCalledTimes(4);
    expect(websocketConnectionServiceSpy.send).toHaveBeenLastCalledWith({
      action: 'webrtc_stop',
      body: { camera_id: 'cam-1' }
    });
    expect(service.isWebRtcActive('cam-1')).toBe(false);
  });

  it('should emit normalized webrtcResult$ events including request_id null reconnect broadcasts', () => {
    const received: any[] = [];
    const sub = service.webrtcResult$.subscribe(r => received.push(r));

    websocketConnectionServiceSpy.messages$.next({
      action: 'webrtc_result',
      body: {
        camera_id: 'cam-1',
        request_id: 'rtc-1',
        user_id: '42',
        ok: true,
        codigo: 'conectado',
        fingerprint_host: 'HOST-1'
      }
    });

    websocketConnectionServiceSpy.messages$.next({
      action: 'webrtc_result',
      body: {
        camera_id: 'cam-1',
        request_id: null,
        ok: false,
        codigo: 'tiempo_agotado',
        error: 'Timeout ffmpeg',
        fingerprint_host: 'HOST-1'
      }
    });

    expect(received).toEqual([
      {
        camera_id: 'cam-1',
        request_id: 'rtc-1',
        user_id: '42',
        ok: true,
        codigo: 'conectado',
        error: undefined,
        fingerprint_host: 'HOST-1'
      },
      {
        camera_id: 'cam-1',
        request_id: null,
        user_id: undefined,
        ok: false,
        codigo: 'tiempo_agotado',
        error: 'Timeout ffmpeg',
        fingerprint_host: 'HOST-1'
      }
    ]);

    sub.unsubscribe();
  });

  it('should send ptz_move, ptz_stop and ptz_goto_preset with clamped values and emit ptz_result', () => {
    const receivedResults: any[] = [];
    const sub = service.ptzResult$.subscribe(r => receivedResults.push(r));

    service.sendPtzMove('cam-ptz-1', { pan: 1.8, tilt: -0.6, zoom: Number.NaN }, { modo: 'continuo', requestId: 'req-move-1' });
    expect(websocketConnectionServiceSpy.send).toHaveBeenCalledWith({
      action: 'ptz_move',
      body: {
        camera_id: 'cam-ptz-1',
        pan: 1,
        tilt: -0.6,
        zoom: 0,
        modo: 'continuo',
        request_id: 'req-move-1'
      }
    });

    service.sendPtzStop('cam-ptz-1', 'req-stop-1');
    expect(websocketConnectionServiceSpy.send).toHaveBeenLastCalledWith({
      action: 'ptz_stop',
      body: {
        camera_id: 'cam-ptz-1',
        request_id: 'req-stop-1'
      }
    });

    service.sendPtzGotoPreset('cam-ptz-1', '2', 'req-preset-1');
    expect(websocketConnectionServiceSpy.send).toHaveBeenLastCalledWith({
      action: 'ptz_goto_preset',
      body: {
        camera_id: 'cam-ptz-1',
        preset_token: '2',
        request_id: 'req-preset-1'
      }
    });

    (service as any).handleMessage({
      action: 'ptz_result',
      body: {
        camera_id: 'cam-ptz-1',
        comando: 'ptz_move',
        ok: false,
        codigo: 'host_desconectado',
        error: 'El host de la cámara no está conectado',
        request_id: 'req-move-1',
        user_id: '42',
        fingerprint_host: 'HOST-ABC'
      }
    });

    expect(receivedResults).toEqual([
      {
        camera_id: 'cam-ptz-1',
        comando: 'ptz_move',
        ok: false,
        codigo: 'host_desconectado',
        error: 'El host de la cámara no está conectado',
        request_id: 'req-move-1',
        user_id: '42',
        fingerprint_host: 'HOST-ABC'
      }
    ]);

    sub.unsubscribe();
  });

  it('should re-emit webrtc_start with a fresh request_id on socket open/reconnect only for streams still active', () => {
    websocketConnectionServiceSpy.send.mockReturnValueOnce(false).mockReturnValue(true);

    const firstReq = service.sendWebRtcStart('cam-reconnect-1', 'fp-99');
    expect(websocketConnectionServiceSpy.send).toHaveBeenCalledTimes(1);

    // Al abrirse/reconectarse el WebSocket vuelve a emitir webrtc_start con un nuevo request_id
    websocketConnectionServiceSpy.connected$.next();
    expect(websocketConnectionServiceSpy.send).toHaveBeenCalledTimes(2);
    const lastCall = websocketConnectionServiceSpy.send.mock.lastCall?.[0];
    expect(lastCall.action).toBe('webrtc_start');
    expect(lastCall.body.camera_id).toBe('cam-reconnect-1');
    expect(lastCall.body.request_id).toBeTruthy();
    expect(lastCall.body.request_id).not.toBe(firstReq);

    // Tras detenerla, una nueva reconexión ya no vuelve a emitir webrtc_start
    service.sendWebRtcStop('cam-reconnect-1', 'fp-99');
    expect(websocketConnectionServiceSpy.send).toHaveBeenCalledTimes(3);

    websocketConnectionServiceSpy.connected$.next();
    expect(websocketConnectionServiceSpy.send).toHaveBeenCalledTimes(3);
  });
});
