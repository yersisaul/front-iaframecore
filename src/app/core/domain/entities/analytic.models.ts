import { normalizeAnalyticType, stripDiacritics } from '../../utils/analytic-display.util';
import type { EventRecord } from './event.models';
import { getSceneRuleTitle, isSceneRuleAnalytic } from './scene-rule.models';

export { getSceneRuleDisplayName, getSceneRuleTitle, isSceneRuleAnalytic } from './scene-rule.models';
export * from './analytic-geometry.models';
export * from './analytic-params.models';

export interface AnalyticTargetCamera {
  camera_id: string;
  camera_name: string;
}

export interface AnalyticDetectionClass {
  class_index: number;
  class_name: string;
  list_id?: string;
}

export interface AnalyticDTO {
  analytic_id: string;
  fingerprint_host: string;
  analytic_type: string;
  analytic_status: string; // 'active' | 'inactive'
  target_cameras: AnalyticTargetCamera[];
  detection_classes: AnalyticDetectionClass[];
  parameters: Record<string, any>;
  geometric_objects: Record<string, any>;
  acciones: Record<string, any>;
}

export interface Analytic {
  id: string;
  hostFingerprint: string;
  type: string;
  status: string; // 'active' | 'inactive'
  targetCameraIds: string[];
  targetCameraNames: string[];
  detectionClasses: string[];
  detection_classes?: AnalyticDetectionClass[];
  parameters?: Record<string, any>;
  geometricObjects?: Record<string, any>;
  acciones?: Record<string, any>;
}

/** Tipo de la acción programada que avisa en pantalla (guardada con sufijo de secuencia: «Ventana emergente-00»). */
const POPUP_ACTION_TYPE = 'Ventana emergente';

/** La analítica tiene programada la acción «Ventana emergente». */
export function hasPopupAction(analytic: Pick<Analytic, 'acciones'>): boolean {
  return Object.values(analytic.acciones ?? {}).some(
    action => typeof action?.tipo === 'string' && action.tipo.startsWith(POPUP_ACTION_TYPE)
  );
}

/**
 * El evento debe avisarse con una ventana emergente. El evento no trae el id de su analítica ni sus acciones: se cruza
 * por cámara y tipo (en reglas de escena, también por nombre de la regla). Con varias analíticas del mismo tipo en la
 * cámara cuentan las activas, y basta con que una tenga la acción.
 */
export function eventTriggersPopup(
  analytics: readonly Analytic[],
  event: Pick<EventRecord, 'analitica' | 'idCamara' | 'nombreCamara'>
): boolean {
  const sameType = analytics.filter(analytic => isEventOfAnalytic(event.analitica, analytic));
  const byCameraId = sameType.filter(analytic => includesText(analytic.targetCameraIds, event.idCamara));
  const onCamera = byCameraId.length > 0
    ? byCameraId
    : sameType.filter(analytic => includesText(analytic.targetCameraNames, event.nombreCamara));
  const active = onCamera.filter(analytic => analytic.status === 'active');
  return (active.length > 0 ? active : onCamera).some(hasPopupAction);
}

function isEventOfAnalytic(eventAnalytic: string, analytic: Analytic): boolean {
  if (!eventAnalytic || normalizeAnalyticType(eventAnalytic) !== normalizeAnalyticType(analytic.type)) {
    return false;
  }
  if (!isSceneRuleAnalytic(eventAnalytic)) {
    return true;
  }
  const ruleTitle = comparableText(getSceneRuleTitle({ type: eventAnalytic, parameters: {} }));
  return !ruleTitle || ruleTitle === comparableText(getSceneRuleTitle(analytic));
}

function includesText(values: readonly string[], value: string): boolean {
  const target = comparableText(value);
  return target !== '' && values.some(candidate => comparableText(candidate) === target);
}

function comparableText(value: string | null | undefined): string {
  return stripDiacritics(value ?? '').trim().toLowerCase();
}

export class AnalyticMapper {
  static toDomain(dto: AnalyticDTO): Analytic {
    return {
      id: dto.analytic_id,
      hostFingerprint: dto.fingerprint_host,
      type: dto.analytic_type,
      status: dto.analytic_status,
      targetCameraIds: (dto.target_cameras || []).map(c => c.camera_id),
      targetCameraNames: (dto.target_cameras || []).map(c => c.camera_name),
      detectionClasses: (dto.detection_classes || []).map((d: any) => {
        if (typeof d === 'string') return d.trim();
        if (d && typeof d === 'object') {
          return (d.class_name || d.className || d.name || (d.class_index !== undefined ? String(d.class_index) : '')).trim();
        }
        return String(d || '').trim();
      }).filter(name => Boolean(name)),
      detection_classes: dto.detection_classes || [],
      parameters: dto.parameters || {},
      geometricObjects: dto.geometric_objects || {},
      acciones: dto.acciones || {},
    };
  }
}
