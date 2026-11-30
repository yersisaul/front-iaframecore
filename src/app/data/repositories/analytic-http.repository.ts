import { Injectable, inject } from '@angular/core';
import { LoggerService } from '../../core/services/logger.service';
import { HttpClient } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { map, catchError } from 'rxjs/operators';
import { Analytic, AnalyticDTO, AnalyticMapper } from '../../core/domain/entities/analytic.models';
import { IAnalyticRepository } from '../../core/domain/repositories/analytic.repository';
import { AppEnvironment } from '../../core/config/app-environment';

@Injectable({
  providedIn: 'root'
})
export class AnalyticHttpRepository implements IAnalyticRepository {
  private readonly logger = inject(LoggerService);
  private readonly apiUrl = `${AppEnvironment.apiUrl}/frontend/analytics`;

  constructor(private http: HttpClient) {}

  getAll(): Observable<Analytic[]> {
    return this.http.get<AnalyticDTO[]>(`${this.apiUrl}/`).pipe(
      map(dtos => (dtos || []).map(AnalyticMapper.toDomain)),
      catchError(err => {
        this.logger.error('Error in AnalyticHttpRepository.getAll:', err);
        return of([]);
      })
    );
  }

  getByHost(hostFingerprint: string): Observable<Analytic[]> {
    return this.http.get<AnalyticDTO[]>(`${this.apiUrl}/${hostFingerprint}`).pipe(
      map(dtos => (dtos || []).map(AnalyticMapper.toDomain)),
      catchError(err => {
        this.logger.error('Error in AnalyticHttpRepository.getByHost:', err);
        return of([]);
      })
    );
  }

  register(payload: any): Observable<any> {
    this.logger.debug('[AnalyticHttpRepository] POST /frontend/analytics/ payload:', payload);
    return this.http.post<any>(`${this.apiUrl}/`, payload).pipe(
      catchError(err => {
        this.logger.error('[AnalyticHttpRepository] Error en register (POST):', err);
        throw err;
      })
    );
  }

  update(analyticId: string, payload: any): Observable<any> {
    // PUT /frontend/analytics/{analytic_id}
    this.logger.debug(`[AnalyticHttpRepository] PUT /frontend/analytics/${analyticId} payload:`, payload);
    return this.http.put<any>(`${this.apiUrl}/${analyticId}`, payload).pipe(
      catchError(err => {
        this.logger.error(`[AnalyticHttpRepository] Error en update (PUT ${analyticId}):`, err);
        throw err;
      })
    );
  }

  updateStatus(analyticId: string, status: 'active' | 'inactive'): Observable<any> {
    // PATCH /frontend/analytics/{analytic_id}
    return this.http.patch(`${this.apiUrl}/${analyticId}`, {
      status: status
    }).pipe(
      catchError(err => {
        if (AppEnvironment.enableBackendWorkarounds && 
            (err.status === 500 || (err.status !== 400 && err.status !== 401 && err.status !== 403 && err.status !== 404 && err.status !== 422))) {
          this.logger.warn('[BACKEND-WORKAROUND] updateStatus failed. Swallowing error as per workaround config.', err);
          return of(null);
        }
        throw err;
      })
    );
  }

  delete(analyticId: string): Observable<any> {
    // DELETE /frontend/analytics/{analytic_id}
    return this.http.delete<any>(`${this.apiUrl}/${analyticId}`).pipe(
      catchError(err => {
        if (AppEnvironment.enableBackendWorkarounds && 
            (err.status === 500 || (err.status !== 400 && err.status !== 401 && err.status !== 403 && err.status !== 404 && err.status !== 422))) {
          this.logger.warn('[BACKEND-WORKAROUND] delete failed. Swallowing error as per workaround config.', err);
          return of(null);
        }
        throw err;
      })
    );
  }
}
