import { Component, OnInit, OnDestroy, AfterViewInit, inject, DestroyRef, signal, computed, HostListener, ViewChild, ElementRef } from '@angular/core';
import { LoggerService } from '../../../core/services/logger.service';
import { ActivatedRoute, Router } from '@angular/router';
import { toObservable, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, Subscription } from 'rxjs';
import { debounceTime } from 'rxjs/operators';
import { MetadataService } from '../../../core/services/metadata.service';
import { SidebarService } from '../../../core/services/sidebar.service';
import {
  MetaIndexName, MetaColor, MetaRecord, MetaPostura, isImageSearchableIndex, isSyntheticImageSearchId
} from '../../../core/domain/entities/metadata.models';
import {
  MetaFilterState, MultiSelectFilterField, MULTI_SELECT_FILTER_FIELDS, DEFAULT_SEARCH_WINDOW_MS, defaultFilterState, filtersForIndex, isFilterAvailable,
  isRecognizedValue, rebaseFilterDraft, sameSelection, similaritySourceOf
} from '../../../core/domain/entities/metadata.filters.models';
import { parseUtcDate } from '../../../core/utils/date-utils';
import { classifyFaceUploadError } from '../../../core/utils/face-upload-error.util';
import { computePeruvianPlateEdit, displayPeruvianPlate, isValidPeruvianPlate } from '../../../core/utils/peru-plate.util';
import { IStorageRepository } from '../../../core/domain/repositories/storage.repository';
import { CommonModule } from '@angular/common';
import { FormsModule, FormControl, ReactiveFormsModule } from '@angular/forms';

import { ListService } from '../../../core/services/list.service';
import { CameraService } from '../../../core/services/camera.service';
import { NxWitnessApiService } from '../../../core/services/nx-witness-api.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { EmptyStateComponent } from '../../shared/empty-state/empty-state.component';
import { PaginationControlsComponent, computeVisiblePages } from '../../shared/pagination-controls/pagination-controls.component';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';
import { SearchInputComponent } from '../../shared/search-input/search-input.component';
import { FilterActionsComponent } from '../../shared/filter-actions/filter-actions.component';
import { CustomSelectComponent, SelectOption } from '../../shared/custom-select/custom-select.component';
import { MediaUrlPipe } from '../../shared/pipes/media-url.pipe';

export type VehicleImageVariant = 'vehicle' | 'plate';

@Component({
  selector: 'app-metadatos',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, EmptyStateComponent, PaginationControlsComponent, PageHeaderComponent, SearchInputComponent, FilterActionsComponent, CustomSelectComponent, MediaUrlPipe],
  templateUrl: './metadatos.html',
  styleUrl: './metadatos.css'
})
export class Metadatos implements OnInit, OnDestroy, AfterViewInit {
  private readonly logger = inject(LoggerService);
  readonly viewWarning = signal<string | null>(null);
  readonly watchlistModalError = signal<string | null>(null);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private metadataService = inject(MetadataService);
  private sidebarService = inject(SidebarService);
  private storageRepository = inject(IStorageRepository);
  private destroyRef = inject(DestroyRef);
  private listService = inject(ListService);
  private cameraService = inject(CameraService);
  private nxWitnessService = inject(NxWitnessApiService);
  public permissionsService = inject(PermissionsService);

  readonly isInNxBrowser = this.nxWitnessService.isInNxBrowser;
  readonly isNxOpening = this.nxWitnessService.isOpening;
  readonly hoveredCardId = signal<string | null>(null);
  readonly hoveredExpandCardId = signal<string | null>(null);

  // Estado del modal de imagen en pantalla completa (Lightbox)
  readonly previewImageRecord = signal<MetaRecord | null>(null);
  readonly previewAspectRatio = signal<number | null>(null);
  readonly selectedImageVariantByRecord = signal<Record<string, VehicleImageVariant>>({});

  // Watchlist Modal Integration
  readonly showAddToWatchlistModal = signal<boolean>(false);
  readonly selectedRecordForWatchlist = signal<any | null>(null);
  readonly selectedWatchlistId = signal<string>('');
  readonly subjectWatchlistName = signal<string>('');
  readonly isWatchlistLoading = this.listService.isLoading;
  readonly watchlists = this.listService.lists;

  // Filtered watchlists based on active metadata category
  readonly compatibleWatchlists = computed(() => {
    const category = this.activeIndex();
    const type = category === 'vehiculos' ? 'plate_recognition' : 'face_recognition';
    return this.watchlists().filter(w => w.list_type === type);
  });

  readonly watchlistSelectOptions = computed<SelectOption[]>(() =>
    this.compatibleWatchlists().map(lst => ({
      value: lst.list_id,
      label: lst.name,
      hint: lst.description || undefined
    }))
  );

  @ViewChild('metadataContainer', { static: false }) metadataContainer!: ElementRef<HTMLDivElement>;
  @ViewChild('imageInput') imageInput!: ElementRef<HTMLInputElement>;
  @ViewChild('plateFilterInput') plateFilterInput?: ElementRef<HTMLInputElement>;

  // Expose signals from service
  readonly activeIndex = this.metadataService.activeIndex;
  readonly supportsImageSearch = computed(() => isImageSearchableIndex(this.activeIndex()));
  readonly records = this.metadataService.records;
  readonly totalRecords = this.metadataService.totalRecords;
  readonly filters = this.metadataService.filters;
  readonly filterOptions = this.metadataService.filterOptions;
  readonly isLoading = this.metadataService.isLoading;
  readonly currentPage = this.metadataService.currentPage;
  readonly pageSize = this.metadataService.pageSize;
  readonly newRecordIds = this.metadataService.newRecordIds;
  readonly bufferedEvents = this.metadataService.bufferedEvents;
  readonly isLivePaused = this.metadataService.isLivePaused;
  readonly totalIsLowerBound = this.metadataService.totalIsLowerBound;
  readonly hasMoreResults = this.metadataService.hasMoreResults;
  readonly searchError = this.metadataService.searchError;
  /** Búsqueda progresiva: resultados recientes en pantalla mientras responde `-historico`. */
  readonly isLoadingHistory = this.metadataService.isLoadingHistory;
  readonly retentionStart = this.metadataService.retentionStart;

  applyBufferedEvents(): void {
    this.metadataService.applyBufferedEvents();
  }

  toggleLivePause(): void {
    this.metadataService.toggleLivePause();
  }

  readonly isSidebarCollapsed = this.sidebarService.isCollapsed;

  // ── Computed Filter Options (100% Dinámicos desde OpenSearch + Selección activa) ──
  readonly tipoObjetoOptions = computed<string[]>(() => {
    const opts = this.filterOptions();
    const dynamic = opts ? opts.tipoObjeto || [] : [];
    const temp = this.tempFilters()?.tipoObjeto || [];
    return Array.from(new Set([...dynamic, ...temp])).filter(Boolean).sort();
  });

  readonly coloresOptions = computed<string[]>(() => {
    const opts = this.filterOptions();
    const dynamic = opts ? opts.colores || [] : [];
    const temp = this.tempFilters()?.colores || [];
    return Array.from(new Set([...dynamic, ...temp])).filter(Boolean).sort();
  });

  readonly posturasOptions = computed<string[]>(() => {
    const opts = this.filterOptions();
    const dynamic = opts ? opts.posturas || [] : [];
    const temp = this.tempFilters()?.posturas || [];
    return Array.from(new Set([...dynamic, ...temp])).filter(Boolean).sort();
  });

