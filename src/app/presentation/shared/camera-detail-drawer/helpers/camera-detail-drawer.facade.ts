import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import { Observable, Subscription, map, merge } from 'rxjs';
import {
  Analytic,
  AnalyticFormState,
  AnalyticGeometryType,
  buildAnalyticRequestPayload,
  mapAnalyticErrorToField
} from '../../../../core/domain/entities/analytic.models';
import { Camera } from '../../../../core/domain/entities/camera.models';
import { Schedule } from '../../../../core/domain/entities/schedule.models';
import {
  SceneRuleValidationEntry,
  SceneZoneMap,
  SceneZoneRename,
  formatSceneRuleModelName,
  isSceneRuleAnalytic,
  parseSceneZonesValidationErrors
} from '../../../../core/domain/entities/scene-rule.models';
import { AnalyticService } from '../../../../core/services/analytic.service';
import { CameraFrameCaptureService } from '../../../../core/services/camera-frame-capture.service';
import { CameraService } from '../../../../core/services/camera.service';
import { HostService } from '../../../../core/services/host.service';
import { ListService } from '../../../../core/services/list.service';
import { LoggerService } from '../../../../core/services/logger.service';
import { PermissionsService } from '../../../../core/services/permissions.service';
import { SceneRuleService } from '../../../../core/services/scene-rule.service';
import { ScheduleService } from '../../../../core/services/schedule.service';
import { extractHttpErrorDetail } from '../../../../core/utils/http-error.util';

export interface SceneRuleOriginView {
  label: string;
  tooltip: string;
}

export interface SceneRuleCardView {
  validation: SceneRuleValidationEntry | null;
  missingZones: string[];
  metaLine: string | null;
  originTooltip: string | null;
}

/**
 * Fachada de orquestación del panel de detalle de cámara:
 * encapsula carga de metadatos/horarios/modelos, captura de fotograma en vivo,
 * guardado de analíticas y zonas de escena, cambios de estado y eliminación.
 */
@Injectable()
export class CameraDetailDrawerFacade implements OnDestroy {
  private readonly cameraService = inject(CameraService);
  private readonly scheduleService = inject(ScheduleService);
  private readonly analyticService = inject(AnalyticService);
  private readonly hostService = inject(HostService);
  private readonly listService = inject(ListService);
  private readonly permissionsService = inject(PermissionsService);
  private readonly sceneRuleService = inject(SceneRuleService);
  private readonly frameCapture = inject(CameraFrameCaptureService);
  private readonly logger = inject(LoggerService);

  readonly snapshotUrl = signal<string>('');
  readonly availableModels = signal<any>(null);
  readonly isLoadingModels = signal<boolean>(false);

  private snapshotCapture: Subscription | null = null;

  ngOnDestroy(): void {
    this.releaseCameraSnapshot();
  }

  /** Carga inicial cuando se abre el panel o cambia la cámara / host. */
  loadDrawerDetails(cameraId: string | undefined, hostFp: string): void {
    if (hostFp) {
      this.fetchHostInfoModels(hostFp);
    }
    this.scheduleService.getAllSchedules().subscribe();
    this.listService.loadLists().subscribe();
    if (cameraId) {
      this.cameraService.refreshCamera(cameraId);
      if (this.permissionsService.hasPermission('Analíticas', 'ver')) {
        this.sceneRuleService.refreshHostErrors();
        this.sceneRuleService.refreshCameraZonesStatus(cameraId);
      }
    }
  }

  fetchHostInfoModels(fingerprint: string): void {
    if (!fingerprint) return;
    if (!this.availableModels()) {
      this.isLoadingModels.set(true);
    }
    this.hostService.getHostInfoModels(fingerprint).subscribe({
      next: models => {
        this.availableModels.set(models);
        this.isLoadingModels.set(false);
      },
      error: () => {
        this.availableModels.set(null);
        this.isLoadingModels.set(false);
      }
    });
  }

