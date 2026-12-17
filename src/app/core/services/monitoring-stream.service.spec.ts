import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { vi } from 'vitest';
import { MonitoringStreamService } from './monitoring-stream.service';
import { MAX_MONITORING_CAMERAS, MonitoringStateService, GridSlot } from './monitoring-state.service';
import { WebRtcService } from './webrtc.service';
import { WebsocketService } from './websocket.service';
import { WebsocketConnectionService } from './websocket-connection.service';
import { IEventRepository } from '../domain/repositories/event.repository';
import { Camera } from '../domain/entities/camera.models';
import { WebRtcResyncEvent, WebRtcResultBody } from '../domain/entities/webrtc.models';

describe('MonitoringStreamService & WebRTC lifecycle', () => {
  let streamService: MonitoringStreamService;
  let stateService: MonitoringStateService;
  let webRtcSpy: { startStream: ReturnType<typeof vi.fn>; stopStream: ReturnType<typeof vi.fn> };
  let webrtcResult$: Subject<WebRtcResultBody>;
  let webRtcResync$: Subject<WebRtcResyncEvent>;
  let wsMessages$: Subject<any>;
  let websocketSpy: {
    sendCameraStreamRefresh: ReturnType<typeof vi.fn>;
    sendWebRtcStart: ReturnType<typeof vi.fn>;
    sendWebRtcStop: ReturnType<typeof vi.fn>;
    webrtcResult$: Subject<WebRtcResultBody>;
    webRtcResync$: Subject<WebRtcResyncEvent>;
  };

  const sampleCamera: Camera = {
    id: 'cam-1',
    name: 'Cámara 1',
    hostFingerprint: 'HOST-1',
    status: 'active',
    streamType: 'rtsp',
    decoder: 'cpu',
    location: { lat: 0, lon: 0 },
    createdAt: null
  };

  const sampleSlot: GridSlot = {
    id: 'slot-1-1',
    camera: sampleCamera,
    col: 1,
    row: 1,
    spanX: 1,
    spanY: 1
  };

  beforeEach(() => {
    webRtcSpy = {
      startStream: vi.fn(),
      stopStream: vi.fn()
    };

    webrtcResult$ = new Subject<WebRtcResultBody>();
    webRtcResync$ = new Subject<WebRtcResyncEvent>();
    wsMessages$ = new Subject<any>();

    websocketSpy = {
      sendCameraStreamRefresh: vi.fn(),
      sendWebRtcStart: vi.fn((_camId: string, opts?: { requestId?: string }) => opts?.requestId || 'rtc-req-1'),
      sendWebRtcStop: vi.fn(),
      webrtcResult$,
      webRtcResync$
    };

    TestBed.configureTestingModule({
      providers: [
        MonitoringStreamService,
        MonitoringStateService,
        { provide: WebRtcService, useValue: webRtcSpy },
        { provide: WebsocketService, useValue: websocketSpy },
        { provide: WebsocketConnectionService, useValue: { messages$: wsMessages$ } },
        { provide: IEventRepository, useValue: { getById: vi.fn() } }
      ]
    });

    streamService = TestBed.inject(MonitoringStreamService);
    stateService = TestBed.inject(MonitoringStateService);
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('refreshCameraStream en un slot failed re-solicita webrtc_start y conecta a MediaMTX solo al llegar ok=true', async () => {
    const videoEl = document.createElement('video');
    videoEl.id = `video-feed-${sampleSlot.id}`;
    document.body.appendChild(videoEl);

    const fakePc = {
      oniceconnectionstatechange: null as any,
      onconnectionstatechange: null as any,
      iceConnectionState: 'connected',
      connectionState: 'connected'
    } as unknown as RTCPeerConnection;

    webRtcSpy.startStream.mockResolvedValue(fakePc);
    stateService.gridSlots.set([sampleSlot]);
    stateService.webRtcStates.set({ [sampleSlot.id]: 'failed' });

    streamService.refreshCameraStream(sampleSlot);

    expect(websocketSpy.sendCameraStreamRefresh).not.toHaveBeenCalled();
    expect(websocketSpy.sendWebRtcStart).toHaveBeenCalledWith(
      'cam-1',
      expect.objectContaining({ requestId: expect.any(String), incrementRef: false })
    );
    expect(stateService.webRtcStates()[sampleSlot.id]).toBe('connecting');
    expect(webRtcSpy.startStream).not.toHaveBeenCalled();

    const requestId = websocketSpy.sendWebRtcStart.mock.lastCall?.[1]?.requestId;
    webrtcResult$.next({
      camera_id: 'cam-1',
      request_id: requestId,
      ok: true,
      codigo: 'conectado'
    });

    await Promise.resolve();
    await Promise.resolve();

    expect(webRtcSpy.startStream).toHaveBeenCalledWith(
      'cam-1',
      videoEl,
      expect.any(Function),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(stateService.webRtcStates()[sampleSlot.id]).toBe('connected');
    expect(stateService.activeWebRtcConnections.has(`${sampleSlot.id}_cam-1`)).toBe(true);
  });

  it('refreshCameraStream en un slot connected sí emite camera_stream_refresh antes de reiniciar vía webrtc_result', () => {
    stateService.gridSlots.set([sampleSlot]);
    stateService.webRtcStates.set({ [sampleSlot.id]: 'connected' });

    streamService.refreshCameraStream(sampleSlot);

    expect(websocketSpy.sendCameraStreamRefresh).toHaveBeenCalledWith('cam-1', 'HOST-1');
    expect(websocketSpy.sendWebRtcStart).toHaveBeenCalledWith(
      'cam-1',
      expect.objectContaining({ requestId: expect.any(String), incrementRef: false })
    );
    expect(webRtcSpy.startStream).not.toHaveBeenCalled();
  });

  it('cuando una conexión entra en failed tras conectarse, la detiene, la saca de activeWebRtcConnections y marca failed', async () => {
    const videoEl = document.createElement('video');
    videoEl.id = `video-feed-${sampleSlot.id}`;
    document.body.appendChild(videoEl);

    const fakePc: any = {
      oniceconnectionstatechange: null,
      onconnectionstatechange: null,
      iceConnectionState: 'connected',
      connectionState: 'connected'
    };

    webRtcSpy.startStream.mockResolvedValue(fakePc);
    await stateService.startWebRtcStreamByKey(sampleSlot, `${sampleSlot.id}_cam-1`, videoEl);

    expect(stateService.activeWebRtcConnections.has(`${sampleSlot.id}_cam-1`)).toBe(true);

    fakePc.iceConnectionState = 'failed';
    fakePc.oniceconnectionstatechange();

    expect(webRtcSpy.stopStream).toHaveBeenCalledWith(fakePc);
    expect(stateService.activeWebRtcConnections.has(`${sampleSlot.id}_cam-1`)).toBe(false);
    expect(stateService.webRtcStates()[sampleSlot.id]).toBe('failed');
  });

  it('descarta un intento async de startWebRtcStreamByKey si el slot fue detenido antes de resolverse', async () => {
    const videoEl = document.createElement('video');
    videoEl.id = `video-feed-${sampleSlot.id}`;
    document.body.appendChild(videoEl);

    let resolveStart!: (pc: RTCPeerConnection) => void;
    webRtcSpy.startStream.mockReturnValue(
      new Promise<RTCPeerConnection>(res => {
        resolveStart = res;
      })
    );

    const connKey = `${sampleSlot.id}_cam-1`;
    const startPromise = stateService.startWebRtcStreamByKey(sampleSlot, connKey, videoEl);

    // El usuario quita o detiene el slot mientras estaba negociando WHEP
    stateService.stopWebRtcStreamByKey(connKey);

    const latePc = {} as RTCPeerConnection;
    resolveStart(latePc);
    await startPromise;

    expect(webRtcSpy.stopStream).toHaveBeenCalledWith(latePc);
    expect(stateService.activeWebRtcConnections.has(connKey)).toBe(false);
    expect(stateService.webRtcStates()[sampleSlot.id]).toBeUndefined();
  });

  it('evita duplicar o cancelar una negociación WebRTC en curso si se solicita iniciar el mismo connKey dos veces', async () => {
    const videoEl = document.createElement('video');
    videoEl.id = `video-feed-${sampleSlot.id}`;
    document.body.appendChild(videoEl);

    let resolveStart!: (pc: RTCPeerConnection) => void;
    webRtcSpy.startStream.mockReturnValue(
      new Promise<RTCPeerConnection>(res => {
        resolveStart = res;
      })
    );

    const connKey = `${sampleSlot.id}_cam-1`;
    const p1 = stateService.startWebRtcStreamByKey(sampleSlot, connKey, videoEl);
    const p2 = stateService.startWebRtcStreamByKey(sampleSlot, connKey, videoEl);

    expect(webRtcSpy.startStream).toHaveBeenCalledTimes(1);

    const pc = { oniceconnectionstatechange: null, onconnectionstatechange: null } as unknown as RTCPeerConnection;
    resolveStart(pc);
    await Promise.all([p1, p2]);

    expect(webRtcSpy.stopStream).not.toHaveBeenCalled();
    expect(stateService.webRtcStates()[sampleSlot.id]).toBe('connected');
    expect(stateService.activeWebRtcConnections.get(connKey)).toBe(pc);
  });

  it('agrega y quita cámaras al monitoreo PiP preservando slots activos y cerrando el PiP al vaciarse', () => {
    type MonCamera = Parameters<typeof stateService.addCameraToMonitoring>[0];
    const ws = TestBed.inject(WebsocketService);
    const cam1: MonCamera = {
      id: 'cam-pip-1',
      name: 'Cámara PiP 1',
      hostFingerprint: 'host-1',
      streamType: 'rtsp',
      status: 'active',
      decoder: 'opencv',
      location: { lat: 0, lon: 0 },
      createdAt: new Date()
    };
    const cam2: MonCamera = {
      id: 'cam-pip-2',
      name: 'Cámara PiP 2',
      hostFingerprint: 'host-1',
      streamType: 'rtsp',
      status: 'active',
      decoder: 'opencv',
      location: { lat: 0, lon: 0 },
      createdAt: new Date()
    };

    stateService.isMonitoringViewOpen.set(false);
    stateService.addCameraToMonitoring(cam1);

    expect(stateService.isCameraInMonitoring('cam-pip-1')).toBe(true);
    expect(stateService.isPipActive()).toBe(true);
    expect(stateService.isPipMinimized()).toBe(false);
    expect(stateService.isPipVisible()).toBe(true);
    expect(ws.sendWebRtcStart).toHaveBeenCalledWith(
      'cam-pip-1',
      expect.objectContaining({ requestId: expect.any(String), incrementRef: true })
    );

    const firstSlotId = stateService.gridSlots().find((s) => s.camera?.id === 'cam-pip-1')?.id;
    expect(firstSlotId).toBeDefined();

    stateService.addCameraToMonitoring(cam2);

    expect(stateService.monitoredCameraIds().has('cam-pip-1')).toBe(true);
    expect(stateService.monitoredCameraIds().has('cam-pip-2')).toBe(true);
    const preservedSlot = stateService.gridSlots().find((s) => s.id === firstSlotId);
    expect(preservedSlot?.camera?.id).toBe('cam-pip-1');
    expect(ws.sendWebRtcStart).toHaveBeenCalledWith(
      'cam-pip-2',
      expect.objectContaining({ requestId: expect.any(String), incrementRef: true })
    );

    stateService.removeCameraFromMonitoring('cam-pip-1');

    expect(ws.sendWebRtcStop).toHaveBeenCalledWith('cam-pip-1');
    expect(stateService.isCameraInMonitoring('cam-pip-1')).toBe(false);
    expect(stateService.isCameraInMonitoring('cam-pip-2')).toBe(true);
    expect(stateService.isPipVisible()).toBe(true);

    stateService.toggleCameraInMonitoring(cam2);

    expect(ws.sendWebRtcStop).toHaveBeenCalledWith('cam-pip-2');
    expect(stateService.isCameraInMonitoring('cam-pip-2')).toBe(false);
    expect(stateService.isPipActive()).toBe(false);
    expect(stateService.isPipVisible()).toBe(false);
  });

  it('no agrega más de MAX_MONITORING_CAMERAS cámaras al lienzo y permite quitar al llegar al tope', () => {
    type MonCamera = Parameters<typeof stateService.addCameraToMonitoring>[0];
    const ws = TestBed.inject(WebsocketService);
    const camera = (n: number): MonCamera => ({
      id: `cam-max-${n}`,
      name: `Cámara ${n}`,
      hostFingerprint: 'host-1',
      streamType: 'rtsp',
      status: 'active',
      decoder: 'opencv',
      location: { lat: 0, lon: 0 },
      createdAt: new Date()
    });

    for (let n = 1; n <= MAX_MONITORING_CAMERAS; n++) {
      stateService.addCameraToMonitoring(camera(n));
    }
    expect(stateService.activeCameraCount()).toBe(MAX_MONITORING_CAMERAS);
    expect(stateService.canAddCamera()).toBe(false);

    (ws.sendWebRtcStart as any).mockClear();
    const extra = camera(MAX_MONITORING_CAMERAS + 1);
    expect(stateService.toggleCameraInMonitoring(extra)).toBe(false);
    stateService.addCameraToMonitoring(extra);
    expect(stateService.isCameraInMonitoring(extra.id)).toBe(false);
    expect(stateService.activeCameraCount()).toBe(MAX_MONITORING_CAMERAS);
    expect(ws.sendWebRtcStart).not.toHaveBeenCalled();

    // Una cámara ya presente sigue respondiendo; quitar una libera lugar
    expect(stateService.toggleCameraInMonitoring(camera(1))).toBe(false);
    expect(stateService.canAddCamera()).toBe(true);
    expect(stateService.toggleCameraInMonitoring(extra)).toBe(true);
    expect(stateService.activeCameraCount()).toBe(MAX_MONITORING_CAMERAS);
  });
});
