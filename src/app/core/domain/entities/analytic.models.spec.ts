import { describe, expect, it } from 'vitest';
import {
  ANALYTIC_GEOMETRY_DEFAULTS,
  ANALYTIC_PARAM_SPECS,
  analyticParamHint,
  analyticParamRangeError,
  analyticParamValidationMessage,
  isAnalyticParamOutOfRange,
  Analytic,
  AnalyticMapper,
  buildAnalyticGeometryPayload,
  calculateAnalysisZone,
  calculateDirectionPoints,
  calculateOuterArea,
  calculateWorldPointsToSpeed,
  eventTriggersPopup,
  getSceneRuleDisplayName,
  getSceneRuleTitle,
  isSceneRuleAnalytic,
  mapAnalyticErrorToField,
  parseAnalyticGeometry
} from './analytic.models';
import { formatSceneRuleModelName } from './scene-rule.models';

describe('Analytic & SceneRule model helpers', () => {
  it('should identify scene rules accurately and return false for traditional analytics', () => {
    expect(isSceneRuleAnalytic({ type: 'Regla de escena' })).toBe(true);
    expect(isSceneRuleAnalytic({ type: 'regla_de_escena' })).toBe(true);
    expect(isSceneRuleAnalytic({ type: 'Regla de escena: Aglomeración' })).toBe(true);
    expect(isSceneRuleAnalytic('Regla_de_Escena')).toBe(true);

    expect(isSceneRuleAnalytic({ type: 'Cruce de línea' })).toBe(false);
    expect(isSceneRuleAnalytic({ type: 'Intrusión' })).toBe(false);
    expect(isSceneRuleAnalytic({ type: 'Merodeo' })).toBe(false);
    expect(isSceneRuleAnalytic(null)).toBe(false);
  });

  it('should format scene rule title and display name cleanly', () => {
    const withParam: Pick<Analytic, 'type' | 'parameters'> = {
      type: 'Regla de escena',
      parameters: { nombre_regla: 'Aglomeración en acera' }
    };
    expect(getSceneRuleTitle(withParam)).toBe('Aglomeración en acera');
    expect(getSceneRuleDisplayName(withParam)).toBe('Regla de escena: Aglomeración en acera');

    const withPrefixedType: Pick<Analytic, 'type' | 'parameters'> = {
      type: 'Regla de escena: Puerta nocturna',
      parameters: {}
    };
    expect(getSceneRuleTitle(withPrefixedType)).toBe('Puerta nocturna');
    expect(getSceneRuleDisplayName(withPrefixedType)).toBe('Regla de escena: Puerta nocturna');

    const withoutTitle: Pick<Analytic, 'type' | 'parameters'> = {
      type: 'Regla de escena',
      parameters: {}
    };
    expect(getSceneRuleDisplayName(withoutTitle)).toBe('Regla de escena');
  });

  it('should preserve standard AnalyticMapper behavior', () => {
    const mapped = AnalyticMapper.toDomain({
      analytic_id: 'a-1',
      fingerprint_host: 'H-1',
      analytic_type: 'Cruce de línea',
      analytic_status: 'active',
      target_cameras: [{ camera_id: 'c-1', camera_name: 'Cam 1' }],
      detection_classes: [{ class_index: 0, class_name: 'persona' }],
      parameters: { sensitivity: 0.5 },
      geometric_objects: { lines: [] },
      acciones: {}
    });
    expect(mapped.id).toBe('a-1');
    expect(mapped.type).toBe('Cruce de línea');
    expect(mapped.detectionClasses).toEqual(['persona']);
  });

  describe('geometría de la analítica', () => {
    const bounds = { width: 1920, height: 1080 };

    it('outer_area escala desde el promedio de los vértices y se recorta a la imagen', () => {
      const square = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 300 }, { x: 100, y: 300 }];
      expect(calculateOuterArea(square, 1.5, bounds)).toEqual([
        { x: 50, y: 50 }, { x: 350, y: 50 }, { x: 350, y: 350 }, { x: 50, y: 350 }
      ]);
      expect(calculateOuterArea(square, 0, bounds)).toEqual(calculateOuterArea(square, ANALYTIC_GEOMETRY_DEFAULTS.scaleFactor, bounds));
      expect(calculateOuterArea([{ x: 0, y: 0 }, { x: 1920, y: 0 }, { x: 1920, y: 1080 }], 2, bounds).every(
        p => p.x >= 0 && p.x <= 1920 && p.y >= 0 && p.y <= 1080
      )).toBe(true);
    });

    it('analysis_zone: medio ancho a cada lado de la línea; sin límites no recorta', () => {
      const p1 = { x: 0, y: 100 };
      const p2 = { x: 200, y: 100 };
      expect(calculateAnalysisZone(p1, p2, 20)).toEqual([
        { x: 0, y: 80 }, { x: 0, y: 120 }, { x: 200, y: 120 }, { x: 200, y: 80 }
      ]);
      expect(calculateAnalysisZone({ x: 0, y: 5 }, { x: 200, y: 5 }, 20, bounds)[0]).toEqual({ x: 0, y: 0 });
      expect(calculateAnalysisZone({ x: 0, y: 5 }, { x: 200, y: 5 }, 20)[0]).toEqual({ x: 0, y: -15 });
    });

    it('lee la geometría guardada: normalizada, con otra resolución, heredada sin resolución o nativa', () => {
      const hd = { width: 1280, height: 720 };
      expect(parseAnalyticGeometry({ polygons: [{ original_area: [{ x: 0.5, y: 0.5 }] }] }, hd, true)?.[0].points)
        .toEqual([{ x: 640, y: 360 }]);
      expect(parseAnalyticGeometry(
        { canvas_resolution: { width: 1920, height: 1080 }, lines: [{ extreme_points: [[960, 540], [1920, 1080]] }] }, hd, true
      )).toEqual([{ points: [{ x: 640, y: 360 }, { x: 1280, y: 720 }], isClosed: true }]);
      // Sin resolución guardada y fuera de la imagen: se toma 1920x1080 como referencia
      expect(parseAnalyticGeometry({ poligonos: [{ points: [{ x: 1920, y: 1080 }] }] }, hd, true)?.[0].points)
        .toEqual([{ x: 1280, y: 720 }]);
      expect(parseAnalyticGeometry({ areas: [{ points: [{ x: 100, y: 200 }] }] }, hd, true)?.[0].points)
        .toEqual([{ x: 100, y: 200 }]);
      expect(parseAnalyticGeometry({}, hd, true)).toBeNull();
    });

    it('arma geometric_objects de áreas (con velocidad) y de líneas con su sentido', () => {
      const square = [{ x: 100, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 300 }, { x: 100, y: 300 }];
      const base = {
        bounds, scaleFactor: 1, zoneWidthPx: 40, speedDistAbM: 14, speedDistBcM: 60, cameraId: 'cam-1',
        direction: 'De A a B' as const
      };
      const speed = buildAnalyticGeometryPayload([square], { ...base, geometryType: 'speed_quad' });
      expect(speed.canvas_resolution).toEqual(bounds);
      expect(speed.polygons[0]).toEqual({
        label: 'Polygon0', original_area: square, outer_area: square, world_points_to_speed: calculateWorldPointsToSpeed(14, 60)
      });
      const line = buildAnalyticGeometryPayload([[{ x: 0, y: 100 }, { x: 200, y: 100 }]], { ...base, geometryType: 'line' });
      expect(line.polygons).toEqual([]);
      expect(line.lines[0]).toMatchObject({ camera_id: 'cam-1', label: 'Linea0', str_direction: 'De A a B' });
      expect(line.lines[0].analysis_zone).toEqual(calculateAnalysisZone({ x: 0, y: 100 }, { x: 200, y: 100 }, 20, bounds));
    });

    it('puntos A y B en perpendicular al punto medio, y distancias reales por defecto', () => {
      expect(calculateDirectionPoints({ x: 0, y: 100 }, { x: 200, y: 100 }, 15, bounds)).toEqual([
        { x: 100, y: 115 }, { x: 100, y: 85 }
      ]);
      expect(calculateWorldPointsToSpeed(0, 0)).toEqual([
        { x: 0, y: 0 },
        { x: ANALYTIC_GEOMETRY_DEFAULTS.speedDistAbM, y: 0 },
        { x: ANALYTIC_GEOMETRY_DEFAULTS.speedDistAbM, y: ANALYTIC_GEOMETRY_DEFAULTS.speedDistBcM },
        { x: 0, y: ANALYTIC_GEOMETRY_DEFAULTS.speedDistBcM }
      ]);
    });
  });

  it('should format model filenames', () => {
    expect(formatSceneRuleModelName('dependencias/weights/objetc_detection/yolo26m.pt')).toBe('yolo26m.pt');
    expect(formatSceneRuleModelName('C:\\weights\\generic_stgcn_model.pth')).toBe('generic_stgcn_model.pth');
    expect(formatSceneRuleModelName(null)).toBe('');

  });

  it('atribuye cada error del backend a su campo, con las acciones primero', () => {
    expect(mapAnalyticErrorToField('acciones: no se encontró la lista de control en el area')).toBe('actions');
    expect(mapAnalyticErrorToField('accion sin endpoint configurado')).toBe('actions');
    expect(mapAnalyticErrorToField('El endpoint no responde')).toBe('actions');
    expect(mapAnalyticErrorToField('tiempo_permanencia fuera de rango')).toBe('tiempo_permanencia');
    expect(mapAnalyticErrorToField('La permanencia mínima supera el tiempo')).toBe('tiempo_permanencia');
    expect(mapAnalyticErrorToField('min_points_for_speed debe ser mayor a 3')).toBe('min_points_for_speed');
    expect(mapAnalyticErrorToField('Velocidad máxima inválida')).toBe('max_speed');
    expect(mapAnalyticErrorToField('aforo_actual no puede superar el máximo')).toBe('aforo_actual');
    expect(mapAnalyticErrorToField('Conteo de aforo inicial inválido')).toBe('aforo_actual');
    expect(mapAnalyticErrorToField('aforo_maximo debe ser positivo')).toBe('aforo_maximo');
    expect(mapAnalyticErrorToField('La confianza facial mínima es inválida')).toBe('confianza_rf');
    expect(mapAnalyticErrorToField('Umbral de confianza fuera de rango')).toBeNull();
    expect(mapAnalyticErrorToField('clase no encontrada en el modelo')).toBe('classes');
    expect(mapAnalyticErrorToField('El polígono no es válido')).toBe('canvas');
    expect(mapAnalyticErrorToField('Conexión rechazada por el nodo')).toBeNull();
  });
});

