import { EventRecord, isExcludedEventAnalytic } from '../../../core/domain/entities/event.models';

export const TIMELINE_ZOOM_STEPS = [60, 300, 900, 1800, 3600, 10800, 21600, 43200, 86400] as const;

export const TIMELINE_ZOOM_PRESETS: ReadonlyArray<{ seconds: number; label: string }> = [
  { seconds: 60, label: '1m' },
  { seconds: 300, label: '5m' },
  { seconds: 900, label: '15m' },
  { seconds: 1800, label: '30m' },
  { seconds: 3600, label: '1h' },
  { seconds: 10800, label: '3h' },
  { seconds: 21600, label: '6h' },
  { seconds: 43200, label: '12h' },
  { seconds: 86400, label: '24h' }
];

const MONTH_SHORT_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

const MAJOR_STEP_CANDIDATES_SEC = [
  10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 14400, 21600
];

export interface TimelineBounds {
  startMs: number;
  endMs: number;
  isManual: boolean;
}

export interface TimelineWindow {
  startMs: number;
  endMs: number;
  durationMs: number;
}

export interface TimelineTick {
  id: string;
  leftPct: number;
  label: string;
  isMajor: boolean;
  isDayBoundary?: boolean;
}

export interface TimelineFlagCluster {
  id: string;
  event: EventRecord;
  leftPct: number;
  color: string;
  colors: string[];
  isMixed: boolean;
  count: number;
  minMs: number;
  maxMs: number;
  events: EventRecord[];
}

export interface TimelineDensityBar {
  id: number;
  leftPct: number;
  widthPct: number;
  intensity: number;
  color: string;
  count: number;
}

export interface TimelineVisuals {
  clusters: TimelineFlagCluster[];
  densityBars: TimelineDensityBar[];
}

export function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function formatZoomLabel(seconds: number): string {
  const safe = Math.max(60, Math.round(seconds || 86400));
  if (safe < 3600) {
    return `${Math.round(safe / 60)}m`;
  }
  const hours = safe / 3600;
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
}

export function formatClockLabel(date: Date, includeSeconds = true): string {
  const pad = (n: number) => n.toString().padStart(2, '0');
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  if (!includeSeconds) return `${hh}:${mm}`;
  const ss = pad(date.getSeconds());
  return `${hh}:${mm}:${ss}`;
}

export function formatShortDateLabel(date: Date): string {
  return `${date.getDate()} ${MONTH_SHORT_ES[date.getMonth()]} ${date.getFullYear()}`;
}

export function computeTimelineBounds(manualDate: Date | null, now: Date): TimelineBounds {
  if (!manualDate) {
    const endMs = now.getTime();
    return {
      startMs: endMs - 86400 * 1000,
      endMs,
      isManual: false
    };
  }
  const start = new Date(manualDate.getFullYear(), manualDate.getMonth(), manualDate.getDate(), 0, 0, 0, 0);
  const end = new Date(manualDate.getFullYear(), manualDate.getMonth(), manualDate.getDate(), 23, 59, 59, 999);
  return {
    startMs: start.getTime(),
    endMs: end.getTime(),
    isManual: true
  };
}

export function computeVisibleWindow(
  bounds: TimelineBounds,
  zoomRangeSeconds: number,
  playbackWindowEnd: Date | null
): TimelineWindow {
  const maxSpan = Math.max(60_000, bounds.endMs - bounds.startMs);
  const durationMs = Math.min(maxSpan, Math.max(60_000, (zoomRangeSeconds || 86400) * 1000));
  const rawEndMs = playbackWindowEnd !== null ? playbackWindowEnd.getTime() : bounds.endMs;
  const minEndMs = bounds.startMs + durationMs;
  const endMs = clamp(rawEndMs, minEndMs, bounds.endMs);
  return {
    startMs: endMs - durationMs,
    endMs,
    durationMs
  };
}

export function computeFutureOverlayPct(window: TimelineWindow, nowMs: number): number | null {
  if (nowMs >= window.endMs || window.durationMs <= 0) {
    return null;
  }
  if (nowMs <= window.startMs) {
    return 0;
  }
  return ((nowMs - window.startMs) / window.durationMs) * 100;
}