  readonly edadesOptions = computed<string[]>(() => {
    const opts = this.filterOptions();
    const dynamic = opts ? opts.edades || [] : [];
    const temp = this.tempFilters()?.edad || [];
    return Array.from(new Set([...dynamic, ...temp])).filter(Boolean).sort();
  });

  readonly generosOptions = computed<string[]>(() => {
    const opts = this.filterOptions();
    const dynamic = opts ? opts.generos || [] : [];
    const temp = this.tempFilters()?.genero || [];
    return Array.from(new Set([...dynamic, ...temp])).filter(Boolean).sort();
  });

  readonly camarasOptions = computed<string[]>(() => {
    const opts = this.filterOptions();
    const dynamic = opts ? opts.camaras || [] : [];
    const systemCameras = this.cameraService.cameras().map((c: any) => c.name).filter(Boolean);
    const temp = this.tempFilters()?.camaras || [];
    return Array.from(new Set([...systemCameras, ...dynamic, ...temp])).filter(Boolean).sort();
  });

  /** Sujetos reconocidos: sin los valores de "sin coincidencia" (misma regla que el filtro de coincidencia). */
  readonly reconocimientosOptions = computed<string[]>(() => {
    const opts = this.filterOptions();
    const dynamic = opts ? opts.reconocimientos || [] : [];
    const temp = this.tempFilters()?.reconocimiento || [];
    return Array.from(new Set([...dynamic, ...temp])).filter(isRecognizedValue).sort();
  });

  /** Marca y modelo (mapping v4): el menú solo aparece cuando el catálogo trae valores o hay selección. */
  readonly marcasOptions = computed<string[]>(() => {
    const dynamic = this.filterOptions()?.marcas || [];
    const temp = this.tempFilters()?.marca || [];
    return Array.from(new Set([...dynamic, ...temp])).filter(Boolean).sort();
  });

  readonly modelosVehiculoOptions = computed<string[]>(() => {
    const dynamic = this.filterOptions()?.modelosVehiculo || [];
    const temp = this.tempFilters()?.modeloVehiculo || [];
    return Array.from(new Set([...dynamic, ...temp])).filter(Boolean).sort();
  });

  /** Búsqueda por imagen activa: su estado vacío es distinto del de los filtros. */
  readonly isImageSearchActive = computed(() => !!(similaritySourceOf(this.filters()) || this.filters().imageSearchUrl));
  /** Registros similares devueltos por el backend, antes de aplicar los demás filtros. */
  readonly imageSearchResultCount = computed(() => this.metadataService.allImageSearchResults().length);

  // ── Pagination conscious of grid ──
  readonly columns = signal(this.getInitialColumns());

  readonly limitOptions = computed(() => {
    const cols = this.columns();
    return [cols * 10, cols * 20, cols * 30];
  });

  // Búsqueda interna del dropdown de cámaras
  readonly cameraSearch = signal<string>('');

  readonly filteredCamarasOptions = computed(() => {
    const q = this.cameraSearch().trim().toLowerCase();
    const all = this.camarasOptions();
    return q ? all.filter(c => c.toLowerCase().includes(q)) : all;
  });

  // Filter drawer/panel visibility
  readonly showFilterPanel = signal<boolean>(true);

  // Active filter dropdown inside the panel
  readonly activeDropdown = signal<string | null>(null);

  // Toggle state to hide/show horizontal filters
  readonly showFilters = signal<boolean>(true);

  // Unified search control
  readonly searchControl = new FormControl('');
  private readonly plateFilterSubject = new Subject<{ value: string; seq: number }>();
  private plateFilterSeq = 0;
  private pendingPlateFilter: string | null = null;
  private lastPlateInputValue = '';

  // Local draft filters state
  readonly tempFilters = signal<MetaFilterState>(rebaseFilterDraft(null, null, this.metadataService.filters()));
  /** Filtros aplicados en la última sincronización: distinguen lo editado sin aplicar en el borrador. */
  private lastAppliedFilters: MetaFilterState | null = null;



  // ── Custom Calendar & Time Picker State ──────────────────────────────────────
  readonly activeCalendarField = signal<'desde' | 'hasta' | null>(null);
  readonly calendarViewMonth = signal<number>(new Date().getMonth());
  readonly calendarViewYear = signal<number>(new Date().getFullYear());

  readonly activeTimeField = signal<'desde' | 'hasta' | null>(null);
  readonly hoursList = Array.from({ length: 24 }, (_, i) => i);
  readonly minutesList = Array.from({ length: 60 }, (_, i) => i);

  // Date strings for calendar picker (YYYY-MM-DD)
  readonly dateDesdeStr = signal<string>('');
  readonly dateHastaStr = signal<string>('');
  // Time strings for time picker (HH:MM)
  readonly timeDesdeStr = signal<string>('00:00');
  readonly timeHastaStr = signal<string>('23:59');
  readonly activeDatePreset = signal<'today' | '24h' | '7d' | null>(null);

  /** Sin rango se busca en todo el historial; cualquier rango (incluido "24h") es un filtro. */
  readonly isDateFilterActive = computed(() => {
    const f = this.tempFilters();
    return !!(f.timestampDesde || f.timestampHasta);
  });

  readonly calendarGrid = computed(() => {
    const month = this.calendarViewMonth();
    const year = this.calendarViewYear();
    const firstDay = new Date(year, month, 1);
    const startDayOfWeek = firstDay.getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const emptyDays = Array.from({ length: startDayOfWeek }, (_, i) => i);
    const days = Array.from({ length: totalDays }, (_, i) => i + 1);
    return { emptyDays, days };
  });

  getMonths(): string[] {
    return [
      'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
      'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
    ];
  }

  openCalendarField(field: 'desde' | 'hasta', event: Event): void {
    event.stopPropagation();
    if (this.activeCalendarField() === field) {
      this.activeCalendarField.set(null);
      return;
    }
    const dateStr = field === 'desde' ? this.dateDesdeStr() : this.dateHastaStr();
    if (dateStr) {
      const parts = dateStr.split('-');
      if (parts.length === 3) {
        const m = parseInt(parts[1], 10) - 1;
        const y = parseInt(parts[0], 10);
        if (!isNaN(m) && m >= 0 && m <= 11) this.calendarViewMonth.set(m);
        if (!isNaN(y)) this.calendarViewYear.set(y);
      }
    } else {
      this.calendarViewMonth.set(new Date().getMonth());
      this.calendarViewYear.set(new Date().getFullYear());
    }
    this.activeCalendarField.set(field);
    this.activeTimeField.set(null);
  }

  selectCalendarDay(day: number): void {
    const field = this.activeCalendarField();
    if (!field || this.isCalendarDayDisabled(day)) return;
    const pad = (n: number) => n.toString().padStart(2, '0');
    const dateStr = `${this.calendarViewYear()}-${pad(this.calendarViewMonth() + 1)}-${pad(day)}`;
    if (field === 'desde') {
      this.dateDesdeStr.set(dateStr);
      this._applyDateTimeToFilter('desde');
    } else {
      this.dateHastaStr.set(dateStr);
      this._applyDateTimeToFilter('hasta');
    }
    this.activeDatePreset.set(null);
    this.activeCalendarField.set(null);
  }

  /** Días anteriores al dato más antiguo retenido o posteriores a hoy no se pueden elegir. */
  isCalendarDayDisabled(day: number): boolean {
    const dayStart = new Date(this.calendarViewYear(), this.calendarViewMonth(), day, 0, 0, 0, 0);
    const dayEnd = new Date(this.calendarViewYear(), this.calendarViewMonth(), day, 23, 59, 59, 999);
    const retention = this.retentionStart();
    if (retention && dayEnd.getTime() < retention.getTime()) return true;
    return dayStart.getTime() > Date.now();
  }

