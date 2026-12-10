import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CameraDetailDrawerService } from '../../../core/services/camera-detail-drawer.service';
import { provideRouter, ActivatedRoute, Router } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Camaras } from './camaras';
import { CameraService } from '../../../core/services/camera.service';
import { ScheduleService } from '../../../core/services/schedule.service';
import { AnalyticService } from '../../../core/services/analytic.service';
import { HostService } from '../../../core/services/host.service';
import { Schedule } from '../../../core/domain/entities/schedule.models';
import { Analytic } from '../../../core/domain/entities/analytic.models';
import { Camera, CameraMapper } from '../../../core/domain/entities/camera.models';
import { AppEnvironment } from '../../../core/config/app-environment';
import { signal } from '@angular/core';
import { PermissionsService } from '../../../core/services/permissions.service';

import { ICameraRepository } from '../../../core/domain/repositories/camera.repository';
import { CameraHttpRepository } from '../../../data/repositories/camera-http.repository';
import { IScheduleRepository } from '../../../core/domain/repositories/schedule.repository';
import { ScheduleHttpRepository } from '../../../data/repositories/schedule-http.repository';
import { IAnalyticRepository } from '../../../core/domain/repositories/analytic.repository';
import { AnalyticHttpRepository } from '../../../data/repositories/analytic-http.repository';
import { IListRepository } from '../../../core/domain/repositories/list.repository';
import { ListHttpRepository } from '../../../data/repositories/list-http.repository';
import { IStorageRepository } from '../../../core/domain/repositories/storage.repository';
import { StorageHttpRepository } from '../../../data/repositories/storage-http.repository';
import { IHostRepository } from '../../../core/domain/repositories/host.repository';
import { HostHttpRepository } from '../../../data/repositories/host-http.repository';
import { IEventRepository } from '../../../core/domain/repositories/event.repository';
import { EventHttpRepository } from '../../../data/repositories/event-http.repository';
import { IAuthRepository } from '../../../core/domain/repositories/auth.repository';
import { AuthHttpRepository } from '../../../data/repositories/auth-http.repository';
import { IReliabilityAlertRepository } from '../../../core/domain/repositories/reliability-alert.repository';
import { ReliabilityAlertHttpRepository } from '../../../data/repositories/reliability-alert-http.repository';
import { IReportTypeRepository } from '../../../core/domain/repositories/report-type.repository';
import { ReportTypeHttpRepository } from '../../../data/repositories/report-type-http.repository';
import { ISceneRuleRepository } from '../../../core/domain/repositories/scene-rule.repository';
import { SceneRuleHttpRepository } from '../../../data/repositories/scene-rule-http.repository';
import { WebsocketService } from '../../../core/services/websocket.service';

