import { Injectable, inject } from '@angular/core';
import { LoggerService } from '../../core/services/logger.service';
import { HttpClient } from '@angular/common/http';
import { Observable, firstValueFrom } from 'rxjs';
import { AppEnvironment } from '../config/app-environment';

export interface StreamingResponse {
  server: string;
  camera_id: string;
  [key: string]: any;
}

export interface WebRtcDebugInfo {
  server: string;
  cleanServer: string;
  cameraId: string;
  whepUrl: string;
  timestamp: string;
}

@Injectable({
  providedIn: 'root'
})
export class WebRtcService {
  private readonly logger = inject(LoggerService);
  private http = inject(HttpClient);
  readonly debugInfoMap = new Map<string, WebRtcDebugInfo>();

  constructor() {
    if (AppEnvironment.debug && typeof window !== 'undefined') {
      (window as any).__webrtcDebug = {
        streams: this.debugInfoMap,
        getInfo: (cameraId?: string) => {
          if (cameraId) return this.debugInfoMap.get(cameraId);
          return Object.fromEntries(this.debugInfoMap.entries());
        },
        setOverrideServer: (serverUrl: string) => {
          (window as any).__webrtc_override_server = serverUrl;
          this.logger.debug(`%c[WebRTC Debug] Servidor sobreescrito para próximas peticiones: "${serverUrl}"`, 'color: #00d2ff; font-weight: bold;');
        },
        clearOverrideServer: () => {
          delete (window as any).__webrtc_override_server;
          this.logger.debug('%c[WebRTC Debug] Sobreescritura eliminada. Se usará el endpoint backend tal cual.', 'color: #2ed573; font-weight: bold;');
        }
      };
    }
  }

  requestStreaming(cameraId: string): Observable<StreamingResponse> {
    return this.http.post<StreamingResponse>(
      `${AppEnvironment.apiUrl}/frontend/webrtc/${cameraId}`,
      {}
    );
  }

