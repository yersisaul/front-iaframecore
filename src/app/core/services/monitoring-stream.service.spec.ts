import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { vi } from 'vitest';
import { MonitoringStreamService } from './monitoring-stream.service';
import { MonitoringStateService, GridSlot } from './monitoring-state.service';
import { WebRtcService } from './webrtc.service';
import { WebsocketService } from './websocket.service';
import { WebsocketConnectionService } from './websocket-connection.service';
import { IEventRepository } from '../domain/repositories/event.repository';
import { Camera } from '../domain/entities/camera.models';

describe('MonitoringStreamService & WebRTC lifecycle', () => {
  let streamService: MonitoringStreamService;
  let stateService: MonitoringStateService;
  let webRtcSpy: { startStream: ReturnType<typeof vi.fn>; stopStream: ReturnType<typeof vi.fn> };
  let websocketSpy: {
    sendCameraStreamRefresh: ReturnType<typeof vi.fn>;
    sendWebRtcStart: ReturnType<typeof vi.fn>;
    sendWebRtcStop: ReturnType<typeof vi.fn>;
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

    websocketSpy = {
      sendCameraStreamRefresh: vi.fn(),
      sendWebRtcStart: vi.fn(),
      sendWebRtcStop: vi.fn()
    };

    TestBed.configureTestingModule({
      providers: [
        MonitoringStreamService,
        MonitoringStateService,
        { provide: WebRtcService, useValue: webRtcSpy },
        { provide: WebsocketService, useValue: websocketSpy },
        { provide: WebsocketConnectionService, useValue: { messages$: new Subject() } },
        { provide: IEventRepository, useValue: { getById: vi.fn() } }
      ]
    });

    streamService = TestBed.inject(MonitoringStreamService);
    stateService = TestBed.inject(MonitoringStateService);
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('refreshCameraStream limpia un slot en estado failed, emite camera_stream_refresh y reinicia la conexión WebRTC', async () => {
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
    stateService.webRtcStates.set({ [sampleSlot.id]: 'failed' });

    streamService.refreshCameraStream(sampleSlot);

    expect(websocketSpy.sendCameraStreamRefresh).toHaveBeenCalledWith('cam-1', 'HOST-1');
    // Esperar a que resuelva startStream
    await Promise.resolve();
    await Promise.resolve();

    expect(webRtcSpy.startStream).toHaveBeenCalledWith('cam-1', videoEl, expect.any(Function));
    expect(stateService.webRtcStates()[sampleSlot.id]).toBe('connected');
    expect(stateService.activeWebRtcConnections.has(`${sampleSlot.id}_cam-1`)).toBe(true);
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
    expect(ws.sendWebRtcStart).toHaveBeenCalledWith('cam-pip-1', 'host-1');

    const firstSlotId = stateService.gridSlots().find((s) => s.camera?.id === 'cam-pip-1')?.id;
    expect(firstSlotId).toBeDefined();

    stateService.addCameraToMonitoring(cam2);

    expect(stateService.monitoredCameraIds().has('cam-pip-1')).toBe(true);
    expect(stateService.monitoredCameraIds().has('cam-pip-2')).toBe(true);
    const preservedSlot = stateService.gridSlots().find((s) => s.id === firstSlotId);
    expect(preservedSlot?.camera?.id).toBe('cam-pip-1');
    expect(ws.sendWebRtcStart).toHaveBeenCalledWith('cam-pip-2', 'host-1');

    stateService.removeCameraFromMonitoring('cam-pip-1');

    expect(ws.sendWebRtcStop).toHaveBeenCalledWith('cam-pip-1', 'host-1');
    expect(stateService.isCameraInMonitoring('cam-pip-1')).toBe(false);
    expect(stateService.isCameraInMonitoring('cam-pip-2')).toBe(true);
    expect(stateService.isPipVisible()).toBe(true);

    stateService.toggleCameraInMonitoring(cam2);

    expect(ws.sendWebRtcStop).toHaveBeenCalledWith('cam-pip-2', 'host-1');
    expect(stateService.isCameraInMonitoring('cam-pip-2')).toBe(false);
    expect(stateService.isPipActive()).toBe(false);
    expect(stateService.isPipVisible()).toBe(false);
  });
});

