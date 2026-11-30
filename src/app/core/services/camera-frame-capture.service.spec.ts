import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IEventRepository } from '../domain/repositories/event.repository';
import { CameraFrameCaptureService } from './camera-frame-capture.service';
import { MediaFileService } from './media-file.service';
import { MonitoringStateService } from './monitoring-state.service';
import { WebRtcService } from './webrtc.service';
import { WebsocketService } from './websocket.service';

describe('CameraFrameCaptureService', () => {
  let service: CameraFrameCaptureService;
  const websocket = { isWebRtcActive: vi.fn(), sendWebRtcStart: vi.fn(), sendWebRtcStop: vi.fn() };
  const webRtc = { startStream: vi.fn(), stopStream: vi.fn() };
  const monitoring = { gridSlots: signal<any[]>([]), mediaStreamsMap: new Map<string, MediaStream>() };
  const events = { search: vi.fn() };
  const media = { getFileUrl: vi.fn((raw: string) => of(`https://media/${raw}`)) };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    websocket.isWebRtcActive.mockReturnValue(false);
    webRtc.startStream.mockResolvedValue({ id: 'pc' });
    monitoring.gridSlots.set([]);
    monitoring.mediaStreamsMap.clear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WebsocketService, useValue: websocket },
        { provide: WebRtcService, useValue: webRtc },
        { provide: MonitoringStateService, useValue: monitoring },
        { provide: IEventRepository, useValue: events },
        { provide: MediaFileService, useValue: media }
      ]
    });
    service = TestBed.inject(CameraFrameCaptureService);
  });

  afterEach(() => vi.useRealTimers());

  it('sin stream en ninguna parte abre uno propio y lo cierra al cancelar', async () => {
    const sub = service.captureLiveFrame('cam-1', 'HOST-1').subscribe();
    await Promise.resolve();
    expect(websocket.sendWebRtcStart).toHaveBeenCalledWith('cam-1', 'HOST-1');
    expect(webRtc.startStream).toHaveBeenCalledWith('cam-1', expect.any(HTMLVideoElement));
    expect(document.querySelectorAll('video').length).toBe(1);

    sub.unsubscribe();
    expect(webRtc.stopStream).toHaveBeenCalledWith({ id: 'pc' });
    expect(websocket.sendWebRtcStop).toHaveBeenCalledWith('cam-1', 'HOST-1');
    expect(document.querySelectorAll('video').length).toBe(0);
  });

  it('si el monitoreo ya muestra la cámara reutiliza su stream sin abrir otra conexión', () => {
    const stream = {} as MediaStream;
    monitoring.gridSlots.set([{ id: 'slot-1', camera: { id: 'cam-1' } }]);
    monitoring.mediaStreamsMap.set('slot-1', stream);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);

    const sub = service.captureLiveFrame('cam-1', 'HOST-1').subscribe();
    expect(websocket.sendWebRtcStart).not.toHaveBeenCalled();
    expect(webRtc.startStream).not.toHaveBeenCalled();
    sub.unsubscribe();
    expect(websocket.sendWebRtcStop).not.toHaveBeenCalled();
  });

  it('sin fotograma a tiempo completa sin valor y libera la conexión', async () => {
    const values: string[] = [];
    let completed = false;
    service.captureLiveFrame('cam-1', 'HOST-1').subscribe({ next: v => values.push(v), complete: () => (completed = true) });
    await Promise.resolve();
    vi.advanceTimersByTime(300 * 60);
    expect(values).toEqual([]);
    expect(completed).toBe(true);
    expect(websocket.sendWebRtcStop).toHaveBeenCalled();
  });

  it('la imagen del último evento es la del primer registro con captura', () => {
    events.search.mockReturnValue(of({ records: [{ id: 'e1' }, { id: 'e2', imgMinioObjectName: 'img/e2.jpg' }] }));
    const urls: string[] = [];
    service.lastEventImage({ id: 'cam-1', name: 'Acceso' }).subscribe(url => urls.push(url));
    expect(events.search.mock.calls[0][0].camaras).toEqual(['Acceso', 'cam-1']);
    expect(urls).toEqual(['https://media/img/e2.jpg']);
  });
});
