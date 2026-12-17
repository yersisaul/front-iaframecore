import { Component, OnInit, OnDestroy, AfterViewInit, inject, signal, computed, effect, ViewChild, ElementRef, HostListener } from '@angular/core';
import { LoggerService } from '../../../core/services/logger.service';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, Subscription } from 'rxjs';
import { debounceTime, distinctUntilChanged } from 'rxjs/operators';
import { CameraService } from '../../../core/services/camera.service';
import { CameraDetailDrawerService } from '../../../core/services/camera-detail-drawer.service';
import { ScheduleService } from '../../../core/services/schedule.service';
import { AnalyticService } from '../../../core/services/analytic.service';
import { SidebarService } from '../../../core/services/sidebar.service';
import { HostService } from '../../../core/services/host.service';
import { ListService } from '../../../core/services/list.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { MAX_MONITORING_CAMERAS, MonitoringStateService } from '../../../core/services/monitoring-state.service';
import { copyToClipboard } from '../../../core/utils/clipboard.util';
import { getCameraEffectiveStatus, getCameraStatusCssClass, getCameraStatusFilterLabel } from '../../../core/utils/camera-status.utils';
import { Schedule, isAnalyticInSchedule } from '../../../core/domain/entities/schedule.models';
import { Analytic } from '../../../core/domain/entities/analytic.models';
import { Camera } from '../../../core/domain/entities/camera.models';
import { Host } from '../../../core/domain/entities/host.models';
import { alertRelatesToHost } from '../../../core/domain/entities/reliability-alert.models';
import { ReliabilityAlertService } from '../../../core/services/reliability-alert.service';
import { NxWitnessApiService } from '../../../core/services/nx-witness-api.service';
import { CommonModule } from '@angular/common';
import { FormControl } from '@angular/forms';
import { ConfirmDeleteModalComponent } from '../../shared/confirm-delete-modal/confirm-delete-modal.component';
import { HostParametersModalComponent } from '../../shared/host-parameters-modal/host-parameters-modal.component';
import { EmptyStateComponent } from '../../shared/empty-state/empty-state.component';
import { PaginationControlsComponent, computeVisiblePages } from '../../shared/pagination-controls/pagination-controls.component';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';
import { SearchInputComponent } from '../../shared/search-input/search-input.component';
import { ViewModeToggleComponent } from '../../shared/view-mode-toggle/view-mode-toggle.component';
import { FilterActionsComponent } from '../../shared/filter-actions/filter-actions.component';
import { CustomSelectComponent } from '../../shared/custom-select/custom-select.component';
import { HeaderStatsSubtitleComponent } from '../../shared/header-stats-subtitle/header-stats-subtitle.component';
import { CreateCameraModalComponent } from '../../shared/create-camera-modal/create-camera-modal.component';
import { ExportMenuComponent } from '../../shared/export-menu/export-menu.component';
import { exportToCsv, exportToXlsx, ExportColumn } from '../../../core/utils/export-utils';

import {
  buildCameraFilterOptions,
  computeActiveScheduleInfo,
  filterAndSortCameras,
  sortCameraAnalyticsMap
} from './helpers/camaras-filter.util';

import { getAnalyticTypeLabel, normalizeAnalyticType } from '../../../core/utils/analytic-display.util';
@Component({
  selector: 'app-camaras',
  standalone: true,
  imports: [CommonModule, RouterLink, ConfirmDeleteModalComponent, HostParametersModalComponent, EmptyStateComponent, PaginationControlsComponent, PageHeaderComponent, SearchInputComponent, ViewModeToggleComponent, FilterActionsComponent, CustomSelectComponent, HeaderStatsSubtitleComponent, CreateCameraModalComponent, ExportMenuComponent],
  templateUrl: './camaras.html',
  styleUrl: './camaras.css'
})
export class Camaras implements OnInit, OnDestroy, AfterViewInit {
  private readonly logger = inject(LoggerService);
  readonly actionError = signal<string | null>(null);
  // Tipo de analítica: etiqueta y color compartidos (core/utils/analytic-display.util)
  readonly getAnalyticLabel = getAnalyticTypeLabel;

  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private cameraService = inject(CameraService);
  private cameraDrawer = inject(CameraDetailDrawerService);
  private scheduleService = inject(ScheduleService);
  private analyticService = inject(AnalyticService);
  private sidebarService = inject(SidebarService);
  private hostService = inject(HostService);
  private listService = inject(ListService);
  private reliabilityAlertService = inject(ReliabilityAlertService);
  public permissionsService = inject(PermissionsService);
  private monitoringStateService = inject(MonitoringStateService);
  private nxWitnessService = inject(NxWitnessApiService);

  readonly isInNxBrowser = this.nxWitnessService.isInNxBrowser;
  readonly monitoredCameraIds = this.monitoringStateService.monitoredCameraIds;
  /** El lienzo de monitoreo admite hasta `MAX_MONITORING_CAMERAS`; al llegar, solo se puede quitar. */
  readonly canAddToMonitoring = this.monitoringStateService.canAddCamera;
  readonly maxMonitoringCameras = MAX_MONITORING_CAMERAS;

  isCameraInMonitoring(cameraId: string): boolean {
    return this.monitoredCameraIds().has(cameraId);
  }

  toggleCameraMonitoring(camera: Camera, event: MouseEvent): void {
    event.stopPropagation();
    this.monitoringStateService.toggleCameraInMonitoring(camera);
  }

  // ── Hover activo para compatibilidad con Nx Witness (Qt WebEngine) ──────────
  readonly hoveredCameraId = signal<string | null>(null);

  @ViewChild('camerasContainer', { static: false }) camerasContainer!: ElementRef<HTMLDivElement>;

  readonly hostId = signal<string | null>(null);

  readonly cameras = this.cameraService.cameras;
  readonly schedules = this.scheduleService.schedules;
  readonly analytics = this.analyticService.analytics;

  readonly cameraNewIds = this.cameraService.newRecordIds;
  readonly cameraUpdatedIds = this.cameraService.updatedRecordIds;
  readonly cameraDeletingIds = this.cameraService.deletingRecordIds;
  readonly cameraActiveStatusIds = this.cameraService.activeStatusIds;
  readonly cameraInactiveStatusIds = this.cameraService.inactiveStatusIds;

  readonly isLoading = computed(() =>
    this.cameraService.isLoading()
  );

  readonly isSidebarCollapsed = this.sidebarService.isCollapsed;

