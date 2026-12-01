import type { Analytic, AnalyticDTO } from './analytic.models';
import { type PointXY, roundNormalizedCoord } from '../../utils/canvas-geometry.util';
import { flattenHttpErrorDetail } from '../../utils/http-error.util';

export const SCENE_RULE_ANALYTIC_TYPE = 'Regla de escena';

/** Regla DSL v1: el front la trata como JSON opaco (la valida y la interpreta el backend). */
export type SceneRuleDsl = Record<string, unknown>;

export type NormalizedPoint = PointXY;

export interface SceneZone {
  nombre: string;
  tipo: string;
  puntos: NormalizedPoint[];
}

export interface SceneZoneCalibration {
  puntos: NormalizedPoint[];
  ancho_m: number;
  largo_m: number;
}

/** Largo máximo del nombre de una zona. */
export const SCENE_ZONE_NAME_MAX = 200;

/** Medidas reales por defecto del cuadrilátero de calibración del suelo (metros). */
export const SCENE_ZONE_CALIBRATION_DEFAULTS = { widthM: 3.5, lengthM: 10 } as const;

export interface SceneZoneMap {
  version: 1;
  catalogo: 1;
  zonas: SceneZone[];
  calibracion?: SceneZoneCalibration | null;
}

export interface SceneZonesUpdateRequest {
  scene_zones: SceneZoneMap | null;
}

/** Zona en edición (lo que necesitan la validación y el mapa que se guarda). */
export interface SceneZoneDraft {
  nombre: string;
  tipo: string;
  puntos: NormalizedPoint[];
  isClosed: boolean;
}

/** Calibración en edición: puntos marcados en el suelo y sus medidas reales. */
export interface SceneZoneCalibrationDraft {
  puntos: NormalizedPoint[];
  anchoM: number;
  largoM: number;
}

export interface SceneZonesValidation {
  /** Mensajes por índice de zona (solo las zonas con errores). */
  zoneErrors: Record<number, string[]>;
  calibrationError: string | null;
}

const roundPoint = (p: NormalizedPoint): NormalizedPoint => ({ x: roundNormalizedCoord(p.x), y: roundNormalizedCoord(p.y) });

/**
 * Reglas para guardar el mapa de zonas: cada zona cerrada (>= 3 puntos), con nombre único (sin distinguir
 * mayúsculas) y tipo; la calibración, si se marca, con 4 puntos y medidas mayores a 0.
 */
export function validateSceneZones(zones: SceneZoneDraft[], calibration: SceneZoneCalibrationDraft): SceneZonesValidation {
  const zoneErrors: Record<number, string[]> = {};
  const addError = (index: number, message: string) => {
    const list = (zoneErrors[index] ??= []);
    if (!list.includes(message)) list.push(message);
  };
  const seenNames = new Map<string, number>();

  zones.forEach((zone, index) => {
    if (!zone.isClosed || zone.puntos.length < 3) {
      addError(index, 'El polígono debe cerrarse con al menos 3 puntos.');
    }
    const name = zone.nombre.trim();
    if (!name) {
      addError(index, 'El nombre de la zona es obligatorio.');
    } else {
      const firstIndex = seenNames.get(name.toLowerCase());
      if (firstIndex === undefined) {
        seenNames.set(name.toLowerCase(), index);
      } else {
        const message = `El nombre «${name}» está duplicado.`;
        addError(firstIndex, message);
        addError(index, message);
      }
    }
    if (!zone.tipo.trim()) {
      addError(index, 'Selecciona un tipo de zona del catálogo.');
    }
  });

  const calPoints = calibration.puntos.length;
  let calibrationError: string | null = null;
  if (calPoints > 0 && calPoints < 4) {
    calibrationError = 'La calibración requiere exactamente 4 puntos en el suelo (o quita la calibración).';
  } else if (calPoints === 4 && !(calibration.anchoM > 0 && calibration.largoM > 0)) {
    calibrationError = 'El ancho y largo de calibración deben ser mayores a 0 metros.';
  }

  return { zoneErrors, calibrationError };
}

