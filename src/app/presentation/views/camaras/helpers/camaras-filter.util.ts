import { Analytic } from '../../../../core/domain/entities/analytic.models';
import { Camera } from '../../../../core/domain/entities/camera.models';
import { Host } from '../../../../core/domain/entities/host.models';
import { Schedule, isAnalyticInSchedule } from '../../../../core/domain/entities/schedule.models';
import { normalizeAnalyticType } from '../../../../core/utils/analytic-display.util';
import { getCameraEffectiveStatus } from '../../../../core/utils/camera-status.utils';

export interface ActiveScheduleInfo {
  hasFilter: boolean;
  relatedAnalyticIds: Set<string>;
  activeAnalyticIds: Set<string>;
  camerasWithActiveSched: Set<string>;
}

export interface CameraFilterCriteria {
  hostId: string | null;
  term: string;
  status: string[];
  hostFilter: string[];
  streamType: string[];
  decoder: string[];
  analyticType: string[];
  schedule: string[];
  hosts: Host[];
  rawAnalyticsByCameraId: Map<string, Analytic[]>;
  activeScheduleInfo: ActiveScheduleInfo;
}

export interface CameraFilterOptionsResult {
  status: string[];
  statusCounts: Record<string, number>;
  totalCount: number;
  hosts: { fingerprint: string; name: string }[];
  streamType: string[];
  decoder: string[];
  analyticType: string[];
  analyticCounts: Record<string, number>;
  schedules: Schedule[];
  scheduleCounts: Record<string, number>;
}

const CAMERA_STATUS_ORDER = ['Online', 'Degraded', 'Recovering', 'Pending', 'Offline'];

export function computeActiveScheduleInfo(
  schedIds: string[],
  schedules: Schedule[],
  analytics: Analytic[],
  rawAnalyticsByCameraId: Map<string, Analytic[]>
): ActiveScheduleInfo {
  if (schedIds.length === 0) {
    return {
      hasFilter: false,
      relatedAnalyticIds: new Set<string>(),
      activeAnalyticIds: new Set<string>(),
      camerasWithActiveSched: new Set<string>()
    };
  }
  const schedSet = new Set(schedIds);
  const selectedSchedules = schedules.filter(s => schedSet.has(s.id));
  const relatedAnalyticIds = new Set<string>();
  const activeAnalyticIds = new Set<string>();

  for (const a of analytics) {
    if (!selectedSchedules.some(s => isAnalyticInSchedule(a, s))) continue;
    relatedAnalyticIds.add(a.id);
    const st = (a.status || '').trim().toLowerCase();
    if (st === 'active' || st === 'online' || st === 'activo') {
      activeAnalyticIds.add(a.id);
    }
  }

  const camerasWithActiveSched = new Set<string>();
  for (const [camId, camAnalytics] of rawAnalyticsByCameraId.entries()) {
    if (camAnalytics.some(a => activeAnalyticIds.has(a.id))) {
      camerasWithActiveSched.add(camId);
    }
  }

  return { hasFilter: true, relatedAnalyticIds, activeAnalyticIds, camerasWithActiveSched };
}

export function sortCameraAnalyticsMap(
  rawMap: Map<string, Analytic[]>,
  activeScheduleInfo: ActiveScheduleInfo,
  isActiveFn: (a: Analytic) => boolean,
  getLabelFn: (type: string) => string,
  getClassesLabelFn: (a: Analytic) => string | null
): Map<string, Analytic[]> {
  const { hasFilter, relatedAnalyticIds } = activeScheduleInfo;
  const result = new Map<string, Analytic[]>();

  for (const [camId, list] of rawMap.entries()) {
    if (list.length <= 1) {
      result.set(camId, list);
      continue;
    }

    const sorted = [...list].sort((a, b) => {
      const activeA = isActiveFn(a);
      const activeB = isActiveFn(b);

      if (hasFilter) {
        const schedA = relatedAnalyticIds.has(a.id);
        const schedB = relatedAnalyticIds.has(b.id);

        const rankA = (schedA ? 0 : 2) + (activeA ? 0 : 1);
        const rankB = (schedB ? 0 : 2) + (activeB ? 0 : 1);
        if (rankA !== rankB) return rankA - rankB;
      } else if (activeA !== activeB) {
        return activeA ? -1 : 1;
      }

      const cmp = getLabelFn(a.type).localeCompare(getLabelFn(b.type), undefined, {
        numeric: true,
        sensitivity: 'base'
      });
      if (cmp !== 0) return cmp;

      const classA = getClassesLabelFn(a) || '';
      const classB = getClassesLabelFn(b) || '';
      return classA.localeCompare(classB, undefined, { numeric: true, sensitivity: 'base' });
    });

    result.set(camId, sorted);
  }

  return result;
}

