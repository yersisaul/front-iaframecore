import { Component, effect, inject, signal, OnInit, OnDestroy } from '@angular/core';
import { RouterLink, RouterLinkActive, Router, NavigationEnd } from '@angular/router';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../../core/services/auth.service';
import { AppEnvironment } from '../../../core/config/app-environment';
import { SessionControl } from '../session-control/session-control';
import { AzorLogoComponent } from '../azor-logo/azor-logo.component';
import { SidebarService } from '../../../core/services/sidebar.service';
import { MetadataService } from '../../../core/services/metadata.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { MonitoringStateService } from '../../../core/services/monitoring-state.service';
import { EventService } from '../../../core/services/event.service';
import { playBellChime } from '../../../core/utils/browser-media.util';
import { Subscription } from 'rxjs';
import { filter } from 'rxjs/operators';

@Component({
  selector: 'app-sidebar',
  imports: [CommonModule, RouterLink, RouterLinkActive, SessionControl, AzorLogoComponent],
  templateUrl: './sidebar.html',
  styleUrl: './sidebar.css',
  host: {
    '[class.collapsed]': 'isCollapsed()'
  }
})
export class Sidebar implements OnInit, OnDestroy {
  private authService = inject(AuthService);
  private sidebarService = inject(SidebarService);
  private metadataService = inject(MetadataService);
  private monitoringStateService = inject(MonitoringStateService);
  private eventService = inject(EventService);
  private router = inject(Router);
  readonly permissionsService = inject(PermissionsService);

  readonly currentUser = this.authService.currentUser;
  readonly environment = AppEnvironment;
  readonly isCollapsed = this.sidebarService.isCollapsed;
  readonly availableIndices = this.metadataService.availableIndices;
  readonly unseenMonitoringEventsCount = this.monitoringStateService.unseenEventsCount;
  readonly unseenEventsCount = this.eventService.unseenEventsCount;
  /** La campana de Eventos se balancea con cada aviso; lo que llegue mientras se mueve no reinicia la animación. */
  readonly isEventsBellRinging = signal(false);

  readonly isMetadataOpen = signal(false);
  readonly isListasOpen = signal(false);

  private routerSubscription?: Subscription;

  constructor() {
    let previousCount = this.unseenEventsCount();
    effect(() => {
      const count = this.unseenEventsCount();
      if (count > previousCount) {
        this.isEventsBellRinging.set(true);
        playBellChime();
      }
      previousCount = count;
    });
  }

  ngOnInit(): void {
    // Carga inicial de índices
    this.metadataService.loadAvailableIndices().subscribe();

    // Refrescar conteos en cada navegación completada
    this.routerSubscription = this.router.events.pipe(
      filter(event => event instanceof NavigationEnd)
    ).subscribe(() => {
      this.metadataService.loadAvailableIndices().subscribe();
    });

    // Auto-open submenu if active route is metadata
    if (this.isMetadataActive()) {
      this.isMetadataOpen.set(true);
    }
    // Auto-open submenu if active route is listas
    if (this.isListasActive()) {
      this.isListasOpen.set(true);
    }
  }

  ngOnDestroy(): void {
    this.routerSubscription?.unsubscribe();
    // El sidebar se destruye al cerrar sesión: la siguiente no hereda pendientes de la anterior
    this.eventService.unseenEventsCount.set(0);
  }

  isMetadataActive(): boolean {
    return this.router.url.includes('/dashboard/metadatos');
  }

  isListasActive(): boolean {
    return this.router.url.includes('/dashboard/listas');
  }

  toggleMetadataSubmenu(event: MouseEvent): void {
    event.stopPropagation();
    if (this.isCollapsed()) {
      this.sidebarService.toggleSidebar();
      this.isMetadataOpen.set(true);
    } else {
      this.isMetadataOpen.update(v => !v);
    }
  }

  toggleListasSubmenu(event: MouseEvent): void {
    event.stopPropagation();
    if (this.isCollapsed()) {
      this.sidebarService.toggleSidebar();
      this.isListasOpen.set(true);
    } else {
      this.isListasOpen.update(v => !v);
    }
  }

  toggleSidebar(): void {
    this.sidebarService.toggleSidebar();
  }

  formatCount(val: number): string {
    if (val >= 1000000) {
      const millions = val / 1000000;
      const formatted = millions % 1 === 0 ? millions.toFixed(0) : millions.toFixed(1);
      return `${formatted}M+`;
    }
    return val.toLocaleString('es-ES');
  }
}
