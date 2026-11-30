import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import { Subscription, timer } from 'rxjs';
import { LoggerService } from './logger.service';
import { WebsocketConnectionService } from './websocket-connection.service';
import { WsMonitoringEventsHandler, WsExitRemover } from './ws-handlers/ws-monitoring-events.handler';
import { WsCamerasAnalyticsHandler } from './ws-handlers/ws-cameras-analytics.handler';
import { WsCatalogsHandler } from './ws-handlers/ws-catalogs.handler';
import { WsAdminHostsHandler } from './ws-handlers/ws-admin-hosts.handler';

/** Duración de la animación de salida de una tarjeta o fila (coincide con la transición CSS de baja). */
export const CRUD_EXIT_ANIMATION_MS = 450;

@Injectable({
  providedIn: 'root'
})
export class WebsocketService implements OnDestroy {
  private readonly logger = inject(LoggerService);
  private readonly connectionService = inject(WebsocketConnectionService);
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
  private readonly webRtcRefCounts = new Map<string, number>();

  // Registro global en tiempo real de cámaras con streaming WebRTC activo (Eficiencia O(1))
  readonly activeWebRtcStreams = signal<Set<string>>(new Set());

  private readonly exitRemover: WsExitRemover = (viewActive, markDeleting, remove) => {
    this.removeWithExitAnimation(viewActive, markDeleting, remove);
  };

  constructor() {
    // Suscribirse al flujo asíncrono de mensajes de conexión
    this.subscription = this.connectionService.messages$.subscribe(msg => {
      this.handleMessage(msg);
    });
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
    this.adminHostsHandler.destroy();
  }

  /**
   * Notifica por WebSocket el inicio de transmisión WebRTC para una cámara y registra su estado activo.
   * Usa contador de referencias para no duplicar envíos ni cortar streams compartidos.
   */
  sendWebRtcStart(cameraId: string, hostFingerprint: string): void {
    if (!cameraId) return;
    const nextCount = (this.webRtcRefCounts.get(cameraId) ?? 0) + 1;
    this.webRtcRefCounts.set(cameraId, nextCount);
    if (nextCount > 1) return;

    const current = new Set(this.activeWebRtcStreams());
    current.add(cameraId);
    this.activeWebRtcStreams.set(current);

    this.connectionService.send({
      action: 'webrtc_start',
      body: {
        camera_id: cameraId,
        fingerprint_host: hostFingerprint || ''
      }
    });
  }

  /**
   * Notifica por WebSocket la detención de transmisión WebRTC cuando el último consumidor libera la cámara.
   */
  sendWebRtcStop(cameraId: string, hostFingerprint: string): void {
    if (!cameraId) return;
    const currentCount = this.webRtcRefCounts.get(cameraId) ?? 0;
    if (currentCount > 1) {
      this.webRtcRefCounts.set(cameraId, currentCount - 1);
      return;
    }
    this.webRtcRefCounts.delete(cameraId);

    const current = new Set(this.activeWebRtcStreams());
    current.delete(cameraId);
    this.activeWebRtcStreams.set(current);

    this.connectionService.send({
      action: 'webrtc_stop',
      body: {
        camera_id: cameraId,
        fingerprint_host: hostFingerprint || ''
      }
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

  /**
   * Verifica reactivamente en O(1) si una cámara tiene actualmente transmisión WebRTC activa.
   */
  isWebRtcActive(cameraId: string): boolean {
    if (!cameraId) return false;
    return this.activeWebRtcStreams().has(cameraId);
  }
}