export function cameraMatchesCriteria(c: Camera, criteria: CameraFilterCriteria): boolean {
  if (criteria.hostId && c.hostFingerprint !== criteria.hostId) return false;
  if (!criteria.hostId && criteria.hostFilter.length > 0 && !criteria.hostFilter.includes(c.hostFingerprint)) {
    return false;
  }

  if (criteria.term) {
    const matchesName = c.name.toLowerCase().includes(criteria.term);
    const matchesId = c.id.toLowerCase().includes(criteria.term);
    const matchesNxId = !!(c.nxId && c.nxId.toLowerCase().includes(criteria.term));
    if (!matchesName && !matchesId && !matchesNxId) return false;
  }

  if (criteria.status.length > 0) {
    const effLower = getCameraEffectiveStatus(c, criteria.hosts).toLowerCase();
    const matchesStatus = criteria.status.some(s => {
      const sLower = s.toLowerCase();
      if (sLower === 'active' || sLower === 'online') return effLower === 'online';
      if (sLower === 'inactive' || sLower === 'offline') return effLower === 'offline';
      return effLower === sLower;
    });
    if (!matchesStatus) return false;
  }

  if (criteria.streamType.length > 0 && !criteria.streamType.some(s => s.toLowerCase() === c.streamType.toLowerCase())) {
    return false;
  }

  if (criteria.decoder.length > 0 && !criteria.decoder.some(d => d.toLowerCase() === c.decoder.toLowerCase())) {
    return false;
  }

  if (criteria.analyticType.length > 0) {
    const cameraAnalytics = criteria.rawAnalyticsByCameraId.get(c.id) || [];
    const hasAnyAnalytic = cameraAnalytics.some(a =>
      criteria.analyticType.some(at => normalizeAnalyticType(a.type) === normalizeAnalyticType(at))
    );
    if (!hasAnyAnalytic) return false;
  }

  if (criteria.schedule.length > 0) {
    const cameraAnalytics = criteria.rawAnalyticsByCameraId.get(c.id) || [];
    const relatedIds = criteria.activeScheduleInfo.relatedAnalyticIds;
    if (!cameraAnalytics.some(a => relatedIds.has(a.id))) return false;
  }

  return true;
}

