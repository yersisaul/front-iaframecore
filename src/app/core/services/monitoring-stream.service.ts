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
   * Refresca el flujo WebRTC de una cámara específica: notifica al host por WebSocket
   * y reinicia la sesión WebRTC local (recupera también slots que quedaron en estado 'failed').
   */
  refreshCameraStream(slot: GridSlot, event?: MouseEvent): void {
    if (event) event.stopPropagation();
    if (!slot.camera?.id) return;

    const camId = slot.camera.id;
    const hostFp = slot.camera.hostFingerprint || '';
    const connKey = `${slot.id}_${camId}`;

    this.logger.debug(`[MonitoringStreamService] Refrescando flujo de cámara "${slot.camera.name}" (ID: ${camId}, Host: ${hostFp}). Emitiendo camera_stream_refresh...`);
    this.websocketService.sendCameraStreamRefresh(camId, hostFp);
    this.stopWebRtcStreamByKey(connKey);
    if (!this.monitoringStateService.isMonitoringPaused()) {
      void this.startWebRtcStreamByKey(slot, connKey);
    }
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
   * Sincroniza las conexiones WebRTC activas con los slots del lienzo. Se llama tras pintar la vista
   * (afterRenderEffect del monitoreo), así que los <video> de los slots ya existen.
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

    // 2. Iniciar conexiones para slots que no tengan conexión activa ni estén en proceso de conexión
    occupiedSlots.forEach(s => {
      const connKey = `${s.id}_${s.camera!.id}`;
      const currentWebRtcState = this.monitoringStateService.webRtcStates()[s.id];
      const hasActiveConn = this.monitoringStateService.activeWebRtcConnections.has(connKey);

      if (!hasActiveConn && currentWebRtcState !== 'connecting' && currentWebRtcState !== 'failed') {
        this.startWebRtcStreamByKey(s, connKey);
      }
    });
  }

  /**
   * Sincroniza eventos WebSocket (webrtc_start y webrtc_stop) con las cámaras de la cuadrícula
   */
  syncWebSocketCameras(slots: GridSlot[]): void {
    const nextGridCamerasMap = new Map<string, { cameraId: string; hostFingerprint: string }>();

    for (const slot of slots) {
      if (slot.camera && slot.camera.id) {
        nextGridCamerasMap.set(slot.camera.id, {
          cameraId: slot.camera.id,
          hostFingerprint: slot.camera.hostFingerprint || ''
        });
      }
    }

    // 1. Detectar cámaras eliminadas
    for (const [camId, info] of this.monitoringStateService.activeGridCamerasMap.entries()) {
      if (!nextGridCamerasMap.has(camId)) {
        this.logger.debug(`[MonitoringStreamService WebSocket] Cámara eliminada: ${camId}. Emitiendo webrtc_stop`);
        this.websocketService.sendWebRtcStop(info.cameraId, info.hostFingerprint);
      }
    }

    // 2. Detectar cámaras agregadas
    for (const [camId, info] of nextGridCamerasMap.entries()) {
      if (!this.monitoringStateService.activeGridCamerasMap.has(camId)) {
        this.logger.debug(`[MonitoringStreamService WebSocket] Nueva cámara agregada: ${camId}. Emitiendo webrtc_start`);
        this.websocketService.sendWebRtcStart(info.cameraId, info.hostFingerprint);
      }
    }

    // Actualizar mapa activo en el servicio singleton
    this.monitoringStateService.activeGridCamerasMap.clear();
    for (const [k, v] of nextGridCamerasMap.entries()) {
      this.monitoringStateService.activeGridCamerasMap.set(k, v);
    }
  }
}
