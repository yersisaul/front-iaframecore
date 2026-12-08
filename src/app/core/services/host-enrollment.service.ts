import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { finalize, tap } from 'rxjs/operators';
import {
  ActivationRequestResponse,
  EnrollmentTokenCreateRequest,
  EnrollmentTokenCreated,
  EnrollmentTokenResponse,
  LicenseUploadRequest
} from '../domain/entities/host-enrollment.models';
import { IHostEnrollmentRepository } from '../domain/repositories/host-enrollment.repository';

function sortTokensByCreatedAtDesc(items: EnrollmentTokenResponse[]): EnrollmentTokenResponse[] {
  return [...items].sort((a, b) => {
    const timeA = Date.parse(a.created_at) || 0;
    const timeB = Date.parse(b.created_at) || 0;
    return timeB - timeA;
  });
}

@Injectable({
  providedIn: 'root'
})
export class HostEnrollmentService {
  private readonly repository = inject(IHostEnrollmentRepository);

  readonly tokens = signal<EnrollmentTokenResponse[]>([]);
  readonly activationRequests = signal<ActivationRequestResponse[]>([]);

  readonly isLoadingTokens = signal<boolean>(false);
  readonly isLoadingRequests = signal<boolean>(false);
  readonly isCreatingToken = signal<boolean>(false);
  readonly revokingTokenIds = signal<ReadonlySet<string>>(new Set());
  readonly uploadingRequestIds = signal<ReadonlySet<string>>(new Set());
  readonly deletingRequestIds = signal<ReadonlySet<string>>(new Set());

  readonly activeTokensCount = computed(() => this.tokens().filter(t => t.active).length);
  readonly pendingRequestsCount = computed(
    () => this.activationRequests().filter(r => r.status === 'pending').length
  );

  loadTokens(): Observable<EnrollmentTokenResponse[]> {
    this.isLoadingTokens.set(true);
    return this.repository.getTokens().pipe(
      tap(items => this.tokens.set(sortTokensByCreatedAtDesc(items))),
      finalize(() => this.isLoadingTokens.set(false))
    );
  }

  createToken(payload: EnrollmentTokenCreateRequest): Observable<EnrollmentTokenCreated> {
    this.isCreatingToken.set(true);
    return this.repository.createToken(payload).pipe(
      tap(created => {
        const { token: _secret, ...summary } = created;
        this.tokens.update(list =>
          sortTokensByCreatedAtDesc([summary, ...list.filter(item => item.token_id !== summary.token_id)])
        );
      }),
      finalize(() => this.isCreatingToken.set(false))
    );
  }

  revokeToken(tokenId: string): Observable<EnrollmentTokenResponse> {
    this.addPendingId(this.revokingTokenIds, tokenId);
    return this.repository.revokeToken(tokenId).pipe(
      tap(updated => {
        this.tokens.update(list =>
          sortTokensByCreatedAtDesc(list.map(item => (item.token_id === tokenId ? updated : item)))
        );
      }),
      finalize(() => this.removePendingId(this.revokingTokenIds, tokenId))
    );
  }

  loadActivationRequests(): Observable<ActivationRequestResponse[]> {
    this.isLoadingRequests.set(true);
    return this.repository.getActivationRequests().pipe(
      tap(items => this.activationRequests.set(items)),
      finalize(() => this.isLoadingRequests.set(false))
    );
  }

  uploadLicense(requestId: string, payload: LicenseUploadRequest): Observable<ActivationRequestResponse> {
    this.addPendingId(this.uploadingRequestIds, requestId);
    return this.repository.uploadLicense(requestId, payload).pipe(
      tap(updated => {
        this.activationRequests.update(list =>
          list.map(item => (item.request_id === requestId ? updated : item))
        );
      }),
      finalize(() => this.removePendingId(this.uploadingRequestIds, requestId))
    );
  }

  deleteActivationRequest(requestId: string): Observable<Record<string, unknown>> {
    this.addPendingId(this.deletingRequestIds, requestId);
    return this.repository.deleteActivationRequest(requestId).pipe(
      tap(() => {
        this.activationRequests.update(list => list.filter(item => item.request_id !== requestId));
      }),
      finalize(() => this.removePendingId(this.deletingRequestIds, requestId))
    );
  }

  private addPendingId(
    target: ReturnType<typeof signal<ReadonlySet<string>>>,
    id: string
  ): void {
    target.update(prev => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }

  private removePendingId(
    target: ReturnType<typeof signal<ReadonlySet<string>>>,
    id: string
  ): void {
    target.update(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }
}

