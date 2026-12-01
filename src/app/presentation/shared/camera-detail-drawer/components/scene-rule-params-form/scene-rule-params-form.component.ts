import {
  Component,
  DestroyRef,
  EventEmitter,
  HostBinding,
  Input,
  OnDestroy,
  OnInit,
  Output,
  ViewChild,
  computed,
  inject,
  linkedSignal,
  signal
} from '@angular/core';
import { outputFromObservable, takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Observable, Subject, Subscription, interval, merge, of, timer } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, map, switchMap, tap } from 'rxjs/operators';
import { Analytic, getSceneRuleTitle } from '../../../../../core/domain/entities/analytic.models';
import { extractHttpErrorDetail } from '../../../../../core/utils/http-error.util';
import { Camera } from '../../../../../core/domain/entities/camera.models';
import { Schedule } from '../../../../../core/domain/entities/schedule.models';
import {
  CompileResponse,
  FromTemplateResponse,
  type ResolveModelResponse,
  SceneRuleCreateRequest,
  SceneRuleTemplateParam,
  SceneRuleTemplateRequest,
  SceneRuleTemplateResponse,
  SCENE_RULE_LIMITS,
  clampSceneRuleReactivation,
  cloneJsonObject,
  buildSceneRuleUpdatePayload,
  SceneRuleUpdateContext,
  formatSceneRuleModelName,
  parseSceneRuleMetadatos,
  toSceneRuleMetadatos
} from '../../../../../core/domain/entities/scene-rule.models';
import { AnalyticService } from '../../../../../core/services/analytic.service';
import { PermissionsService } from '../../../../../core/services/permissions.service';
import { SceneRuleService } from '../../../../../core/services/scene-rule.service';
import { ConfirmDeleteModalComponent } from '../../../confirm-delete-modal/confirm-delete-modal.component';
import { CustomSelectComponent, SelectOption } from '../../../custom-select/custom-select.component';
import { JsonCodeComponent, formatJson } from '../../../json-code/json-code.component';
import { MetricInputComponent } from '../../../metric-input/metric-input.component';
import { SchedulePickerComponent } from '../../../schedule-picker/schedule-picker.component';
import { AnalyticActionsBuilderComponent } from '../analytic-actions-builder/analytic-actions-builder.component';
import {
  TemplateParamView,
  buildTemplateParamOptions,
  coerceTemplateParamValue,
  describeTemplateParam,
  initialTemplateParamValues,
  orderTemplateParams
} from '../../../../../core/utils/scene-rule-template.util';
import {
  CatalogTemplateEntry,
  CompileErrorState,
  IDLE_RULE_GENERATION,
  ModelCoverageOption,
  PreviewRequest,
  PreviewResult,
  ProposalDraft,
  ResolveResult,
  ResolverState,
  RuleGenerationStatus,
  SceneRuleCreatedEvent,
  SceneRuleFlowTab,
  SceneRuleUpdatedEvent
} from './helpers/scene-rule-form.types';
import {
  buildModelCoverageOptions,
  buildTemplateSelectOptions,
  formatElapsedMmSs,
  mapCompileHttpError,
  mapProposalsToDrafts,
  parseSceneRuleJson,
  pickResolvedModel,
  validateSceneRuleFormInputs
} from './helpers/scene-rule-form.util';

export {
  IDLE_RULE_GENERATION,
  type RuleGenerationStatus,
  type SceneRuleCreatedEvent,
  type SceneRuleFlowTab,
  type SceneRuleUpdatedEvent
};

/** Los mensajes de éxito son efímeros: se cierran solos pasado este tiempo (ms). */
export const SCENE_RULE_SUCCESS_MESSAGE_MS = 4000;

const TEMPLATE_NAME_ERROR = `Ingresa un nombre válido (1–${SCENE_RULE_LIMITS.nameMax} caracteres) para guardar la plantilla.`;
const TEMPLATE_SAVED_MESSAGE = 'Guardada en tu biblioteca de plantillas.';

/**
 * Formulario de la columna derecha de Reglas de Escena (crear y editar), como `analytic-params-form` para las
 * analíticas tradicionales: pestañas Prompt IA / Plantillas / JSON, «Parámetros y modelo», horario y acciones.
 * El marco (cabecera, Guardar, Minimizar, PiP, lienzo) lo pone `camera-detail-drawer`, que llama a `submit()`.
 *
 * El modo lo decide `analytic`: sin regla se crea (cada pestaña empieza de cero al cambiar), con regla se edita
 * (las pestañas comparten la regla de trabajo y Guardar hace PUT).
 */

@Component({
  selector: 'app-scene-rule-params-form',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    CustomSelectComponent,
    JsonCodeComponent,
    MetricInputComponent,
    AnalyticActionsBuilderComponent,
    ConfirmDeleteModalComponent,
    SchedulePickerComponent
  ],
  templateUrl: './scene-rule-params-form.component.html',
  styleUrl: './scene-rule-params-form.component.css'
})
export class SceneRuleParamsFormComponent implements OnInit, OnDestroy {
  private readonly destroyRef = inject(DestroyRef);
  readonly limits = SCENE_RULE_LIMITS;
  readonly sceneRuleService = inject(SceneRuleService);
  readonly permissionsService = inject(PermissionsService);
  private analyticService = inject(AnalyticService);
  private pendingChecksSub: Subscription | null = null;

  // ── Entradas ────────────────────────────────────────────────────────────────────────────────
  private readonly cameraSignal = signal<Camera | null>(null);
  private readonly analyticSignal = signal<Analytic | null>(null);
  private loadedAnalyticId: string | null = null;
  private initialScheduleIdValue: string | null = null;
  private hasUserChangedSchedule = false;

  @Input()
  set camera(value: Camera | null) {
    const prevId = this.cameraSignal()?.id;
    const prevZones = this.cameraSignal()?.sceneZones;
    this.cameraSignal.set(value);
    const cameraChanged = value?.id !== prevId || value?.sceneZones !== prevZones;
    if (cameraChanged && !this.isEditMode() && this.activeTab() === 'catalog') {
      if (this.selectedTemplateId()) {
        this.requestPreview(true);
      }
      if (this.initialized) {
        this.refreshUserTemplates();
      }
    }
  }
  get camera(): Camera | null {
    return this.cameraSignal();
  }

  /** Regla que se edita; `null` = crear una nueva. */
  @Input()
  set analytic(value: Analytic | null) {
    this.analyticSignal.set(value);
    const nextId = value?.id ?? null;
    if (nextId === this.loadedAnalyticId) {
      return;
    }
    this.loadedAnalyticId = nextId;
    if (value) {
      this.initializeEdit(value);
    } else {
      this.resetForCreate();
    }
  }
  get analytic(): Analytic | null {
    return this.analyticSignal();
  }

  @Input()
  set initialScheduleId(value: string | null) {
    this.initialScheduleIdValue = value ?? null;
    if (!this.hasUserChangedSchedule) {
      this.selectedScheduleId.set(this.initialScheduleIdValue);
    }
  }
  get initialScheduleId(): string | null {
    return this.initialScheduleIdValue;
  }

  @Input() hostFingerprint = '';
  @Input() schedules: Schedule[] = [];

  @Output() openZonesEditor = new EventEmitter<void>();
  /** El usuario pidió cancelar la generación: el marco pide confirmación y luego llama a `cancelCompile()`. */
  @Output() cancelRequested = new EventEmitter<void>();
  @Output() ruleCreated = new EventEmitter<SceneRuleCreatedEvent>();
  @Output() ruleUpdated = new EventEmitter<SceneRuleUpdatedEvent>();

  @ViewChild('actionsBuilder') actionsBuilder?: AnalyticActionsBuilderComponent;

  readonly isEditMode = computed<boolean>(() => Boolean(this.analyticSignal()));
  readonly compilerEnabled = this.sceneRuleService.compilerEnabled;
  readonly isLoadingCatalog = this.sceneRuleService.isLoadingCatalog;
  readonly catalogError = signal<string | null>(null);
  private initialized = false;

  // ── Pestañas ────────────────────────────────────────────────────────────────────────────────
  readonly activeTab = signal<SceneRuleFlowTab>('prompt');

  // ── Horario y acciones (compartidos por todas las pestañas) ────────────────────────────────
  readonly selectedScheduleId = signal<string | null>(null);
  readonly sharedInitialActions = signal<Record<string, any>>({});
  private sharedActions: Record<string, any> = {};
  readonly hasAttemptedSubmit = signal<boolean>(false);