/** Mapa de zonas que se guarda: zonas cerradas, coordenadas a 4 decimales y la calibración si está completa. */
export function toSceneZoneMap(zones: SceneZoneDraft[], calibration: SceneZoneCalibrationDraft): SceneZoneMap | null {
  const closed = zones.filter(z => z.isClosed && z.puntos.length >= 3);
  if (closed.length === 0) {
    return null;
  }
  const map: SceneZoneMap = {
    version: 1,
    catalogo: 1,
    zonas: closed.map(z => ({ nombre: z.nombre.trim(), tipo: z.tipo.trim(), puntos: z.puntos.map(roundPoint) }))
  };
  if (calibration.puntos.length === 4 && calibration.anchoM > 0 && calibration.largoM > 0) {
    map.calibracion = {
      puntos: calibration.puntos.map(roundPoint),
      ancho_m: calibration.anchoM,
      largo_m: calibration.largoM
    };
  }
  return map;
}

export interface SceneRuleTemplateParam {
  clave: string;
  etiqueta: string;
  tipo: 'entero' | 'numero' | string[];
  defecto?: any;
  minimo?: number | null;
  maximo?: number | null;
}

export interface SceneRuleCatalogTemplate {
  titulo: string;
  descripcion: string;
  parametros: SceneRuleTemplateParam[];
  ejemplo: Record<string, any>;
}

export interface SceneRuleCatalogLimits {
  max_nodos: number;
  max_profundidad: number;
  max_duracion_s: number;
  max_largo_mensaje: number;
  radio_m: [number, number];
  tolerancia_s: [number, number];
  max_zonas: number;
  max_puntos_zona: number;
}

export interface SceneRuleCatalogBody {
  dsl_version: number;
  predicates_version: number;
  zone_map_version: number;
  zone_catalog_version: number;
  tipos_zona: Record<string, string>;
  grupos_clases: Record<string, string[]>;
  modos: string[];
  operadores: string[];
  metricas: Record<string, any>;
  predicados: Record<string, any>;
  no_soportadas: Record<string, string>;
  limites: SceneRuleCatalogLimits;
  plantillas: Record<string, SceneRuleCatalogTemplate>;
}

export interface SceneRuleCatalogResponse {
  dsl_version: number;
  predicates_version: number;
  zone_map_version: number;
  analytic_type: string;
  compiler_enabled: boolean;
  catalogo: SceneRuleCatalogBody;
}

export type CompileState = 'ok' | 'aclaracion' | 'no_soportado' | 'rechazado' | 'error';

export interface CompileRequest {
  camera_id: string;
  prompt: string;
}

export interface SceneRuleOrigin {
  prompt?: string;
  supuestos?: string[];
  modelo_llm?: string;
  compilado_en?: string;
  huella?: string;
  coincide_con_regla?: boolean;
  [key: string]: any;
}

export interface CompiledProposal {
  nombre: string;
  descripcion: string;
  regla: SceneRuleDsl;
  tiempo_reactivacion_min: number;
  supuestos: string[];
  modelo: string;
  modelo_accion?: string | null;
  perdida?: string | null;
  origen?: SceneRuleOrigin | null;
}

export interface CompileResponse {
  estado: CompileState;
  propuestas: CompiledProposal[];
  pregunta: string;
  motivo: string;
  modelo?: string | null;
  intentos: number;
  duracion_s: number;
  descartadas: string[];
  errores: string[];
}

export interface ResolveModelRequest {
  camera_id: string;
  regla: SceneRuleDsl;
}

export interface ResolveModelCoverage {
  cubre: string[];
  faltan: string[];
}

export interface ResolveModelResponse {
  modelo: string | null;
  modelo_accion: string | null;
  cobertura: Record<string, ResolveModelCoverage>;
  motivo: string;
}

export type SceneRuleMetadatosValue = 'si' | 'no';

