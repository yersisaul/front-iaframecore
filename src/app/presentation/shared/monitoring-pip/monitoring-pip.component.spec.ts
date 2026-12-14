import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Camera } from '../../../core/domain/entities/camera.models';
import { CameraService } from '../../../core/services/camera.service';
import { FloatingDockService } from '../../../core/services/floating-dock.service';
import { MediaFileService } from '../../../core/services/media-file.service';
import { GridSlot, MonitoringStateService } from '../../../core/services/monitoring-state.service';
import { MonitoringPipComponent } from './monitoring-pip.component';

describe('MonitoringPipComponent — Temporizador de inactividad', () => {
  let fixture: ComponentFixture<MonitoringPipComponent>;
  let pauseAllStreamsSpy: ReturnType<typeof vi.fn>;
  let isMonitoringViewOpenSig: ReturnType<typeof signal<boolean>>;
  let isPipActiveSig: ReturnType<typeof signal<boolean>>;
  let isMonitoringPausedSig: ReturnType<typeof signal<boolean>>;
  let gridSlotsSig: ReturnType<typeof signal<GridSlot[]>>;

  const sampleCam: Camera = {
    id: 'cam-1',
    name: 'Cámara 1',
    hostFingerprint: 'HOST-1',
    status: 'active',
    streamType: 'rtsp',
    decoder: 'cpu',
    location: { lat: 0, lon: 0 },
    createdAt: null
  };

  beforeEach(async () => {
    vi.useFakeTimers();

    pauseAllStreamsSpy = vi.fn(() => {
      isMonitoringPausedSig.set(true);
    });
    isMonitoringViewOpenSig = signal(false);
    isPipActiveSig = signal(true);
    isMonitoringPausedSig = signal(false);
    gridSlotsSig = signal<GridSlot[]>([
      { id: 'slot-1-1', camera: sampleCam, col: 1, row: 1, spanX: 1, spanY: 1 }
    ]);

    const stateStub = {
      rows: signal(1),
      cols: signal(1),
      gridSlots: gridSlotsSig,
      canvasPanX: signal(0),
      canvasPanY: signal(0),
      canvasZoom: signal(1),
      pipPanX: signal(0),
      pipPanY: signal(0),
      pipZoom: signal(1),
      isCanvasPinned: signal(false),
      isSyncMode: signal(true),
      isMonitoringViewOpen: isMonitoringViewOpenSig,
      isPipActive: isPipActiveSig,
      isPipMinimized: signal(false),
      isMonitoringPaused: isMonitoringPausedSig,
      isPipInactivityPaused: signal(false),
      isEventPulsing: signal(false),
      unseenEventsCount: signal(0),
      webRtcStates: signal({}),
      webRtcErrors: signal({}),
      webRtcDebugInfo: signal({}),
      livePlayingSlots: signal({}),
      pipPosition: signal<{ x: number; y: number } | null>({ x: 40, y: 40 }),
      pipSize: signal({ width: 460, height: 320 }),
      isPipPositionUserSet: signal(false),
      hasPipUserInteracted: signal(false),
      monitoreoViewportSize: signal({ width: 1400, height: 800 }),
      activeCameraCount: () => gridSlotsSig().filter(s => s.camera !== null).length,
      isPipVisible: () => !isMonitoringViewOpenSig() && isPipActiveSig() && gridSlotsSig().some(s => s.camera !== null),
      mediaStreamsMap: new Map<string, MediaStream>(),
      syncMonitoreoToPip: vi.fn(),
      attachStreamToVideo: vi.fn(),
      pauseAllStreams: pauseAllStreamsSpy,
      resumeAllStreams: vi.fn(),
      closePip: vi.fn(),
      navigateToMonitoring: vi.fn(),
      getLatestEventForCamera: vi.fn(() => null),
      isSlotVideoPlaying: vi.fn(() => false),
      isSlotWebRtcActive: vi.fn(() => false),
      setSlotVideoPlaying: vi.fn(),
      retryCameraStream: vi.fn()
    };

    await TestBed.configureTestingModule({
      imports: [MonitoringPipComponent],
      providers: [
        { provide: MonitoringStateService, useValue: stateStub },
        { provide: CameraService, useValue: { cameras: signal([sampleCam]) } },
        { provide: FloatingDockService, useValue: { occupiedRightPx: signal(80) } },
        { provide: MediaFileService, useValue: { resolveUrl: vi.fn() } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(MonitoringPipComponent);
  });

  afterEach(() => {
    fixture?.destroy();
    vi.useRealTimers();
  });

  it('NO pausa los streams tras 10+ minutos si el usuario está en la vista de Monitoreo (PiP oculto)', () => {
    isMonitoringViewOpenSig.set(true);
    isPipActiveSig.set(false);
    fixture.detectChanges();

    vi.advanceTimersByTime(15 * 60 * 1000);

    expect(pauseAllStreamsSpy).not.toHaveBeenCalled();
  });

  it('SÍ pausa los streams tras 10 minutos sin interacción cuando el PiP está visible', () => {
    isMonitoringViewOpenSig.set(false);
    isPipActiveSig.set(true);
    fixture.detectChanges();

    vi.advanceTimersByTime(10 * 60 * 1000 - 1);
    expect(pauseAllStreamsSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(pauseAllStreamsSpy).toHaveBeenCalledWith(true);
  });

  it('cancela el temporizador pendiente al ingresar a Monitoreo antes de cumplirse los 10 minutos', () => {
    isMonitoringViewOpenSig.set(false);
    isPipActiveSig.set(true);
    fixture.detectChanges();

    vi.advanceTimersByTime(6 * 60 * 1000);
    expect(pauseAllStreamsSpy).not.toHaveBeenCalled();

    // Usuario regresa a /dashboard/monitoreo
    isMonitoringViewOpenSig.set(true);
    isPipActiveSig.set(false);
    fixture.detectChanges();

    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(pauseAllStreamsSpy).not.toHaveBeenCalled();
  });
});

