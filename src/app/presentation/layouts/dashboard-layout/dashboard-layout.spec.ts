import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { vi, describe, it, expect, beforeEach } from 'vitest';

import { DashboardLayout } from './dashboard-layout';

import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { MetadataService } from '../../../core/services/metadata.service';
import { ReliabilityAlertService } from '../../../core/services/reliability-alert.service';
import { HostService } from '../../../core/services/host.service';
import { IAuthRepository } from '../../../core/domain/repositories/auth.repository';
import { AuthHttpRepository } from '../../../data/repositories/auth-http.repository';
import { IMetadataRepository } from '../../../core/domain/repositories/metadata.repository';
import { OpenSearchRepository, provideMetadataPorts } from '../../../data/repositories/opensearch.repository';
import { IEventRepository } from '../../../core/domain/repositories/event.repository';
import { EventHttpRepository } from '../../../data/repositories/event-http.repository';
import { ICameraRepository } from '../../../core/domain/repositories/camera.repository';
import { CameraHttpRepository } from '../../../data/repositories/camera-http.repository';
import { IHostRepository } from '../../../core/domain/repositories/host.repository';
import { HostHttpRepository } from '../../../data/repositories/host-http.repository';
import { IReliabilityAlertRepository } from '../../../core/domain/repositories/reliability-alert.repository';
import { ReliabilityAlertHttpRepository } from '../../../data/repositories/reliability-alert-http.repository';
import { ISceneRuleRepository } from '../../../core/domain/repositories/scene-rule.repository';
import { SceneRuleHttpRepository } from '../../../data/repositories/scene-rule-http.repository';
import { IAnalyticRepository } from '../../../core/domain/repositories/analytic.repository';
import { AnalyticHttpRepository } from '../../../data/repositories/analytic-http.repository';
import { IScheduleRepository } from '../../../core/domain/repositories/schedule.repository';
import { ScheduleHttpRepository } from '../../../data/repositories/schedule-http.repository';
import { IListRepository } from '../../../core/domain/repositories/list.repository';
import { ListHttpRepository } from '../../../data/repositories/list-http.repository';
import { IReportTypeRepository } from '../../../core/domain/repositories/report-type.repository';
import { ReportTypeHttpRepository } from '../../../data/repositories/report-type-http.repository';
import { IStorageRepository } from '../../../core/domain/repositories/storage.repository';
import { StorageHttpRepository } from '../../../data/repositories/storage-http.repository';
import { WebsocketService } from '../../../core/services/websocket.service';
import { CameraDetailDrawerService } from '../../../core/services/camera-detail-drawer.service';
import { FLOATING_DOCK_METRICS, FloatingDockService } from '../../../core/services/floating-dock.service';
import { Camera } from '../../../core/domain/entities/camera.models';

describe('DashboardLayout', () => {
  let component: DashboardLayout;
  let fixture: ComponentFixture<DashboardLayout>;

  const mockWebsocketService = {
    isWebRtcActive: vi.fn().mockReturnValue(false),
    sendWebRtcStart: vi.fn(),
    sendWebRtcStop: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    isConnected: signal(false)
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DashboardLayout],
      providers: [
        provideHttpClient(),
        // Ninguna petición sale del proceso (antes llegaban al servidor que hubiera en el puerto 3000 y hacían timeout)
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: IAuthRepository, useClass: AuthHttpRepository },
        { provide: IMetadataRepository, useClass: OpenSearchRepository },
        ...provideMetadataPorts(),
        { provide: IEventRepository, useClass: EventHttpRepository },
        { provide: ICameraRepository, useClass: CameraHttpRepository },
        { provide: IHostRepository, useClass: HostHttpRepository },
        { provide: IReliabilityAlertRepository, useClass: ReliabilityAlertHttpRepository },
        { provide: ISceneRuleRepository, useClass: SceneRuleHttpRepository },
        { provide: IAnalyticRepository, useClass: AnalyticHttpRepository },
        { provide: IScheduleRepository, useClass: ScheduleHttpRepository },
        { provide: IListRepository, useClass: ListHttpRepository },
        { provide: IReportTypeRepository, useClass: ReportTypeHttpRepository },
        { provide: IStorageRepository, useClass: StorageHttpRepository },
        { provide: WebsocketService, useValue: mockWebsocketService }
      ]
    }).compileComponents();

    // Cargas iniciales de ngOnInit: sin red en el test
    vi.spyOn(TestBed.inject(MetadataService), 'loadAvailableIndices').mockReturnValue(of([]));
    vi.spyOn(TestBed.inject(ReliabilityAlertService), 'loadGlobalAlerts').mockImplementation(() => {});
    vi.spyOn(TestBed.inject(HostService), 'loadAllHosts').mockReturnValue(of([]));

    fixture = TestBed.createComponent(DashboardLayout);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('monta una sola vez el panel global de detalle de cámara y refleja CameraDetailDrawerService', () => {
    const drawerService = TestBed.inject(CameraDetailDrawerService);
    fixture.detectChanges();
    const drawers = fixture.nativeElement.querySelectorAll('app-camera-detail-drawer');
    expect(drawers.length).toBe(1);
    expect(fixture.nativeElement.querySelector('.drawer-backdrop')).toBeNull();

    drawerService.open({ id: 'cam-1', name: 'Cam 1', hostFingerprint: 'host-1', location: { lat: 0, lon: 0 } } as Camera, 'host-1');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.drawer-backdrop')).not.toBeNull();
    drawerService.close();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.drawer-backdrop')).toBeNull();
    // La cámara se conserva al cerrar (resaltado de la fila/tarjeta en la vista)
    expect(drawerService.camera()?.id).toBe('cam-1');
  });

  it('publica las medidas de la columna flotante y marca la regla minimizada para que la campana suba', () => {
    const floatingDock = TestBed.inject(FloatingDockService);
    const wrapper = () => fixture.nativeElement.querySelector('.dashboard-wrapper') as HTMLElement;

    fixture.detectChanges();
    expect(wrapper().style.getPropertyValue('--rule-pip-height')).toBe(`${FLOATING_DOCK_METRICS.rulePipHeightRem}rem`);
    expect(wrapper().style.getPropertyValue('--alert-bell-size')).toBe(`${FLOATING_DOCK_METRICS.alertBellPx}px`);
    expect(wrapper().classList.contains('has-rule-pip')).toBe(false);
    const bellOnly = floatingDock.occupiedRightPx();

    floatingDock.setRulePipDocked(true);
    fixture.detectChanges();
    expect(wrapper().classList.contains('has-rule-pip')).toBe(true);
    // El PiP de monitoreo se corre a la izquierda de la ventana de la regla, más ancha que la campana
    expect(floatingDock.occupiedRightPx()).toBeGreaterThan(bellOnly);
  });
});
