import { describe, expect, it } from 'vitest';
import { Analytic } from './analytic.models';
import {
  buildSceneRuleUpdatePayload,
  clampSceneRuleReactivation,
  parseSceneRuleMetadatos,
  parseSceneZonesValidationErrors,
  toSceneRuleMetadatos,
  toSceneZoneMap,
  validateSceneZones
} from './scene-rule.models';

describe('scene-rule.models', () => {
  it('ajusta el tiempo de reactivación a un entero entre 5 y 200 (5 si no es numérico)', () => {
    expect(clampSceneRuleReactivation(1)).toBe(5);
    expect(clampSceneRuleReactivation(12.6)).toBe(13);
    expect(clampSceneRuleReactivation(999)).toBe(200);
    expect(clampSceneRuleReactivation(undefined)).toBe(5);
    expect(clampSceneRuleReactivation(Number.NaN)).toBe(5);
  });

  describe('buildSceneRuleUpdatePayload', () => {
    const analytic: Analytic = {
      id: 'sr-1',
      hostFingerprint: 'HOST-1',
      type: 'Regla de escena',
      status: 'active',
      targetCameraIds: ['cam-1'],
      targetCameraNames: ['Entrada'],
      detectionClasses: [],
      detection_classes: [],
      parameters: {
        nombre_regla: 'Antes',
        Modelo: 'yolo.pt',
        modelo_accion: 'stgcn.pth',
        origen: { prompt: 'viejo' },
        horario: 'Nocturno',
        extra: 'se conserva'
      }
    };
    const context = { cameraId: 'cam-1', cameraName: 'Entrada', hostFingerprint: 'HOST-1', scheduleName: null };
    const changes = {
      nombre: 'Después',
      reactivacion: 10,
      regla: { version: 1 },
      modelo: 'yolo26m.pt',
      modeloAccion: null,
      origen: null,
      acciones: { '0': { tipo: 'Notificacion SMS-00' } }
    };

    it('edición manual: conserva los parámetros, reemplaza los cambiados y quita origen, modelo de acción y horario', () => {
      const payload = buildSceneRuleUpdatePayload(analytic, changes, context);
      expect(payload['parameters']).toEqual({
        nombre_regla: 'Después',
        tiempo_reactivacion: 10,
        regla: { version: 1 },
        Modelo: 'yolo26m.pt',
        extra: 'se conserva'
      });
      expect(payload['target_cameras']).toEqual([{ camera_id: 'cam-1', camera_name: 'Entrada' }]);
      expect(payload['analytic_type']).toBe('Regla de escena');
      expect(payload['analytic_status']).toBe('active');
      expect(payload['acciones']).toEqual(changes.acciones);
      expect(payload['acciones']).not.toBe(changes.acciones);
    });

    it('propuesta recompilada con horario: guarda su origen, el modelo de acción y el horario', () => {
      const payload = buildSceneRuleUpdatePayload(
        analytic,
        { ...changes, modeloAccion: 'stgcn.pth', origen: { prompt: 'nuevo' }, metadatos: 'si' },
        { ...context, scheduleName: 'Diurno' }
      );
      expect(payload['parameters']['origen']).toEqual({ prompt: 'nuevo' });
      expect(payload['parameters']['modelo_accion']).toBe('stgcn.pth');
      expect(payload['parameters']['horario']).toBe('Diurno');
      expect(payload['parameters']['metadatos']).toBe('si');
    });

    it('convierte y normaliza el atributo metadatos (si/no)', () => {
      expect(parseSceneRuleMetadatos('si')).toBe(true);
      expect(parseSceneRuleMetadatos('SI')).toBe(true);
      expect(parseSceneRuleMetadatos(true)).toBe(true);
      expect(parseSceneRuleMetadatos('no')).toBe(false);
      expect(parseSceneRuleMetadatos(undefined)).toBe(false);
      expect(toSceneRuleMetadatos(true)).toBe('si');
      expect(toSceneRuleMetadatos(false)).toBe('no');
    });
  });

  describe('mapa de zonas', () => {
    const square = [{ x: 0.1, y: 0.1 }, { x: 0.4, y: 0.1 }, { x: 0.4, y: 0.4 }];
    const noCalibration = { puntos: [], anchoM: 3.5, largoM: 10 };

    it('valida cierre, nombre obligatorio y único (sin mayúsculas), tipo y la calibración', () => {
      const result = validateSceneZones(
        [
          { nombre: 'Acera', tipo: 'acera', puntos: square, isClosed: true },
          { nombre: ' acera ', tipo: '', puntos: square.slice(0, 2), isClosed: false },
          { nombre: '', tipo: 'calzada', puntos: square, isClosed: true }
        ],
        { puntos: square, anchoM: 3.5, largoM: 10 }
      );
      expect(result.zoneErrors[0]).toEqual(['El nombre «acera» está duplicado.']);
      expect(result.zoneErrors[1]).toEqual([
        'El polígono debe cerrarse con al menos 3 puntos.',
        'El nombre «acera» está duplicado.',
        'Selecciona un tipo de zona del catálogo.'
      ]);
      expect(result.zoneErrors[2]).toEqual(['El nombre de la zona es obligatorio.']);
      expect(result.calibrationError).toContain('exactamente 4 puntos');

      const fourPoints = [...square, { x: 0.1, y: 0.4 }];
      expect(validateSceneZones([], { puntos: fourPoints, anchoM: 0, largoM: 10 }).calibrationError).toContain('mayores a 0');
      expect(validateSceneZones([], noCalibration)).toEqual({ zoneErrors: {}, calibrationError: null });
    });

    it('solo guarda zonas cerradas, redondea a 4 decimales e incluye la calibración completa', () => {
      expect(toSceneZoneMap([{ nombre: 'A', tipo: 'acera', puntos: square, isClosed: false }], noCalibration)).toBeNull();

      const map = toSceneZoneMap(
        [{ nombre: ' Acera ', tipo: 'acera', puntos: [{ x: 0.123456, y: 1.2 }, ...square.slice(1)], isClosed: true }],
        { puntos: [...square, { x: 0.1, y: 0.4 }], anchoM: 3.5, largoM: 10 }
      );
      expect(map?.zonas[0]).toEqual({ nombre: 'Acera', tipo: 'acera', puntos: [{ x: 0.1235, y: 1 }, ...square.slice(1)] });
      expect(map?.calibracion?.ancho_m).toBe(3.5);
      expect(toSceneZoneMap([{ nombre: 'A', tipo: 'acera', puntos: square, isClosed: true }], noCalibration)?.calibracion).toBeUndefined();
    });

    it('reparte los errores 422 de zonas por prefijo «zona N», por ruta Pydantic o por nombre, y el resto como generales', () => {
      const parsed = parseSceneZonesValidationErrors(
        [
          "zona 1: tipo desconocido: 'nave'",
          { loc: ['body', 'scene_zones', 'zonas', 2, 'nombre'], msg: 'Field required' },
          "nombre duplicado 'Acera norte'",
          'calibracion: se requieren 4 puntos'
        ],
        ['Zona 1', 'Acera norte', 'Puerta']
      );

      expect(parsed.byZoneIndex[0]).toEqual(["zona 1: tipo desconocido: 'nave'"]);
      expect(parsed.byZoneIndex[1]).toEqual(["nombre duplicado 'Acera norte'"]);
      expect(parsed.byZoneIndex[2]).toEqual(['scene_zones.zonas.2.nombre: Field required']);
      expect(parsed.general).toEqual(['calibracion: se requieren 4 puntos']);
    });
  });
});