export function parseSceneRuleMetadatos(raw: unknown): boolean {
  return raw === 'si' || raw === 'Si' || raw === 'SI' || raw === true || raw === 1 || raw === 'true';
}

export function toSceneRuleMetadatos(enabled: boolean): SceneRuleMetadatosValue {
  return enabled ? 'si' : 'no';
}

export interface SceneRuleCreateRequest {
  camera_id: string;
  nombre: string;
  regla: SceneRuleDsl;
  tiempo_reactivacion_min?: number;
  metadatos?: SceneRuleMetadatosValue;
  modelo?: string | null;
  modelo_accion?: string | null;
  acciones?: Record<string, any>;
  prompt?: string | null;
  supuestos?: string[];
}

export interface SceneRuleCreateResponse {
  analytic: AnalyticDTO;
  zonas_faltantes: string[];
}

export interface FromTemplateRequest {
  plantilla: string;
  parametros?: Record<string, any>;
  camera_id?: string | null;
}

export interface FromTemplateResponse {
  regla: SceneRuleDsl;
  nombre: string;
  descripcion: string;
  zonas_faltantes: string[];
}

export interface SceneRuleTemplateRequest {
  nombre: string;
  descripcion?: string;
  regla: SceneRuleDsl;
  prompt?: string | null;
  supuestos?: string[];
}

export interface SceneRuleTemplateResponse {
  template_id: string;
  nombre: string;
  descripcion: string;
  regla: SceneRuleDsl;
  prompt?: string | null;
  supuestos: string[];
  creado_por?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  zonas_faltantes?: string[] | null;
}

export interface SceneRuleTemplateDeleteResponse {
  deleted: boolean;
  template_id: string;
}

export interface SceneRuleHostError {
  analytic_id: string;
  fingerprint_host?: string;
  result?: string;
  error?: string;
  detail: string;
  analytic_status?: string;
  dsl_version?: number;
  predicates_version?: number;
  core_dsl_version?: number;
  host_outdated?: boolean;
  at?: string;
}

export type SceneRuleValidationState = 'pending' | 'accepted' | 'failed';

export interface SceneRuleValidationEntry {
  state: SceneRuleValidationState;
  detail?: string;
  error?: string;
  hostOutdated?: boolean;
  at?: string;
}

/** Estado de una analítica en el host. */
export type AnalyticHostStatus = 'active' | 'inactive';

/** Mensaje `scene_rule_status` del WebSocket: resultado de la validación en el host o cambio de zonas (`origen: 'zonas'`). */
export interface SceneRuleStatusWsBody {
  analytic_id: string;
  origen?: 'zonas';
  nombre?: string;
  camera_id?: string;
  zonas_faltantes?: string[];
  fingerprint_host?: string;
  result?: 'accepted' | 'failed';
  error?: string;
  detail?: string;
  analytic_status?: AnalyticHostStatus;
  dsl_version?: number;
  predicates_version?: number;
  core_dsl_version?: number;
  host_outdated?: boolean;
  at?: string;
}

export interface CameraZoneRuleStatus {
  analytic_id: string;
  nombre: string;
  analytic_status: string;
  zonas_faltantes: string[];
}

export interface CameraZonesStatusResponse {
  camera_id: string;
  afectadas: number;
  reglas: CameraZoneRuleStatus[];
}

/** Renombre de una zona de la cámara (nombre guardado → nombre nuevo). */
export interface SceneZoneRename {
  anterior: string;
  nuevo: string;
}

export interface RenameZoneRequest {
  camera_id: string;
  anterior: string;
  nuevo: string;
}

export interface RenameZoneUpdatedRule {
  analytic_id: string;
  nombre: string;
  referencias: number;
}

export interface RenameZoneResponse {
  camera_id: string;
  anterior: string;
  nuevo: string;
  actualizadas: RenameZoneUpdatedRule[];
}

/**
 * Devuelve solo el nombre de fichero de una ruta de modelo reportada por el host.
 */
