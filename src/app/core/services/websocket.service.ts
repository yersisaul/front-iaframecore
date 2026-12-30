import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import { Subject, Subscription, timer } from 'rxjs';
import { LoggerService } from './logger.service';
import { WebsocketConnectionService } from './websocket-connection.service';
import { AnalyticService } from './analytic.service';
import { WsMonitoringEventsHandler, WsExitRemover } from './ws-handlers/ws-monitoring-events.handler';
import { WsCamerasAnalyticsHandler } from './ws-handlers/ws-cameras-analytics.handler';
import { WsCatalogsHandler } from './ws-handlers/ws-catalogs.handler';
import { WsAdminHostsHandler } from './ws-handlers/ws-admin-hosts.handler';
import {
  PtzAxes,
  PtzGotoPresetBody,
  PtzMoveBody,
  PtzMoveMode,
  PtzStopBody,
  clampPtzAxis,
  sanitizePtzRequestId
} from '../domain/entities/ptz.models';
import {
  WebRtcResyncEvent,
  WebRtcStartBody,
  WebRtcStopBody,
  createWebRtcRequestId,
  sanitizeWebRtcRequestId
} from '../domain/entities/webrtc.models';

/** Duración de la animación de salida de una tarjeta o fila (coincide con la transición CSS de baja). */
export const CRUD_EXIT_ANIMATION_MS = 450;

@Injectable({
  providedIn: 'root'
})
export class WebsocketService implements OnDestroy {
  private readonly logger = inject(LoggerService);
  private readonly connectionService = inject(WebsocketConnectionService);
  private readonly analyticService = inject(AnalyticService);
  private readonly monitoringEventsHandler = inject(WsMonitoringEventsHandler);
  private readonly camerasAnalyticsHandler = inject(WsCamerasAnalyticsHandler);
  private readonly catalogsHandler = inject(WsCatalogsHandler);
  private readonly adminHostsHandler = inject(WsAdminHostsHandler);

  private readonly handlers = [
    this.monitoringEventsHandler,
    this.camerasAnalyticsHandler,
    this.catalogsHandler,
    this.adminHostsHandler
  ];

  private subscription: Subscription | null = null;
  private connectedSubscription: Subscription | null = null;
  private readonly webRtcStreams = new Map<string, { refCount: number; lastRequestId: string }>();
  private readonly webRtcResyncSubject = new Subject<WebRtcResyncEvent>();

  // Registro global en tiempo real de cámaras con streaming WebRTC activo (Eficiencia O(1))
  readonly activeWebRtcStreams = signal<Set<string>>(new Set());
  readonly ptzResult$ = this.camerasAnalyticsHandler.ptzResult$;
  readonly webrtcResult$ = this.camerasAnalyticsHandler.webrtcResult$;
  readonly webRtcResync$ = this.webRtcResyncSubject.asObservable();

  private readonly exitRemover: WsExitRemover = (viewActive, markDeleting, remove) => {
    this.removeWithExitAnimation(viewActive, markDeleting, remove);
  };

  constructor() {
    // Suscribirse al flujo asíncrono de mensajes de conexión
    this.subscription = this.connectionService.messages$.subscribe(msg => {
      this.handleMessage(msg);
    });

    // Sincronizar streams WebRTC activos cada vez que el socket abre o reconecta
    this.connectedSubscription = this.connectionService.connected$?.subscribe(() => {
      this.resyncActiveWebRtcStreams();
      // Sin conexión (o con otra sesión) se pudieron perder cambios de analíticas
      this.analyticService.invalidateCatalog();
    }) ?? null;
  }

  /** Baja recibida en tiempo real: con la vista abierta se anima la salida del registro antes de quitarlo. */
  private removeWithExitAnimation(viewActive: boolean, markDeleting: () => void, remove: () => void): void {
    if (!viewActive) {
      remove();
      return;
    }
    markDeleting();
    timer(CRUD_EXIT_ANIMATION_MS).subscribe(remove);
  }

  private handleMessage(msg: any): void {
    if (!msg || !msg.action) return;

    const action = msg.action;
    const body = msg.body || {};

    this.logger.debug(`[WebSocket Handler] Mensaje recibido del servidor:`, msg);

    for (const handler of this.handlers) {
      if (handler.handle(action, body, msg, this.exitRemover)) {
        return;
      }
    }
  }

  ngOnDestroy(): void {
    this.destroy();
  }

  // Método para cerrar manualmente la suscripción si es necesario
  destroy(): void {
    if (this.subscription) {
      this.subscription.unsubscribe();
      this.subscription = null;
    }
    if (this.connectedSubscription) {
      this.connectedSubscription.unsubscribe();
      this.connectedSubscription = null;
    }
    this.adminHostsHandler.destroy();
  }

  private resyncActiveWebRtcStreams(): void {
    for (const [cameraId, info] of this.webRtcStreams.entries()) {
      if (info.refCount > 0) {
        const requestId = createWebRtcRequestId('rtc');
        info.lastRequestId = requestId;
        const body: WebRtcStartBody = {
          camera_id: cameraId,
          request_id: requestId
        };
        this.connectionService.send({
          action: 'webrtc_start',
          body
        });
        this.webRtcResyncSubject.next({ cameraId, requestId });
      }
    }
  }

