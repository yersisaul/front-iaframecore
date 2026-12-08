import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormBuilder,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators
} from '@angular/forms';
import {
  DEFAULT_SYSTEM_PARAMETERS,
  SYSTEM_PARAMETERS_META,
  SystemParameterKey,
  SystemParameterMeta,
  SystemParametersUpdatePayload,
  SystemParametersValues
} from '../../../core/domain/entities/system-parameters.models';
import { PermissionsService } from '../../../core/services/permissions.service';
import { SystemParametersService } from '../../../core/services/system-parameters.service';
import { MetricInputComponent } from '../../shared/metric-input/metric-input.component';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';

export type ConfigTabId = 'parametros';

export interface ConfigTabDefinition {
  id: ConfigTabId;
  label: string;
  shortLabel: string;
  icon: string;
  subtitle: string;
}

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
  selector: 'app-configuracion',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, PageHeaderComponent, MetricInputComponent],
  templateUrl: './configuracion.html',
  styleUrl: './configuracion.css'
})
export class Configuracion implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);
  readonly systemParametersService = inject(SystemParametersService);
  readonly permissionsService = inject(PermissionsService);

  readonly tabs: readonly ConfigTabDefinition[] = [
    {
      id: 'parametros',
      label: 'Parámetros del Sistema',
      shortLabel: 'Parámetros',
      icon: 'icon-settings',
      subtitle: 'Ajusta los umbrales de detección, seguimiento y duración de clips de eventos del sistema.'
    }
  ];

  readonly activeTab = signal<ConfigTabId>('parametros');
  readonly activeTabInfo = computed(
    () => this.tabs.find(tab => tab.id === this.activeTab()) ?? this.tabs[0]
  );

  readonly detectionParams: readonly SystemParameterMeta[] = SYSTEM_PARAMETERS_META.filter(
    item => item.category === 'deteccion'
  );
  readonly clipParams: readonly SystemParameterMeta[] = SYSTEM_PARAMETERS_META.filter(
    item => item.category === 'clips'
  );

  readonly canEdit = computed(() =>
    this.permissionsService.hasPermission('system_parameters', 'editar')
  );

  readonly parameters = this.systemParametersService.parameters;
  readonly updatedBy = this.systemParametersService.updatedBy;
  readonly updatedAt = this.systemParametersService.updatedAt;
  readonly isLoading = this.systemParametersService.isLoading;
  readonly isSaving = this.systemParametersService.isSaving;
  readonly errorMessage = this.systemParametersService.error;

  readonly successMessage = signal<string | null>(null);
  readonly showResetModal = signal<boolean>(false);

  private backdropMouseDownTarget: EventTarget | null = null;

  readonly form: FormGroup<{
    humbral_similitud_color: FormControl<number>;
    humbral_similitud_reid: FormControl<number>;
    max_frames_to_delete: FormControl<number>;
    segundos_previos: FormControl<number>;
    segundos_posteriores: FormControl<number>;
  }>;

  private readonly formSnapshot = signal<SystemParametersValues>({
    ...DEFAULT_SYSTEM_PARAMETERS
  });

  readonly totalClipSeconds = computed(() => {
    const v = this.formSnapshot();
    return (Number(v.segundos_previos) || 0) + (Number(v.segundos_posteriores) || 0);
  });

  readonly changedPayload = computed<SystemParametersUpdatePayload>(() => {
    const current = this.parameters();
    const draft = this.formSnapshot();
    if (!current) return {};

    const payload: SystemParametersUpdatePayload = {};
    for (const meta of SYSTEM_PARAMETERS_META) {
      const nextVal = Number(draft[meta.key]);
      if (Number.isInteger(nextVal) && nextVal !== current[meta.key]) {
        payload[meta.key] = nextVal;
      }
    }
    return payload;
  });

  readonly hasChanges = computed(() => Object.keys(this.changedPayload()).length > 0);

  readonly isAlreadyDefault = computed(() => {
    const current = this.parameters();
    if (!current) return true;
    return SYSTEM_PARAMETERS_META.every(
      meta => current[meta.key] === DEFAULT_SYSTEM_PARAMETERS[meta.key]
    );
  });

  readonly changedDefaultsPreview = computed(() => {
    const current = this.parameters();
    if (!current) return [];
    return SYSTEM_PARAMETERS_META
      .filter(meta => current[meta.key] !== meta.defaultValue)
      .map(meta => ({
        meta,
        currentValue: current[meta.key]
      }));
  });

  constructor() {
    this.form = this.fb.nonNullable.group({
      humbral_similitud_color: this.buildControl('humbral_similitud_color'),
      humbral_similitud_reid: this.buildControl('humbral_similitud_reid'),
      max_frames_to_delete: this.buildControl('max_frames_to_delete'),
      segundos_previos: this.buildControl('segundos_previos'),
      segundos_posteriores: this.buildControl('segundos_posteriores')
    });

    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.formSnapshot.set(this.form.getRawValue());
      });

    effect(() => {
      if (this.canEdit()) {
        this.form.enable({ emitEvent: false });
      } else {
        this.form.disable({ emitEvent: false });
      }
    });
  }

  ngOnInit(): void {
    this.loadParameters();
  }

  setTab(tabId: ConfigTabId): void {
    this.activeTab.set(tabId);
  }

  loadParameters(): void {
    this.systemParametersService.loadParameters().subscribe({
      next: response => {
        this.syncForm(response.parameters);
      },
      error: () => {
        // Error signal is handled by SystemParametersService
      }
    });
  }

  onRangeInput(key: SystemParameterKey, event: Event): void {
    if (!this.canEdit()) return;
    const raw = (event.target as HTMLInputElement | null)?.value;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;

    const control = this.form.controls[key];
    control.setValue(Math.trunc(parsed));
    control.markAsDirty();
    control.markAsTouched();
  }

  onSubmit(): void {
    if (!this.canEdit() || this.isSaving()) return;

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const payload = this.changedPayload();
    if (Object.keys(payload).length === 0) return;

    this.successMessage.set(null);
    this.systemParametersService.updateParameters(payload).subscribe({
      next: response => {
        this.syncForm(response.parameters);
        this.successMessage.set('Parámetros del sistema actualizados correctamente.');
      },
      error: () => {
        // Error signal is handled by SystemParametersService
      }
    });
  }

  discardChanges(): void {
    const current = this.parameters();
    if (!current || this.isSaving()) return;
    this.successMessage.set(null);
    this.systemParametersService.clearError();
    this.syncForm(current);
  }

  openResetModal(): void {
    if (!this.canEdit() || this.isSaving() || this.isAlreadyDefault()) return;
    this.showResetModal.set(true);
  }

  closeResetModal(): void {
    if (this.isSaving()) return;
    this.showResetModal.set(false);
  }

  confirmResetDefaults(): void {
    if (!this.canEdit() || this.isSaving()) return;

    this.successMessage.set(null);
    this.systemParametersService.resetToDefaults().subscribe({
      next: response => {
        this.syncForm(response.parameters);
        this.showResetModal.set(false);
        this.successMessage.set(
          'Los parámetros del sistema se restablecieron a sus valores por defecto.'
        );
      },
      error: () => {
        this.showResetModal.set(false);
      }
    });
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
      this.closeResetModal();
    }
    this.backdropMouseDownTarget = null;
  }

  isFieldModified(key: SystemParameterKey): boolean {
    const current = this.parameters();
    if (!current) return false;
    const draftValue = Number(this.formSnapshot()[key]);
    return Number.isInteger(draftValue) && draftValue !== current[key];
  }

  getControlValue(key: SystemParameterKey): number {
    return this.form.controls[key].value;
  }

  getFieldError(meta: SystemParameterMeta): string | null {
    const control = this.form.controls[meta.key];
    if (!control || !(control.touched || control.dirty) || !control.errors) {
      return null;
    }
    if (control.errors['required']) {
      return 'Este campo es obligatorio.';
    }
    if (control.errors['integer']) {
      return 'Debe ser un número entero.';
    }
    if (control.errors['min'] || control.errors['max']) {
      return `Valor permitido: ${meta.min} – ${meta.max}.`;
    }
    return 'Valor inválido.';
  }

  dismissSuccess(): void {
    this.successMessage.set(null);
  }

  dismissError(): void {
    this.systemParametersService.clearError();
  }

  private buildControl(key: SystemParameterKey): FormControl<number> {
    const meta = SYSTEM_PARAMETERS_META.find(item => item.key === key)!;
    return this.fb.nonNullable.control(meta.defaultValue, [
      Validators.required,
      Validators.min(meta.min),
      Validators.max(meta.max),
      integerValidator()
    ]);
  }

  private syncForm(values: SystemParametersValues): void {
    this.form.reset(values, { emitEvent: false });
    this.form.markAsPristine();
    this.form.markAsUntouched();
    this.formSnapshot.set({ ...values });
  }
}