  /** Una fecha "desde" anterior a la retención se ajusta al primer dato disponible. */
  private clampToRetention(date: Date): Date {
    const retention = this.retentionStart();
    return retention && date.getTime() < retention.getTime() ? new Date(retention) : date;
  }

  isCalendarDaySelected(day: number): boolean {
    const field = this.activeCalendarField();
    if (!field) return false;
    const pad = (n: number) => n.toString().padStart(2, '0');
    const target = `${this.calendarViewYear()}-${pad(this.calendarViewMonth() + 1)}-${pad(day)}`;
    return field === 'desde' ? this.dateDesdeStr() === target : this.dateHastaStr() === target;
  }

  prevCalendarMonth(event: Event): void {
    event.stopPropagation();
    const m = this.calendarViewMonth();
    if (m > 0) {
      this.calendarViewMonth.update(v => v - 1);
    } else {
      this.calendarViewMonth.set(11);
      this.calendarViewYear.update(v => v - 1);
    }
  }

  nextCalendarMonth(event: Event): void {
    event.stopPropagation();
    const m = this.calendarViewMonth();
    if (m < 11) {
      this.calendarViewMonth.update(v => v + 1);
    } else {
      this.calendarViewMonth.set(0);
      this.calendarViewYear.update(v => v + 1);
    }
  }

  openTimePickerField(field: 'desde' | 'hasta', event: Event): void {
    event.stopPropagation();
    if (this.activeTimeField() === field) {
      this.activeTimeField.set(null);
      return;
    }
    this.activeTimeField.set(field);
    this.activeCalendarField.set(null);
  }

  private _getTimeParts(timeStr: string): { hour: number; minute: number } {
    if (!timeStr) return { hour: 0, minute: 0 };
    const parts = timeStr.split(':');
    return { hour: parseInt(parts[0], 10) || 0, minute: parseInt(parts[1], 10) || 0 };
  }

  isTimeHourSelected(h: number): boolean {
    const field = this.activeTimeField();
    if (!field) return false;
    const ts = field === 'desde' ? this.timeDesdeStr() : this.timeHastaStr();
    return this._getTimeParts(ts).hour === h;
  }

  isTimeMinuteSelected(m: number): boolean {
    const field = this.activeTimeField();
    if (!field) return false;
    const ts = field === 'desde' ? this.timeDesdeStr() : this.timeHastaStr();
    return this._getTimeParts(ts).minute === m;
  }

  selectTimeHour(h: number): void {
    const field = this.activeTimeField();
    if (!field) return;
    const pad = (n: number) => n.toString().padStart(2, '0');
    const ts = field === 'desde' ? this.timeDesdeStr() : this.timeHastaStr();
    const parts = this._getTimeParts(ts);
    const newTs = `${pad(h)}:${pad(parts.minute)}`;
    if (field === 'desde') { this.timeDesdeStr.set(newTs); this._applyDateTimeToFilter('desde'); }
    else { this.timeHastaStr.set(newTs); this._applyDateTimeToFilter('hasta'); }
    this.activeDatePreset.set(null);
  }

  selectTimeMinute(m: number): void {
    const field = this.activeTimeField();
    if (!field) return;
    const pad = (n: number) => n.toString().padStart(2, '0');
    const ts = field === 'desde' ? this.timeDesdeStr() : this.timeHastaStr();
    const parts = this._getTimeParts(ts);
    const newTs = `${pad(parts.hour)}:${pad(m)}`;
    if (field === 'desde') { this.timeDesdeStr.set(newTs); this._applyDateTimeToFilter('desde'); }
    else { this.timeHastaStr.set(newTs); this._applyDateTimeToFilter('hasta'); }
    this.activeDatePreset.set(null);
  }

