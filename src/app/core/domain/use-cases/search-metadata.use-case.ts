import { Injectable } from '@angular/core';
import { Observable, concat, forkJoin, of, throwError } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import {
  IMetadataSearchRepository, MetadataPage, MetadataPagePosition, MetadataSearchError, MetadataSearchOptions,
  MetadataSearchResult, MetadataSearchScope, SearchCursor
} from '../repositories/metadata.repository';
import { MetaIndexName } from '../entities/metadata.models';
import { MetaFilterState } from '../entities/metadata.filters.models';

/** Tras detectar que una familia no expone `-recientes`/`-historico`, se reintenta pasados 5 minutos. */
export const TIER_RETRY_MS = 5 * 60 * 1000;

/**
 * Búsqueda paginada por cursor (`search_after`).
 *
 * Con un rango de fechas (incluido el de las últimas 24 h por defecto) consulta el alias de la
 * familia. Sin rango, la búsqueda es progresiva: primero `-recientes`, que se pinta al llegar,
 * y detrás `-historico`, que completa la página y el total. Un cursor por alias: al agotarse
 * `-recientes` la paginación sigue en `-historico` desde el principio. Si la instalación no
 * expone esos alias (403 o 404), la misma página se pide al alias de la familia: los valores
 * `sort` del cursor sirven en cualquier alias.
 */
@Injectable({
  providedIn: 'root'
})
export class SearchMetadataUseCase {
  private readonly tiersUnavailableSince = new Map<MetaIndexName, number>();

  constructor(private searchRepository: IMetadataSearchRepository) {}

  /** La búsqueda progresiva aplica solo sin rango de fechas. */
  static isProgressive(filters: MetaFilterState): boolean {
    return !filters.timestampDesde && !filters.timestampHasta;
  }

  /** Posición de la primera página para estos filtros. */
  firstPosition(index: MetaIndexName, filters: MetaFilterState): MetadataPagePosition {
    const progressive = SearchMetadataUseCase.isProgressive(filters) && this.tiersAvailable(index);
    return { scope: progressive ? 'recientes' : 'familia', after: null };
  }

  /**
   * Página que empieza en `position`. Emite una vez, o dos en la búsqueda progresiva: un adelanto
   * con `pending: true` (resultados de `-recientes`) y la página final con el histórico.
   */
  page(
    index: MetaIndexName,
    filters: MetaFilterState,
    position: MetadataPagePosition,
    pageSize: number,
    options?: MetadataSearchOptions
  ): Observable<MetadataPage> {
    const effective = this.effectivePosition(index, position);
    switch (effective.scope) {
      case 'recientes':
        return this.recentFirst(index, filters, effective.after, pageSize, options);
      case 'historico':
        return this.historyPage(index, filters, effective.after, pageSize, options);
      default:
        return this.familyPage(index, filters, effective.after, pageSize, options);
    }
  }

  /**
   * Posición tras saltar `skip` resultados desde `from`, sin traer documentos. `fromOffset` es
   * la cantidad de resultados anteriores a `from` (necesaria para cruzar de `-recientes` a
   * `-historico`). null si no hay tantos resultados.
   */
  advance(
    index: MetaIndexName,
    filters: MetaFilterState,
    from: MetadataPagePosition,
    fromOffset: number,
    skip: number,
    options?: MetadataSearchOptions
  ): Observable<MetadataPagePosition | null> {
    const effective = this.effectivePosition(index, from);
    if (effective.scope !== 'recientes') {
      return this.skipWithin(index, filters, effective.scope, effective.after, skip, options).pipe(
        catchError(err => this.onTierError(index, err, effective,
          () => this.skipWithin(index, filters, 'familia', effective.after, skip, options)))
      );
    }

    const target = fromOffset + skip;
    return this.searchRepository.count(index, filters, withScope(options, 'recientes')).pipe(
      switchMap(recentTotal => target < recentTotal
        ? this.skipWithin(index, filters, 'recientes', effective.after, skip, options)
        : target === recentTotal
          ? of<MetadataPagePosition | null>({ scope: 'historico', after: null })
          : this.skipWithin(index, filters, 'historico', null, target - recentTotal, options)),
      catchError(err => this.onTierError(index, err, effective,
        () => this.skipWithin(index, filters, 'familia', effective.after, skip, options)))
    );
  }

  // ── Alcances ──────────────────────────────────────────────────────────────

  private familyPage(
    index: MetaIndexName, filters: MetaFilterState, after: SearchCursor | null, size: number, options?: MetadataSearchOptions
  ): Observable<MetadataPage> {
    return this.searchRepository.search(index, filters, after, size, withScope(options, 'familia')).pipe(
      map(res => toPage(res, res.records, res.nextCursor ? { scope: 'familia', after: res.nextCursor } : null))
    );
  }

