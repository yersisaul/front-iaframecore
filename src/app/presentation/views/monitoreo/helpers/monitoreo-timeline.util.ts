import { EventRecord, isExcludedEventAnalytic } from '../../../../core/domain/entities/event.models';
import { GridSlot } from '../../../../core/services/monitoring-state.service';

export interface AiBoundingBox {
  top: number;
  left: number;
  width: number;
  height: number;
  label: string;
  color: string;
}

export function computeTimelineDayBounds(
  manualDate: Date | null,
  now: Date
): { start: Date; end: Date; isManual: boolean } {
  if (!manualDate) {
    return {
      start: new Date(now.getTime() - 24 * 3600 * 1000),
      end: now,
      isManual: false
    };
  }
  return {
    start: new Date(manualDate.getFullYear(), manualDate.getMonth(), manualDate.getDate(), 0, 0, 0, 0),
    end: new Date(manualDate.getFullYear(), manualDate.getMonth(), manualDate.getDate(), 23, 59, 59, 999),
    isManual: true
  };
}

export function computeTimelineRange(
  bounds: { start: Date; end: Date },
  zoomRangeSeconds: number,
  playbackWindowEnd: Date | null
): { start: Date; end: Date } {
  const zoom = Math.min(86400 * 1000, zoomRangeSeconds * 1000);
  const rawEndMs = playbackWindowEnd !== null ? playbackWindowEnd.getTime() : bounds.end.getTime();
  const minEndMs = bounds.start.getTime() + zoom;
  const maxEndMs = bounds.end.getTime();
  const endMs = Math.max(minEndMs, Math.min(maxEndMs, rawEndMs));
  return { start: new Date(endMs - zoom), end: new Date(endMs) };
}

export function findPlaybackSnapshotForCamera(
  events: EventRecord[],
  cameraName: string,
  pointerMs: number,
  fallbackLatest: EventRecord | null
): EventRecord | null {
  const nameLower = cameraName.toLowerCase();
  let bestMatch: EventRecord | null = null;
  let maxMs = -1;

  for (const e of events) {
    if (isExcludedEventAnalytic(e.analitica)) continue;
    const matchesName = e.nombreCamara && e.nombreCamara.toLowerCase() === nameLower;
    const matchesId = e.idCamara && e.idCamara === cameraName;
    if (!matchesName && !matchesId) continue;

    const t = e.timestampMs || (e.timestampMs = new Date(e.timestamp).getTime());
    if (t <= pointerMs + 1000 && t > maxMs) {
      maxMs = t;
      bestMatch = e;
    }
  }

  const safeFallback = fallbackLatest && !isExcludedEventAnalytic(fallbackLatest.analitica) ? fallbackLatest : null;
  return bestMatch ?? safeFallback;
}

export function filterMonitoringEvents(options: {
  events: EventRecord[];
  selectedCameraNames: Set<string>;
  search: string;
  analytic: string;
  desde: Date | null;
  hasta: Date | null;
  playbackMode: 'live' | 'playback';
  pointerMs: number;
  gridSlots: GridSlot[];
}): EventRecord[] {
  let list = options.events.filter(e => !isExcludedEventAnalytic(e.analitica));

  if (options.selectedCameraNames.size > 0) {
    list = list.filter(e => options.selectedCameraNames.has(e.nombreCamara));
  }

  if (options.playbackMode === 'playback') {
    list = list.filter(e => (e.timestampMs || (e.timestampMs = new Date(e.timestamp).getTime())) <= options.pointerMs);
  }

  const search = options.search.trim().toLowerCase();
  if (search) {
    const matchingCanvasCameraNames = new Set<string>();
    for (const slot of options.gridSlots) {
      if (slot.camera && slot.camera.name.toLowerCase().includes(search)) {
        matchingCanvasCameraNames.add(slot.camera.name);
      }
    }
    list = list.filter(
      e => matchingCanvasCameraNames.has(e.nombreCamara) || e.nombreCamara.toLowerCase().includes(search)
    );
  }

  if (options.analytic && options.analytic !== 'all') {
    const targetAnalytic = options.analytic.toLowerCase();
    list = list.filter(e => e.analitica.toLowerCase() === targetAnalytic);
  }

  if (options.desde) {
    const desdeMs = options.desde.getTime();
    list = list.filter(e => (e.timestampMs || (e.timestampMs = new Date(e.timestamp).getTime())) >= desdeMs);
  }

  if (options.hasta) {
    const hastaMs = options.hasta.getTime();
    list = list.filter(e => (e.timestampMs || (e.timestampMs = new Date(e.timestamp).getTime())) <= hastaMs);
  }

  return list;
}

export function buildSimulatedAiBoundingBoxes(
  slots: GridSlot[],
  activeOverlays: Record<string, boolean>,
  isFeedPaused: (cameraName: string) => boolean,
  timeMs: number
): Record<string, AiBoundingBox> {
  const step = Math.floor(timeMs / 3000);
  const boxes: Record<string, AiBoundingBox> = {};

  slots.forEach((s, idx) => {
    if (!s.camera) return;
    const name = s.camera.name;
    if (!activeOverlays[name] || isFeedPaused(name)) return;

    const isVeh = name.toLowerCase().includes('vehiculo') || name.toLowerCase().includes('porton') || idx % 2 === 0;
    const offset = (step + idx) % 3;

    let top = 25;
    let left = 20;
    let width = 30;
    let height = 45;
    let label = 'Persona 92%';
    let color = 'var(--color-personas)';

    if (isVeh) {
      label = 'Vehículo 96%';
      color = 'var(--color-vehiculos)';
      if (offset === 0) { left = 15; top = 40; width = 45; height = 35; }
      else if (offset === 1) { left = 40; top = 30; width = 40; height = 38; }
      else { left = 30; top = 45; width = 42; height = 32; }
    } else {
      label = 'Rostro 91%';
      color = 'var(--color-rostros)';
      if (offset === 0) { left = 35; top = 20; width = 20; height = 25; }
      else if (offset === 1) { left = 55; top = 25; width = 22; height = 26; }
      else { left = 45; top = 15; width = 18; height = 24; }
    }

    boxes[name] = { top, left, width, height, label, color };
  });

  return boxes;
}