export function computeZoomedWindow(
  currentWindow: TimelineWindow,
  bounds: TimelineBounds,
  nextZoomSeconds: number,
  anchorRatio: number
): { zoomSeconds: number; windowEnd: Date | null } {
  const safeZoomSec = clamp(Math.round(nextZoomSeconds), TIMELINE_ZOOM_STEPS[0], 86400);
  const maxSpan = Math.max(60_000, bounds.endMs - bounds.startMs);
  const nextDurationMs = Math.min(maxSpan, safeZoomSec * 1000);
  const safeRatio = clamp(anchorRatio, 0, 1);

  const anchorMs = currentWindow.startMs + currentWindow.durationMs * safeRatio;
  const desiredEndMs = anchorMs + nextDurationMs * (1 - safeRatio);
  const clampedEndMs = clamp(desiredEndMs, bounds.startMs + nextDurationMs, bounds.endMs);

  const isAtLiveEdge = !bounds.isManual && Math.abs(bounds.endMs - clampedEndMs) < 1000;
  return {
    zoomSeconds: safeZoomSec,
    windowEnd: isAtLiveEdge ? null : new Date(clampedEndMs)
  };
}

export function computeRulerTicks(
  window: TimelineWindow,
  trackWidthPx: number,
  zoomRangeSeconds: number
): TimelineTick[] {
  const safeWidth = Math.max(240, trackWidthPx || 900);
  const durationSec = Math.max(1, window.durationMs / 1000);
  const minLabelSpacingPx = safeWidth < 520 ? 72 : 88;
  const maxMajorTicks = Math.max(2, Math.floor(safeWidth / minLabelSpacingPx));
  const minStepSec = durationSec / maxMajorTicks;

  const majorStepSec =
    MAJOR_STEP_CANDIDATES_SEC.find(candidate => candidate >= minStepSec) ??
    MAJOR_STEP_CANDIDATES_SEC[MAJOR_STEP_CANDIDATES_SEC.length - 1];
  const minorSubdivisions = majorStepSec >= 60 ? 4 : 2;
  const minorStepMs = Math.max(1000, Math.round((majorStepSec * 1000) / minorSubdivisions));

  // Align tick epochs to local midnight so 00:00 and clean hour boundaries land accurately
  const startDate = new Date(window.startMs);
  const anchorMidnightMs = new Date(
    startDate.getFullYear(),
    startDate.getMonth(),
    startDate.getDate(),
    0, 0, 0, 0
  ).getTime();

  const firstOffsetSteps = Math.floor((window.startMs - anchorMidnightMs) / minorStepMs);
  let cursorMs = anchorMidnightMs + firstOffsetSteps * minorStepMs;

  const ticks: TimelineTick[] = [];
  const showSeconds = zoomRangeSeconds <= 300 || majorStepSec < 60;

  while (cursorMs <= window.endMs + 1) {
    if (cursorMs >= window.startMs - 1) {
      const pct = clamp(((cursorMs - window.startMs) / window.durationMs) * 100, 0, 100);
      const stepIndex = Math.round((cursorMs - anchorMidnightMs) / minorStepMs);
      const isMajor = stepIndex % minorSubdivisions === 0;
      const d = new Date(cursorMs);
      const isDayBoundary =
        isMajor && d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;

      let label = '';
      if (isMajor) {
        label = isDayBoundary
          ? `${d.getDate()} ${MONTH_SHORT_ES[d.getMonth()]}`
          : formatClockLabel(d, showSeconds);
      }

      ticks.push({
        id: `${isMajor ? 'maj' : 'min'}-${cursorMs}`,
        leftPct: pct,
        label,
        isMajor,
        isDayBoundary
      });
    }
    cursorMs += minorStepMs;
  }

  return ticks;
}

export function getEventTimestampMs(event: EventRecord): number {
  if (typeof event.timestampMs === 'number' && Number.isFinite(event.timestampMs) && event.timestampMs > 0) {
    return event.timestampMs;
  }
  const parsed = new Date(event.timestamp).getTime();
  const safe = Number.isFinite(parsed) ? parsed : 0;
  if (safe > 0) {
    event.timestampMs = safe;
  }
  return safe;
}

export function filterAndSortTimelineEvents(
  events: readonly EventRecord[],
  selectedCameraNames: ReadonlySet<string>,
  searchQuery: string,
  analyticFilter: string
): EventRecord[] {
  const hasCamFilter = selectedCameraNames && selectedCameraNames.size > 0;
  const searchNorm = (searchQuery || '').trim().toLowerCase();
  const analyticNorm = (analyticFilter || '').trim().toLowerCase();
  const hasAnalyticFilter = analyticNorm.length > 0 && analyticNorm !== 'all';

  const filtered: EventRecord[] = [];
  for (const e of events) {
    if (!e || isExcludedEventAnalytic(e.analitica)) continue;
    if (hasCamFilter && !selectedCameraNames.has(e.nombreCamara)) continue;

    if (hasAnalyticFilter && (e.analitica || '').trim().toLowerCase() !== analyticNorm) {
      continue;
    }

    if (searchNorm) {
      const camMatch = (e.nombreCamara || '').toLowerCase().includes(searchNorm);
      const anaMatch = (e.analitica || '').toLowerCase().includes(searchNorm);
      if (!camMatch && !anaMatch) continue;
    }

    if (getEventTimestampMs(e) > 0) {
      filtered.push(e);
    }
  }

  filtered.sort((a, b) => getEventTimestampMs(a) - getEventTimestampMs(b));
  return filtered;
}

