import { Injectable } from '@angular/core';
import { Observable, of } from 'rxjs';
import { tap } from 'rxjs/operators';
import { IFilterCatalogRepository, MetadataTimeRange } from '../repositories/metadata.repository';
import { MetaIndexName } from '../entities/metadata.models';
import { MetaFilterOptions } from '../entities/metadata.filters.models';

/** Los menús se reutilizan durante 5 minutos por familia y rango. */
export const FILTER_CATALOG_TTL_MS = 5 * 60 * 1000;

/**
 * Valores de los menús de filtros, en una consulta aparte de la búsqueda. Sin rango explícito
 * (`desde` y `hasta` null) el adaptador los calcula sobre las últimas 24 h de la familia.
 */
@Injectable({
  providedIn: 'root'
})
export class GetMetadataFilterCatalogUseCase {
  private readonly cache = new Map<string, { at: number; options: MetaFilterOptions }>();

  constructor(private catalogRepository: IFilterCatalogRepository) {}

  execute(index: MetaIndexName, range: MetadataTimeRange): Observable<MetaFilterOptions> {
    const key = GetMetadataFilterCatalogUseCase.keyOf(index, range);
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < FILTER_CATALOG_TTL_MS) {
      return of(cached.options);
    }
    return this.catalogRepository.getFilterOptions(index, range).pipe(
      tap(options => this.cache.set(key, { at: Date.now(), options }))
    );
  }

  static keyOf(index: MetaIndexName, range: MetadataTimeRange): string {
    const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
    return JSON.stringify([index, iso(range.desde), iso(range.hasta)]);
  }
}