  /**
   * Imagen de los lienzos: la captura del último evento mientras llega un fotograma en vivo de la cámara, que la
   * sustituye.
   */
  loadCameraSnapshot(camera: Camera | null | undefined, hostFp: string): void {
    this.releaseCameraSnapshot();
    this.snapshotUrl.set('');
    if (!camera) {
      return;
    }
    this.snapshotCapture = merge(
      this.frameCapture.lastEventImage(camera).pipe(map(url => ({ url, live: false }))),
      this.frameCapture.captureLiveFrame(camera.id, hostFp).pipe(map(url => ({ url, live: true })))
    ).subscribe(({ url, live }) => {
      if (live || !this.snapshotUrl()) {
        this.snapshotUrl.set(url);
      }
    });
  }

  releaseCameraSnapshot(): void {
    this.snapshotCapture?.unsubscribe();
    this.snapshotCapture = null;
  }

  assignAnalyticSchedule(analyticId: string, scheduleId: string | null, onError?: (message: string) => void): void {
    this.scheduleService.assignAnalyticSchedule(analyticId, scheduleId).subscribe({
      error: err => {
        const msg = extractHttpErrorDetail(err, 'No se pudo actualizar el horario de la analítica.');
        this.logger.error('[CameraDetailDrawer] assignAnalyticSchedule error:', err);
        onError?.(msg);
      }
    });
  }

  refreshAfterSceneRuleUpdate(cameraId: string | undefined, hostFp: string): void {
    if (hostFp) {
      this.analyticService.getAnalyticsByHost(hostFp).subscribe();
    } else {
      this.analyticService.getAllAnalytics().subscribe();
    }

    if (this.permissionsService.hasPermission('Analíticas', 'ver')) {
      if (cameraId) {
        this.sceneRuleService.refreshCameraZonesStatus(cameraId);
      }
      this.sceneRuleService.refreshHostErrors();
    }
  }

  saveSceneZones(
    cameraId: string,
    sceneZones: SceneZoneMap | null,
    renames: ReadonlyArray<SceneZoneRename>,
    hostFp: string,
    callbacks: {
      onSavedAndClosed: () => void;
      onRenameWarning: (message: string) => void;
      onValidationError: (byZone: Record<number, string[]>, general: string[], message: string) => void;
    }
  ): void {
    const canViewStatus = this.permissionsService.hasPermission('Analíticas', 'ver');
    this.cameraService
      .saveSceneZones(cameraId, sceneZones, renames, {
        propagateRenames: this.permissionsService.hasPermission('Analíticas', 'editar')
      })
      .subscribe({
        next: ({ renamed, renameError }) => {
          if (canViewStatus) {
            this.sceneRuleService.refreshCameraZonesStatus(cameraId);
          }
          if (renameError) {
            callbacks.onRenameWarning(
              `Zonas guardadas en la cámara, pero no se pudo propagar el renombrado: ${extractHttpErrorDetail(renameError, 'error desconocido')}`
            );
            return;
          }
          if (renamed) {
            if (hostFp) {
              this.analyticService.getAnalyticsByHost(hostFp).subscribe();
            } else {
              this.analyticService.getAllAnalytics().subscribe();
            }
          }
          callbacks.onSavedAndClosed();
        },
        error: err => {
          const zoneNames = (sceneZones?.zonas || []).map(z => z.nombre);
          const parsed = parseSceneZonesValidationErrors(err?.error?.detail, zoneNames);
          callbacks.onValidationError(
            parsed.byZoneIndex,
            parsed.general,
            extractHttpErrorDetail(err, 'No se pudieron guardar las zonas de escena.')
          );
        }
      });
  }

