import { Injectable, signal, inject } from '@angular/core';
import { createHighlightIds } from '../utils/highlight-ids.util';
import { LoggerService } from '../../core/services/logger.service';
import { Subscription } from 'rxjs';
import { EventRecord, EventFilters, EventFilterOptions, defaultEventFilters, defaultEventFilterOptions, isExcludedEventAnalytic } from '../domain/entities/event.models';
import { SearchEventsUseCase } from '../domain/use-cases/search-events.use-case';
import { parseUtcDate } from '../utils/date-utils';
import { stripDiacritics } from '../utils/analytic-display.util';

function getRecordTimestampMs(item: { timestamp?: any }): number {
  if (!item || !item.timestamp) return 0;
  if (item.timestamp instanceof Date) return item.timestamp.getTime();
  if (typeof item.timestamp === 'number') return item.timestamp;
  return parseUtcDate(item.timestamp).getTime();
}

function sortByTimestampDesc<T extends { timestamp?: any }>(items: T[]): T[] {
  return [...items].sort((a, b) => getRecordTimestampMs(b) - getRecordTimestampMs(a));
}

/** Tiempo que cada ventana emergente queda en pantalla desde que aparece (ms). */
export const EVENT_POPUP_MS = 5000;
/** Ventanas emergentes apiladas como máximo: al llegar otra sale la más antigua. */
export const MAX_EVENT_POPUPS = 5;

@Injectable({
  providedIn: 'root'
})
export class EventService {
  private readonly logger = inject(LoggerService);
  readonly records = signal<EventRecord[]>([]);
  readonly isViewActive = signal<boolean>(false);
  readonly totalRecords = signal<number>(0);
  readonly filters = signal<EventFilters>(defaultEventFilters());
  readonly filterOptions = signal<EventFilterOptions>(defaultEventFilterOptions());
  readonly isLoading = signal<boolean>(false);
  readonly currentPage = signal<number>(1);
  readonly pageSize = signal<number>(60);
  private readonly newRecordIdsHighlight = createHighlightIds(900);
  readonly newRecordIds = this.newRecordIdsHighlight.ids;
  readonly bufferedEvents = signal<EventRecord[]>([]);

  /** Eventos avisados ahora mismo con una ventana emergente, del más antiguo al más reciente. */
  readonly popupEvents = signal<EventRecord[]>([]);

  /** Evento cuyo detalle debe abrir la vista Eventos (clic en su ventana emergente); la vista lo consume. */
  readonly eventToOpen = signal<EventRecord | null>(null);

  /** Eventos llegados fuera de la vista Eventos y aún sin ver: contador del sidebar. */
  readonly unseenEventsCount = signal<number>(0);
  /** `isViewActive` no sirve para esto: Monitoreo también lo activa para recibir eventos en vivo. */
  private isEventsViewOpen = false;

  registerUnseenEvent(): void {
    if (!this.isEventsViewOpen) {
      this.unseenEventsCount.update(count => count + 1);
    }
  }

  /** Al entrar a Eventos todo queda visto; al salir se vuelve a contar desde cero. */
  setEventsViewOpen(open: boolean): void {
    this.isEventsViewOpen = open;
    this.unseenEventsCount.set(0);
  }

  /** Avisa de un evento con una ventana emergente; se retira al agotarse su tiempo en pantalla. */
  notifyPopup(event: EventRecord): void {
    if (this.popupEvents().some(popup => popup.id === event.id)) return;
    this.popupEvents.update(popups => [...popups, event].slice(-MAX_EVENT_POPUPS));
  }

  dismissPopup(id: string): void {
    this.popupEvents.update(popups => popups.filter(popup => popup.id !== id));
  }

  markAsNew(id: string): void {
    this.newRecordIdsHighlight.mark(id);
  }

