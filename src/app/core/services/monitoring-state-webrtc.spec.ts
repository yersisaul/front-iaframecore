import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Camera } from '../domain/entities/camera.models';
import {
  WEBRTC_CLIENT_RESULT_TIMEOUT_MS,
  WEBRTC_FIRST_FRAME_TIMEOUT_MS,
  WEBRTC_ICE_DISCONNECTED_TIMEOUT_MS,
  WEBRTC_MAX_AUTO_RECOVERY_ATTEMPTS,
  WEBRTC_STALL_TIMEOUT_MS,
  WEBRTC_STATS_POLL_INTERVAL_MS,
  WebRtcResyncEvent,
  WebRtcResultBody
} from '../domain/entities/webrtc.models';
import { IEventRepository } from '../domain/repositories/event.repository';
import { CameraService } from './camera.service';
import { GridSlot, MonitoringStateService } from './monitoring-state.service';
import { MonitoringStreamService } from './monitoring-stream.service';
import { WebRtcService } from './webrtc.service';
import { WebsocketConnectionService } from './websocket-connection.service';
import { WebsocketService } from './websocket.service';

describe('MonitoringStateService — Orquestación FR-RTC-013 (webrtc_result)', () => {
  let stateService: MonitoringStateService;
  let streamService: MonitoringStreamService;
  let webRtcSpy: { startStream: ReturnType<typeof vi.fn>; stopStream: ReturnType<typeof vi.fn> };
  let webrtcResult$: Subject<WebRtcResultBody>;
  let webRtcResync$: Subject<WebRtcResyncEvent>;
  let wsMessages$: Subject<any>;
  let camerasSignal: WritableSignal<Camera[]>;
  let websocketSpy: {
    sendCameraStreamRefresh: ReturnType<typeof vi.fn>;
    sendWebRtcStart: ReturnType<typeof vi.fn>;
    sendWebRtcStop: ReturnType<typeof vi.fn>;
    webrtcResult$: Subject<WebRtcResultBody>;
    webRtcResync$: Subject<WebRtcResyncEvent>;
  };

  const makeCamera = (id = 'cam-1', hostFingerprint = 'HOST-1', status: Camera['status'] = 'active'): Camera => ({
    id,
    name: `Cámara ${id}`,
    hostFingerprint,
    status,
    streamType: 'rtsp',
    decoder: 'cpu',
    location: { lat: 0, lon: 0 },
    createdAt: null
  });

  const makeSlot = (slotId = 'slot-1-1', camera = makeCamera()): GridSlot => ({
    id: slotId,
    camera,
    col: 1,
    row: 1,
    spanX: 1,
    spanY: 1
  });

  const fakePc = () =>
    ({
      oniceconnectionstatechange: null,
      onconnectionstatechange: null,
      iceConnectionState: 'connected',
      connectionState: 'connected'
    }) as unknown as RTCPeerConnection;

  beforeEach(() => {
    vi.useFakeTimers();
    webrtcResult$ = new Subject<WebRtcResultBody>();
    webRtcResync$ = new Subject<WebRtcResyncEvent>();
    wsMessages$ = new Subject<any>();

    webRtcSpy = {
      startStream: vi.fn().mockResolvedValue(fakePc()),
      stopStream: vi.fn()
    };

    websocketSpy = {
      sendCameraStreamRefresh: vi.fn(),
      sendWebRtcStart: vi.fn((_camId: string, opts?: { requestId?: string }) => opts?.requestId || 'rtc-1'),
      sendWebRtcStop: vi.fn(),
      webrtcResult$,
      webRtcResync$
    };

    camerasSignal = signal<Camera[]>([]);

    TestBed.configureTestingModule({
      providers: [
        MonitoringStateService,
        MonitoringStreamService,
        { provide: WebRtcService, useValue: webRtcSpy },
        { provide: WebsocketService, useValue: websocketSpy },
        { provide: WebsocketConnectionService, useValue: { messages$: wsMessages$ } },
        { provide: IEventRepository, useValue: { getById: vi.fn() } },
        { provide: CameraService, useValue: { cameras: camerasSignal } }
      ]
    });

    stateService = TestBed.inject(MonitoringStateService);
    streamService = TestBed.inject(MonitoringStreamService);
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('requestSlotStream envía webrtc_start con request_id y NO llama a MediaMTX hasta recibir webrtc_result ok=true', async () => {
    const slot = makeSlot();
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);

    expect(websocketSpy.sendWebRtcStart).toHaveBeenCalledTimes(1);
    const requestId = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;
    expect(stateService.webRtcStates()[slot.id]).toBe('connecting');
    expect(webRtcSpy.startStream).not.toHaveBeenCalled();

    webrtcResult$.next({
      camera_id: 'cam-1',
      request_id: requestId,
      ok: true,
      codigo: 'conectado'
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(webRtcSpy.startStream).toHaveBeenCalledTimes(1);
    expect(stateService.webRtcStates()[slot.id]).toBe('connected');
    expect(stateService.webRtcErrors()[slot.id]).toBeUndefined();
  });

  it('tiempo_agotado marca failed, guarda error con retryable=true y no llama a MediaMTX ni reintenta en bucle', () => {
    const slot = makeSlot();
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    const requestId = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;

    webrtcResult$.next({
      camera_id: 'cam-1',
      request_id: requestId,
      ok: false,
      codigo: 'tiempo_agotado',
      error: 'FFmpeg tardó demasiado en publicar SRT'
    });

    expect(webRtcSpy.startStream).not.toHaveBeenCalled();
    expect(stateService.webRtcStates()[slot.id]).toBe('failed');
    expect(stateService.webRtcErrors()[slot.id]).toMatchObject({
      code: 'tiempo_agotado',
      message: 'FFmpeg tardó demasiado en publicar SRT',
      retryable: true,
      awaitsHostReconnect: false
    });

    vi.advanceTimersByTime(60_000);
    expect(websocketSpy.sendWebRtcStart).toHaveBeenCalledTimes(1);
  });

  it('srt_desactivado marca failed con retryable=false', () => {
    const slot = makeSlot();
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    const requestId = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;

    webrtcResult$.next({
      camera_id: 'cam-1',
      request_id: requestId,
      ok: false,
      codigo: 'srt_desactivado',
      error: 'SRT apagado en este host'
    });

    expect(webRtcSpy.startStream).not.toHaveBeenCalled();
    expect(stateService.webRtcStates()[slot.id]).toBe('failed');
    expect(stateService.webRtcErrors()[slot.id]).toMatchObject({
      code: 'srt_desactivado',
      message: 'SRT apagado en este host',
      retryable: false
    });
  });

  it('ignora webrtc_result de otra cámara o de un request_id antiguo/ajeno', () => {
    const slot = makeSlot();
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    const activeRequestId = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;

    webrtcResult$.next({
      camera_id: 'otra-camara',
      request_id: activeRequestId,
      ok: false,
      codigo: 'sin_permiso'
    });
    webrtcResult$.next({
      camera_id: 'cam-1',
      request_id: 'req-viejo-de-otra-pestana',
      ok: false,
      codigo: 'tiempo_agotado'
    });

    expect(stateService.webRtcStates()[slot.id]).toBe('connecting');
    expect(stateService.webRtcErrors()[slot.id]).toBeUndefined();
    expect(webRtcSpy.startStream).not.toHaveBeenCalled();
  });

  it('reconecta automáticamente al llegar webrtc_result con request_id=null y ok=true (FR-RTC-011) tras host_desconectado', async () => {
    const slot = makeSlot();
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    const requestId = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;

    webrtcResult$.next({
      camera_id: 'cam-1',
      request_id: requestId,
      ok: false,
      codigo: 'host_desconectado',
      error: 'El host de la cámara no está conectado'
    });

    expect(stateService.webRtcStates()[slot.id]).toBe('failed');
    expect(stateService.webRtcErrors()[slot.id].awaitsHostReconnect).toBe(true);
    expect(stateService.webRtcErrors()[slot.id].retryable).toBe(true);

    // Push FR-RTC-011 del backend al volver el host
    webrtcResult$.next({
      camera_id: 'cam-1',
      request_id: null,
      ok: true,
      codigo: 'conectado'
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(webRtcSpy.startStream).toHaveBeenCalledTimes(1);
    expect(stateService.webRtcStates()[slot.id]).toBe('connected');
    expect(stateService.webRtcErrors()[slot.id]).toBeUndefined();
  });

  it('reintenta automáticamente slots en host_desconectado cuando llega evento host_connected del mismo nodo', () => {
    const slot = makeSlot('slot-1-1', makeCamera('cam-1', 'HOST-A'));
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    const requestId = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;

    webrtcResult$.next({
      camera_id: 'cam-1',
      request_id: requestId,
      ok: false,
      codigo: 'host_desconectado'
    });
    expect(stateService.webRtcStates()[slot.id]).toBe('failed');

    // Otro host no dispara el reintento
    wsMessages$.next({ action: 'host_connected', body: { fingerprint: 'HOST-OTRO' } });
    expect(websocketSpy.sendWebRtcStart).toHaveBeenCalledTimes(1);

    // El host de la cámara sí vuelve en línea -> dispara retryCameraStream
    wsMessages$.next({ action: 'host_connected', body: { fingerprint: 'HOST-A' } });
    expect(websocketSpy.sendWebRtcStart).toHaveBeenCalledTimes(2);
    expect(websocketSpy.sendWebRtcStart).toHaveBeenLastCalledWith(
      'cam-1',
      expect.objectContaining({ incrementRef: false })
    );
    expect(stateService.webRtcStates()[slot.id]).toBe('connecting');
  });

  it('retryCameraStream limpia el error, vuelve a connecting y envía webrtc_start con incrementRef=false', async () => {
    const slot = makeSlot();
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    const req1 = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;

    webrtcResult$.next({
      camera_id: 'cam-1',
      request_id: req1,
      ok: false,
      codigo: 'sin_respuesta_host'
    });
    expect(stateService.webRtcStates()[slot.id]).toBe('failed');

    stateService.retryCameraStream(slot);

    expect(websocketSpy.sendWebRtcStart).toHaveBeenCalledTimes(2);
    const req2 = websocketSpy.sendWebRtcStart.mock.calls[1][1].requestId;
    expect(req2).not.toBe(req1);
    expect(websocketSpy.sendWebRtcStart.mock.calls[1][1].incrementRef).toBe(false);
    expect(stateService.webRtcStates()[slot.id]).toBe('connecting');
    expect(stateService.webRtcErrors()[slot.id]).toBeUndefined();

    // Si tarda en responder y llega el resultado positivo del req2 -> conecta
    webrtcResult$.next({
      camera_id: 'cam-1',
      request_id: req2,
      ok: true,
      codigo: 'conectado'
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(webRtcSpy.startStream).toHaveBeenCalledTimes(1);
    expect(stateService.webRtcStates()[slot.id]).toBe('connected');
  });

  it('marca failed con sin_respuesta_host si vence el timeout defensivo de 35 s sin recibir webrtc_result', () => {
    const slot = makeSlot();
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    expect(stateService.webRtcStates()[slot.id]).toBe('connecting');

    vi.advanceTimersByTime(WEBRTC_CLIENT_RESULT_TIMEOUT_MS);

    expect(stateService.webRtcStates()[slot.id]).toBe('failed');
    expect(stateService.webRtcErrors()[slot.id]).toMatchObject({
      code: 'sin_respuesta_host',
      retryable: true
    });
    expect(webRtcSpy.startStream).not.toHaveBeenCalled();
  });

  it('syncWebRtcConnections no arranca MediaMTX a ciegas si el slot aún no recibió webrtc_result ok=true', () => {
    const slot = makeSlot();
    stateService.gridSlots.set([slot]);

    streamService.syncWebRtcConnections([slot], false, false);

    expect(webRtcSpy.startStream).not.toHaveBeenCalled();
    expect(websocketSpy.sendWebRtcStart).not.toHaveBeenCalled();
  });

  it('watchdog tras ok=true cierra la conexión y muestra camara_recuperando si no llegan fotogramas en 12 s para cámara recovering', async () => {
    const pc = fakePc();
    webRtcSpy.startStream.mockResolvedValue(pc);
    const cam = makeCamera('cam-1', 'HOST-1', 'recovering');
    camerasSignal.set([cam]);
    const slot = makeSlot('slot-1-1', cam);
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    const reqId = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;
    webrtcResult$.next({ camera_id: 'cam-1', request_id: reqId, ok: true, codigo: 'conectado' });
    await Promise.resolve();
    await Promise.resolve();

    expect(stateService.webRtcStates()[slot.id]).toBe('connected');

    vi.advanceTimersByTime(WEBRTC_FIRST_FRAME_TIMEOUT_MS);

    expect(webRtcSpy.stopStream).toHaveBeenCalledWith(pc);
    expect(stateService.webRtcStates()[slot.id]).toBe('failed');
    expect(stateService.webRtcErrors()[slot.id]).toMatchObject({
      code: 'camara_recuperando',
      title: 'Recuperando señal',
      retryable: true
    });
  });

  it('watchdog tras ok=true muestra sin_fotogramas si la cámara está active pero no emite frames en 12 s', async () => {
    const pc = fakePc();
    webRtcSpy.startStream.mockResolvedValue(pc);
    const cam = makeCamera('cam-1', 'HOST-1', 'active');
    camerasSignal.set([cam]);
    const slot = makeSlot('slot-1-1', cam);
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    const reqId = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;
    webrtcResult$.next({ camera_id: 'cam-1', request_id: reqId, ok: true, codigo: 'conectado' });
    await Promise.resolve();
    await Promise.resolve();

    vi.advanceTimersByTime(WEBRTC_FIRST_FRAME_TIMEOUT_MS);

    expect(stateService.webRtcStates()[slot.id]).toBe('failed');
    expect(stateService.webRtcErrors()[slot.id]).toMatchObject({
      code: 'sin_fotogramas',
      title: 'Sin señal de vídeo',
      retryable: true
    });
  });

  it('si llegan fotogramas reales antes de 12 s cancela el watchdog y permanece connected', async () => {
    const pc = fakePc();
    webRtcSpy.startStream.mockResolvedValue(pc);
    const cam = makeCamera('cam-1', 'HOST-1', 'recovering');
    camerasSignal.set([cam]);
    const slot = makeSlot('slot-1-1', cam);
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    const reqId = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;
    webrtcResult$.next({ camera_id: 'cam-1', request_id: reqId, ok: true, codigo: 'conectado' });
    await Promise.resolve();
    await Promise.resolve();

    vi.advanceTimersByTime(3_000);
    stateService.setSlotVideoPlaying(slot.id, true);

    vi.advanceTimersByTime(WEBRTC_FIRST_FRAME_TIMEOUT_MS);

    expect(webRtcSpy.stopStream).not.toHaveBeenCalled();
    expect(stateService.webRtcStates()[slot.id]).toBe('connected');
    expect(stateService.webRtcErrors()[slot.id]).toBeUndefined();
  });

  it('si ICE pasa a disconnected y no se recupera en 8 s marca failed con retryable=true', async () => {
    const pc = fakePc() as any;
    webRtcSpy.startStream.mockResolvedValue(pc);
    const cam = makeCamera('cam-1', 'HOST-1', 'active');
    camerasSignal.set([cam]);
    const slot = makeSlot('slot-1-1', cam);
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    const reqId = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;
    webrtcResult$.next({ camera_id: 'cam-1', request_id: reqId, ok: true, codigo: 'conectado' });
    await Promise.resolve();
    await Promise.resolve();

    stateService.setSlotVideoPlaying(slot.id, true);
    pc.iceConnectionState = 'disconnected';
    pc.oniceconnectionstatechange();

    vi.advanceTimersByTime(WEBRTC_ICE_DISCONNECTED_TIMEOUT_MS);

    expect(webRtcSpy.stopStream).toHaveBeenCalledWith(pc);
    expect(stateService.webRtcStates()[slot.id]).toBe('failed');
    expect(stateService.webRtcErrors()[slot.id]).toMatchObject({
      code: 'sin_fotogramas',
      retryable: true
    });
  });

  it('ICE disconnected no se auto-cancela aunque el <video> conserve videoWidth > 0 del último frame', async () => {
    const videoEl = document.createElement('video');
    videoEl.id = 'video-feed-slot-1-1';
    Object.defineProperty(videoEl, 'videoWidth', { value: 1280, configurable: true });
    Object.defineProperty(videoEl, 'videoHeight', { value: 720, configurable: true });
    document.body.appendChild(videoEl);

    const pc = fakePc() as any;
    webRtcSpy.startStream.mockResolvedValue(pc);
    const cam = makeCamera('cam-1', 'HOST-1', 'active');
    camerasSignal.set([cam]);
    const slot = makeSlot('slot-1-1', cam);
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    const reqId = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;
    webrtcResult$.next({ camera_id: 'cam-1', request_id: reqId, ok: true, codigo: 'conectado' });
    await Promise.resolve();
    await Promise.resolve();

    stateService.setSlotVideoPlaying(slot.id, true);
    pc.iceConnectionState = 'disconnected';
    pc.oniceconnectionstatechange();

    await vi.advanceTimersByTimeAsync(WEBRTC_ICE_DISCONNECTED_TIMEOUT_MS);

    expect(webRtcSpy.stopStream).toHaveBeenCalledWith(pc);
    expect(stateService.webRtcStates()[slot.id]).toBe('failed');
    expect(stateService.webRtcErrors()[slot.id]).toMatchObject({
      code: 'sin_fotogramas',
      retryable: true
    });
  });

  it('considera no saludable un peer con track muted/ended o ICE disconnected y renegocia al recibir webrtc_result push', async () => {
    const track = new EventTarget() as unknown as MediaStreamTrack & { muted: boolean; readyState: string };
    (track as any).muted = false;
    (track as any).readyState = 'live';
    const stream = { getVideoTracks: () => [track] } as unknown as MediaStream;

    const pc1 = {
      ...fakePc(),
      _remoteStream: stream
    } as any;
    const pc2 = fakePc();
    webRtcSpy.startStream.mockResolvedValueOnce(pc1).mockResolvedValueOnce(pc2);

    const cam = makeCamera('cam-1', 'HOST-1', 'active');
    camerasSignal.set([cam]);
    const slot = makeSlot('slot-1-1', cam);
    stateService.gridSlots.set([slot]);

    stateService.requestSlotStream(slot);
    const reqId = websocketSpy.sendWebRtcStart.mock.calls[0][1].requestId;
    webrtcResult$.next({ camera_id: 'cam-1', request_id: reqId, ok: true, codigo: 'conectado' });
    await Promise.resolve();
    await Promise.resolve();

    expect(webRtcSpy.startStream).toHaveBeenCalledTimes(1);

    // El track queda silenciado -> peer deja de considerarse saludable
    (track as any).muted = true;
    track.dispatchEvent(new Event('mute'));

    // Llega push de reconexión desde host/backend (request_id = null, ok = true)
    webrtcResult$.next({ camera_id: 'cam-1', request_id: null, ok: true, codigo: 'conectado' });
    await Promise.resolve();
    await Promise.resolve();

    expect(webRtcSpy.stopStream).toHaveBeenCalledWith(pc1);
    expect(webRtcSpy.startStream).toHaveBeenCalledTimes(2);
  });

  it('auto-recupera de forma acotada ante stall de framesDecoded y pasa a failed al agotar intentos', async () => {
    const createStalledPc = (frames: number) =>
      ({
        oniceconnectionstatechange: null,
        onconnectionstatechange: null,
        iceConnectionState: 'connected',
        connectionState: 'connected',
        getStats: vi.fn(async () => new Map([['rtp', { type: 'inbound-rtp', kind: 'video', framesDecoded: frames }]]))
      }) as unknown as RTCPeerConnection;

    const pc1 = createStalledPc(10);
    const pc2 = createStalledPc(10);
    const pc3 = createStalledPc(10);
    webRtcSpy.startStream
      .mockResolvedValueOnce(pc1)
      .mockResolvedValueOnce(pc2)
      .mockResolvedValueOnce(pc3);

    const cam = makeCamera('cam-1', 'HOST-1', 'active');
    camerasSignal.set([cam]);
    const slot = makeSlot('slot-1-1', cam);
    stateService.gridSlots.set([slot]);

    // Arranque inicial + confirmar primer frame
    stateService.requestSlotStream(slot);
    let reqId = websocketSpy.sendWebRtcStart.mock.lastCall?.[1]?.requestId;
    webrtcResult$.next({ camera_id: 'cam-1', request_id: reqId, ok: true, codigo: 'conectado' });
    await Promise.resolve();
    await Promise.resolve();
    stateService.setSlotVideoPlaying(slot.id, true);

    // 1er stall -> auto-recuperación 1/2 (1er poll en 3s fija baseline; a los 12s supera 8s de stall)
    await vi.advanceTimersByTimeAsync(WEBRTC_STALL_TIMEOUT_MS + WEBRTC_STATS_POLL_INTERVAL_MS * 2);
    expect(websocketSpy.sendWebRtcStart).toHaveBeenCalledTimes(2);
    expect(stateService.webRtcStates()[slot.id]).toBe('connecting');

    reqId = websocketSpy.sendWebRtcStart.mock.lastCall?.[1]?.requestId;
    webrtcResult$.next({ camera_id: 'cam-1', request_id: reqId, ok: true, codigo: 'conectado' });
    await Promise.resolve();
    await Promise.resolve();
    stateService.setSlotVideoPlaying(slot.id, true);

    // 2do stall -> auto-recuperación 2/2
    await vi.advanceTimersByTimeAsync(WEBRTC_STALL_TIMEOUT_MS + WEBRTC_STATS_POLL_INTERVAL_MS * 2);
    expect(websocketSpy.sendWebRtcStart).toHaveBeenCalledTimes(1 + WEBRTC_MAX_AUTO_RECOVERY_ATTEMPTS);

    reqId = websocketSpy.sendWebRtcStart.mock.lastCall?.[1]?.requestId;
    webrtcResult$.next({ camera_id: 'cam-1', request_id: reqId, ok: true, codigo: 'conectado' });
    await Promise.resolve();
    await Promise.resolve();
    stateService.setSlotVideoPlaying(slot.id, true);

    // 3er stall -> agota intentos y marca failed sin bucle infinito
    await vi.advanceTimersByTimeAsync(WEBRTC_STALL_TIMEOUT_MS + WEBRTC_STATS_POLL_INTERVAL_MS * 2);
    expect(websocketSpy.sendWebRtcStart).toHaveBeenCalledTimes(1 + WEBRTC_MAX_AUTO_RECOVERY_ATTEMPTS);
    expect(stateService.webRtcStates()[slot.id]).toBe('failed');
    expect(stateService.webRtcErrors()[slot.id]).toMatchObject({
      code: 'sin_fotogramas',
      retryable: true
    });
  });
});

