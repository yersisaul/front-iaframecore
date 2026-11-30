import { stripDiacritics } from '../../utils/analytic-display.util';
import {
  ANALYTIC_GEOMETRY_DEFAULTS,
  type AnalyticGeometryType,
  type LineDirection,
  calculateAnalysisZone
} from './analytic-geometry.models';
import type { Analytic, AnalyticDetectionClass } from './analytic.models';

/**
 * Campo del formulario de la analítica al que pertenece cada error del backend, por las palabras de su mensaje (sin
 * tildes, en minúsculas). El orden importa: gana la primera coincidencia.
 */
const ANALYTIC_ERROR_FIELDS: ReadonlyArray<readonly [field: string, match: RegExp]> = [
  // Acciones programadas primero: su texto menciona claves como `tiempo`, `lista` o `area`
  ['actions', /\baccion(es)?\b|\bactions?\b|id_report_type|\bendpoint\b|ip_server_nx|salida_token|\bpreset\b/],
  ['prueba_movimiento', /prueba_movimiento/],
  ['tiempo_permanencia', /tiempo_permanencia|tiempo.*permanencia|permanencia.*tiempo/],
  ['n_validaciones', /validaciones/],
  ['escala_orbita', /orbita/],
  ['n_detecciones', /detecciones/],
  ['humbral_maximo', /humbral_maximo/],
  ['humbral_minimo', /humbral_mini?mo/],
  ['n_objetos', /objetos/],
  ['consecutive_frames_matched', /consecutive/],
  ['tiempo_descenso', /descenso/],
  ['similitud', /similitud/],
  ['n_embeddings', /embedd?ing/],
  ['minimo_personas', /personas/],
  ['densidad', /densidad/],
  ['tiempo_abandono', /abandono/],
  ['min_points_for_speed', /min_points/],
  ['max_speed', /max_speed|velocidad|speed/],
  ['distancia_a_b', /distancia_a_b/],
  ['distancia_b_c', /distancia_b_c/],
  ['confianza_postura', /postura/],
  ['list_id', /list_id|lista/],
  ['confianza_rf', /confianza_rf|confianza.*(rf|facial|rostro)/],
  ['aforo_actual', /aforo_actual|aforo.*inicial|inicial.*aforo/],
  ['aforo_maximo', /aforo/],
  ['classes', /clase|class/],
  ['canvas', /geometric|poligono|linea|area/]
];

/** Campo del formulario (`actions`, `canvas` o la clave del parámetro) al que se atribuye un error; `null` si ninguno. */
export function mapAnalyticErrorToField(message: string): string | null {
  const plain = stripDiacritics(message.toLowerCase());
  return ANALYTIC_ERROR_FIELDS.find(([, match]) => match.test(plain))?.[0] ?? null;
}

/** Modelo y tipo de una analítica cuando el formulario no los indica. */
export const ANALYTIC_DEFAULT_MODEL_PATH = 'dependencias/weights/objetc_detection/yolo26m.pt';
export const DEFAULT_ANALYTIC_TYPE = 'Objeto en area';

/** Estado del formulario de parámetros de la analítica (lo que emite `analytic-params-form`). */
export interface AnalyticFormState {
  analytic_type?: string;
  model?: string;
  detection_classes?: AnalyticDetectionClass[];
  tracker?: Record<string, any>;
  detection_params?: Record<string, any>;
  specific_params?: Record<string, any>;
  str_direction?: LineDirection;
}

export interface AnalyticRequestInput {
  form: AnalyticFormState | null;
  camera: { id: string; name: string };
  hostFingerprint: string;
  geometryType: AnalyticGeometryType;
  /** Geometría que emitió el lienzo. */
  drawnGeometry: Record<string, any> | null;
  /** Analítica que se edita (o `null` al crear). */
  editing: Analytic | null;
  /** Al editar sin tocar el lienzo se reenvía la geometría guardada (solo cambia el sentido de las líneas). */
  keepSavedGeometry: boolean;
  status: 'active' | 'inactive';
  scheduleName: string | null;
  actions: Record<string, any>;
}

