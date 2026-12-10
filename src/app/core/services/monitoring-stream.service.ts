import { Injectable, inject, signal, Injector, afterNextRender } from '@angular/core';
import { timer } from 'rxjs';
import { captureVideoFrame, findSlotVideoElement, triggerBrowserDownload } from '../utils/browser-media.util';
import { LoggerService } from '../../core/services/logger.service';
import { MonitoringStateService, GridSlot } from './monitoring-state.service';
import { WebsocketService } from './websocket.service';

/** Duración del destello visual al tomar una captura (ms). */
const SNAPSHOT_FLASH_MS = 300;

@Injectable({
  providedIn: 'root'
})
export class MonitoringStreamService {
  private readonly logger = inject(LoggerService);
  private monitoringStateService = inject(MonitoringStateService);
  private websocketService = inject(WebsocketService);
  private readonly injector = inject(Injector);

  // Estados de feed individual
  readonly activeAiOverlays = signal<Record<string, boolean>>({});
  readonly activeRecStatuses = signal<Record<string, boolean>>({});
  readonly flashEffects = signal<Record<string, boolean>>({});

  /**
   * Refresca o reintenta el flujo WebRTC de una cámara específica esperando `webrtc_result` antes de conectar MediaMTX.
   */
  refreshCameraStream(slot: GridSlot, event?: MouseEvent): void {
    if (event) event.stopPropagation();
    if (!slot.camera?.id || this.monitoringStateService.isMonitoringPaused()) return;

    const camId = slot.camera.id;
    const hostFp = slot.camera.hostFingerprint || '';
    const isConnected = this.monitoringStateService.webRtcStates()[slot.id] === 'connected';

    if (isConnected) {
      this.logger.debug(`[MonitoringStreamService] Refrescando flujo activo de cámara "${slot.camera.name}" (ID: ${camId}).`);
      this.websocketService.sendCameraStreamRefresh(camId, hostFp);
    }
    this.monitoringStateService.retryCameraStream(slot);
  }

  /**
   * Alterna el overlay de IA para una cámara
   */
  toggleAiOverlay(cameraName: string): void {
    const active = !!this.activeAiOverlays()[cameraName];
    this.activeAiOverlays.update(prev => ({ ...prev, [cameraName]: !active }));
  }

  /**
   * Pausa o reanuda el feed individual de una cámara
   */
  toggleFeedPause(cameraName: string): boolean {
    const isPaused = this.isFeedPaused(cameraName);
    this.flashEffects.update(prev => ({ ...prev, [cameraName + '_paused']: !isPaused }));
    return !isPaused;
  }

  /**
   * Comprueba si el feed individual de una cámara está pausado
   */
  isFeedPaused(cameraName: string): boolean {
    return !!this.flashEffects()[cameraName + '_paused'];
  }

  /**
   * Alterna la grabación local simulada de una cámara
   */
  toggleRecording(cameraName: string): boolean {
    const active = !!this.activeRecStatuses()[cameraName];
    this.activeRecStatuses.update(prev => ({ ...prev, [cameraName]: !active }));
    return !active;
  }

  /**
   * Captura una instantánea (snapshot) de la cámara en vivo o en playback y dispara la descarga
   */
  takeSnapshot(
    slot: GridSlot,
    options?: {
      isPlayback?: boolean;
      playbackSnapshotUrl?: string;
      latestSnapshotUrl?: string;
      onSuccess?: (msg: string) => void;
    }
  ): void {
    if (!slot || !slot.camera) return;

    const cameraName = slot.camera.name || 'camara';

    // Efecto de destello visual de flash
    this.flashEffects.update(prev => ({ ...prev, [cameraName]: true }));
    timer(SNAPSHOT_FLASH_MS).subscribe(() => this.flashEffects.update(prev => ({ ...prev, [cameraName]: false })));

    const now = new Date();
    const pad = (n: number) => n.toString().padStart(2, '0');
    const timestampStr = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const downloadFileName = `captura_${cameraName.replace(/[^a-zA-Z0-9_-]/g, '_')}_${timestampStr}`;

    // Caso 1: Video WebRTC en tiempo real activo en el lienzo
    const videoEl = findSlotVideoElement(slot.id);
    const isVideoActive = videoEl &&
      this.monitoringStateService.webRtcStates()[slot.id] === 'connected' &&
      !options?.isPlayback &&
      videoEl.videoWidth > 0 &&
      videoEl.videoHeight > 0;

    if (isVideoActive) {
      try {
        const dataUrl = captureVideoFrame(videoEl, 'image/png');
        if (dataUrl) {
          triggerBrowserDownload(dataUrl, `${downloadFileName}.png`);

          if (options?.onSuccess) {
            options.onSuccess(`📸 Captura de vídeo en tiempo real guardada (${cameraName})`);
          }
          return;
        }
      } catch (err) {
        this.logger.error('[MonitoringStreamService] Error al capturar canvas de vídeo WebRTC:', err);
      }
    }

    // Caso 2: Imagen de Evento / Snapshot Histórico en Playback o fallback
    let imgUrl = options?.playbackSnapshotUrl || options?.latestSnapshotUrl || null;

    if (imgUrl) {
      this.downloadImageFromUrl(imgUrl, `${downloadFileName}.jpg`);
      if (options?.onSuccess) {
        options.onSuccess(`📸 Fotograma de evento descargado (${cameraName})`);
      }
    } else {
      if (options?.onSuccess) {
        options.onSuccess(`📸 Captura de pantalla de ${cameraName} guardada`);
      }
    }
  }