function lowerBoundByMs(sortedEvents: readonly EventRecord[], targetMs: number): number {
  let lo = 0;
  let hi = sortedEvents.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (getEventTimestampMs(sortedEvents[mid]) < targetMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

export function findNearestEventsBinary(
  sortedEvents: readonly EventRecord[],
  targetMs: number,
  halfWindowMs: number
): EventRecord[] {
  if (sortedEvents.length === 0) return [];
  const minMs = targetMs - halfWindowMs;
  const maxMs = targetMs + halfWindowMs;
  let idx = lowerBoundByMs(sortedEvents, minMs);
  const result: EventRecord[] = [];

  while (idx < sortedEvents.length) {
    const ev = sortedEvents[idx];
    const t = getEventTimestampMs(ev);
    if (t > maxMs) break;
    result.push(ev);
    idx++;
  }
  return result;
}

export function findPreviousEvent(
  sortedEvents: readonly EventRecord[],
  currentFlagId: string | null,
  pointerMs: number
): EventRecord | null {
  if (sortedEvents.length === 0) return null;

  if (currentFlagId) {
    const currentIdx = sortedEvents.findIndex(e => e.id === currentFlagId);
    if (currentIdx > 0) return sortedEvents[currentIdx - 1];
    if (currentIdx === 0) return sortedEvents[0];
  }

  // First event strictly before or at pointerMs (with 500ms tolerance)
  const upperIdx = lowerBoundByMs(sortedEvents, pointerMs + 500);
  if (upperIdx > 0) {
    return sortedEvents[upperIdx - 1];
  }
  return sortedEvents[0];
}

export function findNextEvent(
  sortedEvents: readonly EventRecord[],
  currentFlagId: string | null,
  pointerMs: number
): EventRecord | null {
  if (sortedEvents.length === 0) return null;

  if (currentFlagId) {
    const currentIdx = sortedEvents.findIndex(e => e.id === currentFlagId);
    if (currentIdx >= 0) {
      return currentIdx + 1 < sortedEvents.length ? sortedEvents[currentIdx + 1] : null;
    }
  }

  const idx = lowerBoundByMs(sortedEvents, pointerMs + 1);
  return idx < sortedEvents.length ? sortedEvents[idx] : null;
}

export function computeTimelineVisuals(
  sortedEvents: readonly EventRecord[],
  window: TimelineWindow,
  trackWidthPx: number,
  getColorFn: (analitica: string) => string,
  minClusterPx = 20
): TimelineVisuals {
  if (sortedEvents.length === 0 || window.durationMs <= 0) {
    return { clusters: [], densityBars: [] };
  }

  const safeWidth = Math.max(240, trackWidthPx || 900);
  const startIdx = lowerBoundByMs(sortedEvents, window.startMs);
  const bucketCount = clamp(Math.floor(safeWidth / 10), 24, 120);
  const bucketWidthPct = 100 / bucketCount;

  const bucketCounts = new Array<number>(bucketCount).fill(0);
  const bucketColorCounts: Array<Map<string, number>> = Array.from({ length: bucketCount }, () => new Map());

  interface RawFlagItem {
    event: EventRecord;
    ms: number;
    leftPct: number;
    color: string;
  }

  const visibleRaw: RawFlagItem[] = [];

  for (let i = startIdx; i < sortedEvents.length; i++) {
    const ev = sortedEvents[i];
    const ms = getEventTimestampMs(ev);
    if (ms > window.endMs) break;

    const leftPct = clamp(((ms - window.startMs) / window.durationMs) * 100, 0, 100);
    const color = getColorFn(ev.analitica);
    visibleRaw.push({ event: ev, ms, leftPct, color });

    const bucketIdx = Math.min(bucketCount - 1, Math.floor((leftPct / 100) * bucketCount));
    bucketCounts[bucketIdx] += 1;
    const map = bucketColorCounts[bucketIdx];
    map.set(color, (map.get(color) || 0) + 1);
  }

  if (visibleRaw.length === 0) {
    return { clusters: [], densityBars: [] };
  }

  // Density bars
  const maxBucketCount = Math.max(...bucketCounts, 1);
  const densityBars: TimelineDensityBar[] = [];
  for (let b = 0; b < bucketCount; b++) {
    const count = bucketCounts[b];
    if (count === 0) continue;
    let dominantColor = '#3b82f6';
    let bestCount = -1;
    bucketColorCounts[b].forEach((cCount, col) => {
      if (cCount > bestCount) {
        bestCount = cCount;
        dominantColor = col;
      }
    });
    const ratio = count / maxBucketCount;
    densityBars.push({
      id: b,
      leftPct: b * bucketWidthPct,
      widthPct: bucketWidthPct,
      intensity: 0.25 + ratio * 0.75,
      color: dominantColor,
      count
    });
  }

  // Pixel-distance clustering
  const thresholdPct = (minClusterPx / safeWidth) * 100;
  const clusters: TimelineFlagCluster[] = [];
  let currentGroup: RawFlagItem[] = [];

  const finalizeGroup = (group: RawFlagItem[]): TimelineFlagCluster => {
    const count = group.length;
    const avgPct = group.reduce((sum, item) => sum + item.leftPct, 0) / count;
    const minMs = group[0].ms;
    const maxMs = group[count - 1].ms;
    const mainEvent = group[count - 1].event;

    const colorFreq = new Map<string, number>();
    for (const g of group) {
      colorFreq.set(g.color, (colorFreq.get(g.color) || 0) + 1);
    }
    const sortedColors = Array.from(colorFreq.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([c]) => c);

    return {
      id: mainEvent.id,
      event: mainEvent,
      leftPct: avgPct,
      color: sortedColors[0] || group[0].color,
      colors: sortedColors.slice(0, 3),
      isMixed: sortedColors.length > 1,
      count,
      minMs,
      maxMs,
      events: group.map(g => g.event)
    };
  };

  for (const item of visibleRaw) {
    if (currentGroup.length === 0) {
      currentGroup.push(item);
    } else if (item.leftPct - currentGroup[0].leftPct <= thresholdPct) {
      currentGroup.push(item);
    } else {
      clusters.push(finalizeGroup(currentGroup));
      currentGroup = [item];
    }
  }
  if (currentGroup.length > 0) {
    clusters.push(finalizeGroup(currentGroup));
  }

  return { clusters, densityBars };
}

export function computeClusterAutoZoom(
  cluster: TimelineFlagCluster,
  bounds: TimelineBounds,
  currentZoomSec: number
): { zoomSeconds: number; windowEnd: Date } | null {
  if (cluster.count <= 1) return null;
  const spanMs = Math.max(0, cluster.maxMs - cluster.minMs);
  if (currentZoomSec <= TIMELINE_ZOOM_STEPS[0] || (spanMs <= 2000 && currentZoomSec <= 300)) {
    return null;
  }

  // Pick a zoom strictly finer than currentZoomSec that can frame the cluster with 35% breathing room
  const desiredDurationMs = Math.max(60_000, spanMs * 1.5);
  const finerSteps = TIMELINE_ZOOM_STEPS.filter(s => s < currentZoomSec);
  if (finerSteps.length === 0) return null;

  let chosenZoomSec = finerSteps.find(s => s * 1000 >= desiredDurationMs);
  if (chosenZoomSec === undefined) {
    chosenZoomSec = finerSteps[finerSteps.length - 1];
  }

  const maxSpan = Math.max(60_000, bounds.endMs - bounds.startMs);
  const nextDurationMs = Math.min(maxSpan, chosenZoomSec * 1000);
  const centerMs = (cluster.minMs + cluster.maxMs) / 2;
  const desiredEndMs = centerMs + nextDurationMs / 2;
  const clampedEndMs = clamp(desiredEndMs, bounds.startMs + nextDurationMs, bounds.endMs);

  return {
    zoomSeconds: chosenZoomSec,
    windowEnd: new Date(clampedEndMs)
  };
}

export function formatLiveOffsetLabel(
  playbackMode: 'live' | 'playback',
  pointerMs: number,
  nowMs: number
): string {
  if (playbackMode === 'live') {
    return 'EN VIVO';
  }
  const diffSec = Math.max(0, Math.round((nowMs - pointerMs) / 1000));
  if (diffSec < 60) {
    return `-${diffSec}s`;
  }
  if (diffSec < 3600) {
    const m = Math.floor(diffSec / 60);
    const s = diffSec % 60;
    return s > 0 ? `-${m}m ${s}s` : `-${m}m`;
  }
  if (diffSec < 86400) {
    const h = Math.floor(diffSec / 3600);
    const m = Math.floor((diffSec % 3600) / 60);
    return m > 0 ? `-${h}h ${m}m` : `-${h}h`;
  }
  const d = Math.floor(diffSec / 86400);
  return `-${d}d`;
}

