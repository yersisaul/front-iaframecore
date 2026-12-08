import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { AppEnvironment } from '../../core/config/app-environment';
import {
  ActivationRequestResponse,
  EnrollmentTokenCreateRequest,
  EnrollmentTokenCreated,
  EnrollmentTokenResponse,
  LicenseUploadRequest
} from '../../core/domain/entities/host-enrollment.models';
import { IHostEnrollmentRepository } from '../../core/domain/repositories/host-enrollment.repository';

@Injectable({
  providedIn: 'root'
})
export class HostEnrollmentHttpRepository implements IHostEnrollmentRepository {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${AppEnvironment.apiUrl}/frontend/host_enrollment`;

  getTokens(): Observable<EnrollmentTokenResponse[]> {
    return this.http.get<EnrollmentTokenResponse[]>(`${this.apiUrl}/tokens`).pipe(
      map(items => items ?? [])
    );
  }

  createToken(payload: EnrollmentTokenCreateRequest): Observable<EnrollmentTokenCreated> {
    return this.http.post<EnrollmentTokenCreated>(`${this.apiUrl}/tokens`, payload);
  }

  revokeToken(tokenId: string): Observable<EnrollmentTokenResponse> {
    const encodedId = encodeURIComponent(tokenId);
    return this.http.delete<EnrollmentTokenResponse>(`${this.apiUrl}/tokens/${encodedId}`);
  }

  getActivationRequests(): Observable<ActivationRequestResponse[]> {
    return this.http.get<ActivationRequestResponse[]>(`${this.apiUrl}/activation_requests`).pipe(
      map(items => items ?? [])
    );
  }

  uploadLicense(requestId: string, payload: LicenseUploadRequest): Observable<ActivationRequestResponse> {
    const encodedId = encodeURIComponent(requestId);
    return this.http.put<ActivationRequestResponse>(`${this.apiUrl}/activation_requests/${encodedId}/license`, payload);
  }

  deleteActivationRequest(requestId: string): Observable<Record<string, unknown>> {
    const encodedId = encodeURIComponent(requestId);
    return this.http.delete<Record<string, unknown>>(`${this.apiUrl}/activation_requests/${encodedId}`);
  }
}