/** Cuerpo del POST / PUT de una analítica tradicional. */
export function buildAnalyticRequestPayload(input: AnalyticRequestInput): Record<string, any> {
  const { form, camera, editing } = input;
  const direction: LineDirection = form?.str_direction || form?.specific_params?.['str_direction'] || 'Bidireccional';
  const zoneWidth =
    form?.detection_params?.['zona_analisis'] ?? form?.specific_params?.['zona_analisis'] ?? ANALYTIC_GEOMETRY_DEFAULTS.zoneWidthPx;

  const parameters: Record<string, any> = {
    Modelo: form?.model || form?.specific_params?.['Modelo'] || ANALYTIC_DEFAULT_MODEL_PATH,
    ...form?.tracker,
    ...form?.detection_params,
    ...form?.specific_params
  };
  delete parameters['scale_area'];
  delete parameters['str_direction'];
  if (input.scheduleName) {
    parameters['horario'] = input.scheduleName;
  }

  const payload: Record<string, any> = {
    camera_id: camera.id,
    fingerprint_host: input.hostFingerprint,
    target_cameras: [{ camera_id: camera.id, camera_name: camera.name }],
    analytic_type: form?.analytic_type || DEFAULT_ANALYTIC_TYPE,
    analytic_status: input.status,
    detection_classes: form?.detection_classes || [],
    parameters,
    geometric_objects: analyticRequestGeometry(input, direction, Number(zoneWidth) / 2),
    acciones: input.actions
  };
  if (editing) {
    payload['analytic_id'] = editing.id;
  }
  return payload;
}

function analyticRequestGeometry(input: AnalyticRequestInput, direction: LineDirection, halfWidth: number): Record<string, any> {
  const saved = input.editing?.geometricObjects;
  if (input.editing && input.keepSavedGeometry && saved) {
    return input.geometryType === 'line' && Array.isArray(saved['lines'])
      ? { ...saved, lines: saved['lines'].map((line: any) => ({ ...line, str_direction: direction })) }
      : { ...saved };
  }
  const raw = input.drawnGeometry ?? {};
  return {
    ...(raw['canvas_resolution'] ? { canvas_resolution: raw['canvas_resolution'] } : {}),
    polygons: Array.isArray(raw['polygons'])
      ? raw['polygons'].map(({ camera_id, ...polygon }: Record<string, any>) => polygon)
      : [],
    lines: Array.isArray(raw['lines'])
      ? raw['lines'].map((line: Record<string, any>) => {
          const points = line['extreme_points'] || line['points'] || [];
          const p1 = points[0] || { x: 0, y: 0 };
          const p2 = points[1] || p1;
          return {
            ...line,
            camera_id: line['camera_id'] || input.camera.id,
            str_direction: direction,
            analysis_zone: calculateAnalysisZone(p1, p2, halfWidth)
          };
        })
      : []
  };
}

/**
 * La geometría (guardada o dibujada) tiene al menos una figura completa del tipo: una línea con 2 puntos o un área con
 * 3. Acepta los nombres heredados (lineas, poligonos, speed_quads).
 */
export function hasAnalyticShape(data: Record<string, any> | null | undefined, type: AnalyticGeometryType): boolean {
  if (!data) {
    return false;
  }
  let shapes: unknown;
  if (type === 'line') {
    shapes = data['lines'] || data['lineas'];
  } else {
    const polygons = data['polygons'] || data['poligonos'];
    shapes = type === 'speed_quad' && !(Array.isArray(polygons) && polygons.length > 0) ? data['speed_quads'] : polygons;
  }
  const minPoints = type === 'line' ? 2 : 3;
  return (
    Array.isArray(shapes) &&
    shapes.some((shape: Record<string, any>) => {
      const points =
        type === 'line'
          ? shape['extreme_points'] || shape['points'] || shape['line']
          : shape['original_area'] || shape['outer_area'] || shape['points'];
      return Array.isArray(points) && points.length >= minPoints;
    })
  );
}

