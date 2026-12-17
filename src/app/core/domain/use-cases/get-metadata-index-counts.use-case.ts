import { Injectable } from '@angular/core';
import { Observable, of } from 'rxjs';
import { tap } from 'rxjs/operators';
import { IIndexStatsRepository } from '../repositories/metadata.repository';
import { MetaIndexInfo, MetaIndexName } from '../entities/metadata.models';

/** Los conteos por familia se reutilizan durante 5 minutos. */
export const INDEX_COUNTS_TTL_MS = 5 * 60 * 1000;

/**
 * Documentos por familia con `_count`, independientes del filtro activo. Los documentos que
 * llegan en vivo se suman a la caché para no volver a contar en cada navegación.
 */
@Injectable({
  providedIn: 'root'
})
export class GetMetadataIndexCountsUseCase {
  private cached: { at: number; indices: MetaIndexInfo[] } | null = null;

  constructor(private statsRepository: IIndexStatsRepository) {}

  /** `force` ignora la caché. Los errores se propagan: quien llama decide qué conservar. */
  execute(force = false): Observable<MetaIndexInfo[]> {
    if (!force && this.cached && Date.now() - this.cached.at < INDEX_COUNTS_TTL_MS) {
      return of(this.cached.indices);
    }
    return this.statsRepository.getAvailableIndices().pipe(
      tap(indices => {
        if (indices && indices.length > 0) {
          this.cached = { at: Date.now(), indices };
        }
      })
    );
  }

  /** Un documento nuevo indexado en `index` (mensaje en vivo). */
  recordNewDocument(index: MetaIndexName): void {
    this.updateCachedCount(index, count => count + 1);
  }

  /** Sincroniza el conteo cacheado de `index` con un total exacto obtenido de OpenSearch. */
  syncIndexCount(index: MetaIndexName, exactCount: number): void {
    const safeCount = Math.max(0, Math.floor(exactCount));
    this.updateCachedCount(index, () => safeCount);
  }

  private updateCachedCount(index: MetaIndexName, transform: (current: number) => number): void {
    if (!this.cached) return;
    this.cached = {
      ...this.cached,
      indices: this.cached.indices.map(item =>
        item.name === index ? { ...item, count: transform(item.count) } : item
      )
    };
  }
}
