import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WEBRTC_ICE_DISCONNECTED_TIMEOUT_MS,
  WEBRTC_STALL_TIMEOUT_MS,
  WEBRTC_STATS_POLL_INTERVAL_MS
} from '../domain/entities/webrtc.models';
import { WebRtcStreamHealthMonitor } from './webrtc-stream-health.util';

class FakeVideoTrack extends EventTarget {
  readyState: MediaStreamTrackState = 'live';
  muted = false;
}

function createFakeStream(track: FakeVideoTrack): MediaStream {
  return {
    getVideoTracks: () => [track as unknown as MediaStreamTrack]
  } as unknown as MediaStream;
}

function createStatsReport(framesDecoded: number): RTCStatsReport {
  const entries = new Map<string, any>([
    ['rtp-video', { type: 'inbound-rtp', kind: 'video', framesDecoded }]
  ]);
  return entries as unknown as RTCStatsReport;
}

describe('WebRtcStreamHealthMonitor', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('detecta frames_stalled cuando framesDecoded deja de avanzar durante WEBRTC_STALL_TIMEOUT_MS', async () => {
    let decoded = 10;
    const pc = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      getStats: vi.fn(async () => createStatsReport(decoded))
    } as unknown as RTCPeerConnection;

    const onFrameProgress = vi.fn();
    const onStall = vi.fn();

    const monitor = new WebRtcStreamHealthMonitor({
      pc,
      shouldMonitorFrames: () => true,
      onFrameProgress,
      onStall
    });

    // 1er poll (3 s): establece baseline=10
    await vi.advanceTimersByTimeAsync(WEBRTC_STATS_POLL_INTERVAL_MS);
    expect(onFrameProgress).not.toHaveBeenCalled();
    expect(onStall).not.toHaveBeenCalled();

    // 2do poll (6 s): frames avanzan a 25 -> progreso real
    decoded = 25;
    await vi.advanceTimersByTimeAsync(WEBRTC_STATS_POLL_INTERVAL_MS);
    expect(onFrameProgress).toHaveBeenCalledTimes(1);
    expect(onStall).not.toHaveBeenCalled();

    // Se congelan los frames en 25 por >= 8 s (polls en 9s, 12s, 15s)
    await vi.advanceTimersByTimeAsync(WEBRTC_STALL_TIMEOUT_MS + WEBRTC_STATS_POLL_INTERVAL_MS);

    expect(onStall).toHaveBeenCalledWith('frames_stalled');
    expect(monitor.isHealthy()).toBe(false);

    monitor.dispose();
  });

  it('omite el sondeo cuando shouldMonitorFrames retorna false (pestaña oculta o video pausado)', async () => {
    const pc = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      getStats: vi.fn(async () => createStatsReport(5))
    } as unknown as RTCPeerConnection;

    let visible = false;
    const onStall = vi.fn();
    const monitor = new WebRtcStreamHealthMonitor({
      pc,
      shouldMonitorFrames: () => visible,
      onFrameProgress: vi.fn(),
      onStall
    });

    await vi.advanceTimersByTimeAsync(WEBRTC_STALL_TIMEOUT_MS * 2);
    expect(pc.getStats).not.toHaveBeenCalled();
    expect(onStall).not.toHaveBeenCalled();

    visible = true;
    await vi.advanceTimersByTimeAsync(WEBRTC_STATS_POLL_INTERVAL_MS);
    expect(pc.getStats).toHaveBeenCalledTimes(1);

    monitor.dispose();
  });

  it('detecta track_ended de inmediato y respeta la ventana de gracia para track_muted / onunmute', async () => {
    const track = new FakeVideoTrack();
    const stream = createFakeStream(track);
    const pc = {
      connectionState: 'connected',
      iceConnectionState: 'connected'
    } as unknown as RTCPeerConnection;

    const onFrameProgress = vi.fn();
    const onStall = vi.fn();
    const monitor = new WebRtcStreamHealthMonitor({
      pc,
      stream,
      shouldMonitorFrames: () => true,
      onFrameProgress,
      onStall
    });

    // Mute temporal seguido de unmute antes del timeout -> NO debe fallar
    track.muted = true;
    track.dispatchEvent(new Event('mute'));
    expect(monitor.isHealthy()).toBe(false);

    await vi.advanceTimersByTimeAsync(WEBRTC_STALL_TIMEOUT_MS - 1_000);
    expect(onStall).not.toHaveBeenCalled();

    track.muted = false;
    track.dispatchEvent(new Event('unmute'));
    expect(monitor.isHealthy()).toBe(true);
    expect(onFrameProgress).toHaveBeenCalledTimes(1);

    // Mute sostenido >= WEBRTC_STALL_TIMEOUT_MS -> stall por track_muted
    track.muted = true;
    track.dispatchEvent(new Event('mute'));
    await vi.advanceTimersByTimeAsync(WEBRTC_STALL_TIMEOUT_MS);
    expect(onStall).toHaveBeenCalledWith('track_muted');
    monitor.dispose();

    // Ended dispara track_ended de inmediato
    const track2 = new FakeVideoTrack();
    const onStall2 = vi.fn();
    const monitor2 = new WebRtcStreamHealthMonitor({
      pc,
      stream: createFakeStream(track2),
      shouldMonitorFrames: () => true,
      onFrameProgress: vi.fn(),
      onStall: onStall2
    });
    track2.readyState = 'ended';
    track2.dispatchEvent(new Event('ended'));
    expect(onStall2).toHaveBeenCalledWith('track_ended');
    monitor2.dispose();
  });

  it('dispara ice_disconnected tras la gracia si ICE no recupera y lo cancela si onIceConnected ocurre antes', async () => {
    const pc = {
      connectionState: 'connected',
      iceConnectionState: 'disconnected'
    } as unknown as RTCPeerConnection;

    const onStall = vi.fn();
    const monitor = new WebRtcStreamHealthMonitor({
      pc,
      shouldMonitorFrames: () => true,
      onFrameProgress: vi.fn(),
      onStall
    });

    monitor.onIceDisconnected();
    expect(monitor.isHealthy()).toBe(false);

    await vi.advanceTimersByTimeAsync(WEBRTC_ICE_DISCONNECTED_TIMEOUT_MS - 500);
    (pc as any).iceConnectionState = 'connected';
    monitor.onIceConnected();
    expect(monitor.isHealthy()).toBe(true);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(onStall).not.toHaveBeenCalled();

    (pc as any).iceConnectionState = 'disconnected';
    monitor.onIceDisconnected();
    await vi.advanceTimersByTimeAsync(WEBRTC_ICE_DISCONNECTED_TIMEOUT_MS);
    expect(onStall).toHaveBeenCalledWith('ice_disconnected');

    monitor.dispose();
  });
});

