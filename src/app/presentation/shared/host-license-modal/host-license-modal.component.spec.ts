import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Analytic } from '../../../core/domain/entities/analytic.models';
import { Host, HostLicense, computeLicenseQuotas, computeMetadataQuota } from '../../../core/domain/entities/host.models';
import { AnalyticService } from '../../../core/services/analytic.service';
import { HostService } from '../../../core/services/host.service';
import { HostLicenseModalComponent } from './host-license-modal.component';

function buildHost(fingerprint: string, hostname: string, license: HostLicense | null): Host {
  return {
    id: fingerprint, fingerprint, hostname, ipAddress: `10.0.0.${fingerprint.length}`, version: '2.0.0',
    status: 'online', hwInfo: null, gpuInfo: null, license
  };
}

function buildAnalytic(hostFingerprint: string, type: string, cameras: number, status = 'active', metadatos?: unknown): Analytic {
  return {
    id: `${hostFingerprint}-${type}-${status}`, hostFingerprint, type, status, detectionClasses: [],
    targetCameraIds: Array.from({ length: cameras }, (_, i) => `cam-${i}`), targetCameraNames: [],
    parameters: { metadatos }
  };
}

const NORTE = buildHost('FP-N', 'Nodo Norte', {
  tipo: 'permanente', emision: '2026-01-01T00:00:00', features: { 'Cruce de Linea': 4, Aglomeracion: 10 }
});
const SUR = buildHost('FP-SUR', 'Nodo Sur', {
  tipo: 'temporal', emision: '2026-01-01T00:00:00', expiracion: '2027-01-01T00:00:00', features: { 'Cruce de Linea': 6 }
});
const NUEVO = buildHost('FP-NUEVO', 'Nodo Nuevo', null);

const ANALYTICS = [
  buildAnalytic('FP-N', 'cruce_de_linea', 4, 'active', 'si'),
  buildAnalytic('FP-N', 'aglomeracion', 5, 'inactive', 'si'),
  buildAnalytic('FP-SUR', 'cruce_de_linea', 1, 'active', 'si'),
  buildAnalytic('FP-SUR', 'aglomeracion', 3, 'active', 'no'),
  buildAnalytic('FP-NUEVO', 'cruce_de_linea', 2)
];

describe('computeLicenseQuotas', () => {
  it('suma cupos y consumo de los nodos y ordena por consumo', () => {
    expect(computeLicenseQuotas([NORTE, SUR, NUEVO], ANALYTICS)).toEqual([
      { key: 'Cruce de Linea', limit: 10, usage: 5, percentage: 50, level: 'warning' },
      { key: 'Aglomeracion', limit: 10, usage: 0, percentage: 0, level: 'muted' }
    ]);
  });

  it('con un solo nodo cuenta únicamente sus analíticas', () => {
    const [cruce] = computeLicenseQuotas([NORTE], ANALYTICS);
    expect(cruce).toEqual({ key: 'Cruce de Linea', limit: 4, usage: 4, percentage: 100, level: 'danger' });
  });

  it('un nodo sin licencia no aporta cuotas', () => {
    expect(computeLicenseQuotas([NUEVO], ANALYTICS)).toEqual([]);
  });
});

describe('computeMetadataQuota', () => {
  const withMetadata = (count: number) =>
    Array.from({ length: count }, () => buildAnalytic('FP-N', 'aglomeracion', 3, 'active', 'si'));

  it('cuenta cada analítica con metadatos una vez, activa o no, sobre 500', () => {
    expect(computeMetadataQuota(ANALYTICS)).toMatchObject({ usage: 3, limit: 500, level: 'success' });
  });

  it('usa los mismos umbrales de color que las cuotas y la barra no pasa del 100 %', () => {
    expect([0, 249, 250, 374, 375].map(n => computeMetadataQuota(withMetadata(n)).level)).toEqual([
      'muted', 'success', 'warning', 'warning', 'danger'
    ]);
    expect(computeMetadataQuota(withMetadata(600))).toMatchObject({ usage: 600, percentage: 100 });
  });
});

