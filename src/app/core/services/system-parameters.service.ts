import { Injectable, inject, signal } from '@angular/core';
import { Observable, throwError } from 'rxjs';
import { catchError, finalize, tap } from 'rxjs/operators';
import {
  DEFAULT_SYSTEM_PARAMETERS,
  SystemParametersResponse,
  SystemParametersUpdatePayload,
  SystemParametersValues
} from '../domain/entities/system-parameters.models';
import { ISystemParametersRepository } from '../domain/repositories/system-parameters.repository';
import { LoggerService } from './logger.service';

@Injectable({
  providedIn: 'root'
})
export class SystemParametersService {
  private readonly repository = inject(ISystemParametersRepository);
  private readonly logger = inject(LoggerService);

  readonly parameters = signal<SystemParametersValues | null>(null);
  readonly updatedBy = signal<string | null>(null);
  readonly updatedAt = signal<string | null>(null);
  readonly isLoading = signal<boolean>(false);
  readonly isSaving = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  loadParameters(): Observable<SystemParametersResponse> {
    this.isLoading.set(true);
    this.error.set(null);

    return this.repository.getSystemParameters().pipe(
      tap(response => this.applyResponse(response)),
      catchError(err => {
        const message = this.extractErrorMessage(err, 'No se pudieron cargar los parámetros del sistema.');
        this.error.set(message);
        this.logger.error('Error in SystemParametersService.loadParameters:', err);
        return throwError(() => err);
      }),
      finalize(() => this.isLoading.set(false))
    );
  }

  updateParameters(payload: SystemParametersUpdatePayload): Observable<SystemParametersResponse> {
    this.isSaving.set(true);
    this.error.set(null);

    return this.repository.updateSystemParameters(payload).pipe(
      tap(response => this.applyResponse(response)),
      catchError(err => {
        const message = this.extractErrorMessage(err, 'No se pudieron actualizar los parámetros del sistema.');
        this.error.set(message);
        this.logger.error('Error in SystemParametersService.updateParameters:', err);
        return throwError(() => err);
      }),
      finalize(() => this.isSaving.set(false))
    );
  }

  resetToDefaults(): Observable<SystemParametersResponse> {
    return this.updateParameters({ ...DEFAULT_SYSTEM_PARAMETERS });
  }

  clearError(): void {
    this.error.set(null);
  }

  private applyResponse(response: SystemParametersResponse): void {
    this.parameters.set(response.parameters);
    this.updatedBy.set(response.updated_by ?? null);
    this.updatedAt.set(response.updated_at ?? null);
  }

  private extractErrorMessage(err: unknown, fallback: string): string {
    const anyErr = err as { error?: { detail?: unknown; message?: string }; message?: string } | null;
    const detail = anyErr?.error?.detail;
    if (typeof detail === 'string' && detail.trim()) {
      return detail;
    }
    if (Array.isArray(detail) && detail.length > 0) {
      const firstMsg = (detail[0] as { msg?: string } | undefined)?.msg;
      if (firstMsg) return firstMsg;
    }
    if (typeof anyErr?.error?.message === 'string' && anyErr.error.message.trim()) {
      return anyErr.error.message;
    }
    return fallback;
  }
}

