import { Component, OnInit, OnDestroy, AfterViewInit, inject, DestroyRef, signal, computed, HostListener, ViewChild, ElementRef } from '@angular/core';
import { LoggerService } from '../../../core/services/logger.service';
import { ActivatedRoute, Router } from '@angular/router';
import { toObservable, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, Subscription } from 'rxjs';
import { debounceTime } from 'rxjs/operators';
import { MetadataService } from '../../../core/services/metadata.service';
import { SidebarService } from '../../../core/services/sidebar.service';
import { MetaIndexName, MetaColor, MetaRecord, MetaPostura, isImageSearchableIndex, isSyntheticImageSearchId } from '../../../core/domain/entities/metadata.models';
import { MetaFilterState } from '../../../core/domain/entities/metadata.filters.models';
import { parseUtcDate } from '../../../core/utils/date-utils';
import { classifyFaceUploadError } from '../../../core/utils/face-upload-error.util';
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

  readonly reconocimientosOptions = computed<string[]>(() => {
    const opts = this.filterOptions();
    const dynamic = opts ? opts.reconocimientos || [] : [];
    const temp = this.tempFilters()?.reconocimiento || [];
    const nonMatchTerms = ['desconocid', 'pendient', 'unknown', 'none', 'null', 'sin_coincidencia', 'sin coincidencia', 'no_match', 'no match', 'n/a', '-'];
    return Array.from(new Set([...dynamic, ...temp]))
      .filter(r => Boolean(r) && !nonMatchTerms.some(n => r.toLowerCase().trim().startsWith(n) || r.toLowerCase().trim() === n))
      .sort();
  });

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

  // Local draft filters state
  readonly tempFilters = signal<MetaFilterState>(this.getInitialFilters());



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
    if (!field) return;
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
    if (field === 'desde') this.tempFilters.update(f => ({ ...f, timestampDesde: date }));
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

  // Computed check to see if any filter is active in the service
  readonly hasActiveFilters = computed<boolean>(() => {
    const f = this.filters();
    return f.camaras.length > 0 ||
      f.tipoObjeto.length > 0 ||
      f.edad.length > 0 ||
      f.genero.length > 0 ||
      f.reconocimiento.length > 0 ||
      f.colores.length > 0 ||
      f.posturas.length > 0 ||
      f.confiabilidadMin > 0 ||
      f.confiabilidadMax < 1 ||
      f.timestampDesde !== null ||
      f.timestampHasta !== null ||
      Boolean(f.search && f.search.trim().length > 0) ||
      (f.imageEmbedding !== null && f.imageEmbedding !== undefined) ||
      (f.imageSearchUrl !== null && f.imageSearchUrl !== undefined) ||
      f.coincidenciaFiltro !== 'all';
  });

  readonly hasActiveTempFilters = computed<boolean>(() => {
    const f = this.tempFilters();
    return f.camaras.length > 0 ||
      f.tipoObjeto.length > 0 ||
      f.edad.length > 0 ||
      f.genero.length > 0 ||
      f.reconocimiento.length > 0 ||
      f.colores.length > 0 ||
      f.posturas.length > 0 ||
      f.confiabilidadMin > 0 ||
      f.confiabilidadMax < 1 ||
      f.timestampDesde !== null ||
      f.timestampHasta !== null ||
      Boolean(f.search && f.search.trim().length > 0) ||
      (f.imageEmbedding !== null && f.imageEmbedding !== undefined) ||
      (f.imageSearchUrl !== null && f.imageSearchUrl !== undefined) ||
      f.coincidenciaFiltro !== 'all';
  });

  // True only when tempFilters differ from the currently applied filters (dirty state)
  readonly hasPendingFilterChanges = computed(() => {
    const t = this.tempFilters();
    const a = this.filters();

    const arraysEqual = (x: string[], y: string[]) =>
      x.length === y.length && x.every((v, i) => v === y[i]);

    const datesEqual = (x: Date | null, y: Date | null) => {
      if (x === null && y === null) return true;
      if (x === null || y === null) return false;
      return x.getTime() === y.getTime();
    };

    return !arraysEqual([...t.camaras].sort(), [...a.camaras].sort()) ||
      !arraysEqual([...t.tipoObjeto].sort(), [...a.tipoObjeto].sort()) ||
      !arraysEqual([...t.edad].sort(), [...a.edad].sort()) ||
      !arraysEqual([...t.genero].sort(), [...a.genero].sort()) ||
      !arraysEqual([...t.reconocimiento].sort(), [...a.reconocimiento].sort()) ||
      !arraysEqual([...t.colores].sort(), [...a.colores].sort()) ||
      !arraysEqual([...t.posturas].sort(), [...a.posturas].sort()) ||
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

  private getInitialFilters(): MetaFilterState {
    return {
      camaras: [],
      tipoObjeto: [],
      edad: [],
      genero: [],
      reconocimiento: [],
      colores: [],
      posturas: [],
      confiabilidadMin: 0,
      confiabilidadMax: 1,
      timestampDesde: null,
      timestampHasta: null,
      search: '',
      imageEmbedding: null,
      imageSearchUrl: null,
      imageFile: null,
      coincidenciaFiltro: 'all'
    };
  }

  constructor() {
    // Sync service filters to tempFilters
    toObservable(this.filters).pipe(
      takeUntilDestroyed()
    ).subscribe(f => {
      this.tempFilters.set({
        camaras: [...f.camaras],
        tipoObjeto: [...f.tipoObjeto],
        edad: [...f.edad],
        genero: [...f.genero],
        reconocimiento: this.pendingPlateFilter !== null
          ? (this.pendingPlateFilter ? [this.pendingPlateFilter] : [])
          : [...f.reconocimiento],
        colores: [...f.colores],
        posturas: [...f.posturas],
        confiabilidadMin: f.confiabilidadMin,
        confiabilidadMax: f.confiabilidadMax,
        timestampDesde: f.timestampDesde ? new Date(f.timestampDesde) : null,
        timestampHasta: f.timestampHasta ? new Date(f.timestampHasta) : null,
        search: f.search || '',
        imageEmbedding: f.imageEmbedding || null,
        imageSearchUrl: f.imageSearchUrl || null,
        imageFile: f.imageFile || null,
        coincidenciaFiltro: f.coincidenciaFiltro || 'all'
      });
      const targetSearch = f.search || '';
      if (this.searchControl.value !== targetSearch) {
        this.searchControl.setValue(targetSearch, { emitEvent: false });
      }
      this.syncDateTimePickerStrings(f.timestampDesde, f.timestampHasta);
    });

    // Unified search debounce subscriber
    this.searchControl.valueChanges.pipe(
      debounceTime(300),
      takeUntilDestroyed()
    ).subscribe(val => {
      const text = val || '';
      this.tempFilters.update(f => ({ ...f, search: text }));
      this.metadataService.updateFilters({ search: text });
      this.metadataService.setPage(1);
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
        const estimatedSize = this.columns() * 10;
        this.metadataService.initializeIndexAndState(idx, 1, estimatedSize, this.filters());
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
      if (this.metadataContainer) {
        const width = this.metadataContainer.nativeElement.getBoundingClientRect().width;
        if (width > 0) {
          const realCols = Math.max(1, Math.floor((width + 24) / (335 + 24)));
          const correctSize = realCols * 10;
          this.columns.set(realCols);
          if (this.metadataService.pageSize() !== correctSize) {
            this.metadataService.setPageSize(correctSize);
          }
        }
      }
    }, 50);
  }

  ngOnDestroy(): void {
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
      this.metadataService.setPageSize(newLimit);
      this.metadataService.setPage(1);
    }
  }

  private parseFiltersFromParams(params: any): MetaFilterState {
    const camaras = params['camaras'] ? params['camaras'].split(',') : [];
    const tipoObjeto = params['tipoObjeto'] ? params['tipoObjeto'].split(',') : [];
    const edad = params['edad'] ? params['edad'].split(',') : [];
    const genero = params['genero'] ? params['genero'].split(',') : [];
    const reconocimiento = params['reconocimiento'] ? params['reconocimiento'].split(',') : [];
    const colores = params['colores'] ? params['colores'].split(',') : [];
    const posturas = params['posturas'] ? params['posturas'].split(',') : [];
    const confiabilidadMin = params['confiabilidadMin'] ? parseFloat(params['confiabilidadMin']) : 0;
    const confiabilidadMax = params['confiabilidadMax'] ? parseFloat(params['confiabilidadMax']) : 1;
    const timestampDesde = params['desde'] && !isNaN(Date.parse(params['desde'])) ? new Date(params['desde']) : null;
    const timestampHasta = params['hasta'] && !isNaN(Date.parse(params['hasta'])) ? new Date(params['hasta']) : null;
    const search = params['search'] || '';
    const coincidenciaFiltro = params['coincidenciaFiltro'] || 'all';

    return {
      camaras,
      tipoObjeto,
      edad,
      genero,
      reconocimiento,
      colores,
      posturas,
      confiabilidadMin,
      confiabilidadMax,
      timestampDesde,
      timestampHasta,
      search,
      coincidenciaFiltro
    };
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

  onResetFilters(): void {
    this.pendingPlateFilter = null;
    this.plateFilterSeq++;
    this.activeDatePreset.set(null);
    this.searchControl.setValue('', { emitEvent: false });
    this.tempFilters.set(this.getInitialFilters());
    this.syncDateTimePickerStrings(null, null);
    this.metadataService.resetFilters();
    this.metadataService.setPage(1);
  }

  onApplyFilters(): void {
    this.pendingPlateFilter = null;
    this.plateFilterSeq++;
    this.metadataService.updateFilters(this.tempFilters());
    this.metadataService.setPage(1);
  }

  // Multi-select terms (e.g. tipoObjeto, colores, posturas, camaras, edad, genero, reconocimiento)
  toggleMultiSelectFilter(field: 'tipoObjeto' | 'colores' | 'posturas' | 'camaras' | 'edad' | 'genero' | 'reconocimiento', value: string): void {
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

  // --- Filtro de Placa en Tiempo Real (Vehículos) ---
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
      const nextRaw = start + 1 < val.length ? val.slice(0, start) + val.slice(start + 2) : val;
      this.applyPlateEdit(input, nextRaw, start);
      return;
    }

    // Si el cursor está justo después del guion ('-') y pulsa Backspace, borra el carácter anterior al guion
    if (event.key === 'Backspace' && start > 1 && val[start - 1] === '-') {
      event.preventDefault();
      const nextRaw = val.slice(0, start - 2) + val.slice(start - 1);
      this.applyPlateEdit(input, nextRaw, start - 2);
    }
  }

  onRealtimePlateInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const caret = input.selectionStart ?? input.value.length;
    this.applyPlateEdit(input, input.value, caret);
  }

  private applyPlateEdit(input: HTMLInputElement, rawValue: string, caretIndex: number): void {
    const safeCaret = Math.max(0, Math.min(caretIndex, rawValue.length));
    const alnumBeforeCaret = rawValue.slice(0, safeCaret).replace(/[^A-Za-z0-9]/g, '').length;

    let raw = rawValue.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (raw.length > 6) {
      raw = raw.slice(0, 6);
    }
    const formatted = raw.length > 3 ? `${raw.slice(0, 3)}-${raw.slice(3)}` : raw;

    const clampedAlnum = Math.min(alnumBeforeCaret, raw.length);
    const nextCaret = clampedAlnum > 3 ? clampedAlnum + 1 : clampedAlnum;

    if (input.value !== formatted) {
      input.value = formatted;
    }
    if (typeof input.setSelectionRange === 'function' && (input.selectionStart !== nextCaret || input.selectionEnd !== nextCaret)) {
      input.setSelectionRange(nextCaret, nextCaret);
    }

    const val = formatted.trim();
    this.pendingPlateFilter = val;
    this.plateFilterSeq++;
    this.tempFilters.update(f => ({ ...f, reconocimiento: val ? [val] : [] }));
    this.plateFilterSubject.next({ value: val, seq: this.plateFilterSeq });
  }

  clearPlateFilter(event?: Event): void {
    if (event) event.stopPropagation();
    this.pendingPlateFilter = null;
    this.plateFilterSeq++;
    this.tempFilters.update(f => ({ ...f, reconocimiento: [] }));
    this.metadataService.updateFilters(this.tempFilters());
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
      const past24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      this.dateDesdeStr.set(toDateStr(past24h));
      this.timeDesdeStr.set(toTimeStr(past24h));
      this.dateHastaStr.set(toDateStr(now));
      this.timeHastaStr.set(toTimeStr(now));
      this.tempFilters.update(f => ({ ...f, timestampDesde: past24h, timestampHasta: now }));
      this.activeDatePreset.set('24h');
    } else if (preset === '7d') {
      const past7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      this.dateDesdeStr.set(toDateStr(past7d));
      this.timeDesdeStr.set(toTimeStr(past7d));
      this.dateHastaStr.set(toDateStr(now));
      this.timeHastaStr.set(toTimeStr(now));
      this.tempFilters.update(f => ({ ...f, timestampDesde: past7d, timestampHasta: now }));
      this.activeDatePreset.set('7d');
    } else if (preset === 'clear') {
      this.dateDesdeStr.set('');
      this.timeDesdeStr.set('00:00');
      this.dateHastaStr.set('');
      this.timeHastaStr.set('23:59');
      this.tempFilters.update(f => ({ ...f, timestampDesde: null, timestampHasta: null }));
      this.activeDatePreset.set(null);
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
    return total > 0 ? Math.ceil(total / size) : 1;
  }

  readonly pages = computed(() => {
    const total = this.totalPages();
    return Array.from({ length: total }, (_, i) => i + 1);
  });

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

  private resetLocalFilterUiForSimilarity(clearFileInput: boolean, preserveUrl?: string): void {
    this.revokeBlobUrlIfNeeded(this.tempFilters().imageSearchUrl, preserveUrl);
    this.revokeBlobUrlIfNeeded(this.filters().imageSearchUrl, preserveUrl);
    if (clearFileInput && this.imageInput?.nativeElement) {
      this.imageInput.nativeElement.value = '';
    }
    this.activeDatePreset.set(null);
    this.cameraSearch.set('');
    this.activeDropdown.set(null);
    this.viewWarning.set(null);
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

    this.resetLocalFilterUiForSimilarity(false, localUrl || undefined);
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
      imageEmbedding: null,
      imageSearchUrl: null,
      imageFile: null
    }));
    this.metadataService.updateFilters({
      imageEmbedding: null,
      imageSearchUrl: null,
      imageFile: null
    });
    this.metadataService.setPage(1);
  }

  // ── Watchlist Modal Methods ──
  canSearchSimilar(record: MetaRecord | any): boolean {
    if (!record) return false;
    if (Array.isArray(record.embedding) && record.embedding.length > 0) {
      return true;
    }
    return (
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
    const applyWithEmbedding = (embedding: number[], imageUrl: string) => {
      this.resetLocalFilterUiForSimilarity(true);
      this.tempFilters.set({
        ...this.getInitialFilters(),
        imageEmbedding: embedding,
        imageSearchUrl: imageUrl || null,
        imageFile: null
      });
      this.metadataService.applySimilarityByEmbedding(embedding, imageUrl || null);
    };

    if (record && Array.isArray(record.embedding) && record.embedding.length > 0) {
      applyWithEmbedding(record.embedding, record.imgMinioObjectName || record.urlImg || '');
      return;
    }

    const idx = this.activeIndex();
    if (
      isImageSearchableIndex(idx) &&
      record &&
      typeof record.id === 'string' &&
      record.id.trim().length > 0 &&
      !isSyntheticImageSearchId(record.id)
    ) {
      this.viewWarning.set(null);
      this.metadataService.getRecordById(idx, record.id).subscribe(fetched => {
        const fetchedEmbedding = (fetched as any)?.embedding;
        if (Array.isArray(fetchedEmbedding) && fetchedEmbedding.length > 0) {
          record.embedding = fetchedEmbedding;
          applyWithEmbedding(
            fetchedEmbedding,
            record.imgMinioObjectName || record.urlImg || (fetched as any)?.imgMinioObjectName || ''
          );
        } else {
          this.viewWarning.set('Este registro no contiene un vector de características (embedding) disponible para filtrar.');
        }
      });
      return;
    }

    this.viewWarning.set('Este registro no contiene un vector de características (embedding) disponible para filtrar.');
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
