import { Injectable, inject, signal, computed, Injector, afterNextRender } from '@angular/core';
import { Subject, Subscription, timer } from 'rxjs';
import { findAllSlotVideoElements } from '../utils/browser-media.util';
import { LoggerService } from '../../core/services/logger.service';
import { Router } from '@angular/router';
import { Camera } from '../domain/entities/camera.models';
import { WebRtcService, WebRtcDebugInfo } from './webrtc.service';
import { WebsocketService } from './websocket.service';
import { WebsocketConnectionService } from './websocket-connection.service';
import { IEventRepository } from '../domain/repositories/event.repository';
import { EventRecord, isExcludedEventAnalytic } from '../domain/entities/event.models';

export interface GridSlot {
  id: string;
  camera: Camera | null;
  col: number;
  row: number;
  spanX: number;
  spanY: number;
  isLocked?: boolean;
  isEmpty?: boolean;
}

export interface CanvasStateSnapshot {
  slots: GridSlot[];
  cols: number;
  rows: number;
}

/** Duración del pulso de evento del PiP: 2 latidos de 0.8 s (ms). */
const HEARTBEAT_PULSE_MS = 1600;

@Injectable({
  providedIn: 'root'
})
export class MonitoringStateService {
  private readonly injector = inject(Injector);
  private readonly logger = inject(LoggerService);
  private webRtcService = inject(WebRtcService);
  private websocketService = inject(WebsocketService);
  private wsConnectionService = inject(WebsocketConnectionService);
  private eventRepository = inject(IEventRepository);
  private router = inject(Router);

  // --- Grid & Canvas Signals (Persisten a través de rutas) ---
  readonly rows = signal<number>(1);
  readonly cols = signal<number>(1);
  readonly gridSlots = signal<GridSlot[]>([
    { id: 'slot-1-1', camera: null, col: 1, row: 1, spanX: 1, spanY: 1 }
  ]);

  readonly canvasPanX = signal<number>(0);
  readonly canvasPanY = signal<number>(0);
  readonly canvasZoom = signal<number>(1.0);
  readonly isCanvasPinned = signal<boolean>(false);
  readonly isSyncMode = signal<boolean>(true);
  readonly selectedCanvasSlotIds = signal<Set<string>>(new Set());

  // --- Viewport de Monitoreo Principal (para calcular proporciones) ---
  readonly monitoreoViewportSize = signal<{ width: number; height: number }>({ width: 1400, height: 800 });

  // --- Pan & Zoom dedicados para la ventana PiP (independientes de Monitoreo) ---
  readonly pipPanX = signal<number>(0);
  readonly pipPanY = signal<number>(0);
  readonly pipZoom = signal<number>(1.0);
  readonly hasPipUserInteracted = signal<boolean>(false);

  // Historial Undo / Redo
  readonly undoStack = signal<CanvasStateSnapshot[]>([]);
  readonly redoStack = signal<CanvasStateSnapshot[]>([]);

  // --- Estado de la Vista y Picture-in-Picture (PiP) ---
  readonly isMonitoringViewOpen = signal<boolean>(false);
  readonly isPipActive = signal<boolean>(false);
  readonly isPipMinimized = signal<boolean>(false);
  readonly isMonitoringPaused = signal<boolean>(false);
  readonly isPipInactivityPaused = signal<boolean>(false);

  // --- Alertas y Notificaciones de Eventos para Cámaras del Lienzo ---
  readonly isEventPulsing = signal<boolean>(false);
  readonly unseenEventsCount = signal<number>(0);
  readonly isLogsFeedPaused = signal<boolean>(false);
  private readonly _incomingCameraEvent = new Subject<EventRecord>();
  readonly incomingCameraEvent$ = this._incomingCameraEvent.asObservable();
  private pulseTimer: Subscription | null = null;
  private pulseRestartPending = false;

  constructor() {
    // Escuchar eventos en tiempo real recibidos por WebSocket
    this.wsConnectionService.messages$.subscribe(msg => {
      if (msg && msg.action === 'nuevo_evento') {
        const docId = msg.body?.doc_id || msg.doc_id;
        if (!docId) return;

        this.eventRepository.getById(docId).subscribe({
          next: (event) => {
            this.handleIncomingCameraEvent(event);
          },
          error: (err) => {
            this.logger.error('[MonitoringStateService] Error al obtener detalle del evento:', err);
          }
        });
      }
    });
  }

