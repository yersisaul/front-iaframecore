import { CommonModule } from '@angular/common';
import {
  Component,
  EventEmitter,
  HostListener,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  computed,
  inject,
  signal
} from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators
} from '@angular/forms';
import {
  ActivationRequestResponse,
  ActivationRequestStatus,
  ENROLLMENT_HOST_ROLES,
  ENROLLMENT_TOKEN_CONSTRAINTS,
  EnrollmentHostRole,
  EnrollmentTokenLifecycle,
  EnrollmentTokenResponse,
  LicenseUploadRequest,
  getEnrollmentTokenLifecycle,
  parseAndValidateLicenseFile
} from '../../../core/domain/entities/host-enrollment.models';
import { HostEnrollmentService } from '../../../core/services/host-enrollment.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { copyToClipboard } from '../../../core/utils/clipboard.util';
import { extractHttpErrorDetail } from '../../../core/utils/http-error.util';
import { ConfirmDeleteModalComponent } from '../confirm-delete-modal/confirm-delete-modal.component';
import { CustomSelectComponent, SelectOption } from '../custom-select/custom-select.component';
import { MetricInputComponent } from '../metric-input/metric-input.component';

export type EnrollmentModalTab = 'tokens' | 'requests';
export type TokenFilterStatus = 'all' | 'active' | 'inactive';
export type RequestFilterStatus = 'all' | ActivationRequestStatus;

function integerValidator(): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const raw = control.value;
    if (raw === null || raw === undefined || raw === '') {
      return null;
    }
    const parsed = Number(raw);
    return Number.isInteger(parsed) ? null : { integer: true };
  };
}

@Component({
  selector: 'app-host-enrollment-modal',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    CustomSelectComponent,
    MetricInputComponent,
    ConfirmDeleteModalComponent
  ],
  templateUrl: './host-enrollment-modal.component.html',
  styleUrl: './host-enrollment-modal.component.css'
})
export class HostEnrollmentModalComponent implements OnChanges {
  private readonly fb = inject(FormBuilder);
  readonly enrollmentService = inject(HostEnrollmentService);
  readonly permissionsService = inject(PermissionsService);

  @Input() show: boolean = false;
  @Input() initialTab: EnrollmentModalTab = 'tokens';
  @Output() close = new EventEmitter<void>();

  readonly constraints = ENROLLMENT_TOKEN_CONSTRAINTS;
  readonly roleOptions: SelectOption[] = ENROLLMENT_HOST_ROLES.map(r => ({
    label: r.label,
    value: r.value
  }));

  readonly canRead = computed(() => this.permissionsService.hasPermission('Hosts', 'ver'));
  readonly canUpdate = computed(() => this.permissionsService.hasPermission('Hosts', 'editar'));
  readonly canDelete = computed(() => this.permissionsService.hasPermission('Hosts', 'eliminar'));

  readonly activeTab = signal<EnrollmentModalTab>('tokens');

  // Contextual errors (shown inline only when an error occurs, never as top banners/toasts)
  readonly tokensLoadError = signal<string | null>(null);
  readonly requestsLoadError = signal<string | null>(null);
  readonly createTokenError = signal<string | null>(null);
  readonly tokenActionErrors = signal<Readonly<Record<string, string>>>({});
  readonly requestActionErrors = signal<Readonly<Record<string, string>>>({});

  // Tokens state
  readonly tokenSearchQuery = signal<string>('');
  readonly tokenStatusFilter = signal<TokenFilterStatus>('all');
  readonly showCreateTokenForm = signal<boolean>(false);
  readonly createdTokenSecrets = signal<Readonly<Record<string, string>>>({});
  readonly copiedSecretState = signal<{ tokenId: string; kind: 'token' | 'env' } | null>(null);
  readonly tokenToRevoke = signal<EnrollmentTokenResponse | null>(null);

  // Requests state
  readonly requestSearchQuery = signal<string>('');
  readonly requestStatusFilter = signal<RequestFilterStatus>('all');
  readonly copiedFingerprintId = signal<string | null>(null);
  readonly activeUploadRequestId = signal<string | null>(null);
  readonly licenseFileName = signal<string | null>(null);
  readonly licenseRawText = signal<string>('');
  readonly licenseValidationError = signal<string | null>(null);
  readonly parsedLicensePayload = signal<LicenseUploadRequest | null>(null);
  readonly requestToDelete = signal<ActivationRequestResponse | null>(null);

