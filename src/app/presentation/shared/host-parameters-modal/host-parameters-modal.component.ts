import { CommonModule } from '@angular/common';
import {
  Component,
  HostListener,
  computed,
  effect,
  inject,
  input,
  output,
  signal
} from '@angular/core';
import {
  DEFAULT_HOST_PARAMETERS,
  HOST_MODEL_FORMAT_OPTIONS,
  HostModelFormat,
  HostParametersResponse,
  HostParametersUpdatePayload,
  HostParametersValues
} from '../../../core/domain/entities/host.models';
import { HostService } from '../../../core/services/host.service';
import { extractHttpErrorDetail } from '../../../core/utils/http-error.util';
import { CustomSelectComponent, SelectOption } from '../custom-select/custom-select.component';

export interface HostParametersTarget {
  fingerprint: string;
  hostname?: string;
}

export interface HostDefaultDiffItem {
  key: keyof HostParametersValues;
  label: string;
  currentLabel: string;
  defaultLabel: string;
}

@Component({
  selector: 'app-host-parameters-modal',
  standalone: true,
  imports: [CommonModule, CustomSelectComponent],
  templateUrl: './host-parameters-modal.component.html',
  styleUrl: './host-parameters-modal.component.css'
})
export class HostParametersModalComponent {
  private readonly hostService = inject(HostService);

  readonly show = input<boolean>(false);
  readonly host = input<HostParametersTarget | null>(null);
  readonly closed = output<void>();

  readonly formatSelectOptions: SelectOption[] = HOST_MODEL_FORMAT_OPTIONS.map(option => ({
    value: option.value,
    label: option.label,
    hint: option.hint
  }));

  readonly isLoading = signal<boolean>(false);
  readonly isSaving = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly successMessage = signal<string | null>(null);
  readonly restartRequired = signal<boolean>(false);
  readonly configured = signal<boolean>(true);
  readonly showResetModal = signal<boolean>(false);

  readonly savedParameters = signal<HostParametersValues | null>(null);
  readonly selectedFormat = signal<HostModelFormat>(DEFAULT_HOST_PARAMETERS.formato_modelo);
  readonly recordVideo = signal<boolean>(DEFAULT_HOST_PARAMETERS.grabacion_de_video);

  private backdropMouseDownTarget: EventTarget | null = null;
  private resetBackdropMouseDownTarget: EventTarget | null = null;

  readonly changedPayload = computed<HostParametersUpdatePayload>(() => {
    const saved = this.savedParameters();
    if (!saved) return {};

    const payload: HostParametersUpdatePayload = {};
    if (this.selectedFormat() !== saved.formato_modelo) {
      payload.formato_modelo = this.selectedFormat();
    }
    if (this.recordVideo() !== saved.grabacion_de_video) {
      payload.grabacion_de_video = this.recordVideo();
    }
    return payload;
  });

  readonly hasChanges = computed(() => Object.keys(this.changedPayload()).length > 0);

  readonly isFormatModified = computed(() => {
    const saved = this.savedParameters();
    return !!saved && this.selectedFormat() !== saved.formato_modelo;
  });

  readonly isRecordingModified = computed(() => {
    const saved = this.savedParameters();
    return !!saved && this.recordVideo() !== saved.grabacion_de_video;
  });

  readonly isAlreadyDefault = computed(() => {
    const current = this.savedParameters();
    if (!current) return true;
    return (
      current.formato_modelo === DEFAULT_HOST_PARAMETERS.formato_modelo &&
      current.grabacion_de_video === DEFAULT_HOST_PARAMETERS.grabacion_de_video
    );
  });

  readonly changedDefaultsPreview = computed<HostDefaultDiffItem[]>(() => {
    const current = this.savedParameters();
    if (!current) return [];

    const items: HostDefaultDiffItem[] = [];
    if (current.formato_modelo !== DEFAULT_HOST_PARAMETERS.formato_modelo) {
      items.push({
        key: 'formato_modelo',
        label: 'Formato de Modelo IA',
        currentLabel: this.getFormatLabel(current.formato_modelo),
        defaultLabel: this.getFormatLabel(DEFAULT_HOST_PARAMETERS.formato_modelo)
      });
    }
    if (current.grabacion_de_video !== DEFAULT_HOST_PARAMETERS.grabacion_de_video) {
      items.push({
        key: 'grabacion_de_video',
        label: 'Grabación de Video',
        currentLabel: current.grabacion_de_video ? 'Activada' : 'Desactivada',
        defaultLabel: DEFAULT_HOST_PARAMETERS.grabacion_de_video ? 'Activada' : 'Desactivada'
      });
    }
    return items;
  });

  constructor() {
    effect(() => {
      const visible = this.show();
      const target = this.host();
      if (visible && target?.fingerprint) {
        this.loadHostParameters(target.fingerprint);
      } else if (!visible) {
        this.resetTransientState();
      }
    });
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (!this.show() || this.isSaving()) return;
    if (this.showResetModal()) {
      this.closeResetModal();
      return;
    }
    this.close();
  }