// ── Parámetros numéricos del formulario de analítica ──

/** Escala interna del backend para la similitud de Reconocimiento Facial: [0.0, 0.57], estándar operativo 0.49 (86 %). */
export const FACE_SIMILARITY_MAX_RAW = 0.57;
export const FACE_SIMILARITY_STANDARD_RAW = 0.49;
export const FACE_SIMILARITY_DEFAULT_PCT = Math.round((FACE_SIMILARITY_STANDARD_RAW / FACE_SIMILARITY_MAX_RAW) * 100);

/** Rango válido, valor inicial y textos de un parámetro numérico de analítica. */
export interface AnalyticParamSpec {
  /** Nombre del campo en el mensaje de validación al guardar. */
  label: string;
  /** Descripción del campo (tooltip), sin el rango. */
  hint: string;
  min: number;
  max: number;
  /** Valor al elegir el tipo cuando el actual queda fuera de rango. */
  default: number;
  /** Unidad del error bajo el campo (s, px, m…). */
  unit?: string;
  /** Unidad del mensaje al guardar (segundos, píxeles…); por defecto, `unit`. */
  unitLong?: string;
  integer?: boolean;
}

const PRUEBA_MOVIMIENTO_SPEC: AnalyticParamSpec = {
  label: 'Sensibilidad de Movimiento',
  hint: 'Distancia de movimiento en píxeles que el objeto debe moverse para considerar que se encuentra en movimiento',
  min: 2,
  max: 300,
  default: 5,
  unit: 'px',
  unitLong: 'píxeles'
};

const ORBIT_LABEL = 'Radio / Órbita de Proximidad';

/**
 * Parámetros numéricos por tipo de analítica (id del formulario), en el orden en que se validan al guardar. Una misma
 * clave puede tener rangos distintos según el tipo (escala_orbita).
 */