  hasActiveFilters(f: EventFilters): boolean {
    if (!f) return false;
    return (f.camaras && f.camaras.length > 0) ||
           (f.analiticas && f.analiticas.length > 0) ||
           (f.objetos && f.objetos.length > 0) ||
           (f.listas && f.listas.length > 0) ||
           (f.sujetos && f.sujetos.length > 0) ||
           (f.direcciones && f.direcciones.length > 0) ||
           f.timestampDesde !== null ||
           f.timestampHasta !== null ||
           !!(f.search && f.search.trim().length > 0);
  }

  matchesEventFilters(record: EventRecord, filters: EventFilters): boolean {
    if (!record || !filters) return true;

    // Exclusión global: analíticas no mostradas en eventos (tráfico, permanencia de objeto, etc.)
    if (isExcludedEventAnalytic(record.analitica)) {
      return false;
    }

    // 1. Camaras
    if (filters.camaras && filters.camaras.length > 0) {
      const matchCam = filters.camaras.some(
        c => c.toLowerCase() === (record.nombreCamara || '').toLowerCase() ||
             c.toLowerCase() === (record.idCamara || '').toLowerCase()
      );
      if (!matchCam) return false;
    }

    // 2. Analiticas
    if (filters.analiticas && filters.analiticas.length > 0) {
      const matchAna = filters.analiticas.some(a => {
        const cleanA = stripDiacritics(a.toLowerCase().trim());
        const cleanRec = stripDiacritics((record.analitica || '').toLowerCase().trim());
        return cleanA === cleanRec || cleanRec.includes(cleanA) || cleanA.includes(cleanRec);
      });
      if (!matchAna) return false;
    }

    // 3. Objetos
    if (filters.objetos && filters.objetos.length > 0) {
      const matchObj = filters.objetos.some(
        o => o.toLowerCase() === (record.objeto || '').toLowerCase()
      );
      if (!matchObj) return false;
    }

    // 4. Listas de Control
    if (filters.listas && filters.listas.length > 0) {
      const recList = record.matchDetail?.listName || record.grupoLista || '';
      const matchLst = filters.listas.some(
        l => l.toLowerCase() === recList.toLowerCase()
      );
      if (!matchLst) return false;
    }

    // 5. Sujetos (Listas Detalle)
    if (filters.sujetos && filters.sujetos.length > 0) {
      const matchSujeto = filters.sujetos.some(s => {
        const lowerS = s.toLowerCase();
        return (
          (record.matchDetail?.detailId && record.matchDetail.detailId === s) ||
          (record.detalleEvento && record.detalleEvento.toLowerCase().includes(lowerS)) ||
          (record.objeto && record.objeto.toLowerCase() === lowerS)
        );
      });
      if (!matchSujeto) return false;
    }

    // 6. Direcciones (Cruce de Línea)
    if (filters.direcciones && filters.direcciones.length > 0) {
      const recDir = record.direccion || '';
      const matchDir = filters.direcciones.some(
        d => d.toLowerCase() === recDir.toLowerCase()
      );
      if (!matchDir) return false;
    }

    // 6. Rango de Fechas
    if (record.timestamp) {
      const d = parseUtcDate(record.timestamp);
      if (filters.timestampDesde && d.getTime() < filters.timestampDesde.getTime()) {
        return false;
      }
      if (filters.timestampHasta && d.getTime() > filters.timestampHasta.getTime()) {
        return false;
      }
    }

    // 7. Búsqueda de texto libre
    if (filters.search && filters.search.trim().length > 0) {
      const q = filters.search.trim().toLowerCase();
      const text = [
        record.nombreCamara,
        record.idCamara,
        record.analitica,
        record.objeto,
        record.detalleEvento,
        record.direccion,
        record.matchDetail?.listName,
        record.grupoLista
      ].filter(Boolean).join(' ').toLowerCase();

      if (!text.includes(q)) return false;
    }

    return true;
  }

