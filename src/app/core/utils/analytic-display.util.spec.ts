import { describe, expect, it } from 'vitest';
import {
  getAnalyticEventColor,
  getAnalyticEventLabel,
  getAnalyticTypeColor,
  getAnalyticTypeLabel,
  getAnalyticTypeShortLabel,
  normalizeAnalyticType
} from './analytic-display.util';

describe('analytic-display.util', () => {
  it('normaliza el tipo en inglés o español, con tildes y separadores', () => {
    expect(normalizeAnalyticType('Detección de Objetos')).toBe('object_detection');
    expect(normalizeAnalyticType('deteccion_de_objetos')).toBe('object_detection');
    expect(normalizeAnalyticType('Reconocimiento Facial')).toBe('face_recognition');
    expect(normalizeAnalyticType('Conteo de Personas')).toBe('people_counting');
    expect(normalizeAnalyticType('Detección de Intrusión')).toBe('intrusion_detection');
    expect(normalizeAnalyticType('Lectura de Placas')).toBe('plate_recognition');
    expect(normalizeAnalyticType('Comportamiento humano')).toBe('comportamiento_humano');
    expect(normalizeAnalyticType('Cruce de Linea')).toBe('cruce_de_linea');
    expect(normalizeAnalyticType('Objeto en area')).toBe('objeto_en_area');
    expect(normalizeAnalyticType('Regla de escena: Aglomeración')).toBe('regla_de_escena');
    expect(normalizeAnalyticType('')).toBe('');
  });

  it('etiqueta y color por tipo, con respaldo para tipos desconocidos', () => {
    expect(getAnalyticTypeLabel('object-detection')).toBe('Detección de Objetos');
    expect(getAnalyticTypeLabel('regla_de_escena')).toBe('Regla de escena');
    expect(getAnalyticTypeLabel('tipo_nuevo')).toBe('tipo nuevo');

    expect(getAnalyticTypeColor('Detección de Objetos')).toBe('var(--color-analytic-object-detection)');
    expect(getAnalyticTypeColor('Reconocimiento Facial')).toBe('var(--color-analytic-face-recognition)');
    expect(getAnalyticTypeColor('Lectura de Placas')).toBe('var(--color-analytic-plate-recognition)');
    expect(getAnalyticTypeColor('Conteo de Personas')).toBe('var(--color-analytic-people-counting)');
    expect(getAnalyticTypeColor('Detección de Intrusión')).toBe('var(--color-analytic-intrusion-detection)');
    expect(getAnalyticTypeColor('Comportamiento humano')).toBe('var(--color-analytic-comportamiento-humano)');
    expect(getAnalyticTypeColor('Cruce de Linea')).toBe('var(--color-analytic-cruce-de-linea)');
    expect(getAnalyticTypeColor('Objeto en area')).toBe('var(--color-analytic-objeto-en-area)');
    expect(getAnalyticTypeColor('Regla de escena')).toBe('var(--color-analytic-regla-de-escena)');
    expect(getAnalyticTypeColor('Unknown analytic')).toBe('var(--color-analytic-unknown)');
  });

  it('etiqueta las funcionalidades de la licencia; sin token propio usan el color desconocido', () => {
    expect(getAnalyticTypeLabel('control_de_aforo')).toBe('Control de Aforo');
    expect(getAnalyticTypeLabel('gestion_de_estacionamientos')).toBe('Gestión de Estacionamientos');
    expect(getAnalyticTypeColor('control_de_aforo')).toBe('var(--color-analytic-unknown)');
  });

  it('etiqueta corta del selector de cámaras, o el propio tipo', () => {
    expect(getAnalyticTypeShortLabel('face_recognition')).toBe('Facial');
    expect(getAnalyticTypeShortLabel('lpr')).toBe('LPR');
    expect(getAnalyticTypeShortLabel('tipo_nuevo')).toBe('tipo_nuevo');
  });

  it('color de evento por palabra clave, en orden de prioridad', () => {
    expect(getAnalyticEventColor('')).toBe('var(--primary)');
    expect(getAnalyticEventColor('', '#000')).toBe('#000');
    expect(getAnalyticEventColor('Regla de escena: Aglomeración')).toBe('var(--color-analytic-regla-de-escena)');
    expect(getAnalyticEventColor('Análisis de Tráfico')).toBe('#6366f1');
    expect(getAnalyticEventColor('Control de aforo')).toBe('#f59e0b');
    expect(getAnalyticEventColor('Cruce de linea')).toBe('#10b981');
    expect(getAnalyticEventColor('Reconocimiento facial')).toBe('#a855f7');
    expect(getAnalyticEventColor('Gestión de estacionamientos')).toBe('#0891b2');
    expect(getAnalyticEventColor('Objeto en area')).toBe('#3b82f6');
    expect(getAnalyticEventColor('Intrusion')).toBe('#ef4444');
    expect(getAnalyticEventColor('Lectura de placa')).toBe('#00bba7');
    expect(getAnalyticEventColor('otra cosa')).toBe('#2b7fff');
  });

  it('etiqueta de evento: regla de escena con título, o el texto con espacios', () => {
    expect(getAnalyticEventLabel('cruce_de_linea')).toBe('cruce de linea');
    expect(getAnalyticEventLabel('')).toBe('Desconocido');
    expect(getAnalyticEventLabel('Regla de escena')).toContain('Regla de escena');
  });
});