export function formatSceneRuleModelName(modelPath: string | null | undefined): string {
  if (!modelPath || typeof modelPath !== 'string') {
    return '';
  }
  const normalized = modelPath.trim();
  if (!normalized) {
    return '';
  }
  const parts = normalized.split(/[/\\]+/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : normalized;
}

/** Límites de una regla de escena (los mismos que valida el backend). */
export const SCENE_RULE_LIMITS = {
  nameMax: 80,
  descriptionMax: 500,
  /** Tiempo de reactivación en minutos. */
  reactivationMin: 5,
  reactivationMax: 200,
  /** Largo del prompt para la IA. */
  promptMin: 3,
  promptMax: 1000
} as const;

/** Tiempo de reactivación de una regla (minutos): entero dentro de los límites; el mínimo si no es numérico. */
export function clampSceneRuleReactivation(raw: number | null | undefined): number {
  const { reactivationMin, reactivationMax } = SCENE_RULE_LIMITS;
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    return reactivationMin;
  }
  return Math.max(reactivationMin, Math.min(reactivationMax, Math.round(num)));
}

/** Nombre y tiempo de reactivación de una regla: el mensaje del primer dato inválido, o `null`. */
export function validateSceneRuleBasics(nombre: string, reactivacion: number): string | null {
  const { nameMax, reactivationMin, reactivationMax } = SCENE_RULE_LIMITS;
  if (!nombre) {
    return `El nombre de la regla es obligatorio (máx. ${nameMax} caracteres).`;
  }
  if (nombre.length > nameMax) {
    return `El nombre de la regla no puede superar ${nameMax} caracteres.`;
  }
  if (!Number.isInteger(reactivacion) || reactivacion < reactivationMin || reactivacion > reactivationMax) {
    return `El tiempo de reactivación debe ser un número entero entre ${reactivationMin} y ${reactivationMax} minutos.`;
  }
  return null;
}

/** Cambios de una regla de escena existente al guardarla (edición manual o propuesta recompilada). */
export interface SceneRuleUpdateChanges {
  nombre: string;
  reactivacion: number;
  metadatos?: SceneRuleMetadatosValue;
  regla: SceneRuleDsl;
  modelo: string;
  modeloAccion: string | null;
  /** Origen de la propuesta recompilada; `null` en la edición manual (PRD-SCN-01: sin origen). */
  origen: Record<string, any> | null;
  acciones: Record<string, any>;
}

/** Contexto de la cámara, el host y el horario con el que se guarda la regla. */
export interface SceneRuleUpdateContext {
  cameraId: string;
  cameraName: string;
  hostFingerprint: string;
  /** Nombre del horario asociado, o `null` sin horario. */
  scheduleName: string | null;
}

/** Cuerpo del PUT de una regla de escena: conserva sus parámetros y reemplaza los que cambian. */
export function buildSceneRuleUpdatePayload(
  analytic: Analytic,
  changes: SceneRuleUpdateChanges,
  context: SceneRuleUpdateContext
): Record<string, any> {
  const params: Record<string, any> = {
    ...(analytic.parameters || {}),
    nombre_regla: changes.nombre,
    tiempo_reactivacion: changes.reactivacion,
    ...(changes.metadatos !== undefined ? { metadatos: changes.metadatos } : {}),
    regla: changes.regla,
    Modelo: changes.modelo
  };
  setOrDelete(params, 'modelo_accion', changes.modeloAccion);
  setOrDelete(params, 'origen', changes.origen);
  setOrDelete(params, 'horario', context.scheduleName);

  return {
    analytic_id: analytic.id,
    camera_id: context.cameraId,
    fingerprint_host: context.hostFingerprint,
    target_cameras: context.cameraId ? [{ camera_id: context.cameraId, camera_name: context.cameraName }] : [],
    analytic_type: SCENE_RULE_ANALYTIC_TYPE,
    analytic_status: analytic.status === 'active' ? 'active' : 'inactive',
    detection_classes: analytic.detection_classes || [],
    parameters: params,
    geometric_objects: { polygons: [], lines: [] },
    acciones: cloneJsonObject(changes.acciones)
  };
}

