import { Injectable, inject } from '@angular/core';
import { Subject } from 'rxjs';
import { LoggerService } from '../logger.service';
import { CameraService } from '../camera.service';
import { resolveCameraVisualization } from '../../domain/entities/camera.models';
import { AnalyticService } from '../analytic.service';
import { SceneRuleService } from '../scene-rule.service';
import { SceneRuleStatusWsBody } from '../../domain/entities/scene-rule.models';
import { PtzResultBody } from '../../domain/entities/ptz.models';
import { WebRtcResultBody } from '../../domain/entities/webrtc.models';
import { WsExitRemover } from './ws-monitoring-events.handler';

/**
 * Maneja los eventos WebSocket de cámaras, analíticas tradicionales, reglas de escena y PTZ.
 */
@Injectable({
  providedIn: 'root'
})
export class WsCamerasAnalyticsHandler {
  private readonly logger = inject(LoggerService);
  private readonly cameraService = inject(CameraService);
  private readonly analyticService = inject(AnalyticService);
  private readonly sceneRuleService = inject(SceneRuleService);
  private readonly ptzResultSubject = new Subject<PtzResultBody>();
  private readonly webrtcResultSubject = new Subject<WebRtcResultBody>();

  readonly ptzResult$ = this.ptzResultSubject.asObservable();
  readonly webrtcResult$ = this.webrtcResultSubject.asObservable();