  readonly tokenForm = this.fb.nonNullable.group({
    descripcion: [
      '',
      [
        Validators.required,
        Validators.minLength(ENROLLMENT_TOKEN_CONSTRAINTS.descripcionMinLength),
        Validators.maxLength(ENROLLMENT_TOKEN_CONSTRAINTS.descripcionMaxLength)
      ]
    ],
    rol: [ENROLLMENT_TOKEN_CONSTRAINTS.defaultRole as EnrollmentHostRole, [Validators.required]],
    ttl_horas: [
      ENROLLMENT_TOKEN_CONSTRAINTS.ttlHorasDefault as number,
      [
        Validators.required,
        integerValidator(),
        Validators.min(ENROLLMENT_TOKEN_CONSTRAINTS.ttlHorasMin),
        Validators.max(ENROLLMENT_TOKEN_CONSTRAINTS.ttlHorasMax)
      ]
    ],
    max_usos: [
      ENROLLMENT_TOKEN_CONSTRAINTS.maxUsosDefault as number,
      [
        Validators.required,
        integerValidator(),
        Validators.min(ENROLLMENT_TOKEN_CONSTRAINTS.maxUsosMin),
        Validators.max(ENROLLMENT_TOKEN_CONSTRAINTS.maxUsosMax)
      ]
    ]
  });

  readonly tokenStatusCounts = computed(() => {
    const items = this.enrollmentService.tokens();
    let active = 0;
    let inactive = 0;
    for (const t of items) {
      if (t.active) {
        active++;
      } else {
        inactive++;
      }
    }
    return { all: items.length, active, inactive };
  });

