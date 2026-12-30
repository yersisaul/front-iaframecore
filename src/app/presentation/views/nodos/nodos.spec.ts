import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { of, throwError } from 'rxjs';

import { Nodos } from './nodos';
import { AppEnvironment } from '../../../core/config/app-environment';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const MOCK_HOSTS = [
  {
    host_id: '1', fingerprint: 'FP-LINUX-1', hostname: 'linux-server-01',
    ip_address: '192.168.1.10', version: '1.4.2', status: 'online',
    hw_info: { machine_id: 'mid1', mac: '00:00:00:01', system: 'Linux', release: '5.4', arch: 'x86_64' },
    gpu_info: { GPU: 'NVIDIA RTX 4090', model: 'RTX 4090', total_memory: '24 GB', compute_capability: '8.9' }
  },
  {
    host_id: '2', fingerprint: 'FP-WIN-1', hostname: 'windows-server-02',
    ip_address: '10.0.0.5', version: '1.3.0', status: 'offline',
    hw_info: { machine_id: 'mid2', mac: '00:00:00:02', system: 'Windows', release: '10', arch: 'x86_64' },
    gpu_info: null
  }
];

import { IHostRepository } from '../../../core/domain/repositories/host.repository';
import { HostHttpRepository } from '../../../data/repositories/host-http.repository';
import { HostService } from '../../../core/services/host.service';
import { IHostEnrollmentRepository } from '../../../core/domain/repositories/host-enrollment.repository';
import { HostEnrollmentHttpRepository } from '../../../data/repositories/host-enrollment-http.repository';
import { HostEnrollmentService } from '../../../core/services/host-enrollment.service';
import { HostMapper } from '../../../core/domain/entities/host.models';
import { ICameraRepository } from '../../../core/domain/repositories/camera.repository';
import { ISceneRuleRepository } from '../../../core/domain/repositories/scene-rule.repository';
import { SceneRuleHttpRepository } from '../../../data/repositories/scene-rule-http.repository';
import { CameraHttpRepository } from '../../../data/repositories/camera-http.repository';
import { CameraService } from '../../../core/services/camera.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { IAnalyticRepository } from '../../../core/domain/repositories/analytic.repository';
import { AnalyticHttpRepository } from '../../../data/repositories/analytic-http.repository';
import { AnalyticService } from '../../../core/services/analytic.service';

