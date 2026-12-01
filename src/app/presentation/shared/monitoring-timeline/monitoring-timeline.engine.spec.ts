import { describe, it, expect } from 'vitest';
import { EventRecord } from '../../../core/domain/entities/event.models';
import {
  computeClusterAutoZoom,
  computeFutureOverlayPct,
  computeRulerTicks,
  computeTimelineBounds,
  computeTimelineVisuals,
  computeVisibleWindow,
  computeZoomedWindow,
  filterAndSortTimelineEvents,
  findNearestEventsBinary,
  findNextEvent,
  findPreviousEvent,
  formatLiveOffsetLabel
} from './monitoring-timeline.engine';

function makeEvent(
  id: string,
  iso: string,
  cam = 'Cam 1',
  analitica = 'Intrusión'
): EventRecord {
  const ts = new Date(iso);
  return {
    id,
    timestamp: ts,
    timestampMs: ts.getTime(),
    hora: ts.getHours(),
    diaSemana: 'Lunes',
    diaMes: ts.getDate(),
    mes: 'Noviembre',
    nombreCamara: cam,
    idCamara: cam,
    analitica,
    location: null,
    objeto: 'persona',
    detalleEvento: '',
    conteoAforo: null,
    tiempoPermanencia: null,
    objetosEnArea: null,
    espaciosLibres: null,
    direccion: null,
    idReportType: null
  };
}

