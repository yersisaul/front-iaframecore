import { CommonModule } from '@angular/common';
import { Component, DestroyRef, HostListener, computed, inject, input, output, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl } from '@angular/forms';
import { Host, LicenseQuotaLevel, computeLicenseQuotas, computeMetadataQuota } from '../../../core/domain/entities/host.models';
import { AnalyticService } from '../../../core/services/analytic.service';
import { HostService } from '../../../core/services/host.service';
import { LoggerService } from '../../../core/services/logger.service';
import { copyToClipboard } from '../../../core/utils/clipboard.util';
import { SearchInputComponent } from '../search-input/search-input.component';

interface HostSpec {
  label: string;
  icon: string;
  value: string;
}

interface LicenseGroup {
  label: string;
  count: number;
  percentage: number;
  level: LicenseQuotaLevel;
}

/**
 * Licencia y consumo de analíticas. Con `hostFingerprint` muestra ese nodo; sin él, todos los nodos
 * combinados y una lista para ver el consumo de uno solo.
 */
@Component({
  selector: 'app-host-license-modal',
  standalone: true,
  imports: [CommonModule, SearchInputComponent],
  templateUrl: './host-license-modal.component.html',
  styleUrl: './host-license-modal.component.css'
})
export class HostLicenseModalComponent {
  private readonly hostService = inject(HostService);
  private readonly analyticService = inject(AnalyticService);
  private readonly logger = inject(LoggerService);

  readonly analytics = this.analyticService.analytics;

  readonly hostFingerprint = input<string | null>(null);
  readonly isLoading = input<boolean>(false);
  readonly closed = output<void>();

  readonly searchControl = new FormControl('', { nonNullable: true });
  private readonly searchTerm = toSignal(this.searchControl.valueChanges, { initialValue: '' });
  private readonly selectedFingerprint = signal<string | null>(null);

  readonly copiedLabel = signal<string | null>(null);
  private copiedTimeout?: ReturnType<typeof setTimeout>;
  private backdropMouseDownTarget: EventTarget | null = null;

  readonly isGeneral = computed(() => this.hostFingerprint() === null);

  /** Nodo cuyos datos se muestran; `null` cuando se ven todos combinados. */
  readonly activeHost = computed<Host | null>(() => {
    const fingerprint = this.hostFingerprint() ?? this.selectedFingerprint();
    return this.hostService.allHosts().find(h => h.fingerprint === fingerprint) ?? null;
  });

  readonly visibleHosts = computed<Host[]>(() => {
    const term = this.searchTerm().trim().toLowerCase();
    return this.hostService
      .allHosts()
      .filter(h => [h.hostname, h.ipAddress, h.fingerprint].some(value => value.toLowerCase().includes(term)))
      .sort((a, b) => a.hostname.localeCompare(b.hostname, undefined, { numeric: true, sensitivity: 'base' }));
  });

  readonly quotas = computed(() => {
    const host = this.activeHost();
    const generalHosts = this.isGeneral() ? this.hostService.allHosts() : [];
    return computeLicenseQuotas(host ? [host] : generalHosts, this.analytics());
  });

  /** El tope de metadatos es de todo el sistema: no depende del nodo seleccionado. */
  readonly metadataQuota = computed(() => computeMetadataQuota(this.analytics()));

  readonly totalHosts = computed(() => this.hostService.allHosts().length);

  /** Reparto de los nodos según su licencia. */
  readonly licenseGroups = computed<LicenseGroup[]>(() => {
    const types = this.hostService.allHosts().map(h => h.license?.tipo);
    const buildGroup = (label: string, level: LicenseQuotaLevel, type?: string): LicenseGroup => {
      const count = types.filter(t => t === type).length;
      return { label, level, count, percentage: types.length > 0 ? (count / types.length) * 100 : 0 };
    };
    return [
      buildGroup('Permanentes', 'success', 'permanente'),
      buildGroup('Temporales', 'warning', 'temporal'),
      buildGroup('Sin licencia', 'muted')
    ];
  });

  readonly hostSpecs = computed<HostSpec[]>(() => {
    const host = this.activeHost();
    if (!host) return [];
    const { hwInfo: hw, gpuInfo: gpu } = host;

    const specs: HostSpec[] = [
      { label: 'Fingerprint', icon: 'icon-fingerprint', value: host.fingerprint },
      { label: 'Dirección IP', icon: 'icon-wifi', value: host.ipAddress || 'Sin IP' }
    ];
    if (hw) {
      const ram = hw.totalRam ? ` (${hw.totalRam})` : '';
      specs.push({ label: 'Sistema / RAM', icon: 'icon-cpu', value: `${hw.system} ${hw.release}${ram}` });
    }
    if (gpu) {
      const vram = gpu.totalMemory ? ` (${gpu.totalMemory})` : '';
      specs.push({ label: 'Aceleración GPU', icon: 'icon-gpu', value: `${gpu.model || gpu.gpu}${vram}` });
    }
    specs.push({ label: 'Versión Core', icon: 'icon-info-circle', value: `v${host.version}` });
    return specs;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.copiedTimeout));
  }

  isOnline(host: Host): boolean {
    return host.status === 'online' || host.status === 'active';
  }

  toggleHost(fingerprint: string): void {
    this.selectedFingerprint.update(current => (current === fingerprint ? null : fingerprint));
  }

  copySpec(spec: HostSpec): void {
    copyToClipboard(spec.value)
      .then(() => {
        this.copiedLabel.set(spec.label);
        clearTimeout(this.copiedTimeout);
        this.copiedTimeout = setTimeout(() => this.copiedLabel.set(null), 2000);
      })
      .catch(err => this.logger.error('Error al copiar al portapapeles', err));
  }

  @HostListener('document:keydown.escape')
  close(): void {
    this.closed.emit();
  }

  onBackdropMouseDown(event: MouseEvent): void {
    this.backdropMouseDownTarget = event.button === 0 ? event.target : null;
  }

  onBackdropMouseUp(event: MouseEvent): void {
    if (this.backdropMouseDownTarget === event.currentTarget && event.target === event.currentTarget) {
      this.close();
    }
    this.backdropMouseDownTarget = null;
  }
}