  loadHostParameters(fingerprint: string): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);
    this.successMessage.set(null);
    this.restartRequired.set(false);

    this.hostService.getHostParameters(fingerprint).subscribe({
      next: response => {
        this.applyResponse(response);
        this.isLoading.set(false);
      },
      error: err => {
        this.errorMessage.set(
          extractHttpErrorDetail(err, 'No se pudieron cargar los parámetros del nodo.')
        );
        this.isLoading.set(false);
      }
    });
  }

  retryLoad(): void {
    const fingerprint = this.host()?.fingerprint;
    if (fingerprint && !this.isLoading()) {
      this.loadHostParameters(fingerprint);
    }
  }

  selectFormat(format: HostModelFormat | string): void {
    if (this.isLoading() || this.isSaving() || !format) return;
    this.selectedFormat.set(format as HostModelFormat);
  }

  onRecordVideoToggle(event: Event): void {
    if (this.isLoading() || this.isSaving()) return;
    const checked = (event.target as HTMLInputElement).checked;
    this.recordVideo.set(checked);
  }

  openResetModal(): void {
    if (this.isLoading() || this.isSaving() || this.isAlreadyDefault()) return;
    this.showResetModal.set(true);
  }

  closeResetModal(): void {
    if (this.isSaving()) return;
    this.showResetModal.set(false);
  }

  confirmResetDefaults(): void {
    const fingerprint = this.host()?.fingerprint;
    if (!fingerprint || this.isLoading() || this.isSaving()) return;

    this.executeUpdate(
      fingerprint,
      { ...DEFAULT_HOST_PARAMETERS },
      response =>
        response.restart_required
          ? 'Los parámetros del nodo se restablecieron a sus valores por defecto. El cambio de formato de modelo se aplicará al reiniciar el nodo.'
          : 'Los parámetros del nodo se restablecieron a sus valores por defecto.',
      'No se pudieron restaurar los parámetros del nodo.',
      true
    );
  }

  save(): void {
    const fingerprint = this.host()?.fingerprint;
    const payload = this.changedPayload();
    if (!fingerprint || Object.keys(payload).length === 0 || this.isSaving() || this.isLoading()) {
      return;
    }

    this.executeUpdate(
      fingerprint,
      payload,
      response =>
        response.restart_required
          ? 'Parámetros guardados. El cambio de formato de modelo se aplicará al reiniciar el nodo.'
          : 'Parámetros del nodo actualizados correctamente.',
      'No se pudieron guardar los parámetros del nodo.',
      false
    );
  }

  close(): void {
    if (this.isSaving()) return;
    this.closed.emit();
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
      this.close();
    }
    this.backdropMouseDownTarget = null;
  }

  onResetBackdropMouseDown(event: MouseEvent): void {
    if (event.button === 0) {
      this.resetBackdropMouseDownTarget = event.target;
    }
  }

  onResetBackdropMouseUp(event: MouseEvent): void {
    if (
      event.button === 0 &&
      this.resetBackdropMouseDownTarget === event.currentTarget &&
      event.target === event.currentTarget
    ) {
      this.closeResetModal();
    }
    this.resetBackdropMouseDownTarget = null;
  }

  private executeUpdate(
    fingerprint: string,
    payload: HostParametersUpdatePayload,
    buildSuccessMessage: (response: HostParametersResponse) => string,
    errorFallback: string,
    closeResetAfter: boolean
  ): void {
    this.isSaving.set(true);
    this.errorMessage.set(null);
    this.successMessage.set(null);
    this.restartRequired.set(false);

    this.hostService.updateHostParameters(fingerprint, payload).subscribe({
      next: response => {
        this.applyResponse(response);
        this.restartRequired.set(Boolean(response.restart_required));
        if (closeResetAfter) {
          this.showResetModal.set(false);
        }
        this.successMessage.set(buildSuccessMessage(response));
        this.isSaving.set(false);
      },
      error: err => {
        this.errorMessage.set(extractHttpErrorDetail(err, errorFallback));
        if (closeResetAfter) {
          this.showResetModal.set(false);
        }
        this.isSaving.set(false);
      }
    });
  }

  private applyResponse(response: HostParametersResponse): void {
    const values = response.parameters ?? {
      formato_modelo: this.selectedFormat(),
      grabacion_de_video: this.recordVideo()
    };
    this.savedParameters.set({ ...values });
    this.selectedFormat.set(values.formato_modelo);
    this.recordVideo.set(values.grabacion_de_video);
    this.configured.set(response.configured);
  }

  private getFormatLabel(value: HostModelFormat): string {
    return HOST_MODEL_FORMAT_OPTIONS.find(option => option.value === value)?.label ?? value;
  }

  private resetTransientState(): void {
    this.errorMessage.set(null);
    this.successMessage.set(null);
    this.restartRequired.set(false);
    this.showResetModal.set(false);
    this.isLoading.set(false);
    this.isSaving.set(false);
    this.savedParameters.set(null);
  }
}