export const ANALYTIC_PARAM_SPECS: Readonly<Record<string, Readonly<Record<string, AnalyticParamSpec>>>> = {
  object_in_area: {
    tiempo_permanencia: {
      label: 'Tiempo de Permanencia',
      hint: 'Representa el umbral mínimo de tiempo (s) de permanencia dentro del área para generar eventos',
      min: 0.01,
      max: 72000,
      default: 30,
      unit: 's',
      unitLong: 'segundos'
    },
    prueba_movimiento: PRUEBA_MOVIMIENTO_SPEC
  },
  parking_management: {
    n_validaciones: {
      label: 'Fotogramas de Validación',
      hint: 'Cantidad de fotogramas en que un objeto ocupa o libera un espacio para confirmar el evento',
      min: 30,
      max: 600,
      default: 90,
      unit: 'frames'
    }
  },
  object_surveillance: {
    prueba_movimiento: PRUEBA_MOVIMIENTO_SPEC
  },
  persons_with_objects: {
    escala_orbita: {
      label: ORBIT_LABEL,
      hint: 'Factor de escala del box de la detección para determinar zona orbital de proximidad',
      min: 0.1,
      max: 0.9,
      default: 0.5
    },
    n_detecciones: {
      label: 'Detecciones Continuas',
      hint: 'Cantidad de detecciones continuas para considerar evento',
      min: 5,
      max: 300,
      default: 5,
      unit: 'hits'
    }
  },
  object_permanence: {
    humbral_maximo: {
      label: 'Tiempo Máximo de Permanencia',
      hint: 'Tiempo(s) máximo que un objeto debe permanecer dentro de la zona para que se generen eventos de tiempo de espera prolongado',
      min: 60,
      max: 72000,
      default: 60,
      unit: 's',
      unitLong: 'segundos'
    },
    humbral_minimo: {
      label: 'Tiempo Mínimo para Métricas',
      hint: 'Tiempo(s) mínimo que un objeto debe permanecer dentro de la zona para ser considerado en las métricas del dashboard',
      min: 3,
      max: 600,
      default: 10,
      unit: 's',
      unitLong: 'segundos'
    }
  },
  object_proximity: {
    n_objetos: {
      label: 'Cantidad Mínima de Objetos',
      hint: 'Cantidad de objetos detectados cerca al objeto principal para considerar evento',
      min: 1,
      max: 10,
      default: 1
    },
    escala_orbita: {
      label: ORBIT_LABEL,
      hint: 'Factor de escala del box de la detección del objeto principal para determinar zona orbital de proximidad',
      min: 1.0,
      max: 1.9,
      default: 1.15
    },
    consecutive_frames_matched: {
      label: 'Fotogramas Consecutivos',
      hint: 'Fotogramas consecutivos con coincidencia de proximidad requeridos para confirmar el evento',
      min: 2,
      max: 30,
      default: 10,
      integer: true
    }
  },
  vehicle_surveillance: {
    tiempo_vigilancia: {
      label: 'Tiempo Cercano a Vehículo',
      hint: 'Tiempo(s) máximo que una persona debe permanecer cerca a un vehículo para ser comparada con el propietario',
      min: 5,
      max: 60,
      default: 5,
      unit: 's',
      unitLong: 'segundos'
    },
    tiempo_descenso: {
      label: 'Tiempo Máximo de Descenso',
      hint: 'Tiempo(s) máximo de descenso para considerar condición anormal, posible acción de reglaje',
      min: 45,
      max: 300,
      default: 60,
      unit: 's',
      unitLong: 'segundos'
    },
    similitud: {
      label: 'Porcentaje de Similitud',
      hint: 'Umbral de porcentaje de similitud al realizar comparación de siluetas del sospechoso con el propietario',
      min: 60,
      max: 100,
      default: 85,
      unit: '%'
    },
    n_embeddings: {
      label: 'Muestras de Silueta',
      hint: 'Cantidad de imágenes capturadas del sospechoso antes de realizar comparación',
      min: 2,
      max: 30,
      default: 3
    }
  },
  crowd_gathering: {
    minimo_personas: {
      label: 'Mínimo de Personas',
      hint: 'Cantidad mínima de personas juntas para considerarse como aglomeración',
      min: 3,
      max: 20,
      default: 6
    },
    densidad: {
      label: 'Densidad Poblacional',
      hint: 'Densidad en metros',
      min: 0.0015,
      max: 0.0065,
      default: 0.0025,
      unit: 'm'
    }
  },
  object_out_of_area: {
    tiempo_abandono: {
      label: 'Tiempo de Abandono',
      hint: 'Representa el tiempo(s) de abandono del área',
      min: 30,
      max: 600,
      default: 60,
      unit: 's',
      unitLong: 'segundos'
    }
  },
  speed_measurement: {
    max_speed: {
      label: 'Velocidad Máxima Permitida',
      hint: 'Velocidad máxima en km/h para considerar un evento',
      min: 3,
      max: 200,
      default: 40,
      unit: 'km/h'
    },
    min_points_for_speed: {
      label: 'Puntos Mínimos de Calibración',
      hint: 'Cantidad mínima de puntos para obtener la velocidad, evita lecturas absurdas en las primeras detecciones',
      min: 3,
      max: 60,
      default: 10
    },
    distancia_a_b: {
      label: 'Distancia Superior (A -> B)',
      hint: 'Distancia real en metros desde el punto superior izquierdo hasta el punto superior derecho',
      min: 1,
      max: 200,
      default: ANALYTIC_GEOMETRY_DEFAULTS.speedDistAbM,
      unit: 'm',
      unitLong: 'metros'
    },
    distancia_b_c: {
      label: 'Distancia Lateral (B -> C)',
      hint: 'Distancia real en metros desde el punto superior derecho hasta el punto inferior derecho',
      min: 1,
      max: 400,
      default: ANALYTIC_GEOMETRY_DEFAULTS.speedDistBcM,
      unit: 'm',
      unitLong: 'metros'
    }
  },
  human_behavior: {
    tiempo_comportamiento: {
      label: 'Tiempo de Secuencia',
      hint: 'Lapso de tiempo en el que las personas deben estar realizando la acción seleccionada para completar una secuencia',
      min: 1,
      max: 300,
      default: 3,
      unit: 's',
      unitLong: 'segundos'
    },
    confianza_postura: {
      label: 'Confianza Mínima de Postura',
      hint: 'Umbral de confianza del modelo de posturas humanas',
      min: 0.25,
      max: 0.99,
      default: 0.6
    }
  },
  face_recognition: {
    confianza_rf: {
      label: 'Umbral de Similitud Facial',
      hint: 'Umbral de similitud al comparar rostros con una lista de control',
      min: 0,
      max: 100,
      default: FACE_SIMILARITY_DEFAULT_PCT
    },
    n_detecciones_rf: {
      label: 'Filtro de Detecciones Previas',
      hint: 'Número de veces que se debe detectar un rostro antes de hacer comparación con una lista, ayuda a reducir la carga de procesamiento',
      min: 1,
      max: 5,
      default: 3
    },
    n_reconocimientos_rf: {
      label: 'Confirmaciones de Coincidencia',
      hint: 'Cantidad de veces que un rostro debe hacer match con una lista definida para que se genere el evento',
      min: 1,
      max: 5,
      default: 1
    }
  },
  capacity_control: {
    aforo_maximo: {
      label: 'Aforo Máximo Permitido',
      hint: 'Aforo máximo permitido',
      min: 1,
      max: 10000,
      default: 20,
      unitLong: 'personas'
    },
    aforo_actual: {
      label: 'Conteo de Aforo Inicial',
      hint: 'Aforo actual inicial',
      min: 0,
      max: 10000,
      default: 0,
      unitLong: 'personas'
    }
  }
};