  readonly showLicenseModal = signal<boolean>(false);
  readonly showCreateCameraModal = signal<boolean>(false);
  readonly viewMode = signal<'cards' | 'list'>('cards');

  // --- Alertas de Fiabilidad del Nodo (Delegadas a ReliabilityAlertService Shared) ---
  openAlertsModal(): void {
    this.reliabilityAlertService.openModal(this.hostId());
  }

  readonly unresolvedAlertsCount = computed(() => {
    const currentHostFp = this.hostId();
    const alerts = this.reliabilityAlertService.allAlerts();
    if (!currentHostFp) return this.reliabilityAlertService.unresolvedCount();
    return alerts.filter(a => alertRelatesToHost(a, currentHostFp) && !a.isResolved).length;
  });

  openCreateCameraModal(): void {
    this.showCreateCameraModal.set(true);
  }

  closeCreateCameraModal(): void {
    this.showCreateCameraModal.set(false);
  }

  onCameraCreated(camera: Camera): void {
    const currentHostFp = this.hostId();
    if (!currentHostFp || currentHostFp === camera.hostFingerprint) {
      this.cameraService.markAsNew(camera.id);
    }
  }
  readonly sortBy = signal<'name' | 'host'>('name');
  readonly sortDirection = signal<'asc' | 'desc'>('asc');

  toggleSortDirection(): void {
    this.sortDirection.update(d => d === 'asc' ? 'desc' : 'asc');
  }

  setSortBy(column: 'name' | 'host'): void {
    if (this.sortBy() === column) {
      this.toggleSortDirection();
    } else {
      this.sortBy.set(column);
      this.sortDirection.set('asc');
    }
  }

  readonly showDeleteHostModal = signal<boolean>(false);
  readonly isDeletingHost = signal<boolean>(false);
  readonly isHostDeleting = computed(() => this.hostId() ? this.hostService.deletingHostIds().has(this.hostId()!) : false);
  private hostDeleteNavTimer: ReturnType<typeof setTimeout> | null = null;
  private hasNavigatedOut = false;

  private scheduleNavigateToNodos(): void {
    if (this.hasNavigatedOut || this.hostDeleteNavTimer) return;
    this.hostDeleteNavTimer = setTimeout(() => {
      this.hostDeleteNavTimer = null;
      this.hasNavigatedOut = true;
      this.router.navigate(['/dashboard/nodos']);
    }, 450);
  }

  openDeleteHostModal(): void {
    this.showDeleteHostModal.set(true);
  }

  closeDeleteHostModal(): void {
    this.showDeleteHostModal.set(false);
  }

  confirmDeleteHost(): void {
    const fingerprint = this.hostId();
    if (!fingerprint) return;

    this.isDeletingHost.set(true);
    this.hostService.deleteHost(fingerprint).subscribe({
      next: () => {
        this.hostService.markAsDeletingHost(fingerprint);
        this.scheduleNavigateToNodos();
        setTimeout(() => {
          this.isDeletingHost.set(false);
          this.closeDeleteHostModal();
        }, 450);
      },
      error: (err) => {
        this.isDeletingHost.set(false);
        this.closeDeleteHostModal();
        this.logger.error('Error deleting host:', err);
        this.actionError.set('Error al eliminar el nodo. Por favor, intente de nuevo.');
      }
    });
  }

  readonly showHostParametersModal = signal<boolean>(false);

  openHostParametersModal(): void {
    this.showHostParametersModal.set(true);
  }

  closeHostParametersModal(): void {
    this.showHostParametersModal.set(false);
  }

  openLicenseModal(): void {
    this.showLicenseModal.set(true);
  }

  readonly isReenrolling = signal<boolean>(false);

  refreshHostToken(): void {
    const fingerprint = this.hostId();
    if (!fingerprint || this.isReenrolling()) return;

    this.isReenrolling.set(true);
    this.actionError.set(null);
    this.hostService.allowReenroll(fingerprint).subscribe({
      next: () => {
        this.isReenrolling.set(false);
      },
      error: (err) => {
        this.isReenrolling.set(false);
        this.logger.error('Error al autorizar re-registro del nodo:', err);
        this.actionError.set('Error al autorizar el re-registro del nodo. Por favor, intente de nuevo.');
      }
    });
  }

  readonly currentHost = computed(() =>
    this.hostService.allHosts().find(h => h.fingerprint === this.hostId())
  );

  readonly license = computed(() => this.currentHost()?.license || null);

  readonly licenseQuotaUsage = computed(() => {
    const usage: Record<string, number> = {};
    const lic = this.license();
    if (lic && lic.features) {
      Object.keys(lic.features).forEach(key => {
        usage[key] = 0;
      });
    }

    this.analytics().filter(analytic => !this.hostId() || analytic.hostFingerprint === this.hostId()).forEach(analytic => {
      if (analytic.status === 'active') {
        const featureKey = this.mapAnalyticTypeToFeatureKey(analytic.type);
        if (featureKey && usage[featureKey] !== undefined) {
          usage[featureKey] += (analytic.targetCameraIds || []).length;
        }
      }
    });

    return usage;
  });

  readonly sortedLicenseFeatures = computed(() => {
    const lic = this.license();
    if (!lic || !lic.features) return [];

    const usage = this.licenseQuotaUsage();
    return Object.entries(lic.features)
      .map(([key, limit]) => ({ key, limit }))
      .sort((a, b) => {
        const usageA = usage[a.key] || 0;
        const usageB = usage[b.key] || 0;
        if (usageB === usageA) {
          return a.key.localeCompare(b.key);
        }
        return usageB - usageA;
      });
  });

  // ── Search control & state ──
  readonly searchControl = new FormControl('', { nonNullable: true });
  readonly searchTerm = signal<string>('');

  // ── Advanced Filters state ──
  // ── Advanced Filters state (Multi-select) ──
  readonly filterStatus = signal<string[]>([]);
  readonly filterHost = signal<string[]>([]);
  readonly filterStreamType = signal<string[]>([]);
  readonly filterDecoder = signal<string[]>([]);
  readonly filterAnalyticType = signal<string[]>([]);
  readonly filterSchedule = signal<string[]>([]);

  // Temp copies shown in the pills (committed on "Aplicar")
  readonly tempFilterStatus = signal<string[]>([]);
  readonly tempFilterHost = signal<string[]>([]);
  readonly tempFilterStreamType = signal<string[]>([]);
  readonly tempFilterDecoder = signal<string[]>([]);
  readonly tempFilterAnalyticType = signal<string[]>([]);
  readonly tempFilterSchedule = signal<string[]>([]);

