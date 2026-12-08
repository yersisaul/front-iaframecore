export interface SystemParametersValues {
  humbral_similitud_color: number;
  humbral_similitud_reid: number;
  max_frames_to_delete: number;
  segundos_previos: number;
  segundos_posteriores: number;
}

export type SystemParameterKey = keyof SystemParametersValues;

export type SystemParametersUpdatePayload = Partial<SystemParametersValues>;

export interface SystemParametersResponse {
  parameters: SystemParametersValues;
  updated_by: string | null;
  updated_at: string | null;
}

export interface SystemParameterMeta {
  key: SystemParameterKey;
  label: string;
  description: string;
  min: number;
  max: number;
  defaultValue: number;
  unit: string;
  category: 'deteccion' | 'clips';
}

export const DEFAULT_SYSTEM_PARAMETERS: SystemParametersValues = {
  humbral_similitud_color: 200,
  humbral_similitud_reid: 70,
  max_frames_to_delete: 90,
  segundos_previos: 5,
  segundos_posteriores: 5
};

export const SYSTEM_PARAMETERS_META: readonly SystemParameterMeta[] = [
  {
    key: 'humbral_similitud_color',
    label: 'Umbral de Similitud de Color',
    description: 'Distancia RGB máxima para considerar dos colores iguales (0 = idénticos).',
    min: 10,
    max: 250,
    defaultValue: 200,
    unit: 'RGB',
    category: 'deteccion'
  },
  {
    key: 'humbral_similitud_reid',
    label: 'Umbral de Similitud ReID',
    description: 'Similitud mínima (%) entre siluetas para reidentificar un objetivo.',
    min: 30,
    max: 100,
    defaultValue: 70,
    unit: '%',
    category: 'deteccion'
  },
  {
    key: 'max_frames_to_delete',
    label: 'Máximo de Frames sin Detección',
    description: 'Cantidad de frames sin observar un ID para darlo por desaparecido.',
    min: 30,
    max: 300,
    defaultValue: 90,
    unit: 'frames',
    category: 'deteccion'
  },
  {
    key: 'segundos_previos',
    label: 'Segundos Previos del Clip',
    description: 'Segundos anteriores al instante del evento incluidos en el clip de video.',
    min: 0,
    max: 20,
    defaultValue: 5,
    unit: 'seg',
    category: 'clips'
  },
  {
    key: 'segundos_posteriores',
    label: 'Segundos Posteriores del Clip',
    description: 'Segundos posteriores al instante del evento incluidos en el clip de video.',
    min: 0,
    max: 20,
    defaultValue: 5,
    unit: 'seg',
    category: 'clips'
  }
];