describe('monitoring-timeline.engine', () => {
  it('computes rolling 24h bounds when no manual date and calendar day bounds when manual date is selected', () => {
    const now = new Date('2026-11-30T15:30:00.000Z');
    const liveBounds = computeTimelineBounds(null, now);
    expect(liveBounds.isManual).toBe(false);
    expect(liveBounds.endMs).toBe(now.getTime());
    expect(liveBounds.endMs - liveBounds.startMs).toBe(86400 * 1000);

    const manual = new Date(2026, 10, 29);
    const manualBounds = computeTimelineBounds(manual, now);
    expect(manualBounds.isManual).toBe(true);
    expect(manualBounds.endMs - manualBounds.startMs).toBe(86400 * 1000 - 1);
  });

  it('computes future overlay percentage when window extends past now', () => {
    const now = new Date(2026, 10, 30, 12, 0, 0, 0);
    const bounds = computeTimelineBounds(now, now);
    const win = computeVisibleWindow(bounds, 86400, null);
    const pct = computeFutureOverlayPct(win, now.getTime());
    expect(pct).not.toBeNull();
    expect(pct!).toBeGreaterThan(45);
    expect(pct!).toBeLessThan(55);

    const liveBounds = computeTimelineBounds(null, now);
    const liveWin = computeVisibleWindow(liveBounds, 86400, null);
    expect(computeFutureOverlayPct(liveWin, now.getTime())).toBeNull();
  });

  it('preserves the timestamp under anchorRatio when zooming (zoom-to-cursor)', () => {
    const now = new Date('2026-11-30T20:00:00.000Z');
    const bounds = computeTimelineBounds(null, now);
    const win24h = computeVisibleWindow(bounds, 86400, null);
    const anchorRatio = 0.25;
    const anchorMs = win24h.startMs + win24h.durationMs * anchorRatio;

    const zoomed = computeZoomedWindow(win24h, bounds, 3600, anchorRatio);
    expect(zoomed.zoomSeconds).toBe(3600);
    expect(zoomed.windowEnd).not.toBeNull();

    const nextWin = computeVisibleWindow(bounds, zoomed.zoomSeconds, zoomed.windowEnd);
    const nextAnchorMs = nextWin.startMs + nextWin.durationMs * anchorRatio;
    expect(Math.abs(nextAnchorMs - anchorMs)).toBeLessThan(5);
  });

  it('adapts ruler major ticks spacing based on trackWidthPx', () => {
    const now = new Date('2026-11-30T20:00:00.000Z');
    const bounds = computeTimelineBounds(null, now);
    const win = computeVisibleWindow(bounds, 86400, null);

    const wideMajor = computeRulerTicks(win, 1200, 86400).filter(t => t.isMajor);
    const narrowMajor = computeRulerTicks(win, 360, 86400).filter(t => t.isMajor);

    expect(wideMajor.length).toBeGreaterThan(narrowMajor.length);
    expect(narrowMajor.length).toBeGreaterThanOrEqual(2);
  });

  it('filters out excluded analytics, honors analyticFilter/camera/search, and sorts ascending', () => {
    const events = [
      makeEvent('e-late', '2026-11-30T14:00:00Z', 'Cam Norte', 'Intrusión'),
      makeEvent('e-excluded', '2026-11-30T12:00:00Z', 'Cam Norte', 'Análisis de Tráfico'),
      makeEvent('e-early', '2026-11-30T10:00:00Z', 'Cam Norte', 'Intrusión'),
      makeEvent('e-other-ana', '2026-11-30T11:00:00Z', 'Cam Norte', 'Facial'),
      makeEvent('e-other-cam', '2026-11-30T13:00:00Z', 'Cam Sur', 'Intrusión')
    ];

    const filtered = filterAndSortTimelineEvents(
      events,
      new Set(['Cam Norte']),
      'norte',
      'intrusión'
    );

    expect(filtered.map(e => e.id)).toEqual(['e-early', 'e-late']);
  });

  it('performs binary search for nearby, previous, and next events', () => {
    const sorted = filterAndSortTimelineEvents([
      makeEvent('1', '2026-11-30T10:00:00Z'),
      makeEvent('2', '2026-11-30T11:00:00Z'),
      makeEvent('3', '2026-11-30T12:00:00Z')
    ], new Set(), '', 'all');

    const near = findNearestEventsBinary(sorted, new Date('2026-11-30T11:01:00Z').getTime(), 120_000);
    expect(near.map(e => e.id)).toEqual(['2']);

    expect(findPreviousEvent(sorted, '2', 0)?.id).toBe('1');
    expect(findNextEvent(sorted, '2', 0)?.id).toBe('3');
    expect(findNextEvent(sorted, '3', 0)).toBeNull();
  });

  it('clusters nearby pixels, tracks mixed analytics/density bars, and computes auto-zoom or popover fallback', () => {
    const now = new Date('2026-11-30T20:00:00Z');
    const bounds = computeTimelineBounds(null, now);
    const win24h = computeVisibleWindow(bounds, 86400, null);

    const events = filterAndSortTimelineEvents([
      makeEvent('c-1', '2026-11-30T10:00:00Z', 'Cam 1', 'Intrusión'),
      makeEvent('c-2', '2026-11-30T10:05:00Z', 'Cam 1', 'Facial'),
      makeEvent('solo', '2026-11-30T18:00:00Z', 'Cam 2', 'Aforo')
    ], new Set(), '', 'all');

    const visuals = computeTimelineVisuals(
      events,
      win24h,
      1000,
      a => (a === 'Facial' ? '#a855f7' : a === 'Aforo' ? '#f59e0b' : '#ef4444'),
      20
    );

    expect(visuals.clusters.length).toBe(2);
    expect(visuals.clusters[0].count).toBe(2);
    expect(visuals.clusters[0].isMixed).toBe(true);
    expect(visuals.clusters[0].colors.length).toBe(2);
    expect(visuals.clusters[1].count).toBe(1);
    expect(visuals.densityBars.length).toBeGreaterThanOrEqual(2);

    const zoomTarget = computeClusterAutoZoom(visuals.clusters[0], bounds, 86400);
    expect(zoomTarget).not.toBeNull();
    expect(zoomTarget!.zoomSeconds).toBeLessThan(86400);

    // At minimum zoom (60s), auto-zoom returns null so UI opens the cluster popover instead
    expect(computeClusterAutoZoom(visuals.clusters[0], bounds, 60)).toBeNull();
  });

  it('formats live and playback offset labels compactly', () => {
    const nowMs = new Date('2026-11-30T15:00:00Z').getTime();
    expect(formatLiveOffsetLabel('live', nowMs, nowMs)).toBe('EN VIVO');
    expect(formatLiveOffsetLabel('playback', nowMs - 45_000, nowMs)).toBe('-45s');
    expect(formatLiveOffsetLabel('playback', nowMs - 150_000, nowMs)).toBe('-2m 30s');
    expect(formatLiveOffsetLabel('playback', nowMs - 7260_000, nowMs)).toBe('-2h 1m');
  });
});