  // ── Prompt IA (crear y recompilar) ──────────────────────────────────────────────────────────
  readonly promptText = signal<string>('');
  readonly lastCompiledPrompt = signal<string>('');
  readonly isCompiling = signal<boolean>(false);
  readonly elapsedSeconds = signal<number>(0);
  readonly compileError = signal<CompileErrorState | null>(null);
  readonly compileResult = signal<CompileResponse | null>(null);
  readonly proposalDrafts = signal<ProposalDraft[]>([]);
  readonly selectedProposalIndex = signal<number | null>(null);
  private compileSub: Subscription | null = null;
  private compileTimerSub: Subscription | null = null;

  // ── «Parámetros y modelo» (Plantillas, JSON y la regla de trabajo al editar) ──────────────────
  readonly editableNombre = signal<string>('');
  readonly editableReactivationMin = signal<number>(5);
  readonly editableMetadatos = signal<boolean>(false);
  private hasCustomNombre = false;
  readonly isSubmitting = signal<boolean>(false);
  readonly submitError = signal<string | null>(null);
  readonly isSavingTemplate = signal<boolean>(false);
  readonly templateSavedMessage = signal<string | null>(null);
  readonly templateError = signal<string | null>(null);

  // ── Plantillas: catálogo (crear y editar) y plantillas guardadas (crear) ──────────────────────
  readonly selectedTemplateId = signal<string | null>(null);
  readonly paramValues = signal<Record<string, any>>({});
  readonly isLoadingPreview = signal<boolean>(false);
  readonly preview = signal<FromTemplateResponse | null>(null);
  readonly previewError = signal<string | null>(null);
  /** Regla editada a mano en «Ver detalle técnico»; tiene prioridad sobre la de la plantilla. */
  readonly reglaOverride = signal<Record<string, any> | null>(null);
  readonly reglaJsonInvalid = signal<boolean>(false);
  readonly selectedUserTemplateId = signal<string | null>(null);
  readonly userTemplatesError = signal<string | null>(null);
  /** La plantilla guardada elegida se está editando en la tarjeta del catálogo. */
  readonly editingUserTemplate = signal<boolean>(false);
  readonly isLoadingTemplateDetail = signal<boolean>(false);
  readonly formNombre = signal<string>('');
  readonly formDescripcion = signal<string>('');
  readonly formReglaJson = signal<string>('{\n  \n}');
  readonly isSavingTemplateForm = signal<boolean>(false);
  readonly templateFormError = signal<string | null>(null);
  private editingTemplateId: string | null = null;
  private editingOriginPrompt: string | null | undefined = undefined;
  private editingOriginSupuestos: string[] | undefined = undefined;
  readonly deleteTarget = signal<SceneRuleTemplateResponse | null>(null);
  readonly isDeletingTemplate = signal<boolean>(false);
  readonly deleteError = signal<string | null>(null);

  // ── JSON de la regla (crear desde JSON / regla de trabajo al editar) ──────────────────────────
  readonly ruleJsonText = signal<string>('{\n  \n}');
  readonly ruleJson = signal<Record<string, any> | null>(null);
  readonly ruleJsonError = signal<string | null>(null);
  /** Modelo actual de la regla editada: el selector lo conserva si sigue siendo compatible. */
  private readonly initialModelPath = signal<string | null>(null);
  /** El JSON a medias de «Ver detalle técnico» (regla de trabajo al editar) no es válido todavía. */
  readonly detailJsonInvalid = signal<boolean>(false);

  // ── «Ver detalle técnico» (texto del panel plegable) ─────────────────────────────────────────
  /** La regla que vuelve de la propia edición del panel: no reescribe el texto (ni mueve el cursor del usuario). */
  private techEchoKey: string | null = null;

  // ── Modelo de detección (`/resolve_model`) ───────────────────────────────────────────────────
  readonly isResolvingModel = signal<boolean>(false);
  readonly modelOptions = signal<ModelCoverageOption[]>([]);
  readonly selectedModelo = signal<string | null>(null);
  readonly modeloAccion = signal<string | null>(null);
  readonly modelMotivo = signal<string>('');
  readonly modelResolveError = signal<string | null>(null);
  readonly lastModelResponse = signal<ResolveModelResponse | null>(null);

  private readonly immediatePreview$ = new Subject<PreviewRequest>();
  private readonly debouncedPreview$ = new Subject<PreviewRequest>();
  private readonly subscriptions = new Subscription();
  private templatesSub: Subscription | null = null;