  /** `-recientes` se emite en cuanto llega; `-historico` rellena la página (o solo cuenta) detrás. */
  private recentFirst(
    index: MetaIndexName, filters: MetaFilterState, after: SearchCursor | null, size: number, options?: MetadataSearchOptions
  ): Observable<MetadataPage> {
    const position: MetadataPagePosition = { scope: 'recientes', after };
    return this.searchRepository.search(index, filters, after, size, withScope(options, 'recientes')).pipe(
      switchMap(recent => {
        const preview: MetadataPage = { ...toPage(recent, recent.records, null), pending: true };
        const fill = recent.nextCursor ? 0 : Math.max(0, size - recent.records.length);
        const history$ = this.searchRepository.search(index, filters, null, fill, withScope(options, 'historico')).pipe(
          map((history): MetadataPage => ({
            records: [...recent.records, ...history.records],
            total: recent.total + history.total,
            totalIsLowerBound: recent.totalIsLowerBound || history.totalIsLowerBound,
            next: recent.nextCursor
              ? { scope: 'recientes', after: recent.nextCursor }
              : history.nextCursor ? { scope: 'historico', after: history.nextCursor } : null,
            pending: false
          }))
        );
        return concat(of(preview), history$);
      }),
      catchError(err => this.onTierError(index, err, position,
        () => this.familyPage(index, filters, after, size, options)))
    );
  }

  /** Página dentro de `-historico`; el total suma lo que hay en `-recientes`. */
  private historyPage(
    index: MetaIndexName, filters: MetaFilterState, after: SearchCursor | null, size: number, options?: MetadataSearchOptions
  ): Observable<MetadataPage> {
    const position: MetadataPagePosition = { scope: 'historico', after };
    return forkJoin([
      this.searchRepository.search(index, filters, after, size, withScope(options, 'historico')),
      this.searchRepository.search(index, filters, null, 0, withScope(options, 'recientes'))
    ]).pipe(
      map(([history, recent]): MetadataPage => ({
        records: history.records,
        total: recent.total + history.total,
        totalIsLowerBound: recent.totalIsLowerBound || history.totalIsLowerBound,
        next: history.nextCursor ? { scope: 'historico', after: history.nextCursor } : null,
        pending: false
      })),
      catchError(err => this.onTierError(index, err, position,
        () => this.familyPage(index, filters, after, size, options)))
    );
  }

  private skipWithin(
    index: MetaIndexName, filters: MetaFilterState, scope: MetadataSearchScope, after: SearchCursor | null,
    skip: number, options?: MetadataSearchOptions
  ): Observable<MetadataPagePosition | null> {
    return this.searchRepository.skipCursor(index, filters, after, skip, withScope(options, scope)).pipe(
      map(cursor => cursor ? { scope, after: cursor } : null)
    );
  }

  // ── Disponibilidad de -recientes / -historico ─────────────────────────────

  private tiersAvailable(index: MetaIndexName): boolean {
    const since = this.tiersUnavailableSince.get(index);
    if (since === undefined) return true;
    if (Date.now() - since >= TIER_RETRY_MS) {
      this.tiersUnavailableSince.delete(index);
      return true;
    }
    return false;
  }

  /** Con los alias por antigüedad no disponibles, una posición se traduce al alias de la familia. */
  private effectivePosition(index: MetaIndexName, position: MetadataPagePosition): MetadataPagePosition {
    if (position.scope === 'familia' || this.tiersAvailable(index)) return position;
    return { scope: 'familia', after: position.after };
  }

  /**
   * 403 o 404 sobre `-recientes`/`-historico`: la instalación no los expone. Se repite la misma
   * consulta sobre la familia, salvo al inicio del histórico, que la familia no puede expresar.
   */
  private onTierError<T>(
    index: MetaIndexName, err: unknown, position: MetadataPagePosition, onFamily: () => Observable<T>
  ): Observable<T> {
    const tierMissing = err instanceof MetadataSearchError && (err.kind === 'forbidden' || err.kind === 'not_found');
    if (!tierMissing || position.scope === 'familia') {
      return throwError(() => err);
    }
    this.tiersUnavailableSince.set(index, Date.now());
    if (position.scope === 'historico' && position.after === null) {
      return throwError(() => err);
    }
    return onFamily();
  }
}

function withScope(options: MetadataSearchOptions | undefined, scope: MetadataSearchScope): MetadataSearchOptions {
  return { ...(options || {}), scope };
}

function toPage(res: MetadataSearchResult, records: MetadataSearchResult['records'], next: MetadataPagePosition | null): MetadataPage {
  return { records, total: res.total, totalIsLowerBound: res.totalIsLowerBound, next, pending: false };
}
