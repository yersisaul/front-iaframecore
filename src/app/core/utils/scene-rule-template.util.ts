import type { SceneRuleTemplateParam } from '../domain/entities/scene-rule.models';

/** Opción de un parámetro de plantilla de tipo lista (la forma que pinta el selector). */
export interface TemplateParamOption {
  value: string;
  label: string;
  /** Texto secundario bajo la etiqueta (p. ej. la descripción del tipo de zona). */
  hint?: string;
  /** Encabezado de grupo. */
  group?: string;
}

/**
 * Unidades de medida que el core escribe al final de la etiqueta de un parámetro numérico
 * (p. ej. «Duración (s)», «Distancia máxima (m)»). El contrato no trae un campo `unidad`, así que se
 * reconocen solo estas; cualquier otro paréntesis («Personas (mínimo)») se deja como parte del texto.
 */
export const KNOWN_PARAM_UNITS: ReadonlySet<string> = new Set([
  'ms', 's', 'seg', 'min', 'h', 'm', 'cm', 'km', 'm/s', 'km/h', '%', 'px', 'fps'
]);

export interface TemplateParamView {
  /** Etiqueta sin la unidad (la unidad se muestra como badge dentro del campo). */
  label: string;
  unit: string | null;
  kind: 'select' | 'number';
}

/** Cómo debe presentarse un parámetro de plantilla: tipo de control, etiqueta limpia y unidad. */
export function describeTemplateParam(param: SceneRuleTemplateParam): TemplateParamView {
  if (Array.isArray(param.tipo)) {
    return { label: param.etiqueta, unit: null, kind: 'select' };
  }
  const match = /^(.*\S)\s*\(([^()]+)\)\s*$/.exec(param.etiqueta);
  const unit = match?.[2].trim();
  if (match && unit && KNOWN_PARAM_UNITS.has(unit.toLowerCase())) {
    return { label: match[1], unit, kind: 'number' };
  }
  return { label: param.etiqueta, unit: null, kind: 'number' };
}

/**
 * Orden de presentación de los parámetros de una plantilla: primero los de tipo lista (selectores, que ocupan toda
 * la fila, p. ej. «Tipo de zona») y después los numéricos, que comparten fila. Conserva el orden relativo del core.
 */
export function orderTemplateParams(params: readonly SceneRuleTemplateParam[] | null | undefined): SceneRuleTemplateParam[] {
  const list = params ?? [];
  return [...list.filter(p => Array.isArray(p.tipo)), ...list.filter(p => !Array.isArray(p.tipo))];
}

/** Valor especial de los parámetros `zona`: aplica a toda la escena. */
export const ANY_ZONE_VALUE = '(cualquiera)';
export const ZONE_GROUP_IN_CAMERA = 'En esta cámara';
export const ZONE_GROUP_OTHERS = 'Otras opciones';

export interface TemplateParamOptionsContext {
  /** Descripción de cada tipo de zona (`catalogo.tipos_zona`). */
  zoneDescriptions: Record<string, string>;
  /** Tipos de zona que la cámara ya tiene dibujados. */
  cameraZoneTypes: ReadonlySet<string>;
}

/**
 * Opciones del selector de un parámetro de plantilla de tipo lista. Para `zona` cada opción lleva el tipo como
 * etiqueta y su descripción como `hint`, y se agrupan primero las zonas que la cámara ya tiene. Para el resto de
 * parámetros, valor y etiqueta coinciden.
 */
export function buildTemplateParamOptions(
  param: SceneRuleTemplateParam,
  context: TemplateParamOptionsContext
): TemplateParamOption[] {
  if (!Array.isArray(param.tipo)) {
    return [];
  }
  const values = [...new Set(param.tipo)];
  if (param.clave !== 'zona') {
    return values.map(value => ({ value, label: value }));
  }

  const inCamera = values.filter(v => context.cameraZoneTypes.has(v));
  const anyZone = values.filter(v => v === ANY_ZONE_VALUE && !context.cameraZoneTypes.has(v));
  const others = values.filter(v => v !== ANY_ZONE_VALUE && !context.cameraZoneTypes.has(v));

  // Los títulos de grupo solo aportan cuando hay zonas propias que separar del resto
  const groupOthers = inCamera.length > 0 ? ZONE_GROUP_OTHERS : undefined;

  return [
    ...inCamera.map(value => ({ value, label: value, hint: context.zoneDescriptions[value], group: ZONE_GROUP_IN_CAMERA })),
    ...anyZone.map(value => ({ value, label: value, hint: 'Toda la escena', group: groupOthers })),
    ...others.map(value => ({ value, label: value, hint: context.zoneDescriptions[value], group: groupOthers }))
  ];
}

/** Valor inicial de cada parámetro: su defecto, la primera opción de la lista o el mínimo (1 si no hay). */
export function initialTemplateParamValues(
  params: readonly SceneRuleTemplateParam[] | null | undefined,
  optionsFor: (param: SceneRuleTemplateParam) => TemplateParamOption[]
): Record<string, any> {
  const values: Record<string, any> = {};
  for (const p of params || []) {
    if (p.defecto !== undefined && p.defecto !== null && p.defecto !== '') {
      values[p.clave] = p.defecto;
    } else if (Array.isArray(p.tipo) && p.tipo.length > 0) {
      values[p.clave] = optionsFor(p)[0]?.value ?? p.tipo[0];
    } else {
      values[p.clave] = p.minimo ?? 1;
    }
  }
  return values;
}

/** Los parámetros numéricos se guardan como número (salvo vacío o texto no numérico, que se dejan tal cual). */
export function coerceTemplateParamValue(param: SceneRuleTemplateParam, rawValue: any): any {
  if ((param.tipo === 'entero' || param.tipo === 'numero') && rawValue !== '' && rawValue !== null && rawValue !== undefined) {
    const num = Number(rawValue);
    return Number.isNaN(num) ? rawValue : num;
  }
  return rawValue;
}