  /** Al editar una plantilla guardada, el formulario ocupa el alto de la columna para que el JSON use todo el espacio. */
  @HostBinding('class.is-editing-template') get hostIsEditingTemplate(): boolean {
    return this.isEditingTemplateForm();
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════════
  // Derivados
  // ═════════════════════════════════════════════════════════════════════════════════════════════

  readonly cameraZoneTypes = computed<ReadonlySet<string>>(
    () => new Set<string>((this.cameraSignal()?.sceneZones?.zonas || []).map(z => z.tipo).filter(Boolean))
  );

  readonly formattedElapsedTime = computed(() => formatElapsedMmSs(this.elapsedSeconds()));

  readonly promptLength = computed(() => this.promptText().trim().length);
  readonly visibleDraftsCount = computed(() => this.proposalDrafts().filter(d => !d.discarded).length);
  readonly hasProposals = computed(() => this.proposalDrafts().length > 0);
  readonly isAnyDraftSubmitting = computed(() => this.proposalDrafts().some(d => !d.discarded && d.isSubmitting));

  readonly selectedDraft = computed<ProposalDraft | null>(() => {
    const visible = this.proposalDrafts().filter(d => !d.discarded);
    if (visible.length === 0) {
      return null;
    }
    const idx = this.selectedProposalIndex();
    return visible.find(d => d.index === idx) ?? visible[0];
  });

  /** Fase de la generación: generando, con propuestas, o terminada sin regla usable. */
  readonly generation = computed<RuleGenerationStatus>(() => {
    const proposals = this.visibleDraftsCount();
    let phase: RuleGenerationStatus['phase'] = 'idle';
    if (this.isCompiling()) {
      phase = 'compiling';
    } else if (this.compileError()) {
      phase = 'attention';
    } else if (this.compileResult()) {
      phase = proposals > 0 ? 'done' : 'attention';
    }
    return { phase, elapsed: this.formattedElapsedTime(), proposals };
  });
  /** Estado de la generación con IA (para minimizar, flotar y confirmar desde el marco). */
  readonly generationStatus = outputFromObservable(toObservable(this.generation));
  readonly isGenerating = computed(() => this.generation().phase === 'compiling');

  /**
   * Al editar se trabaja sobre la regla del JSON: en JSON y Plantillas siempre, y en Prompt IA mientras no haya
   * propuestas (antes de generar se muestra la regla actual, editable y guardable).
   */
  readonly workingRuleActive = computed(
    () => this.isEditMode() && (this.activeTab() !== 'prompt' || !this.hasProposals())
  );

  // Origen de la regla editada (prompt y supuestos de la IA), errores del host y zonas faltantes
  readonly originInfo = computed(() => {
    const origen = this.analyticSignal()?.parameters?.['origen'];
    return origen && typeof origen === 'object' ? origen : null;
  });
  readonly originSupuestos = computed<string[]>(() => {
    const sup = this.originInfo()?.['supuestos'];
    return Array.isArray(sup) ? sup.filter(Boolean) : [];
  });
  readonly isEditedByHand = computed<boolean>(() => this.originInfo()?.['coincide_con_regla'] === false);
  /** Rechazo del host para la regla en edición (su validación quedó en «failed»). */
  readonly hostError = computed(() => {
    const id = this.analyticSignal()?.id;
    const validation = id ? this.sceneRuleService.validationStatus()[id] : undefined;
    return validation?.state === 'failed' ? validation : null;
  });
  readonly missingZones = computed<string[]>(() => {
    const id = this.analyticSignal()?.id;
    return id ? this.sceneRuleService.missingZonesByAnalytic()[id] || [] : [];
  });

  // Plantillas
  readonly catalogEntries = computed<CatalogTemplateEntry[]>(() => {
    const raw = this.sceneRuleService.catalog()?.catalogo?.plantillas || {};
    return Object.entries(raw).map(([id, template]) => ({ id, template }));
  });

  /** Crear: catálogo + plantillas guardadas en UN solo selector, separadas por grupo. */
  readonly templateSelectOptions = computed<SelectOption[]>(() =>
    buildTemplateSelectOptions(this.catalogEntries(), this.sceneRuleService.templates())
  );

  /** Editar: solo el catálogo (reemplazar la regla desde una plantilla). */
  readonly editTemplateSelectOptions = computed<SelectOption[]>(() =>
    this.catalogEntries().map(entry => ({ value: `catalog:${entry.id}`, label: entry.template.titulo }))
  );

  readonly selectedTemplateKey = computed<string | null>(() => {
    const userId = this.selectedUserTemplateId();
    if (userId) {
      return `user:${userId}`;
    }
    const catalogId = this.selectedTemplateId();
    return catalogId ? `catalog:${catalogId}` : null;
  });

  readonly selectedEntry = computed<CatalogTemplateEntry | null>(() => {
    const id = this.selectedTemplateId();
    return id ? this.catalogEntries().find(item => item.id === id) || null : null;
  });

  readonly selectedUserTemplate = computed<SceneRuleTemplateResponse | null>(() => {
    const id = this.selectedUserTemplateId();
    return id ? (this.sceneRuleService.templates() || []).find(tpl => tpl.template_id === id) ?? null : null;
  });

  /** Parámetros de la plantilla elegida en orden de presentación (selectores primero), con su presentación. */
  readonly displayParams = computed<{ param: SceneRuleTemplateParam; view: TemplateParamView; options: SelectOption[] }[]>(() =>
    orderTemplateParams(this.selectedEntry()?.template.parametros).map(param => ({
      param,
      view: describeTemplateParam(param),
      options: this.getParamOptions(param)
    }))
  );

  /** Regla del catálogo con la que se crea: la editada a mano o, si no hay, la vista previa. */
  readonly catalogRegla = computed<Record<string, any> | null>(() => this.reglaOverride() ?? this.preview()?.regla ?? null);
  /** Regla de la plantilla guardada con la que se crea: la editada a mano o la guardada. */
  readonly userTemplateRegla = computed<Record<string, any> | null>(
    () => this.reglaOverride() ?? this.selectedUserTemplate()?.regla ?? null
  );

  /**
   * Regla del «Ver detalle técnico» y cómo se edita, según la pestaña: propuesta activa (Prompt IA), plantilla
   * (crear) o regla de trabajo (editar: Plantillas, y Prompt IA antes de generar).
   */
  readonly techDetail = computed<{ kind: 'proposal' | 'catalog' | 'working'; regla: Record<string, any>; modified: boolean } | null>(() => {
    const tab = this.activeTab();
    if (tab === 'prompt') {
      const draft = this.selectedDraft();
      if (draft) {
        return { kind: 'proposal', regla: draft.reglaEditada ?? draft.proposal.regla, modified: draft.reglaEditada !== null };
      }
      // Al editar, antes de generar se muestra la regla actual (con propuestas, aunque estén descartadas, ya no)
      return this.isEditMode() && !this.hasProposals() && this.ruleJson()
        ? { kind: 'working', regla: this.ruleJson()!, modified: false }
        : null;
    }
    if (tab === 'catalog') {
      if (this.isEditMode()) {
        return this.ruleJson() ? { kind: 'working', regla: this.ruleJson()!, modified: false } : null;
      }
      if (this.editingUserTemplate()) {
        return null;
      }
      const regla = this.catalogRegla() ?? this.selectedUserTemplate()?.regla ?? null;
      return regla ? { kind: 'catalog', regla, modified: this.reglaOverride() !== null } : null;
    }
    return null;
  });

  /** Regla que muestra el panel, identificada por su tipo y contenido: el texto solo cambia cuando cambia ella. */
  private readonly techSource = computed(
    () => {
      const detail = this.techDetail();
      return detail ? { key: `${detail.kind}:${JSON.stringify(detail.regla)}`, regla: detail.regla } : null;
    },
    { equal: (a, b) => a?.key === b?.key }
  );
  readonly techText = linkedSignal<{ key: string; regla: Record<string, any> } | null, string>({
    source: this.techSource,
    computation: (source, previous) =>
      previous && source?.key === this.techEchoKey ? previous.value : formatJson(source?.regla)
  });
  readonly techError = linkedSignal<{ key: string; regla: Record<string, any> } | null, string | null>({
    source: this.techSource,
    computation: (source, previous) => (previous && source?.key === this.techEchoKey ? previous.value : null)
  });

  /** Regla con la que se resuelve el modelo de detección: la de la sección «Parámetros y modelo» visible. */
  private readonly resolverRegla = computed<Record<string, any> | null>(() => {
    if (this.isEditMode()) {
      return this.workingRuleActive() ? this.ruleJson() : null;
    }
    switch (this.activeTab()) {
      case 'json':
        return this.ruleJson();
      case 'catalog':
        if (this.selectedUserTemplate()) {
          return this.editingUserTemplate() ? null : this.userTemplateRegla();
        }
        return this.preview() ? this.catalogRegla() : null;
      default:
        return null;
    }
  });
  /** Petición a `/resolve_model`: cámara y regla visibles (sin regla no hay nada que resolver). */
  private readonly resolverRequest = computed(() => {
    const cameraId = this.cameraSignal()?.id || '';
    const regla = this.resolverRegla();
    return cameraId && regla && Object.keys(regla).length > 0
      ? { key: `${cameraId}::${JSON.stringify(regla)}`, cameraId, regla }
      : null;
  });


  readonly resolverState = computed<ResolverState>(() => {
    const selected = this.selectedModelo();
    return {
      loading: this.isResolvingModel(),
      valid: Boolean(selected) && !this.modelResolveError() && !this.isResolvingModel(),
      selectedModelo: selected,
      modeloAccion: this.modeloAccion()
    };
  });

  readonly modelSelectOptions = computed<SelectOption[]>(() =>
    this.modelOptions().map(opt => ({
      value: opt.path,
      label: opt.isValid ? opt.displayName : `${opt.displayName} — no detecta: ${opt.faltan.join(', ')}`,
      disabled: !opt.isValid
    }))
  );

  /**
   * Texto del selector de modelo cuando no hay uno elegido. El selector siempre se muestra (deshabilitado si no hay
   * opciones) para que el campo no aparezca vacío antes de que exista una regla con la que resolverlo.
   */
  readonly modelPlaceholder = computed<string>(() => {
    if (this.isResolvingModel()) {
      return 'Resolviendo modelo…';
    }
    if (this.modelResolveError()) {
      return 'Modelo no disponible';
    }
    if (!this.lastModelResponse()) {
      return 'Se elegirá al haber una regla válida';
    }
    return 'Ningún modelo compatible';
  });

  /** Mientras se edita una plantilla guardada no se puede guardar la regla ni ver horario y acciones. */
  readonly showScheduleAndActions = computed(() => !this.isEditingTemplateForm());

  constructor() {
    // Modelo de detección: se resuelve (con debounce) cada vez que cambia la regla de «Parámetros y modelo»
    this.subscriptions.add(
      toObservable(this.resolverRequest)
        .pipe(
          distinctUntilChanged((a, b) => a?.key === b?.key),
          tap(request => this.startModelResolution(request)),
          debounceTime(400),
          switchMap(request =>
            request
              ? this.sceneRuleService.resolveModel({ camera_id: request.cameraId, regla: request.regla }).pipe(
                  map(data => ({ kind: 'ok', data }) as ResolveResult),
                  catchError(err => of({ kind: 'error', err } as ResolveResult))
                )
              : of({ kind: 'cancelled' } as ResolveResult)
          )
        )
        .subscribe(result => this.applyModelResolution(result))
    );

    this.subscriptions.add(
      merge(this.immediatePreview$, this.debouncedPreview$.pipe(debounceTime(400)))
        .pipe(
          switchMap(req => {
            this.isLoadingPreview.set(true);
            this.previewError.set(null);
            return this.sceneRuleService
              .fromTemplate({ plantilla: req.plantilla, parametros: req.parametros, camera_id: req.cameraId })
              .pipe(
                map(data => ({ req, data }) as PreviewResult),
                catchError(err => of({ req, err } as PreviewResult))
              );
          })
        )
        .subscribe(result => this.applyPreview(result))
    );
  }

  ngOnInit(): void {
    this.initialized = true;
    this.loadCatalog();
  }

  ngOnDestroy(): void {
    this.stopCompileTimer();
    this.compileSub?.unsubscribe();
    this.templatesSub?.unsubscribe();
    this.pendingChecksSub?.unsubscribe();
    this.subscriptions.unsubscribe();
  }

  loadCatalog(forceRefresh = false): void {
    this.catalogError.set(null);
    this.sceneRuleService.loadCatalog(forceRefresh).subscribe({
      next: cat => {
        if (!cat?.compiler_enabled && this.activeTab() === 'prompt') {
          if (this.isEditMode()) {
            this.activeTab.set('json');
          } else {
            this.activeTab.set('catalog');
            this.refreshUserTemplates();
          }
        }
      },
      error: err => {
        this.catalogError.set(extractHttpErrorDetail(err, 'No se pudo cargar el catálogo de reglas de escena.'));
      }
    });
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════════
  // Pestañas y modo
  // ═════════════════════════════════════════════════════════════════════════════════════════════

  selectTab(tab: SceneRuleFlowTab): void {
    if (tab === 'prompt' && !this.compilerEnabled()) {
      return;
    }
    this.hasAttemptedSubmit.set(false);
    // Cada pestaña abre su propio «Ver detalle técnico»: el texto vuelve a la regla que muestra
    this.resetTechText();
    if (this.isEditMode()) {
      // Las pestañas comparten la regla de trabajo; solo se limpian los avisos de la plantilla
      this.activeTab.set(tab);
      this.detailJsonInvalid.set(false);
      if (tab === 'catalog') {
        this.previewError.set(null);
        this.preview.set(null);
      }
      return;
    }
    // Al crear, cada pestaña empieza de cero (como un flujo nuevo)
    this.resetCreateFlows();
    this.activeTab.set(tab);
    if (tab === 'catalog') {
      this.refreshUserTemplates();
    }
  }

  /** Errores del compilador: crear → seguir con Plantillas; editar → seguir en el JSON. */
  useFallbackTab(): void {
    this.selectTab(this.isEditMode() ? 'json' : 'catalog');
  }

  private resetForCreate(): void {
    this.hasUserChangedSchedule = false;
    this.selectedScheduleId.set(this.initialScheduleIdValue);
    this.sharedInitialActions.set({});
    this.sharedActions = {};
    this.initialModelPath.set(null);
    this.resetCreateFlows();
    this.activeTab.set(this.compilerEnabled() ? 'prompt' : 'catalog');
  }

  private resetCreateFlows(): void {
    this.hasAttemptedSubmit.set(false);
    this.cancelCompile();
    this.promptText.set('');
    this.lastCompiledPrompt.set('');
    this.clearCompileState();
    this.resetRuleForm();
    this.resetCatalogState();
    this.setRuleJsonText('{\n  \n}', false);
    this.detailJsonInvalid.set(false);
  }

  private initializeEdit(analytic: Analytic): void {
    this.hasUserChangedSchedule = false;
    this.hasAttemptedSubmit.set(false);
    this.selectedScheduleId.set(this.initialScheduleIdValue);
    const actions = cloneJsonObject(analytic.acciones);
    this.sharedInitialActions.set(actions);
    this.sharedActions = cloneJsonObject(actions);

    this.activeTab.set('json');
    this.cancelCompile();
    this.clearCompileState();
    this.resetRuleForm();
    this.resetCatalogState();

    const params = analytic.parameters || {};
    this.editableNombre.set(getSceneRuleTitle(analytic).slice(0, SCENE_RULE_LIMITS.nameMax));
    this.editableReactivationMin.set(clampSceneRuleReactivation(params['tiempo_reactivacion']));
    this.editableMetadatos.set(parseSceneRuleMetadatos(params['metadatos']));

    const rawRegla = params['regla'] && typeof params['regla'] === 'object' ? params['regla'] : {};
    this.ruleJsonText.set(formatJson(rawRegla));
    this.ruleJson.set(Object.keys(rawRegla).length > 0 ? cloneJsonObject(rawRegla) : null);
    this.ruleJsonError.set(null);
    this.detailJsonInvalid.set(false);
    this.initialModelPath.set(typeof params['Modelo'] === 'string' ? params['Modelo'] : null);

    const existingPrompt = typeof params['origen']?.prompt === 'string' ? params['origen'].prompt : '';
    this.promptText.set(existingPrompt);
    this.lastCompiledPrompt.set(existingPrompt);
  }

  private clearCompileState(): void {
    this.compileError.set(null);
    this.compileResult.set(null);
    this.proposalDrafts.set([]);
    this.selectedProposalIndex.set(null);
    this.elapsedSeconds.set(0);
  }

  private resetRuleForm(): void {
    this.editableNombre.set('');
    this.editableReactivationMin.set(5);
    this.editableMetadatos.set(false);
    this.hasCustomNombre = false;
    this.isSubmitting.set(false);
    this.submitError.set(null);
    this.isSavingTemplate.set(false);
    this.templateSavedMessage.set(null);
    this.templateError.set(null);
  }

  private resetCatalogState(): void {
    this.selectedTemplateId.set(null);
    this.paramValues.set({});
    this.preview.set(null);
    this.previewError.set(null);
    this.isLoadingPreview.set(false);
    this.reglaOverride.set(null);
    this.reglaJsonInvalid.set(false);
    this.selectedUserTemplateId.set(null);
    this.userTemplatesError.set(null);
    this.editingUserTemplate.set(false);
    this.templateFormError.set(null);
    this.deleteTarget.set(null);
    this.deleteError.set(null);
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════════
  // Guardar (botón «Guardar» del marco)
  // ═════════════════════════════════════════════════════════════════════════════════════════════

  canSubmit(): boolean {
    if (this.isLoadingCatalog() || this.catalogError() || !this.showScheduleAndActions()) {
      return false;
    }
    if (this.isEditMode()) {
      if (!this.permissionsService.hasPermission('Analíticas', 'editar')) {
        return false;
      }
      if (this.workingRuleActive()) {
        return this.canSaveWorkingRule() && !this.isCompiling();
      }
      return this.canSubmitSelectedDraft();
    }
    if (!this.permissionsService.hasPermission('Analíticas', 'crear')) {
      return false;
    }
    switch (this.activeTab()) {
      case 'prompt':
        return Boolean(this.cameraSignal()?.id) && this.canSubmitSelectedDraft();
      case 'catalog':
        return this.selectedUserTemplate() ? this.canCreateFromUserTemplate() : this.canCreateFromCatalog();
      default:
        return this.canCreateFromJson();
    }
  }

  isSubmittingRule(): boolean {
    const usesDrafts = this.activeTab() === 'prompt' && (!this.isEditMode() || !this.workingRuleActive());
    if (usesDrafts) {
      return Boolean(this.selectedDraft()?.isSubmitting || this.isAnyDraftSubmitting());
    }
    return this.isSubmitting();
  }

  submit(): void {
    if (!this.canSubmit()) {
      return;
    }
    this.hasAttemptedSubmit.set(true);
    if (this.isEditMode()) {
      if (this.workingRuleActive()) {
        this.saveWorkingRule();
      } else if (this.selectedDraft()) {
        this.applyProposal(this.selectedDraft()!.index);
      }
      return;
    }
    switch (this.activeTab()) {
      case 'prompt':
        if (this.selectedDraft()) {
          this.createFromProposal(this.selectedDraft()!.index);
        }
        return;
      case 'catalog':
        if (this.selectedUserTemplate()) {
          this.createFromUserTemplate();
        } else {
          this.createFromCatalog();
        }
        return;
      default:
        this.createFromJson();
    }
  }

  private canSubmitSelectedDraft(): boolean {
    const draft = this.selectedDraft();
    return Boolean(!this.isCompiling() && draft && !draft.reglaInvalida && !this.isAnyDraftSubmitting());
  }

  private canResolveAndSave(regla: Record<string, any> | null): boolean {
    const rState = this.resolverState();
    return Boolean(this.cameraSignal()?.id && regla && rState.valid && !rState.loading && rState.selectedModelo && !this.isSubmitting());
  }

  canCreateFromCatalog(): boolean {
    return this.canResolveAndSave(this.catalogRegla()) && !this.reglaJsonInvalid() && !this.isLoadingPreview() && !this.previewError();
  }

  private canCreateFromUserTemplate(): boolean {
    return this.canResolveAndSave(this.userTemplateRegla()) && !this.reglaJsonInvalid();
  }

  private canCreateFromJson(): boolean {
    return this.canResolveAndSave(this.ruleJson()) && !this.ruleJsonError();
  }

  /** El JSON a medias del detalle técnico solo bloquea guardar mientras ese detalle está visible. */
  private detailBlocksSave(): boolean {
    return this.detailJsonInvalid() && this.techDetail()?.kind === 'working';
  }

  canSaveWorkingRule(): boolean {
    return Boolean(this.analyticSignal()?.id) && !this.detailBlocksSave() && !this.ruleJsonError() && this.canResolveAndSave(this.ruleJson());
  }

  /**
   * Valida nombre, reactivación y acciones. Si «Enviar a API» aún verifica su dominio, espera y reintenta
   * (`retry`); devuelve los valores validados solo cuando se puede seguir.
   */
  private validateBeforeSave(
    nombre: string,
    reactivation: number,
    sendToApiVerified: boolean,
    setBusy: (busy: boolean) => void,
    fail: (message: string) => void,
    retry: () => void
  ): { nombre: string; reactivacion: number } | null {
    const validation = validateSceneRuleFormInputs(
      nombre,
      reactivation,
      cloneJsonObject(this.sharedActions),
      this.actionsBuilder,
      sendToApiVerified
    );
    if (validation.ok) {
      return { nombre: validation.nombre, reactivacion: validation.reactivacion };
    }
    if (validation.waitForChecks) {
      setBusy(true);
      this.pendingChecksSub?.unsubscribe();
      this.pendingChecksSub = validation.waitForChecks.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
        setBusy(false);
        retry();
      });
      return null;
    }
    fail(validation.errorMessage || 'Verifica los campos del formulario.');
    return null;
  }

  private createRuleRequest(payload: SceneRuleCreateRequest, onError: (err: any) => void, onDone: () => void): void {
    const scheduleId = this.selectedScheduleId();
    this.sceneRuleService.createRule(payload).subscribe({
      next: response => {
        onDone();
        this.ruleCreated.emit({ response, scheduleId });
      },
      error: err => onError(err)
    });
  }

  /** Crear desde una plantilla del catálogo. Sin prompt ni supuestos (PRD §3.1). */
  createFromCatalog(sendToApiVerified = false): void {
    const regla = this.catalogRegla();
    if (!this.cameraSignal()?.id || !regla || this.reglaJsonInvalid() || !this.resolverState().valid || this.isSubmitting()) {
      return;
    }
    this.createFromResolvedRule(regla, {}, 'No se pudo crear la regla de escena.', sendToApiVerified, v => this.createFromCatalog(v));
  }

  /** Crear desde una plantilla guardada: si la plantilla conserva el prompt original, se envía con sus supuestos (PRD §5). */
  createFromUserTemplate(sendToApiVerified = false): void {
    const tpl = this.selectedUserTemplate();
    const regla = this.userTemplateRegla();
    if (!this.cameraSignal()?.id || !tpl || !regla || this.reglaJsonInvalid() || !this.resolverState().valid || this.isSubmitting()) {
      return;
    }
    const hasPrompt = typeof tpl.prompt === 'string' && tpl.prompt.trim().length > 0;
    const origin = hasPrompt ? { prompt: tpl.prompt, supuestos: Array.isArray(tpl.supuestos) ? tpl.supuestos : [] } : {};
    this.createFromResolvedRule(regla, origin, 'No se pudo crear la regla desde la plantilla.', sendToApiVerified, v =>
      this.createFromUserTemplate(v)
    );
  }

  /** Crear desde el JSON. Sin prompt ni supuestos (PRD §3.2 y §9). */
  createFromJson(sendToApiVerified = false): void {
    const regla = this.ruleJson();
    if (!this.cameraSignal()?.id || !regla || this.ruleJsonError() || !this.resolverState().valid || this.isSubmitting()) {
      return;
    }
    this.createFromResolvedRule(regla, {}, 'No se pudo crear la regla de escena.', sendToApiVerified, v => this.createFromJson(v));
  }

  private createFromResolvedRule(
    regla: Record<string, any>,
    origin: Partial<SceneRuleCreateRequest>,
    errorFallback: string,
    sendToApiVerified: boolean,
    retry: (verified: boolean) => void
  ): void {
    const valid = this.validateBeforeSave(
      this.editableNombre(),
      this.editableReactivationMin(),
      sendToApiVerified,
      busy => {
        this.isSubmitting.set(busy);
        if (busy) this.submitError.set(null);
      },
      message => this.submitError.set(message),
      () => retry(true)
    );
    if (!valid) {
      return;
    }
    const rState = this.resolverState();
    const payload: SceneRuleCreateRequest = {
      camera_id: this.cameraSignal()!.id,
      nombre: valid.nombre,
      regla,
      tiempo_reactivacion_min: valid.reactivacion,
      metadatos: toSceneRuleMetadatos(this.editableMetadatos()),
      modelo: rState.selectedModelo!,
      modelo_accion: rState.modeloAccion ?? null,
      acciones: cloneJsonObject(this.sharedActions),
      ...origin
    };
    this.isSubmitting.set(true);
    this.submitError.set(null);
    this.createRuleRequest(
      payload,
      err => {
        this.isSubmitting.set(false);
        this.submitError.set(extractHttpErrorDetail(err, errorFallback));
      },
      () => this.isSubmitting.set(false)
    );
  }

  /** Crear desde la propuesta de la IA, con el prompt y sus supuestos. */
  createFromProposal(draftIndex: number, sendToApiVerified = false): void {
    const draft = this.proposalDrafts().find(d => d.index === draftIndex && !d.discarded);
    if (!draft || draft.isSubmitting || !this.cameraSignal()?.id) {
      return;
    }
    this.focusDraft(draftIndex);
    if (draft.reglaInvalida) {
      this.updateDraft(draftIndex, { submitError: 'Corrige el JSON del detalle técnico antes de crear la regla.' });
      return;
    }
    const valid = this.validateBeforeSave(
      draft.editableNombre,
      draft.editableReactivationMin,
      sendToApiVerified,
      busy => this.updateDraft(draftIndex, busy ? { isSubmitting: true, submitError: null } : { isSubmitting: false }),
      message => this.updateDraft(draftIndex, { submitError: message }),
      () => this.createFromProposal(draftIndex, true)
    );
    if (!valid) {
      return;
    }
    const payload: SceneRuleCreateRequest = {
      camera_id: this.cameraSignal()!.id,
      nombre: valid.nombre,
      regla: draft.reglaEditada ?? draft.proposal.regla,
      tiempo_reactivacion_min: valid.reactivacion,
      metadatos: toSceneRuleMetadatos(draft.editableMetadatos),
      modelo: draft.proposal.modelo,
      modelo_accion: draft.proposal.modelo_accion ?? null,
      prompt: this.lastCompiledPrompt() || null,
      supuestos: Array.isArray(draft.proposal.supuestos) ? draft.proposal.supuestos : [],
      acciones: cloneJsonObject(this.sharedActions)
    };
    this.updateDraft(draftIndex, { isSubmitting: true, submitError: null });
    this.createRuleRequest(
      payload,
      err =>
        this.updateDraft(draftIndex, {
          isSubmitting: false,
          submitError: extractHttpErrorDetail(err, 'No se pudo crear la regla de escena.')
        }),
      () => this.updateDraft(draftIndex, { isSubmitting: false })
    );
  }

  /** Editar: guarda la regla de trabajo (JSON / Plantillas). En edición manual NO se envía `origen` (PRD §6.4). */
  saveWorkingRule(sendToApiVerified = false): void {
    const analytic = this.analyticSignal();
    const regla = this.ruleJson();
    const rState = this.resolverState();
    if (!analytic?.id || !regla || this.detailBlocksSave() || this.ruleJsonError() || !rState.valid || !rState.selectedModelo || this.isSubmitting()) {
      return;
    }
    const valid = this.validateBeforeSave(
      this.editableNombre(),
      this.editableReactivationMin(),
      sendToApiVerified,
      busy => {
        this.isSubmitting.set(busy);
        if (busy) this.submitError.set(null);
      },
      message => this.submitError.set(message),
      () => this.saveWorkingRule(true)
    );
    if (!valid) {
      return;
    }
    const payload = buildSceneRuleUpdatePayload(
      analytic,
      {
        nombre: valid.nombre,
        reactivacion: valid.reactivacion,
        metadatos: toSceneRuleMetadatos(this.editableMetadatos()),
        regla,
        modelo: rState.selectedModelo,
        modeloAccion: rState.modeloAccion ?? null,
        origen: null,
        acciones: this.sharedActions
      },
      this.ruleUpdateContext(analytic)
    );
    const ruleOrModelChanged =
      JSON.stringify(regla) !== JSON.stringify(analytic.parameters?.['regla'] ?? null) ||
      rState.selectedModelo !== (analytic.parameters?.['Modelo'] ?? null) ||
      (rState.modeloAccion ?? null) !== (analytic.parameters?.['modelo_accion'] ?? null);

    this.isSubmitting.set(true);
    this.submitError.set(null);
    const scheduleId = this.selectedScheduleId();
    this.analyticService.updateAnalytic(analytic.id, payload).subscribe({
      next: () => {
        this.isSubmitting.set(false);
        this.ruleUpdated.emit({ analyticId: analytic.id, scheduleId, ruleOrModelChanged, mode: 'manual' });
      },
      error: err => {
        this.isSubmitting.set(false);
        this.submitError.set(extractHttpErrorDetail(err, 'No se pudo actualizar la regla de escena.'));
      }
    });
  }

  /** Editar: aplica la propuesta recompilada; `origen` se reemplaza por el de la propuesta tal cual (PRD §6.4). */
  applyProposal(draftIndex: number, sendToApiVerified = false): void {
    const analytic = this.analyticSignal();
    const draft = this.proposalDrafts().find(d => d.index === draftIndex && !d.discarded);
    if (!analytic?.id || !draft || draft.isSubmitting) {
      return;
    }
    this.focusDraft(draftIndex);
    if (draft.reglaInvalida) {
      this.updateDraft(draftIndex, { submitError: 'Corrige el JSON del detalle técnico antes de aplicar la regla.' });
      return;
    }
    const valid = this.validateBeforeSave(
      draft.editableNombre,
      draft.editableReactivationMin,
      sendToApiVerified,
      busy => this.updateDraft(draftIndex, busy ? { isSubmitting: true, submitError: null } : { isSubmitting: false }),
      message => this.updateDraft(draftIndex, { submitError: message }),
      () => this.applyProposal(draftIndex, true)
    );
    if (!valid) {
      return;
    }
    const payload = buildSceneRuleUpdatePayload(
      analytic,
      {
        nombre: valid.nombre,
        reactivacion: valid.reactivacion,
        metadatos: toSceneRuleMetadatos(draft.editableMetadatos),
        regla: draft.reglaEditada ?? draft.proposal.regla,
        modelo: draft.proposal.modelo,
        modeloAccion: draft.proposal.modelo_accion ?? null,
        origen: draft.proposal.origen ?? null,
        acciones: this.sharedActions
      },
      this.ruleUpdateContext(analytic)
    );
    this.updateDraft(draftIndex, { isSubmitting: true, submitError: null });
    const scheduleId = this.selectedScheduleId();
    this.analyticService.updateAnalytic(analytic.id, payload).subscribe({
      next: () => {
        this.updateDraft(draftIndex, { isSubmitting: false });
        this.ruleUpdated.emit({ analyticId: analytic.id, scheduleId, ruleOrModelChanged: true, mode: 'recompile' });
      },
      error: err =>
        this.updateDraft(draftIndex, {
          isSubmitting: false,
          submitError: extractHttpErrorDetail(err, 'No se pudo actualizar la regla recompilada.')
        })
    });
  }

  /** Cámara, host y horario con los que se guarda la regla editada. */
  private ruleUpdateContext(analytic: Analytic): SceneRuleUpdateContext {
    const cam = this.cameraSignal();
    const schedId = this.selectedScheduleId();
    const schedule = schedId ? this.schedules.find(s => s.id === schedId) : null;
    return {
      cameraId: cam?.id || analytic.targetCameraIds[0] || '',
      cameraName: cam?.name || analytic.targetCameraNames[0] || '',
      hostFingerprint: this.hostFingerprint || analytic.hostFingerprint || '',
      scheduleName: schedule && schedule.name.trim().toLowerCase() !== 'sin horario' ? schedule.name : null
    };
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════════
  // Guardar como plantilla
  // ═════════════════════════════════════════════════════════════════════════════════════════════

  /** «Guardar plantilla» de la sección «Parámetros y modelo» (Plantillas, JSON y regla de trabajo al editar). */
  saveRuleAsTemplate(): void {
    if (this.isSavingTemplate()) {
      return;
    }
    let regla: Record<string, any> | null;
    let descripcion: string;
    if (this.isEditMode()) {
      regla = this.ruleJson();
      if (!regla || this.detailBlocksSave() || this.ruleJsonError()) return;
      descripcion = '';
    } else if (this.activeTab() === 'catalog') {
      regla = this.catalogRegla();
      if (!this.preview() || !regla) return;
      if (this.reglaJsonInvalid()) {
        this.templateError.set('Corrige el JSON del detalle técnico antes de guardar la plantilla.');
        return;
      }
      descripcion = (this.preview()!.descripcion || '').slice(0, SCENE_RULE_LIMITS.descriptionMax);
    } else {
      regla = this.ruleJson();
      if (!regla || this.ruleJsonError()) return;
      descripcion = 'Regla personalizada en JSON DSL v1';
    }

    const nombre = (this.editableNombre() || '').trim();
    if (!nombre || nombre.length > SCENE_RULE_LIMITS.nameMax) {
      this.templateError.set(TEMPLATE_NAME_ERROR);
      return;
    }
    if (this.isEditMode()) {
      descripcion = `Plantilla guardada desde regla "${nombre}"`;
    }

    this.isSavingTemplate.set(true);
    this.templateSavedMessage.set(null);
    this.templateError.set(null);
    this.sceneRuleService.createTemplate({ nombre, descripcion, regla }).subscribe({
      next: () => {
        this.isSavingTemplate.set(false);
        this.templateSavedMessage.set(TEMPLATE_SAVED_MESSAGE);
        this.clearAfterSuccessDelay(() => this.templateSavedMessage.set(null));
      },
      error: err => {
        this.isSavingTemplate.set(false);
        this.templateError.set(extractHttpErrorDetail(err, 'No se pudo guardar la plantilla.'));
      }
    });
  }

  saveProposalAsTemplate(draftIndex: number): void {
    const draft = this.proposalDrafts().find(d => d.index === draftIndex);
    if (!draft || draft.isSavingTemplate) {
      return;
    }
    if (draft.reglaInvalida) {
      this.updateDraft(draftIndex, { templateError: 'Corrige el JSON del detalle técnico antes de guardar la plantilla.' });
      return;
    }
    const nombre = (draft.editableNombre || '').trim();
    if (!nombre || nombre.length > SCENE_RULE_LIMITS.nameMax) {
      this.updateDraft(draftIndex, { templateError: TEMPLATE_NAME_ERROR });
      return;
    }
    this.updateDraft(draftIndex, { isSavingTemplate: true, templateSavedMessage: null, templateError: null });
    this.sceneRuleService
      .createTemplate({
        nombre,
        descripcion: (draft.proposal.descripcion || '').slice(0, SCENE_RULE_LIMITS.descriptionMax),
        regla: draft.reglaEditada ?? draft.proposal.regla,
        prompt: this.lastCompiledPrompt() || null,
        supuestos: Array.isArray(draft.proposal.supuestos) ? draft.proposal.supuestos : []
      })
      .subscribe({
        next: () => {
          this.updateDraft(draftIndex, { isSavingTemplate: false, templateSavedMessage: TEMPLATE_SAVED_MESSAGE });
          this.clearAfterSuccessDelay(() => this.updateDraft(draftIndex, { templateSavedMessage: null }));
        },
        error: err =>
          this.updateDraft(draftIndex, {
            isSavingTemplate: false,
            templateError: extractHttpErrorDetail(err, 'No se pudo guardar la plantilla.')
          })
      });
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════════
  // Prompt IA
  // ═════════════════════════════════════════════════════════════════════════════════════════════

  /**
   * Cambio del texto del prompt. La primera tecla cierra los mensajes de estado del intento anterior (error,
   * aclaración, rechazo, no soportado, «todas descartadas»): son efímeros y el usuario ya empezó el siguiente.
   * Las propuestas visibles no se tocan: son contenido de la regla, no un aviso.
   */
  onPromptInput(value: string): void {
    this.promptText.set(value);
    if (this.isCompiling()) {
      return;
    }
    if (this.compileError()) {
      this.compileError.set(null);
    }
    if (this.compileResult() && this.visibleDraftsCount() === 0) {
      this.compileResult.set(null);
      this.proposalDrafts.set([]);
      this.selectedProposalIndex.set(null);
    }
  }

  onPromptEnter(event: KeyboardEvent): void {
    if (event.shiftKey || event.isComposing) {
      return;
    }
    event.preventDefault();
    if (this.canCompile()) {
      this.compilePrompt();
    }
  }

  canCompile(): boolean {
    const len = this.promptLength();
    return !this.isCompiling() && Boolean(this.cameraSignal()?.id) && len >= SCENE_RULE_LIMITS.promptMin && len <= SCENE_RULE_LIMITS.promptMax;
  }

  compilePrompt(): void {
    const cameraId = this.cameraSignal()?.id;
    if (!cameraId || !this.canCompile()) {
      return;
    }
    const prompt = this.promptText().trim();
    const forEdit = this.isEditMode();
    this.compileSub?.unsubscribe();
    this.stopCompileTimer();
    this.clearCompileState();
    this.lastCompiledPrompt.set(prompt);
    this.isCompiling.set(true);
    this.compileTimerSub = interval(1000).subscribe(() => this.elapsedSeconds.update(s => s + 1));

    this.compileSub = this.sceneRuleService.compile({ camera_id: cameraId, prompt }).subscribe({
      next: res => {
        this.finishCompile();
        this.compileResult.set(res);
        const drafts = mapProposalsToDrafts(
          res?.propuestas,
          forEdit,
          this.editableNombre(),
          forEdit ? this.editableMetadatos() : false
        );
        this.proposalDrafts.set(drafts);
        this.selectedProposalIndex.set(drafts.length > 0 ? drafts[0].index : null);
      },
      error: err => {
        this.finishCompile();
        this.compileError.set(mapCompileHttpError(err, forEdit));
      }
    });
  }

  /** «Cancelar» de la generación: el marco pide confirmación y luego llama a `cancelCompile()`. */
  requestCancelCompile(): void {
    this.cancelRequested.emit();
  }

  cancelCompile(): void {
    this.compileSub?.unsubscribe();
    this.compileSub = null;
    this.stopCompileTimer();
    this.isCompiling.set(false);
  }

  private finishCompile(): void {
    this.stopCompileTimer();
    this.isCompiling.set(false);
    this.compileSub = null;
  }

  private stopCompileTimer(): void {
    this.compileTimerSub?.unsubscribe();
    this.compileTimerSub = null;
  }

  /** Los mensajes de éxito son efímeros: se limpian solos (y nada queda pendiente al destruir el formulario). */
  private clearAfterSuccessDelay(clear: () => void): void {
    this.subscriptions.add(timer(SCENE_RULE_SUCCESS_MESSAGE_MS).subscribe(clear));
  }

  selectProposal(draftIndex: number): void {
    if (this.proposalDrafts().some(d => d.index === draftIndex && !d.discarded)) {
      this.focusDraft(draftIndex);
    }
  }

  /** Marca la propuesta activa; al cambiar de propuesta el editor JSON vuelve a su última regla válida. */
  private focusDraft(draftIndex: number): void {
    if (this.selectedProposalIndex() !== draftIndex) {
      this.proposalDrafts.update(list => list.map(d => (d.reglaInvalida ? { ...d, reglaInvalida: false } : d)));
    }
    this.selectedProposalIndex.set(draftIndex);
  }

  updateDraftNombre(draftIndex: number, value: string): void {
    this.focusDraft(draftIndex);
    this.updateDraft(draftIndex, { editableNombre: value, submitError: null, templateError: null });
  }

  updateDraftReactivation(draftIndex: number, value: number): void {
    this.focusDraft(draftIndex);
    this.updateDraft(draftIndex, { editableReactivationMin: Number(value), submitError: null });
  }

  updateDraftMetadatos(draftIndex: number, value: boolean): void {
    this.focusDraft(draftIndex);
    this.updateDraft(draftIndex, { editableMetadatos: value, submitError: null });
  }

  discardProposal(draftIndex: number): void {
    this.updateDraft(draftIndex, { discarded: true });
    if (this.selectedProposalIndex() === draftIndex) {
      const nextVisible = this.proposalDrafts().find(d => !d.discarded);
      this.selectedProposalIndex.set(nextVisible ? nextVisible.index : null);
    }
  }

  private updateDraft(draftIndex: number, patch: Partial<ProposalDraft>): void {
    this.proposalDrafts.update(list => list.map(d => (d.index === draftIndex ? { ...d, ...patch } : d)));
  }

  formatModelName(path: string | null | undefined): string {
    return formatSceneRuleModelName(path);
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════════
  // «Ver detalle técnico»
  // ═════════════════════════════════════════════════════════════════════════════════════════════

  /** Edición del JSON del detalle técnico: solo un objeto válido se aplica a la regla que se muestra. */
  onTechDetailEdit(text: string): void {
    this.techText.set(text);
    const detail = this.techDetail();
    const { regla, error } = parseSceneRuleJson(text, true);
    if (!regla) {
      this.techError.set(error);
      this.setTechDetailValidity(detail?.kind, false);
      return;
    }
    this.techError.set(null);
    // La regla que vuelve tras aplicarla es la misma que se escribió: no reescribir el texto
    this.techEchoKey = detail ? `${detail.kind}:${JSON.stringify(regla)}` : null;
    this.setTechDetailValidity(detail?.kind, true);
    switch (detail?.kind) {
      case 'proposal': {
        const draft = this.selectedDraft();
        if (draft) {
          this.updateDraft(draft.index, { reglaEditada: regla, submitError: null, templateError: null, templateSavedMessage: null });
        }
        return;
      }
      case 'catalog':
        this.reglaOverride.set(regla);
        this.submitError.set(null);
        this.templateError.set(null);
        this.templateSavedMessage.set(null);
        return;
      case 'working':
        // Es la misma regla del editor JSON de la pestaña JSON
        this.onRuleJsonInput(formatJson(regla));
        return;
    }
  }

  /** El panel vuelve a mostrar la regla tal cual (al cambiar de pestaña o de regla). */
  private resetTechText(): void {
    this.techEchoKey = null;
    this.techText.set(formatJson(this.techDetail()?.regla));
    this.techError.set(null);
  }

  private setTechDetailValidity(kind: 'proposal' | 'catalog' | 'working' | undefined, valid: boolean): void {
    if (kind === 'proposal') {
      const draft = this.selectedDraft();
      if (draft) {
        this.updateDraft(draft.index, { reglaInvalida: !valid });
      }
    } else if (kind === 'catalog') {
      this.reglaJsonInvalid.set(!valid);
    } else if (kind === 'working') {
      this.detailJsonInvalid.set(!valid);
    }
  }

  /** «Restablecer»: vuelve a la regla original (la de la propuesta o la de la plantilla). */
  restoreTechDetail(): void {
    const detail = this.techDetail();
    if (detail?.kind === 'proposal') {
      const draft = this.selectedDraft();
      if (draft) {
        this.updateDraft(draft.index, { reglaEditada: null, reglaInvalida: false });
      }
    } else if (detail?.kind === 'catalog') {
      this.discardReglaEdits();
    }
  }

  private discardReglaEdits(): void {
    this.reglaOverride.set(null);
    this.reglaJsonInvalid.set(false);
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════════
  // JSON de la regla
  // ═════════════════════════════════════════════════════════════════════════════════════════════

  onRuleJsonInput(raw: string): void {
    this.setRuleJsonText(raw, this.isEditMode());
    this.submitError.set(null);
    this.templateError.set(null);
    this.templateSavedMessage.set(null);
  }

  /** Al salir del campo, un JSON válido se deja formateado; uno inválido no se toca. */
  formatRuleJson(): void {
    const { regla } = parseSceneRuleJson(this.ruleJsonText());
    if (regla) {
      this.onRuleJsonInput(formatJson(regla));
    }
  }

  private setRuleJsonText(raw: string, strict: boolean): void {
    this.ruleJsonText.set(raw);
    const parsed = parseSceneRuleJson(raw, strict);
    this.ruleJson.set(parsed.regla);
    this.ruleJsonError.set(parsed.error);
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════════
  // Plantillas
  // ═════════════════════════════════════════════════════════════════════════════════════════════

  private refreshUserTemplates(): void {
    this.userTemplatesError.set(null);
    this.templatesSub?.unsubscribe();
    this.templatesSub = this.sceneRuleService.loadTemplates(this.cameraSignal()?.id || undefined).subscribe({
      error: err =>
        this.userTemplatesError.set(extractHttpErrorDetail(err, 'No se pudieron cargar tus plantillas guardadas.'))
    });
  }

  /** Selector de plantilla (crear: catálogo o guardada; editar: solo catálogo). */
  onTemplateSelect(key: string | null): void {
    this.editingUserTemplate.set(false);
    this.discardReglaEdits();
    if (!key) {
      this.selectedUserTemplateId.set(null);
      this.clearCatalogSelection();
      return;
    }
    if (key.startsWith('user:')) {
      this.clearCatalogSelection();
      this.selectUserTemplate(key.slice('user:'.length));
      return;
    }
    const catalogId = key.startsWith('catalog:') ? key.slice('catalog:'.length) : key;
    const entry = this.catalogEntries().find(item => item.id === catalogId);
    if (entry) {
      this.selectedUserTemplateId.set(null);
      this.selectCatalogTemplate(entry);
    }
  }

  private selectCatalogTemplate(entry: CatalogTemplateEntry): void {
    this.selectedTemplateId.set(entry.id);
    this.preview.set(null);
    this.previewError.set(null);
    if (!this.isEditMode()) {
      this.resetRuleForm();
    }
    this.paramValues.set(initialTemplateParamValues(entry.template.parametros, p => this.getParamOptions(p)));
    this.requestPreview(true);
  }

  private selectUserTemplate(templateId: string): void {
    this.selectedUserTemplateId.set(templateId);
    this.resetRuleForm();
    const tpl = this.selectedUserTemplate();
    this.editableNombre.set((tpl?.nombre || '').slice(0, SCENE_RULE_LIMITS.nameMax));
  }

  private clearCatalogSelection(): void {
    this.selectedTemplateId.set(null);
    this.preview.set(null);
    this.previewError.set(null);
  }

  private getParamOptions(param: SceneRuleTemplateParam): SelectOption[] {
    return buildTemplateParamOptions(param, {
      zoneDescriptions: this.sceneRuleService.catalog()?.catalogo?.tipos_zona || {},
      cameraZoneTypes: this.cameraZoneTypes()
    });
  }

  onParamChange(param: SceneRuleTemplateParam, rawValue: any): void {
    this.paramValues.update(curr => ({ ...curr, [param.clave]: coerceTemplateParamValue(param, rawValue) }));
    this.templateSavedMessage.set(null);
    this.templateError.set(null);
    this.submitError.set(null);
    this.requestPreview(false);
  }

  onNombreInput(value: string): void {
    this.hasCustomNombre = true;
    this.editableNombre.set(value);
    this.submitError.set(null);
    this.templateError.set(null);
  }

  private requestPreview(immediate: boolean): void {
    const plantilla = this.selectedTemplateId();
    if (!plantilla) {
      return;
    }
    const req: PreviewRequest = {
      plantilla,
      parametros: { ...this.paramValues() },
      cameraId: this.cameraSignal()?.id || null,
      forEdit: this.isEditMode()
    };
    (immediate ? this.immediatePreview$ : this.debouncedPreview$).next(req);
  }

  private applyPreview(result: PreviewResult): void {
    this.isLoadingPreview.set(false);
    if (result.err !== undefined || !result.data) {
      this.preview.set(null);
      this.previewError.set(extractHttpErrorDetail(result.err, 'Parámetros inválidos para la plantilla.'));
      return;
    }
    const data = result.data;
    this.previewError.set(null);
    if (result.req.forEdit) {
      // Al editar, la regla generada reemplaza la regla de trabajo (se edita en «Ver detalle técnico» o en JSON)
      this.preview.set(data);
      if (!this.editableNombre().trim() && data.nombre) {
        this.editableNombre.set(data.nombre.slice(0, SCENE_RULE_LIMITS.nameMax));
      }
      this.onRuleJsonInput(formatJson(data.regla));
      this.detailJsonInvalid.set(false);
      return;
    }
    this.discardReglaEdits();
    this.preview.set(data);
    if (!this.hasCustomNombre && data.nombre) {
      this.editableNombre.set(data.nombre.slice(0, SCENE_RULE_LIMITS.nameMax));
    }
  }

  isEditingTemplateForm(): boolean {
    return !this.isEditMode() && this.editingUserTemplate() && this.selectedUserTemplate() !== null;
  }

  /** Editar la plantilla guardada elegida, dentro de la misma tarjeta del catálogo. */
  editSelectedUserTemplate(): void {
    const tpl = this.selectedUserTemplate();
    if (!tpl) {
      return;
    }
    this.editingUserTemplate.set(true);
    this.editingTemplateId = tpl.template_id;
    this.templateFormError.set(null);
    this.isLoadingTemplateDetail.set(true);
    this.populateTemplateForm(tpl);
    this.sceneRuleService.getTemplate(tpl.template_id).subscribe({
      next: fresh => {
        this.isLoadingTemplateDetail.set(false);
        if (this.editingTemplateId === tpl.template_id) {
          this.populateTemplateForm(fresh);
        }
      },
      error: err => {
        // Se queda editando con los datos de la lista; se avisa de que no son los últimos guardados
        this.isLoadingTemplateDetail.set(false);
        this.templateFormError.set(extractHttpErrorDetail(err, 'No se pudo cargar la versión guardada de la plantilla.'));
      }
    });
  }

  cancelTemplateEdit(): void {
    this.editingUserTemplate.set(false);
    this.editingTemplateId = null;
    this.templateFormError.set(null);
    this.submitError.set(null);
  }

  saveTemplateForm(): void {
    if (this.isSavingTemplateForm() || !this.editingTemplateId) {
      return;
    }
    const nombre = (this.formNombre() || '').trim();
    if (!nombre || nombre.length > SCENE_RULE_LIMITS.nameMax) {
      this.templateFormError.set(`El nombre de la plantilla es obligatorio (máx. ${SCENE_RULE_LIMITS.nameMax} caracteres).`);
      return;
    }
    const { regla, error } = parseSceneRuleJson(this.formReglaJson(), true);
    if (!regla) {
      this.templateFormError.set(error);
      return;
    }
    const request: SceneRuleTemplateRequest = {
      nombre,
      descripcion: (this.formDescripcion() || '').trim().slice(0, SCENE_RULE_LIMITS.descriptionMax),
      regla,
      ...(this.editingOriginPrompt ? { prompt: this.editingOriginPrompt } : {}),
      ...(this.editingOriginSupuestos ? { supuestos: this.editingOriginSupuestos } : {})
    };
    this.isSavingTemplateForm.set(true);
    this.templateFormError.set(null);
    this.sceneRuleService.updateTemplate(this.editingTemplateId, request).subscribe({
      next: () => {
        this.isSavingTemplateForm.set(false);
        this.cancelTemplateEdit();
        this.refreshUserTemplates();
      },
      error: err => {
        this.isSavingTemplateForm.set(false);
        this.templateFormError.set(extractHttpErrorDetail(err, 'No se pudo guardar la plantilla.'));
      }
    });
  }

  private populateTemplateForm(tpl: SceneRuleTemplateResponse): void {
    this.formNombre.set(tpl.nombre || '');
    this.formDescripcion.set(tpl.descripcion || '');
    this.formReglaJson.set(formatJson(tpl.regla));
    this.editingOriginPrompt = tpl.prompt ?? undefined;
    this.editingOriginSupuestos = Array.isArray(tpl.supuestos) ? tpl.supuestos : undefined;
  }

  openDeleteTemplate(): void {
    const tpl = this.selectedUserTemplate();
    if (tpl) {
      this.deleteError.set(null);
      this.deleteTarget.set(tpl);
    }
  }

  closeDeleteTemplate(): void {
    if (!this.isDeletingTemplate()) {
      this.deleteTarget.set(null);
    }
  }

  confirmDeleteTemplate(): void {
    const target = this.deleteTarget();
    if (!target || this.isDeletingTemplate()) {
      return;
    }
    this.isDeletingTemplate.set(true);
    this.deleteError.set(null);
    this.sceneRuleService.deleteTemplate(target.template_id).subscribe({
      next: () => {
        this.isDeletingTemplate.set(false);
        this.deleteTarget.set(null);
        this.selectedUserTemplateId.set(null);
      },
      error: err => {
        this.isDeletingTemplate.set(false);
        this.deleteTarget.set(null);
        this.deleteError.set(extractHttpErrorDetail(err, 'No se pudo eliminar la plantilla.'));
      }
    });
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════════
  // Modelo de detección
  // ═════════════════════════════════════════════════════════════════════════════════════════════

  /** Al cambiar la regla: sin regla se limpia el modelo; con regla se marca la resolución en curso. */
  private startModelResolution(request: { cameraId: string; regla: Record<string, any> } | null): void {
    this.modelResolveError.set(null);
    this.modelMotivo.set('');
    if (request) {
      this.isResolvingModel.set(true);
      return;
    }
    this.isResolvingModel.set(false);
    this.modelOptions.set([]);
    this.selectedModelo.set(null);
    this.modeloAccion.set(null);
    this.lastModelResponse.set(null);
  }

  private applyModelResolution(result: ResolveResult): void {
    if (result.kind === 'cancelled') {
      return;
    }
    if (result.kind === 'error') {
      this.isResolvingModel.set(false);
      this.modelOptions.set([]);
      this.selectedModelo.set(null);
      this.modeloAccion.set(null);
      this.modelMotivo.set('');
      this.lastModelResponse.set(null);
      this.modelResolveError.set(
        extractHttpErrorDetail(result.err, 'No se pudo resolver el modelo de detección compatible.')
      );
      return;
    }

    const res = result.data;
    this.isResolvingModel.set(false);
    this.modelResolveError.set(null);
    this.lastModelResponse.set(res);
    const options = buildModelCoverageOptions(res);
    this.modelOptions.set(options);
    this.modeloAccion.set(res?.modelo_accion || null);

    // Al editar se conserva el modelo actual de la regla si sigue siendo compatible
    const picked = pickResolvedModel(res, options, this.initialModelPath());
    this.modelMotivo.set(picked.motivo);
    this.selectedModelo.set(picked.selectedModelo);
    if (this.selectedModelo()) {
      this.submitError.set(null);
    }
  }

  onModelSelect(nextPath: string | null): void {
    const chosen = nextPath ? this.modelOptions().find(opt => opt.path === nextPath) : undefined;
    if (chosen?.isValid) {
      this.selectedModelo.set(chosen.path);
      this.submitError.set(null);
    }
  }

  // ═════════════════════════════════════════════════════════════════════════════════════════════
  // Horario y acciones
  // ═════════════════════════════════════════════════════════════════════════════════════════════

  onScheduleSelected(scheduleId: string | null): void {
    this.hasUserChangedSchedule = true;
    this.selectedScheduleId.set(scheduleId);
  }

  onActionsChanged(nextActions: any): void {
    this.sharedActions = cloneJsonObject(nextActions);
    this.submitError.set(null);
  }
}