  /**
   * Solicita por WebSocket el inicio de transmisión WebRTC para una cámara con `request_id` único
   * y registra consumidores locales para emitir `webrtc_stop` solo al salir el último.
   */
  sendWebRtcStart(
    cameraId: string,
    optionsOrHostFingerprint?: string | { requestId?: string; incrementRef?: boolean }
  ): string | null {
    if (!cameraId) return null;
    const options = typeof optionsOrHostFingerprint === 'object' ? optionsOrHostFingerprint : undefined;
    const incrementRef = options?.incrementRef ?? true;
    const requestId = sanitizeWebRtcRequestId(options?.requestId) ?? createWebRtcRequestId('rtc');

    const existing = this.webRtcStreams.get(cameraId);
    const nextCount = incrementRef
      ? (existing?.refCount ?? 0) + 1
      : Math.max(1, existing?.refCount ?? 1);

    this.webRtcStreams.set(cameraId, {
      refCount: nextCount,
      lastRequestId: requestId
    });

    const current = new Set(this.activeWebRtcStreams());
    current.add(cameraId);
    this.activeWebRtcStreams.set(current);

    const body: WebRtcStartBody = {
      camera_id: cameraId,
      request_id: requestId
    };

    this.connectionService.send({
      action: 'webrtc_start',
      body
    });

    return requestId;
  }

  /**
   * Notifica por WebSocket la detención de transmisión WebRTC cuando el último consumidor libera la cámara.
   */
  sendWebRtcStop(cameraId: string, _hostFingerprint?: string): void {
    if (!cameraId) return;
    const existing = this.webRtcStreams.get(cameraId);
    const currentCount = existing?.refCount ?? 0;
    if (currentCount > 1) {
      this.webRtcStreams.set(cameraId, {
        refCount: currentCount - 1,
        lastRequestId: existing?.lastRequestId || ''
      });
      return;
    }
    this.webRtcStreams.delete(cameraId);

    const current = new Set(this.activeWebRtcStreams());
    current.delete(cameraId);
    this.activeWebRtcStreams.set(current);

    const body: WebRtcStopBody = {
      camera_id: cameraId
    };

    this.connectionService.send({
      action: 'webrtc_stop',
      body
    });
  }

  /**
   * Notifica por WebSocket la solicitud de refresco de transmisión de video para una cámara.
   */
  sendCameraStreamRefresh(cameraId: string, hostFingerprint: string): void {
    if (!cameraId) return;
    this.connectionService.send({
      action: 'camera_stream_refresh',
      body: {
        camera_id: cameraId,
        fingerprint_host: hostFingerprint || ''
      }
    });
  }

  /** Envía un comando de movimiento PTZ (`pulso` o `continuo`) acotando los ejes a [-1, 1]. */
  sendPtzMove(
    cameraId: string,
    axes: PtzAxes,
    options?: { modo?: PtzMoveMode; requestId?: string }
  ): boolean {
    if (!cameraId) return false;
    const body: PtzMoveBody = {
      camera_id: cameraId,
      pan: clampPtzAxis(axes.pan),
      tilt: clampPtzAxis(axes.tilt),
      zoom: clampPtzAxis(axes.zoom),
      modo: options?.modo ?? 'pulso'
    };
    const requestId = sanitizePtzRequestId(options?.requestId);
    if (requestId) {
      body.request_id = requestId;
    }
    return this.connectionService.send({
      action: 'ptz_move',
      body
    });
  }

  /** Detiene un movimiento PTZ continuo activo en la cámara indicada. */
  sendPtzStop(cameraId: string, requestId?: string): boolean {
    if (!cameraId) return false;
    const body: PtzStopBody = { camera_id: cameraId };
    const safeRequestId = sanitizePtzRequestId(requestId);
    if (safeRequestId) {
      body.request_id = safeRequestId;
    }
    return this.connectionService.send({
      action: 'ptz_stop',
      body
    });
  }

  /** Envía el comando PTZ para mover la cámara hacia un preset guardado. */
  sendPtzGotoPreset(cameraId: string, presetToken: string, requestId?: string): boolean {
    if (!cameraId || !presetToken) return false;
    const body: PtzGotoPresetBody = {
      camera_id: cameraId,
      preset_token: presetToken
    };
    const safeRequestId = sanitizePtzRequestId(requestId);
    if (safeRequestId) {
      body.request_id = safeRequestId;
    }
    return this.connectionService.send({
      action: 'ptz_goto_preset',
      body
    });
  }

  /**
   * Verifica reactivamente en O(1) si una cámara tiene actualmente transmisión WebRTC activa.
   */
  isWebRtcActive(cameraId: string): boolean {
    if (!cameraId) return false;
    return this.activeWebRtcStreams().has(cameraId);
  }
}
