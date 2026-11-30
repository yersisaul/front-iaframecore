import { parseUtcDate } from '../../utils/date-utils';

export interface ScheduleAnalyticRef {
  parameters?: Record<string, any> | null;
}

export interface ScheduleAnalytic {
  id_analytic: string;
}

export interface Schedule {
  id: string;
  name: string;
  hostFingerprint: string;
  analyticIds: string[]; // Extracted from analytics_ids
  start: Date;           // Parsed from timestamp_inicio
  end: Date;             // Parsed from timestamp_fin
  frequency: string;
  status: string;        // 'activo' | 'inactivo' etc.
}

export interface ScheduleDTO {
  schedule_id: string;
  nombre: string;
  fingerprint_host: string;
  analytics_ids: ScheduleAnalytic[];
  timestamp_inicio: string;
  timestamp_fin: string;
  frecuencia: string;
  estado: string;
}

/** Cuerpo del PUT de un horario (fechas en hora local «dd/mm/aaaa hh:mm», como las devuelve el backend). */
export interface ScheduleUpdateRequest {
  nombre: string;
  fingerprint_host: string;
  analytics_ids: ScheduleAnalytic[];
  timestamp_inicio: string;
  timestamp_fin: string;
  frecuencia: string;
  estado: string;
}

const pad2 = (num: number) => num.toString().padStart(2, '0');

/** Fecha de un horario en el formato del backend: «dd/mm/aaaa hh:mm» en hora local. */
export function formatScheduleTimestamp(date: Date): string {
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

const formatShortDate = (date: Date) =>
  `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear().toString().slice(-2)}`;

/** Fechas del horario en corto: «dd/mm/aa» o «dd/mm/aa al dd/mm/aa». */
export function formatScheduleDateRange(schedule: Pick<Schedule, 'start' | 'end'>): string {
  const start = formatShortDate(schedule.start);
  const end = formatShortDate(schedule.end);
  return start === end ? start : `${start} al ${end}`;
}

/** Franja horaria en corto: «hh:mm a hh:mm». */
export function formatScheduleTimeRange(schedule: Pick<Schedule, 'start' | 'end'>): string {
  const { start, end } = schedule;
  return `${pad2(start.getHours())}:${pad2(start.getMinutes())} a ${pad2(end.getHours())}:${pad2(end.getMinutes())}`;
}

function getAnalyticScheduleHint(analytic: ScheduleAnalyticRef): string | null {
  const params = analytic.parameters || {};
  const raw =
    params['horario'] ||
    params['Horario'] ||
    params['schedule'] ||
    params['horario_nombre'] ||
    params['schedule_name'] ||
    params['schedule_id'];
  if (!raw) return null;
  const trimmed = String(raw).trim();
  return trimmed && trimmed.toLowerCase() !== 'sin horario' ? trimmed.toLowerCase() : null;
}

/** Comprueba si una analítica está asociada a un horario (por ID o por el parámetro heredado `horario`). */
export function isAnalyticInSchedule(
  analytic: ({ id: string } & ScheduleAnalyticRef) | null | undefined,
  schedule: Schedule | null | undefined
): boolean {
  if (!analytic || !schedule) return false;
  if (schedule.analyticIds?.includes(analytic.id)) return true;
  const target = getAnalyticScheduleHint(analytic);
  if (!target) return false;
  return schedule.id.toLowerCase() === target || schedule.name.toLowerCase().trim() === target;
}

/** Encuentra el horario asociado a una analítica (prioriza `analyticIds` y luego el parámetro `horario`). */
export function findScheduleForAnalytic(
  analytic: ({ id: string } & ScheduleAnalyticRef) | null | undefined,
  schedulesList: Schedule[]
): Schedule | undefined {
  if (!analytic || !schedulesList || schedulesList.length === 0) return undefined;
  const byId = schedulesList.find(s => s.analyticIds?.includes(analytic.id));
  if (byId) return byId;
  const target = getAnalyticScheduleHint(analytic);
  if (!target) return undefined;
  return schedulesList.find(s => s.id.toLowerCase() === target || s.name.toLowerCase().trim() === target);
}

export class ScheduleMapper {
  static toDomain(dto: ScheduleDTO): Schedule {
    let mappedStatus = dto.estado || '';
    if (mappedStatus === 'active') {
      mappedStatus = 'activo';
    } else if (mappedStatus === 'inactive') {
      mappedStatus = 'inactivo';
    }

    return {
      id: dto.schedule_id,
      name: dto.nombre,
      hostFingerprint: dto.fingerprint_host,
      analyticIds: (dto.analytics_ids || []).map(a => a.id_analytic),
      start: parseUtcDate(dto.timestamp_inicio),
      end: parseUtcDate(dto.timestamp_fin),
      frequency: dto.frecuencia ? dto.frecuencia.trim().toLowerCase() : '',
      status: mappedStatus
    };
  }

  /** El horario tal cual, con las analíticas indicadas. */
  static toUpdateRequest(schedule: Schedule, analyticIds: string[]): ScheduleUpdateRequest {
    return {
      nombre: schedule.name,
      fingerprint_host: schedule.hostFingerprint || '',
      analytics_ids: analyticIds.map(id => ({ id_analytic: id })),
      timestamp_inicio: formatScheduleTimestamp(schedule.start),
      timestamp_fin: formatScheduleTimestamp(schedule.end),
      frecuencia: schedule.frequency,
      estado: schedule.status
    };
  }
}
