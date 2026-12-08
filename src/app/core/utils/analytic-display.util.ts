import { getSceneRuleDisplayName, isSceneRuleAnalytic } from '../domain/entities/scene-rule.models';

/** Elimina tildes/diacríticos de un texto para comparaciones tolerantes. */
export function stripDiacritics(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Variantes con que llega el tipo de una analítica (inglés, español, con o sin separadores) → clave normalizada. */
const ANALYTIC_TYPE_VARIATIONS: Record<string, string> = {
  objectdetection: 'object_detection',
  facerecognition: 'face_recognition',
  platerecognition: 'plate_recognition',
  peoplecounting: 'people_counting',
  intrusiondetection: 'intrusion_detection',
  comportamientohumano: 'comportamiento_humano',
  crucedelinea: 'cruce_de_linea',
  objetoenarea: 'objeto_en_area',
  regladeescena: 'regla_de_escena',
  deteccion_de_objetos: 'object_detection',
  deteccion_objetos: 'object_detection',
  reconocimiento_facial: 'face_recognition',
  lectura_de_placas: 'plate_recognition',
  lectura_placas: 'plate_recognition',
  conteo_de_personas: 'people_counting',
  conteo_personas: 'people_counting',
  deteccion_de_intrusion: 'intrusion_detection',
  deteccion_intrusion: 'intrusion_detection',
  cruce_de_linea: 'cruce_de_linea',
  objeto_en_area: 'objeto_en_area',
  comportamiento_humano: 'comportamiento_humano',
  regla_de_escena: 'regla_de_escena'
};

const ANALYTIC_TYPE_LABELS: Record<string, string> = {
  object_detection: 'Detección de Objetos',
  face_recognition: 'Reconocimiento Facial',
  plate_recognition: 'Lectura de Placas',
  people_counting: 'Conteo de Personas',
  intrusion_detection: 'Detección de Intrusión',
  comportamiento_humano: 'Comportamiento Humano',
  cruce_de_linea: 'Cruce de Línea',
  objeto_en_area: 'Objeto en Área',
  regla_de_escena: 'Regla de escena',
  // Funcionalidades de la licencia
  aglomeracion: 'Aglomeración',
  control_de_aforo: 'Control de Aforo',
  analisis_de_trafico: 'Análisis de Tráfico',
  objeto_fuera_de_area: 'Objeto Fuera de Área',
  personas_con_objetos: 'Personas con Objetos',
  vigilancia_de_objeto: 'Vigilancia de Objeto',
  vigilancia_vehicular: 'Vigilancia Vehicular',
  medicion_de_velocidad: 'Medición de Velocidad',
  permanencia_de_objeto: 'Permanencia de Objeto',
  cercania_entre_objetos: 'Cercanía entre Objetos',
  reconocimiento_de_placas: 'Reconocimiento de Placas',
  gestion_de_estacionamientos: 'Gestión de Estacionamientos'
};

/** Tipos con token de color propio (`--color-analytic-<tipo>` en styles.css). */
const ANALYTIC_TYPE_COLOR_KEYS: ReadonlySet<string> = new Set([
  'object_detection',
  'face_recognition',
  'plate_recognition',
  'people_counting',
  'intrusion_detection',
  'comportamiento_humano',
  'cruce_de_linea',
  'objeto_en_area',
  'regla_de_escena'
]);

/** Etiquetas cortas de las insignias del selector de cámaras (claves exactas del backend). */
const ANALYTIC_TYPE_SHORT_LABELS: Record<string, string> = {
  face_recognition: 'Facial',
  lpr: 'LPR',
  intrusion_detection: 'Intrusión',
  fall_detection: 'Caída',
  weapon_detection: 'Armas',
  fire_detection: 'Fuego',
  smoke_detection: 'Humo',
  people_counting: 'Aforo',
  vehicle_counting: 'Conteo Vehicular',
  crowd_detection: 'Multitudes',
  loitering_detection: 'Merodeo'
};

/**
 * Color de un evento por el texto de su analítica (campo libre `analitica`), por palabra clave y en este orden. Se
 * devuelve en hex (excepto las reglas de escena, que usan su token CSS) porque también se pinta en canvas.
 */
const ANALYTIC_EVENT_KEYWORD_COLORS: ReadonlyArray<readonly [RegExp, string]> = [
  [/trafico|tráfico/, '#6366f1'],
  [/aforo/, '#f59e0b'],
  [/cruce|linea|línea/, '#10b981'],
  [/facial|rostro|face/, '#a855f7'],
  [/permanencia|estacionamiento/, '#0891b2'],
  [/objeto|area|área/, '#3b82f6'],
  [/intrusion|intrusión/, '#ef4444'],
  [/placa|plate/, '#00bba7']
];
const ANALYTIC_EVENT_DEFAULT_COLOR = '#3b82f6';

/** Clave normalizada del tipo de analítica (sin tildes, minúsculas, `_` como separador). */
export function normalizeAnalyticType(type: string): string {
  if (!type) return '';
  if (isSceneRuleAnalytic(type)) return 'regla_de_escena';
  const norm = stripDiacritics(type)
    .toLowerCase()
    .replace(/[- ]/g, '_')
    .trim();
  return ANALYTIC_TYPE_VARIATIONS[norm] ?? ANALYTIC_TYPE_VARIATIONS[norm.replace(/_/g, '')] ?? norm;
}

/** Etiqueta legible del tipo de analítica. */
export function getAnalyticTypeLabel(type: string): string {
  return ANALYTIC_TYPE_LABELS[normalizeAnalyticType(type)] ?? type.replace(/_/g, ' ');
}

/** Color del tipo de analítica: el token `--color-analytic-*` de `styles.css`. */
export function getAnalyticTypeColor(type: string): string {
  const norm = normalizeAnalyticType(type);
  return ANALYTIC_TYPE_COLOR_KEYS.has(norm) ? `var(--color-analytic-${norm.replace(/_/g, '-')})` : 'var(--color-analytic-unknown)';
}

/** Etiqueta corta de un tipo de analítica para las insignias del selector de cámaras. */
export function getAnalyticTypeShortLabel(type: string): string {
  return ANALYTIC_TYPE_SHORT_LABELS[type] || type;
}

/** Color de un evento por el texto de su analítica; las reglas de escena con su token y sin texto, `empty`. */
export function getAnalyticEventColor(analitica: string, empty = 'var(--primary)'): string {
  if (!analitica) {
    return empty;
  }
  if (isSceneRuleAnalytic(analitica)) {
    return 'var(--color-analytic-regla-de-escena)';
  }
  const lower = analitica.toLowerCase();
  return ANALYTIC_EVENT_KEYWORD_COLORS.find(([keyword]) => keyword.test(lower))?.[1] ?? ANALYTIC_EVENT_DEFAULT_COLOR;
}

/** Etiqueta del texto de analítica de un evento: «Regla de escena: título» o el texto con espacios. */
export function getAnalyticEventLabel(analitica: string): string {
  if (isSceneRuleAnalytic(analitica)) {
    return getSceneRuleDisplayName({ type: analitica, parameters: {} });
  }
  return analitica ? analitica.replace(/_/g, ' ') : 'Desconocido';
}
