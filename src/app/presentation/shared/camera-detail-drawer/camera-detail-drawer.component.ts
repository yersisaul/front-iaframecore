import {
  Component,
  Output,
  EventEmitter,
  inject,
  signal,
  computed,
  HostListener,
  OnChanges,
  OnDestroy,
  AfterViewInit,
  SimpleChanges,
  ViewChild,
  ElementRef,
  input,
  DestroyRef,
  Injector,
  afterNextRender
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, timer } from 'rxjs';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { CameraService } from '../../../core/services/camera.service';
import { ScheduleService } from '../../../core/services/schedule.service';
import { AnalyticService } from '../../../core/services/analytic.service';
import { HostService } from '../../../core/services/host.service';
import { SCHEDULED_ACTION_ERROR_MESSAGES, SEND_TO_API_PENDING_MESSAGE, validateScheduledActions } from '../../../core/utils/scheduled-actions-validation.util';
import { PermissionsService } from '../../../core/services/permissions.service';
import { SceneRuleService } from '../../../core/services/scene-rule.service';
import { FloatingDockService } from '../../../core/services/floating-dock.service';
import { LoggerService } from '../../../core/services/logger.service';
import { extractHttpErrorDetail } from '../../../core/utils/http-error.util';

import { Camera } from '../../../core/domain/entities/camera.models';
import {
  ANALYTIC_GEOMETRY_DEFAULTS,
  Analytic,
  hasAnalyticShape,
  LineDirection,
  AnalyticMapper
} from '../../../core/domain/entities/analytic.models';
import {
  getSceneRuleDisplayName,
  isSceneRuleAnalytic,
  SceneRuleCreateResponse,
  SceneZoneMap
} from '../../../core/domain/entities/scene-rule.models';
import {
  Schedule,
  findScheduleForAnalytic,
  formatScheduleDateRange,
  formatScheduleTimeRange
} from '../../../core/domain/entities/schedule.models';
import { copyToClipboard } from '../../../core/utils/clipboard.util';
import { getCameraEffectiveStatus, getCameraStatusCssClass, getCameraStatusColor } from '../../../core/utils/camera-status.utils';
import { ConfirmDeleteModalComponent } from '../confirm-delete-modal/confirm-delete-modal.component';
import { CreateCameraModalComponent } from '../create-camera-modal/create-camera-modal.component';
import { AnalyticCanvasComponent, SceneZonesSaveEvent } from './components/analytic-canvas/analytic-canvas.component';
import { AnalyticParamsFormComponent } from './components/analytic-params-form/analytic-params-form.component';
import { AnalyticActionsBuilderComponent } from './components/analytic-actions-builder/analytic-actions-builder.component';
import { AnalyticCommandTerminalComponent } from '../analytic-command-terminal/analytic-command-terminal.component';
import { SceneZonesParamsFormComponent } from './components/scene-zones-params-form/scene-zones-params-form.component';
import {
  IDLE_RULE_GENERATION,
  RuleGenerationStatus,
  SceneRuleParamsFormComponent,
  SceneRuleUpdatedEvent
} from './components/scene-rule-params-form/scene-rule-params-form.component';
import {
  CameraDetailDrawerFacade,
  SceneRuleCardView
} from './helpers/camera-detail-drawer.facade';

import { SchedulePickerComponent } from '../schedule-picker/schedule-picker.component';
import { CustomSelectComponent, SelectOption } from '../custom-select/custom-select.component';
import { getAnalyticTypeColor, getAnalyticTypeLabel } from '../../../core/utils/analytic-display.util';

/** Tiempo que el campo con error queda resaltado y que dura la confirmación «Copiado» (ms). */
const ERROR_HIGHLIGHT_MS = 2600;
const COPIED_FEEDBACK_MS = 2000;
/** Espera antes de que el terminal consulte el estado real del comando de activar / desactivar (ms). */
const COMMAND_REFRESH_DELAY_MS = 2000;
@Component({
  selector: 'app-camera-detail-drawer',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    RouterLink,
    ConfirmDeleteModalComponent,
    CreateCameraModalComponent,
    AnalyticCanvasComponent,
    AnalyticParamsFormComponent,
    AnalyticActionsBuilderComponent,
    AnalyticCommandTerminalComponent,
    SceneZonesParamsFormComponent,
    SceneRuleParamsFormComponent,
    SchedulePickerComponent,
    CustomSelectComponent
  ],
  providers: [CameraDetailDrawerFacade],
  templateUrl: './camera-detail-drawer.component.html',
  styleUrl: './camera-detail-drawer.component.css'
})
export class CameraDetailDrawerComponent implements OnChanges, OnDestroy, AfterViewInit {
  private readonly hostEl = inject(ElementRef<HTMLElement>);
  private readonly facade = inject(CameraDetailDrawerFacade);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly logger = inject(LoggerService);
  readonly drawerError = signal<string | null>(null);
  // Tipo de analítica: etiqueta y color compartidos (core/utils/analytic-display.util)
  readonly getAnalyticLabel = getAnalyticTypeLabel;
  readonly getAnalyticColor = getAnalyticTypeColor;

  @ViewChild(AnalyticParamsFormComponent) paramsFormComponent?: AnalyticParamsFormComponent;
  @ViewChild(AnalyticActionsBuilderComponent) actionsBuilderComponent?: AnalyticActionsBuilderComponent;
  @ViewChild('canvasRef') analyticCanvasRef?: AnalyticCanvasComponent;
  @ViewChild('zonesCanvasRef') zonesCanvasRef?: AnalyticCanvasComponent;
  @ViewChild('ruleParamsForm') ruleParamsForm?: SceneRuleParamsFormComponent;
  @ViewChild('cameraTitleContainer') cameraTitleContainer?: ElementRef<HTMLElement>;
  @ViewChild('cameraTitleEl') cameraTitleEl?: ElementRef<HTMLElement>;

  readonly isTitleOverflowing = signal<boolean>(false);
  readonly hoveredAnalyticId = signal<string | null>(null);
  private titleResizeObserver?: ResizeObserver;

  /**
   * Host de la cámara del panel: el suyo, el de la vista que lo abrió o el de su versión en el store. Vacío si no se
   * conoce: entonces no se guarda nada (nunca se elige otro host por descarte).
   */
  readonly hostFingerprint = computed(() => {
    const cam = this.camera();
    if (!cam) {
      return this.hostId() || '';
    }
    return (
      cam.hostFingerprint ||
      this.hostId() ||
      this.cameraService.cameras().find(c => c.id === cam.id)?.hostFingerprint ||
      ''
    );
  });

  ngAfterViewInit(): void {
    this.setupTitleObserver();
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.checkTitleOverflow();
  }

  private setupTitleObserver(): void {
    if (typeof ResizeObserver !== 'undefined' && this.cameraTitleContainer?.nativeElement) {
      this.titleResizeObserver?.disconnect();
      this.titleResizeObserver = new ResizeObserver(() => {
        this.checkTitleOverflow();
      });
      this.titleResizeObserver.observe(this.cameraTitleContainer.nativeElement);
    }
    this.checkTitleOverflow();
  }