  handle(action: string, body: any, msg: any, removeWithExit: WsExitRemover): boolean {
    switch (action) {
      case 'camera_created':
      case 'camera_updated': {
        const cameraId = body.camera_id || msg.camera_id || body.id || msg.id;
        if (!cameraId) return true;
        this.logger.debug(`[WebSocket] Cámara creada/actualizada: ${cameraId}`);

        if (this.cameraService.isViewActive()) {
          const host = this.cameraService.activeHostFingerprint();
          const isUpdate = this.cameraService.cameras().some(c => c.id === cameraId);
          const source$ = host ? this.cameraService.getCamerasByHost(host) : this.cameraService.getAllCameras();
          source$.subscribe({
            next: () => {
              if (isUpdate) {
                this.cameraService.markAsUpdated(cameraId);
              } else {
                this.cameraService.markAsNew(cameraId);
              }
            }
          });
        }
        return true;
      }

      case 'camera_deleted': {
        const cameraId = body.camera_id || msg.camera_id || body.id || msg.id;
        if (!cameraId) return true;
        this.logger.debug(`[WebSocket] Cámara eliminada localmente: ${cameraId}`);
        removeWithExit(
          this.cameraService.isViewActive(),
          () => this.cameraService.markAsDeleting(cameraId),
          () => this.cameraService.deleteCameraLocal(cameraId)
        );
        return true;
      }

      case 'camera_status': {
        const cameraId = body.camera_id || msg.camera_id || body.id || msg.id;
        const estado = body.estado || msg.estado || body.status || msg.status;
        if (!cameraId || !estado) return true;
        this.logger.debug(`[WebSocket] Cambio de estado de cámara: ${cameraId} -> ${estado}`);
        this.cameraService.updateCameraStatusLocal(cameraId, estado);
        if (this.cameraService.isViewActive()) {
          if (estado === 'online' || estado === 'activo') {
            this.cameraService.markAsStatusActive(cameraId);
          } else {
            this.cameraService.markAsStatusInactive(cameraId);
          }
        }
        return true;
      }

      case 'camera_visualization_updated': {
        const cameraId = body.camera_id || msg.camera_id || body.id || msg.id;
        if (!cameraId) return true;
        const vis = body.visualizacion || msg.visualizacion;
        this.logger.debug(`[WebSocket] Visualización de cámara actualizada: ${cameraId}`, vis);
        if (vis && typeof vis === 'object') {
          this.cameraService.updateCameraVisualizationLocal(cameraId, resolveCameraVisualization(vis));
        } else {
          this.cameraService.refreshCamera(cameraId);
        }
        return true;
      }

      case 'analytic_created':
      case 'analytic_updated': {
        const analyticId = body.analytic_id || msg.analytic_id || body.id || msg.id;
        if (!analyticId) return true;
        this.logger.debug(`[WebSocket] Analítica creada/actualizada: ${analyticId}`);
        this.analyticService.invalidateCatalog();

        if (this.analyticService.isViewActive()) {
          const host = this.analyticService.activeHostFingerprint();
          const isUpdate = this.analyticService.analytics().some(a => a.id === analyticId);
          const source$ = host ? this.analyticService.getAnalyticsByHost(host) : this.analyticService.getAllAnalytics();
          source$.subscribe({
            next: () => {
              if (isUpdate) {
                this.analyticService.markAsUpdated(analyticId);
              } else {
                this.analyticService.markAsNew(analyticId);
              }
            }
          });
        }
        return true;
      }

      case 'analytic_deleted': {
        const analyticId = body.analytic_id || msg.analytic_id || body.id || msg.id;
        if (!analyticId) return true;
        this.logger.debug(`[WebSocket] Analítica eliminada localmente: ${analyticId}`);
        this.sceneRuleService.clearAnalyticState(analyticId);
        removeWithExit(
          this.analyticService.isViewActive(),
          () => this.analyticService.markAsDeleting(analyticId),
          () => this.analyticService.deleteAnalyticLocal(analyticId)
        );
        return true;
      }

      case 'analytic_status': {
        const analyticId = body.analytic_id || msg.analytic_id || body.id || msg.id;
        const status = body.status || msg.status || body.estado || msg.estado;
        if (!analyticId || !status) return true;
        this.logger.debug(`[WebSocket] Cambio de estado de analítica: ${analyticId} -> ${status}`);
        this.analyticService.updateAnalyticStatusLocal(analyticId, status);
        // El host confirmó el cambio: la regla deja de estar «aplicando cambio de estado»
        this.sceneRuleService.clearStatusTogglePending(analyticId);
        if (this.analyticService.isViewActive()) {
          if (status === 'active' || status === 'online') {
            this.analyticService.markAsStatusActive(analyticId);
          } else {
            this.analyticService.markAsStatusInactive(analyticId);
          }
        }
        return true;
      }

      case 'scene_rule_status': {
        const ruleStatus = body as SceneRuleStatusWsBody;
        if (!ruleStatus.analytic_id) return true;
        this.logger.debug(`[WebSocket] Estado de regla de escena: ${ruleStatus.analytic_id} -> ${ruleStatus.result ?? ruleStatus.origen}`);
        this.sceneRuleService.handleWsSceneRuleStatus(ruleStatus);
        if (ruleStatus.origen !== 'zonas' && ruleStatus.analytic_status) {
          this.analyticService.updateAnalyticStatusLocal(ruleStatus.analytic_id, ruleStatus.analytic_status);
        }
        return true;
      }

      case 'ptz_result': {
        const cameraId = body.camera_id || msg.camera_id;
        if (!cameraId) return true;
        const result: PtzResultBody = {
          camera_id: String(cameraId),
          comando: String(body.comando || msg.comando || 'ptz_move'),
          ok: Boolean(body.ok ?? msg.ok),
          codigo: body.codigo ?? msg.codigo,
          error: body.error ?? msg.error,
          request_id: body.request_id ?? msg.request_id,
          user_id: body.user_id ?? msg.user_id,
          fingerprint_host: body.fingerprint_host ?? msg.fingerprint_host
        };
        this.logger.debug('[WebSocket] Resultado PTZ:', result);
        this.ptzResultSubject.next(result);
        return true;
      }

      case 'webrtc_result': {
        const cameraId = body.camera_id || msg.camera_id;
        if (!cameraId) return true;
        const rawRequestId = body.request_id !== undefined ? body.request_id : msg.request_id;
        const requestId =
          rawRequestId === null || rawRequestId === undefined || rawRequestId === ''
            ? null
            : String(rawRequestId);
        const ok = Boolean(body.ok ?? msg.ok);
        const result: WebRtcResultBody = {
          camera_id: String(cameraId),
          request_id: requestId,
          user_id: body.user_id ?? msg.user_id,
          ok,
          codigo: String(body.codigo ?? msg.codigo ?? (ok ? 'conectado' : 'error_interno')),
          error: body.error ?? msg.error,
          fingerprint_host: body.fingerprint_host ?? msg.fingerprint_host
        };
        this.logger.debug(
          `[WebSocket] Resultado WebRTC (${result.camera_id}): ok=${result.ok}, codigo=${result.codigo}, request_id=${result.request_id}`
        );
        this.webrtcResultSubject.next(result);
        return true;
      }

      default:
        return false;
    }
  }
}

