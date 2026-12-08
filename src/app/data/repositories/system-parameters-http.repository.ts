import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AppEnvironment } from '../../core/config/app-environment';
import { LoggerService } from '../../core/services/logger.service';
import {
  SystemParametersResponse,
  SystemParametersUpdatePayload
} from '../../core/domain/entities/system-parameters.models';
import { ISystemParametersRepository } from '../../core/domain/repositories/system-parameters.repository';

@Injectable({
  providedIn: 'root'
})
export class SystemParametersHttpRepository implements ISystemParametersRepository {
  private readonly http = inject(HttpClient);
  private readonly logger = inject(LoggerService);
  private readonly apiUrl = `${AppEnvironment.apiUrl}/frontend/system_parameters/`;

  getSystemParameters(): Observable<SystemParametersResponse> {
    return this.http.get<SystemParametersResponse>(this.apiUrl).pipe(
      catchError(err => {
        this.logger.error('Error in SystemParametersHttpRepository.getSystemParameters:', err);
        return throwError(() => err);
      })
    );
  }

  updateSystemParameters(payload: SystemParametersUpdatePayload): Observable<SystemParametersResponse> {
    return this.http.patch<SystemParametersResponse>(this.apiUrl, payload).pipe(
      catchError(err => {
        this.logger.error('Error in SystemParametersHttpRepository.updateSystemParameters:', err);
        return throwError(() => err);
      })
    );
  }
}