export function buildCameraFilterOptions(
  scopedCameras: Camera[],
  allAnalytics: Analytic[],
  allSchedules: Schedule[],
  baseCriteria: CameraFilterCriteria,
  getHostName: (fp: string) => string
): CameraFilterOptionsResult {
  const streams = new Set<string>();
  const decoders = new Set<string>();
  const hostsSet = new Set<string>();

  scopedCameras.forEach(c => {
    if (c.streamType) streams.add(c.streamType);
    if (c.decoder) decoders.add(c.decoder);
    if (c.hostFingerprint) hostsSet.add(c.hostFingerprint);
  });

  const camerasForStatus = scopedCameras.filter(c =>
    cameraMatchesCriteria(c, { ...baseCriteria, status: [] })
  );
  const statusCounts: Record<string, number> = {};
  camerasForStatus.forEach(c => {
    const effStatus = getCameraEffectiveStatus(c, baseCriteria.hosts);
    statusCounts[effStatus] = (statusCounts[effStatus] || 0) + 1;
  });

  const hostOptions = Array.from(hostsSet)
    .map(fp => ({ fingerprint: fp, name: getHostName(fp) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const camerasForAnalytic = scopedCameras.filter(c =>
    cameraMatchesCriteria(c, { ...baseCriteria, analyticType: [] })
  );
  const cameraIdsForAnalytic = new Set(camerasForAnalytic.map(c => c.id));

  const uniqueAnalytics = new Set<string>();
  const analyticCounts: Record<string, number> = {};
  const analyticsList = baseCriteria.hostId
    ? allAnalytics.filter(a => a.hostFingerprint === baseCriteria.hostId)
    : allAnalytics;

  analyticsList.forEach(a => {
    if (!a.type) return;
    const norm = normalizeAnalyticType(a.type);
    uniqueAnalytics.add(norm);
    if ((a.targetCameraIds || []).some(id => cameraIdsForAnalytic.has(id))) {
      analyticCounts[norm] = (analyticCounts[norm] || 0) + 1;
    } else if (analyticCounts[norm] === undefined) {
      analyticCounts[norm] = 0;
    }
  });

  const schedulesList = baseCriteria.hostId
    ? allSchedules.filter(
        s => !s.hostFingerprint || s.hostFingerprint === '' || s.hostFingerprint.toLowerCase() === baseCriteria.hostId!.toLowerCase()
      )
    : allSchedules;
  const sortedSchedules = [...schedulesList].sort((a, b) => a.name.localeCompare(b.name));

  const camerasForSchedule = scopedCameras.filter(c =>
    cameraMatchesCriteria(c, { ...baseCriteria, schedule: [] })
  );
  const scheduleCameraCounts: Record<string, number> = {};
  sortedSchedules.forEach(s => {
    let count = 0;
    camerasForSchedule.forEach(c => {
      const camAnalytics = baseCriteria.rawAnalyticsByCameraId.get(c.id) || [];
      if (camAnalytics.some(a => isAnalyticInSchedule(a, s))) {
        count++;
      }
    });
    scheduleCameraCounts[s.id] = count;
  });

  const dynamicStatuses = Object.keys(statusCounts).filter(st => (statusCounts[st] || 0) > 0);
  const sortedStatuses = dynamicStatuses.sort((a, b) => {
    const idxA = CAMERA_STATUS_ORDER.indexOf(a);
    const idxB = CAMERA_STATUS_ORDER.indexOf(b);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.localeCompare(b);
  });

  return {
    status: sortedStatuses,
    statusCounts,
    totalCount: camerasForStatus.length,
    hosts: hostOptions,
    streamType: Array.from(streams).sort(),
    decoder: Array.from(decoders).sort(),
    analyticType: Array.from(uniqueAnalytics).sort(),
    analyticCounts,
    schedules: sortedSchedules,
    scheduleCounts: scheduleCameraCounts
  };
}

export function filterAndSortCameras(
  cameras: Camera[],
  criteria: CameraFilterCriteria,
  sortBy: 'name' | 'host',
  sortDirection: 'asc' | 'desc',
  getHostName: (fp: string) => string
): Camera[] {
  const filtered = cameras.filter(c => cameraMatchesCriteria(c, criteria));
  const { term, schedule, activeScheduleInfo } = criteria;

  return filtered.sort((a, b) => {
    if (schedule.length > 0) {
      const hasActiveSchedA = activeScheduleInfo.camerasWithActiveSched.has(a.id);
      const hasActiveSchedB = activeScheduleInfo.camerasWithActiveSched.has(b.id);
      if (hasActiveSchedA !== hasActiveSchedB) {
        return hasActiveSchedA ? -1 : 1;
      }
    }

    if (term) {
      const getSearchPriority = (cam: Camera): number => {
        if (cam.name.toLowerCase().includes(term)) return 3;
        if (cam.id.toLowerCase().includes(term)) return 2;
        if (cam.nxId && cam.nxId.toLowerCase().includes(term)) return 1;
        return 0;
      };
      const prioDiff = getSearchPriority(b) - getSearchPriority(a);
      if (prioDiff !== 0) return prioDiff;
    }

    if (sortBy === 'host') {
      const cmpHost = getHostName(a.hostFingerprint).localeCompare(getHostName(b.hostFingerprint), undefined, {
        numeric: true,
        sensitivity: 'base'
      });
      if (cmpHost !== 0) return sortDirection === 'asc' ? cmpHost : -cmpHost;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    }

    const cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    return sortDirection === 'asc' ? cmp : -cmp;
  });
}