  checkTitleOverflow(): void {
    if (this.cameraTitleEl && this.cameraTitleContainer) {
      const titleEl = this.cameraTitleEl.nativeElement;
      const containerEl = this.cameraTitleContainer.nativeElement;
      const isOverflowing = titleEl.scrollWidth > containerEl.clientWidth + 1;
      this.isTitleOverflowing.set(isOverflowing);
    }
  }

  readonly geometryDefaults = ANALYTIC_GEOMETRY_DEFAULTS;
  readonly formatScheduleDateRange = formatScheduleDateRange;
  readonly formatScheduleTimeRange = formatScheduleTimeRange;

  ngOnChanges(changes: SimpleChanges): void {
    const showJustOpened = !!(changes['show'] && changes['show'].currentValue && !changes['show'].previousValue);
    const cameraJustChanged = !!(changes['camera'] && (
      !changes['camera'].previousValue ||
      changes['camera'].previousValue.id !== changes['camera'].currentValue?.id
    ));
    const hostJustChanged = !!(changes['hostId'] && changes['hostId'].previousValue !== changes['hostId'].currentValue);

    if (this.show()) {
      this.cameraService.isViewActive.set(true);
      this.analyticService.isViewActive.set(true);
      this.scheduleService.isViewActive.set(true);
      this.hostService.isViewActive.set(true);

      afterNextRender(() => this.checkTitleOverflow(), { injector: this.injector });

      if (showJustOpened || cameraJustChanged || hostJustChanged) {
        this.releaseCameraSnapshot();
        this.snapshotUrl.set('');
        this.sceneRulePhaseNotice.set(null);
        this.facade.loadDrawerDetails(this.camera()?.id, this.hostFingerprint());
      }
    } else {
      this.releaseCameraSnapshot();
    }
  }

  ngOnDestroy(): void {
    this.titleResizeObserver?.disconnect();
    this.notificationTimer?.unsubscribe();
    this.copiedTimer?.unsubscribe();
    this.releaseCameraSnapshot();
    this.floatingDock.setRulePipDocked(false);
  }

  private cameraService = inject(CameraService);
  private scheduleService = inject(ScheduleService);
  private analyticService = inject(AnalyticService);
  private hostService = inject(HostService);
  public permissionsService = inject(PermissionsService);
  public sceneRuleService = inject(SceneRuleService);

  readonly show = input(false);
  readonly camera = input<Camera | null>(null);
  readonly hostId = input<string | null>(null);

  @Output() close = new EventEmitter<void>();
  @Output() cameraDeleted = new EventEmitter<Camera>();
  /** Al restaurar la regla minimizada, el panel debe volver a abrirse con la cámara de esa regla. */
  @Output() reopenRequest = new EventEmitter<{ camera: Camera; hostId: string | null }>();

  // Signals para analíticas, horarios y captura del último evento o frame WebRTC
  readonly analytics = this.analyticService.analytics;
  readonly schedules = this.scheduleService.schedules;
  /** Imagen de fondo de los lienzos: fotograma en vivo o, mientras llega, la captura del último evento. */
  readonly snapshotUrl = this.facade.snapshotUrl;

  // Sub-drawer secundario de configuración de analítica
  readonly showAnalyticConfigDrawer = signal<boolean>(false);
  readonly showSceneRuleDrawer = signal<boolean>(false);
  /**
   * El drawer de reglas está reducido a la ventana flotante (PiP) generando en segundo plano. El panel de la
   * cámara se cierra (la página queda libre) pero la regla sigue viva: nada la cierra salvo resolverla en el modal.
   * Estado compartido en `SceneRuleService` para que el layout acomode la campana y el PiP de monitoreo.
   */
  private readonly floatingDock = inject(FloatingDockService);
  readonly sceneRuleMinimized = this.floatingDock.isRulePipDocked;
  /**
   * Cámara, host e imagen con los que se minimizó la regla: el panel puede abrirse para otras cámaras mientras
   * tanto, y la regla no debe cambiar de cámara ni de imagen. Se libera al cerrar el drawer de reglas.
   */
  private pinnedRuleContext: { camera: Camera; host: string; imageUrl: string } | null = null;

  // ── Marco del sub-drawer de Reglas de Escena: generación con IA, ventana flotante (PiP) y confirmaciones ──
  /** Estado de la generación que informa el formulario (Prompt IA al crear o recompilar al editar). */
  readonly ruleGeneration = signal<RuleGenerationStatus>(IDLE_RULE_GENERATION);
  /** Confirmación pendiente: cancelar la generación en curso o salir perdiendo la respuesta de la IA. */
  readonly ruleConfirmDialog = signal<'cancel-generation' | 'discard-response' | null>(null);
  readonly isRuleGenerating = computed<boolean>(() => this.ruleGeneration().phase === 'compiling');
  /** Ya hay una respuesta de la IA (propuestas) que se perdería al salir. */
  readonly ruleHasAiResponse = computed<boolean>(() => this.ruleGeneration().proposals > 0);
  readonly rulePipTitle = computed<string>(() => {
    switch (this.ruleGeneration().phase) {
      case 'compiling':
        return 'Generando regla…';
      case 'done':
        return 'Regla generada';
      case 'attention':
        return 'La IA necesita tu atención';
      default:
        return '';
    }
  });
  readonly rulePipSubtitle = computed<string>(() => {
    const g = this.ruleGeneration();
    return g.phase === 'compiling' ? `${g.elapsed} · Toca para abrir` : 'Toca para abrir';
  });
  readonly showSceneZonesDrawer = signal<boolean>(false);
  readonly isSavingSceneZones = signal<boolean>(false);
  readonly sceneZonesFeedback = signal<{ type: 'success' | 'danger' | 'warning'; text: string } | null>(null);
  readonly sceneZonesErrorsByZone = signal<Record<number, string[]>>({});
  readonly sceneZonesGeneralErrors = signal<string[]>([]);
  readonly selectedSceneRuleForEdit = signal<Analytic | null>(null);
  readonly selectedSceneRuleScheduleId = signal<string | null>(null);
  readonly sceneRuleInitialMode = signal<'create' | 'edit' | 'zones'>('create');
  readonly sceneRulePhaseNotice = signal<string | null>(null);
  readonly selectedAnalyticForConfig = signal<Analytic | null>(null);
  readonly availableModels = this.facade.availableModels;
  readonly isLoadingModels = this.facade.isLoadingModels;
  readonly drawnGeometryData = signal<any>(null);
  readonly canvasGeometryType = signal<'polygon' | 'speed_quad' | 'line'>('polygon');
  readonly analyticFormState = signal<any>(null);
  readonly analyticActionsState = signal<any>({});
  readonly selectedScheduleId = signal<string | null>(null);
  readonly isSubmittingAnalytic = signal<boolean>(false);
  readonly validationMessage = signal<string | null>(null);
  readonly validationMessageType = signal<'warning' | 'danger' | 'success'>('warning');
  readonly activeErrorTarget = signal<'classes' | 'canvas' | 'prueba_movimiento' | string | null>(null);
  /** Errores que se muestran bajo su propio componente (no arriba del drawer): lienzo y acciones programadas. */
  readonly canvasError = signal<string | null>(null);
  readonly actionsError = signal<string | null>(null);
  /** Error del servidor atribuido a un campo del formulario: se muestra bajo ese campo, no arriba del drawer. */
  readonly serverFieldError = signal<{ target: string; message: string } | null>(null);
  private serverFieldErrorSnapshot: string | null = null;
  readonly hasAttemptedSubmitAnalytic = signal<boolean>(false);
  readonly hasUserModifiedCanvas = signal<boolean>(false);
  private notificationTimer: Subscription | null = null;