  /**
   * Descarga un archivo de imagen por URL o DataURI
   */
  downloadImageFromUrl(url: string, fileName: string): void {
    if (url.startsWith('data:')) {
      triggerBrowserDownload(url, fileName);
      return;
    }

    fetch(url)
      .then(response => response.blob())
      .then(blob => {
        const blobUrl = URL.createObjectURL(blob);
        triggerBrowserDownload(blobUrl, fileName);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      })
      .catch(err => {
        this.logger.error('[MonitoringStreamService] Error al descargar la imagen:', err);
        triggerBrowserDownload(url, fileName, true);
      });
  }

  /**
   * Inicia el stream WebRTC para un slot específico buscando el video element en el DOM. Si aún no está pintado, se
   * reintenta una vez tras el siguiente render; si sigue sin estar, lo arranca el componente que lo pinte
   * (attachAllLiveVideos del lienzo o del PiP).
   */
  async startWebRtcStreamByKey(slot: GridSlot, connKey: string, retryAfterRender = true): Promise<void> {
    if (!slot.camera || this.monitoringStateService.isMonitoringPaused()) return;

    const videoEl = findSlotVideoElement(slot.id);

    if (!videoEl) {
      if (retryAfterRender) {
        afterNextRender(
          () => {
            const currentSlots = this.monitoringStateService.gridSlots();
            const exists = currentSlots.some(s => s.id === slot.id && s.camera?.id === slot.camera?.id);
            if (exists && !this.monitoringStateService.activeWebRtcConnections.has(connKey)) {
              this.startWebRtcStreamByKey(slot, connKey, false);
            }
          },
          { injector: this.injector }
        );
      }
      return;
    }

    await this.monitoringStateService.startWebRtcStreamByKey(slot, connKey, videoEl);
  }

  /**
   * Detiene el stream WebRTC por clave de conexión
   */
  stopWebRtcStreamByKey(connKey: string): void {
    this.monitoringStateService.stopWebRtcStreamByKey(connKey);
  }

  /**
   * Sincroniza las conexiones WebRTC activas con los slots del lienzo: detiene los que salieron del lienzo
   * y re-adjunta `MediaStream` ya confirmados a sus elementos `<video>`. No inicia MediaMTX sin `webrtc_result`.
   */
  syncWebRtcConnections(
    slots: GridSlot[],
    isDragging: boolean,
    isResizing: boolean
  ): void {
    if (isDragging || isResizing || this.monitoringStateService.isMonitoringPaused()) {
      return;
    }

    const occupiedSlots = slots.filter(s => s.camera !== null);
    const activeKeys = new Set(occupiedSlots.map(s => `${s.id}_${s.camera!.id}`));

    // 1. Detener conexiones de slots que ya no existen o cambiaron de cámara
    for (const connKey of Array.from(this.monitoringStateService.activeWebRtcConnections.keys())) {
      if (!activeKeys.has(connKey)) {
        this.stopWebRtcStreamByKey(connKey);
      }
    }

    // 2. Re-adjuntar streams ya conectados si cambió el nodo <video> en el DOM
    occupiedSlots.forEach(s => {
      if (this.monitoringStateService.mediaStreamsMap.has(s.id)) {
        this.monitoringStateService.attachStreamToSlotVideos(s.id);
      }
    });
  }

  /**
   * Sincroniza el ciclo WebSocket (`webrtc_start` / `webrtc_stop`) cuando cambian las cámaras de la cuadrícula.
   */
  syncWebSocketCameras(slots: GridSlot[]): void {
    const occupied = slots.filter((s): s is GridSlot & { camera: NonNullable<GridSlot['camera']> } => !!s.camera?.id);
    const nextGridCamerasMap = new Map<string, { cameraId: string; hostFingerprint: string }>();

    for (const slot of occupied) {
      nextGridCamerasMap.set(slot.camera.id, {
        cameraId: slot.camera.id,
        hostFingerprint: slot.camera.hostFingerprint || ''
      });
    }

    // 1. Detectar cámaras eliminadas
    for (const [camId, info] of Array.from(this.monitoringStateService.activeGridCamerasMap.entries())) {
      if (!nextGridCamerasMap.has(camId)) {
        this.logger.debug(`[MonitoringStreamService WebSocket] Cámara eliminada: ${camId}. Emitiendo webrtc_stop`);
        this.monitoringStateService.clearPendingRequestsForCamera(camId);
        this.websocketService.sendWebRtcStop(info.cameraId);
        this.monitoringStateService.activeGridCamerasMap.delete(camId);
        for (const connKey of Array.from(this.monitoringStateService.activeWebRtcConnections.keys())) {
          if (connKey.endsWith(`_${camId}`)) {
            this.stopWebRtcStreamByKey(connKey);
          }
        }
      }
    }

    if (this.monitoringStateService.isMonitoringPaused()) {
      return;
    }

    // 2. Detectar cámaras agregadas (y slots nuevos sin estado aún)
    for (const camId of nextGridCamerasMap.keys()) {
      const wasTracked = this.monitoringStateService.activeGridCamerasMap.has(camId);
      const matchingSlots = occupied.filter(s => s.camera.id === camId);

      if (!wasTracked) {
        this.logger.debug(`[MonitoringStreamService WebSocket] Nueva cámara agregada: ${camId}. Solicitando webrtc_start...`);
        matchingSlots.forEach((slot, idx) => {
          this.monitoringStateService.requestSlotStream(slot, { incrementRef: idx === 0 });
        });
      } else {
        matchingSlots.forEach(slot => {
          const state = this.monitoringStateService.webRtcStates()[slot.id];
          const connKey = `${slot.id}_${camId}`;
          if (!state && !this.monitoringStateService.activeWebRtcConnections.has(connKey)) {
            this.monitoringStateService.requestSlotStream(slot, { incrementRef: false });
          }
        });
      }
    }
  }
}