describe('Nodos', () => {
  let component: Nodos;
  let fixture: ComponentFixture<Nodos>;
  let httpMock: HttpTestingController;

  const mockPermissionsService = {
    hasPermission: () => true
  };

  beforeEach(async () => {
    TestBed.resetTestingModule();
    vi.stubGlobal('innerWidth', 1280);
    await TestBed.configureTestingModule({
      imports: [Nodos],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: IHostRepository, useClass: HostHttpRepository },
        { provide: IHostEnrollmentRepository, useClass: HostEnrollmentHttpRepository },
        { provide: ICameraRepository, useClass: CameraHttpRepository },
        { provide: ISceneRuleRepository, useClass: SceneRuleHttpRepository },
        { provide: IAnalyticRepository, useClass: AnalyticHttpRepository },
        { provide: PermissionsService, useValue: mockPermissionsService }
      ]
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);

    // Mock getAllCameras and loadActivationRequests to prevent unexpected HTTP requests in Nodos tests
    const cameraService = TestBed.inject(CameraService);
    vi.spyOn(cameraService, 'getAllCameras').mockReturnValue(of([]));

    const hostEnrollmentService = TestBed.inject(HostEnrollmentService);
    vi.spyOn(hostEnrollmentService, 'loadActivationRequests').mockReturnValue(of([]));

    // Mock getHeartbeat and loadReliabilityHosts to prevent unexpected HTTP requests for tests
    const hostService = TestBed.inject(HostService);
    vi.spyOn(hostService, 'loadReliabilityHosts').mockReturnValue(of([]));
    vi.spyOn(hostService, 'getHeartbeat').mockImplementation((fp: string) => {
      if (fp === 'FP-WIN-1') {
        return throwError(() => new Error('Host offline'));
      }
      const now = new Date();
      return of({
        lastSeen: now,
        cpu: 15.7,
        gpu: 0,
        vram: 66.4,
        memory: 96.1,
        serverTime: now
      });
    });

    fixture = TestBed.createComponent(Nodos);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    httpMock.verify();
  });

  /** Flush the single loadAllHosts() request */
  function flushHosts(items = MOCK_HOSTS) {
    const req = httpMock.expectOne(r =>
      r.url.includes('/frontend/hosts/') && r.params.get('limit') === '1000'
    );
    expect(req.request.method).toBe('GET');
    req.flush({ items, total: items.length });
  }

  it('should create and load all hosts via loadAllHosts()', async () => {
    fixture.detectChanges();
    await fixture.whenStable();

    flushHosts();

    fixture.detectChanges();
    await fixture.whenStable();

    expect(component).toBeTruthy();
    // Both hosts loaded
    expect(component.filteredHosts().length).toBe(2);
    expect(component.filteredHosts()[0].hostname).toBe('linux-server-01');
    expect(component.filteredHosts()[1].hostname).toBe('windows-server-02');
  });

  it('should filter hosts by search term (hostname)', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    flushHosts();
    fixture.detectChanges();

    // Search for 'linux'
    component.searchControl.setValue('linux');
    component.searchTerm.set('linux');

    expect(component.filteredHosts().length).toBe(1);
    expect(component.filteredHosts()[0].hostname).toBe('linux-server-01');

    // Search for IP
    component.searchControl.setValue('10.0.0');
    component.searchTerm.set('10.0.0');
    expect(component.filteredHosts().length).toBe(1);
    expect(component.filteredHosts()[0].hostname).toBe('windows-server-02');

    // Clear search
    component.searchControl.setValue('');
    component.searchTerm.set('');
    expect(component.filteredHosts().length).toBe(2);
  });

  it('should filter hosts by status', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    flushHosts();
    fixture.detectChanges();

    // Only online
    component.filterStatus.set(['active']);
    expect(component.filteredHosts().length).toBe(1);
    expect(component.filteredHosts()[0].hostname).toBe('linux-server-01');

    // Only offline
    component.filterStatus.set(['inactive']);
    expect(component.filteredHosts().length).toBe(1);
    expect(component.filteredHosts()[0].hostname).toBe('windows-server-02');

    // All
    component.filterStatus.set([]);
    expect(component.filteredHosts().length).toBe(2);
  });

  it('should filter hosts by OS', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    flushHosts();
    fixture.detectChanges();

    component.filterOS.set(['Linux']);
    expect(component.filteredHosts().length).toBe(1);
    expect(component.filteredHosts()[0].hwInfo?.system).toBe('Linux');

    component.filterOS.set(['Windows']);
    expect(component.filteredHosts().length).toBe(1);
    expect(component.filteredHosts()[0].hwInfo?.system).toBe('Windows');

    component.filterOS.set([]);
    expect(component.filteredHosts().length).toBe(2);
  });

  it('should apply multiple filters simultaneously', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    flushHosts();
    fixture.detectChanges();

    // Linux + online = 1 host
    component.filterOS.set(['Linux']);
    component.filterStatus.set(['active']);
    expect(component.filteredHosts().length).toBe(1);

    // Linux + offline = 0 hosts
    component.filterStatus.set(['inactive']);
    expect(component.filteredHosts().length).toBe(0);
  });

  it('should paginate filtered results client-side', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    flushHosts();
    fixture.detectChanges();

    component.limit.set(1);
    component.currentPage.set(1);

    expect(component.totalPages()).toBe(2);
    expect(component.pagedHosts().length).toBe(1);
    expect(component.pagedHosts()[0].hostname).toBe('linux-server-01');

    component.nextPage();
    expect(component.pagedHosts()[0].hostname).toBe('windows-server-02');
  });

  it('should resetFilters to clear all active filters', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    flushHosts();
    fixture.detectChanges();

    component.filterOS.set(['Linux']);
    component.filterStatus.set(['active']);
    component.searchTerm.set('linux');
    expect(component.hasActiveFilters()).toBe(true);

    component.resetFilters();
    expect(component.filterOS()).toEqual([]);
    expect(component.filterStatus()).toEqual([]);
    expect(component.searchTerm()).toBe('');
    expect(component.hasActiveFilters()).toBe(false);
    expect(component.filteredHosts().length).toBe(2);
  });

  it('should build filter options from loaded host data', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    flushHosts();
    fixture.detectChanges();
    await fixture.whenStable();

    const opts = component.filterOptions();
    expect(opts).not.toBeNull();
    expect(opts?.os).toContain('Linux');
    expect(opts?.os).toContain('Windows');
    expect(opts?.gpu).toContain('RTX 4090');
  });

  it('should calculate visiblePages correctly and support page jumping', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    flushHosts();
    fixture.detectChanges();

    component.limit.set(1);
    expect(component.totalPages()).toBe(2);
    expect(component.visiblePages()).toEqual([1, 2]);

    // Test onPageInput sanitization
    const mockInput = { target: { value: 'abc12' } } as any;
    component.onPageInput(mockInput);
    expect(mockInput.target.value).toBe('12');

    // Test jumpToPage navigation
    const mockJumpInput = { target: { value: '2' } } as any;
    component.jumpToPage(mockJumpInput);
    expect(component.currentPage()).toBe(2);
    expect(mockJumpInput.target.value).toBe('');
  });

  it('should handle GPU observability popover open, tab selection and close', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    flushHosts();
    fixture.detectChanges();

    const hostWithGpu = {
      ...component.filteredHosts()[0],
      metrics: {
        lastSeen: new Date(),
        cpu: 10,
        gpu: 50,
        vram: 45,
        memory: 60,
        gpusObservability: [
          { gpu_id: 0, alive: true, fps: 28.5, latency_ms: 18.2, queue: 1, queue_max: 5, dropped_s: 0, result_dropped_s: 0 },
          { gpu_id: 1, alive: false, fps: 0, latency_ms: 0, queue: 0, queue_max: 5, dropped_s: 0, result_dropped_s: 0 }
        ]
      }
    };

    const mockTarget = document.createElement('div');
    vi.spyOn(mockTarget, 'getBoundingClientRect').mockReturnValue({
      top: 300, bottom: 340, left: 200, right: 300, width: 100, height: 40, x: 200, y: 300, toJSON: () => {}
    });

    const mockEvent = {
      currentTarget: mockTarget,
      clientX: 250,
      clientY: 300
    } as unknown as MouseEvent;

    // Open popover (uses 100ms hover delay)
    component.openGpuPopover(mockEvent, hostWithGpu);
    expect(component.activeGpuPopover()).toBeNull();

    await wait(150);

    const active = component.activeGpuPopover();
    expect(active).not.toBeNull();
    expect(active?.host.fingerprint).toBe('FP-LINUX-1');
    expect(active?.activeGpuIndex).toBe(0);
    expect(active?.left).toBe(250);
    expect(active?.top).toBe(300);

    // Move cursor while popover is active -> popover must follow cursor
    component.onGpuMouseMove({ clientX: 280, clientY: 340 } as MouseEvent, hostWithGpu);
    const moved = component.activeGpuPopover();
    expect(moved?.left).toBe(280);
    expect(moved?.top).toBe(340);

    // Switch tab to GPU 1
    component.selectGpuTab(1);
    expect(component.activeGpuPopover()?.activeGpuIndex).toBe(1);

    // Close popover (uses delay)
    component.closeGpuPopover(50);
    expect(component.activeGpuPopover()).not.toBeNull();

    // Cancel close
    component.cancelCloseGpuPopover();
    await wait(80);
    expect(component.activeGpuPopover()).not.toBeNull();

    // Close now
    component.closeGpuPopover(10);
    await wait(30);
    expect(component.activeGpuPopover()).toBeNull();
  });

  it('should render transfer icon with appropriate connected classes', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    flushHosts();
    fixture.detectChanges();
    await fixture.whenStable();

    const hostService = TestBed.inject(HostService);
    hostService.allHosts.set([
      { ...HostMapper.toDomain(MOCK_HOSTS[0]), connected: true },
      { ...HostMapper.toDomain(MOCK_HOSTS[1]), connected: false }
    ]);

    fixture.detectChanges();
    await fixture.whenStable();

    const transferIcons = fixture.nativeElement.querySelectorAll('.host-transfer-icon');
    expect(transferIcons.length).toBe(2);
    expect(transferIcons[0].classList.contains('transfer-connected-true')).toBe(true);
    expect(transferIcons[1].classList.contains('transfer-connected-false')).toBe(true);
  });

  it('debe agrupar enrolamiento y licencias generales en el menú Opciones de Nodos', () => {
    fixture.detectChanges();
    flushHosts();
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const openMenu = () => {
      root.querySelector<HTMLButtonElement>('.btn-header-node-options')!.click();
      fixture.detectChanges();
      return [...root.querySelectorAll<HTMLButtonElement>('.node-options-dropdown-menu [role=menuitem]')];
    };

    openMenu().find(b => b.textContent?.includes('Enrolamiento y Licencias'))!.click();
    fixture.detectChanges();
    httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/host_enrollment/tokens`).flush([]);
    expect(component.showEnrollmentModal()).toBe(true);
    expect(root.querySelector('.node-options-dropdown-menu')).toBeNull();
    component.closeEnrollmentModal();

    openMenu().find(b => b.textContent?.includes('Licencias Generales'))!.click();
    fixture.detectChanges();
    const analyticService = TestBed.inject(AnalyticService);
    expect(component.isLoadingAnalytics()).toBe(true);
    expect(analyticService.isViewActive()).toBe(true);
    httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/analytics/`).flush([]);
    fixture.detectChanges();
    expect(component.isLoadingAnalytics()).toBe(false);
    expect(root.querySelectorAll('.license-host-item').length).toBe(2);

    component.closeGeneralLicensesModal();
    fixture.detectChanges();
    expect(root.querySelector('app-host-license-modal')).toBeNull();
    expect(analyticService.isViewActive()).toBe(false);
  });

  it('should track hoveredHostId reactively for table rows', () => {
    expect(component.hoveredHostId()).toBeNull();
    component.hoveredHostId.set('host-123');
    expect(component.hoveredHostId()).toBe('host-123');
    component.hoveredHostId.set(null);
    expect(component.hoveredHostId()).toBeNull();
  });

  describe('Camera Real Status Resolvers in Migration Modal', () => {
    const mockCamera = (status: string, hostFp = 'host-1'): any => ({
      id: 'cam-1',
      name: 'Camara Test',
      status,
      hostFingerprint: hostFp,
      decoder: 'opencv',
      streamType: 'rtsp'
    });

    beforeEach(() => {
      const hostService = TestBed.inject(HostService);
      hostService.allHosts.set([
        { fingerprint: 'host-online', status: 'online' } as any,
        { fingerprint: 'host-offline', status: 'offline' } as any
      ]);
    });

    it('should resolve Online status when camera and host are online', () => {
      const cam = mockCamera('online', 'host-online');
      expect(component.getCameraStatusClass(cam)).toBe('online');
      expect(component.getCameraStatusLabel(cam)).toBe('Online');
    });

    it('should resolve Offline status when camera is offline', () => {
      const cam = mockCamera('offline', 'host-online');
      expect(component.getCameraStatusClass(cam)).toBe('offline');
      expect(component.getCameraStatusLabel(cam)).toBe('Offline');
    });

    it('should resolve Degraded status when camera is degraded', () => {
      const cam = mockCamera('degraded', 'host-online');
      expect(component.getCameraStatusClass(cam)).toBe('degraded');
      expect(component.getCameraStatusLabel(cam)).toBe('Degraded');
    });

    it('should resolve Recovering status when camera is recovering', () => {
      const cam = mockCamera('recovering', 'host-online');
      expect(component.getCameraStatusClass(cam)).toBe('recovering');
      expect(component.getCameraStatusLabel(cam)).toBe('Recovering');
    });

    it('should resolve Pending status when camera is online but host is offline (VMS rule)', () => {
      const cam = mockCamera('online', 'host-offline');
      expect(component.getCameraStatusClass(cam)).toBe('pending');
      expect(component.getCameraStatusLabel(cam)).toBe('Pending');
    });
  });
});

