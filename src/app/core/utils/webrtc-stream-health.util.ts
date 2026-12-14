import {
  WEBRTC_ICE_DISCONNECTED_TIMEOUT_MS,
  WEBRTC_STALL_TIMEOUT_MS,
  WEBRTC_STATS_POLL_INTERVAL_MS
} from '../domain/entities/webrtc.models';

export type WebRtcStallReason =
  | 'ice_disconnected'
  | 'track_ended'
  | 'track_muted'
  | 'frames_stalled';

export interface WebRtcStreamHealthMonitorOptions {
  pc: RTCPeerConnection;
  stream?: MediaStream | null;
  shouldMonitorFrames: () => boolean;
  onFrameProgress: () => void;
  onStall: (reason: WebRtcStallReason) => void;
  pollIntervalMs?: number;
  stallTimeoutMs?: number;
  iceDisconnectedTimeoutMs?: number;
}

/**
 * Supervisa la salud real de un stream WebRTC activo combinando señales de transporte ICE,
 * ciclo de vida de `MediaStreamTrack` (`ended`/`mute`) y progreso real de decodificación (`getStats`).
 */
export class WebRtcStreamHealthMonitor {
  private readonly pc: RTCPeerConnection;
  private stream: MediaStream | null = null;
  private readonly shouldMonitorFrames: () => boolean;
  private readonly onFrameProgress: () => void;
  private readonly onStall: (reason: WebRtcStallReason) => void;
  private readonly pollIntervalMs: number;
  private readonly stallTimeoutMs: number;
  private readonly iceDisconnectedTimeoutMs: number;

  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private muteTimer: ReturnType<typeof setTimeout> | null = null;
  private iceTimer: ReturnType<typeof setTimeout> | null = null;
  private trackCleanups: Array<() => void> = [];

  private lastMetric: number | null = null;
  private lastProgressAt = Date.now();
  private isPollingStats = false;
  private stalled = false;
  private disposed = false;

  constructor(options: WebRtcStreamHealthMonitorOptions) {
    this.pc = options.pc;
    this.shouldMonitorFrames = options.shouldMonitorFrames;
    this.onFrameProgress = options.onFrameProgress;
    this.onStall = options.onStall;
    this.pollIntervalMs = options.pollIntervalMs ?? WEBRTC_STATS_POLL_INTERVAL_MS;
    this.stallTimeoutMs = options.stallTimeoutMs ?? WEBRTC_STALL_TIMEOUT_MS;
    this.iceDisconnectedTimeoutMs =
      options.iceDisconnectedTimeoutMs ?? WEBRTC_ICE_DISCONNECTED_TIMEOUT_MS;

    if (options.stream) {
      this.attachStream(options.stream);
    }

    if (typeof this.pc.getStats === 'function') {
      this.pollTimer = setInterval(() => {
        void this.pollStats();
      }, this.pollIntervalMs);
    }
  }

  /** Indica si la conexión y el track están activos y entregando frames sin stall. */
  isHealthy(): boolean {
    if (this.disposed || this.stalled) return false;

    const connState = this.pc.connectionState;
    if (connState === 'failed' || connState === 'closed' || connState === 'disconnected') {
      return false;
    }

    const iceState = this.pc.iceConnectionState;
    if (iceState === 'failed' || iceState === 'closed' || iceState === 'disconnected') {
      return false;
    }

    if (this.stream && typeof this.stream.getVideoTracks === 'function') {
      const tracks = this.stream.getVideoTracks();
      if (tracks.length > 0 && !tracks.some(t => t.readyState === 'live' && !t.muted)) {
        return false;
      }
    }

    return true;
  }

  /** Asocia los listeners de ciclo de vida a los tracks de vídeo del `MediaStream`. */
  attachStream(stream: MediaStream): void {
    if (this.disposed || !stream) return;
    if (this.stream === stream && this.trackCleanups.length > 0) return;

    this.detachTrackListeners();
    this.clearMuteTimer();
    this.stream = stream;

    if (typeof stream.getVideoTracks !== 'function') return;

    for (const track of stream.getVideoTracks()) {
      const onEnded = () => {
        if (this.disposed || this.stalled) return;
        this.triggerStall('track_ended');
      };

      const onMute = () => {
        if (this.disposed || this.stalled) return;
        this.startMuteGraceTimer();
      };

      const onUnmute = () => {
        if (this.disposed) return;
        this.clearMuteTimer();
        this.stalled = false;
        this.lastProgressAt = Date.now();
        this.onFrameProgress();
      };

      if (typeof track.addEventListener === 'function') {
        track.addEventListener('ended', onEnded);
        track.addEventListener('mute', onMute);
        track.addEventListener('unmute', onUnmute);
        this.trackCleanups.push(() => {
          track.removeEventListener('ended', onEnded);
          track.removeEventListener('mute', onMute);
          track.removeEventListener('unmute', onUnmute);
        });
      }

      if (track.readyState === 'ended') {
        onEnded();
        return;
      }
      if (track.muted) {
        onMute();
      }
    }
  }