describe('ANALYTIC_PARAM_SPECS', () => {
  const entries = Object.entries(ANALYTIC_PARAM_SPECS).flatMap(([type, specs]) =>
    Object.entries(specs).map(([key, spec]) => ({ type, key, spec }))
  );

  it('cada parámetro valida en sus bordes y su valor inicial está en rango', () => {
    expect(entries.length).toBeGreaterThan(25);
    for (const { type, key, spec } of entries) {
      const step = spec.integer ? 1 : Math.min(0.0001, (spec.max - spec.min) / 100);
      const at = `${type}.${key}`;
      expect(isAnalyticParamOutOfRange(spec, spec.min), at).toBe(false);
      expect(isAnalyticParamOutOfRange(spec, spec.max), at).toBe(false);
      expect(isAnalyticParamOutOfRange(spec, spec.default), at).toBe(false);
      expect(isAnalyticParamOutOfRange(spec, spec.min - step), at).toBe(true);
      expect(isAnalyticParamOutOfRange(spec, spec.max + step), at).toBe(true);
    }
  });

  it('vacío, no numérico o decimal en un entero queda fuera de rango', () => {
    const frames = ANALYTIC_PARAM_SPECS['object_proximity']['consecutive_frames_matched'];
    expect(isAnalyticParamOutOfRange(frames, '')).toBe(true);
    expect(isAnalyticParamOutOfRange(frames, null)).toBe(true);
    expect(isAnalyticParamOutOfRange(frames, 'abc')).toBe(true);
    expect(isAnalyticParamOutOfRange(frames, 10.5)).toBe(true);
    expect(isAnalyticParamOutOfRange(frames, '12')).toBe(false);
  });

  it('escala_orbita tiene un rango por tipo y aforo_maximo empieza en 1', () => {
    expect(ANALYTIC_PARAM_SPECS['persons_with_objects']['escala_orbita']).toMatchObject({ min: 0.1, max: 0.9 });
    expect(ANALYTIC_PARAM_SPECS['object_proximity']['escala_orbita']).toMatchObject({ min: 1.0, max: 1.9 });
    expect(ANALYTIC_PARAM_SPECS['capacity_control']['aforo_maximo'].min).toBe(1);
  });

  it('textos de tooltip, error y validación', () => {
    const abandono = ANALYTIC_PARAM_SPECS['object_out_of_area']['tiempo_abandono'];
    expect(analyticParamHint(abandono)).toBe('Representa el tiempo(s) de abandono del área (min: 30 - max: 600).');
    expect(analyticParamRangeError(abandono)).toBe('Debe estar entre 30 y 600 s');
    expect(analyticParamValidationMessage(abandono)).toBe('Tiempo de Abandono debe estar entre 30 y 600 segundos.');

    const similitud = ANALYTIC_PARAM_SPECS['vehicle_surveillance']['similitud'];
    expect(analyticParamRangeError(similitud)).toBe('Debe estar entre 60% y 100%');

    const frames = ANALYTIC_PARAM_SPECS['object_proximity']['consecutive_frames_matched'];
    expect(analyticParamRangeError(frames)).toBe('Debe ser un número entero entre 2 y 30');
    expect(analyticParamValidationMessage(frames)).toBe('Fotogramas Consecutivos debe ser un número entero entre 2 y 30.');
  });
});