  private _arraysEqual(a: string[], b: string[]): boolean {
    if (a.length !== b.length) return false;
    const sortedA = [...a].sort();
    const sortedB = [...b].sort();
    return sortedA.every((val, index) => val === sortedB[index]);
  }

  readonly hasPendingFilterChanges = computed<boolean>(() => {
    return !this._arraysEqual(this.tempFilterStatus(), this.filterStatus()) ||
      !this._arraysEqual(this.tempFilterHost(), this.filterHost()) ||
      !this._arraysEqual(this.tempFilterStreamType(), this.filterStreamType()) ||
      !this._arraysEqual(this.tempFilterDecoder(), this.filterDecoder()) ||
      !this._arraysEqual(this.tempFilterAnalyticType(), this.filterAnalyticType()) ||
      !this._arraysEqual(this.tempFilterSchedule(), this.filterSchedule());
  });

  readonly showFilterPanel = signal<boolean>(true);
  readonly activeDropdown = signal<string | null>(null);
  readonly showNodeOptionsDropdown = signal<boolean>(false);
  readonly hostSearch = signal<string>('');

  // ── Control de Visibilidad de Columnas de Tabla ──────────────────────────
  readonly columnVisibility = signal<{ stream: boolean; decoder: boolean }>({
    stream: true,
    decoder: true
  });

  isColumnVisible(column: 'stream' | 'decoder'): boolean {
    return this.columnVisibility()[column];
  }

  readonly hasHiddenColumns = computed<boolean>(() => {
    const v = this.columnVisibility();
    return !v.stream || !v.decoder;
  });

  readonly activeActionColumn = computed<'decoder' | 'stream' | 'add-column'>(() => {
    const v = this.columnVisibility();
    if (v.decoder) return 'decoder';
    if (v.stream) return 'stream';
    return 'add-column';
  });

  readonly hiddenColumnsList = computed<{ key: 'stream' | 'decoder'; label: string }[]>(() => {
    const v = this.columnVisibility();
    const list: { key: 'stream' | 'decoder'; label: string }[] = [];
    if (!v.stream) list.push({ key: 'stream', label: 'Stream' });
    if (!v.decoder) list.push({ key: 'decoder', label: 'Decoder' });
    return list;
  });

  hideColumn(column: 'stream' | 'decoder', event?: Event): void {
    event?.stopPropagation();
    this.columnVisibility.update(v => ({ ...v, [column]: false }));
    this.saveColumnVisibilityToStorage();
  }

  showColumn(column: 'stream' | 'decoder', event?: Event): void {
    event?.stopPropagation();
    this.columnVisibility.update(v => ({ ...v, [column]: true }));
    this.saveColumnVisibilityToStorage();
    if (this.hiddenColumnsList().length === 0) {
      this.activeDropdown.set(null);
    }
  }

  showAllColumns(event?: Event): void {
    event?.stopPropagation();
    this.columnVisibility.set({ stream: true, decoder: true });
    this.saveColumnVisibilityToStorage();
    this.activeDropdown.set(null);
  }

  private loadColumnVisibilityFromStorage(): void {
    try {
      const saved = localStorage.getItem('camaras_table_columns');
      if (saved) {
        const parsed = JSON.parse(saved);
        this.columnVisibility.set({
          stream: parsed.stream !== false,
          decoder: parsed.decoder !== false
        });
      }
    } catch {
      // Ignore storage read error
    }
  }

  private saveColumnVisibilityToStorage(): void {
    try {
      localStorage.setItem('camaras_table_columns', JSON.stringify(this.columnVisibility()));
    } catch {
      // Ignore storage write error
    }
  }

  readonly filteredHostOptions = computed(() => {
    const query = this.hostSearch().trim().toLowerCase();
    const allHosts = this.filterOptions().hosts;
    if (!query) return allHosts;
    return allHosts.filter(h =>
      h.name.toLowerCase().includes(query) ||
      h.fingerprint.toLowerCase().includes(query)
    );
  });

  /** Verifica si una analítica está vinculada a un horario específico */
  isAnalyticRelatedToSchedule(analytic: Analytic, sched: Schedule): boolean {
    return isAnalyticInSchedule(analytic, sched);
  }