  readonly filteredTokens = computed(() => {
    const query = this.tokenSearchQuery().trim().toLowerCase();
    const filter = this.tokenStatusFilter();
    return this.enrollmentService
      .tokens()
      .filter(t => {
        if (filter === 'active' && !t.active) return false;
        if (filter === 'inactive' && t.active) return false;
        if (!query) return true;
        return (
          t.descripcion.toLowerCase().includes(query) ||
          t.rol.toLowerCase().includes(query) ||
          t.created_by.toLowerCase().includes(query) ||
          t.token_id.toLowerCase().includes(query)
        );
      })
      .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0));
  });

  readonly requestStatusCounts = computed(() => {
    const items = this.enrollmentService.activationRequests();
    const counts = { all: items.length, pending: 0, issued: 0, activated: 0, rejected: 0 };
    for (const r of items) {
      if (r.status === 'pending') counts.pending++;
      else if (r.status === 'issued') counts.issued++;
      else if (r.status === 'activated') counts.activated++;
      else if (r.status === 'rejected') counts.rejected++;
    }
    return counts;
  });

  readonly filteredRequests = computed(() => {
    const query = this.requestSearchQuery().trim().toLowerCase();
    const filter = this.requestStatusFilter();
    return this.enrollmentService.activationRequests().filter(req => {
      if (filter !== 'all' && req.status !== filter) return false;
      if (!query) return true;
      return (
        req.hostname.toLowerCase().includes(query) ||
        req.fingerprint.toLowerCase().includes(query) ||
        req.request_id.toLowerCase().includes(query) ||
        (req.issued_by || '').toLowerCase().includes(query)
      );
    });
  });

  private backdropMouseDownTarget: EventTarget | null = null;
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['show'] && this.show) {
      this.activeTab.set(this.initialTab);
      this.tokensLoadError.set(null);
      this.requestsLoadError.set(null);
      this.createTokenError.set(null);
      this.tokenActionErrors.set({});
      this.requestActionErrors.set({});
      this.createdTokenSecrets.set({});
      this.copiedSecretState.set(null);
      this.showCreateTokenForm.set(false);
      this.closeLicensePanel();
      this.tokenSearchQuery.set('');
      this.requestSearchQuery.set('');
      this.tokenStatusFilter.set('all');
      this.requestStatusFilter.set('all');
      if (this.canRead()) {
        this.refreshAll();
      }
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    if (!this.show) return;
    event.stopPropagation();
    if (this.tokenToRevoke()) {
      if (!this.isRevokingSelectedToken()) {
        this.tokenToRevoke.set(null);
      }
      return;
    }
    if (this.requestToDelete()) {
      if (!this.isDeletingSelectedRequest()) {
        this.requestToDelete.set(null);
      }
      return;
    }
    this.onClose();
  }

  onBackdropMouseDown(event: MouseEvent): void {
    if (event.button === 0) {
      this.backdropMouseDownTarget = event.target;
    }
  }

  onBackdropMouseUp(event: MouseEvent): void {
    if (
      event.button === 0 &&
      this.backdropMouseDownTarget === event.currentTarget &&
      event.target === event.currentTarget
    ) {
      this.onClose();
    }
    this.backdropMouseDownTarget = null;
  }

  onClose(): void {
    this.close.emit();
  }

  setTab(tab: EnrollmentModalTab): void {
    this.activeTab.set(tab);
    this.showCreateTokenForm.set(false);
    this.createTokenError.set(null);
  }

  refreshCurrentTab(): void {
    if (!this.canRead()) return;
    if (this.activeTab() === 'tokens') {
      this.loadTokens();
    } else {
      this.loadActivationRequests();
    }
  }

  private refreshAll(): void {
    this.loadTokens();
    this.loadActivationRequests();
  }

  private loadTokens(): void {
    this.tokensLoadError.set(null);
    this.enrollmentService.loadTokens().subscribe({
      error: err => {
        this.tokensLoadError.set(
          extractHttpErrorDetail(err, 'No se pudieron cargar los tokens de enrolamiento.')
        );
      }
    });
  }

  private loadActivationRequests(): void {
    this.requestsLoadError.set(null);
    this.enrollmentService.loadActivationRequests().subscribe({
      error: err => {
        this.requestsLoadError.set(
          extractHttpErrorDetail(err, 'No se pudieron cargar las solicitudes de licencia.')
        );
      }
    });
  }

  // ── Tokens Actions ──────────────────────────────────────────────────────────

  openCreateTokenForm(): void {
    if (!this.canUpdate() || this.showCreateTokenForm()) return;
    this.showCreateTokenForm.set(true);
    this.createTokenError.set(null);
    this.resetTokenForm();
  }

  toggleCreateTokenForm(): void {
    if (!this.canUpdate()) return;
    const next = !this.showCreateTokenForm();
    this.showCreateTokenForm.set(next);
    this.createTokenError.set(null);
    if (next) {
      this.resetTokenForm();
    }
  }

  cancelCreateToken(): void {
    this.showCreateTokenForm.set(false);
    this.createTokenError.set(null);
    this.resetTokenForm();
  }

  private resetTokenForm(): void {
    this.tokenForm.reset({
      descripcion: '',
      rol: ENROLLMENT_TOKEN_CONSTRAINTS.defaultRole,
      ttl_horas: ENROLLMENT_TOKEN_CONSTRAINTS.ttlHorasDefault,
      max_usos: ENROLLMENT_TOKEN_CONSTRAINTS.maxUsosDefault
    });
  }

  submitCreateToken(): void {
    if (!this.canUpdate()) return;
    this.tokenForm.markAllAsTouched();
    if (this.tokenForm.invalid || this.enrollmentService.isCreatingToken()) return;

    const raw = this.tokenForm.getRawValue();
    const descripcion = raw.descripcion.trim();
    if (!descripcion) {
      this.tokenForm.controls.descripcion.setErrors({ required: true });
      return;
    }

    this.createTokenError.set(null);
    this.enrollmentService
      .createToken({
        descripcion,
        rol: raw.rol,
        ttl_horas: Number(raw.ttl_horas),
        max_usos: Number(raw.max_usos)
      })
      .subscribe({
        next: created => {
          this.createdTokenSecrets.update(prev => ({
            ...prev,
            [created.token_id]: created.token
          }));
          if (this.tokenStatusFilter() === 'inactive') {
            this.tokenStatusFilter.set('all');
          }
          const query = this.tokenSearchQuery().trim().toLowerCase();
          if (
            query &&
            !created.descripcion.toLowerCase().includes(query) &&
            !created.rol.toLowerCase().includes(query) &&
            !created.created_by.toLowerCase().includes(query) &&
            !created.token_id.toLowerCase().includes(query)
          ) {
            this.tokenSearchQuery.set('');
          }
          this.showCreateTokenForm.set(false);
          this.resetTokenForm();
        },
        error: err => {
          this.createTokenError.set(
            extractHttpErrorDetail(err, 'No se pudo generar el token de enrolamiento.')
          );
        }
      });
  }

  copyCreatedTokenSecret(tokenId: string, kind: 'token' | 'env'): void {
    const secret = this.createdTokenSecrets()[tokenId];
    if (!secret) return;
    const text = kind === 'env' ? `IAFRAME_ENROLLMENT_TOKEN=${secret}` : secret;
    copyToClipboard(text).then(() => {
      this.copiedSecretState.set({ tokenId, kind });
      if (this.copyTimer) clearTimeout(this.copyTimer);
      this.copyTimer = setTimeout(() => this.copiedSecretState.set(null), 2000);
    });
  }

  isSecretCopied(tokenId: string, kind: 'token' | 'env'): boolean {
    const current = this.copiedSecretState();
    return !!current && current.tokenId === tokenId && current.kind === kind;
  }

  dismissCreatedTokenSecret(tokenId: string): void {
    this.createdTokenSecrets.update(prev => {
      if (!(tokenId in prev)) return prev;
      const next = { ...prev };
      delete next[tokenId];
      return next;
    });
  }

  getTokenLifecycle(token: EnrollmentTokenResponse): EnrollmentTokenLifecycle {
    return getEnrollmentTokenLifecycle(token);
  }

  getTokenLifecycleLabel(lifecycle: EnrollmentTokenLifecycle): string {
    switch (lifecycle) {
      case 'active':
        return 'Activo';
      case 'revoked':
        return 'Revocado';
      case 'exhausted':
        return 'Agotado';
      case 'expired':
        return 'Expirado';
    }
  }

  openRevokeModal(token: EnrollmentTokenResponse): void {
    if (!this.canUpdate() || !token.active) return;
    this.tokenToRevoke.set(token);
  }

  confirmRevokeToken(): void {
    const token = this.tokenToRevoke();
    if (!token) return;
    this.enrollmentService.revokeToken(token.token_id).subscribe({
      next: () => {
        this.tokenToRevoke.set(null);
        this.clearRecordKey(this.tokenActionErrors, token.token_id);
        this.dismissCreatedTokenSecret(token.token_id);
      },
      error: err => {
        this.tokenToRevoke.set(null);
        this.setRecordKey(
          this.tokenActionErrors,
          token.token_id,
          extractHttpErrorDetail(err, 'No se pudo revocar el token.')
        );
      }
    });
  }

  isRevokingToken(tokenId: string): boolean {
    return this.enrollmentService.revokingTokenIds().has(tokenId);
  }

  isRevokingSelectedToken(): boolean {
    const token = this.tokenToRevoke();
    return !!token && this.isRevokingToken(token.token_id);
  }

  // ── Activation Requests Actions ─────────────────────────────────────────────

  getRequestStatusLabel(status: ActivationRequestStatus): string {
    switch (status) {
      case 'pending':
        return 'Pendiente';
      case 'issued':
        return 'Licencia subida';
      case 'activated':
        return 'Activada';
      case 'rejected':
        return 'Rechazada';
    }
  }

  copyFingerprint(request: ActivationRequestResponse): void {
    copyToClipboard(request.fingerprint).then(() => {
      this.copiedFingerprintId.set(request.request_id);
      if (this.copyTimer) clearTimeout(this.copyTimer);
      this.copyTimer = setTimeout(() => this.copiedFingerprintId.set(null), 1800);
    });
  }

  downloadActivationRequest(request: ActivationRequestResponse): void {
    const payload = JSON.stringify(request.solicitud ?? {}, null, 2);
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const safeName = (request.hostname || request.fingerprint || 'host').replace(/[^a-zA-Z0-9_-]/g, '_');
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `solicitud_licencia_${safeName}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  toggleLicensePanel(request: ActivationRequestResponse): void {
    if (!this.canUpdate()) return;
    if (this.activeUploadRequestId() === request.request_id) {
      this.closeLicensePanel();
      return;
    }
    this.activeUploadRequestId.set(request.request_id);
    this.licenseFileName.set(null);
    this.licenseRawText.set('');
    this.licenseValidationError.set(null);
    this.parsedLicensePayload.set(null);
  }

  closeLicensePanel(): void {
    this.activeUploadRequestId.set(null);
    this.licenseFileName.set(null);
    this.licenseRawText.set('');
    this.licenseValidationError.set(null);
    this.parsedLicensePayload.set(null);
  }

  onLicenseFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    this.licenseFileName.set(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      this.onLicenseTextInput(content);
    };
    reader.onerror = () => {
      this.licenseValidationError.set('No se pudo leer el archivo seleccionado.');
      this.parsedLicensePayload.set(null);
    };
    reader.readAsText(file);
    input.value = '';
  }

  onLicenseTextInput(rawText: string): void {
    this.licenseRawText.set(rawText);
    if (!rawText.trim()) {
      this.licenseValidationError.set(null);
      this.parsedLicensePayload.set(null);
      return;
    }
    const result = parseAndValidateLicenseFile(rawText);
    if (result.ok) {
      this.licenseValidationError.set(null);
      this.parsedLicensePayload.set(result.payload);
    } else {
      this.licenseValidationError.set(result.error);
      this.parsedLicensePayload.set(null);
    }
  }

  getLicenseMetadataSummary(payload: LicenseUploadRequest): { label: string; value: string }[] {
    const lic = payload.licencia || {};
    const summary: { label: string; value: string }[] = [];
    if (lic['tipo']) summary.push({ label: 'Tipo', value: String(lic['tipo']) });
    if (lic['emision']) summary.push({ label: 'Emisión', value: String(lic['emision']) });
    if (lic['expiracion']) summary.push({ label: 'Expiración', value: String(lic['expiracion']) });
    if (Array.isArray(lic['features'])) {
      summary.push({ label: 'Módulos', value: lic['features'].join(', ') });
    } else if (lic['features'] && typeof lic['features'] === 'object') {
      const activeKeys = Object.entries(lic['features'])
        .filter(([, val]) => Boolean(val))
        .map(([k]) => k);
      if (activeKeys.length > 0) {
        summary.push({ label: 'Módulos', value: activeKeys.join(', ') });
      }
    }
    summary.push({ label: 'Firma', value: `${payload.firma.length} caracteres` });
    return summary;
  }

  submitUploadLicense(request: ActivationRequestResponse): void {
    if (!this.canUpdate()) return;
    const payload = this.parsedLicensePayload();
    if (!payload || this.isUploadingRequest(request.request_id)) return;

    this.licenseValidationError.set(null);
    this.clearRecordKey(this.requestActionErrors, request.request_id);
    this.enrollmentService.uploadLicense(request.request_id, payload).subscribe({
      next: () => {
        this.closeLicensePanel();
      },
      error: err => {
        this.licenseValidationError.set(
          extractHttpErrorDetail(err, 'No se pudo cargar la licencia para el host.')
        );
      }
    });
  }

  isUploadingRequest(requestId: string): boolean {
    return this.enrollmentService.uploadingRequestIds().has(requestId);
  }

  openDeleteRequestModal(request: ActivationRequestResponse): void {
    if (!this.canDelete()) return;
    this.requestToDelete.set(request);
  }

  confirmDeleteRequest(): void {
    const req = this.requestToDelete();
    if (!req) return;
    this.enrollmentService.deleteActivationRequest(req.request_id).subscribe({
      next: () => {
        if (this.activeUploadRequestId() === req.request_id) {
          this.closeLicensePanel();
        }
        this.requestToDelete.set(null);
        this.clearRecordKey(this.requestActionErrors, req.request_id);
      },
      error: err => {
        this.requestToDelete.set(null);
        this.setRecordKey(
          this.requestActionErrors,
          req.request_id,
          extractHttpErrorDetail(err, 'No se pudo eliminar la solicitud de activación.')
        );
      }
    });
  }

  isDeletingRequest(requestId: string): boolean {
    return this.enrollmentService.deletingRequestIds().has(requestId);
  }

  isDeletingSelectedRequest(): boolean {
    const req = this.requestToDelete();
    return !!req && this.isDeletingRequest(req.request_id);
  }

  private setRecordKey(
    target: ReturnType<typeof signal<Readonly<Record<string, string>>>>,
    key: string,
    value: string
  ): void {
    target.update(prev => ({ ...prev, [key]: value }));
  }

  private clearRecordKey(
    target: ReturnType<typeof signal<Readonly<Record<string, string>>>>,
    key: string
  ): void {
    target.update(prev => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }
}