describe('HostLicenseModalComponent', () => {
  let fixture: ComponentFixture<HostLicenseModalComponent>;
  let root: HTMLElement;
  const allHosts = signal<Host[]>([]);

  beforeEach(() => {
    allHosts.set([SUR, NUEVO, NORTE]);
    TestBed.configureTestingModule({
      imports: [HostLicenseModalComponent],
      providers: [
        { provide: HostService, useValue: { allHosts } },
        { provide: AnalyticService, useValue: { analytics: signal(ANALYTICS) } }
      ]
    });
    fixture = TestBed.createComponent(HostLicenseModalComponent);
    root = fixture.nativeElement;
  });

  const hostButtons = () => [...root.querySelectorAll<HTMLButtonElement>('.license-host-item')];
  const readRatios = (selector: string) =>
    [...root.querySelectorAll(selector)].map(e => e.textContent?.replace(/\s+/g, ' ').trim());
  const ratios = () => readRatios('.license-scroll-wrapper .quota-item-ratio');
  const metadataRatios = () => readRatios('.license-metadata-card .quota-item-ratio');
  const clickHost = (name: string) => {
    hostButtons().find(b => b.textContent?.includes(name))!.click();
    fixture.detectChanges();
  };

  describe('vista general', () => {
    beforeEach(() => fixture.detectChanges());

    it('lista todos los nodos por nombre y muestra el consumo combinado', () => {
      expect(root.querySelector('h4')?.textContent).toContain('Licencias Generales');
      expect(hostButtons().map(b => b.querySelector('.license-host-name')?.textContent)).toEqual([
        'Nodo Norte', 'Nodo Nuevo', 'Nodo Sur'
      ]);
      expect(ratios()).toEqual(['5 / 10', '0 / 10']);
      expect(root.querySelector('.bento-card-license h6')?.textContent).toContain('3 nodos registrados');
      expect(fixture.componentInstance.licenseGroups().map(g => [g.label, g.count])).toEqual([
        ['Permanentes', 1], ['Temporales', 1], ['Sin licencia', 1]
      ]);
      expect([...root.querySelectorAll('.license-summary-table thead th')].map(th => th.textContent)).toEqual([
        'Tipo de licencia', 'Nodos', '% del total'
      ]);
    });

    it('al seleccionar un nodo muestra solo sus datos y al repetir vuelve al total', () => {
      clickHost('Nodo Norte');
      expect(ratios()).toEqual(['4 / 4', '0 / 10']);
      expect(root.textContent).toContain('Licencia permanente');
      expect(hostButtons().map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);

      clickHost('Nodo Sur');
      expect(ratios()).toEqual(['1 / 6']);
      expect(hostButtons().map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true']);

      clickHost('Nodo Sur');
      expect(ratios()).toEqual(['5 / 10', '0 / 10']);
      expect(hostButtons().every(b => b.getAttribute('aria-pressed') === 'false')).toBe(true);
    });

    it('los metadatos activos son el total del sistema aunque se seleccione un nodo', () => {
      expect(root.querySelector('.license-metadata-card')?.textContent).toContain('Metadatos activos');
      expect(metadataRatios()).toEqual(['3 / 500']);
      clickHost('Nodo Sur');
      expect(ratios()).toEqual(['1 / 6']);
      expect(metadataRatios()).toEqual(['3 / 500']);
    });

    it('un nodo sin licencia lo indica en ambos paneles', () => {
      clickHost('Nodo Nuevo');
      expect(root.querySelector('.bento-card-license')?.textContent).toContain('Sin licencia');
      expect(root.querySelector('.license-right-column')?.textContent).toContain('No se encontró información de licencia');
    });

    it('la búsqueda filtra la lista sin perder el nodo seleccionado', () => {
      clickHost('Nodo Sur');
      fixture.componentInstance.searchControl.setValue('NORTE');
      fixture.detectChanges();
      expect(hostButtons().length).toBe(1);
      expect(ratios()).toEqual(['1 / 6']);
    });

    it('si el nodo seleccionado se elimina vuelve al total', () => {
      clickHost('Nodo Norte');
      allHosts.set([SUR, NUEVO]);
      fixture.detectChanges();
      expect(ratios()).toEqual(['1 / 6']);
      expect(root.textContent).toContain('Todos los nodos combinados');
    });
  });

  it('con hostFingerprint muestra la información de ese nodo y no la lista', () => {
    fixture.componentRef.setInput('hostFingerprint', 'FP-SUR');
    fixture.detectChanges();
    expect(root.querySelector('h4')?.textContent).toContain('Licencia del Nodo');
    expect(root.textContent).toContain('Información del Nodo');
    expect(hostButtons()).toEqual([]);
    expect(root.querySelector('.license-metadata-card')).toBeNull();
    expect(ratios()).toEqual(['1 / 6']);
  });

  it('se cierra con Escape y con clic en el fondo, no con clic dentro', () => {
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    fixture.detectChanges();
    const press = (selector: string) => ['mousedown', 'mouseup'].forEach(type =>
      root.querySelector(selector)!.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 })));

    press('.license-modal-card');
    expect(closed).not.toHaveBeenCalled();
    press('.license-modal-overlay');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(closed).toHaveBeenCalledTimes(2);
  });
});
