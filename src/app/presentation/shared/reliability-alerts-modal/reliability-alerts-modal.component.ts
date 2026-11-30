import {
  Component,
  inject,
  signal,
  computed,
  effect,
  ChangeDetectionStrategy,
  HostListener
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { ReliabilityAlertService } from '../../../core/services/reliability-alert.service';
import { LoggerService } from '../../../core/services/logger.service';
import { HostService } from '../../../core/services/host.service';
import {
  ReliabilityAlert,
  alertRelatesToHost,
  getAlertHostFingerprints
} from '../../../core/domain/entities/reliability-alert.models';
import { copyToClipboard } from '../../../core/utils/clipboard.util';

import { CustomSelectComponent, SelectOption } from '../custom-select/custom-select.component';

@Component({
  selector: 'app-reliability-alerts-modal',
  standalone: true,
  imports: [CommonModule, DatePipe, CustomSelectComponent],
  templateUrl: './reliability-alerts-modal.component.html',
  styleUrl: './reliability-alerts-modal.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ReliabilityAlertsModalComponent {
  private readonly logger = inject(LoggerService);
  readonly alertService = inject(ReliabilityAlertService);
  readonly hostService = inject(HostService);

  // Filtros internos del modal
  readonly alertSeverityFilter = signal<string>('all'); // 'all' | 'critical' | 'warning' | 'info'
  readonly alertStatusFilter = signal<string>('all'); // 'all' | 'unresolved' | 'resolved'
  readonly alertTypeFilter = signal<string>('all');
  readonly isDropdownOpen = signal<boolean>(false);
  readonly expandedAlertDetails = signal<Set<string>>(new Set());
  readonly copiedAlertId = signal<string | null>(null);

  // Lista de hosts disponibles para el filtro de nodos
  readonly availableHosts = computed(() => {
    return this.hostService.allHosts();
  });
  readonly allHosts = this.availableHosts;

  readonly selectedHostOptionValue = computed<string>(() => this.alertService.activeHostFilter() ?? '__ALL__');

  readonly nodeSelectOptions = computed<SelectOption[]>(() => {
    const counts = this.nodeAlertCountsMap();
    const allOption: SelectOption = {
      value: '__ALL__',
      label: 'Todos los nodos',
      icon: 'icon-nodos',
      badge: this.totalFilteredNodesCount(),
      badgeTone: 'neutral'
    };
    const hostOptions: SelectOption[] = this.availableHosts().map(h => {
      const count = counts.get(h.fingerprint) ?? 0;
      const isOnline = h.status === 'online' || h.status === 'active';
      return {
        value: h.fingerprint,
        label: h.hostname || h.fingerprint,
        hint: h.ipAddress || h.fingerprint,
        color: isOnline ? '#10b981' : '#ef4444',
        badge: count > 0 ? count : undefined,
        badgeTone: 'danger'
      };
    });
    return [allOption, ...hostOptions];
  });

  readonly currentSelectedHost = computed(() => {
    const activeFp = this.alertService.activeHostFilter();
    if (!activeFp) return null;
    return this.availableHosts().find(h => h.fingerprint === activeFp) || null;
  });

  getHostName(fingerprint?: string | null): string {
    if (!fingerprint) return 'Sin asignar';
    const host = this.availableHosts().find(h => h.fingerprint === fingerprint);
    return host?.hostname || fingerprint.substring(0, 12) + '...';
  }

  selectHost(fingerprint: string | null): void {
    this.alertService.setHostFilter(fingerprint === '__ALL__' ? null : fingerprint);
  }

  // Alertas filtradas por Nodo seleccionado (considerando tanto fingerprintHost como details.fingerprints)
  readonly hostScopedAlerts = computed(() => {
    const alerts = this.alertService.allAlerts();
    const activeFp = this.alertService.activeHostFilter();
    if (!activeFp) return alerts;
    return alerts.filter(a => alertRelatesToHost(a, activeFp));
  });
  readonly scopedAlerts = this.hostScopedAlerts;

  private matchesStatus(alert: ReliabilityAlert, status: string): boolean {
    if (status === 'unresolved') return !alert.isResolved;
    if (status === 'resolved') return alert.isResolved;
    return true;
  }

  private matchesSeverity(alert: ReliabilityAlert, severity: string): boolean {
    return severity === 'all' || alert.severity === severity;
  }

  private matchesType(alert: ReliabilityAlert, type: string): boolean {
    return type === 'all' || alert.type === type;
  }

  // Faceta: alertas filtradas por Estado + Severidad + Tipo (para contadores de Nodos)
  readonly nodeFacetAlerts = computed(() => {
    const alerts = this.alertService.allAlerts();
    const status = this.alertStatusFilter();
    const severity = this.alertSeverityFilter();
    const type = this.alertTypeFilter();
    return alerts.filter(
      a => this.matchesStatus(a, status) && this.matchesSeverity(a, severity) && this.matchesType(a, type)
    );
  });

  readonly totalFilteredNodesCount = computed(() => this.nodeFacetAlerts().length);

  readonly nodeAlertCountsMap = computed<Map<string, number>>(() => {
    const counts = new Map<string, number>();
    for (const alert of this.nodeFacetAlerts()) {
      const seen = new Set<string>();
      if (alert.fingerprintHost) seen.add(alert.fingerprintHost);
      for (const fp of getAlertHostFingerprints(alert)) {
        if (fp) seen.add(fp);
      }
      for (const fp of seen) {
        counts.set(fp, (counts.get(fp) ?? 0) + 1);
      }
    }
    return counts;
  });

  getNodeAlertsCount(fingerprint: string): number {
    return this.nodeAlertCountsMap().get(fingerprint) ?? 0;
  }

  getAlertAffectedFingerprints(alert: ReliabilityAlert): string[] {
    return getAlertHostFingerprints(alert);
  }

  resetFilters(): void {
    this.alertSeverityFilter.set('all');
    this.alertStatusFilter.set('all');
    this.alertTypeFilter.set('all');
  }

  // Faceta de tipos de alerta: considera Nodo + Estado + Severidad
  readonly availableAlertTypes = computed(() => {
    const status = this.alertStatusFilter();
    const severity = this.alertSeverityFilter();
    const map = new Map<string, { label: string; count: number }>();
    for (const a of this.hostScopedAlerts()) {
      if (!this.matchesStatus(a, status) || !this.matchesSeverity(a, severity) || !a.type) continue;
      const existing = map.get(a.type);
      if (existing) {
        existing.count++;
      } else {
        map.set(a.type, { label: a.typeLabel, count: 1 });
      }
    }
    return Array.from(map.entries())
      .map(([value, entry]) => ({ value, label: entry.label, count: entry.count }))
      .sort((a, b) => a.label.localeCompare(b.label, 'es'));
  });

  readonly alertTypeSelectOptions = computed<SelectOption[]>(() => [
    {
      value: 'all',
      label: 'Todos los tipos',
      icon: 'icon-filter',
      badge: this.statusCounts().total,
      badgeTone: 'neutral'
    },
    ...this.availableAlertTypes().map(t => ({
      value: t.value,
      label: t.label,
      badge: t.count,
      badgeTone: 'primary' as const
    }))
  ]);

  // Faceta de estado: considera Nodo + Severidad + Tipo
  readonly statusCounts = computed(() => {
    const severity = this.alertSeverityFilter();
    const type = this.alertTypeFilter();
    let total = 0;
    let unresolved = 0;
    for (const a of this.hostScopedAlerts()) {
      if (!this.matchesSeverity(a, severity) || !this.matchesType(a, type)) continue;
      total++;
      if (!a.isResolved) unresolved++;
    }
    return { total, unresolved, resolved: total - unresolved };
  });

  // Faceta de severidad: considera Nodo + Estado + Tipo
  readonly severityCounts = computed(() => {
    const status = this.alertStatusFilter();
    const type = this.alertTypeFilter();
    let total = 0;
    let critical = 0;
    let warning = 0;
    let info = 0;
    for (const a of this.hostScopedAlerts()) {
      if (!this.matchesStatus(a, status) || !this.matchesType(a, type)) continue;
      total++;
      if (a.severity === 'critical') critical++;
      else if (a.severity === 'warning') warning++;
      else if (a.severity === 'info') info++;
    }
    return { total, critical, warning, info };
  });

  readonly scopedCounts = computed(() => ({
    ...this.severityCounts(),
    unresolved: this.statusCounts().unresolved,
    resolved: this.statusCounts().resolved
  }));

  private readonly syncValidAlertTypeEffect = effect(() => {
    const selectedType = this.alertTypeFilter();
    if (selectedType === 'all') return;
    const stillValid = this.availableAlertTypes().some(t => t.value === selectedType);
    if (!stillValid) {
      this.alertTypeFilter.set('all');
    }
  });

  // Alertas finales filtradas por estado, severidad y tipo
  readonly filteredAlerts = computed(() => {
    const severity = this.alertSeverityFilter();
    const status = this.alertStatusFilter();
    const type = this.alertTypeFilter();
    return this.hostScopedAlerts().filter(
      a => this.matchesStatus(a, status) && this.matchesSeverity(a, severity) && this.matchesType(a, type)
    );
  });

  onCardClick(event: MouseEvent): void {
    event.stopPropagation();
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.isDropdownOpen()) {
      return;
    }
    this.closeModal();
  }

  closeModal(): void {
    this.alertService.closeModal();
    this.isDropdownOpen.set(false);
  }

  toggleAlertDetails(alertId: string, event?: Event): void {
    if (event) event.stopPropagation();
    this.expandedAlertDetails.update(set => {
      const next = new Set(set);
      if (next.has(alertId)) {
        next.delete(alertId);
      } else {
        next.add(alertId);
      }
      return next;
    });
  }

  copyAlertId(id: string, event?: Event): void {
    if (event) event.stopPropagation();
    if (!id) return;
    copyToClipboard(id)
      .then(() => {
        this.copiedAlertId.set(id);
        setTimeout(() => {
          if (this.copiedAlertId() === id) {
            this.copiedAlertId.set(null);
          }
        }, 2000);
      })
      .catch((err: unknown) => this.logger.error('Error copying alert ID to clipboard:', err));
  }

  getAlertSeverityLabel(severity: string): string {
    return this.alertService.getSeverityLabel(severity);
  }
}