  private syncDateTimePickerStrings(desde: Date | null, hasta: Date | null): void {
    const pad = (n: number) => n.toString().padStart(2, '0');
    if (desde) {
      const d = new Date(desde);
      this.dateDesdeStr.set(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
      this.timeDesdeStr.set(`${pad(d.getHours())}:${pad(d.getMinutes())}`);
    } else {
      this.dateDesdeStr.set('');
      this.timeDesdeStr.set('00:00');
    }

    if (hasta) {
      const h = new Date(hasta);
      this.dateHastaStr.set(`${h.getFullYear()}-${pad(h.getMonth() + 1)}-${pad(h.getDate())}`);
      this.timeHastaStr.set(`${pad(h.getHours())}:${pad(h.getMinutes())}`);
    } else {
      this.dateHastaStr.set('');
      this.timeHastaStr.set('23:59');
    }
  }

  private _applyDateTimeToFilter(field: 'desde' | 'hasta'): void {
    const dateStr = field === 'desde' ? this.dateDesdeStr() : this.dateHastaStr();
    const timeStr = field === 'desde' ? this.timeDesdeStr() : this.timeHastaStr();
    if (!dateStr) {
      if (field === 'desde') this.tempFilters.update(f => ({ ...f, timestampDesde: null }));
      else this.tempFilters.update(f => ({ ...f, timestampHasta: null }));
      return;
    }
    const parts = dateStr.split('-');
    if (parts.length !== 3) return;
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    const day = parseInt(parts[2], 10);

    const timeParts = (timeStr || (field === 'desde' ? '00:00' : '23:59')).split(':');
    const hour = parseInt(timeParts[0], 10) || 0;
    const min = parseInt(timeParts[1], 10) || 0;
    const sec = field === 'hasta' ? 59 : 0;

    const date = new Date(year, month, day, hour, min, sec);
    if (isNaN(date.getTime())) return;
    if (field === 'desde') this.tempFilters.update(f => ({ ...f, timestampDesde: this.clampToRetention(date) }));
    else this.tempFilters.update(f => ({ ...f, timestampHasta: date }));
  }

  formatCalendarDateLabel(dateStr: string): string {
    if (!dateStr) return '';
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    const day = parseInt(parts[2], 10);
    const date = new Date(year, month, day);
    return new Intl.DateTimeFormat('es-ES', { weekday: 'short', day: 'numeric', month: 'long' }).format(date);
  }

  // El rango por defecto (últimas 24 h) no cuenta como filtro activo
  readonly hasActiveFilters = computed<boolean>(() => this.metadataService.hasActiveFilters(this.filters()));

  // True only when tempFilters differ from the currently applied filters (dirty state)
  readonly hasPendingFilterChanges = computed(() => {
    const index = this.activeIndex();
    const t = index ? filtersForIndex(index, this.tempFilters()) : this.tempFilters();
    const a = this.filters();

    const datesEqual = (x: Date | null, y: Date | null) => {
      if (x === null && y === null) return true;
      if (x === null || y === null) return false;
      return x.getTime() === y.getTime();
    };

    return MULTI_SELECT_FILTER_FIELDS.some(field => !sameSelection(t[field], a[field])) ||
      t.confiabilidadMin !== a.confiabilidadMin ||
      t.confiabilidadMax !== a.confiabilidadMax ||
      !datesEqual(t.timestampDesde, a.timestampDesde) ||
      !datesEqual(t.timestampHasta, a.timestampHasta) ||
      (t.search || '') !== (a.search || '') ||
      t.coincidenciaFiltro !== (a.coincidenciaFiltro || 'all');
  });

  // Responsive calculations
  private resizeSubject = new Subject<number>();
  private resizeSubscription?: Subscription;
  private resizeObserver?: ResizeObserver;

  /** Filtros vacíos, sin rango de fechas (base de la búsqueda por imagen). */
  private getInitialFilters(): MetaFilterState {
    return defaultFilterState();
  }

  constructor() {
    // Sync service filters to tempFilters
    toObservable(this.filters).pipe(
      takeUntilDestroyed()
    ).subscribe(f => {
      // Texto y placa se aplican al instante: lo demás que el usuario editó sin aplicar se conserva
      const draft = rebaseFilterDraft(this.tempFilters(), this.lastAppliedFilters, f);
      this.lastAppliedFilters = f;
      if (this.pendingPlateFilter !== null) {
        draft.reconocimiento = this.pendingPlateFilter ? [this.pendingPlateFilter] : [];
      }
      this.tempFilters.set(draft);
      const targetSearch = f.search || '';
      if (this.searchControl.value !== targetSearch) {
        this.searchControl.setValue(targetSearch, { emitEvent: false });
      }
      this.syncDateTimePickerStrings(draft.timestampDesde, draft.timestampHasta);
    });

    // Unified search debounce subscriber
    this.searchControl.valueChanges.pipe(
      debounceTime(300),
      takeUntilDestroyed()
    ).subscribe(val => {
      const text = val || '';
      this.tempFilters.update(f => ({ ...f, search: text }));
      this.metadataService.updateFilters({ search: text });
    });

    // Debounce para el filtro de placa en tiempo real (evita sobreescribir el input mientras se edita)
    this.plateFilterSubject.pipe(
      debounceTime(250),
      takeUntilDestroyed()
    ).subscribe(({ value, seq }) => {
      if (seq !== this.plateFilterSeq) return;
      this.pendingPlateFilter = null;
      this.metadataService.updateFilters({ reconocimiento: value ? [value] : [] });
    });
  }

  onImageError(event: Event): void {
    const target = event.target as HTMLImageElement;
    if (!target || !target.src || target.src === window.location.href) {
      return;
    }

    const currentRetries = parseInt(target.getAttribute('data-retry-count') || '0', 10);
    const maxRetries = 2;

    if (currentRetries < maxRetries) {
      target.setAttribute('data-retry-count', String(currentRetries + 1));
      const rawSrc = target.getAttribute('data-src') || target.src;
      const delayMs = (currentRetries + 1) * 600;

      setTimeout(() => {
        try {
          const url = new URL(rawSrc, window.location.href);
          url.searchParams.set('_r', `${Date.now()}`);
          target.src = url.toString();
        } catch {
          target.src = `${rawSrc}${rawSrc.includes('?') ? '&' : '?'}_r=${Date.now()}`;
        }
      }, delayMs);
    } else {
      target.style.display = 'none';
    }
  }

  onImageLoad(event: Event): void {
    const target = event.target as HTMLElement;
    if (target) {
      target.style.display = '';
      target.removeAttribute('data-retry-count');
    }
  }

  ngOnInit(): void {
    this.metadataService.isViewActive.set(true);
    // Load watchlists globally
    this.listService.loadLists().subscribe();

    // Precargar todas las cámaras del sistema para poblar el desplegable de filtro
    this.cameraService.getAllCameras().subscribe();

    // Observe route path parameter (indexName)
    this.route.paramMap.pipe(
      debounceTime(50),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(params => {
      const idx = params.get('indexName') as MetaIndexName;
      if (idx) {
        const indexChanged = this.activeIndex() !== idx;
        // Tamaño real de la grilla si ya está medida: evita una segunda consulta al ajustar columnas
        const pageSize = this.measurePageSize() ?? this.columns() * 10;
        this.metadataService.initializeIndexAndState(idx, 1, pageSize, this.filters());
        if (indexChanged) {
          // El borrador de otra familia no se arrastra: el panel parte de lo aplicado en esta
          this.discardFilterDraft();
        }
      }
    });
  }

  ngAfterViewInit(): void {
    this.resizeSubscription = this.resizeSubject.pipe(
      debounceTime(150)
    ).subscribe(width => {
      this.adjustColumnsAndLimit(width);
    });

    if (typeof ResizeObserver !== 'undefined' && this.metadataContainer) {
      this.resizeObserver = new ResizeObserver(entries => {
        for (const entry of entries) {
          this.resizeSubject.next(entry.contentRect.width);
        }
      });
      this.resizeObserver.observe(this.metadataContainer.nativeElement);
    }

    // Trigger initial adjustment — always sync pageSize to actual columns*10
    // even if column count hasn't changed from the estimate, to fix the 24-record default.
    setTimeout(() => {
      const correctSize = this.measurePageSize();
      if (correctSize !== null && this.metadataService.pageSize() !== correctSize) {
        this.metadataService.setPageSize(correctSize);
      }
    }, 50);
  }

  /** Columnas reales de la grilla × 10 filas; null si el contenedor aún no tiene ancho. */
  private measurePageSize(): number | null {
    const width = this.metadataContainer?.nativeElement?.getBoundingClientRect().width ?? 0;
    if (width <= 0) return null;
    const realCols = Math.max(1, Math.floor((width + 24) / (335 + 24)));
    this.columns.set(realCols);
    return realCols * 10;
  }

  ngOnDestroy(): void {
    this.metadataService.cancelPendingSearch();
    this.metadataService.isViewActive.set(false);
    this.metadataService.activeIndex.set(null);
    this.metadataService.bufferedEvents.set([]);
    this.metadataService.snapshotCutoff.set(null);
    this.metadataService.setLivePaused(true);
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
    }
    if (this.resizeSubscription) {
      this.resizeSubscription.unsubscribe();
    }
  }

  private estimateContainerWidth(): number {
    if (typeof window === 'undefined') return 1200;
    const sidebarWidth = this.isSidebarCollapsed() ? 78 : 260;
    return window.innerWidth - sidebarWidth - 48;
  }

  private getInitialColumns(): number {
    const w = this.estimateContainerWidth();
    return Math.max(1, Math.floor((w + 24) / (335 + 24)));
  }

  private getInitialRows(): number {
    return 3;
  }

  private adjustColumnsAndLimit(containerWidth: number): void {
    if (containerWidth <= 0) return;
    const newCols = Math.max(1, Math.floor((containerWidth + 24) / (335 + 24)));
    const oldCols = this.columns();

    if (newCols !== oldCols) {
      const currentSize = this.pageSize();
      let multiplier = Math.round(currentSize / oldCols);
      if (multiplier !== 10 && multiplier !== 20 && multiplier !== 30) {
        multiplier = 10;
      }
      this.columns.set(newCols);
      const newSize = newCols * multiplier;
      if (this.pageSize() !== newSize) {
        this.metadataService.setPageSize(newSize);
      }
    }
  }

  onLimitChange(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const newLimit = parseInt(select.value, 10);
    this.metadataService.setPageSize(newLimit);
  }

  onLimitValueChange(val: any): void {
    const newLimit = parseInt(val, 10);
    if (!isNaN(newLimit)) {
      this.metadataService.setPageSize(newLimit, true);
    }
  }

  // --- Filter helpers & operations ---

  toggleFilterPanel(): void {
    this.showFilterPanel.update(v => !v);
  }

  toggleFiltersVisibility(): void {
    this.showFilters.update(v => !v);
  }

  toggleDropdown(dropdownName: string, event?: Event): void {
    if (event) event.stopPropagation();
    if (this.activeDropdown() === dropdownName) {
      this.activeDropdown.set(null);
    } else {
      this.activeDropdown.set(dropdownName);
    }
  }

  @HostListener('document:click')
  closeDropdowns(): void {
    this.activeDropdown.set(null);
    this.activeCalendarField.set(null);
    this.activeTimeField.set(null);
  }

  /** El panel vuelve a mostrar exactamente los filtros aplicados. */
  private discardFilterDraft(): void {
    this.lastAppliedFilters = null;
    const draft = rebaseFilterDraft(null, null, this.filters());
    this.tempFilters.set(draft);
    this.syncDateTimePickerStrings(draft.timestampDesde, draft.timestampHasta);
  }

  /** Filtros que existen en la familia activa (misma tabla que usa la consulta). */
  filterAvailable(field: MultiSelectFilterField | 'coincidenciaFiltro'): boolean {
    return isFilterAvailable(this.activeIndex(), field);
  }

  retrySearch(): void {
    this.metadataService.retryLastSearch();
  }

  onResetFilters(): void {
    // Restablecer descarta lo editado sin aplicar, la imagen elegida y los menús abiertos
    this.resetLocalFilterUi(true);
    this.pendingPlateFilter = null;
    this.lastPlateInputValue = '';
    this.plateFilterSeq++;
    // El servicio vuelve al rango por defecto; tempFilters y el calendario se sincronizan desde él
    this.metadataService.resetFilters();
  }

  /**
   * Aplica solo el rango de fechas, conservando el resto del borrador. El rango del borrador se
   * iguala antes a lo aplicado para que la sincronización tome el valor nuevo.
   */
  private applyDateRange(desde: Date | null, hasta: Date | null): void {
    const applied = this.filters();
    this.tempFilters.update(f => ({
      ...f,
      timestampDesde: applied.timestampDesde ? new Date(applied.timestampDesde) : null,
      timestampHasta: applied.timestampHasta ? new Date(applied.timestampHasta) : null
    }));
    this.activeDatePreset.set(null);
    this.activeDropdown.set(null);
    this.metadataService.updateFilters({ timestampDesde: desde, timestampHasta: hasta });
  }

  onApplyFilters(): void {
    this.pendingPlateFilter = null;
    this.plateFilterSeq++;
    this.metadataService.updateFilters(this.tempFilters());
  }

  // Multi-select terms (e.g. tipoObjeto, colores, posturas, camaras, edad, genero, reconocimiento)
  toggleMultiSelectFilter(field: MultiSelectFilterField, value: string): void {
    const currentList = (this.tempFilters()[field] as string[]) || [];
    const newList = currentList.includes(value)
      ? currentList.filter(item => item !== value)
      : [...currentList, value];

    this.tempFilters.update(f => ({ ...f, [field]: newList }));
  }

  selectCoincidenciaFilter(value: 'all' | 'coincidencia' | 'sin_coincidencia'): void {
    this.tempFilters.update(f => ({ ...f, coincidenciaFiltro: value }));
    this.activeDropdown.set(null);
  }

  // --- Filtro de Placa en Tiempo Real (Vehículos - Formato Perú) ---
  isPlateValid(value: string = this.tempFilters().reconocimiento[0] || ''): boolean {
    return value.includes('*') || isValidPeruvianPlate(value);
  }

  onPlateEnter(event: Event): void {
    event.preventDefault();
    const input = event.target as HTMLInputElement;
    const val = input.value.trim();
    this.pendingPlateFilter = null;
    this.plateFilterSeq++;
    this.metadataService.updateFilters({ reconocimiento: val ? [val] : [] });
  }

  onPlateKeyDown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const input = event.target as HTMLInputElement;
    const val = input.value;
    const start = input.selectionStart ?? val.length;
    const end = input.selectionEnd ?? start;
    if (start !== end) return;

    // Si el cursor está justo delante del guion ('-') y pulsa Supr/Delete, borra el carácter siguiente al guion
    if (event.key === 'Delete' && val[start] === '-') {
      event.preventDefault();
      if (start + 1 >= val.length) {
        return;
      }
      const nextRaw = val.slice(0, start) + val.slice(start + 2);
      this.applyPlateEdit(input, nextRaw, start, { keepBeforeHyphen: true });
      return;
    }

    // Si el cursor está justo después del guion ('-') y pulsa Backspace, borra el carácter anterior al guion
    if (event.key === 'Backspace' && start > 1 && val[start - 1] === '-') {
      event.preventDefault();
      const nextRaw = val.slice(0, start - 2) + val.slice(start - 1);
      this.applyPlateEdit(input, nextRaw, start - 2, { keepBeforeHyphen: true });
    }
  }

  onRealtimePlateInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const caret = input.selectionStart ?? input.value.length;
    const inputType = typeof InputEvent !== 'undefined' && event instanceof InputEvent ? event.inputType : undefined;
    this.applyPlateEdit(input, input.value, caret, {
      previousFormatted: this.lastPlateInputValue,
      inputType
    });
  }

  private applyPlateEdit(
    input: HTMLInputElement,
    rawValue: string,
    caretIndex: number,
    options?: { keepBeforeHyphen?: boolean; previousFormatted?: string; inputType?: string }
  ): void {
    const { formatted, nextCaret } = computePeruvianPlateEdit(rawValue, caretIndex, options);

    if (input.value !== formatted) {
      input.value = formatted;
    }
    if (typeof input.setSelectionRange === 'function' && (input.selectionStart !== nextCaret || input.selectionEnd !== nextCaret)) {
      input.setSelectionRange(nextCaret, nextCaret);
    }

    const val = formatted.trim();
    this.lastPlateInputValue = val;
    this.pendingPlateFilter = val;
    this.plateFilterSeq++;
    this.tempFilters.update(f => ({ ...f, reconocimiento: val ? [val] : [] }));
    this.plateFilterSubject.next({ value: val, seq: this.plateFilterSeq });
  }

  clearPlateFilter(event?: Event): void {
    if (event) event.stopPropagation();
    this.pendingPlateFilter = null;
    this.lastPlateInputValue = '';
    this.plateFilterSeq++;
    if (this.plateFilterInput?.nativeElement) {
      this.plateFilterInput.nativeElement.value = '';
    }
    this.tempFilters.update(f => ({ ...f, reconocimiento: [] }));
    // Solo quita la placa: lo demás que esté sin aplicar sigue en el panel
    this.metadataService.updateFilters({ reconocimiento: [] });
    this.activeDropdown.set(null);
  }

  // Range filters
  onConfiabilidadChange(event: Event, type: 'min' | 'max'): void {
    const input = event.target as HTMLInputElement;
    const val = parseFloat(input.value);
    if (!isNaN(val)) {
      if (type === 'min') {
        this.tempFilters.update(f => ({ ...f, confiabilidadMin: val }));
      } else {
        this.tempFilters.update(f => ({ ...f, confiabilidadMax: val }));
      }
    }
  }

  selectConfiabilidadPreset(type: 'all' | 'high' | 'veryHigh'): void {
    if (type === 'all') {
      this.tempFilters.update(f => ({ ...f, confiabilidadMin: 0, confiabilidadMax: 1 }));
    } else if (type === 'high') {
      this.tempFilters.update(f => ({ ...f, confiabilidadMin: 0.7, confiabilidadMax: 1 }));
    } else if (type === 'veryHigh') {
      this.tempFilters.update(f => ({ ...f, confiabilidadMin: 0.9, confiabilidadMax: 1 }));
    }
  }

  onDateChange(event: Event, type: 'desde' | 'hasta'): void {
    const input = event.target as HTMLInputElement;
    const val = input.value ? new Date(input.value) : null;
    if (type === 'desde') {
      this.tempFilters.update(f => ({ ...f, timestampDesde: val }));
    } else {
      this.tempFilters.update(f => ({ ...f, timestampHasta: val }));
    }
  }

  setDatePreset(preset: 'today' | '24h' | '7d' | 'clear'): void {
    const now = new Date();
    const pad = (n: number) => n.toString().padStart(2, '0');
    const toDateStr = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const toTimeStr = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

    if (preset === 'today') {
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
      this.dateDesdeStr.set(toDateStr(todayStart));
      this.timeDesdeStr.set('00:00');
      this.dateHastaStr.set(toDateStr(todayEnd));
      this.timeHastaStr.set('23:59');
      this.tempFilters.update(f => ({ ...f, timestampDesde: todayStart, timestampHasta: todayEnd }));
      this.activeDatePreset.set('today');
    } else if (preset === '24h') {
      // Sin "hasta", para que los metadatos en vivo sigan entrando
      const past24h = this.clampToRetention(new Date(now.getTime() - DEFAULT_SEARCH_WINDOW_MS));
      this.dateDesdeStr.set(toDateStr(past24h));
      this.timeDesdeStr.set(toTimeStr(past24h));
      this.dateHastaStr.set('');
      this.timeHastaStr.set('23:59');
      this.tempFilters.update(f => ({ ...f, timestampDesde: past24h, timestampHasta: null }));
      this.activeDatePreset.set('24h');
    } else if (preset === '7d') {
      // Sin "hasta": un "hasta" igual a ahora descartaría los metadatos en vivo
      const past7d = this.clampToRetention(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000));
      this.dateDesdeStr.set(toDateStr(past7d));
      this.timeDesdeStr.set(toTimeStr(past7d));
      this.dateHastaStr.set('');
      this.timeHastaStr.set('23:59');
      this.tempFilters.update(f => ({ ...f, timestampDesde: past7d, timestampHasta: null }));
      this.activeDatePreset.set('7d');
    } else if (preset === 'clear') {
      // Quitar el filtro de fechas (todo el historial) y aplicarlo al instante
      const applied = this.filters();
      if (!applied.timestampDesde && !applied.timestampHasta) {
        // Ya está aplicado sin rango: solo se descarta la elección sin aplicar, sin repetir la consulta
        this.tempFilters.update(f => ({ ...f, timestampDesde: null, timestampHasta: null }));
        this.syncDateTimePickerStrings(null, null);
        this.activeDatePreset.set(null);
        return;
      }
      this.applyDateRange(null, null);
    }
  }

  onDateRangeChange(range: { desde: Date | null; hasta: Date | null }): void {
    this.tempFilters.update(f => ({
      ...f,
      timestampDesde: range.desde,
      timestampHasta: range.hasta
    }));
  }

  // Pagination controls
  setPage(page: number): void {
    const total = this.totalPages();
    if (page >= 1 && page <= total) {
      this.metadataService.setPage(page);
    }
  }

  nextPage(): void {
    if (this.currentPage() < this.totalPages()) {
      this.metadataService.setPage(this.currentPage() + 1);
    }
  }

  prevPage(): void {
    if (this.currentPage() > 1) {
      this.metadataService.setPage(this.currentPage() - 1);
    }
  }

  totalPages(): number {
    const total = this.totalRecords();
    const size = this.pageSize();
    const counted = total > 0 ? Math.ceil(total / size) : 1;
    if (!this.totalIsLowerBound()) return counted;
    // Con total acotado se puede seguir avanzando mientras OpenSearch devuelva una página siguiente
    return Math.max(counted, this.currentPage() + (this.hasMoreResults() ? 1 : 0));
  }

  readonly visiblePages = computed(() =>
    computeVisiblePages(this.currentPage(), this.totalPages())
  );

  onPageInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    input.value = input.value.replace(/[^0-9]/g, '');
  }

  jumpToPage(event: Event): void {
    const input = event.target as HTMLInputElement;
    const val = parseInt(input.value, 10);
    const total = this.totalPages();
    if (!isNaN(val) && val >= 1 && val <= total) {
      this.setPage(val);
    }
    input.value = '';
  }

  formatTotalRecords(val: number): string {
    if (this.totalIsLowerBound()) {
      return `más de ${val.toLocaleString('es-ES')}`;
    }
    if (val >= 1000000) {
      const millions = val / 1000000;
      const formatted = millions % 1 === 0 ? millions.toFixed(0) : millions.toFixed(1);
      return `${formatted}M+`;
    }
    return val.toLocaleString('es-ES');
  }

  // Utility to format metadata dates nicely
  formatDate(date: any): string {
    if (!date) return '';
    const d = parseUtcDate(date);
    return d.toLocaleString('es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  // Utility to generate a preview color block CSS/style string
  getColorStyle(color: MetaColor): string {
    return `rgb(${color.r}, ${color.g}, ${color.b})`;
  }

  // Helper to determine text color for a color pill (dark text vs light text) based on luminance
  getColorLuminance(r: number, g: number, b: number): number {
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }

  getVisibleColors(record: MetaRecord): MetaColor[] {
    if (!record || !Array.isArray(record.colores)) return [];
    return record.colores
      .filter((c): c is MetaColor => !!c && typeof c.colorText === 'string' && c.colorText.trim().length > 0)
      .slice(0, 3);
  }

  hasCardBadges(record: MetaRecord): boolean {
    return Boolean(
      this.getTipoObjeto(record) ||
      this.getReconocimiento(record) ||
      this.getMarcaModelo(record) ||
      this.getGenero(record) ||
      this.getEdad(record) ||
      this.getPosturas(record).length > 0 ||
      this.getVisibleColors(record).length > 0
    );
  }

  getTimestampString(date: Date | null): string {
    return date ? date.toISOString().slice(0, 16) : '';
  }

  getTipoObjeto(record: MetaRecord): string {
    return ('tipoObjeto' in record) ? (record as any).tipoObjeto : '';
  }

  getEdad(record: MetaRecord): string {
    return ('edad' in record) ? (record as any).edad : '';
  }

  getGenero(record: MetaRecord): string {
    return ('genero' in record) ? (record as any).genero : '';
  }

  getReconocimiento(record: MetaRecord): string {
    return ('reconocimiento' in record) ? (record as any).reconocimiento : '';
  }

  /** Texto de la tarjeta: en vehículos el reconocimiento es la placa; en rostros, un nombre. */
  getReconocimientoLabel(record: MetaRecord): string {
    const value = this.getReconocimiento(record);
    return this.activeIndex() === 'vehiculos' ? displayPeruvianPlate(value, this.getTipoObjeto(record)) : value;
  }

  /** "Marca Modelo" del vehículo; vacío mientras el backend no los calcule. */
  getMarcaModelo(record: MetaRecord): string {
    const r = record as any;
    return [r.marca, r.modeloVehiculo].filter((v: unknown) => typeof v === 'string' && v.trim()).join(' ');
  }

  getPosturas(record: MetaRecord): MetaPostura[] {
    return ('posturas' in record) ? (record as any).posturas : [];
  }

  getConfiabilidadPct(record: MetaRecord): number {
    if (record.confiabilidad === null || record.confiabilidad === undefined) return 0;
    const val = record.confiabilidad > 1 ? record.confiabilidad : record.confiabilidad * 100;
    return Math.round(val);
  }

  onCardMouseEnter(recordId: string, event: MouseEvent): void {
    this.hoveredCardId.set(recordId);
    const card = event.currentTarget as HTMLElement | null;
    if (!card) return;

    const headerBlock = card.querySelector('.card-header-camera') as HTMLElement | null;
    if (!headerBlock) return;

    const titleContainer = headerBlock.querySelector('.card-title-container') as HTMLElement | null;
    const titleEl = headerBlock.querySelector('.card-title') as HTMLElement | null;
    if (!titleEl || !titleContainer) return;

    // 1. Verificar si el título desborda su espacio actual (con la fecha visible)
    const isTruncatedWithDate = titleEl.scrollWidth > titleContainer.clientWidth;

    if (!isTruncatedWithDate) {
      // Si el texto entra perfectamente en el espacio asignado junto a la fecha:
      // No se oculta la fecha ni se activa el marquee.
      headerBlock.classList.remove('camera-title-expand-space', 'camera-title-needs-marquee');
      titleEl.style.removeProperty('--marquee-shift');
      return;
    }

    // 2. Si el texto supera el espacio inicial con la fecha -> ocultamos la fecha para ganar todo el ancho
    headerBlock.classList.add('camera-title-expand-space');

    // Medimos el ancho completo disponible en titleContainer
    const availableFullWidth = titleContainer.clientWidth;

    // 3. Verificar si en el ancho completo expandido el texto ahora entra completo o aún desborda
    if (titleEl.scrollWidth > availableFullWidth) {
      // Sigue sin ser suficiente espacio -> recién aquí se activa el marquee
      const fadeOffset = 24;
      const shift = Math.ceil(titleEl.scrollWidth - availableFullWidth) + fadeOffset;
      titleEl.style.setProperty('--marquee-shift', `-${shift}px`);
      headerBlock.classList.add('camera-title-needs-marquee');
    } else {
      // Ahora entra completo estático sin la fecha -> no necesita marquee
      titleEl.style.removeProperty('--marquee-shift');
      headerBlock.classList.remove('camera-title-needs-marquee');
    }
  }

  onCardMouseLeave(recordId: string, event?: MouseEvent): void {
    if (this.hoveredCardId() === recordId) {
      this.hoveredCardId.set(null);
    }
    if (this.hoveredExpandCardId() === recordId) {
      this.hoveredExpandCardId.set(null);
    }
    if (event?.currentTarget) {
      const card = event.currentTarget as HTMLElement;
      const headerBlock = card.querySelector('.card-header-camera') as HTMLElement | null;
      if (headerBlock) {
        headerBlock.classList.remove('camera-title-expand-space', 'camera-title-needs-marquee');
        const titleEl = headerBlock.querySelector('.card-title') as HTMLElement | null;
        if (titleEl) {
          titleEl.style.removeProperty('--marquee-shift');
        }
      }
    }
  }

  onExpandAreaMouseEnter(recordId: string): void {
    this.hoveredExpandCardId.set(recordId);
  }

  onExpandAreaMouseLeave(recordId: string): void {
    if (this.hoveredExpandCardId() === recordId) {
      this.hoveredExpandCardId.set(null);
    }
  }

  onInternalControlMouseLeave(recordId: string, hasImage: boolean, event: MouseEvent): void {
    if (!hasImage) {
      this.onExpandAreaMouseLeave(recordId);
      return;
    }
    const currentTarget = event.currentTarget as HTMLElement | null;
    const wrapper = currentTarget?.closest('.card-img-wrapper');
    const related = event.relatedTarget as HTMLElement | null;
    const stillInWrapper = !!(wrapper && related && wrapper.contains(related));
    const overInternalControl = !!related?.closest('.vehicle-crop-switcher, .btn-overlay-action');
    if (stillInWrapper && !overInternalControl) {
      this.hoveredExpandCardId.set(recordId);
    } else {
      this.onExpandAreaMouseLeave(recordId);
    }
  }

  toggleSidebar(): void {
    this.sidebarService.toggleSidebar();
  }

  triggerImageUpload(): void {
    if (this.imageInput && this.imageInput.nativeElement) {
      this.imageInput.nativeElement.click();
    }
  }

  private revokeBlobUrlIfNeeded(url: string | null | undefined, preserveUrl?: string): void {
    if (
      url &&
      url !== preserveUrl &&
      url.startsWith('blob:') &&
      typeof URL !== 'undefined' &&
      typeof URL.revokeObjectURL === 'function'
    ) {
      URL.revokeObjectURL(url);
    }
  }

  /** Estado local del panel al restablecer o al iniciar una búsqueda por imagen. */
  private resetLocalFilterUi(clearFileInput: boolean, preserveUrl?: string): void {
    this.revokeBlobUrlIfNeeded(this.tempFilters().imageSearchUrl, preserveUrl);
    this.revokeBlobUrlIfNeeded(this.filters().imageSearchUrl, preserveUrl);
    if (clearFileInput && this.imageInput?.nativeElement) {
      this.imageInput.nativeElement.value = '';
    }
    this.activeDatePreset.set(null);
    this.cameraSearch.set('');
    this.activeDropdown.set(null);
    this.viewWarning.set(null);
    this.lastPlateInputValue = '';
    if (this.plateFilterInput?.nativeElement) {
      this.plateFilterInput.nativeElement.value = '';
    }
    // Se parte de los filtros aplicados: no se conserva el borrador anterior
    this.lastAppliedFilters = null;
    this.searchControl.setValue('', { emitEvent: false });
    this.syncDateTimePickerStrings(null, null);
  }

  onImageSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (!this.supportsImageSearch() || !input.files || input.files.length === 0) {
      return;
    }
    const file = input.files[0];
    const localUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(file)
      : '';

    this.resetLocalFilterUi(false, localUrl || undefined);
    this.tempFilters.set({
      ...this.getInitialFilters(),
      imageSearchUrl: localUrl || null,
      imageFile: file
    });

    this.metadataService.searchByImage(file, localUrl || undefined).subscribe({
      next: () => {
        input.value = '';
      },
      error: (err) => {
        this.logger.error('Error performing image search:', err);
        input.value = '';
      }
    });
  }

  clearImageSearch(): void {
    if (this.imageInput && this.imageInput.nativeElement) {
      this.imageInput.nativeElement.value = '';
    }
    this.revokeBlobUrlIfNeeded(this.tempFilters().imageSearchUrl);
    this.tempFilters.update(f => ({
      ...f,
      imageSearchUrl: null,
      imageFile: null,
      similarToRecordId: null
    }));
    this.metadataService.updateFilters({
      imageSearchUrl: null,
      imageFile: null,
      similarToRecordId: null
    });
  }

  // ── Watchlist Modal Methods ──
  /** La similitud usa el vector guardado del registro: basta con que sea un registro indexado. */
  canSearchSimilar(record: MetaRecord | any): boolean {
    return (
      !!record &&
      isImageSearchableIndex(this.activeIndex()) &&
      typeof record.id === 'string' &&
      record.id.trim().length > 0 &&
      !isSyntheticImageSearchId(record.id)
    );
  }

  canAddToList(record: any): boolean {
    if (!record || !this.permissionsService.hasPermission('Detalles Listas', 'crear')) {
      return false;
    }
    if (this.activeIndex() === 'rostros') {
      const hasEmbedding = Array.isArray(record.embedding) && record.embedding.length > 0;
      const hasImageSource = Boolean(
        (typeof record.imgMinioObjectName === 'string' && record.imgMinioObjectName.trim().length > 0) ||
        (typeof record.urlImg === 'string' && record.urlImg.trim().length > 0)
      );
      return hasEmbedding || hasImageSource;
    }
    if (this.activeIndex() === 'vehiculos') {
      return !!this.getReconocimiento(record);
    }
    return false;
  }

  openAddToListModal(record: any): void {
    if (!this.canAddToList(record)) {
      return;
    }
    this.watchlistModalError.set(null);
    this.selectedRecordForWatchlist.set(record);
    this.selectedWatchlistId.set('');
    // Prefill name if available
    const recName = this.getReconocimiento(record) || '';
    this.subjectWatchlistName.set(recName);
    this.showAddToWatchlistModal.set(true);
  }

  closeAddToListModal(): void {
    this.watchlistModalError.set(null);
    this.showAddToWatchlistModal.set(false);
    this.selectedRecordForWatchlist.set(null);
    this.selectedWatchlistId.set('');
    this.subjectWatchlistName.set('');
  }

  saveRecordToList(): void {
    const listId = this.selectedWatchlistId();
    const record = this.selectedRecordForWatchlist();
    const name = this.subjectWatchlistName();
    const category = this.activeIndex();

    if (!listId || !record) return;

    this.watchlistModalError.set(null);
    const listType = category === 'vehiculos' ? 'plate_recognition' : 'face_recognition';
    this.listService.registerSubjectFromRecord(listId, name, record, listType).subscribe({
      next: () => {
        this.closeAddToListModal();
      },
      error: (err) => {
        this.logger.error('Error registering subject to list:', err);
        const classified = classifyFaceUploadError(err);
        this.watchlistModalError.set(classified.userMessage);
      }
    });
  }

  filtrarPorCoincidencia(record: any): void {
    if (!this.canSearchSimilar(record)) {
      this.viewWarning.set('Este registro no admite la búsqueda de similares.');
      return;
    }
    this.resetLocalFilterUi(true);
    // Los errores de la búsqueda se muestran en el estado de error de la vista (searchError)
    this.metadataService.searchSimilarToRecord(record).subscribe();
  }

  // ── Nx Witness Integration ──
  canOpenInNx(record: any): boolean {
    if (!this.isInNxBrowser() || !record) {
      return false;
    }
    const nxId = record.camaraIdNx || this.resolveCameraNxId(record.camara_id || '', record.camara);
    const tsMs = this.getRecordTimestampMs(record);
    return !!nxId && tsMs !== undefined;
  }

  getDisplayTimestamp(record: { timestampReal?: number; timestamp: Date }): number | Date {
    return this.getRecordTimestampMs(record) ?? record.timestamp;
  }

  private getRecordTimestampMs(record: { timestampReal?: number }): number | undefined {
    if (typeof record.timestampReal === 'number' && Number.isFinite(record.timestampReal) && record.timestampReal > 0) {
      return record.timestampReal;
    }
    return undefined;
  }

  private resolveCameraNxId(camaraId: string, cameraName?: string): string | undefined {
    if (!camaraId && !cameraName) return undefined;
    const cleanId = (camaraId || '').replace(/[{}]/g, '').trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId)) {
      return cleanId;
    }
    const cams = this.cameraService.cameras();
    const byId = cams.find(c => c.id === camaraId);
    if (byId?.nxId) return byId.nxId;
    const byNxId = cams.find(c => (c.nxId || '').replace(/[{}]/g, '').toLowerCase() === cleanId.toLowerCase());
    if (byNxId?.nxId) return byNxId.nxId;
    const targetName = (cameraName || camaraId || '').trim().toLowerCase();
    if (targetName) {
      const byName = cams.find(c => (c.name || '').trim().toLowerCase() === targetName);
      if (byName?.nxId) return byName.nxId;
    }
    return undefined;
  }

  async openInNx(record: any, event?: Event): Promise<void> {
    if (event) {
      event.stopPropagation();
    }
    const nxId = record.camaraIdNx || this.resolveCameraNxId(record.camara_id || '', record.camara);
    if (!nxId) {
      this.logger.warn('[Metadatos] No se encontró identificador de cámara en Nx para el registro:', record);
      return;
    }
    const tsMs = this.getRecordTimestampMs(record);
    if (tsMs === undefined) {
      this.logger.warn('[Metadatos] No se puede abrir en Nx: el registro no cuenta con un timestamp_real válido.');
      return;
    }
    const result = await this.nxWitnessService.openCamera(nxId, record.camara, tsMs);
    if (!result.ok && result.message) {
      this.logger.warn('[Metadatos] Error al abrir cámara en Nx Witness:', result.message);
    }
  }

  // ── Selector de imagen Vehículo / Placa y Lightbox ──
  getPlateCropObjectName(record: MetaRecord | null | undefined): string {
    if (!record || !('imgPlateCropMinioObjectName' in record)) return '';
    return (record.imgPlateCropMinioObjectName || '').trim();
  }

  hasPlateCropImage(record: MetaRecord | null | undefined): boolean {
    return !!this.getPlateCropObjectName(record);
  }

  hasBothVehicleImages(record: MetaRecord | null | undefined): boolean {
    return !!(record && (record.imgMinioObjectName || record.urlImg) && this.hasPlateCropImage(record));
  }

  getSelectedImageVariant(record: MetaRecord | null | undefined): VehicleImageVariant {
    if (!record || !this.hasPlateCropImage(record)) return 'vehicle';
    return this.selectedImageVariantByRecord()[record.id] === 'plate' ? 'plate' : 'vehicle';
  }

  private resolveVariantImageObjectName(record: MetaRecord | null | undefined, variant: VehicleImageVariant): string {
    if (!record) return '';
    const plateObj = this.getPlateCropObjectName(record);
    const vehicleObj = record.imgMinioObjectName || record.urlImg || '';
    if (variant === 'plate' && plateObj) {
      return plateObj;
    }
    return vehicleObj || plateObj;
  }

  getActiveCardImageObjectName(record: MetaRecord | null | undefined): string {
    return this.resolveVariantImageObjectName(record, this.getSelectedImageVariant(record));
  }

  setCardImageVariant(record: MetaRecord, variant: VehicleImageVariant, event?: Event): void {
    event?.stopPropagation();
    const triggerEl = event?.currentTarget as HTMLElement | null;
    const cardImg = triggerEl?.closest('.card-img-wrapper')?.querySelector('img') as HTMLImageElement | null;
    if (cardImg) {
      cardImg.style.display = '';
      cardImg.removeAttribute('data-retry-count');
    }
    const nextVariant: VehicleImageVariant = (variant === 'plate' && this.hasPlateCropImage(record))
      ? 'plate'
      : 'vehicle';
    this.selectedImageVariantByRecord.update(prev => ({
      ...prev,
      [record.id]: nextVariant
    }));
  }

  // ── Modal de Imagen en Pantalla Completa (Lightbox) ──
  openImagePreviewModal(record: MetaRecord, event?: Event): void {
    let initialAspect: number | null = null;
    if (this.getSelectedImageVariant(record) === 'vehicle' && event && event.currentTarget) {
      const btn = event.currentTarget as HTMLElement;
      const cardImg = btn.closest('.card-img-wrapper')?.querySelector('img') as HTMLImageElement | null;
      if (cardImg && cardImg.naturalWidth && cardImg.naturalHeight) {
        initialAspect = cardImg.naturalWidth / cardImg.naturalHeight;
      }
    }
    this.previewAspectRatio.set(initialAspect);
    this.previewImageRecord.set(record);
  }

  closeImagePreviewModal(): void {
    this.previewImageRecord.set(null);
    this.previewAspectRatio.set(null);
  }

  onPreviewImageLoaded(event: Event): void {
    const img = event.target as HTMLImageElement;
    if (img && img.naturalWidth && img.naturalHeight) {
      this.previewAspectRatio.set(img.naturalWidth / img.naturalHeight);
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKeyDown(): void {
    if (this.previewImageRecord()) {
      this.closeImagePreviewModal();
      return;
    }
    this.activeDropdown.set(null);
    this.activeCalendarField.set(null);
    this.activeTimeField.set(null);
  }
}
