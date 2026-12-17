import { Injectable, inject, signal } from '@angular/core';
import { LoggerService } from './logger.service';
import { createHighlightIds } from '../utils/highlight-ids.util';
import { Observable, of, Subscription, share } from 'rxjs';
import { tap, catchError, map, switchMap } from 'rxjs/operators';
import {
  MetaIndexName, MetaImageSearchIndex, MetaRecord, MetaIndexInfo, isImageSearchableIndex, isSyntheticImageSearchId
} from '../domain/entities/metadata.models';
import {
  MetaFilterState, MetaFilterOptions, defaultFilterState, defaultFilterOptions,
  matchesMetadataFilters, MULTI_SELECT_FILTER_FIELDS, filtersForIndex, sameSelection, similaritySourceOf
} from '../domain/entities/metadata.filters.models';
import {
  MetadataPage, MetadataPagePosition, MetadataSearchError, MetadataSearchOptions, MetadataTimeRange
} from '../domain/repositories/metadata.repository';
import { SearchMetadataUseCase } from '../domain/use-cases/search-metadata.use-case';
import { SearchSimilarMetadataUseCase } from '../domain/use-cases/search-similar-metadata.use-case';
import { GetMetadataFilterCatalogUseCase } from '../domain/use-cases/get-metadata-filter-catalog.use-case';
import { GetMetadataIndexCountsUseCase } from '../domain/use-cases/get-metadata-index-counts.use-case';
import { GetMetadataRetentionWindowUseCase } from '../domain/use-cases/get-metadata-retention-window.use-case';
import { parseUtcDate } from '../utils/date-utils';

function getRecordTimestampMs(item: { timestamp?: any }): number {
  if (!item || !item.timestamp) return 0;
  if (item.timestamp instanceof Date) return item.timestamp.getTime();
  if (typeof item.timestamp === 'number') return item.timestamp;
  return parseUtcDate(item.timestamp).getTime();
}

function sortByTimestampDesc<T extends { timestamp?: any }>(items: T[]): T[] {
  return [...items].sort((a, b) => getRecordTimestampMs(b) - getRecordTimestampMs(a));
}

const DEFAULT_INDICES: MetaIndexInfo[] = [
  { name: 'personas', count: 0 },
  { name: 'vehiculos', count: 0 },
  { name: 'rostros', count: 0 },
  { name: 'otros', count: 0 }
];

const INDICES_CACHE_KEY = 'ia_available_indices_cache';

