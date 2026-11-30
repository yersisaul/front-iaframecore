import { Injectable, signal, inject } from '@angular/core';
import { createEntityStore } from '../utils/entity-store.util';
import { LoggerService } from '../../core/services/logger.service';
import { Observable, forkJoin, of } from 'rxjs';
import { defaultIfEmpty, map, tap, catchError } from 'rxjs/operators';
import { Schedule, ScheduleMapper } from '../domain/entities/schedule.models';
import { IScheduleRepository } from '../domain/repositories/schedule.repository';

@Injectable({
  providedIn: 'root'
})
export class ScheduleService {
  private readonly logger = inject(LoggerService);
  private readonly store = createEntityStore<Schedule>({ getId: s => s.id });
  readonly schedules = this.store.items;
  readonly isLoading = signal(false);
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

  constructor(private scheduleRepository: IScheduleRepository) { }

  /**
   * Fetches ALL schedules from the backend and optionally filters by hostFingerprint
   * on the client side.
   */
  getSchedulesByHost(hostFingerprint: string): Observable<Schedule[]> {
    if (this.schedules().length === 0) {
      this.isLoading.set(true);
    }
    return this.scheduleRepository.getAll().pipe(
      map(all => {
        // Filter client-side by the host fingerprint
        return all.filter(s => s.hostFingerprint === hostFingerprint);
      }),
      tap(schedules => {
        this.schedules.set(schedules);
        this.isLoading.set(false);
      }),
      catchError(err => {
        this.logger.warn('ScheduleService.getSchedulesByHost', err);
        this.schedules.set([]);
        this.isLoading.set(false);
        return of([]);
      })
    );
  }

  /**
   * Fetches ALL schedules without filtering. Used by the Horarios view.
   */
  getAllSchedules(): Observable<Schedule[]> {
    if (this.schedules().length === 0) {
      this.isLoading.set(true);
    }
    return this.scheduleRepository.getAll().pipe(
      tap(schedules => {
        this.schedules.set(schedules);
        this.isLoading.set(false);
      }),
      catchError(err => {
        this.logger.warn('ScheduleService.getAllSchedules', err);
        this.schedules.set([]);
        this.isLoading.set(false);
        return of([]);
      })
    );
  }

  registerSchedule(dto: any): Observable<any> {
    return this.scheduleRepository.register(dto);
  }

  updateSchedule(scheduleId: string, dto: any): Observable<any> {
    return this.scheduleRepository.update(scheduleId, dto);
  }

  /**
   * Asocia o quita una analítica de un horario. Al asociarla se quita de los demás horarios (en el backend y en el
   * store): una analítica tiene un solo horario.
   */
  setAnalyticAssociation(schedule: Schedule, analyticId: string, associate: boolean): Observable<void> {
    const others = associate
      ? this.schedules().filter(s => s.id !== schedule.id && s.analyticIds.includes(analyticId))
      : [];
    const ids = associate
      ? schedule.analyticIds.includes(analyticId) ? schedule.analyticIds : [...schedule.analyticIds, analyticId]
      : schedule.analyticIds.filter(id => id !== analyticId);
    return this.saveAll([
      ...others.map(other => this.saveAnalyticIds(other, other.analyticIds.filter(id => id !== analyticId))),
      this.saveAnalyticIds(schedule, ids)
    ]);
  }

  /** Deja la analítica en el horario indicado, o sin horario con `null`. No hace nada si ya estaba así. */
  assignAnalyticSchedule(analyticId: string, scheduleId: string | null): Observable<void> {
    const current = this.schedules().filter(s => s.analyticIds.includes(analyticId));
    if (current.length <= 1 && (current[0]?.id ?? null) === scheduleId) {
      return of(undefined);
    }
    if (scheduleId === null) {
      return this.saveAll(current.map(s => this.saveAnalyticIds(s, s.analyticIds.filter(id => id !== analyticId))));
    }
    const target = this.schedules().find(s => s.id === scheduleId);
    if (!target) {
      this.logger.error(`[ScheduleService] assignAnalyticSchedule: horario destino "${scheduleId}" no está en el store`);
      return of(undefined);
    }
    return this.setAnalyticAssociation(target, analyticId, true);
  }

  private saveAnalyticIds(schedule: Schedule, analyticIds: string[]): Observable<void> {
    return this.updateSchedule(schedule.id, ScheduleMapper.toUpdateRequest(schedule, analyticIds)).pipe(
      tap(() => this.addOrUpdateScheduleLocal({ ...schedule, analyticIds })),
      map(() => undefined)
    );
  }

  private saveAll(requests: Observable<void>[]): Observable<void> {
    return forkJoin(requests).pipe(defaultIfEmpty(undefined), map(() => undefined));
  }

  updateScheduleState(scheduleId: string, status: 'activo' | 'inactivo'): Observable<any> {
    return this.scheduleRepository.updateState(scheduleId, status);
  }

  deleteSchedule(scheduleId: string): Observable<any> {
    return this.scheduleRepository.delete(scheduleId);
  }

  updateScheduleStatusLocal(scheduleId: string, status: 'activo' | 'inactivo'): void {
    this.store.patch(scheduleId, { status });
  }

  deleteScheduleLocal(scheduleId: string): void {
    this.store.remove(scheduleId);
  }

  addOrUpdateScheduleLocal(schedule: Schedule): void {
    this.store.upsert(schedule);
  }

  migrateHostLocal(oldFingerprint: string, newFingerprint: string): void {
    this.store.patchWhere(s => s.hostFingerprint === oldFingerprint, s => ({ ...s, hostFingerprint: newFingerprint }));
  }

  /**
   * Determina si un horario está actualmente vigente y en ejecución en el momento actual.
   * Evalúa el estado del horario ('activo'), sus fechas límite y la frecuencia (diaria o única).
   */
  isScheduleActive(schedule: Schedule | null | undefined, now: Date = new Date()): boolean {
    if (!schedule || schedule.status !== 'activo') {
      return false;
    }
    if (!schedule.start || !schedule.end || isNaN(schedule.start.getTime()) || isNaN(schedule.end.getTime())) {
      return false;
    }

    const freq = (schedule.frequency || '').toLowerCase().trim();

    if (freq === 'diario') {
      const currentMinutes = now.getHours() * 60 + now.getMinutes();
      const startMinutes = schedule.start.getHours() * 60 + schedule.start.getMinutes();
      const endMinutes = schedule.end.getHours() * 60 + schedule.end.getMinutes();

      if (startMinutes <= endMinutes) {
        return currentMinutes >= startMinutes && currentMinutes <= endMinutes;
      } else {
        // Franja horaria que cruza la medianoche (ej. 22:00 a 06:00)
        return currentMinutes >= startMinutes || currentMinutes <= endMinutes;
      }
    }

    return now >= schedule.start && now <= schedule.end;
  }
}