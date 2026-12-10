import { Injectable, inject } from '@angular/core';
import { EMPTY, Observable, Subscription, interval } from 'rxjs';
import { filter, map, switchMap, take, timeout } from 'rxjs/operators';
import { Camera } from '../domain/entities/camera.models';
import { WEBRTC_CLIENT_RESULT_TIMEOUT_MS, createWebRtcRequestId } from '../domain/entities/webrtc.models';
import { IEventRepository } from '../domain/repositories/event.repository';
import { captureVideoFrame, createOffscreenVideo } from '../utils/browser-media.util';
import { LoggerService } from './logger.service';
import { MediaFileService } from './media-file.service';
import { MonitoringStateService } from './monitoring-state.service';
import { WebRtcService } from './webrtc.service';
import { WebsocketService } from './websocket.service';

export { captureVideoFrame };

/** Espera de un fotograma en vivo: cada cuánto se comprueba y cuántas veces (≈ 18 s en total). */
const FRAME_POLL_MS = 300;
const FRAME_MAX_POLLS = 60;
/** Un dataURL más corto que esto es un fotograma vacío (negro) del decodificador recién arrancado. */
const MIN_FRAME_DATA_URL_LENGTH = 5000;

/**
 * Imagen de una cámara para los lienzos del drawer (analítica, zonas, reglas): un fotograma en vivo o, mientras
 * tanto, la captura de su último evento.
 */
@Injectable({
  providedIn: 'root'
})
export class CameraFrameCaptureService {
  private readonly websocket = inject(WebsocketService);
  private readonly webRtc = inject(WebRtcService);
  private readonly monitoring = inject(MonitoringStateService);
  private readonly eventRepository = inject(IEventRepository);
  private readonly mediaFiles = inject(MediaFileService);
  private readonly logger = inject(LoggerService);

  /**
   * Un fotograma en vivo de la cámara. Si el monitoreo ya la está mostrando se reutiliza ese stream; si no, se abre
   * una conexión propia que se cierra al obtener la imagen o al cancelar la suscripción. Emite una vez; completa sin
   * valor si no llega una imagen a tiempo.
   */
  captureLiveFrame(cameraId: string, hostFingerprint: string): Observable<string> {
    return new Observable<string>(subscriber => {
      const video = createOffscreenVideo();
      const monitoringStream = this.monitoringStreamFor(cameraId);
      const opensStream = !monitoringStream;
      const abortController = new AbortController();
      let peer: RTCPeerConnection | null = null;
      let released = false;
      let resultSub: Subscription | null = null;
      let pollingSub: Subscription | null = null;

      const startFramePolling = () => {
        if (released || pollingSub) return;
        pollingSub = interval(FRAME_POLL_MS)
          .pipe(
            take(FRAME_MAX_POLLS),
            map(() => captureVideoFrame(video)),
            filter((frame): frame is string => !!frame && frame.length > MIN_FRAME_DATA_URL_LENGTH),
            take(1)
          )
          .subscribe(subscriber);
      };

      if (monitoringStream) {
        video.srcObject = monitoringStream;
        video.play().catch(err => this.logger.warn('[CameraFrameCapture] play del stream de monitoreo', err));
        startFramePolling();
      } else {
        const requestId = createWebRtcRequestId('cap');
        const webrtcResult$ = this.websocket.webrtcResult$;

        if (webrtcResult$) {
          resultSub = webrtcResult$
            .pipe(
              filter(
                res =>
                  res.camera_id === cameraId &&
                  (res.request_id === null || res.request_id === requestId)
              ),
              take(1),
              timeout(WEBRTC_CLIENT_RESULT_TIMEOUT_MS)
            )
            .subscribe({
              next: res => {
                if (released) return;
                if (!res.ok) {
                  this.logger.warn(
                    `[CameraFrameCapture] webrtc_result rechazado (${res.codigo}) para ${cameraId}:`,
                    res.error
                  );
                  subscriber.complete();
                  return;
                }

                startFramePolling();
                this.webRtc
                  .startStream(cameraId, video, undefined, { signal: abortController.signal })
                  .then(pc => {
                    if (released) {
                      this.webRtc.stopStream(pc);
                    } else {
                      peer = pc;
                    }
                  })
                  .catch(err => {
                    if (err?.name !== 'AbortError') {
                      this.logger.warn('[CameraFrameCapture] no se pudo conectar el stream WebRTC', err);
                    }
                    if (!released) {
                      subscriber.complete();
                    }
                  });
              },
              error: err => {
                this.logger.warn('[CameraFrameCapture] timeout o error esperando webrtc_result', err);
                if (!released) {
                  subscriber.complete();
                }
              }
            });
        }

        if (opensStream) {
          this.websocket.sendWebRtcStart(cameraId, { requestId, incrementRef: true });
        }
      }

      return () => {
        released = true;
        abortController.abort();
        resultSub?.unsubscribe();
        pollingSub?.unsubscribe();
        this.webRtc.stopStream(peer);
        video.srcObject = null;
        video.remove();
        if (opensStream) {
          this.websocket.sendWebRtcStop(cameraId);
        }
      };
    });
  }

  /** URL de la captura del último evento de la cámara que tenga imagen; completa sin valor si no hay. */
  lastEventImage(camera: Pick<Camera, 'id' | 'name'>): Observable<string> {
    const camaras = [camera.name, camera.id].filter((v): v is string => !!v && v.trim().length > 0);
    if (camaras.length === 0) {
      return EMPTY;
    }
    return this.eventRepository
      .search({ search: '', camaras, analiticas: [], objetos: [], timestampDesde: null, timestampHasta: null }, 1, 10)
      .pipe(
        map(res => res.records.find(r => !!(r.imgMinioObjectName || r.urlImg))),
        switchMap(record => {
          const raw = record?.imgMinioObjectName || record?.urlImg;
          return raw ? this.mediaFiles.getFileUrl(raw) : EMPTY;
        }),
        filter((url): url is string => !!url),
        this.logger.recover('CameraFrameCaptureService.lastEventImage', EMPTY)
      );
  }

  /** Stream de la cámara que ya muestra el monitoreo (en su grilla), si lo hay. */
  private monitoringStreamFor(cameraId: string): MediaStream | null {
    const slot = this.monitoring.gridSlots().find(s => s.camera?.id === cameraId);
    return (slot && this.monitoring.mediaStreamsMap.get(slot.id)) || null;
  }
}