  private handleIncomingCameraEvent(event: EventRecord): void {
    if (!event || isExcludedEventAnalytic(event.analitica)) return;

    // Verificar si el evento pertenece a alguna cámara presente en la cuadrícula
    const activeSlots = this.gridSlots().filter(s => s.camera !== null);
    if (activeSlots.length === 0) return;

    const matches = activeSlots.some(s => {
      const cam = s.camera!;
      const matchId = !!(cam.id && event.idCamara && cam.id.toLowerCase() === event.idCamara.toLowerCase());
      const matchName = !!(cam.name && event.nombreCamara && cam.name.trim().toLowerCase() === event.nombreCamara.trim().toLowerCase());
      return matchId || matchName;
    });

    if (!matches) {
      // Evento de una cámara no asignada en el lienzo -> ignorar
      return;
    }

    event.timestampMs = event.timestampMs || new Date(event.timestamp).getTime();
    this.logger.debug(`[MonitoringStateService] Evento relevante recibido para ${event.nombreCamara}`);

    const nameLower = (event.nombreCamara || '').trim().toLowerCase();
    const idLower = (event.idCamara || '').trim().toLowerCase();

    if (!this.isMonitoringViewOpen() || !this.isLogsFeedPaused()) {
      // Actualizar mapa de últimos eventos y lista para instantáneas (sin duplicados por ID)
      this.latestEventsMap.update(map => ({
        ...map,
        ...(event.nombreCamara ? { [event.nombreCamara]: event } : {}),
        ...(event.idCamara ? { [event.idCamara]: event } : {}),
        ...(nameLower ? { [nameLower]: event } : {}),
        ...(idLower ? { [idLower]: event } : {})
      }));
      this.eventsList.update(list =>
        event.id && list.some(e => e.id === event.id) ? list : [event, ...list]
      );
    }

    this._incomingCameraEvent.next(event);

    // 1. Activar pulso de 2 latidos en el PiP (ventana o isla flotante)
    this.triggerHeartbeatPulse();

    // 2. Si el usuario NO está en la vista de monitoreo, incrementar contador de notificaciones
    if (!this.isMonitoringViewOpen()) {
      this.unseenEventsCount.update(count => count + 1);
    }
  }

  /**
   * Pulso de 2 latidos en el PiP. Se quita la clase y se vuelve a poner tras pintar, para que la animación se reinicie
   * aunque ya estuviera latiendo; varios eventos antes del siguiente render comparten un solo reinicio.
   */
  private triggerHeartbeatPulse(): void {
    this.pulseTimer?.unsubscribe();
    this.pulseTimer = null;
    this.isEventPulsing.set(false);
    if (this.pulseRestartPending) {
      return;
    }
    this.pulseRestartPending = true;
    afterNextRender(
      () => {
        this.pulseRestartPending = false;
        this.isEventPulsing.set(true);
        this.pulseTimer = timer(HEARTBEAT_PULSE_MS).subscribe(() => this.isEventPulsing.set(false));
      },
      { injector: this.injector }
    );
  }

  // Dimensiones y posición de la ventana flotante PiP
  readonly pipPosition = signal<{ x: number; y: number } | null>(null);
  readonly pipSize = signal<{ width: number; height: number }>({ width: 460, height: 320 });
  /** El usuario arrastró o redimensionó el PiP: se respeta su posición y deja de acomodarse al dock. */
  readonly isPipPositionUserSet = signal<boolean>(false);

  // WebRTC Connections, MediaStreams y Estados
  readonly activeWebRtcConnections = new Map<string, RTCPeerConnection>();
  readonly activeGridCamerasMap = new Map<string, { cameraId: string; hostFingerprint: string }>();
  readonly mediaStreamsMap = new Map<string, MediaStream>();
  private readonly activeStartAttempts = new Map<string, symbol>();
  readonly webRtcStates = signal<Record<string, 'connecting' | 'connected' | 'failed'>>({});
  readonly webRtcDebugInfo = signal<Record<string, WebRtcDebugInfo>>({});
  // Signal para registrar qué slots están reproduciendo video real con frames decodificados
  readonly livePlayingSlots = signal<Record<string, boolean>>({});

  // Eventos de cámaras y últimas capturas/snapshots
  readonly latestEventsMap = signal<Record<string, any>>({});
  readonly eventsList = signal<any[]>([]);