  saveTraditionalAnalytic(
    input: {
      form: AnalyticFormState | null;
      camera: Camera;
      hostFingerprint: string;
      geometryType: AnalyticGeometryType;
      drawnGeometry: Record<string, any> | null;
      editing: Analytic | null;
      keepSavedGeometry: boolean;
      selectedSchedule: Schedule | null | undefined;
      actions: Record<string, any>;
    },
    callbacks: {
      onSuccess: () => void;
      onServerError: (message: string, targetField: string | null) => void;
    }
  ): void {
    const { editing, selectedSchedule, hostFingerprint } = input;
    const status: 'active' | 'inactive' = selectedSchedule
      ? this.scheduleService.isScheduleActive(selectedSchedule)
        ? 'active'
        : 'inactive'
      : !editing || editing.status === 'active'
        ? 'active'
        : 'inactive';
    const scheduleName =
      selectedSchedule?.name && selectedSchedule.name.trim().toLowerCase() !== 'sin horario'
        ? selectedSchedule.name
        : null;

    const payload = buildAnalyticRequestPayload({
      form: input.form,
      camera: { id: input.camera.id, name: input.camera.name },
      hostFingerprint,
      geometryType: input.geometryType,
      drawnGeometry: input.drawnGeometry,
      editing,
      keepSavedGeometry: input.keepSavedGeometry,
      status,
      scheduleName,
      actions: input.actions
    });

    const request$: Observable<any> = editing
      ? this.analyticService.updateAnalytic(editing.id, payload)
      : this.analyticService.registerAnalytic(payload);

    request$.subscribe({
      next: res => {
        callbacks.onSuccess();
        const analyticId = editing?.id || res?.analytic_id || res?.id || res?.data?.analytic_id;
        if (analyticId) {
          this.assignAnalyticSchedule(analyticId, selectedSchedule?.id ?? null);
        }
        if (hostFingerprint) {
          this.analyticService.getAnalyticsByHost(hostFingerprint, true).subscribe();
        }
      },
      error: err => {
        const backendMsg = extractHttpErrorDetail(err, 'Error al guardar la analítica en el servidor.');
        callbacks.onServerError(backendMsg, mapAnalyticErrorToField(backendMsg));
      }
    });
  }

  deleteCamera(
    camera: Camera,
    callbacks: { onSuccess: () => void; onClientError: (message: string) => void }
  ): void {
    this.cameraService.deleteCamera(camera.id).subscribe({
      next: () => callbacks.onSuccess(),
      error: err => {
        if (err?.status >= 400 && err?.status < 500) {
          this.logger.error('Error deleting camera:', err);
          callbacks.onClientError(extractHttpErrorDetail(err, 'Error al eliminar la cámara. Por favor, intente de nuevo.'));
        } else {
          this.logger.warn('[CameraDetailDrawer] delete 5xx swallowed:', err?.status);
          callbacks.onSuccess();
        }
      }
    });
  }

  deleteAnalytic(
    analytic: Analytic,
    callbacks: { onSuccess: () => void; onClientError: (message: string) => void }
  ): void {
    this.analyticService.deleteAnalytic(analytic.id).subscribe({
      next: () => {
        this.sceneRuleService.clearAnalyticState(analytic.id);
        callbacks.onSuccess();
      },
      error: err => {
        if (err?.status >= 400 && err?.status < 500) {
          this.logger.error('Error deleting analytic:', err);
          callbacks.onClientError(extractHttpErrorDetail(err, 'Error al eliminar la analítica. Por favor, intente de nuevo.'));
        } else {
          this.logger.warn('[CameraDetailDrawer] delete analytic 5xx swallowed:', err?.status);
          callbacks.onSuccess();
        }
      }
    });
  }

  toggleAnalyticStatus(analytic: Analytic, onConfirmed: () => void, onError?: (message: string) => void): void {
    const isRule = isSceneRuleAnalytic(analytic);
    const next = analytic.status === 'active' ? 'inactive' : 'active';
    if (isRule) {
      this.sceneRuleService.markStatusTogglePending(analytic.id);
    }
    this.analyticService.updateAnalyticStatus(analytic.id, next).subscribe({
      next: () => {
        if (!isRule) {
          this.analyticService.updateAnalyticStatusLocal(analytic.id, next);
        }
        onConfirmed();
      },
      error: err => {
        if (isRule) {
          this.sceneRuleService.clearStatusTogglePending(analytic.id);
        }
        const msg = extractHttpErrorDetail(
          err,
          isRule ? 'Error al cambiar el estado de la regla de escena.' : 'Error al cambiar el estado de la analítica.'
        );
        this.logger.error('[CameraDetailDrawer] toggleAnalyticStatus error:', err);
        onError?.(msg);
      }
    });
  }

