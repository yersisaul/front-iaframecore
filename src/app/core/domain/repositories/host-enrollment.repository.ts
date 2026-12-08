import { Observable } from 'rxjs';
import {
  ActivationRequestResponse,
  EnrollmentTokenCreateRequest,
  EnrollmentTokenCreated,
  EnrollmentTokenResponse,
  LicenseUploadRequest
} from '../entities/host-enrollment.models';

export abstract class IHostEnrollmentRepository {
  abstract getTokens(): Observable<EnrollmentTokenResponse[]>;
  abstract createToken(payload: EnrollmentTokenCreateRequest): Observable<EnrollmentTokenCreated>;
  abstract revokeToken(tokenId: string): Observable<EnrollmentTokenResponse>;
  abstract getActivationRequests(): Observable<ActivationRequestResponse[]>;
  abstract uploadLicense(requestId: string, payload: LicenseUploadRequest): Observable<ActivationRequestResponse>;
  abstract deleteActivationRequest(requestId: string): Observable<Record<string, unknown>>;
}

