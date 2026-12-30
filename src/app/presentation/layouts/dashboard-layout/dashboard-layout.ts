import { Component, DestroyRef, ElementRef, afterNextRender, inject, OnInit, viewChild } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { Sidebar } from '../../shared/sidebar/sidebar';
import { SidebarService } from '../../../core/services/sidebar.service';
import { MonitoringPipComponent } from '../../shared/monitoring-pip/monitoring-pip.component';
import { ReliabilityAlertWidgetComponent } from '../../shared/reliability-alert-widget/reliability-alert-widget.component';
import { ReliabilityAlertsModalComponent } from '../../shared/reliability-alerts-modal/reliability-alerts-modal.component';
import { EventPopupStackComponent } from '../../shared/event-popup-stack/event-popup-stack.component';
import { CameraDetailDrawerComponent } from '../../shared/camera-detail-drawer/camera-detail-drawer.component';
import { ReliabilityAlertService } from '../../../core/services/reliability-alert.service';
import { HostService } from '../../../core/services/host.service';
import { CameraDetailDrawerService } from '../../../core/services/camera-detail-drawer.service';
import { FLOATING_DOCK_METRICS, FloatingDockService } from '../../../core/services/floating-dock.service';
import { keepFloatingPanelsInView } from '../../../core/utils/floating-panel-fit.util';

@Component({
  selector: 'app-dashboard-layout',
  imports: [
    RouterOutlet,
    Sidebar,
    MonitoringPipComponent,
    ReliabilityAlertWidgetComponent,
    ReliabilityAlertsModalComponent,
    EventPopupStackComponent,
    CameraDetailDrawerComponent
  ],
  templateUrl: './dashboard-layout.html',
  styleUrl: './dashboard-layout.css',
})
export class DashboardLayout implements OnInit {
  private sidebarService = inject(SidebarService);
  private reliabilityAlertService = inject(ReliabilityAlertService);
  private hostService = inject(HostService);
  readonly drawer = inject(CameraDetailDrawerService);
  private floatingDock = inject(FloatingDockService);

  readonly isSidebarCollapsed = this.sidebarService.isCollapsed;

  /** La regla en generación está minimizada en la esquina: la campana sube encima de ella (por CSS). */
  readonly isRulePipDocked = this.floatingDock.isRulePipDocked;
  /** Medidas de la columna flotante publicadas como variables CSS para la campana y la ventana de la regla. */
  readonly dock = FLOATING_DOCK_METRICS;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly mainContent = viewChild.required<ElementRef<HTMLElement>>('mainContent');

  constructor() {
    // Menús, selectores y popovers de todas las vistas quedan dentro del área visible (nunca detrás del sidebar)
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const stop = keepFloatingPanelsInView(this.host.nativeElement, { boundary: this.mainContent().nativeElement });
      destroyRef.onDestroy(stop);
    });
  }

  ngOnInit(): void {
    // Carga inicial global de alertas de fiabilidad y hosts del sistema
    this.reliabilityAlertService.loadGlobalAlerts();
    this.hostService.loadAllHosts().subscribe();
  }

  toggleSidebar(): void {
    this.sidebarService.toggleSidebar();
  }
}