function getInitialIndices(): MetaIndexInfo[] {
  try {
    const cached = localStorage.getItem(INDICES_CACHE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {
    // Ignorar errores de acceso a storage
  }
  return DEFAULT_INDICES;
}

/** Mensaje para el usuario; un error nunca se presenta como "0 resultados". */
export function describeSearchError(err: unknown): string {
  const kind = err instanceof MetadataSearchError ? err.kind : 'unavailable';
  switch (kind) {
    case 'timeout':
      return 'La búsqueda tardó demasiado. Acota el rango de fechas o agrega filtros e inténtalo de nuevo.';
    case 'invalid_query':
      return 'OpenSearch rechazó la consulta. Revisa los filtros aplicados.';
    case 'no_vector':
      return 'Este registro no tiene vector de características, así que no se pueden buscar similares.';
    case 'not_found':
      return 'El índice consultado no está disponible en esta instalación.';
    case 'forbidden':
      return 'El usuario de consulta no tiene acceso a este índice de OpenSearch.';
    default:
      return 'No se pudo consultar OpenSearch. Los resultados no están disponibles; inténtalo de nuevo en unos segundos.';
  }
}

@Injectable({
  providedIn: 'root'
})
export class MetadataService {
  private readonly logger = inject(LoggerService);
  private readonly searchMetadata = inject(SearchMetadataUseCase);
  private readonly searchSimilar = inject(SearchSimilarMetadataUseCase);
  private readonly getFilterCatalog = inject(GetMetadataFilterCatalogUseCase);
  private readonly getIndexCounts = inject(GetMetadataIndexCountsUseCase);
  private readonly getRetentionWindow = inject(GetMetadataRetentionWindowUseCase);

  readonly availableIndices = signal<MetaIndexInfo[]>(getInitialIndices());
  readonly activeIndex = signal<MetaIndexName | null>(null);
  readonly isViewActive = signal<boolean>(false);
  readonly records = signal<MetaRecord[]>([]);
  readonly totalRecords = signal<number>(0);
  /** true cuando el total es un mínimo ("Más de 10 000"). */
  readonly totalIsLowerBound = signal<boolean>(false);
  /** true cuando hay una página siguiente aunque el total sea un mínimo. */
  readonly hasMoreResults = signal<boolean>(false);
  /** true mientras la búsqueda progresiva espera a `-historico` con los resultados recientes ya en pantalla. */
  readonly isLoadingHistory = signal<boolean>(false);
  /** Mensaje de error de la última búsqueda; null si respondió bien. */
  readonly searchError = signal<string | null>(null);
  /** Fecha del documento más antiguo retenido en la familia activa (límite del calendario). */
  readonly retentionStart = signal<Date | null>(null);
  readonly filters = signal<MetaFilterState>(this.createDefaultFilters());
  readonly filterOptions = signal<MetaFilterOptions>(defaultFilterOptions());
  readonly isLoading = signal<boolean>(false);
  readonly currentPage = signal<number>(1);
  readonly pageSize = signal<number>(60);
  private readonly newRecordIdsHighlight = createHighlightIds(900);
  readonly newRecordIds = this.newRecordIdsHighlight.ids;
  readonly bufferedEvents = signal<MetaRecord[]>([]);
  /**
   * Estado de pausa para la llegada de nuevos metadatos en tiempo real.
   * true = pausado por defecto (acumula nuevos metadatos en modalidad buffer).
   * false = tiempo real activo (inserta nuevos metadatos directamente en página 1 sin filtros).
   */
  readonly isLivePaused = signal<boolean>(true);
  /**
   * Techo temporal del snapshot actual. Cuando está definido, todas las consultas paginadas
   * se acotan a `timestamp <= snapshotCutoff` para evitar desplazamientos y fugas del buffer.
   */
  readonly snapshotCutoff = signal<Date | null>(null);
  readonly allImageSearchResults = signal<MetaRecord[]>([]);
  /** Búsqueda por similitud cuyos resultados están en `allImageSearchResults`. */
  private imageSearchLoadedFor: { index: MetaImageSearchIndex; source: File | string } | null = null;

  /** Posición (alias y cursor `search_after`) con la que empieza cada página conocida. */
  private pagePositions = new Map<number, MetadataPagePosition>([[1, { scope: 'familia', after: null }]]);
  private cursorQueryKey = '';
  /** Familia y rango de los menús mostrados (o en curso); evita repetir la misma consulta. */
  private filterCatalogKey = '';
  private filterCatalogSubscription?: Subscription;
  private retentionSubscription?: Subscription;

  /**
   * Filtros iniciales: sin rango de fechas (todo el historial retenido, búsqueda progresiva).
   * "Últimas 24 h" es un atajo del panel y cuenta como filtro.
   */
  createDefaultFilters(base: MetaFilterState = defaultFilterState()): MetaFilterState {
    return { ...base, timestampDesde: null, timestampHasta: null };
  }

  private getAnchorTimestampFromRecords(records: MetaRecord[], fallback: Date): Date {
    if (!records || records.length === 0) return fallback;
    let maxMs = 0;
    for (const r of records) {
      const ms = getRecordTimestampMs(r);
      if (ms > maxMs) maxMs = ms;
    }
    return maxMs > 0 ? new Date(maxMs) : fallback;
  }

  toggleLivePause(): void {
    this.setLivePaused(!this.isLivePaused());
  }

  setLivePaused(paused: boolean): void {
    const wasPaused = this.isLivePaused();
    this.isLivePaused.set(paused);

    if (!wasPaused && paused) {
      // Al pausar manualmente, congelar el snapshot en el registro más reciente actualmente visible
      if (!this.snapshotCutoff()) {
        this.snapshotCutoff.set(this.getAnchorTimestampFromRecords(this.records(), new Date()));
      }
      return;
    }

    // Al reanudar: si está en página > 1 devuelve a página 1 y vuelca buffer;
    // si está en página 1 sin filtros activos, vuelca el buffer localmente, sincroniza si hay brecha o libera snapshot
    if (wasPaused && !paused) {
      const isOtherPage = this.currentPage() > 1;
      const canAutoFlushOnPage1 =
        this.currentPage() === 1 &&
        !this.hasActiveFilters(this.filters()) &&
        !this.isLoading();

      if (isOtherPage || canAutoFlushOnPage1) {
        if (this.bufferedEvents().length > 0 || isOtherPage || this.hasSidebarGapOnPage1()) {
          this.applyBufferedEvents();
        } else {
          this.snapshotCutoff.set(null);
        }
      }
    }
  }

  markAsNew(id: string): void {
    this.newRecordIdsHighlight.mark(id);
  }

  hasActiveFilters(f: MetaFilterState): boolean {
    if (!f) return false;
    return MULTI_SELECT_FILTER_FIELDS.some(field => (f[field] || []).length > 0) ||
           (f.confiabilidadMin > 0) ||
           (f.confiabilidadMax < 1) ||
           f.timestampDesde !== null ||
           f.timestampHasta !== null ||
           (f.coincidenciaFiltro || 'all') !== 'all' ||
           !!(f.search && f.search.trim()) ||
           !!f.imageSearchUrl ||
           !!similaritySourceOf(f);
  }

  /** Coincidencia de un registro con los filtros activos (misma regla que la consulta a OpenSearch). */
  matchesActiveFilters(record: MetaRecord): boolean {
    return matchesMetadataFilters(record, this.filters());
  }

  incorporateRecordIntoFilterOptions(record: MetaRecord): void {
    if (!record) return;
    this.filterOptions.update(opts => {
      const current = { ...opts };
      let changed = false;

      if (record.camara && !current.camaras.includes(record.camara)) {
        current.camaras = [...current.camaras, record.camara].sort();
        changed = true;
      }

      if ('tipoObjeto' in record && (record as any).tipoObjeto && !current.tipoObjeto.includes((record as any).tipoObjeto)) {
        current.tipoObjeto = [...current.tipoObjeto, (record as any).tipoObjeto].sort();
        changed = true;
      }

      if ('edad' in record && (record as any).edad && !current.edades.includes((record as any).edad)) {
        current.edades = [...current.edades, (record as any).edad].sort();
        changed = true;
      }

      if ('genero' in record && (record as any).genero && !current.generos.includes((record as any).genero)) {
        current.generos = [...current.generos, (record as any).genero].sort();
        changed = true;
      }

      if ('reconocimiento' in record && (record as any).reconocimiento && !current.reconocimientos.includes((record as any).reconocimiento)) {
        current.reconocimientos = [...current.reconocimientos, (record as any).reconocimiento].sort();
        changed = true;
      }

      const marca = (record as any).marca;
      if (typeof marca === 'string' && marca && !current.marcas.includes(marca)) {
        current.marcas = [...current.marcas, marca].sort();
        changed = true;
      }

      const modelo = (record as any).modeloVehiculo;
      if (typeof modelo === 'string' && modelo && !current.modelosVehiculo.includes(modelo)) {
        current.modelosVehiculo = [...current.modelosVehiculo, modelo].sort();
        changed = true;
      }

      if (record.colores && Array.isArray(record.colores)) {
        record.colores.forEach(c => {
          const text = c?.colorText?.trim();
          if (text && !current.colores.includes(text)) {
            current.colores = [...current.colores, text].sort();
            changed = true;
          }
        });
      }

      if ('posturas' in record && (record as any).posturas && Array.isArray((record as any).posturas)) {
        (record as any).posturas.forEach((p: any) => {
          if (p.postura && !current.posturas.includes(p.postura)) {
            current.posturas = [...current.posturas, p.postura].sort();
            changed = true;
          }
        });
      }

      return changed ? current : opts;
    });
  }

  addNewRecord(newRecord: MetaRecord): void {
    this.incorporateRecordIntoFilterOptions(newRecord);

    const f = this.filters();
    const activeFiltersExist = this.hasActiveFilters(f);
    const isPaginating = this.currentPage() > 1;
    const isQueryLoading = this.isLoading();
    const isPaused = this.isLivePaused();
    const shouldBuffer = isPaused || activeFiltersExist || isPaginating || isQueryLoading;

    if (shouldBuffer) {
      this.bufferedEvents.update(prev => {
        if (prev.some(r => r.id === newRecord.id) || this.records().some(r => r.id === newRecord.id)) {
          return prev;
        }
        return sortByTimestampDesc([newRecord, ...prev]);
      });
    } else {
      // Si está en la página 1, sin filtros activos y NO está cargando, insertar directamente arriba
      this.records.update(list => {
        if (list.some(r => r.id === newRecord.id)) return list;
        const limit = this.pageSize();
        const updated = sortByTimestampDesc([newRecord, ...list]);
        return updated.slice(0, limit);
      });
      if (!this.totalIsLowerBound()) {
        this.totalRecords.update(n => n + 1);
      }
      this.markAsNew(newRecord.id);
      // La página 1 cambió en pantalla: la página 2 se recalcula desde arriba con el snapshot
      this.keepCursorsUpTo(1);
    }
  }

  /** Indica si el documento ya está cargado en la vista activa o en su buffer en espera. */
  hasRecordId(indexName: MetaIndexName, docId: string): boolean {
    if (!docId || !this.isViewActive() || this.activeIndex() !== indexName) {
      return false;
    }
    return this.records().some(r => r.id === docId) || this.bufferedEvents().some(r => r.id === docId);
  }

  private getFamilyCount(indexName: MetaIndexName): number {
    return this.availableIndices().find(i => i.name === indexName)?.count ?? 0;
  }

  private hasSidebarGapOnPage1(pendingBufferCount = this.bufferedEvents().length): boolean {
    const idx = this.activeIndex();
    if (!idx || this.currentPage() !== 1 || this.hasActiveFilters(this.filters()) || this.totalIsLowerBound()) {
      return false;
    }
    return this.getFamilyCount(idx) > this.totalRecords() + pendingBufferCount;
  }

  applyBufferedEvents(): void {
    // Al mostrar los registros del buffer, activar el modo tiempo real si estaba pausado
    if (this.isLivePaused()) {
      this.isLivePaused.set(false);
    }

    const buffer = this.bufferedEvents();
    this.bufferedEvents.set([]);
    const hasFilters = this.hasActiveFilters(this.filters());

    if (buffer.length === 0) {
      if (this.currentPage() > 1 || (!hasFilters && this.hasSidebarGapOnPage1(0))) {
        this.snapshotCutoff.set(null);
        this.currentPage.set(1);
        this.loadCurrentPage();
      } else if (!hasFilters) {
        this.snapshotCutoff.set(null);
      }
      return;
    }

    if (this.currentPage() === 1) {
      if (!hasFilters && this.hasSidebarGapOnPage1(buffer.length)) {
        // El sidebar refleja documentos que no llegaron al buffer: recargar página 1 para alcanzarlo
        this.snapshotCutoff.set(null);
        this.loadCurrentPage(buffer);
        return;
      }

      // ⚡ INSTANTÁNEO (0ms de red): Ya estamos en la página 1, insertamos localmente
      this.records.update(r => {
        const limit = this.pageSize();
        const updated = [...buffer, ...r];
        const unique = updated.filter((item, index, self) =>
          index === self.findIndex(t => t.id === item.id)
        );
        return sortByTimestampDesc(unique).slice(0, limit);
      });
      if (!this.totalIsLowerBound()) {
        this.totalRecords.update(t => t + buffer.length);
      }
      buffer.forEach(e => this.markAsNew(e.id));
      this.keepCursorsUpTo(1);

      // Sin filtros en página 1 vuelve a directo; con filtros avanza el snapshot para mantener consistente la paginación
      if (!hasFilters) {
        this.snapshotCutoff.set(null);
      } else {
        this.snapshotCutoff.set(this.getAnchorTimestampFromRecords(this.records(), new Date()));
      }
    } else {
      // 🌐 NAVEGACIÓN (Página > 1 a Página 1): Reinicia snapshot y carga los registros reales de la Página 1
      this.snapshotCutoff.set(null);
      this.currentPage.set(1);
      this.loadCurrentPage(buffer);
    }
  }

  /** Conteos por familia; la caché de 5 min vive en el caso de uso (el sidebar lo pide en cada navegación). */
  loadAvailableIndices(force = false): Observable<MetaIndexInfo[]> {
    return this.getIndexCounts.execute(force).pipe(
      tap(indices => {
        if (indices && indices.length > 0) {
          this.availableIndices.set(indices);
          this.persistAvailableIndices(indices);
          this.reconcileTotalWithAvailableIndices();
        }
      }),
      catchError(err => {
        // Se conservan los últimos conteos conocidos; no se reemplazan por ceros
        this.logger.error('Error loading available indices:', err);
        return of(this.availableIndices());
      })
    );
  }

  /**
   * Un documento nuevo en `indexName` (mensaje en vivo): solo sube el conteo del sidebar. El total
   * de la vista lo suben `addNewRecord` (en vivo) o `applyBufferedEvents` (al mostrar los en espera).
   */
  incrementIndexCount(indexName: MetaIndexName): void {
    this.getIndexCounts.recordNewDocument(indexName);
    this.updateFamilyCountLocal(indexName, this.getFamilyCount(indexName) + 1);
  }

  private persistAvailableIndices(indices: MetaIndexInfo[]): void {
    try {
      localStorage.setItem(INDICES_CACHE_KEY, JSON.stringify(indices));
    } catch (e) {
      // Ignorar
    }
  }

  private updateFamilyCountLocal(indexName: MetaIndexName, nextCount: number): void {
    const safeCount = Math.max(0, Math.floor(nextCount));
    this.availableIndices.update(list => {
      let found = false;
      const nextList = list.map(item => {
        if (item.name === indexName) {
          found = true;
          return item.count === safeCount ? item : { ...item, count: safeCount };
        }
        return item;
      });
      if (!found) {
        nextList.push({ name: indexName, count: safeCount });
      }
      this.persistAvailableIndices(nextList);
      return nextList;
    });
  }

  private reconcileTotalWithAvailableIndices(): void {
    const idx = this.activeIndex();
    if (!idx || !this.isViewActive() || this.hasActiveFilters(this.filters())) {
      return;
    }

    // Un total que sigue siendo un mínimo ("más de 10 000") pasa a exacto con el `_count` recién llegado
    if (this.totalIsLowerBound()) {
      this.applySearchTotal(idx, this.totalRecords(), true);
      return;
    }

    // En modo en vivo en pág. 1 sin carga pendiente, mantener alineado el subtítulo tras refresco del TTL
    if (
      !this.isLivePaused() &&
      this.currentPage() === 1 &&
      !this.isLoading() &&
      !this.isLoadingHistory() &&
      !this.totalIsLowerBound()
    ) {
      const familyCount = this.getFamilyCount(idx);
      if (familyCount > 0 && familyCount !== this.totalRecords()) {
        this.totalRecords.set(familyCount);
      }
    }
  }

  updateFilters(newFilters: Partial<MetaFilterState>): void {
    this.bufferedEvents.set([]);
    this.snapshotCutoff.set(null);
    const merged = { ...this.filters(), ...newFilters };
    if (!similaritySourceOf(merged)) {
      this.allImageSearchResults.set([]);
      this.imageSearchLoadedFor = null;
    }
    const idx = this.activeIndex();
    const valid = idx ? filtersForIndex(idx, merged) : merged;
    this.filters.set(valid);
    this.currentPage.set(1);
    this.loadCurrentPage();
  }

  resetFilters(): void {
    this.bufferedEvents.set([]);
    this.snapshotCutoff.set(null);
    this.allImageSearchResults.set([]);
    this.imageSearchLoadedFor = null;
    this.filters.set(this.createDefaultFilters());
    this.currentPage.set(1);
    this.loadCurrentPage();
  }

  setPage(page: number): void {
    const activeFiltersExist = this.hasActiveFilters(this.filters());
    const isPaused = this.isLivePaused();

    if (page > 1 && !this.snapshotCutoff()) {
      // Al salir de pág. 1 hacia pág. > 1 (incluso en tiempo real), anclar snapshot para evitar desplazamientos
      this.snapshotCutoff.set(this.getAnchorTimestampFromRecords(this.records(), new Date()));
    } else if (page === 1 && !isPaused && !activeFiltersExist) {
      // Al volver a pág. 1 en tiempo real sin filtros, liberar el snapshot para mostrar datos en directo
      this.snapshotCutoff.set(null);
    }

    this.currentPage.set(page);
    this.loadCurrentPage();
  }

  /** Cambia el tamaño de página con una sola consulta; `resetToFirstPage` vuelve a la página 1. */
  setPageSize(size: number, resetToFirstPage = false): void {
    const sizeChanged = this.pageSize() !== size;
    const pageChanged = resetToFirstPage && this.currentPage() !== 1;
    if (!sizeChanged && !pageChanged) return;

    this.pageSize.set(size);
    if (resetToFirstPage) {
      this.currentPage.set(1);
    } else if (!this.totalIsLowerBound()) {
      const total = this.totalRecords();
      const maxPage = total > 0 ? Math.ceil(total / size) : 1;
      if (this.currentPage() > maxPage) {
        this.currentPage.set(maxPage);
      }
    }
    this.loadCurrentPage();
  }

  initializeIndexAndState(index: MetaIndexName, page: number, pageSize: number, filters: MetaFilterState): void {
    let changed = false;
    let indexChanged = false;

    if (this.activeIndex() !== index) {
      this.activeIndex.set(index);
      this.bufferedEvents.set([]);
      this.snapshotCutoff.set(null);
      this.allImageSearchResults.set([]);
      this.imageSearchLoadedFor = null;
      this.filterOptions.set(defaultFilterOptions());
      this.filterCatalogKey = '';
      changed = true;
      indexChanged = true;
      this.loadRetentionWindow(index);
    }
    if (this.currentPage() !== page) {
      this.currentPage.set(page);
      changed = true;
    }
    if (this.pageSize() !== pageSize) {
      this.pageSize.set(pageSize);
      changed = true;
    }
    const currentFilters = this.filters();
    // Un filtro de otra familia (p. ej. edad al pasar de personas a vehículos) no tiene control
    // en la vista y vaciaría la búsqueda: se descarta al cambiar de familia
    const incoming = filtersForIndex(index, filters);
    const mergedFilters = indexChanged ? {
      ...incoming,
      imageSearchUrl: null,
      imageFile: null,
      similarToRecordId: null
    } : {
      ...incoming,
      imageSearchUrl: currentFilters.imageSearchUrl,
      imageFile: currentFilters.imageFile,
      similarToRecordId: currentFilters.similarToRecordId
    };
    if (!this.areFiltersEqual(currentFilters, mergedFilters)) {
      this.filters.set(mergedFilters);
      changed = true;
    }

    if (changed || this.records().length === 0) {
      this.loadCurrentPage();
    }
  }

  private activeSubscription?: Subscription;

  private filterImageSearchResults(records: MetaRecord[], f: MetaFilterState): MetaRecord[] {
    return records.filter(record => matchesMetadataFilters(record, f));
  }

  private applyImagePagination(bufferPrefix?: MetaRecord[]): void {
    const filtered = this.filterImageSearchResults(this.allImageSearchResults(), this.filters());
    const pageSize = this.pageSize();
    const total = filtered.length;
    const totalPages = total > 0 ? Math.ceil(total / pageSize) : 1;
    const safePage = Math.min(Math.max(1, this.currentPage()), totalPages);
    if (safePage !== this.currentPage()) {
      this.currentPage.set(safePage);
    }
    this.totalRecords.set(total);
    this.totalIsLowerBound.set(false);
    this.hasMoreResults.set(safePage < totalPages);

    const from = (safePage - 1) * pageSize;
    const to = from + pageSize;
    let pageRecords = filtered.slice(from, to);

    if (bufferPrefix && bufferPrefix.length > 0) {
      const combined = [...bufferPrefix, ...pageRecords];
      const unique = combined.filter((item, index, self) =>
        index === self.findIndex(t => t.id === item.id)
      );
      pageRecords = sortByTimestampDesc(unique).slice(0, pageSize);
      bufferPrefix.forEach(r => this.markAsNew(r.id));
    }

    // Deduplicación contra el buffer
    const pageIds = new Set(pageRecords.map(r => r.id));
    this.bufferedEvents.update(buf => buf.filter(b => !pageIds.has(b.id)));

    this.records.set(pageRecords);
  }

  // ── Paginación con search_after ────────────────────────────────────────────

  private keepCursorsUpTo(page: number): void {
    for (const known of Array.from(this.pagePositions.keys())) {
      if (known > page) this.pagePositions.delete(known);
    }
  }

  /** Las posiciones solo valen para la misma familia, filtros y tamaño de página. */
  private syncCursorQuery(index: MetaIndexName, filters: MetaFilterState, pageSize: number): void {
    const { imageFile, imageSearchUrl, similarToRecordId, ...criteria } = filters;
    const key = JSON.stringify([index, pageSize, criteria]);
    if (key !== this.cursorQueryKey) {
      this.cursorQueryKey = key;
      this.pagePositions = new Map([[1, this.searchMetadata.firstPosition(index, filters)]]);
    }
  }

  /**
   * Posición de inicio de `page`. Si la página no se visitó, avanza desde la última conocida
   * pidiendo solo los valores de orden. `exhausted` indica que la página está más allá del final.
   */
  private resolvePagePosition(
    index: MetaIndexName,
    filters: MetaFilterState,
    page: number,
    pageSize: number,
    options?: MetadataSearchOptions
  ): Observable<{ position: MetadataPagePosition | null; exhausted: boolean }> {
    const known = this.pagePositions.get(page);
    if (known) {
      return of({ position: known, exhausted: false });
    }
    const knownPage = Math.max(...Array.from(this.pagePositions.keys()).filter(p => p < page), 1);
    const from = this.pagePositions.get(knownPage) ?? this.searchMetadata.firstPosition(index, filters);
    const fromOffset = (knownPage - 1) * pageSize;
    return this.searchMetadata.advance(index, filters, from, fromOffset, (page - knownPage) * pageSize, options).pipe(
      tap(position => { if (position) this.pagePositions.set(page, position); }),
      map(position => ({ position, exhausted: position === null }))
    );
  }

  // ── Menús de filtros y retención ───────────────────────────────────────────

  /**
   * Menús de filtros en una consulta aparte (caché de 5 min en el caso de uso). Sin rango se
   * calculan sobre las últimas 24 h de la familia.
   */
  private refreshFilterCatalog(index: MetaIndexName, filters: MetaFilterState): void {
    const range: MetadataTimeRange = filters.timestampDesde || filters.timestampHasta
      ? { desde: filters.timestampDesde, hasta: filters.timestampHasta }
      : { desde: null, hasta: null };
    const key = GetMetadataFilterCatalogUseCase.keyOf(index, range);
    if (key === this.filterCatalogKey) return;
    this.filterCatalogKey = key;

    this.filterCatalogSubscription?.unsubscribe();
    this.filterCatalogSubscription = this.getFilterCatalog.execute(index, range).subscribe({
      next: options => {
        if (this.filterCatalogKey === key) {
          this.filterOptions.set(options);
        }
      },
      error: err => {
        // Los menús no bloquean la búsqueda: se conservan los valores actuales y se reintenta en la próxima consulta
        this.logger.warn(`[MetadataService] No se pudieron cargar los menús de filtros de "${index}":`, err);
        if (this.filterCatalogKey === key) {
          this.filterCatalogKey = '';
        }
      }
    });
  }

  /** Límite inferior del calendario: documento más antiguo retenido (caché de 1 h en el caso de uso). */
  private loadRetentionWindow(index: MetaIndexName): void {
    this.retentionStart.set(null);
    this.retentionSubscription?.unsubscribe();
    this.retentionSubscription = this.getRetentionWindow.execute(index).subscribe({
      next: value => {
        if (this.activeIndex() === index) {
          this.retentionStart.set(value);
        }
      },
      error: err => this.logger.warn(`[MetadataService] No se pudo consultar la retención de "${index}":`, err)
    });
  }

  // ── Carga de páginas ───────────────────────────────────────────────────────

  private failSearch(err: unknown, context: string): void {
    this.logger.error(context, err);
    this.isLoadingHistory.set(false);
    this.records.set([]);
    this.totalRecords.set(0);
    this.totalIsLowerBound.set(false);
    this.hasMoreResults.set(false);
    this.searchError.set(describeSearchError(err));
    this.isLoading.set(false);
  }

  loadCurrentPage(bufferPrefix?: MetaRecord[]): void {
    const idx = this.activeIndex();
    if (!idx) return;

    if (this.activeSubscription) {
      this.activeSubscription.unsubscribe();
    }
    this.isLoadingHistory.set(false);

    const filters = this.filters();
    const similaritySource = similaritySourceOf(filters);
    if (isImageSearchableIndex(idx) && similaritySource) {
      if (this.imageSearchLoadedFor?.index === idx && this.imageSearchLoadedFor?.source === similaritySource) {
        this.applyImagePagination(bufferPrefix);
        return;
      }

      this.isLoading.set(true);
      this.searchError.set(null);
      this.activeSubscription = this.runSimilarity(idx, similaritySource).subscribe({
        next: records => {
          this.imageSearchLoadedFor = { index: idx, source: similaritySource };
          this.allImageSearchResults.set(records);
          records.forEach(r => this.incorporateRecordIntoFilterOptions(r));
          this.applyImagePagination(bufferPrefix);
          this.isLoading.set(false);
        },
        error: err => {
          this.imageSearchLoadedFor = null;
          this.allImageSearchResults.set([]);
          this.failSearch(err, `Error searching "${idx}" by similarity in loadCurrentPage:`);
        }
      });
      return;
    }

    const page = this.currentPage();
    const size = this.pageSize();
    this.syncCursorQuery(idx, filters, size);
    this.refreshFilterCatalog(idx, filters);

    const queryStartedAt = new Date();
    const activeSnapshot = this.snapshotCutoff();
    const bufferedIds = this.bufferedEvents().map(b => b.id);
    const searchOptions: MetadataSearchOptions | undefined =
      activeSnapshot || bufferedIds.length > 0
        ? {
            snapshotHasta: activeSnapshot,
            excludeIds: bufferedIds
          }
        : undefined;

    this.isLoading.set(true);
    this.isLoadingHistory.set(false);
    this.searchError.set(null);
    // Cambiar filtros, página o salir de la vista cancela la petición en curso (incluido el histórico)
    this.activeSubscription = this.resolvePagePosition(idx, filters, page, size, searchOptions).pipe(
      switchMap(({ position, exhausted }) => exhausted || !position
        ? of(null)
        : this.searchMetadata.page(idx, filters, position, size, searchOptions))
    ).subscribe({
      next: (res: MetadataPage | null) => {
        if (res?.pending) {
          this.showRecentPreview(res, bufferPrefix);
          return;
        }
        // Página más allá del final: retroceder a la última página con resultados
        if (!res || (res.records.length === 0 && page > 1 && res.total > 0)) {
          const knownTotal = res ? res.total : this.totalRecords();
          const lastPage = Math.max(1, Math.min(page - 1, Math.ceil(knownTotal / size) || 1));
          if (lastPage < page) {
            this.currentPage.set(lastPage);
            this.loadCurrentPage(bufferPrefix);
            return;
          }
        }
        if (!res) {
          this.isLoading.set(false);
          return;
        }

        this.keepCursorsUpTo(page);
        if (res.next) {
          this.pagePositions.set(page + 1, res.next);
        }

        let finalRecords = res.records;
        if (bufferPrefix && bufferPrefix.length > 0) {
          const combined = [...bufferPrefix, ...res.records];
          const uniquePrefix = combined.filter((item, index, self) =>
            index === self.findIndex(t => t.id === item.id)
          );
          finalRecords = sortByTimestampDesc(uniquePrefix).slice(0, this.pageSize());
          bufferPrefix.forEach(r => this.markAsNew(r.id));
          this.keepCursorsUpTo(page);
        }

        const activeFiltersExist = this.hasActiveFilters(this.filters());
        const isPage1 = this.currentPage() === 1;
        const isPaused = this.isLivePaused();
        const shouldFreezeSnapshot = isPaused || activeFiltersExist || !isPage1;

        if (shouldFreezeSnapshot && !this.snapshotCutoff()) {
          this.snapshotCutoff.set(this.getAnchorTimestampFromRecords(finalRecords, queryStartedAt));
        } else if (!shouldFreezeSnapshot) {
          this.snapshotCutoff.set(null);
        }

        // Deduplicación contra el buffer:
        // Si llegaron metadatos al buffer durante la carga de OpenSearch que YA vinieron en res.records,
        // eliminarlos del buffer para no tener duplicados.
        const resIds = new Set(finalRecords.map(r => r.id));
        const remainingBuffer = this.bufferedEvents().filter(b => !resIds.has(b.id));

        // En la página 1, SIN filtros activos y CON tiempo real activo (!isPaused), incorporar el buffer AUTOMÁTICAMENTE
        let flushedBufferCount = 0;
        if (isPage1 && !activeFiltersExist && !isPaused && remainingBuffer.length > 0) {
          const combined = [...remainingBuffer, ...finalRecords];
          const deduplicated = combined.filter((item, index, self) =>
            index === self.findIndex(t => t.id === item.id)
          );
          finalRecords = sortByTimestampDesc(deduplicated).slice(0, this.pageSize());

          flushedBufferCount = remainingBuffer.length;
          remainingBuffer.forEach(e => this.markAsNew(e.id));
          this.bufferedEvents.set([]); // Limpiar buffer para que no quede botón pendiente
          this.keepCursorsUpTo(1);
        } else {
          this.bufferedEvents.set(remainingBuffer);
        }

        const isUnrestrictedFamilyQuery = !activeSnapshot && bufferedIds.length === 0 && !activeFiltersExist;
        const reportedTotal = res.totalIsLowerBound
          ? Math.max(res.total, finalRecords.length)
          : Math.max(res.total + flushedBufferCount, finalRecords.length);
        this.records.set(finalRecords);
        this.applySearchTotal(idx, reportedTotal, res.totalIsLowerBound);
        if (isUnrestrictedFamilyQuery && !res.totalIsLowerBound) {
          this.syncFamilyCount(idx, reportedTotal);
        }
        this.hasMoreResults.set(res.next !== null);
        this.isLoading.set(false);
        this.isLoadingHistory.set(false);
      },
      error: err => this.failSearch(err, 'Error loading metadata page:')
    });
  }

  /**
   * Adelanto de la búsqueda progresiva: muestra lo que ya respondió `-recientes` mientras llega el
   * histórico. El buffer, el snapshot y las posiciones se resuelven con la página final.
   */
  private showRecentPreview(preview: MetadataPage, bufferPrefix?: MetaRecord[]): void {
    const prefix = bufferPrefix || [];
    const combined = [...prefix, ...preview.records]
      .filter((item, index, self) => index === self.findIndex(t => t.id === item.id));
    const records = prefix.length > 0 ? sortByTimestampDesc(combined).slice(0, this.pageSize()) : combined;
    this.records.set(records);
    const idx = this.activeIndex();
    if (idx) {
      this.applySearchTotal(idx, Math.max(preview.total, records.length), true);
    } else {
      this.totalRecords.set(Math.max(preview.total, records.length));
      this.totalIsLowerBound.set(true);
    }
    this.hasMoreResults.set(false);
    this.isLoading.set(false);
    this.isLoadingHistory.set(true);
  }

  /**
   * Total de la búsqueda. OpenSearch cuenta hasta 10 000 (PRD-OSR-01); si se detuvo en ese tope y no
   * hay filtros, el total exacto sale del `_count` de la familia, sin otra consulta. Con filtros se
   * conserva el mínimo ("Más de 10 000").
   */
  private applySearchTotal(index: MetaIndexName, total: number, isLowerBound: boolean): void {
    const familyTotal = isLowerBound && !this.hasActiveFilters(this.filters())
      ? this.familyTotalExcludingBuffer(index)
      : 0;
    const exact = familyTotal > 0 && familyTotal >= total;
    this.totalRecords.set(exact ? familyTotal : total);
    this.totalIsLowerBound.set(isLowerBound && !exact);
  }

  /**
   * `_count` de la familia sin los metadatos en espera: llegaron después del snapshot, así que aún
   * no cuentan en el total; se suman al mostrarlos (`applyBufferedEvents`).
   */
  private familyTotalExcludingBuffer(index: MetaIndexName): number {
    return Math.max(0, this.getFamilyCount(index) - this.bufferedEvents().length);
  }

  /** Un total exacto de la familia completa (sin filtros, snapshot ni buffer) actualiza el sidebar. */
  private syncFamilyCount(index: MetaIndexName, exactTotal: number): void {
    this.getIndexCounts.syncIndexCount(index, exactTotal);
    this.updateFamilyCountLocal(index, exactTotal);
  }

  /** Repite la última consulta (página, filtros y búsqueda por imagen) tras un error. */
  retryLastSearch(): void {
    if (!this.activeIndex()) return;
    this.loadCurrentPage();
  }

  /** Al salir de la vista: cancela la búsqueda en curso; si quedó a medias, se repite al volver. */
  cancelPendingSearch(): void {
    const pending = this.isLoading() || this.isLoadingHistory();
    this.activeSubscription?.unsubscribe();
    this.activeSubscription = undefined;
    if (pending) {
      this.records.set([]);
      this.isLoading.set(false);
      this.isLoadingHistory.set(false);
    }
  }

  /** Búsqueda por una imagen subida: el backend calcula su vector. */
  searchByImage(file: File, searchUrl?: string): Observable<MetaRecord[]> {
    return this.startSimilaritySearch({ imageFile: file, imageSearchUrl: searchUrl || null });
  }

  /**
   * "Buscar similares" desde un registro: compara su vector guardado directo en OpenSearch (k-NN),
   * sin pasar por el modelo del backend. La vista previa muestra la imagen del propio registro.
   */
  searchSimilarToRecord(record: MetaRecord): Observable<MetaRecord[]> {
    if (!record?.id || isSyntheticImageSearchId(record.id)) {
      return of([]);
    }
    return this.startSimilaritySearch({ similarToRecordId: record.id, imageSearchUrl: record.imgMinioObjectName || null });
  }

  /** Reemplaza los filtros por la búsqueda por similitud indicada y la ejecuta. */
  private startSimilaritySearch(similarity: Partial<MetaFilterState>): Observable<MetaRecord[]> {
    const idx = this.activeIndex();
    if (!isImageSearchableIndex(idx)) {
      return of([]);
    }
    const filters: MetaFilterState = { ...defaultFilterState(), ...similarity };
    const source = similaritySourceOf(filters);
    if (!source) {
      return of([]);
    }

    this.bufferedEvents.set([]);
    this.snapshotCutoff.set(null);
    this.allImageSearchResults.set([]);
    this.imageSearchLoadedFor = null;
    this.filters.set(filters);
    this.currentPage.set(1);
    this.isLoading.set(true);
    this.isLoadingHistory.set(false);
    this.searchError.set(null);

    if (this.activeSubscription) {
      this.activeSubscription.unsubscribe();
    }

    const searchObs = this.runSimilarity(idx, source).pipe(
      tap(records => {
        this.imageSearchLoadedFor = { index: idx, source };
        this.allImageSearchResults.set(records);
        records.forEach(r => this.incorporateRecordIntoFilterOptions(r));
        this.applyImagePagination();
        this.isLoading.set(false);
      }),
      catchError(err => {
        this.imageSearchLoadedFor = null;
        this.allImageSearchResults.set([]);
        this.failSearch(err, `Error searching "${idx}" by similarity in service:`);
        return of([]);
      }),
      share()
    );

    this.activeSubscription = searchObs.subscribe();
    return searchObs;
  }

  /** Un archivo va al backend; el id de un registro usa su vector guardado. */
  private runSimilarity(index: MetaImageSearchIndex, source: File | string): Observable<MetaRecord[]> {
    return typeof source === 'string'
      ? this.searchSimilar.similarTo(index, source)
      : this.searchSimilar.execute(index, source);
  }

  private areFiltersEqual(a: MetaFilterState, b: MetaFilterState): boolean {
    if (a.confiabilidadMin !== b.confiabilidadMin) return false;
    if (a.confiabilidadMax !== b.confiabilidadMax) return false;
    if (a.search !== b.search) return false;
    if (a.coincidenciaFiltro !== b.coincidenciaFiltro) return false;
    if (a.imageSearchUrl !== b.imageSearchUrl) return false;
    if (a.imageFile !== b.imageFile) return false;
    if ((a.similarToRecordId || null) !== (b.similarToRecordId || null)) return false;

    // Compare dates
    const dateA = a.timestampDesde ? new Date(a.timestampDesde).getTime() : null;
    const dateB = b.timestampDesde ? new Date(b.timestampDesde).getTime() : null;
    if (dateA !== dateB) return false;

    const dateEndA = a.timestampHasta ? new Date(a.timestampHasta).getTime() : null;
    const dateEndB = b.timestampHasta ? new Date(b.timestampHasta).getTime() : null;
    if (dateEndA !== dateEndB) return false;

    return MULTI_SELECT_FILTER_FIELDS.every(field => sameSelection(a[field], b[field]));
  }
}