  async startStream(
    cameraId: string,
    videoElement?: HTMLVideoElement | null,
    onStreamReceived?: (stream: MediaStream) => void,
    options?: { signal?: AbortSignal }
  ): Promise<RTCPeerConnection> {
    const signal = options?.signal;
    const assertNotAborted = () => {
      if (signal?.aborted) {
        throw new DOMException('Conexión WebRTC abortada', 'AbortError');
      }
    };

    assertNotAborted();
    const timestamp = new Date().toISOString();

    // 1. Obtener la información del streaming desde el backend
    const streamInfo = await firstValueFrom(this.requestStreaming(cameraId));
    assertNotAborted();
    if (!streamInfo || !streamInfo.server || !streamInfo.camera_id) {
      this.logger.error(`[WebRTC Frontend] No se pudo obtener la información de streaming para cámara ${cameraId}:`, streamInfo);
      throw new Error('No se pudo obtener la información de streaming de la cámara.');
    }

    // 2. Determinar el servidor base limpio (permitiendo override manual desde DevTools para pruebas)
    let rawServer = (streamInfo.server || '').trim();
    if (typeof window !== 'undefined' && (window as any).__webrtc_override_server) {
      rawServer = String((window as any).__webrtc_override_server).trim();
      this.logger.warn(`%c[WebRTC Debug Override] Usando servidor personalizado desde DevTools: "${rawServer}"`, 'color: #ffa502; font-weight: bold;');
    }

    // Asegurar esquema si el backend devuelve solo dominio o dominio:puerto (evita que el navegador lo trate como ruta relativa local)
    let serverBase = rawServer;
    if (!/^https?:\/\//i.test(serverBase)) {
      const defaultProtocol = (typeof window !== 'undefined' && window.location.protocol)
        ? `${window.location.protocol}//`
        : 'https://';
      serverBase = `${defaultProtocol}${serverBase}`;
    }
    serverBase = serverBase.replace(/\/+$/, '');

    // Construir la URL WHEP exacta
    const whepUrl = `${serverBase}/${streamInfo.camera_id}/whep`;

    this.logger.debug(`%c[WebRTC DEBUG] Conectando Cámara: ${cameraId}`, 'color: #00d2ff; font-weight: bold;');
    this.logger.debug('📡 1. Payload recibido del backend:', streamInfo);
    this.logger.debug('🌐 2. Servidor base procesado:', serverBase);
    this.logger.debug('🎯 3. URL exacta que consultará fetch():', whepUrl);

    // Guardar información en el mapa de depuración
    const debugEntry: WebRtcDebugInfo = {
      server: streamInfo.server,
      cleanServer: serverBase,
      cameraId: streamInfo.camera_id,
      whepUrl,
      timestamp
    };
    this.debugInfoMap.set(cameraId, debugEntry);

    // Asignar atributos al videoElement para inspección directa en el DOM (DevTools -> Elements)
    if (videoElement) {
      videoElement.setAttribute('data-webrtc-server', streamInfo.server);
      videoElement.setAttribute('data-webrtc-clean-server', serverBase);
      videoElement.setAttribute('data-webrtc-url', whepUrl);
      videoElement.setAttribute('data-camera-id', streamInfo.camera_id);
    }

    // 3. Crear RTCPeerConnection con STUN básico
    const pc = new RTCPeerConnection({
      iceServers: [
        {
          urls: 'stun:stun.l.google.com:19302'
        }
      ]
    });
    (pc as any)._streamDebugInfo = debugEntry;

    // Monitoreo de candidatos locales generados por el cliente
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.logger.debug(`[WebRTC Frontend Local Candidate] Tipo: %c${event.candidate.type}%c, Protocolo: ${event.candidate.protocol}, Host/IP: ${event.candidate.address || event.candidate.relatedAddress || 'local'}:${event.candidate.port}`, 'color: #ffa502; font-weight: bold;', 'color: inherit;');
      } else {
        this.logger.debug('[WebRTC Frontend] Recopilación de ICE candidates locales completada.');
      }
    };

    // Monitoreo de estados ICE y de Conexión
    pc.onicegatheringstatechange = () => {
      this.logger.debug(`[WebRTC Frontend ICE Gathering] State: %c${pc.iceGatheringState}`, 'color: #70a1ff; font-weight: bold;');
    };

    pc.oniceconnectionstatechange = () => {
      this.logger.debug(`[WebRTC Frontend ICE Connection] State: %c${pc.iceConnectionState}`, 'color: #eccc68; font-weight: bold;');
    };

    pc.onconnectionstatechange = () => {
      this.logger.debug(`[WebRTC Frontend PeerConnection] State: %c${pc.connectionState}`, 'color: #3742fa; font-weight: bold;');
    };

    // 4. Asignar el stream cuando se reciba el track
    pc.ontrack = (event) => {
      this.logger.debug(`%c[WebRTC Frontend ontrack] ¡Track de video recibido para cámara ${cameraId}!`, 'color: #2ed573; font-size: 1.1em; font-weight: bold;', {
        kind: event.track?.kind,
        id: event.track?.id,
        muted: event.track?.muted,
        readyState: event.track?.readyState,
        streamId: event.streams?.[0]?.id
      });

      if (event.streams && event.streams[0]) {
        const stream = event.streams[0];
        (pc as any)._remoteStream = stream;
        if (videoElement) {
          videoElement.srcObject = stream;
          videoElement.play().catch(err => {
            this.logger.warn('[WebRtcService] Autoplay warning on videoElement:', err);
          });
        }
        if (onStreamReceived) {
          onStreamReceived(stream);
        }
      }
    };

    let peerCreated = false;
    try {
      peerCreated = true;
      // 5. Agregar transceiver para recibir video
      pc.addTransceiver('video', { direction: 'recvonly' });

      // 6. Crear y establecer descripción local
      const offer = await pc.createOffer();
      assertNotAborted();
      await pc.setLocalDescription(offer);
      assertNotAborted();
      this.logger.debug(`[WebRTC Frontend Local SDP Offer creada] Type: ${offer.type}`);

      // 7. Esperar a que el ICE gathering esté completo de forma reactiva
      if (pc.iceGatheringState !== 'complete') {
        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            clearTimeout(timer);
            pc.removeEventListener('icegatheringstatechange', checkState);
            signal?.removeEventListener('abort', onAbort);
          };
          const onAbort = () => {
            cleanup();
            reject(new DOMException('Conexión WebRTC abortada', 'AbortError'));
          };
          const timer = setTimeout(() => {
            cleanup();
            resolve(); // Continuar tras timeout de 2.5s
          }, 2500);

          const checkState = () => {
            if (pc.iceGatheringState === 'complete') {
              cleanup();
              resolve();
            }
          };
          pc.addEventListener('icegatheringstatechange', checkState);
          signal?.addEventListener('abort', onAbort, { once: true });
        });
      }
      assertNotAborted();

      // 8. Enviar la Offer al endpoint WHEP de MediaMTX (ventana corta tras confirmación ok=true del host)
      const retryDelays = [0, 400, 1000];
      let response: Response | null = null;
      let lastError: any = null;

      for (let attempt = 0; attempt < retryDelays.length; attempt++) {
        assertNotAborted();
        const delay = retryDelays[attempt];
        if (delay > 0) {
          this.logger.debug(`%c[WebRTC WHEP MediaMTX] Esperando registro MediaMTX (cámara: ${cameraId}). Reintento en ${delay}ms (${attempt + 1}/${retryDelays.length})...`, 'color: #ffa502; font-weight: bold;');
          await this.delayWithAbort(delay, signal);
        }

        const attemptController = new AbortController();
        const timeoutTimer = setTimeout(() => attemptController.abort(), 10_000);
        const onExternalAbort = () => attemptController.abort();
        signal?.addEventListener('abort', onExternalAbort, { once: true });

        try {
          this.logger.debug(`%c[WebRTC WHEP MediaMTX] Enviando POST WHEP (Intento ${attempt + 1}/${retryDelays.length}) a: ${whepUrl}`, 'color: #ff6348; font-weight: bold;', {
            camera_id: streamInfo.camera_id,
            sdp_length: pc.localDescription?.sdp?.length
          });

          const res = await window.fetch(whepUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/sdp'
            },
            signal: attemptController.signal,
            body: pc.localDescription?.sdp || ''
          });

          if (res.status === 201 || res.ok) {
            response = res;
            break;
          } else {
            const statusText = res.statusText || '';
            lastError = new Error(`HTTP ${res.status} ${statusText}`);
            if (attempt === retryDelays.length - 1) {
              const errorMsg = await res.text().catch(() => statusText);
              this.logger.error(`[WebRTC Frontend] Error definitivo en WHEP POST (${whepUrl}): HTTP ${res.status} ${statusText} - ${errorMsg}`);
              throw new Error(`Error en el servidor de medios MediaMTX WHEP: ${statusText} (${errorMsg})`);
            }
          }
        } catch (err: any) {
          assertNotAborted();
          lastError = err;
          if (attempt === retryDelays.length - 1) {
            this.logger.error(`[WebRTC Frontend] Error definitivo al contactar WHEP (${whepUrl}):`, err);
            throw err;
          }
        } finally {
          clearTimeout(timeoutTimer);
          signal?.removeEventListener('abort', onExternalAbort);
        }
      }

      if (!response) {
        throw lastError || new Error('No se pudo establecer conexión WHEP con el servidor de medios.');
      }

      // Guardar URL de sesión WHEP si viene en la cabecera Location (para DELETE al cerrar)
      const locationHeader = response.headers.get('Location');
      if (locationHeader) {
        const sessionUrl = new URL(locationHeader, whepUrl).toString();
        (pc as any)._whepSessionUrl = sessionUrl;
        this.logger.debug(`[WebRTC WHEP MediaMTX] Sesión registrada: ${sessionUrl}`);
      }

      const answerSdp = await response.text();
      assertNotAborted();
      this.logger.debug(`%c[WebRTC Frontend] SDP Answer recibida de MediaMTX (HTTP ${response.status}, ${answerSdp.length} bytes). Aplicando setRemoteDescription...`, 'color: #2ed573; font-weight: bold;');

      // 9. Establecer descripción remota con la Answer recibida en formato SDP texto plano
      await pc.setRemoteDescription(new RTCSessionDescription({
        type: 'answer',
        sdp: answerSdp
      }));
      assertNotAborted();
      this.logger.debug(`%c[WebRTC Frontend] setRemoteDescription aplicado con éxito. Negociación SDP completada.`, 'color: #2ed573; font-weight: bold;');

      return pc;
    } catch (error) {
      if (peerCreated) {
        this.stopStream(pc);
      }
      throw error;
    }
  }

  private delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(new DOMException('Conexión WebRTC abortada', 'AbortError'));
    }
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('Conexión WebRTC abortada', 'AbortError'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /**
   * Cierra de forma limpia la conexión WebRTC y notifica a MediaMTX mediante HTTP DELETE
   * para liberar inmediatamente los recursos y puertos del servidor.
   */
  stopStream(pc: RTCPeerConnection | null | undefined): void {
    if (!pc) return;

    const sessionUrl = (pc as any)._whepSessionUrl;
    if (sessionUrl) {
      window.fetch(sessionUrl, { method: 'DELETE' }).catch(err => {
        this.logger.warn('[WebRtcService] Advertencia al cerrar sesión WHEP en MediaMTX:', err);
      });
      delete (pc as any)._whepSessionUrl;
    }

    try {
      pc.close();
    } catch (e) {
      this.logger.warn('[WebRtcService] Error al cerrar RTCPeerConnection:', e);
    }
  }
}
