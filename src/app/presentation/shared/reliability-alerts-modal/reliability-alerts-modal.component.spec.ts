import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Host } from '../../../core/domain/entities/host.models';
import { ReliabilityAlert } from '../../../core/domain/entities/reliability-alert.models';
import { HostService } from '../../../core/services/host.service';
import { ReliabilityAlertService } from '../../../core/services/reliability-alert.service';
import { ReliabilityAlertsModalComponent } from './reliability-alerts-modal.component';

function makeAlert(overrides: Partial<ReliabilityAlert> & { id: string }): ReliabilityAlert {
  return {
    type: 'host_offline',
    typeLabel: 'Nodo desconectado',
    severity: 'critical',
    message: 'Sin conexión',
    dedupeKey: null,
    analyticId: null,
    scheduleId: null,
    commandId: null,
    correlationId: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    resolvedAt: null,
    isResolved: false,
    fingerprintHost: 'fp-1',
    details: {},
    ...overrides
  };
}

describe('ReliabilityAlertsModalComponent (filtros dinámicos facetados)', () => {
  let fixture: ComponentFixture<ReliabilityAlertsModalComponent>;
  let component: ReliabilityAlertsModalComponent;

  const allAlertsSig = signal<ReliabilityAlert[]>([]);
  const activeHostFilterSig = signal<string | null>(null);
  const allHostsSig = signal<Host[]>([
    { id: 'h1', fingerprint: 'fp-1', hostname: 'Nodo Norte', status: 'online' } as Host,
    { id: 'h2', fingerprint: 'fp-2', hostname: 'Nodo Sur', status: 'offline' } as Host
  ]);

  beforeEach(async () => {
    allAlertsSig.set([
      makeAlert({ id: 'a1', fingerprintHost: 'fp-1', severity: 'critical', isResolved: false, type: 'host_offline', typeLabel: 'Nodo desconectado' }),
      makeAlert({ id: 'a2', fingerprintHost: 'fp-1', severity: 'warning', isResolved: true, type: 'high_cpu', typeLabel: 'CPU alta' }),
      makeAlert({ id: 'a3', fingerprintHost: 'fp-2', severity: 'warning', isResolved: false, type: 'stream_drop', typeLabel: 'Caída de stream' }),
      makeAlert({ id: 'a4', fingerprintHost: 'fp-2', severity: 'info', isResolved: true, type: 'high_cpu', typeLabel: 'CPU alta' })
    ]);
    activeHostFilterSig.set(null);

    await TestBed.configureTestingModule({
      imports: [ReliabilityAlertsModalComponent],
      providers: [
        {
          provide: ReliabilityAlertService,
          useValue: {
            isModalOpen: signal(true),
            isLoading: signal(false),
            error: signal<string | null>(null),
            allAlerts: allAlertsSig,
            activeHostFilter: activeHostFilterSig,
            setHostFilter: (fp: string | null) => activeHostFilterSig.set(fp),
            closeModal: vi.fn(),
            loadGlobalAlerts: vi.fn(),
            getSeverityLabel: (s: string) => s
          }
        },
        {
          provide: HostService,
          useValue: {
            allHosts: allHostsSig
          }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(ReliabilityAlertsModalComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('recalcula dinámicamente contadores de estado, severidad, tipos y nodos según los otros filtros activos', () => {
    // Inicial: 4 alertas (2 pendientes, 2 resueltas; 1 critical, 2 warning, 1 info)
    expect(component.statusCounts()).toEqual({ total: 4, unresolved: 2, resolved: 2 });
    expect(component.severityCounts()).toEqual({ total: 4, critical: 1, warning: 2, info: 1 });
    expect(component.totalFilteredNodesCount()).toBe(4);
    expect(component.getNodeAlertsCount('fp-1')).toBe(2);
    expect(component.getNodeAlertsCount('fp-2')).toBe(2);

    // Filtrar a "Pendientes": severidad solo cuenta pendientes (1 critical en fp-1, 1 warning en fp-2, 0 info)
    component.alertStatusFilter.set('unresolved');
    fixture.detectChanges();
    expect(component.severityCounts()).toEqual({ total: 2, critical: 1, warning: 1, info: 0 });
    expect(component.availableAlertTypes().map(t => [t.value, t.count])).toEqual([
      ['stream_drop', 1],
      ['host_offline', 1]
    ]);
    expect(component.totalFilteredNodesCount()).toBe(2);
    expect(component.getNodeAlertsCount('fp-1')).toBe(1);
    expect(component.getNodeAlertsCount('fp-2')).toBe(1);

    // Filtrar además por severidad "warning": estado refleja cuántas warning hay resueltas/pendientes (1 pendiente, 1 resuelta)
    component.alertSeverityFilter.set('warning');
    fixture.detectChanges();
    expect(component.statusCounts()).toEqual({ total: 2, unresolved: 1, resolved: 1 });
    expect(component.availableAlertTypes().map(t => [t.value, t.count])).toEqual([
      ['stream_drop', 1]
    ]);
    expect(component.getNodeAlertsCount('fp-1')).toBe(0);
    expect(component.getNodeAlertsCount('fp-2')).toBe(1);
  });

  it('restablece automáticamente alertTypeFilter si deja de existir al cambiar otro filtro', () => {
    component.alertTypeFilter.set('host_offline');
    fixture.detectChanges();
    expect(component.filteredAlerts().map(a => a.id)).toEqual(['a1']);

    // Cambiar a "Resueltas": no existe ninguna alerta resuelta de tipo host_offline
    component.alertStatusFilter.set('resolved');
    fixture.detectChanges();

    expect(component.alertTypeFilter()).toBe('all');
    expect(component.filteredAlerts().map(a => a.id)).toEqual(['a2', 'a4']);
  });

  it('muestra el estado copiado verde sobre el mismo ancho de la insignia fingerprint sin desplazar la cabecera', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    activeHostFilterSig.set('fp-1');
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('.badge-fp-copy') as HTMLElement | null;
    expect(badge).not.toBeNull();

    badge!.click();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();

    expect(writeText).toHaveBeenCalledWith('fp-1');
    expect(badge!.classList.contains('copied-flash')).toBe(true);
    expect((badge!.querySelector('.badge-fp-main') as HTMLElement).style.visibility).toBe('hidden');
    expect(badge!.querySelector('.badge-fp-copied')?.textContent?.trim()).toBe('¡Copiado!');
  });
});
