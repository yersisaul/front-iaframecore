import { Injectable } from '@angular/core';
import { Observable, of } from 'rxjs';
import { tap } from 'rxjs/operators';
import { IMetadataSearchRepository } from '../repositories/metadata.repository';
import { MetaIndexName } from '../entities/metadata.models';

/** La fecha más antigua retenida solo cambia una vez al día: se reutiliza durante 1 hora. */
export const RETENTION_TTL_MS = 60 * 60 * 1000;

/** Inicio de la retención real de una familia: límite inferior del calendario y de la URL. */
@Injectable({
  providedIn: 'root'
})
export class GetMetadataRetentionWindowUseCase {
  private readonly cache = new Map<MetaIndexName, { at: number; value: Date | null }>();

  constructor(private searchRepository: IMetadataSearchRepository) {}

  execute(index: MetaIndexName): Observable<Date | null> {
    const cached = this.cache.get(index);
    if (cached && Date.now() - cached.at < RETENTION_TTL_MS) {
      return of(cached.value);
    }
    return this.searchRepository.getOldestTimestamp(index).pipe(
      tap(value => this.cache.set(index, { at: Date.now(), value }))
    );
  }
}