  triggerErrorHighlight(target: 'classes' | 'canvas' | 'prueba_movimiento' | string): void {
    this.activeErrorTarget.set(target);
    timer(ERROR_HIGHLIGHT_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.activeErrorTarget() === target) {
          this.activeErrorTarget.set(null);
        }
      });
  }

  showNotification(message: string, type: 'warning' | 'danger' | 'success' = 'warning', durationMs: number = 10000): void {
    this.notificationTimer?.unsubscribe();
    this.validationMessage.set(message);
    this.validationMessageType.set(type);
    this.notificationTimer = timer(durationMs).subscribe(() => this.validationMessage.set(null));
  }

  clearNotification(): void {
    this.notificationTimer?.unsubscribe();
    this.validationMessage.set(null);
    this.canvasError.set(null);
    this.actionsError.set(null);
    this.serverFieldError.set(null);
    this.serverFieldErrorSnapshot = null;
  }

  /**
   * Coloca un error del servidor donde corresponde: bajo el lienzo, bajo el campo del formulario que lo causó o,
   * si no se puede atribuir a un control, en el aviso general del drawer.
   */
  placeServerError(backendMsg: string, targetField: string | null): void {
    if (!targetField) {
      this.showNotification(`Error del Servidor: ${backendMsg}`, 'danger');
      return;
    }
    if (targetField === 'actions') {
      // Bajo el constructor de acciones; se va al editar las acciones
      this.actionsError.set(backendMsg);
      this.actionsBuilderComponent?.focusAction();
      return;
    }
    this.triggerErrorHighlight(targetField);
    if (targetField === 'canvas') {
      this.canvasError.set(backendMsg);
      return;
    }
    this.serverFieldError.set({ target: targetField, message: backendMsg });
    this.serverFieldErrorSnapshot = JSON.stringify(this.analyticFormState() ?? null);
    this.paramsFormComponent?.scrollToHighlightedField();
  }

  private isGeometryValid(): boolean {
    return hasAnalyticShape(this.drawnGeometryData(), this.canvasGeometryType());
  }

  readonly sceneRuleRequiresZoneMessage =
    'Necesitas crear al menos una zona de escena en esta cámara para poder crear reglas de escena.';

  canCreateSceneRule(cam: Camera | null | undefined): boolean {
    return this.getCameraZonesCount(cam) > 0;
  }

  openCreateSceneRule(): void {
    if (!this.canCreateSceneRule(this.camera()) || this.sceneRuleMinimized()) {
      return;
    }
    if (this.showAnalyticConfigDrawer()) {
      this.closeAnalyticConfigDrawer();
    }
    if (this.showSceneZonesDrawer()) {
      this.closeSceneZonesDrawer();
    }
    this.selectedSceneRuleForEdit.set(null);
    this.selectedSceneRuleScheduleId.set(null);
    this.sceneRuleInitialMode.set('create');
    this.sceneRulePhaseNotice.set(null);
    this.drawerError.set(null);
    this.sceneZonesFeedback.set(null);
    this.sceneZonesErrorsByZone.set({});
    this.sceneZonesGeneralErrors.set([]);
    this.loadCameraSnapshot();
    this.scheduleService.getAllSchedules().subscribe();
    this.ruleGeneration.set(IDLE_RULE_GENERATION);
    this.ruleConfirmDialog.set(null);
    this.showSceneRuleDrawer.set(true);
  }

  onSceneRuleMinimizedChange(minimized: boolean): void {
    if (minimized) {
      const cam = this.ruleDrawerCamera;
      this.pinnedRuleContext = cam
        ? { camera: cam, host: this.ruleDrawerHostFingerprint, imageUrl: this.ruleDrawerImageUrl }
        : null;
      this.floatingDock.setRulePipDocked(true);
      // La regla queda en la ventana flotante y el panel de la cámara se cierra: la página principal queda libre
      this.close.emit();
      return;
    }

    this.floatingDock.setRulePipDocked(false);
    // Lo abierto entretanto para otra cámara se cierra: el modal vuelve exactamente sobre el panel de su cámara
    if (this.showAnalyticConfigDrawer()) {
      this.closeAnalyticConfigDrawer();
    }
    if (this.showSceneZonesDrawer()) {
      this.closeSceneZonesDrawer();
    }
    const pinned = this.pinnedRuleContext;
    if (pinned && (!this.show() || this.camera()?.id !== pinned.camera.id)) {
      this.reopenRequest.emit({ camera: pinned.camera, hostId: pinned.host || null });
    }
  }

  /** La regla quedó fijada a otra cámara distinta de la que muestra ahora el panel (o el panel está cerrado). */
  private get isRuleContextDetached(): boolean {
    const pinned = this.pinnedRuleContext;
    return !!pinned && (!this.show() || this.camera()?.id !== pinned.camera.id);
  }

  /** Cámara que recibe el drawer de reglas: la fijada al minimizar, o la del panel. */
  get ruleDrawerCamera(): Camera | null {
    return this.isRuleContextDetached ? this.pinnedRuleContext!.camera : this.camera();
  }

  /** Host que recibe el drawer de reglas: el fijado al minimizar, o el de la cámara actual. */
  get ruleDrawerHostFingerprint(): string {
    return this.isRuleContextDetached ? this.pinnedRuleContext!.host : this.hostFingerprint();
  }

  /** Imagen del lienzo de la regla: la que tenía al minimizar (se conserva igual) hasta que se recapture. */
  get ruleDrawerImageUrl(): string {
    return this.pinnedRuleContext?.imageUrl || this.snapshotUrl();
  }

  onRuleDrawerRecapture(): void {
    if (this.pinnedRuleContext) {
      this.pinnedRuleContext = { ...this.pinnedRuleContext, imageUrl: '' };
    }
    this.recaptureSnapshotForZones();
  }

  /** Hay una regla en la ventana flotante: no se puede abrir otra hasta resolverla. */
  readonly sceneRuleBusyTitle = 'Hay una regla generándose en la ventana flotante. Ábrela para terminarla antes de crear o editar otra.';

  private releaseMinimizedRule(): void {
    this.floatingDock.setRulePipDocked(false);
    this.pinnedRuleContext = null;
  }

  /** Zonas de la cámara de la regla (el lienzo del drawer de reglas es de solo lectura). */
  /** Cancelar (cabecera): sin respuesta de la IA cierra; con respuesta pide confirmación; generando, minimiza. */
  requestCloseSceneRule(): void {
    if (this.isRuleGenerating()) {
      this.minimizeSceneRule();
      return;
    }
    if (this.ruleHasAiResponse()) {
      this.ruleConfirmDialog.set('discard-response');
      return;
    }
    this.closeSceneRuleDrawer();
  }

  minimizeSceneRule(event?: Event): void {
    // El clic no debe llegar al marco: allí «tocar» el panel minimizado lo restaura
    event?.stopPropagation();
    if (this.isRuleGenerating() && !this.sceneRuleMinimized()) {
      this.onSceneRuleMinimizedChange(true);
    }
  }

  /** Minimizado, tocar cualquier parte de la ventana flotante lo vuelve a abrir (abierto no hace nada). */
  restoreSceneRule(): void {
    if (this.sceneRuleMinimized()) {
      this.onSceneRuleMinimizedChange(false);
    }
  }

  onRuleGenerationStatus(status: RuleGenerationStatus): void {
    this.ruleGeneration.set(status);
    // Si la generación se cancela mientras está minimizado no queda nada que mostrar en el PiP
    if (status.phase === 'idle') {
      this.restoreSceneRule();
    }
  }

  /** El formulario pidió cancelar la generación: se pide confirmación (con el drawer visible). */
  onRuleCancelRequested(): void {
    this.restoreSceneRule();
    this.ruleConfirmDialog.set('cancel-generation');
  }

  ruleConfirmAccepted(): void {
    const kind = this.ruleConfirmDialog();
    this.ruleConfirmDialog.set(null);
    if (kind === 'cancel-generation') {
      this.ruleParamsForm?.cancelCompile();
    } else if (kind === 'discard-response') {
      this.closeSceneRuleDrawer();
    }
  }

  ruleConfirmDismissed(): void {
    this.ruleConfirmDialog.set(null);
  }

  /** Esc en el drawer de reglas: cierra la confirmación abierta o aplica el cierre habitual. */
  private handleSceneRuleEscape(): void {
    if (this.ruleConfirmDialog()) {
      this.ruleConfirmDialog.set(null);
      return;
    }
    this.requestCloseSceneRule();
  }

  closeSceneRuleDrawer(): void {
    this.releaseMinimizedRule();
    this.releaseCameraSnapshot();
    this.ruleGeneration.set(IDLE_RULE_GENERATION);
    this.ruleConfirmDialog.set(null);
    this.showSceneRuleDrawer.set(false);
    this.selectedSceneRuleForEdit.set(null);
    this.selectedSceneRuleScheduleId.set(null);
    this.sceneZonesFeedback.set(null);
    this.sceneZonesErrorsByZone.set({});
    this.sceneZonesGeneralErrors.set([]);
  }

  onSceneRuleCreated(event: { response: SceneRuleCreateResponse; scheduleId: string | null }): void {
    // La respuesta trae la analítica completa: entra al store sin recargar la lista (sus zonas faltantes y su
    // validación pendiente ya las registró SceneRuleService.createRule)
    const created = AnalyticMapper.toDomain(event.response.analytic);
    this.analyticService.upsertAnalyticLocal(created);
    if (event.scheduleId) {
      this.assignAnalyticSchedule(created.id, event.scheduleId);
    }

    this.closeSceneRuleDrawer();

    const missing = event.response.zonas_faltantes;
    if (missing.length > 0) {
      this.sceneRulePhaseNotice.set(
        `Regla creada (inactiva). La regla usa zonas que la cámara no tiene: ${missing.join(', ')}. No avisará hasta que las dibuje.`
      );
    }
  }

  openEditSceneRule(analytic: Analytic): void {
    if (this.sceneRuleMinimized()) {
      return;
    }
    if (this.showAnalyticConfigDrawer()) {
      this.closeAnalyticConfigDrawer();
    }
    if (this.showSceneZonesDrawer()) {
      this.closeSceneZonesDrawer();
    }
    this.selectedSceneRuleForEdit.set(analytic);
    this.sceneRuleInitialMode.set('edit');
    this.sceneRulePhaseNotice.set(null);
    this.drawerError.set(null);
    this.sceneZonesFeedback.set(null);
    this.sceneZonesErrorsByZone.set({});
    this.sceneZonesGeneralErrors.set([]);

    const matchedLocal = findScheduleForAnalytic(analytic, this.schedules());
    this.selectedSceneRuleScheduleId.set(matchedLocal?.id || null);

    this.loadCameraSnapshot();
    this.scheduleService.getAllSchedules().subscribe({
      next: schedules => {
        const matched = findScheduleForAnalytic(analytic, schedules);
        if (matched && this.selectedSceneRuleForEdit()?.id === analytic.id) {
          this.selectedSceneRuleScheduleId.set(matched.id);
        }
      }
    });

    this.ruleGeneration.set(IDLE_RULE_GENERATION);
    this.ruleConfirmDialog.set(null);
    this.showSceneRuleDrawer.set(true);
  }

  onSceneRuleUpdated(event: SceneRuleUpdatedEvent): void {
    const analyticId = event?.analyticId;
    if (analyticId) {
      const wasFailed = this.sceneRuleService.validationStatus()[analyticId]?.state === 'failed';
      if (event.ruleOrModelChanged || wasFailed) {
        this.sceneRuleService.markPendingAck(analyticId);
      }

      const selectedSchedObj = event.scheduleId
        ? this.schedules().find(s => s.id === event.scheduleId) || null
        : null;
      this.assignAnalyticSchedule(analyticId, selectedSchedObj?.id ?? null);
    }

    this.closeSceneRuleDrawer();
    this.facade.refreshAfterSceneRuleUpdate(this.camera()?.id, this.hostFingerprint());
  }

  onZonesSpecRowClick(event: Event): void {
    if (!this.permissionsService.hasPermission('Cámaras', 'editar')) {
      return;
    }
    event.stopPropagation();
    this.openCameraZonesEditor();
  }

  openCameraZonesEditor(): void {
    if (this.showAnalyticConfigDrawer()) {
      this.closeAnalyticConfigDrawer();
    }
    // La regla minimizada sigue viva en su ventana flotante aunque se editen zonas de otra cámara
    if (this.showSceneRuleDrawer() && !this.sceneRuleMinimized()) {
      this.closeSceneRuleDrawer();
    }
    this.sceneRulePhaseNotice.set(null);
    this.drawerError.set(null);
    this.sceneZonesFeedback.set(null);
    this.sceneZonesErrorsByZone.set({});
    this.sceneZonesGeneralErrors.set([]);
    this.sceneRuleInitialMode.set('zones');
    this.sceneRuleService.prefetchCatalog();
    this.loadCameraSnapshot();
    this.showSceneZonesDrawer.set(true);
  }

  closeSceneZonesDrawer(): void {
    this.releaseCameraSnapshot();
    this.showSceneZonesDrawer.set(false);
    this.sceneZonesFeedback.set(null);
    this.sceneZonesErrorsByZone.set({});
    this.sceneZonesGeneralErrors.set([]);
  }

  recaptureSnapshot(): void {
    this.loadCameraSnapshot();
  }

  recaptureSnapshotForZones(): void {
    this.recaptureSnapshot();
  }

  getCurrentCameraSceneZones(): SceneZoneMap | null {
    return this.camera()?.sceneZones ?? null;
  }

  onSaveSceneZones(event: SceneZonesSaveEvent): void {
    const camId = this.camera()?.id;
    if (!camId) return;

    this.sceneZonesFeedback.set(null);
    this.sceneZonesErrorsByZone.set({});
    this.sceneZonesGeneralErrors.set([]);
    this.isSavingSceneZones.set(true);

    this.facade.saveSceneZones(camId, event.sceneZones, event.renames, this.hostFingerprint(), {
      onSavedAndClosed: () => {
        this.isSavingSceneZones.set(false);
        this.closeSceneZonesDrawer();
      },
      onRenameWarning: text => {
        this.isSavingSceneZones.set(false);
        this.sceneZonesFeedback.set({ type: 'warning', text });
      },
      onValidationError: (byZone, general, text) => {
        this.isSavingSceneZones.set(false);
        this.sceneZonesErrorsByZone.set(byZone);
        this.sceneZonesGeneralErrors.set(general);
        this.sceneZonesFeedback.set({ type: 'danger', text });
      }
    });
  }

  dismissSceneRulePhaseNotice(): void {
    this.sceneRulePhaseNotice.set(null);
  }

  onEditAnalyticClick(analytic: Analytic): void {
    if (isSceneRuleAnalytic(analytic)) {
      this.openEditSceneRule(analytic);
    } else {
      this.openEditAnalytic(analytic);
    }
  }

  openCreateAnalytic(): void {
    this.sceneRulePhaseNotice.set(null);
    this.selectedAnalyticForConfig.set(null);
    this.selectedScheduleId.set(null);
    this.hasAttemptedSubmitAnalytic.set(false);
    this.hasUserModifiedCanvas.set(false);
    this.clearNotification();
    this.canvasGeometryType.set('polygon'); // Reset a Polígono por defecto para nueva analítica
    this.drawnGeometryData.set(null);
    this.loadCameraSnapshot();
    this.showAnalyticConfigDrawer.set(true);
    this.scheduleService.getAllSchedules().subscribe();
    const fp = this.hostFingerprint();
    if (fp) {
      this.fetchHostInfoModels(fp);
    }
  }

  onGeometryChanged(data: any): void {
    this.drawnGeometryData.set(data);
    if (data?.hasUserModified) {
      this.hasUserModifiedCanvas.set(true);
    }
    if (this.canvasError() && this.isGeometryValid()) {
      this.canvasError.set(null);
    }
  }

  readonly maxAreas = signal<number>(10);

  onAnalyticFormChanged(data: any): void {
    this.analyticFormState.set(data);
    // El error del servidor bajo un campo se va en cuanto el usuario cambia algo del formulario
    if (this.serverFieldError() && JSON.stringify(data ?? null) !== this.serverFieldErrorSnapshot) {
      this.serverFieldError.set(null);
      this.serverFieldErrorSnapshot = null;
    }
    if (data?.maxAreas) {
      this.maxAreas.set(data.maxAreas);
    }
  }

  onCanvasDirectionChanged(direction: LineDirection): void {
    if (this.paramsFormComponent) {
      this.paramsFormComponent.selectDirection(direction);
    } else {
      this.analyticFormState.update(state =>
        state ? { ...state, str_direction: direction } : { str_direction: direction }
      );
    }
  }

  onGeometryTypeChanged(type: 'polygon' | 'speed_quad' | 'line'): void {
    this.canvasGeometryType.set(type);
  }

  onActionsChanged(actions: any): void {
    this.analyticActionsState.set(actions);
    if (this.actionsError()) {
      this.actionsError.set(null);
    }
  }

  submitAnalyticForm(sendToApiVerified: boolean = false): void {
    if (this.isSubmittingAnalytic()) return;
    this.clearNotification();
    this.hasAttemptedSubmitAnalytic.set(true);

    const formState = this.analyticFormState();
    const classes = formState?.detection_classes || [];

    // 1. Validar todos los parámetros y clases desde el componente del formulario
    if (this.paramsFormComponent) {
      const validation = this.paramsFormComponent.validateAllParams();
      if (!validation.valid) {
        // Cada error (clases, numéricos, listas) se muestra bajo su propio control en el formulario; aquí solo se
        // resalta y se lleva a la vista el campo, sin repetir el mensaje arriba del drawer.
        if (validation.target) {
          this.triggerErrorHighlight(validation.target);
          this.paramsFormComponent?.scrollToHighlightedField();
        } else if (validation.message) {
          this.showNotification(validation.message, 'warning');
        }
        return;
      }
    }

    // 2. Validar Geometría (Línea o Polígono en el Lienzo)
    if (!this.isGeometryValid()) {
      this.triggerErrorHighlight('canvas');
      const geoType = this.canvasGeometryType();
      const label = geoType === 'line' ? 'la línea de cruce' : 'el polígono o zona de análisis';
      // Bajo el lienzo, no arriba del drawer; se va solo en cuanto hay una geometría válida
      this.canvasError.set(`Por favor, dibuja ${label} en el lienzo antes de guardar.`);
      return;
    }

    // 3. Validar Cámara Asignada
    if (!this.camera()?.id) {
      this.showNotification('No se ha especificado una cámara válida para asociar la analítica.', 'danger');
      return;
    }

    // 4. Validar Fingerprint de Nodo
    const hostFp = this.hostFingerprint();
    if (!hostFp) {
      this.showNotification('No se pudo determinar el Fingerprint del Nodo asociado a la cámara.', 'danger');
      return;
    }

    // 5. Validar Acciones Programadas
    //    - Activar / Desactivar análisis requieren analítica objetivo seleccionada
    //    - Enviar a API requiere un dominio de Azor Panel verificado y un tipo de reporte existente en él
    const actionsValidation = validateScheduledActions(
      this.analyticActionsState(),
      this.actionsBuilderComponent?.getSendToApiStatuses() ?? {}
    );
    const invalidAction = actionsValidation.invalid;

    // Algún dominio aún se está escribiendo o verificando: se espera y se reintenta una sola vez
    const builder = this.actionsBuilderComponent;
    if (!sendToApiVerified && actionsValidation.pendingSendToApi && !invalidAction && builder) {
      this.isSubmittingAnalytic.set(true);
      builder.whenSendToApiSettled().subscribe(() => {
        this.isSubmittingAnalytic.set(false);
        this.submitAnalyticForm(true);
      });
      return;
    }

    if (invalidAction) {
      // Bajo el constructor de acciones; se va solo al corregir las acciones
      this.actionsError.set(SCHEDULED_ACTION_ERROR_MESSAGES[invalidAction.reason]);
      const isDomainProblem = ['missing-domain', 'invalid-domain', 'unreachable-domain'].includes(invalidAction.reason);
      this.actionsBuilderComponent?.focusAction(invalidAction.key, isDomainProblem);
      return;
    }

    // Tras esperar, un dominio que sigue sin verificarse no permite guardar un endpoint sin confirmar
    if (actionsValidation.pendingSendToApi) {
      this.actionsError.set(SEND_TO_API_PENDING_MESSAGE);
      return;
    }

    this.isSubmittingAnalytic.set(true);

    const editingAnalytic = this.selectedAnalyticForConfig();
    const selectedSchedObj = this.schedules().find(s => s.id === this.selectedScheduleId());
    const cam = this.camera()!;

    this.facade.saveTraditionalAnalytic(
      {
        form: formState,
        camera: cam,
        hostFingerprint: hostFp,
        geometryType: this.canvasGeometryType(),
        drawnGeometry: this.drawnGeometryData(),
        editing: editingAnalytic,
        keepSavedGeometry: !this.hasUserModifiedCanvas(),
        selectedSchedule: selectedSchedObj,
        actions: this.analyticActionsState() || {}
      },
      {
        onSuccess: () => {
          this.isSubmittingAnalytic.set(false);
          this.closeAnalyticConfigDrawer();
        },
        onServerError: (backendMsg, targetField) => {
          this.isSubmittingAnalytic.set(false);
          this.placeServerError(backendMsg, targetField);
        }
      }
    );
  }

  private loadCameraSnapshot(): void {
    this.facade.loadCameraSnapshot(this.camera(), this.hostFingerprint());
  }

  private releaseCameraSnapshot(): void {
    this.facade.releaseCameraSnapshot();
  }

  openEditAnalytic(analytic: Analytic): void {
    this.selectedAnalyticForConfig.set(analytic);
    this.hasAttemptedSubmitAnalytic.set(false);
    this.hasUserModifiedCanvas.set(false);
    this.clearNotification();

    // Pre-seleccionar horario asociado localmente o coincidente por parámetro de analítica
    const matchedLocal = findScheduleForAnalytic(analytic, this.schedules());
    if (matchedLocal) {
      this.selectedScheduleId.set(matchedLocal.id);
    } else {
      this.selectedScheduleId.set(null);
    }

    this.scheduleService.getAllSchedules().subscribe({
      next: (schedules) => {
        const matched = findScheduleForAnalytic(analytic, schedules);
        if (matched) {
          this.selectedScheduleId.set(matched.id);
        }
      }
    });

    let geoType: 'polygon' | 'speed_quad' | 'line' = 'polygon';
    const cleanType = (analytic.type || '').toLowerCase();
    if (cleanType.includes('medicion') || cleanType.includes('velocidad') || cleanType === 'speed_measurement') {
      geoType = 'speed_quad';
    } else if (cleanType.includes('cruce') || cleanType.includes('linea') || cleanType.includes('aforo') || cleanType.includes('trafico') || analytic.type === 'line_crossing' || analytic.type === 'capacity_control' || analytic.type === 'traffic_analysis') {
      geoType = 'line';
    }
    this.canvasGeometryType.set(geoType);

    if (analytic.geometricObjects) {
      this.drawnGeometryData.set(analytic.geometricObjects);
    }

    this.loadCameraSnapshot();
    this.showAnalyticConfigDrawer.set(true);
    const fp = this.hostFingerprint();
    if (fp) {
      this.fetchHostInfoModels(fp);
    }
  }

  fetchHostInfoModels(fingerprint: string): void {
    this.facade.fetchHostInfoModels(fingerprint);
  }

  closeAnalyticConfigDrawer(): void {
    this.releaseCameraSnapshot();
    this.showAnalyticConfigDrawer.set(false);
    this.selectedAnalyticForConfig.set(null);
    this.snapshotUrl.set('');
    this.hasAttemptedSubmitAnalytic.set(false);
    this.hasUserModifiedCanvas.set(false);
    this.clearNotification();
  }

  // Señales de estado CRUD de analíticas
  readonly analyticNewIds = this.analyticService.newRecordIds;
  readonly analyticUpdatedIds = this.analyticService.updatedRecordIds;
  readonly analyticDeletingIds = this.analyticService.deletingRecordIds;
  readonly analyticActiveStatusIds = this.analyticService.activeStatusIds;
  readonly analyticInactiveStatusIds = this.analyticService.inactiveStatusIds;

  // Modal de edición de cámara (Reutiliza CreateCameraModalComponent)
  readonly showEditModal = signal<boolean>(false);
  readonly allHosts = computed(() => this.hostService.allHosts());

  readonly expandedAnalyticIds = signal<Set<string>>(new Set());
  readonly activeAddScheduleDropdown = signal<string | null>(null);

  // Feedback de copiado al portapapeles
  readonly copiedRowId = signal<string | null>(null);
  private copiedTimer: Subscription | null = null;

  // Modales de confirmación
  readonly showDeleteModal = signal<boolean>(false);
  readonly cameraToDelete = signal<Camera | null>(null);
  readonly isDeletingCamera = signal<boolean>(false);

  readonly showDeleteAnalyticModal = signal<boolean>(false);
  readonly analyticToDelete = signal<Analytic | null>(null);
  readonly isDeletingAnalytic = signal<boolean>(false);

  // Reloj interno de tiempo
  readonly currentTime = signal<Date>(new Date());

  @HostListener('document:click')
  closeDropdowns(): void {
    this.activeAddScheduleDropdown.set(null);
  }

  /** Cancelar de la columna derecha de cada sub-drawer (plantilla `subDrawerActions`). */
  onSubDrawerCancel(kind: 'analytic' | 'zones' | 'rule'): void {
    if (kind === 'analytic') {
      this.closeAnalyticConfigDrawer();
    } else if (kind === 'zones') {
      this.closeSceneZonesDrawer();
    } else {
      this.requestCloseSceneRule();
    }
  }

  /** Guardar de la columna derecha de cada sub-drawer (plantilla `subDrawerActions`). */
  onSubDrawerSave(kind: 'analytic' | 'zones' | 'rule'): void {
    if (kind === 'analytic') {
      this.submitAnalyticForm();
    } else if (kind === 'zones') {
      this.zonesCanvasRef?.requestSave();
    } else {
      this.ruleParamsForm?.submit();
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  handleEscapeKey(event?: Event): void {
    if (this.showDeleteModal()) {
      this.closeDeleteModal();
    } else if (this.showDeleteAnalyticModal()) {
      this.closeDeleteAnalyticModal();
    } else if (this.showEditModal()) {
      this.closeEditModal();
    } else if (this.ruleParamsForm?.deleteTarget() || this.hasOpenNestedDialog()) {
      return;
    } else if (this.showAnalyticConfigDrawer()) {
      // Primero el lienzo: cancelar el trazo, cerrar su menú o deseleccionar
      if (this.analyticCanvasRef?.handleEscapeAction()) {
        event?.stopPropagation();
        return;
      }
      this.closeAnalyticConfigDrawer();
    } else if (this.showSceneZonesDrawer()) {
      if (this.zonesCanvasRef?.handleEscapeAction()) {
        event?.stopPropagation();
        return;
      }
      this.closeSceneZonesDrawer();
    } else if (this.showSceneRuleDrawer() && !this.sceneRuleMinimized()) {
      // Confirmar, minimizar la generación en curso o cerrar. Minimizada, Esc no la toca: solo se reabre
      // desde su ventana flotante
      this.handleSceneRuleEscape();
    } else if (this.show()) {
      this.closeDrawer();
    }
  }

  private hasOpenNestedDialog(): boolean {
    return Boolean(
      this.hostEl.nativeElement.querySelector(
        'app-analytic-actions-builder .modal-backdrop-custom, app-scene-rule-params-form .modal-backdrop-custom, dialog[open]'
      )
    );
  }

  private backdropMouseDownTarget: EventTarget | null = null;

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
      this.onBackdropClick();
    }
    this.backdropMouseDownTarget = null;
  }

  onBackdropClick(): void {
    if (this.showAnalyticConfigDrawer()) {
      // Si el desplegable izquierdo de analíticas está abierto, al hacer clic afuera SOLO se cierra el desplegable izquierdo
      this.closeAnalyticConfigDrawer();
    } else if (this.showSceneZonesDrawer()) {
      this.closeSceneZonesDrawer();
    } else if (this.showSceneRuleDrawer() && !this.sceneRuleMinimized()) {
      // Con la regla minimizada el fondo solo cierra el panel de la cámara: la ventana flotante no se toca
      this.closeSceneRuleDrawer();
    } else {
      // Si solo está abierto el drawer de detalle de cámara, se cierra el drawer de cámara
      this.closeDrawer();
    }
  }

  closeDrawer(): void {
    // Una regla minimizada sobrevive al cierre del panel: solo se cierra resolviéndola desde su modal
    if (!this.sceneRuleMinimized()) {
      this.releaseMinimizedRule();
      this.showSceneRuleDrawer.set(false);
      this.selectedSceneRuleForEdit.set(null);
    }
    this.showEditModal.set(false);
    this.showSceneZonesDrawer.set(false);
    this.sceneRulePhaseNotice.set(null);
    this.drawerError.set(null);
    this.sceneZonesFeedback.set(null);
    this.sceneZonesErrorsByZone.set({});
    this.sceneZonesGeneralErrors.set([]);
    this.closeAnalyticConfigDrawer();
    this.close.emit();
  }

  openEditModal(): void {
    this.showEditModal.set(true);
  }

  closeEditModal(): void {
    this.showEditModal.set(false);
  }

  /** La cámara editada ya está en el store, del que el layout alimenta `camera`: solo se cierra el modal. */
  onCameraUpdatedFromModal(): void {
    this.closeEditModal();
  }

  openDeleteModal(cam: Camera): void {
    this.cameraToDelete.set(cam);
    this.showDeleteModal.set(true);
  }

  closeDeleteModal(): void {
    this.cameraToDelete.set(null);
    this.showDeleteModal.set(false);
  }

  confirmDeleteCamera(): void {
    const cam = this.cameraToDelete();
    if (!cam) return;

    this.drawerError.set(null);
    this.isDeletingCamera.set(true);
    this.facade.deleteCamera(cam, {
      onSuccess: () => {
        this.isDeletingCamera.set(false);
        this.closeDeleteModal();
        this.cameraDeleted.emit(cam);
        this.closeDrawer();
      },
      onClientError: msg => {
        this.isDeletingCamera.set(false);
        this.closeDeleteModal();
        this.drawerError.set(msg);
      }
    });
  }

  openDeleteAnalyticModal(analytic: Analytic): void {
    this.analyticToDelete.set(analytic);
    this.showDeleteAnalyticModal.set(true);
  }

  closeDeleteAnalyticModal(): void {
    this.analyticToDelete.set(null);
    this.showDeleteAnalyticModal.set(false);
  }

  confirmDeleteAnalytic(): void {
    const analytic = this.analyticToDelete();
    if (!analytic) return;

    this.drawerError.set(null);
    this.isDeletingAnalytic.set(true);
    this.facade.deleteAnalytic(analytic, {
      onSuccess: () => {
        this.isDeletingAnalytic.set(false);
        this.closeDeleteAnalyticModal();
      },
      onClientError: msg => {
        this.isDeletingAnalytic.set(false);
        this.closeDeleteAnalyticModal();
        this.drawerError.set(msg);
      }
    });
  }

  isCameraOnline(cam: Camera | null | undefined): boolean {
    const status = getCameraEffectiveStatus(cam, this.hostService.allHosts());
    return status === 'Online';
  }

  getCameraStatusClass(cam: Camera | null | undefined): string {
    const status = getCameraEffectiveStatus(cam, this.hostService.allHosts());
    return getCameraStatusCssClass(status);
  }

  getCameraStatusLabel(cam: Camera | null | undefined): string {
    return getCameraEffectiveStatus(cam, this.hostService.allHosts());
  }

  getCameraStatusColorStyle(cam: Camera | null | undefined): string {
    const status = getCameraEffectiveStatus(cam, this.hostService.allHosts());
    return getCameraStatusColor(status);
  }

  /** Analíticas de la cámara del panel (del host de la vista, si lo hay): activas primero y luego por título. */
  readonly cameraAnalytics = computed<Analytic[]>(() => {
    const cam = this.camera();
    if (!cam) {
      return [];
    }
    const host = this.hostId();
    const list = this.analytics().filter(a => (!host || a.hostFingerprint === host) && a.targetCameraIds.includes(cam.id));
    return list.sort((a, b) => {
      const activeA = a.status === 'active' || a.status === 'online';
      const activeB = b.status === 'active' || b.status === 'online';
      if (activeA !== activeB) {
        return activeA ? -1 : 1;
      }
      const labelA = this.getAnalyticCardTitle(a);
      const labelB = this.getAnalyticCardTitle(b);
      return labelA.localeCompare(labelB, undefined, { numeric: true, sensitivity: 'base' });
    });
  });

  /** Lo que muestra cada tarjeta de regla de escena de la cámara, por id de analítica. */
  readonly sceneRuleCards = computed(
    () => new Map(this.cameraAnalytics().filter(a => isSceneRuleAnalytic(a)).map(a => [a.id, this.sceneRuleCard(a)]))
  );

  isSceneRule(analytic: Analytic | null | undefined): boolean {
    return isSceneRuleAnalytic(analytic);
  }

  getAnalyticCardTitle(analytic: Analytic | null | undefined): string {
    if (!analytic) return '';
    if (isSceneRuleAnalytic(analytic)) {
      return getSceneRuleDisplayName(analytic);
    }
    return this.getAnalyticLabel(analytic.type);
  }

  getCameraZonesCount(cam: Camera | null | undefined): number {
    if (!cam?.id) return cam?.sceneZones?.zonas?.length ?? 0;
    const storeCam = this.cameraService.cameras().find(c => c.id === cam.id);
    const source = storeCam?.sceneZones !== undefined ? storeCam : cam;
    return source.sceneZones?.zonas?.length ?? 0;
  }

  isCameraHostOffline(): boolean {
    const targetFp = (this.hostFingerprint() || '').trim().toLowerCase();
    if (!targetFp) return false;
    const host = this.hostService.allHosts().find(h =>
      (h.fingerprint && h.fingerprint.trim().toLowerCase() === targetFp) ||
      (h.id && h.id.trim().toLowerCase() === targetFp) ||
      (h.hostname && h.hostname.trim().toLowerCase() === targetFp)
    );
    if (!host) return false;
    const status = (host.status || '').trim().toLowerCase();
    return status !== 'online' && status !== 'active' && status !== 'activo';
  }

  private sceneRuleCard(analytic: Analytic): SceneRuleCardView {
    return this.facade.buildSceneRuleCardView(analytic, this.isCameraHostOffline());
  }

  readonly refreshCommandTrigger = signal<Record<string, number>>({});

  getCommandRefreshTrigger(analyticId: string): number {
    return this.refreshCommandTrigger()[analyticId] || 0;
  }

  isAnalyticSwitchPending(analyticId: string): boolean {
    return this.sceneRuleService.pendingStatusToggleIds().has(analyticId);
  }

  isAnalyticSwitchDisabled(analytic: Analytic): boolean {
    if (!this.permissionsService.hasPermission('Analíticas', 'activar_desactivar')) {
      return true;
    }
    if (!isSceneRuleAnalytic(analytic)) {
      return false;
    }
    if (this.isAnalyticSwitchPending(analytic.id)) {
      return true;
    }
    const validation = this.sceneRuleService.validationStatus()[analytic.id] ?? null;
    if (validation && (validation.state === 'pending' || validation.state === 'failed')) {
      return true;
    }
    return false;
  }

  getAnalyticSwitchTooltip(analytic: Analytic): string {
    if (!isSceneRuleAnalytic(analytic)) {
      return '';
    }
    if (this.isAnalyticSwitchPending(analytic.id)) {
      return 'Aplicando cambio de estado en el host…';
    }
    const validation = this.sceneRuleService.validationStatus()[analytic.id] ?? null;
    if (validation?.state === 'pending') {
      return 'Pendiente de validación del host antes de activar';
    }
    if (validation?.state === 'failed') {
      return 'La regla fue rechazada por el host; edítala o elimínala';
    }
    return '';
  }

  /**
   * Activa o desactiva una analítica. Una regla de escena queda pendiente hasta que el host confirme su estado real
   * por WebSocket; una analítica tradicional se actualiza en el store al confirmarlo el backend.
   */
  toggleAnalyticStatus(analytic: Analytic): void {
    if (this.isAnalyticSwitchDisabled(analytic)) {
      return;
    }
    this.drawerError.set(null);
    this.facade.toggleAnalyticStatus(
      analytic,
      () => this.refreshCommandStatusLater(analytic.id),
      msg => this.drawerError.set(msg)
    );
  }

  /** El terminal de comandos consulta el estado real del comando despachado poco después del cambio. */
  private refreshCommandStatusLater(analyticId: string): void {
    timer(COMMAND_REFRESH_DELAY_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.refreshCommandTrigger.update(m => ({ ...m, [analyticId]: Date.now() })));
  }

  getAnalyticSubtitle(analytic: Analytic): string | null {
    return this.facade.getAnalyticSubtitle(analytic);
  }

  getSchedulesForAnalytic(analyticId: string): Schedule[] {
    return this.schedules().filter(s => s.analyticIds.includes(analyticId));
  }

  getUnassociatedSchedules(analyticId: string): Schedule[] {
    return this.schedules().filter(s => !s.analyticIds.includes(analyticId) && s.status === 'activo');
  }

  getUnassociatedScheduleOptions(analyticId: string): SelectOption[] {
    return this.getUnassociatedSchedules(analyticId).map(sched => ({
      value: sched.id,
      label: sched.name,
      hint: `${formatScheduleTimeRange(sched)} · ${formatScheduleDateRange(sched)}`,
      badge: sched.frequency || 'Programado',
      badgeTone: 'neutral'
    }));
  }

  onAddScheduleSelected(analyticId: string, scheduleId: string): void {
    const sched = this.schedules().find(s => s.id === scheduleId);
    if (!sched) return;
    this.toggleScheduleAssociation(sched, analyticId, true);
    this.activeAddScheduleDropdown.set(null);
  }

  toggleAnalyticDetails(analyticId: string): void {
    this.expandedAnalyticIds.update(set => {
      const newSet = new Set(set);
      if (newSet.has(analyticId)) {
        newSet.delete(analyticId);
      } else {
        newSet.add(analyticId);
      }
      return newSet;
    });
  }

  isAnalyticDetailsExpanded(analyticId: string): boolean {
    return this.expandedAnalyticIds().has(analyticId);
  }

  toggleScheduleAssociation(schedule: Schedule, analyticId: string, associate: boolean): void {
    this.drawerError.set(null);
    this.scheduleService
      .setAnalyticAssociation(schedule, analyticId, associate)
      .subscribe({
        error: err => {
          this.logger.error('[CameraDetailDrawer] toggleScheduleAssociation error:', err);
          this.drawerError.set(extractHttpErrorDetail(err, 'No se pudo actualizar el horario de la analítica.'));
        }
      });
  }

  private assignAnalyticSchedule(analyticId: string, scheduleId: string | null): void {
    this.facade.assignAnalyticSchedule(analyticId, scheduleId, msg => this.drawerError.set(msg));
  }

  toggleAddScheduleDropdown(analyticId: string, event: Event): void {
    event.stopPropagation();
    this.activeAddScheduleDropdown.update(cur => cur === analyticId ? null : analyticId);
  }

  getCleanModelName(path: string): string {
    if (!path) return '';
    return String(path).split(/[/\\]/).pop() || String(path);
  }

  getAnalyticModelPath(analytic: Analytic): string | null {
    if (!analytic?.parameters) return null;
    return analytic.parameters['model'] || analytic.parameters['Modelo'] || null;
  }

  getAnalyticGeometriesSummary(analytic: Analytic): string | null {
    if (!analytic?.geometricObjects) return null;
    const polys = analytic.geometricObjects['polygons']?.length || 0;
    const lines = analytic.geometricObjects['lines']?.length || 0;
    if (polys === 0 && lines === 0) return null;
    return `${polys} polígonos • ${lines} líneas`;
  }

  copyRowContent(value: string, uniqueKey: string): void {
    if (!value) return;
    copyToClipboard(value).then(
      () => {
        this.copiedRowId.set(uniqueKey);
        this.copiedTimer?.unsubscribe();
        this.copiedTimer = timer(COPIED_FEEDBACK_MS).subscribe(() => this.copiedRowId.set(null));
      },
      err => this.logger.warn('[CameraDetailDrawer] No se pudo copiar al portapapeles:', err)
    );
  }
}