  getLatestEventForCamera(cameraName: string, cameraId?: string): any | null {
    if (!cameraName && !cameraId) return null;
    const map = this.latestEventsMap();
    const pickVisible = (evt: any | undefined) =>
      evt && !isExcludedEventAnalytic(evt.analitica) ? evt : null;

    if (cameraId && pickVisible(map[cameraId])) return map[cameraId];
    if (cameraName && pickVisible(map[cameraName])) return map[cameraName];

    const nameLower = (cameraName || '').trim().toLowerCase();
    const idLower = (cameraId || '').trim().toLowerCase();

    if (idLower && pickVisible(map[idLower])) return map[idLower];
    if (nameLower && pickVisible(map[nameLower])) return map[nameLower];

    return null;
  }

  // Computed signals
  readonly occupiedSlots = computed(() => this.gridSlots().filter(s => s.camera !== null));
  readonly monitoredCameraIds = computed<ReadonlySet<string>>(
    () => new Set(this.occupiedSlots().map(s => s.camera!.id))
  );
  readonly hasActiveCameras = computed(() => this.occupiedSlots().length > 0);
  readonly activeCameraCount = computed(() => this.occupiedSlots().length);

  /**
   * Visibilidad del PiP: Activo solo si NO estamos en la vista de monitoreo,
   * el PiP está habilitado y hay al menos una cámara en el lienzo.
   */
  readonly isPipVisible = computed(() => {
    return !this.isMonitoringViewOpen() && this.isPipActive() && this.hasActiveCameras();
  });

  /**
   * Sincroniza la vista proporcional de Monitoreo hacia el PiP
   */
  syncMonitoreoToPip(): void {
    if (this.hasPipUserInteracted()) {
      return;
    }
    const monW = Math.max(300, this.monitoreoViewportSize().width);
    const monH = Math.max(200, this.monitoreoViewportSize().height);
    const pipW = this.pipSize().width;
    const pipH = this.pipSize().height;

    const monZoom = Math.max(0.05, this.canvasZoom());
    const monPanX = this.canvasPanX();
    const monPanY = this.canvasPanY();

    const focalX = (monW / 2 - monPanX) / monZoom;
    const focalY = (monH / 2 - monPanY) / monZoom;

    const scaleRatio = Math.min(pipW / monW, pipH / monH);
    const newPipZoom = Math.max(0.05, Math.min(5.0, monZoom * scaleRatio));

    const newPipPanX = (pipW / 2) - focalX * newPipZoom;
    const newPipPanY = (pipH / 2) - focalY * newPipZoom;

    this.pipZoom.set(newPipZoom);
    this.pipPanX.set(newPipPanX);
    this.pipPanY.set(newPipPanY);
  }

  /**
   * Sincroniza la vista proporcional del PiP de vuelta a Monitoreo si el usuario interactuó en PiP
   */
  syncPipToMonitoreo(): void {
    if (!this.hasPipUserInteracted()) {
      return;
    }

    const monW = Math.max(300, this.monitoreoViewportSize().width);
    const monH = Math.max(200, this.monitoreoViewportSize().height);
    const pipW = this.pipSize().width;
    const pipH = this.pipSize().height;

    const pipZoom = Math.max(0.05, this.pipZoom());
    const pipPanX = this.pipPanX();
    const pipPanY = this.pipPanY();

    const focalX = (pipW / 2 - pipPanX) / pipZoom;
    const focalY = (pipH / 2 - pipPanY) / pipZoom;

    const scaleRatio = Math.max(monW / pipW, monH / pipH);
    const newMonZoom = Math.max(0.1, Math.min(5.0, pipZoom * scaleRatio));

    const newMonPanX = (monW / 2) - focalX * newMonZoom;
    const newMonPanY = (monH / 2) - focalY * newMonZoom;

    this.canvasZoom.set(newMonZoom);
    this.canvasPanX.set(newMonPanX);
    this.canvasPanY.set(newMonPanY);
    this.hasPipUserInteracted.set(false);
  }

