import { Injectable, signal, inject } from '@angular/core';
import { applyHostEntitySlice, createEntityStore } from '../utils/entity-store.util';
import { LoggerService } from '../../core/services/logger.service';
import { Observable, of } from 'rxjs';
import { tap, catchError } from 'rxjs/operators';
import { Analytic } from '../domain/entities/analytic.models';
import { IAnalyticRepository } from '../domain/repositories/analytic.repository';

@Injectable({
  providedIn: 'root'
})
export class AnalyticService {
  private readonly logger = inject(LoggerService);
  private readonly store = createEntityStore<Analytic>({ getId: a => a.id });
  readonly analytics = this.store.items;
  readonly isLoading = signal(false);
  readonly activeHostFingerprint = signal<string | null>(null);
  readonly isViewActive = signal<boolean>(false);

  readonly newRecordIds = this.store.newIds;
  readonly updatedRecordIds = this.store.updatedIds;
  readonly deletingRecordIds = this.store.deletingIds;
  readonly activeStatusIds = this.store.activeStatusIds;
  readonly inactiveStatusIds = this.store.inactiveStatusIds;

  markAsNew(id: string): void {
    this.store.markNew(id);
  }

  markAsUpdated(id: string): void {
    this.store.markUpdated(id);
  }

  markAsDeleting(id: string): void {
    this.store.markDeleting(id);
  }

  markAsStatusActive(id: string): void {
    this.store.markStatusActive(id);
  }

  markAsStatusInactive(id: string): void {
    this.store.markStatusInactive(id);
  }

  constructor(private analyticRepository: IAnalyticRepository) { }

  getAnalyticsByHost(hostFingerprint: string, animateNew = false): Observable<Analytic[]> {
    this.isLoading.set(true);
    const isHostMode = this.activeHostFingerprint() === hostFingerprint;
    return this.analyticRepository.getByHost(hostFingerprint).pipe(
      tap(hostAnalytics => {
        applyHostEntitySlice(
          this.store,
          hostAnalytics,
          this.activeHostFingerprint,
          hostFingerprint,
          a => a.hostFingerprint,
          a => a.id,
          animateNew
        );
        this.isLoading.set(false);
      }),
      catchError(err => {
        this.logger.warn('AnalyticService.getAnalyticsByHost', err);
        if (isHostMode) {
          this.analytics.set([]);
        }
        this.isLoading.set(false);
        return of([]);
      })
    );
  }

  getAllAnalytics(): Observable<Analytic[]> {
    this.isLoading.set(true);
    this.activeHostFingerprint.set(null);
    return this.analyticRepository.getAll().pipe(
      tap(analytics => {
        this.analytics.set(analytics);
        this.isLoading.set(false);
      }),
      catchError(err => {
        this.logger.warn('AnalyticService.getAllAnalytics', err);
        this.analytics.set([]);
        this.isLoading.set(false);
        return of([]);
      })
    );
  }

  registerAnalytic(payload: any): Observable<any> {
    return this.analyticRepository.register(payload);
  }

  updateAnalytic(analyticId: string, payload: any): Observable<any> {
    return this.analyticRepository.update(analyticId, payload);
  }

  updateAnalyticStatus(analyticId: string, status: 'active' | 'inactive'): Observable<any> {
    return this.analyticRepository.updateStatus(analyticId, status);
  }

  deleteAnalytic(analyticId: string): Observable<any> {
    return this.analyticRepository.delete(analyticId);
  }

  updateAnalyticStatusLocal(analyticId: string, status: 'active' | 'inactive'): void {
    this.store.patch(analyticId, { status });
  }

  /** Añade la analítica al store o la reemplaza si ya estaba (p. ej. la respuesta de crearla). */
  upsertAnalyticLocal(analytic: Analytic): void {
    this.store.upsert(analytic);
  }

  deleteAnalyticLocal(analyticId: string): void {
    this.store.remove(analyticId);
  }

  migrateHostLocal(oldFingerprint: string, newFingerprint: string): void {
    if (this.activeHostFingerprint() === oldFingerprint) {
      this.activeHostFingerprint.set(newFingerprint);
    }
    this.store.patchWhere(a => a.hostFingerprint === oldFingerprint, a => ({ ...a, hostFingerprint: newFingerprint }));
  }
}