  getAnalyticSubtitle(analytic: Analytic | null | undefined): string | null {
    if (!analytic) return null;

    if (isSceneRuleAnalytic(analytic)) {
      const params = analytic.parameters || {};
      const parts = [
        formatSceneRuleModelName(params['Modelo']),
        formatSceneRuleModelName(params['modelo_accion'])
      ].filter(Boolean);
      return parts.length > 0 ? parts.join(' · ') : null;
    }

    if (analytic.detection_classes && analytic.detection_classes.length > 0) {
      const allLists = this.listService.lists();
      const names = analytic.detection_classes
        .map(dc => {
          if (dc.list_id) {
            const found = allLists.find(l => l.list_id === dc.list_id);
            if (found?.name) return found.name;
          }
          return dc.class_name;
        })
        .filter(Boolean);
      if (names.length > 0) {
        const slice = names.slice(0, 3).join(', ');
        return `${slice}${names.length > 3 ? '...' : ''}`;
      }
    }

    if (analytic.detectionClasses && analytic.detectionClasses.length > 0) {
      const classesSlice = analytic.detectionClasses.slice(0, 3).join(', ');
      const suffix = analytic.detectionClasses.length > 3 ? '...' : '';
      return `${classesSlice}${suffix}`;
    }

    const params = analytic.parameters || {};
    const listId = params['list_id'] || params['listId'] || params['id_lista'] || params['lista_id'];
    if (listId) {
      const foundList = this.listService.lists().find(l => String(l.list_id) === String(listId));
      if (foundList?.name) {
        return foundList.name;
      }
    }

    const directName = params['list_name'] || params['listName'] || params['nombre_lista'];
    return directName && String(directName).trim() ? String(directName).trim() : null;
  }

  buildSceneRuleCardView(analytic: Analytic, isHostOffline: boolean): SceneRuleCardView {
    const validation = this.sceneRuleService.validationStatus()[analytic.id] ?? null;
    const origin = this.resolveSceneRuleOrigin(analytic);
    return {
      validation,
      missingZones: this.sceneRuleService.missingZonesByAnalytic()[analytic.id] ?? [],
      metaLine: this.buildSceneRuleMetaLine(analytic, validation, origin, isHostOffline),
      originTooltip: origin?.tooltip ?? null
    };
  }

  private resolveSceneRuleOrigin(analytic: Analytic): SceneRuleOriginView | null {
    const origen = analytic.parameters?.['origen'];
    if (!origen) {
      return null;
    }
    if (origen.coincide_con_regla === false) {
      return {
        label: 'Editada a mano',
        tooltip: origen.prompt
          ? `Editada a mano desde que se generó. Prompt original: ${origen.prompt}`
          : 'Editada a mano desde que se generó'
      };
    }
    return origen.prompt ? { label: 'Creada desde prompt', tooltip: String(origen.prompt) } : null;
  }

  private buildSceneRuleMetaLine(
    analytic: Analytic,
    validation: SceneRuleValidationEntry | null,
    origin: SceneRuleOriginView | null,
    isHostOffline: boolean
  ): string | null {
    const parts: string[] = [];
    const modelSubtitle = this.getAnalyticSubtitle(analytic);
    if (modelSubtitle) {
      parts.push(modelSubtitle);
    }
    if (origin) {
      parts.push(origin.label);
    }

    const statusParts: string[] = [];
    if (validation?.state === 'pending') {
      statusParts.push(
        isHostOffline ? 'Host desconectado — pendiente de validar' : 'Pendiente de validar por el host'
      );
    } else if (validation?.state === 'accepted') {
      statusParts.push('Validada por el host');
    }
    if (validation?.hostOutdated) {
      statusParts.push('Host desactualizado');
    }
    if (this.sceneRuleService.pendingStatusToggleIds().has(analytic.id)) {
      statusParts.push('Aplicando…');
    }

    const mainText = parts.join(' - ');
    const statusText = statusParts.join(' · ');
    if (mainText && statusText) {
      return `${mainText} · ${statusText}`;
    }
    return mainText || statusText || null;
  }
}