/** Valor inicial de un parámetro de un tipo de la tabla. */
export function analyticParamDefault(typeId: string, key: string): number {
  return ANALYTIC_PARAM_SPECS[typeId][key].default;
}

/** Vacío, no numérico, fuera de [min, max] o con decimales en un parámetro entero. */
export function isAnalyticParamOutOfRange(spec: AnalyticParamSpec, value: unknown): boolean {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || Number.isNaN(n)) {
    return true;
  }
  return n < spec.min || n > spec.max || (!!spec.integer && !Number.isInteger(n));
}

function formatParamRange(spec: AnalyticParamSpec, unit: string | undefined): string {
  if (unit === '%') {
    return `${spec.min}% y ${spec.max}%`;
  }
  return `${spec.min} y ${spec.max}${unit ? ` ${unit}` : ''}`;
}

/** Tooltip del campo: descripción y rango. */
export function analyticParamHint(spec: AnalyticParamSpec): string {
  return `${spec.hint} (min: ${spec.min} - max: ${spec.max}).`;
}

/** Error corto bajo el campo. */
export function analyticParamRangeError(spec: AnalyticParamSpec): string {
  return `${spec.integer ? 'Debe ser un número entero entre' : 'Debe estar entre'} ${formatParamRange(spec, spec.unit)}`;
}

/** Mensaje de validación al guardar. */
export function analyticParamValidationMessage(spec: AnalyticParamSpec): string {
  const rule = spec.integer ? 'debe ser un número entero entre' : 'debe estar entre';
  return `${spec.label} ${rule} ${formatParamRange(spec, spec.unitLong ?? spec.unit)}.`;
}