  incorporateEventIntoFilterOptions(event: EventRecord): void {
    if (!event || isExcludedEventAnalytic(event.analitica)) return;
    this.filterOptions.update(opts => {
      const current = { ...opts };
      let changed = false;

      const camName = event.nombreCamara || event.idCamara;
      if (camName && !current.camaras.includes(camName)) {
        current.camaras = [...current.camaras, camName].sort();
        changed = true;
      }

      if (event.analitica && !current.analiticas.includes(event.analitica)) {
        current.analiticas = [...current.analiticas, event.analitica].sort();
        changed = true;
      }

      if (event.objeto && !current.objetos.includes(event.objeto)) {
        current.objetos = [...current.objetos, event.objeto].sort();
        changed = true;
      }

      const listName = event.matchDetail?.listName || event.grupoLista;
      const currentListas = current.listas || [];
      if (listName && !currentListas.includes(listName)) {
        current.listas = [...currentListas, listName].sort();
        changed = true;
      }

      const currentDirs = current.direcciones || [];
      if (event.direccion && !currentDirs.includes(event.direccion)) {
        current.direcciones = [...currentDirs, event.direccion].sort();
        changed = true;
      }

      return changed ? current : opts;
    });
  }

  addNewEvent(newEvent: EventRecord): void {
    if (!newEvent || isExcludedEventAnalytic(newEvent.analitica)) {
      return;
    }

    this.incorporateEventIntoFilterOptions(newEvent);

    const f = this.filters();

    // 1. Validar primero si el nuevo evento cumple con TODOS los filtros activos en pantalla
    if (!this.matchesEventFilters(newEvent, f)) {
      this.logger.debug(`[EventService] Evento ${newEvent.id} descartado porque no coincide con los filtros activos.`);
      return;
    }

    // 2. Si el usuario tiene filtros activos, está en página > 1, O la consulta de OpenSearch está en curso:
    const activeFiltersExist = this.hasActiveFilters(f);
    const isPaginating = this.currentPage() > 1;
    const isQueryLoading = this.isLoading();
    const shouldBuffer = activeFiltersExist || isPaginating || isQueryLoading;

    if (shouldBuffer) {
      this.bufferedEvents.update(prev => {
        if (prev.some(e => e.id === newEvent.id) || this.records().some(e => e.id === newEvent.id)) {
          return prev;
        }
        return sortByTimestampDesc([newEvent, ...prev]);
      });
    } else {
      // Si está en la página 1, SIN filtros activos y NO está cargando, insertar directamente arriba
      this.records.update(r => {
        if (r.some(e => e.id === newEvent.id)) return r;
        const limit = this.pageSize();
        const updated = sortByTimestampDesc([newEvent, ...r]);
        return updated.slice(0, limit);
      });
      this.totalRecords.update(t => t + 1);
      this.markAsNew(newEvent.id);
    }
  }

  applyBufferedEvents(): void {
    const buffer = this.bufferedEvents();
    this.bufferedEvents.set([]);
    if (buffer.length === 0) return;

    if (this.currentPage() === 1) {
      // ⚡ INSTANTÁNEO (0ms de red): Ya estamos en la página 1, insertamos localmente
      this.records.update(r => {
        const limit = this.pageSize();
        const updated = [...buffer, ...r];
        const unique = updated.filter((item, index, self) =>
          index === self.findIndex(t => t.id === item.id)
        );
        return sortByTimestampDesc(unique).slice(0, limit);
      });
      this.totalRecords.update(t => t + buffer.length);
      buffer.forEach(e => this.markAsNew(e.id));
    } else {
      // 🌐 NAVEGACIÓN (Página > 1 a Página 1): Carga los 24 registros reales de la Página 1
      this.currentPage.set(1);
      this.loadCurrentPage(buffer);
    }
  }

  constructor(private searchEventsUseCase: SearchEventsUseCase) {}

  updateFilters(newFilters: Partial<EventFilters>): void {
    this.bufferedEvents.set([]); // Limpiar buffer de filtros anteriores
    this.filters.update(current => ({
      ...current,
      ...newFilters
    }));
    this.currentPage.set(1);
    this.loadCurrentPage();
  }