  /** Inicia la ventana de gracia cuando ICE transiciona a `disconnected` (sin mirar `videoWidth`). */
  onIceDisconnected(): void {
    if (this.disposed || this.stalled) return;
    this.clearIceTimer();
    this.iceTimer = setTimeout(() => {
      this.iceTimer = null;
      if (this.disposed || this.stalled) return;
      if (this.pc.iceConnectionState === 'disconnected') {
        this.triggerStall('ice_disconnected');
      }
    }, this.iceDisconnectedTimeoutMs);
  }

  /** Cancela la ventana de gracia cuando ICE vuelve a `connected` o `completed`. */
  onIceConnected(): void {
    this.clearIceTimer();
    if (!this.disposed) {
      this.lastProgressAt = Date.now();
    }
  }

  /** Reinicia la referencia temporal de progreso (ej. al volver a primer plano la pestaña). */
  resetBaseline(): void {
    if (this.disposed) return;
    this.lastProgressAt = Date.now();
  }

  /** Libera todos los timers y listeners asociados al monitor. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.clearMuteTimer();
    this.clearIceTimer();
    this.detachTrackListeners();
    this.stream = null;
  }

  private async pollStats(): Promise<void> {
    if (
      this.disposed ||
      this.stalled ||
      this.isPollingStats ||
      typeof this.pc.getStats !== 'function' ||
      !this.shouldMonitorFrames()
    ) {
      return;
    }

    this.isPollingStats = true;
    try {
      const report = await this.pc.getStats();
      if (this.disposed || this.stalled || !report) return;

      const metric = this.extractVideoProgressMetric(report);
      if (metric === null) return;

      const now = Date.now();
      if (this.lastMetric === null) {
        this.lastMetric = metric;
        this.lastProgressAt = now;
        return;
      }

      if (metric > this.lastMetric) {
        this.lastMetric = metric;
        this.lastProgressAt = now;
        this.onFrameProgress();
      } else if (now - this.lastProgressAt >= this.stallTimeoutMs) {
        this.triggerStall('frames_stalled');
      }
    } catch {
      // Ignorar errores transitorios de getStats si el peer se está cerrando
    } finally {
      this.isPollingStats = false;
    }
  }

  private extractVideoProgressMetric(stats: RTCStatsReport): number | null {
    let bestMetric: number | null = null;
    stats.forEach((entry: any) => {
      if (entry?.type !== 'inbound-rtp') return;
      const mediaKind = entry.kind ?? entry.mediaType;
      if (mediaKind !== 'video') return;

      const value =
        typeof entry.framesDecoded === 'number'
          ? entry.framesDecoded
          : (typeof entry.bytesReceived === 'number' ? entry.bytesReceived : null);

      if (value !== null && (bestMetric === null || value > bestMetric)) {
        bestMetric = value;
      }
    });
    return bestMetric;
  }

  private startMuteGraceTimer(): void {
    if (this.muteTimer || this.disposed || this.stalled) return;
    this.muteTimer = setTimeout(() => {
      this.muteTimer = null;
      if (this.disposed || this.stalled) return;
      if (!this.shouldMonitorFrames()) {
        this.lastProgressAt = Date.now();
        return;
      }
      const tracks = this.stream?.getVideoTracks?.() ?? [];
      if (tracks.length === 0 || tracks.some(t => t.muted || t.readyState !== 'live')) {
        this.triggerStall('track_muted');
      }
    }, this.stallTimeoutMs);
  }

  private clearMuteTimer(): void {
    if (this.muteTimer) {
      clearTimeout(this.muteTimer);
      this.muteTimer = null;
    }
  }

  private clearIceTimer(): void {
    if (this.iceTimer) {
      clearTimeout(this.iceTimer);
      this.iceTimer = null;
    }
  }

  private detachTrackListeners(): void {
    for (const cleanup of this.trackCleanups) {
      cleanup();
    }
    this.trackCleanups = [];
  }

  private triggerStall(reason: WebRtcStallReason): void {
    if (this.disposed || this.stalled) return;
    this.stalled = true;
    this.clearMuteTimer();
    this.clearIceTimer();
    this.onStall(reason);
  }
}