describe('eventTriggersPopup', () => {
  const popup = { '0': { tipo: 'Grabar video-00', accion: {} }, '1': { tipo: 'Ventana emergente-00', accion: { id_cam: 'cam-1' } } };
  const analytic = (changes: Partial<Analytic> = {}): Analytic => ({
    id: 'a-1',
    hostFingerprint: 'host-1',
    type: 'Cruce de Linea',
    status: 'active',
    targetCameraIds: ['cam-1'],
    targetCameraNames: ['Entrada'],
    detectionClasses: [],
    acciones: popup,
    ...changes
  });
  const event = { analitica: 'Cruce de Linea', idCamara: 'cam-1', nombreCamara: 'Entrada' };

  it('avisa solo si la analítica de esa cámara y tipo tiene la acción «Ventana emergente»', () => {
    expect(eventTriggersPopup([analytic()], event)).toBe(true);
    expect(eventTriggersPopup([analytic()], { ...event, analitica: 'cruce_de_línea' })).toBe(true);
    expect(eventTriggersPopup([analytic({ acciones: { '0': { tipo: 'Grabar video-00', accion: {} } } })], event)).toBe(false);
    expect(eventTriggersPopup([analytic({ acciones: undefined })], event)).toBe(false);
    expect(eventTriggersPopup([analytic()], { ...event, analitica: 'Objeto en area' })).toBe(false);
    expect(eventTriggersPopup([analytic()], { ...event, idCamara: 'cam-2', nombreCamara: 'Salida' })).toBe(false);
    expect(eventTriggersPopup([analytic()], { ...event, analitica: '' })).toBe(false);
  });

  it('usa el nombre de la cámara solo cuando el id no identifica ninguna analítica', () => {
    expect(eventTriggersPopup([analytic()], { ...event, idCamara: '' })).toBe(true);
    const sameNameOtherHost = analytic({ id: 'a-2', targetCameraIds: ['cam-9'] });
    expect(eventTriggersPopup([analytic({ acciones: {} }), sameNameOtherHost], event)).toBe(false);
  });

  it('con varias del mismo tipo en la cámara prefiere las activas', () => {
    const activeWithoutPopup = analytic({ id: 'a-2', acciones: {} });
    expect(eventTriggersPopup([analytic({ status: 'inactive' }), activeWithoutPopup], event)).toBe(false);
    expect(eventTriggersPopup([analytic({ status: 'inactive' })], event)).toBe(true);
  });

  it('distingue las reglas de escena de una misma cámara por su nombre', () => {
    const rules = [
      analytic({ type: 'Regla de escena', parameters: { nombre_regla: 'Puerta nocturna' } }),
      analytic({ id: 'a-2', type: 'Regla de escena', parameters: { nombre_regla: 'Aglomeración' }, acciones: {} })
    ];
    expect(eventTriggersPopup(rules, { ...event, analitica: 'Regla de escena: Puerta nocturna' })).toBe(true);
    expect(eventTriggersPopup(rules, { ...event, analitica: 'Regla de escena: Aglomeracion' })).toBe(false);
    expect(eventTriggersPopup(rules, { ...event, analitica: 'Regla de escena' })).toBe(true);
  });
});