  resetFilters(): void {
    this.bufferedEvents.set([]); // Limpiar buffer
    this.filters.set(defaultEventFilters());
    this.currentPage.set(1);
    this.loadCurrentPage();
  }

  setPage(page: number): void {
    this.currentPage.set(page);
    this.loadCurrentPage();
  }

  setPageSize(size: number): void {
    this.pageSize.set(size);
    this.currentPage.set(1);
    this.loadCurrentPage();
  }

  private activeSubscription?: Subscription;

  loadCurrentPage(bufferPrefix?: EventRecord[]): void {
    if (this.activeSubscription) {
      this.activeSubscription.unsubscribe();
    }

    this.isLoading.set(true);
    this.activeSubscription = this.searchEventsUseCase.execute(
      this.filters(),
      this.currentPage(),
      this.pageSize()
    ).subscribe({
      next: res => {
        const sanitizedRecords = res.records.filter(r => !isExcludedEventAnalytic(r.analitica));
        let finalRecords = sanitizedRecords;
        if (bufferPrefix && bufferPrefix.length > 0) {
          const validBuffer = bufferPrefix.filter(r => !isExcludedEventAnalytic(r.analitica));
          const combined = [...validBuffer, ...sanitizedRecords];
          const uniquePrefix = combined.filter((item, index, self) =>
            index === self.findIndex(t => t.id === item.id)
          );
          finalRecords = sortByTimestampDesc(uniquePrefix).slice(0, this.pageSize());
          validBuffer.forEach(e => this.markAsNew(e.id));
        }

        // Deduplicación contra el buffer:
        // Si llegaron eventos al buffer durante la carga de OpenSearch que YA vinieron en res.records,
        // eliminarlos del buffer para no tener duplicados.
        const resIds = new Set(finalRecords.map(r => r.id));
        const remainingBuffer = this.bufferedEvents().filter(b => !resIds.has(b.id));

        // En la página 1 y SIN filtros activos, incorporar el buffer AUTOMÁTICAMENTE al inicio del grid ordenado por timestamp
        const activeFiltersExist = this.hasActiveFilters(this.filters());
        const isPage1 = this.currentPage() === 1;

        if (isPage1 && !activeFiltersExist && remainingBuffer.length > 0) {
          const combined = [...remainingBuffer, ...finalRecords];
          const deduplicated = combined.filter((item, index, self) =>
            index === self.findIndex(t => t.id === item.id)
          );
          finalRecords = sortByTimestampDesc(deduplicated).slice(0, this.pageSize());

          remainingBuffer.forEach(e => this.markAsNew(e.id));
          this.bufferedEvents.set([]); // Limpiar buffer para que no quede botón pendiente
        } else {
          this.bufferedEvents.set(remainingBuffer);
        }

        this.records.set(finalRecords);
        this.totalRecords.set(Math.max(res.total, finalRecords.length));
        this.filterOptions.update(prev => {
          const incoming = res.filterOptions;
          if (!incoming) return prev;
          return {
            camaras: incoming.camaras && incoming.camaras.length > 0 ? incoming.camaras : prev.camaras,
            analiticas: incoming.analiticas && incoming.analiticas.length > 0 ? incoming.analiticas : prev.analiticas,
            objetos: incoming.objetos && incoming.objetos.length > 0 ? incoming.objetos : prev.objetos,
            listas: incoming.listas && incoming.listas.length > 0 ? incoming.listas : prev.listas,
            direcciones: incoming.direcciones && incoming.direcciones.length > 0 ? incoming.direcciones : prev.direcciones
          };
        });
        this.isLoading.set(false);
      },
      error: err => {
        this.logger.error('Error loading events page:', err);
        this.records.set([]);
        this.totalRecords.set(0);
        this.isLoading.set(false);
      }
    });
  }
}