  /**
   * Llamado cuando el usuario ingresa a la vista /dashboard/monitoreo
   */
  onEnterMonitoreo(): void {
    this.logger.debug('[MonitoringStateService] Ingresando a la vista de Monitoreo');
    this.isMonitoringViewOpen.set(true);
    this.isPipActive.set(false);
    this.isPipMinimized.set(false);
    this.unseenEventsCount.set(0); // El contador desaparece al entrar a Monitoreo

    // Sincronizar vista modificada desde PiP a Monitoreo solo si hubo interacción en PiP
    this.syncPipToMonitoreo();

    // Si estaba pausado por el PiP o por inactividad, reanudar automáticamente todo
    if (this.isMonitoringPaused() || this.isPipInactivityPaused()) {
      this.logger.debug('[MonitoringStateService] Reanudando transmisiones WebRTC al ingresar a Monitoreo');
      this.resumeAllStreams();
    }
  }

  /**
   * Llamado cuando el usuario sale de la vista /dashboard/monitoreo a cualquier otra
   */
  onLeaveMonitoreo(): void {
    this.logger.debug('[MonitoringStateService] Saliendo de la vista de Monitoreo');
    this.isMonitoringViewOpen.set(false);
    this.isLogsFeedPaused.set(false);
    this.unseenEventsCount.set(0); // Comienza a contar desde cero a partir de este momento

    if (this.hasActiveCameras()) {
      // Activar la ventana flotante Picture-in-Picture adaptando la vista proporcional
      this.logger.debug('[MonitoringStateService] Hay cámaras activas en el lienzo. Activando ventana flotante PiP');
      this.syncMonitoreoToPip();
      this.isPipActive.set(true);
    } else {
      // Si no hay cámaras, cerrar y limpiar todo
      this.closePip();
    }
  }