  /** Mapa reactivo indexado por ID de cámara para acceso O(1) a sus analíticas sin iterar el arreglo completo */
  readonly rawAnalyticsByCameraId = computed<Map<string, Analytic[]>>(() => {
    const map = new Map<string, Analytic[]>();
    const list = this.analytics();
    const currentHost = this.hostId();
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (currentHost && a.hostFingerprint !== currentHost) continue;
      const targetIds = a.targetCameraIds || [];
      for (let j = 0; j < targetIds.length; j++) {
        const camId = targetIds[j];
        let arr = map.get(camId);
        if (!arr) {
          arr = [];
          map.set(camId, arr);
        }
        arr.push(a);
      }
    }
    return map;
  });

  /** Información precalculada en O(N) del horario activo para resolver coincidencias y ordenamientos en O(1) */
  readonly activeScheduleInfo = computed(() => {
    const schedIds = this.filterSchedule().length > 0 ? this.filterSchedule() : this.tempFilterSchedule();
    return computeActiveScheduleInfo(schedIds, this.schedules(), this.analytics(), this.rawAnalyticsByCameraId());
  });

  /** Mapa preordenado y en caché de analíticas por cámara para renderizado O(1) sin disparar ciclos de detección */
  readonly sortedAnalyticsByCameraId = computed<Map<string, Analytic[]>>(() =>
    sortCameraAnalyticsMap(
      this.rawAnalyticsByCameraId(),
      this.activeScheduleInfo(),
      a => this.isAnalyticActive(a),
      t => this.getAnalyticLabel(t),
      a => this.getAnalyticClassesLabel(a)
    )
  );

  // Opciones de filtro dinámicas (construidas reactivamente a partir de los filtros activos)
  readonly filterOptions = computed(() => {
    const list = this.hostId()
      ? this.cameras().filter(c => c.hostFingerprint === this.hostId())
      : this.cameras();
    return buildCameraFilterOptions(
      list,
      this.analytics(),
      this.schedules(),
      {
        hostId: this.hostId(),
        term: this.searchTerm().trim().toLowerCase(),
        status: this.filterStatus(),
        hostFilter: this.filterHost(),
        streamType: this.filterStreamType(),
        decoder: this.filterDecoder(),
        analyticType: this.filterAnalyticType(),
        schedule: this.filterSchedule(),
        hosts: this.hostService.allHosts(),
        rawAnalyticsByCameraId: this.rawAnalyticsByCameraId(),
        activeScheduleInfo: this.activeScheduleInfo()
      },
      fp => this.getHostName(fp)
    );
  });

  /** Retorna la cantidad de analíticas registradas para un tipo de analítica */
  getAnalyticCount(type: string): number {
    const norm = normalizeAnalyticType(type);
    const counts = this.filterOptions().analyticCounts || {};
    return counts[norm] ?? 0;
  }

  /** Retorna la cantidad de cámaras que tienen al menos 1 analítica asignada a un horario */
  getScheduleCameraCount(schedId: string): number {
    const counts = this.filterOptions().scheduleCounts || {};
    return counts[schedId] ?? 0;
  }

  // Lista de cámaras filtrada reactivamente por el buscador y filtros avanzados
  readonly filteredCameras = computed<Camera[]>(() => {
    const activeSortBy = this.viewMode() === 'cards' ? 'name' : this.sortBy();
    return filterAndSortCameras(
      this.cameras(),
      {
        hostId: this.hostId(),
        term: this.searchTerm().trim().toLowerCase(),
        status: this.filterStatus(),
        hostFilter: this.filterHost(),
        streamType: this.filterStreamType(),
        decoder: this.filterDecoder(),
        analyticType: this.filterAnalyticType(),
        schedule: this.filterSchedule(),
        hosts: this.hostService.allHosts(),
        rawAnalyticsByCameraId: this.rawAnalyticsByCameraId(),
        activeScheduleInfo: this.activeScheduleInfo()
      },
      activeSortBy,
      this.sortDirection(),
      fp => this.getHostName(fp)
    );
  });

  readonly allHosts = this.hostService.allHosts;

  // Lista de analíticas filtradas reactivamente acorde a las cámaras visibles y los filtros de analítica
  readonly filteredAnalyticsList = computed<Analytic[]>(() => {
    const cameras = this.filteredCameras();
    const cameraIds = new Set(cameras.map(c => c.id));
    const analyticTypeFilter = this.filterAnalyticType();
    const scheduleFilter = this.filterSchedule();

    return this.analytics().filter(a => {
      if (this.hostId() && a.hostFingerprint !== this.hostId()) return false;
      const targetsFilteredCamera = (a.targetCameraIds || []).some(id => cameraIds.has(id));
      if (!targetsFilteredCamera) return false;

      if (analyticTypeFilter.length > 0) {
        const normalizedType = normalizeAnalyticType(a.type);
        const matches = analyticTypeFilter.some(at => normalizeAnalyticType(at) === normalizedType);
        if (!matches) {
          return false;
        }
      }

      if (scheduleFilter.length > 0) {
        const matchesSchedule = scheduleFilter.some(schedId => {
          const scheduleObj = this.schedules().find(s => s.id === schedId);
          return scheduleObj ? this.isAnalyticRelatedToSchedule(a, scheduleObj) : false;
        });
        if (!matchesSchedule) {
          return false;
        }
      }

      return true;
    });
  });

  readonly currentPage = signal(1, { equal: () => false });

  // Paginación consciente de la cuadrícula
  readonly columns = signal(this.getInitialColumns());
  readonly limit = signal(this.columns() * 10);

  private copiedTimeout: any;
  readonly copiedRowId = signal<string | null>(null);

  readonly limitOptions = computed(() => {
    const cols = this.columns();
    return [cols * 10, cols * 20, cols * 30];
  });

  // Paginación reactiva calculada en el cliente
  readonly pagedCameras = computed(() => {
    const list = this.filteredCameras();
    const total = this.totalPages();
    const page = Math.min(Math.max(1, this.currentPage()), total);
    const start = (page - 1) * this.limit();
    const end = start + this.limit();
    return list.slice(start, end);
  });

  readonly totalRecords = computed(() => this.filteredCameras().length);

  readonly totalPages = computed(() => {
    const total = this.totalRecords();
    const lim = this.limit();
    return total > 0 ? Math.ceil(total / lim) : 1;
  });

  readonly visiblePages = computed<number[]>(() =>
    computeVisiblePages(this.currentPage(), this.totalPages())
  );

  // Cámara del panel lateral (versión más reciente del store; se conserva al cerrar para el resaltado)
  readonly activeCamera = this.cameraDrawer.camera;

  // Lógica de eliminación de cámara (modal de confirmación)
  readonly showDeleteModal = signal<boolean>(false);
  readonly cameraToDelete = signal<Camera | null>(null);
  readonly isDeletingCamera = signal<boolean>(false);

  private resizeSubject = new Subject<number>();
  private resizeSubscription?: Subscription;
  private resizeObserver?: ResizeObserver;

  private estimateContainerWidth(): number {
    if (typeof window === 'undefined') return 1200;
    const sidebarWidth = this.isSidebarCollapsed() ? 78 : 260;
    return window.innerWidth - sidebarWidth - 48;
  }

  private getInitialColumns(): number {
    const width = this.estimateContainerWidth();
    const columnas = Math.floor((width + 24) / (335 + 24));
    return Math.max(1, columnas);
  }

  constructor() {
    // Auto-ajuste de paginación si se eliminan elementos o se filtran y totalPages se reduce
    effect(() => {
      const total = this.totalPages();
      const current = this.currentPage();
      if (current > total && total > 0) {
        this.currentPage.set(total);
      }
    }, { allowSignalWrites: true });

    effect(() => {
      if (this.isHostDeleting()) {
        this.scheduleNavigateToNodos();
      }
    });

    // Wire searchControl -> searchTerm signal with debounce
    this.searchControl.valueChanges.pipe(
      debounceTime(150),
      distinctUntilChanged(),
      takeUntilDestroyed()
    ).subscribe(val => {
      this.searchTerm.set(val);
      if (this.currentPage() !== 1) {
        this.currentPage.set(1);
      }
    });
  }

  // ── Advanced Filters Drawer Controls ──
  hasActiveFilters(): boolean {
    return this.searchTerm().trim() !== '' ||
      this.filterStatus().length > 0 ||
      this.filterHost().length > 0 ||
      this.filterStreamType().length > 0 ||
      this.filterDecoder().length > 0 ||
      this.filterAnalyticType().length > 0 ||
      this.filterSchedule().length > 0;
  }

  toggleFilterPanel(): void {
    if (!this.showFilterPanel()) {
      // Sync temp copies to active values when opening
      this.tempFilterStatus.set([...this.filterStatus()]);
      this.tempFilterHost.set([...this.filterHost()]);
      this.tempFilterStreamType.set([...this.filterStreamType()]);
      this.tempFilterDecoder.set([...this.filterDecoder()]);
      this.tempFilterAnalyticType.set([...this.filterAnalyticType()]);
      this.tempFilterSchedule.set([...this.filterSchedule()]);
    }
    this.showFilterPanel.update(v => !v);
  }

  applyFilters(): void {
    const validStatuses = new Set(this.filterOptions().status);
    const sanitizedStatus = this.tempFilterStatus().filter(st => validStatuses.has(st));
    this.tempFilterStatus.set(sanitizedStatus);
    this.filterStatus.set(sanitizedStatus);
    this.filterHost.set([...this.tempFilterHost()]);
    this.filterStreamType.set([...this.tempFilterStreamType()]);
    this.filterDecoder.set([...this.tempFilterDecoder()]);
    this.filterAnalyticType.set([...this.tempFilterAnalyticType()]);
    this.filterSchedule.set([...this.tempFilterSchedule()]);
    this.currentPage.set(1);
  }

  resetFilters(): void {
    this.searchControl.setValue('');
    this.searchTerm.set('');
    this.filterStatus.set([]); this.tempFilterStatus.set([]);
    this.filterHost.set([]); this.tempFilterHost.set([]);
    this.filterStreamType.set([]); this.tempFilterStreamType.set([]);
    this.filterDecoder.set([]); this.tempFilterDecoder.set([]);
    this.filterAnalyticType.set([]); this.tempFilterAnalyticType.set([]);
    this.filterSchedule.set([]); this.tempFilterSchedule.set([]);
    this.currentPage.set(1);
    this.activeDropdown.set(null);
  }

  toggleDropdown(dropdown: string, event: Event): void {
    event.stopPropagation();
    if (this.activeDropdown() === dropdown) {
      this.activeDropdown.set(null);
    } else {
      if (dropdown === 'host') {
        this.hostSearch.set('');
      }
      if (dropdown === 'status') {
        const validStatuses = new Set(this.filterOptions().status);
        this.tempFilterStatus.update(current => current.filter(st => validStatuses.has(st)));
      }
      this.activeDropdown.set(dropdown);
    }
  }

  toggleFilterValue(filterName: string, value: string, event?: Event): void {
    if (event) event.stopPropagation();
    const toggleInSig = (sig: import('@angular/core').WritableSignal<string[]>) => {
      const current = sig();
      if (current.includes(value)) {
        sig.set(current.filter(v => v !== value));
      } else {
        sig.set([...current, value]);
      }
    };

    if (filterName === 'status') toggleInSig(this.tempFilterStatus);
    if (filterName === 'host') toggleInSig(this.tempFilterHost);
    if (filterName === 'streamType') toggleInSig(this.tempFilterStreamType);
    if (filterName === 'decoder') toggleInSig(this.tempFilterDecoder);
    if (filterName === 'analyticType') toggleInSig(this.tempFilterAnalyticType);
    if (filterName === 'schedule') toggleInSig(this.tempFilterSchedule);
  }

  getStatusCountSummary(): number {
    const validStatuses = new Set(this.filterOptions().status);
    const selected = this.tempFilterStatus().filter(st => validStatuses.has(st));
    if (selected.length === 0) return this.filterOptions().totalCount;
    return selected.reduce((sum, st) => sum + (this.filterOptions().statusCounts[st] || 0), 0);
  }

  toggleNodeOptionsDropdown(event: Event): void {
    event.stopPropagation();
    this.showNodeOptionsDropdown.update(v => !v);
  }

  @HostListener('document:click')
  closeAllDropdowns(): void {
    this.activeDropdown.set(null);
    this.showNodeOptionsDropdown.set(false);
  }

  @HostListener('document:keydown.escape')
  handleEscapeKey(): void {
    if (this.showLicenseModal()) {
      this.showLicenseModal.set(false);
    }
    if (this.showNodeOptionsDropdown()) {
      this.showNodeOptionsDropdown.set(false);
    }
    if (this.activeDropdown()) {
      this.activeDropdown.set(null);
    }
    if (this.showFilterPanel()) {
      this.showFilterPanel.set(false);
    }
  }

  ngOnInit(): void {
    this.cameraService.isViewActive.set(true);
    this.analyticService.isViewActive.set(true);
    this.scheduleService.isViewActive.set(true);
    this.hostService.isViewActive.set(true);
    this.listService.isViewActive.set(true);

    const savedMode = localStorage.getItem('camaras_view_mode') as 'cards' | 'list';
    if (savedMode) this.viewMode.set(savedMode);
    this.updatePaginationLimit();

    this.loadColumnVisibilityFromStorage();

    const fingerprint = this.route.snapshot.paramMap.get('hostId');
    this.hostId.set(fingerprint);

    // Cargar la lista global de hosts para obtener la licencia
    this.hostService.loadAllHosts().subscribe();

    // Cargar listas de control globales para resolución inmediata de nombres en analíticas
    this.listService.loadLists().subscribe();

    if (fingerprint) {
      // Cargar cámaras del nodo
      this.cameraService.getCamerasByHost(fingerprint).subscribe();

      // Cargar TODOS los horarios globales
      this.scheduleService.getAllSchedules().subscribe();

      // Cargar las analíticas de IA del nodo
      this.analyticService.getAnalyticsByHost(fingerprint).subscribe();
    } else {
      // Cargar todas las cámaras del sistema
      this.cameraService.getAllCameras().subscribe();

      // Cargar TODOS los horarios globales
      this.scheduleService.getAllSchedules().subscribe();

      // Cargar las analíticas de IA globales
      this.analyticService.getAllAnalytics().subscribe();
    }
  }

  ngAfterViewInit(): void {
    this.resizeSubscription = this.resizeSubject.pipe(
      debounceTime(150)
    ).subscribe(width => {
      this.adjustColumnsAndLimit(width);
    });

    if (typeof ResizeObserver !== 'undefined' && this.camerasContainer) {
      this.resizeObserver = new ResizeObserver(entries => {
        for (const entry of entries) {
          this.resizeSubject.next(entry.contentRect.width);
        }
      });
      this.resizeObserver.observe(this.camerasContainer.nativeElement);
    }

    setTimeout(() => this.updatePaginationLimit(), 50);
  }

  ngOnDestroy(): void {
    if (this.hostDeleteNavTimer) {
      clearTimeout(this.hostDeleteNavTimer);
      this.hostDeleteNavTimer = null;
    }
    this.cameraService.isViewActive.set(false);
    this.analyticService.isViewActive.set(false);
    this.scheduleService.isViewActive.set(false);
    this.hostService.isViewActive.set(false);
    this.listService.isViewActive.set(false);
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
    }
    if (this.resizeSubscription) {
      this.resizeSubscription.unsubscribe();
    }
    if (this.copiedTimeout) {
      clearTimeout(this.copiedTimeout);
    }
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.updatePaginationLimit();
  }

  private calculateTableRowsCapacity(): number {
    if (typeof window === 'undefined') return 8;

    const winH = window.innerHeight || document.documentElement.clientHeight || 800;

    // Medición dinámica directa en el DOM independiente del estado del panel de filtros
    const container = (this.camerasContainer?.nativeElement || document) as HTMLElement;
    const headerEl = container.querySelector('app-page-header') as HTMLElement;
    const theadEl = container.querySelector('.nm-table thead') as HTMLElement;
    const sampleRow = container.querySelector('.nm-table-tr') as HTMLElement;

    // 1. Determinar el inicio vertical base del cuerpo de la tabla a partir de la cabecera estándar
    const headerBottom = headerEl ? headerEl.getBoundingClientRect().bottom : 180;
    const theadH = theadEl && theadEl.getBoundingClientRect().height > 0
      ? theadEl.getBoundingClientRect().height
      : 44;
    const baseTableBodyTop = headerBottom + theadH + 16;

    // 2. Determinar la zona de seguridad inferior antes del dock flotante de paginación
    // La barra flotante fija tiene bottom: 0.9rem (~15px) + altura de barra (~48px) + sombra y elevación (~35px)
    // + margen de respiración del contenedor (~32px) y borde/tarjeta de tabla (~20px) = 160px de holgura total
    const bottomClearance = 160;

    const targetBottom = winH - bottomClearance;
    const availableHeight = Math.max(120, targetBottom - baseTableBodyTop);

    // 3. Medir la altura real de una fila en el DOM (incluyendo border-bottom)
    const rowHeight = (sampleRow && sampleRow.getBoundingClientRect().height > 0)
      ? sampleRow.getBoundingClientRect().height
      : 61;

    return Math.max(4, Math.floor(availableHeight / rowHeight));
  }

  private updatePaginationLimit(containerWidth?: number): void {
    if (this.viewMode() === 'list') {
      const tableLimit = this.calculateTableRowsCapacity();
      if (this.limit() !== tableLimit) {
        this.limit.set(tableLimit);
      }
    } else {
      const width = containerWidth ?? (this.camerasContainer?.nativeElement?.clientWidth || this.estimateContainerWidth());
      if (width > 0) {
        const columnas = Math.floor((width + 24) / (335 + 24));
        const newCols = Math.max(1, columnas);
        const oldCols = this.columns();
        let multiplier = Math.round(this.limit() / (oldCols || 1));
        if (multiplier !== 10 && multiplier !== 20 && multiplier !== 30) {
          multiplier = 10;
        }
        if (newCols !== oldCols) {
          this.columns.set(newCols);
        }
        const newLimit = newCols * multiplier;
        if (this.limit() !== newLimit) {
          this.limit.set(newLimit);
        }
      }
    }
  }

  private adjustColumnsAndLimit(containerWidth: number): void {
    if (containerWidth <= 0) return;
    this.updatePaginationLimit(containerWidth);
  }

  setPage(page: number): void {
    if (page >= 1 && page <= this.totalPages()) {
      this.currentPage.set(page);
    }
  }

  onLimitValueChange(val: any): void {
    const newLimit = parseInt(val, 10);
    if (!isNaN(newLimit)) {
      this.limit.set(newLimit);
      this.currentPage.set(1);
    }
  }

  openAiPanel(camera: Camera): void {
    this.cameraDrawer.open(camera, this.hostId());
  }

  closeAiPanel(): void {
    this.cameraDrawer.close();
  }

  // ── Nx Witness Integration ──────────────────────────────────────────────────
  canOpenInNx(camera: Camera): boolean {
    if (!this.isInNxBrowser() || !camera) {
      return false;
    }
    return !!camera.nxId;
  }

  async openInNx(camera: Camera, event?: Event): Promise<void> {
    if (event) {
      event.stopPropagation();
    }
    if (!camera?.nxId) {
      this.logger.warn('[Camaras] La cámara no tiene nxId asociado:', camera);
      return;
    }
    const result = await this.nxWitnessService.openCamera(camera.nxId, camera.name);
    if (!result.ok && result.message) {
      this.logger.warn('[Camaras] Error al abrir cámara en Nx Witness:', result.message);
    }
  }

  openDeleteModal(camera: Camera, event?: Event): void {
    if (event) event.stopPropagation();
    this.cameraToDelete.set(camera);
    this.showDeleteModal.set(true);
  }

  closeDeleteModal(): void {
    this.cameraToDelete.set(null);
    this.showDeleteModal.set(false);
  }

  confirmDeleteCamera(): void {
    const camera = this.cameraToDelete();
    if (!camera) return;

    this.isDeletingCamera.set(true);
    this.cameraService.deleteCamera(camera.id).subscribe({
      next: () => {
        this.isDeletingCamera.set(false);
        this.closeDeleteModal();
        this.closeAiPanel();
      },
      error: (err) => {
        this.logger.error('Error deleting camera:', err);
        this.isDeletingCamera.set(false);
        this.closeDeleteModal();
        this.actionError.set(err?.error?.detail || 'Error al eliminar la cámara. Por favor, intente de nuevo.');
      }
    });
  }

  getHostName(fingerprint: string): string {
    if (!fingerprint) return 'SIN NODO';
    const fpLower = fingerprint.trim().toLowerCase();
    const hosts = this.hostService.allHosts();
    const host = hosts.find(h =>
      (h.fingerprint && h.fingerprint.trim().toLowerCase() === fpLower) ||
      (h.id && h.id.trim().toLowerCase() === fpLower) ||
      (h.hostname && h.hostname.trim().toLowerCase() === fpLower)
    );
    if (host && host.hostname && host.hostname.trim() !== '') {
      return host.hostname;
    }
    if (hosts.length === 1 && hosts[0].hostname && hosts[0].hostname.trim() !== '') {
      return hosts[0].hostname;
    }
    return 'SIN NODO';
  }

  getHostIp(fingerprint: string): string {
    if (!fingerprint) return '-';
    const fpLower = fingerprint.trim().toLowerCase();
    const hosts = this.hostService.allHosts();
    const host = hosts.find(h =>
      (h.fingerprint && h.fingerprint.trim().toLowerCase() === fpLower) ||
      (h.id && h.id.trim().toLowerCase() === fpLower) ||
      (h.hostname && h.hostname.trim().toLowerCase() === fpLower)
    );
    if (host && host.ipAddress && host.ipAddress.trim() !== '') {
      return host.ipAddress;
    }
    if (hosts.length === 1 && hosts[0].ipAddress && hosts[0].ipAddress.trim() !== '') {
      return hosts[0].ipAddress;
    }
    return '-';
  }

  isCameraOnline(camera: Camera | null | undefined): boolean {
    const status = getCameraEffectiveStatus(camera, this.hostService.allHosts());
    return status === 'Online';
  }

  getCameraStatusClass(camera: Camera | null | undefined): string {
    const status = getCameraEffectiveStatus(camera, this.hostService.allHosts());
    return getCameraStatusCssClass(status);
  }

  getCameraStatusLabel(camera: Camera | null | undefined): string {
    return getCameraEffectiveStatus(camera, this.hostService.allHosts());
  }

  getStatusFilterLabel(status: string): string {
    return getCameraStatusFilterLabel(status);
  }

  getStatusCssClass(status: string): string {
    const stLower = status.trim().toLowerCase();
    if (stLower === 'all' || stLower === 'todos') return 'all';
    if (stLower === 'online' || stLower === 'active' || stLower === 'activo') return 'online';
    if (stLower === 'degraded' || stLower === 'degradado') return 'degraded';
    if (stLower === 'recovering' || stLower === 'recuperando') return 'recovering';
    if (stLower === 'pending' || stLower === 'pendiente') return 'pending';
    return 'offline';
  }

  isStatusSelected(tempStatus: string, statusOpt: string): boolean {
    if (tempStatus === statusOpt) return true;
    const tempLower = tempStatus.toLowerCase();
    const optLower = statusOpt.toLowerCase();
    if ((tempLower === 'active' || tempLower === 'online') && (optLower === 'active' || optLower === 'online')) return true;
    if ((tempLower === 'inactive' || tempLower === 'offline') && (optLower === 'inactive' || optLower === 'offline')) return true;
    return tempLower === optLower;
  }

  /** Retorna la cantidad de cámaras correspondientes al estado dado */
  getStatusCount(status: string): number {
    const opts = this.filterOptions();
    if (!status || status === 'all') {
      return opts.totalCount || 0;
    }
    const counts = opts.statusCounts || {};
    if (counts[status] !== undefined) {
      return counts[status];
    }
    const stLower = status.toLowerCase();
    for (const [key, val] of Object.entries(counts)) {
      const keyLower = key.toLowerCase();
      if (this.isStatusSelected(stLower, keyLower)) {
        return val;
      }
    }
    return 0;
  }

  // ── Analíticas ──────────────────────────────────────────────────────────────

  /** Comprueba si una analítica está en estado activo */
  isAnalyticActive(analytic: Analytic): boolean {
    if (!analytic || !analytic.status) return false;
    const s = analytic.status.trim().toLowerCase();
    return s === 'active' || s === 'online' || s === 'activo';
  }

  /** Retorna las analíticas de IA asignadas a una cámara específica (resuelto en O(1) desde caché reactiva) */
  getAnalyticsForCamera(cameraId: string): Analytic[] {
    return this.sortedAnalyticsByCameraId().get(cameraId) || [];
  }

  /** Retorna el texto formateado de clases o nombre de lista de control de la analítica */
  getAnalyticClassesLabel(analytic: Analytic): string | null {
    if (!analytic) return null;

    if (analytic.detectionClasses && analytic.detectionClasses.length > 0) {
      return analytic.detectionClasses.join(', ');
    }

    // Fallback retrocompatible para analíticas antiguas con list_id en parameters
    const params = analytic.parameters || {};
    const listId = params['list_id'] || params['listId'] || params['id_lista'] || params['lista_id'];
    if (listId) {
      const allLists = this.listService.lists();
      const foundList = allLists.find(l => String(l.list_id) === String(listId));
      if (foundList && foundList.name) {
        return foundList.name;
      }
    }

    const directName = params['list_name'] || params['listName'] || params['nombre_lista'];
    if (directName && String(directName).trim()) {
      return String(directName).trim();
    }

    return null;
  }

  // ── Horarios ─────────────────────────────────────────────────────────────────

  // ── Sincronización de Horarios y Control Manual ──────────────────────────────

  mapAnalyticTypeToFeatureKey(type: string): string | null {
    const norm = normalizeAnalyticType(type);
    const featureKeyMap: Record<string, string> = {
      'aglomeracion': 'Aglomeracion',
      'cruce_de_linea': 'Cruce de Linea',
      'objeto_en_area': 'Objeto en area',
      'control_de_aforo': 'Control de aforo',
      'analisis_de_trafico': 'Analisis de trafico',
      'objeto_fuera_de_area': 'Objeto fuera de area',
      'personas_con_objetos': 'Personas con objetos',
      'vigilancia_de_objeto': 'Vigilancia de Objeto',
      'object_detection': 'Vigilancia de Objeto',
      'vigilancia_vehicular': 'Vigilancia vehicular',
      'comportamiento_humano': 'Comportamiento humano',
      'medicion_de_velocidad': 'Medicion de velocidad',
      'permanencia_de_objeto': 'Permanencia de objeto',
      'reconocimiento_facial': 'Reconocimiento facial',
      'face_recognition': 'Reconocimiento facial',
      'cercania_entre_objects': 'Cercania entre objetos',
      'cercania_entre_objetos': 'Cercania entre objetos',
      'reconocimiento_de_placas': 'Reconocimiento de placas',
      'plate_recognition': 'Reconocimiento de placas',
      'license_plate_recognition': 'Reconocimiento de placas',
      'gestion_de_estacionamientos': 'Gestion de estacionamientos'
    };
    return featureKeyMap[norm] ?? null;
  }

  getQuotaPercentage(featureName: string): number {
    const lic = this.license();
    if (!lic || !lic.features) return 0;
    const limit = lic.features[featureName] || 0;
    if (limit <= 0) return 0;
    const usage = this.licenseQuotaUsage()[featureName] || 0;
    return Math.min(100, (usage / limit) * 100);
  }

  getQuotaColorClass(featureName: string): string {
    const lic = this.license();
    if (!lic || !lic.features) return 'muted';
    const limit = lic.features[featureName] || 0;
    const usage = this.licenseQuotaUsage()[featureName] || 0;
    if (usage === 0) return 'muted';
    if (limit <= 0) return 'muted';
    const pct = (usage / limit) * 100;
    if (pct >= 75) return 'danger';
    if (pct >= 50) return 'warning';
    return 'success';
  }

  setViewMode(mode: 'cards' | 'list'): void {
    this.viewMode.set(mode);
    localStorage.setItem('camaras_view_mode', mode);
    this.updatePaginationLimit();
    this.currentPage.set(1);
    setTimeout(() => this.updatePaginationLimit(), 0);
  }

  copyRowContent(value: string, uniqueKey: string): void {
    if (!value) return;
    copyToClipboard(value).then(() => {
      this.copiedRowId.set(uniqueKey);
      if (this.copiedTimeout) clearTimeout(this.copiedTimeout);
      this.copiedTimeout = setTimeout(() => {
        this.copiedRowId.set(null);
      }, 2000);
    }).catch(err => {
      this.logger.error('Error al copiar al portapapeles', err);
    });
  }

  // ── Exportación a Excel (XLSX) y CSV ──────────────────────────────────────────
  private buildCameraExportPayload(): { columns: ExportColumn[]; data: Record<string, any>[]; baseName: string } {
    const columns: ExportColumn[] = [
      { header: 'Estado', key: 'status' },
      { header: 'Nombre de Cámara', key: 'name' },
      { header: 'ID Cámara', key: 'id' },
      { header: 'NX ID', key: 'nxId' },
      { header: 'Modo PTZ', key: 'ptzMode' },
      { header: 'Perfil ONVIF', key: 'selectedProfileToken' },
      { header: 'Nodo', key: 'hostName' },
      { header: 'IP del Nodo', key: 'hostIp' },
      { header: 'Fingerprint Nodo', key: 'hostFingerprint' },
      { header: 'Tipo Stream', key: 'streamType' },
      { header: 'Decoder', key: 'decoder' },
      { header: 'Latitud', key: 'lat' },
      { header: 'Longitud', key: 'lon' },
      { header: 'Analíticas Activas', key: 'analytics' }
    ];

    const data = this.filteredCameras().map(c => {
      const analytics = this.getAnalyticsForCamera(c.id).map(a => this.getAnalyticLabel(a.type)).join(', ');
      return {
        status: this.isCameraOnline(c) ? 'Online' : 'Offline',
        name: c.name,
        id: c.id,
        nxId: c.nxId || 'N/A',
        ptzMode: c.ptzMode ? c.ptzMode.toUpperCase() : 'AUTO',
        selectedProfileToken: c.selectedProfileToken || 'N/A',
        hostName: this.getHostName(c.hostFingerprint),
        hostIp: this.getHostIp(c.hostFingerprint),
        hostFingerprint: c.hostFingerprint,
        streamType: (c.streamType || '').toUpperCase(),
        decoder: (c.decoder || '').toUpperCase(),
        lat: c.location?.lat ?? '',
        lon: c.location?.lon ?? '',
        analytics: analytics || 'Ninguna'
      };
    });

    const hostName = this.currentHost()?.hostname || 'nodo';
    const baseName = this.hostId() ? `reporte_camaras_${hostName}` : 'reporte_todas_las_camaras';
    return { columns, data, baseName };
  }

  exportCamarasXlsx(): void {
    const { columns, data, baseName } = this.buildCameraExportPayload();
    exportToXlsx(`${baseName}.xlsx`, 'Cámaras', columns, data);
  }

  exportCamarasCsv(): void {
    const { columns, data, baseName } = this.buildCameraExportPayload();
    exportToCsv(`${baseName}.csv`, columns, data);
  }

  // ── 2 Capas Lógicas para Título de Cámara en Tarjeta ────────────────────────
  onCameraCardMouseEnter(event: MouseEvent): void {
    const target = event.currentTarget as HTMLElement | null;
    if (!target) return;

    const headerBlock = target.classList.contains('host-header-block')
      ? target
      : target.querySelector('.host-header-block') as HTMLElement | null;
    if (!headerBlock) return;

    const titleEl = headerBlock.querySelector('.host-title') as HTMLElement | null;
    const iconEl = headerBlock.querySelector('.os-avatar-icon') as HTMLElement | null;

    if (!titleEl) return;

    // Al hacer hover en la tarjeta, revelamos el botón eliminar y colapsamos los badges
    headerBlock.classList.add('host-title-expand-space');

    // Ancho útil disponible hasta el botón de eliminar (28px ancho + margen de 4px + gaps)
    const iconWidth = iconEl ? iconEl.offsetWidth : 20;
    const deleteBtnWidth = 32;
    const availableFullWidth = headerBlock.clientWidth - iconWidth - deleteBtnWidth - 16;

    if (titleEl.scrollWidth > availableFullWidth) {
      // Si el nombre desborda el espacio hasta el botón -> desplazamiento exacto
      // Offset de 24px para que la última letra pase completamente el gradiente de fade-out
      const fadeOffset = 24;
      const shift = Math.ceil(titleEl.scrollWidth - availableFullWidth) + fadeOffset;
      titleEl.style.setProperty('--marquee-shift', `-${shift}px`);
      headerBlock.classList.add('host-title-needs-marquee');
    } else {
      // Entra completo en el ancho expandido -> mostrar completo estático sin marquee
      titleEl.style.removeProperty('--marquee-shift');
      headerBlock.classList.remove('host-title-needs-marquee');
    }
  }

  onCameraCardMouseLeave(event: MouseEvent): void {
    const target = event.currentTarget as HTMLElement | null;
    if (!target) return;

    const headerBlock = target.classList.contains('host-header-block')
      ? target
      : target.querySelector('.host-header-block') as HTMLElement | null;
    if (headerBlock) {
      headerBlock.classList.remove('host-title-expand-space', 'host-title-needs-marquee');
      const titleEl = headerBlock.querySelector('.host-title') as HTMLElement | null;
      if (titleEl) {
        titleEl.style.removeProperty('--marquee-shift');
      }
    }
  }

}