function setOrDelete(target: Record<string, any>, key: string, value: unknown): void {
  if (value) {
    target[key] = value;
  } else {
    delete target[key];
  }
}

/** Copia profunda de un objeto JSON de la regla (acciones programadas, DSL); `{}` si no hay. */
export function cloneJsonObject<T extends object = Record<string, any>>(raw: T | null | undefined): T {
  return raw && typeof raw === 'object' ? structuredClone(raw) : ({} as T);
}

function normalizeAnalyticTypeName(rawType: string | null | undefined): string {
  if (!rawType || typeof rawType !== 'string') {
    return '';
  }
  return rawType
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Variantes del tipo que puede traer el backend para las reglas de escena (con o sin guion bajo y sufijo «:…»). */
const SCENE_RULE_TYPE_NAMES = [
  normalizeAnalyticTypeName(SCENE_RULE_ANALYTIC_TYPE),
  normalizeAnalyticTypeName(SCENE_RULE_ANALYTIC_TYPE).replace(/ /g, '_')
];

export function isSceneRuleAnalytic(analytic: Pick<Analytic, 'type'> | string | null | undefined): boolean {
  if (!analytic) {
    return false;
  }
  const normalized = normalizeAnalyticTypeName(typeof analytic === 'string' ? analytic : analytic.type);
  return SCENE_RULE_TYPE_NAMES.some(name => normalized === name || normalized.startsWith(`${name}:`));
}

export function getSceneRuleTitle(
  analytic: Pick<Analytic, 'type' | 'parameters'> | null | undefined
): string {
  if (!analytic) {
    return '';
  }
  const paramName = analytic.parameters?.['nombre_regla'];
  if (typeof paramName === 'string' && paramName.trim().length > 0) {
    return paramName.trim();
  }
  if (typeof analytic.type === 'string') {
    const colonIdx = analytic.type.indexOf(':');
    if (colonIdx !== -1) {
      const suffix = analytic.type.slice(colonIdx + 1).trim();
      if (suffix.length > 0) {
        return suffix;
      }
    }
  }
  return '';
}

export function getSceneRuleDisplayName(
  analytic: Pick<Analytic, 'type' | 'parameters'> | null | undefined
): string {
  const title = getSceneRuleTitle(analytic);
  return title ? `Regla de escena: ${title}` : 'Regla de escena';
}

/**
 * Errores de validación (422) del guardado de zonas repartidos por zona (índice desde 0) y generales. Se reconoce la
 * zona por el prefijo `zona N:` (desde 1), por la ruta Pydantic `scene_zones.zonas.N` (desde 0) o por su nombre.
 */
export function parseSceneZonesValidationErrors(
  detail: unknown,
  zoneNames: readonly string[] = []
): { byZoneIndex: Record<number, string[]>; general: string[] } {
  const byZoneIndex: Record<number, string[]> = {};
  const general: string[] = [];
  const lowerNames = zoneNames.map(name => (name || '').trim().toLowerCase());
  const addToZone = (index: number, message: string) => (byZoneIndex[index] ??= []).push(message);

  for (const message of flattenHttpErrorDetail(detail)) {
    const prefixed = /^zona\s+(\d+)\s*:/i.exec(message);
    if (prefixed && Number(prefixed[1]) >= 1) {
      addToZone(Number(prefixed[1]) - 1, message);
      continue;
    }
    const pydanticPath = /scene_zones\.zonas\.(\d+)\b/i.exec(message);
    if (pydanticPath) {
      addToZone(Number(pydanticPath[1]), message);
      continue;
    }
    const lower = message.toLowerCase();
    const byName = lowerNames.findIndex(name => name.length > 0 && lower.includes(name));
    if (byName !== -1) {
      addToZone(byName, message);
      continue;
    }
    general.push(message);
  }

  return { byZoneIndex, general };
}