  /**
   * Inicia el stream WebRTC para un slot específico y asocia opcionalmente un videoElement
   */
  async startWebRtcStreamByKey(slot: GridSlot, connKey: string, videoEl?: HTMLVideoElement | null): Promise<void> {
    if (!slot.camera) return;

    if (this.activeWebRtcConnections.has(connKey)) {
      // Si ya existe la conexión pero se proporciona un nuevo elemento de video, adjuntar el stream existente solo si no está ya asignado
      if (videoEl && this.mediaStreamsMap.has(slot.id)) {
        const stream = this.mediaStreamsMap.get(slot.id);
        if (stream && videoEl.srcObject !== stream) {
          videoEl.srcObject = stream;
          videoEl.play().catch(err => this.logger.warn('[MonitoringStateService] Autoplay attach warning:', err));
        }
      }
      return;
    }

    if (this.activeStartAttempts.has(connKey)) {
      return;
    }

    const attemptToken = Symbol('webrtc-start');
    this.activeStartAttempts.set(connKey, attemptToken);

    try {
      this.webRtcStates.update(prev => ({ ...prev, [slot.id]: 'connecting' }));

      const pc = await this.webRtcService.startStream(
        slot.camera.id,
        videoEl || null,
        (stream) => {
          if (this.activeStartAttempts.get(connKey) !== attemptToken) return;
          this.mediaStreamsMap.set(slot.id, stream);
          this.attachStreamToSlotVideos(slot.id, stream);
        }
      );

      // Si el slot fue detenido, removido o reemplazado mientras negociaba WHEP, cerrar la conexión sobrante
      if (this.activeStartAttempts.get(connKey) !== attemptToken) {
        this.webRtcService.stopStream(pc);
        return;
      }

      this.activeWebRtcConnections.set(connKey, pc);
      this.webRtcStates.update(prev => ({ ...prev, [slot.id]: 'connected' }));

      if ((pc as any)._streamDebugInfo) {
        this.webRtcDebugInfo.update(prev => ({ ...prev, [slot.id]: (pc as any)._streamDebugInfo }));
      }

      // Si el stream ya fue capturado en _remoteStream
      const remoteStream = (pc as any)._remoteStream;
      if (remoteStream) {
        this.mediaStreamsMap.set(slot.id, remoteStream);
        this.attachStreamToSlotVideos(slot.id, remoteStream);
      }

      pc.oniceconnectionstatechange = () => {
        if (this.activeWebRtcConnections.get(connKey) !== pc) return;
        if (pc.iceConnectionState === 'failed') {
          this.handleSlotWebRtcFailure(slot.id, connKey, pc);
        } else if (pc.iceConnectionState === 'disconnected') {
          this.setSlotVideoPlaying(slot.id, false);
        } else if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          this.webRtcStates.update(prev => ({ ...prev, [slot.id]: 'connected' }));
        }
      };

      pc.onconnectionstatechange = () => {
        if (this.activeWebRtcConnections.get(connKey) !== pc) return;
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          this.handleSlotWebRtcFailure(slot.id, connKey, pc);
        }
      };
    } catch (error) {
      if (this.activeStartAttempts.get(connKey) !== attemptToken) {
        return;
      }
      this.activeStartAttempts.delete(connKey);
      this.logger.error(`[MonitoringStateService] Error al iniciar stream WebRTC para cámara ${slot.camera.id}:`, error);
      this.setSlotVideoPlaying(slot.id, false);
      this.webRtcStates.update(prev => ({ ...prev, [slot.id]: 'failed' }));
    }
  }

  private handleSlotWebRtcFailure(slotId: string, connKey: string, pc: RTCPeerConnection): void {
    this.activeStartAttempts.delete(connKey);
    if (this.activeWebRtcConnections.get(connKey) === pc) {
      this.activeWebRtcConnections.delete(connKey);
    }
    this.webRtcService.stopStream(pc);
    this.mediaStreamsMap.delete(slotId);
    this.setSlotVideoPlaying(slotId, false);
    findAllSlotVideoElements(slotId).forEach(video => {
      video.srcObject = null;
    });
    this.webRtcStates.update(prev => ({ ...prev, [slotId]: 'failed' }));
  }

  /**
   * Registra si el video de un slot está efectivamente reproduciendo frames en vivo
   */
  setSlotVideoPlaying(slotId: string, isPlaying: boolean): void {
    if (!slotId) return;
    this.livePlayingSlots.update(prev => {
      if (prev[slotId] === isPlaying) return prev;
      this.logger.debug(`%c[WebRTC Slot ${slotId}] Transición de video en vivo -> ${isPlaying ? '🟢 ACTIVO (Frames decodificados)' : '⏸️ INACTIVO / BUFFERING'}`, isPlaying ? 'color: #2ed573; font-weight: bold;' : 'color: #ffa502;');
      return { ...prev, [slotId]: isPlaying };
    });
  }

  /**
   * Consulta si un slot está reproduciendo video en vivo
   */
  isSlotVideoPlaying(slotId: string): boolean {
    return !!this.livePlayingSlots()[slotId];
  }

  /**
   * Determina si una conexión WebRTC está activa o conectada para un slot dado
   */
  isSlotWebRtcActive(slotId: string): boolean {
    if (!slotId) return false;
    const state = this.webRtcStates()[slotId];
    if (state === 'connected') return true;

    const stream = this.mediaStreamsMap.get(slotId);
    if (stream) {
      const activeVideoTracks = stream.getVideoTracks().filter(t => t.readyState === 'live' && t.enabled);
      if (activeVideoTracks.length > 0) return true;
    }

    return false;
  }

  /**
   * Detiene una conexión WebRTC por clave de conexión
   */
  stopWebRtcStreamByKey(connKey: string): void {
    this.activeStartAttempts.delete(connKey);

    const pc = this.activeWebRtcConnections.get(connKey);
    if (pc) {
      this.webRtcService.stopStream(pc);
      this.activeWebRtcConnections.delete(connKey);
    }

    const separatorIdx = connKey.lastIndexOf('_');
    const slotId = separatorIdx !== -1 ? connKey.slice(0, separatorIdx) : connKey;
    this.mediaStreamsMap.delete(slotId);
    this.setSlotVideoPlaying(slotId, false);

    findAllSlotVideoElements(slotId).forEach(video => {
      video.srcObject = null;
    });

    this.webRtcStates.update(prev => {
      const next = { ...prev };
      delete next[slotId];
      return next;
    });

    this.webRtcDebugInfo.update(prev => {
      const next = { ...prev };
      delete next[slotId];
      return next;
    });
  }

  /**
   * Adjunta un stream a todos los elementos de video del slot en el DOM
   */
  attachStreamToSlotVideos(slotId: string, stream?: MediaStream): void {
    const s = stream || this.mediaStreamsMap.get(slotId);
    if (!s) return;

    findAllSlotVideoElements(slotId).forEach(video => {
      if (video.srcObject !== s) {
        video.srcObject = s;
      }
      video.play().catch(err => this.logger.warn('[MonitoringStateService] Autoplay attach warning:', err));
    });
  }

  /**
   * Adjunta un stream existente al elemento de video indicado
   */
  attachStreamToVideo(slotId: string, videoEl: HTMLVideoElement): void {
    if (!videoEl) return;
    const stream = this.mediaStreamsMap.get(slotId);
    if (stream) {
      if (videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
      }
      videoEl.play().catch(err => this.logger.warn('[MonitoringStateService] Autoplay play warning:', err));
    }
  }

  /**
   * Pausa todas las transmisiones WebRTC (para ahorro de recursos y ancho de banda)
   * y minimiza la ventana a la Isla Dinámica flotante superior.
   * Conserva intactos los slots, orden, columnas, filas y pan/zoom.
   */
  pauseAllStreams(inactivity: boolean = false): void {
    this.logger.debug(`[MonitoringStateService] Pausando todas las transmisiones WebRTC (Inactividad: ${inactivity}) y minimizando PiP`);
    this.isMonitoringPaused.set(true);
    if (inactivity) {
      this.isPipInactivityPaused.set(true);
    }
    this.isPipMinimized.set(true);

    // 1. Emitir webrtc_stop por WebSocket para todas las cámaras del lienzo
    for (const [camId, info] of this.activeGridCamerasMap.entries()) {
      this.websocketService.sendWebRtcStop(info.cameraId, info.hostFingerprint);
    }

    // 2. Cerrar todas las peer connections activas
    for (const connKey of Array.from(this.activeWebRtcConnections.keys())) {
      this.stopWebRtcStreamByKey(connKey);
    }

    this.activeGridCamerasMap.clear();
  }

  /**
   * Reanuda las transmisiones WebRTC para todas las cámaras presentes en la cuadrícula
   * y expande la ventana flotante PiP saliendo de la Isla Dinámica.
   */
  resumeAllStreams(): void {
    this.logger.debug('[MonitoringStateService] Reanudando transmisiones WebRTC y expandiendo PiP...');
    this.isMonitoringPaused.set(false);
    this.isPipInactivityPaused.set(false);
    this.isPipMinimized.set(false);

    const currentSlots = this.gridSlots();
    const occupied = currentSlots.filter(s => s.camera !== null);

    // 1. Sincronizar WebSocket webrtc_start
    for (const slot of occupied) {
      if (slot.camera && slot.camera.id) {
        const camId = slot.camera.id;
        const hostFp = slot.camera.hostFingerprint || '';
        this.activeGridCamerasMap.set(camId, { cameraId: camId, hostFingerprint: hostFp });
        this.websocketService.sendWebRtcStart(camId, hostFp);
      }
    }

    // 2. Iniciar streams WebRTC
    occupied.forEach(s => {
      const connKey = `${s.id}_${s.camera!.id}`;
      this.startWebRtcStreamByKey(s, connKey);
    });
  }

  /**
   * Cierra completamente la ventana flotante PiP y la Isla Dinámica, desconecta las transmisiones
   * y restablece la configuración de cámaras y lienzo a su estado inicial.
   */
  closePip(): void {
    this.logger.debug('[MonitoringStateService] Cerrando ventana PiP / Isla Dinámica, finalizando streaming y reseteando configuración');
    this.isPipActive.set(false);
    this.isPipMinimized.set(false);
    this.isPipInactivityPaused.set(false);
    this.isMonitoringPaused.set(false);
    this.unseenEventsCount.set(0);
    // Al reabrirlo vuelve a ubicarse junto a la columna flotante
    this.isPipPositionUserSet.set(false);

    // 1. Emitir webrtc_stop por WebSocket para todas las cámaras activas
    for (const [camId, info] of this.activeGridCamerasMap.entries()) {
      this.websocketService.sendWebRtcStop(info.cameraId, info.hostFingerprint);
    }
    this.activeGridCamerasMap.clear();

    // 2. Cerrar todas las conexiones activas
    for (const connKey of Array.from(this.activeWebRtcConnections.keys())) {
      this.stopWebRtcStreamByKey(connKey);
    }

    // 3. Restablecer la cuadrícula y lienzo a su estado inicial limpio
    this.gridSlots.set([
      { id: 'slot-1-1', camera: null, col: 1, row: 1, spanX: 1, spanY: 1 }
    ]);
    this.rows.set(1);
    this.cols.set(1);
    this.canvasPanX.set(0);
    this.canvasPanY.set(0);
    this.canvasZoom.set(1.0);
    this.pipPanX.set(0);
    this.pipPanY.set(0);
    this.pipZoom.set(1.0);
    this.hasPipUserInteracted.set(false);
    this.selectedCanvasSlotIds.set(new Set());
    this.undoStack.set([]);
    this.redoStack.set([]);
  }

  /** Verifica si una cámara está actualmente asignada a la vista/PiP de monitoreo. */
  isCameraInMonitoring(cameraId: string): boolean {
    if (!cameraId) return false;
    return this.monitoredCameraIds().has(cameraId);
  }

  /** Agrega una cámara al monitoreo en vivo y abre el PiP en la esquina inferior derecha. */
  addCameraToMonitoring(camera: Camera): void {
    if (!camera?.id) return;

    const currentOccupied = this.occupiedSlots();
    const alreadyPresent = currentOccupied.some(s => s.camera?.id === camera.id);

    if (!alreadyPresent) {
      const existingIds = new Set(this.gridSlots().map(s => s.id));
      const slotId = !existingIds.has('slot-1-1') && currentOccupied.length === 0
        ? 'slot-1-1'
        : `slot-cam-${camera.id.slice(0, 8)}-${Date.now().toString(36)}`;

      const nextOccupied: GridSlot[] = [
        ...currentOccupied,
        { id: slotId, camera, col: 1, row: 1, spanX: 1, spanY: 1 }
      ];
      this.applyPackedMonitoringSlots(nextOccupied);

      if (this.isMonitoringPaused()) {
        this.resumeAllStreams();
      } else {
        const hostFp = camera.hostFingerprint || '';
        this.activeGridCamerasMap.set(camera.id, { cameraId: camera.id, hostFingerprint: hostFp });
        this.websocketService.sendWebRtcStart(camera.id, hostFp);
      }
    } else if (this.isMonitoringPaused()) {
      this.resumeAllStreams();
    }

    if (!this.isMonitoringViewOpen()) {
      this.isPipMinimized.set(false);
      this.isPipActive.set(true);
      this.hasPipUserInteracted.set(false);
      this.syncMonitoreoToPip();
    }
  }

  /** Quita una cámara del monitoreo en vivo y detiene su stream; cierra el PiP si era la última. */
  removeCameraFromMonitoring(cameraId: string): void {
    if (!cameraId) return;
    const currentOccupied = this.occupiedSlots();
    const targetSlot = currentOccupied.find(s => s.camera?.id === cameraId);
    if (!targetSlot?.camera) return;

    const remaining = currentOccupied.filter(s => s.camera?.id !== cameraId);
    if (remaining.length === 0) {
      this.closePip();
      return;
    }

    this.websocketService.sendWebRtcStop(cameraId, targetSlot.camera.hostFingerprint || '');
    this.activeGridCamerasMap.delete(cameraId);
    this.stopWebRtcStreamByKey(`${targetSlot.id}_${cameraId}`);

    this.applyPackedMonitoringSlots(remaining);
    if (!this.isMonitoringViewOpen()) {
      this.hasPipUserInteracted.set(false);
      this.syncMonitoreoToPip();
    }
  }

  /** Alterna una cámara dentro del monitoreo/PiP; devuelve `true` si quedó agregada o `false` si se quitó. */
  toggleCameraInMonitoring(camera: Camera): boolean {
    if (!camera?.id) return false;
    if (this.isCameraInMonitoring(camera.id)) {
      this.removeCameraFromMonitoring(camera.id);
      return false;
    }
    this.addCameraToMonitoring(camera);
    return true;
  }

  private applyPackedMonitoringSlots(occupied: GridSlot[]): void {
    const count = occupied.length;
    const colsCount = count <= 1 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : Math.ceil(Math.sqrt(count));
    const rowsCount = Math.max(1, Math.ceil(count / colsCount));

    const packed: GridSlot[] = occupied.map((slot, idx) => ({
      ...slot,
      col: (idx % colsCount) + 1,
      row: Math.floor(idx / colsCount) + 1,
      spanX: 1,
      spanY: 1
    }));

    this.cols.set(colsCount);
    this.rows.set(rowsCount);
    this.gridSlots.set(packed);
  }

  /**
   * Navega a la vista completa de Monitoreo
   */
  navigateToMonitoring(): void {
    this.router.navigate(['/dashboard/monitoreo']);
  }
}