describe('Camaras', () => {
  let component: Camaras;
  let fixture: ComponentFixture<Camaras>;
  let cameraService: CameraService;
  let scheduleService: ScheduleService;
  let analyticService: AnalyticService;
  let httpMock: HttpTestingController;

  const mockPermissionsService = {
    permissionsMatrix: signal({}),
    hasPermission: (module: string, action: string) => true,
    updatePermission: (role: string, module: string, action: string, value: boolean) => {},
    resetPermissions: () => {}
  };

  const mockWebsocketService = {
    isWebRtcActive: vi.fn().mockReturnValue(false),
    sendWebRtcStart: vi.fn(),
    sendWebRtcStop: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    isConnected: signal(false)
  };

  beforeEach(async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [Camaras],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ICameraRepository, useClass: CameraHttpRepository },
        { provide: IScheduleRepository, useClass: ScheduleHttpRepository },
        { provide: IAnalyticRepository, useClass: AnalyticHttpRepository },
        { provide: IListRepository, useClass: ListHttpRepository },
        { provide: IStorageRepository, useClass: StorageHttpRepository },
        { provide: IHostRepository, useClass: HostHttpRepository },
        { provide: IEventRepository, useClass: EventHttpRepository },
        { provide: IAuthRepository, useClass: AuthHttpRepository },
        { provide: IReliabilityAlertRepository, useClass: ReliabilityAlertHttpRepository },

        { provide: IReportTypeRepository, useClass: ReportTypeHttpRepository },
        { provide: ISceneRuleRepository, useClass: SceneRuleHttpRepository },
        { provide: WebsocketService, useValue: mockWebsocketService },
        { provide: PermissionsService, useValue: mockPermissionsService },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: {
                get: (key: string) => key === 'hostId' ? 'HOST-ABC123XYZ' : null
              },
              queryParams: {}
            }
          }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Camaras);
    component = fixture.componentInstance;
    cameraService = TestBed.inject(CameraService);
    scheduleService = TestBed.inject(ScheduleService);
    analyticService = TestBed.inject(AnalyticService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('should create, load cameras, schedules and analytics', async () => {
    fixture.detectChanges();

    // Expect Host request from ngOnInit
    const reqHosts = httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/hosts/?page=1&limit=1000`);
    expect(reqHosts.request.method).toBe('GET');
    reqHosts.flush({
      items: [
        {
          host_id: 'host-1',
          fingerprint: 'HOST-ABC123XYZ',
          hostname: 'Server 1',
          ip_address: '192.168.1.100',
          version: '1.0.0',
          hw_info: {},
          gpu_info: null,
          license: {
            features: {
              'Aglomeracion': 30,
              'Analisis de trafico': 30
            }
          }
        }
      ],
      total: 1
    });

    // Expect Camera request
    const reqCam = httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/cameras/HOST-ABC123XYZ`);
    expect(reqCam.request.method).toBe('GET');
    reqCam.flush([
      {
        camera_id: 'cam-1',
        camera_name: 'Main Camera',
        fingerprint_host: 'HOST-ABC123XYZ',
        stream_type: 'rtsp',
        status: 'online',
        decoder: 'opencv',
        location: { lat: 10.0, lon: 20.0 },
        created_at: '2026-06-10T12:00:00Z'
      }
    ]);

    // Expect ALL Schedules request (GET /frontend/schedules/)
    const reqSched = httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/schedules/`);
    expect(reqSched.request.method).toBe('GET');
    reqSched.flush([
      {
        schedule_id: 'sched-1',
        nombre: 'Horario de Oficina',
        fingerprint_host: 'HOST-ABC123XYZ',
        analytics_ids: [{ id_analytic: 'analytic-1' }],
        timestamp_inicio: '2026-06-10T08:00:00.000Z',
        timestamp_fin: '2026-06-10T18:00:00.000Z',
        frecuencia: 'diario',
        estado: 'activo'
      }
    ]);

    // Expect Analytics request
    const reqAnalytics = httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/analytics/HOST-ABC123XYZ`);
    expect(reqAnalytics.request.method).toBe('GET');
    reqAnalytics.flush([
      {
        analytic_id: 'analytic-1',
        fingerprint_host: 'HOST-ABC123XYZ',
        analytic_type: 'object_detection',
        analytic_status: 'active',
        target_cameras: [{ camera_id: 'cam-1', camera_name: 'Main Camera' }],
        detection_classes: [{ class_index: 0, class_name: 'person' }],
        parameters: {},
        geometric_objects: {},
        acciones: {}
      }
    ]);

    // Expect Lists request (GET /frontend/lists/)
    const reqLists = httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/lists/`);
    expect(reqLists.request.method).toBe('GET');
    reqLists.flush([]);

    fixture.detectChanges();
    await fixture.whenStable();

    expect(component).toBeTruthy();
    expect(component.cameras().length).toBe(1);
    expect(component.cameras()[0].name).toBe('Main Camera');
    expect(component.schedules().length).toBe(1);
    expect(component.schedules()[0].name).toBe('Horario de Oficina');
    expect(component.analytics().length).toBe(1);
    expect(component.analytics()[0].type).toBe('object_detection');

    // El panel de detalle es el global del layout (CameraDetailDrawerService)
    const drawer = TestBed.inject(CameraDetailDrawerService);
    expect(drawer.isOpen()).toBe(false);
    expect(component.activeCamera()).toBeNull();

    const cameraObj = component.cameras()[0];
    component.openAiPanel(cameraObj);
    expect(drawer.isOpen()).toBe(true);
    expect(component.activeCamera()?.id).toBe('cam-1');

    component.closeAiPanel();
    expect(drawer.isOpen()).toBe(false);
  });

  it('should return analytics for a specific camera', () => {
    component.hostId.set('HOST-ABC123XYZ');
    const mockAnalytic: Analytic = {
      id: 'analytic-1',
      hostFingerprint: 'HOST-ABC123XYZ',
      type: 'face_recognition',
      status: 'active',
      targetCameraIds: ['cam-1'],
      targetCameraNames: ['Main Camera'],
      detectionClasses: ['person']
    };

    analyticService.analytics.set([mockAnalytic]);

    const result = component.getAnalyticsForCamera('cam-1');
    expect(result.length).toBe(1);
    expect(result[0].type).toBe('face_recognition');

    const noResult = component.getAnalyticsForCamera('cam-99');
    expect(noResult.length).toBe(0);
  });

  it('should calculate client-side pagination correctly', () => {
    component.hostId.set('HOST-ABC123XYZ');
    const mockCameras = Array.from({ length: 10 }, (_, i) => ({
      id: `cam-${i + 1}`,
      name: `Camera ${i + 1}`,
      hostFingerprint: 'HOST-ABC123XYZ',
      streamType: 'rtsp',
      status: 'online',
      decoder: 'opencv',
      location: { lat: 10, lon: 20 },
      createdAt: new Date()
    }));

    cameraService.cameras.set(mockCameras);
    component.limit.set(3);
    component.currentPage.set(1);

    expect(component.totalPages()).toBe(4);
    expect(component.visiblePages()).toEqual([1, 2, 3, 4]);
    expect(component.pagedCameras().length).toBe(3);
    expect(component.pagedCameras()[0].id).toBe('cam-1');
    expect(component.pagedCameras()[1].id).toBe('cam-2');
    expect(component.pagedCameras()[2].id).toBe('cam-3');

    component.setPage(2);
    expect(component.currentPage()).toBe(2);
    expect(component.pagedCameras()[0].id).toBe('cam-4');

    component.setPage(4);
    expect(component.currentPage()).toBe(4);
    expect(component.pagedCameras().length).toBe(1);

    component.onLimitValueChange('5');
    expect(component.limit()).toBe(5);
    expect(component.currentPage()).toBe(1);
    expect(component.totalPages()).toBe(2);
  });

  it('should search cameras by name/id using includes and filter by advanced filters (status, streamType, decoder, analyticType)', async () => {
    component.hostId.set('HOST-ABC123XYZ');
    const mockCameras: Camera[] = [
      {
        id: 'cam-001',
        name: 'Front Door Camera',
        hostFingerprint: 'HOST-ABC123XYZ',
        streamType: 'rtsp',
        status: 'online',
        decoder: 'opencv',
        location: { lat: 10, lon: 20 },
        createdAt: new Date()
      },
      {
        id: 'cam-002',
        name: 'Backyard Camera',
        hostFingerprint: 'HOST-ABC123XYZ',
        streamType: 'webrtc',
        status: 'offline',
        decoder: 'gstreamer',
        location: { lat: 11, lon: 21 },
        createdAt: new Date()
      }
    ];

    cameraService.cameras.set(mockCameras);
    component.searchTerm.set('');
    component.searchControl.setValue('');
    component.filterStatus.set([]);
    component.filterStreamType.set([]);
    component.filterDecoder.set([]);
    component.filterAnalyticType.set([]);
    expect(component.filteredCameras().length).toBe(2);

    // 1. Search by name (Front) - substring matching
    component.searchControl.setValue('front');
    component.searchTerm.set('front');
    expect(component.filteredCameras().length).toBe(1);
    expect(component.filteredCameras()[0].id).toBe('cam-001');

    // Search by middle name (Door) - substring matching matches "Front Door Camera"
    component.searchControl.setValue('door');
    component.searchTerm.set('door');
    expect(component.filteredCameras().length).toBe(1);
    expect(component.filteredCameras()[0].id).toBe('cam-001');

    // 2. Search by ID (cam-002) - startsWith prefix matching
    component.searchControl.setValue('cam-002');
    component.searchTerm.set('cam-002');
    expect(component.filteredCameras().length).toBe(1);
    expect(component.filteredCameras()[0].name).toBe('Backyard Camera');

    // Reset search
    component.searchControl.setValue('');
    component.searchTerm.set('');
    expect(component.filteredCameras().length).toBe(2);

    // 3. Advanced Filter: status = 'inactive' (should match offline)
    component.filterStatus.set(['inactive']);
    expect(component.filteredCameras().length).toBe(1);
    expect(component.filteredCameras()[0].id).toBe('cam-002');
    component.filterStatus.set([]);

    // Advanced Filter: status = 'active' (should match online)
    component.filterStatus.set(['active']);
    expect(component.filteredCameras().length).toBe(1);
    expect(component.filteredCameras()[0].id).toBe('cam-001');
    component.filterStatus.set([]);

    // 4. Advanced Filter: streamType = 'rtsp'
    component.filterStreamType.set(['rtsp']);
    expect(component.filteredCameras().length).toBe(1);
    expect(component.filteredCameras()[0].id).toBe('cam-001');
    component.filterStreamType.set([]);

    // 5. Advanced Filter: decoder = 'gstreamer'
    component.filterDecoder.set(['gstreamer']);
    expect(component.filteredCameras().length).toBe(1);
    expect(component.filteredCameras()[0].id).toBe('cam-002');
    component.filterDecoder.set([]);

    // 6. Advanced Filter: analyticType = 'face_recognition'
    const mockAnalytics: Analytic[] = [
      {
        id: 'analytic-1',
        hostFingerprint: 'HOST-ABC123XYZ',
        type: 'face_recognition',
        status: 'active',
        targetCameraIds: ['cam-001'],
        targetCameraNames: ['Front Door Camera'],
        detectionClasses: []
      },
      {
        id: 'analytic-2',
        hostFingerprint: 'HOST-ABC123XYZ',
        type: 'object_detection',
        status: 'active',
        targetCameraIds: ['cam-002'],
        targetCameraNames: ['Backyard Camera'],
        detectionClasses: []
      }
    ];
    analyticService.analytics.set(mockAnalytics);

    component.filterAnalyticType.set(['face_recognition']);
    expect(component.filteredCameras().length).toBe(1);
    expect(component.filteredCameras()[0].id).toBe('cam-001');
    component.filterAnalyticType.set([]);
  });

  it('should dynamically list available camera statuses and filter cameras by Degraded, Recovering, Pending, Online and Offline', () => {
    component.hostId.set('HOST-ABC123XYZ');
    const mockCameras: Camera[] = [
      { id: 'cam-1', name: 'Cam 1', hostFingerprint: 'HOST-ABC123XYZ', streamType: 'rtsp', status: 'online', decoder: 'opencv', location: { lat: 10, lon: 20 }, createdAt: new Date() },
      { id: 'cam-2', name: 'Cam 2', hostFingerprint: 'HOST-ABC123XYZ', streamType: 'rtsp', status: 'degraded', decoder: 'opencv', location: { lat: 10, lon: 20 }, createdAt: new Date() },
      { id: 'cam-3', name: 'Cam 3', hostFingerprint: 'HOST-ABC123XYZ', streamType: 'rtsp', status: 'recovering', decoder: 'opencv', location: { lat: 10, lon: 20 }, createdAt: new Date() },
      { id: 'cam-4', name: 'Cam 4', hostFingerprint: 'HOST-ABC123XYZ', streamType: 'rtsp', status: 'offline', decoder: 'opencv', location: { lat: 10, lon: 20 }, createdAt: new Date() }
    ];
    cameraService.cameras.set(mockCameras);

    const statuses = component.filterOptions().status;
    expect(statuses).toContain('Online');
    expect(statuses).toContain('Degraded');
    expect(statuses).toContain('Recovering');
    expect(statuses).toContain('Offline');

    component.filterStatus.set(['Degraded']);
    expect(component.filteredCameras().length).toBe(1);
    expect(component.filteredCameras()[0].id).toBe('cam-2');

    component.filterStatus.set(['Recovering']);
    expect(component.filteredCameras().length).toBe(1);
    expect(component.filteredCameras()[0].id).toBe('cam-3');

    component.filterStatus.set(['Offline']);
    expect(component.filteredCameras().length).toBe(1);
    expect(component.filteredCameras()[0].id).toBe('cam-4');
  });

  it('should calculate visiblePages correctly and support page jumping in Camaras', () => {
    component.hostId.set('HOST-ABC123XYZ');
    component.limit.set(3);
    const mockCameras: Camera[] = Array.from({ length: 12 }, (_, i) => ({
      id: `cam-${i + 1}`,
      name: `Camera ${i + 1}`,
      hostFingerprint: 'HOST-ABC123XYZ',
      ipAddress: '192.168.1.10',
      port: 8080,
      streamType: 'rtsp',
      status: 'online',
      decoder: 'opencv',
      location: { lat: 10, lon: 20 },
      createdAt: new Date()
    }));
    cameraService.cameras.set(mockCameras);
    component.currentPage.set(1);

    expect(component.totalPages()).toBe(4);
    expect(component.visiblePages()).toEqual([1, 2, 3, 4]);
  });

  it('should open delete host modal and confirm deletion successfully', async () => {
    vi.useFakeTimers();
    const router = TestBed.inject(Router);
    const navigateSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    component.hostId.set('HOST-ABC123XYZ');

    component.openDeleteHostModal();
    expect(component.showDeleteHostModal()).toBe(true);

    component.confirmDeleteHost();
    expect(component.isDeletingHost()).toBe(true);

    const reqDel = httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/hosts/HOST-ABC123XYZ`);
    expect(reqDel.request.method).toBe('DELETE');
    reqDel.flush({});

    vi.runAllTimers();
    expect(component.isDeletingHost()).toBe(false);
    expect(component.showDeleteHostModal()).toBe(false);
    expect(navigateSpy).toHaveBeenCalledWith(['/dashboard/nodos']);
    vi.useRealTimers();
  });

  it('should filter out cameras that are migrated to another host fingerprint', async () => {
    const cameraService = TestBed.inject(CameraService);

    component.hostId.set('HOST-ABC123XYZ');

    const mockCameras: Camera[] = [
      {
        id: 'cam-001',
        name: 'Front Door Camera',
        hostFingerprint: 'HOST-ABC123XYZ',
        streamType: 'rtsp',
        status: 'online',
        decoder: 'opencv',
        location: { lat: 10, lon: 20 },
        createdAt: new Date()
      }
    ];
    cameraService.cameras.set(mockCameras);

    // Initially should be visible
    expect(component.filteredCameras().length).toBe(1);
    expect(component.filteredCameras()[0].id).toBe('cam-001');

    // Simulate migration
    cameraService.migrateHostLocal('HOST-ABC123XYZ', 'HOST-NEW456');

    // Should no longer match active hostFingerprint, so it disappears in real time
    expect(component.filteredCameras().length).toBe(0);
  });

  it('should correctly map nx_id in CameraMapper.toDomain when provided', () => {
    const dto = {
      camera_id: 'cam-nx-1',
      camera_name: 'NX Camera',
      fingerprint_host: 'HOST-ABC123XYZ',
      stream_type: 'rtsp',
      status: 'online',
      decoder: 'nx',
      location: { lat: 10.0, lon: 20.0 },
      created_at: '2026-06-10T12:00:00Z',
      nx_id: '550e8400-e29b-41d4-a716-446655440001'
    };

    const camera = CameraMapper.toDomain(dto);
    expect(camera.nxId).toBe('550e8400-e29b-41d4-a716-446655440001');

    const nonNxDto = {
      camera_id: 'cam-normal-1',
      camera_name: 'Normal Camera',
      fingerprint_host: 'HOST-ABC123XYZ',
      stream_type: 'rtsp',
      status: 'online',
      decoder: 'opencv',
      location: { lat: 10.0, lon: 20.0 }
    };
    const normalCam = CameraMapper.toDomain(nonNxDto);
    expect(normalCam.nxId).toBeUndefined();
  });

  it('should track hoveredCameraId reactively for table rows', () => {
    expect(component.hoveredCameraId()).toBeNull();
    component.hoveredCameraId.set('cam-123');
    expect(component.hoveredCameraId()).toBe('cam-123');
    component.hoveredCameraId.set(null);
    expect(component.hoveredCameraId()).toBeNull();
  });

  it('should evaluate canOpenInNx correctly based on isInNxBrowser and camera.nxId', () => {
    const camWithNx: Camera = {
      id: 'cam-1',
      name: 'Cam 1',
      hostFingerprint: 'host-1',
      streamType: 'rtsp',
      status: 'active',
      decoder: 'nx',
      location: { lat: 0, lon: 0 },
      createdAt: new Date(),
      nxId: 'uuid-123'
    };
    const camWithoutNx: Camera = {
      id: 'cam-2',
      name: 'Cam 2',
      hostFingerprint: 'host-1',
      streamType: 'rtsp',
      status: 'active',
      decoder: 'opencv',
      location: { lat: 0, lon: 0 },
      createdAt: new Date()
    };

    // Outside Nx browser
    (component as any).nxWitnessService.isInNxBrowser.set(false);
    expect(component.canOpenInNx(camWithNx)).toBe(false);
    expect(component.canOpenInNx(camWithoutNx)).toBe(false);

    // Inside Nx browser
    (component as any).nxWitnessService.isInNxBrowser.set(true);
    expect(component.canOpenInNx(camWithNx)).toBe(true);
    expect(component.canOpenInNx(camWithoutNx)).toBe(false);
  });

  it('should call openCamera on nxWitnessService when openInNx is called', async () => {
    const camWithNx: Camera = {
      id: 'cam-1',
      name: 'Cam Test Nx',
      hostFingerprint: 'host-1',
      streamType: 'rtsp',
      status: 'active',
      decoder: 'nx',
      location: { lat: 0, lon: 0 },
      createdAt: new Date(),
      nxId: 'uuid-999'
    };
    const openCameraSpy = vi.spyOn((component as any).nxWitnessService, 'openCamera').mockResolvedValue({ ok: true });
    const mockEvent = new MouseEvent('click');
    const stopPropSpy = vi.spyOn(mockEvent, 'stopPropagation');

    await component.openInNx(camWithNx, mockEvent);

    expect(stopPropSpy).toHaveBeenCalled();
    expect(openCameraSpy).toHaveBeenCalledWith('uuid-999', 'Cam Test Nx');
  });

  it('debe renderizar el botón de monitoreo PiP en vista tarjetas y lista y alternar la cámara', async () => {
    fixture.detectChanges();

    httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/hosts/?page=1&limit=1000`).flush({
      items: [
        {
          host_id: 'host-1',
          fingerprint: 'HOST-ABC123XYZ',
          hostname: 'Server 1',
          ip_address: '192.168.1.100',
          version: '1.0.0',
          hw_info: {},
          gpu_info: null,
          license: { features: {} }
        }
      ],
      total: 1
    });
    httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/cameras/HOST-ABC123XYZ`).flush([
      {
        camera_id: 'cam-1',
        camera_name: 'Main Camera',
        fingerprint_host: 'HOST-ABC123XYZ',
        stream_type: 'rtsp',
        status: 'online',
        decoder: 'opencv',
        location: { lat: 10.0, lon: 20.0 },
        created_at: '2026-06-10T12:00:00Z'
      }
    ]);
    httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/schedules/`).flush([]);
    httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/analytics/HOST-ABC123XYZ`).flush([]);
    httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/lists/`).flush([]);

    fixture.detectChanges();
    await fixture.whenStable();

    const cardBtn = fixture.nativeElement.querySelector('.btn-card-monitor') as HTMLButtonElement | null;
    expect(cardBtn).not.toBeNull();
    expect(cardBtn?.classList.contains('is-active')).toBe(false);

    cardBtn?.click();
    fixture.detectChanges();

    expect(component.isCameraInMonitoring('cam-1')).toBe(true);
    expect(component.monitoredCameraIds().has('cam-1')).toBe(true);
    expect(cardBtn?.classList.contains('is-active')).toBe(true);
    expect(mockWebsocketService.sendWebRtcStart).toHaveBeenCalledWith(
      'cam-1',
      expect.objectContaining({ requestId: expect.any(String), incrementRef: true })
    );

    component.viewMode.set('list');
    fixture.detectChanges();

    const cellBtn = fixture.nativeElement.querySelector('.btn-cell-monitor') as HTMLButtonElement | null;
    expect(cellBtn).not.toBeNull();
    expect(cellBtn?.classList.contains('is-active')).toBe(true);

    cellBtn?.click();
    fixture.detectChanges();

    expect(component.isCameraInMonitoring('cam-1')).toBe(false);
    expect(component.monitoredCameraIds().has('cam-1')).toBe(false);
    expect(cellBtn?.classList.contains('is-active')).toBe(false);
    expect(mockWebsocketService.sendWebRtcStop).toHaveBeenCalledWith('cam-1');
  });
});
