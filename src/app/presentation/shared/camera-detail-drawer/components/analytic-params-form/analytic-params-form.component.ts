import { Component, Input, Output, EventEmitter, signal, computed, effect, inject, HostListener, OnChanges, SimpleChanges, ElementRef, Injector, afterNextRender, type WritableSignal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ListService } from '../../../../../core/services/list.service';
import { stripDiacritics } from '../../../../../core/utils/analytic-display.util';
import { MetricInputComponent } from '../../../metric-input/metric-input.component';
import { CustomSelectComponent, SelectOption } from '../../../custom-select/custom-select.component';
import {
  ANALYTIC_GEOMETRY_DEFAULTS,
  ANALYTIC_PARAM_SPECS,
  FACE_SIMILARITY_DEFAULT_PCT,
  FACE_SIMILARITY_MAX_RAW,
  analyticParamDefault,
  analyticParamHint,
  analyticParamRangeError,
  analyticParamValidationMessage,
  isAnalyticParamOutOfRange,
  type AnalyticGeometryType,
  type AnalyticParamSpec
} from '../../../../../core/domain/entities/analytic.models';

export interface AnalyticTypeOption {
  id: string;
  name: string;
  backendType: string;
  geometryType: AnalyticGeometryType;
  icon: string;
  defaultModel: string;
  fixedModel?: string;
  category?: string;
  maxAreas: number;
}

export interface ModelClassOption {
  classIndex: number;
  className: string;
}

export interface NodeModelItem {
  fullPath: string;
  cleanName: string;
  category: string;
  classes: ModelClassOption[];
}

export interface NumericParamFieldDescriptor {
  readonly key: string;
  readonly label: string;
  readonly unit?: string;
  readonly step?: number;
}

const NUMERIC_PARAM_FIELDS_BY_TYPE: Readonly<Record<string, readonly NumericParamFieldDescriptor[]>> = {
  object_in_area: [
    { key: 'tiempo_permanencia', label: 'Tiempo de Permanencia', unit: 'seg' },
    { key: 'prueba_movimiento', label: 'Sensibilidad de Movimiento', unit: 'px' }
  ],
  parking_management: [
    { key: 'n_validaciones', label: 'Fotogramas de Validación', unit: 'frames' }
  ],
  object_surveillance: [
    { key: 'prueba_movimiento', label: 'Sensibilidad de Movimiento', unit: 'px' }
  ],
  persons_with_objects: [
    { key: 'escala_orbita', label: 'Radio / Órbita de Proximidad', step: 0.05 },
    { key: 'n_detecciones', label: 'Detecciones Continuas', unit: 'hits' }
  ],
  object_permanence: [
    { key: 'humbral_maximo', label: 'Tiempo Máximo de Permanencia', unit: 'seg' },
    { key: 'humbral_minimo', label: 'Tiempo Mínimo para Métricas', unit: 'seg' }
  ],
  object_proximity: [
    { key: 'n_objetos', label: 'Cantidad Mínima de Objetos', unit: 'objetos' },
    { key: 'escala_orbita', label: 'Radio / Órbita de Proximidad', step: 0.05 },
    { key: 'consecutive_frames_matched', label: 'Fotogramas Consecutivos', unit: 'frames', step: 1 }
  ],
  vehicle_surveillance: [
    { key: 'tiempo_vigilancia', label: 'Tiempo Cercano a Vehículo', unit: 'seg' },
    { key: 'tiempo_descenso', label: 'Tiempo Máximo de Descenso', unit: 'seg' },
    { key: 'similitud', label: 'Porcentaje de Similitud', unit: '%' },
    { key: 'n_embeddings', label: 'Muestras de Silueta (Embeddings)', unit: 'muestras' }
  ],
  crowd_gathering: [
    { key: 'minimo_personas', label: 'Mínimo de Personas', unit: 'personas' },
    { key: 'densidad', label: 'Densidad Poblacional', unit: 'm', step: 0.0005 }
  ],
  object_out_of_area: [
    { key: 'tiempo_abandono', label: 'Tiempo de Abandono', unit: 'seg' }
  ],
  speed_measurement: [
    { key: 'max_speed', label: 'Velocidad Máxima Permitida', unit: 'km/h' },
    { key: 'min_points_for_speed', label: 'Puntos Mínimos de Calibración', unit: 'puntos' },
    { key: 'distancia_a_b', label: 'Distancia Superior (A -> B)', unit: 'm' },
    { key: 'distancia_b_c', label: 'Distancia Lateral (B -> C)', unit: 'm' }
  ],
  human_behavior: [
    { key: 'tiempo_comportamiento', label: 'Tiempo de Secuencia', unit: 'seg' },
    { key: 'confianza_postura', label: 'Confianza Mínima de Postura', step: 0.05 }
  ],
  face_recognition: [
    { key: 'n_detecciones_rf', label: 'Filtro de Detecciones Previas' },
    { key: 'n_reconocimientos_rf', label: 'Confirmaciones de Coincidencia' }
  ],
  capacity_control: [
    { key: 'aforo_maximo', label: 'Aforo Máximo Permitido', unit: 'personas' },
    { key: 'aforo_actual', label: 'Conteo de Aforo Inicial', unit: 'personas' }
  ]
};

const FRAMES_MATCHED_DEFAULT = analyticParamDefault('object_proximity', 'consecutive_frames_matched');

/** Respaldo de `paramSpec` para una clave que el tipo elegido no tiene (sin límites). */
const NO_PARAM_SPEC: AnalyticParamSpec = { label: '', hint: '', min: -Infinity, max: Infinity, default: 0 };

@Component({
  selector: 'app-analytic-params-form',
  standalone: true,
  imports: [MetricInputComponent, CustomSelectComponent, CommonModule, FormsModule],
  templateUrl: './analytic-params-form.component.html',
  styleUrls: ['./analytic-params-form.component.css']
})
export class AnalyticParamsFormComponent implements OnChanges {
  private readonly hostEl = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);

  /** Lleva a la vista el campo resaltado por un error, en cuanto se pinta el resaltado. */
  scrollToHighlightedField(): void {
    afterNextRender(
      () =>
        this.hostEl.nativeElement
          .querySelector('.element-highlight-amber-pulse')
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
      { injector: this.injector }
    );
  }

  private readonly listService = inject(ListService);
  private restoredInitialRef: any = null;
  private hasAutoRestoredLists = false;

  @Input() availableModels: any = null;
  @Input() initialValues: any = null;
  @Input() highlightError: boolean = false;
  @Input() highlightErrorTarget: string | null = null;

  /** Error devuelto por el servidor para un campo concreto: se muestra bajo ese control. */
  private readonly serverFieldErrorSignal = signal<{ target: string; message: string } | null>(null);
  @Input() set serverFieldError(value: { target: string; message: string } | null) {
    this.serverFieldErrorSignal.set(value ?? null);
  }
  get serverFieldError(): { target: string; message: string } | null {
    return this.serverFieldErrorSignal();
  }

  @Output() formChanged = new EventEmitter<any>();
  @Output() geometryTypeChanged = new EventEmitter<'polygon' | 'speed_quad' | 'line'>();

  readonly availableModelsSignal = signal<any>(null);

  // Catálogo completo de las 16 analíticas especificadas en README_ANALYTICS.md
  readonly analyticTypes: AnalyticTypeOption[] = [
    { id: 'object_in_area', name: 'Objeto en área', backendType: 'Objeto en area', geometryType: 'polygon', icon: 'icon-camara', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 10 },
    { id: 'parking_management', name: 'Gestión de estacionamientos', backendType: 'Gestion de estacionamientos', geometryType: 'polygon', icon: 'icon-location-pin', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 10 },
    { id: 'object_surveillance', name: 'Vigilancia de Objeto', backendType: 'Vigilancia de Objeto', geometryType: 'polygon', icon: 'icon-cpu', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 10 },
    { id: 'persons_with_objects', name: 'Personas con objetos', backendType: 'Personas con objetos', geometryType: 'polygon', icon: 'icon-users', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 10 },
    { id: 'object_permanence', name: 'Permanencia de objeto', backendType: 'Permanencia de objeto', geometryType: 'polygon', icon: 'icon-clock', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 10 },
    { id: 'object_proximity', name: 'Cercanía entre objetos', backendType: 'Cercania entre objetos', geometryType: 'polygon', icon: 'icon-filter', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 10 },
    { id: 'vehicle_surveillance', name: 'Vigilancia vehicular', backendType: 'Vigilancia vehicular', geometryType: 'polygon', icon: 'icon-camara', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 10 },
    { id: 'crowd_gathering', name: 'Aglomeración', backendType: 'Aglomeracion', geometryType: 'polygon', icon: 'icon-users', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 10 },
    { id: 'object_out_of_area', name: 'Objeto fuera de área', backendType: 'Objeto fuera de area', geometryType: 'polygon', icon: 'icon-close', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 10 },
    { id: 'speed_measurement', name: 'Medición de velocidad', backendType: 'Medicion de velocidad', geometryType: 'speed_quad', icon: 'icon-speed', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 1 },
    { id: 'human_behavior', name: 'Comportamiento humano', backendType: 'Comportamiento humano', geometryType: 'polygon', icon: 'icon-users', defaultModel: 'generic_stgcn_model.pth', category: 'pose_estimation_models', maxAreas: 1 },
    { id: 'face_recognition', name: 'Reconocimiento facial', backendType: 'Reconocimiento facial', geometryType: 'polygon', icon: 'icon-user', defaultModel: 'dependencias/weights/face_detection/yolov8n-face-5keypoints.pt', fixedModel: 'dependencias/weights/face_detection/yolov8n-face-5keypoints.pt', category: 'face_recognition_models', maxAreas: 1 },
    { id: 'license_plate_recognition', name: 'Reconocimiento de placas', backendType: 'Reconocimiento de placas', geometryType: 'polygon', icon: 'icon-car', defaultModel: 'dependencias/weights/licence_detector/placas.pt', fixedModel: 'dependencias/weights/licence_detector/placas.pt', category: 'license_plate_models', maxAreas: 1 },
    { id: 'line_crossing', name: 'Cruce de Línea', backendType: 'Cruce de Linea', geometryType: 'line', icon: 'icon-chevron-right', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 10 },
    { id: 'capacity_control', name: 'Control de aforo', backendType: 'Control de aforo', geometryType: 'line', icon: 'icon-users', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 10 },
    { id: 'traffic_analysis', name: 'Análisis de tráfico', backendType: 'Analisis de trafico', geometryType: 'line', icon: 'icon-camara', defaultModel: 'yolo26m.pt', category: 'object_detection_models', maxAreas: 10 }
  ];

  // Estado del Formulario
  readonly selectedType = signal<string>('object_in_area');
  readonly selectedModel = signal<string>('yolo26m.pt');
  readonly selectedTracker = signal<string>('Sort');
  readonly selectedClassIndexes = signal<number[]>([]);

  // Sub-modelos Específicos Adicionales
  readonly poseEstimationModel = signal<string>('dependencias/weights/pose_estimation/generic_stgcn_model.pth');
  readonly featureExtractorModel = signal<string>('reid_osnet.pth');
  readonly nDeteccionesPersonasObjetos = signal<number>(analyticParamDefault('persons_with_objects', 'n_detecciones'));

  // Desplegable de selección múltiple de clases
  readonly isClassesDropdownOpen = signal<boolean>(false);
  readonly classSearchQuery = signal<string>('');

  // Desplegable de selección múltiple de listas de control
  readonly isListsDropdownOpen = signal<boolean>(false);

  // Sliders Fluidos & Parámetros Generales
  readonly confThres = signal<number>(0.5);
  readonly iouThres = signal<number>(0.45);
  readonly maxAge = signal<number>(90);
  readonly minHits = signal<number>(2);
  readonly iouTrackerThreshold = signal<number>(0.15);
  readonly tiempoReactivacion = signal<number>(5.0);
  readonly metadatos = signal<boolean>(false);
  readonly scaleFactor = signal<number>(ANALYTIC_GEOMETRY_DEFAULTS.scaleFactor);
  readonly zonaLinea = signal<number>(20);

  // Campos Específicos por Tipo de Analítica (README_ANALYTICS.md)
  readonly tiempoPermanencia = signal<number>(analyticParamDefault('object_in_area', 'tiempo_permanencia'));
  readonly pruebaMovimiento = signal<number>(analyticParamDefault('object_in_area', 'prueba_movimiento'));
  readonly colorFiltro = signal<string>('Sin color');
  readonly nValidacionesEstacionamiento = signal<number>(analyticParamDefault('parking_management', 'n_validaciones'));
  readonly parteDeCuerpo = signal<string>('Cabeza');
  readonly pertenenciaObjeto = signal<string>('Con objeto');
  readonly escalaOrbita = signal<number>(analyticParamDefault('object_proximity', 'escala_orbita'));
  readonly humbralMaximo = signal<number>(analyticParamDefault('object_permanence', 'humbral_maximo'));
  readonly humbralMinimo = signal<number>(analyticParamDefault('object_permanence', 'humbral_minimo'));
  readonly nObjetosCercanos = signal<number>(analyticParamDefault('object_proximity', 'n_objetos'));
  readonly consecutiveFramesMatched = signal<number>(analyticParamDefault('object_proximity', 'consecutive_frames_matched'));
  readonly tiempoVigilanciaVehicular = signal<number>(analyticParamDefault('vehicle_surveillance', 'tiempo_vigilancia'));
  readonly tiempoDescenso = signal<number>(analyticParamDefault('vehicle_surveillance', 'tiempo_descenso'));
  readonly similitudProp = signal<number>(analyticParamDefault('vehicle_surveillance', 'similitud'));
  readonly nEmbeddings = signal<number>(analyticParamDefault('vehicle_surveillance', 'n_embeddings'));
  readonly minimoPersonas = signal<number>(analyticParamDefault('crowd_gathering', 'minimo_personas'));
  readonly densidadAglomeracion = signal<number>(analyticParamDefault('crowd_gathering', 'densidad'));
  readonly tiempoAbandono = signal<number>(analyticParamDefault('object_out_of_area', 'tiempo_abandono'));
  readonly maxSpeed = signal<number>(analyticParamDefault('speed_measurement', 'max_speed'));
  readonly distanciaAB = signal<number>(analyticParamDefault('speed_measurement', 'distancia_a_b'));
  readonly distanciaBC = signal<number>(analyticParamDefault('speed_measurement', 'distancia_b_c'));
  readonly minPointsForSpeed = signal<number>(analyticParamDefault('speed_measurement', 'min_points_for_speed'));
  readonly tiempoComportamiento = signal<number>(analyticParamDefault('human_behavior', 'tiempo_comportamiento'));
  readonly condicionEventoComportamiento = signal<string>('Cumple');
  readonly confianzaPostura = signal<number>(analyticParamDefault('human_behavior', 'confianza_postura'));
  readonly confianzaRF = signal<number>(analyticParamDefault('face_recognition', 'confianza_rf'));
  readonly nDeteccionesRF = signal<number>(analyticParamDefault('face_recognition', 'n_detecciones_rf'));
  readonly nReconocimientosRF = signal<number>(analyticParamDefault('face_recognition', 'n_reconocimientos_rf'));
  readonly aforoMaximo = signal<number>(analyticParamDefault('capacity_control', 'aforo_maximo'));
  readonly aforoActual = signal<number>(analyticParamDefault('capacity_control', 'aforo_actual'));
  readonly strDirection = signal<string>('Bidireccional');
  readonly selectedListIds = signal<string[]>([]);

  /** Señal de cada parámetro numérico de ANALYTIC_PARAM_SPECS, por clave. */
  private readonly paramSignals: Readonly<Record<string, WritableSignal<number>>> = {
    tiempo_permanencia: this.tiempoPermanencia,
    prueba_movimiento: this.pruebaMovimiento,
    n_validaciones: this.nValidacionesEstacionamiento,
    escala_orbita: this.escalaOrbita,
    n_detecciones: this.nDeteccionesPersonasObjetos,
    humbral_maximo: this.humbralMaximo,
    humbral_minimo: this.humbralMinimo,
    n_objetos: this.nObjetosCercanos,
    consecutive_frames_matched: this.consecutiveFramesMatched,
    tiempo_vigilancia: this.tiempoVigilanciaVehicular,
    tiempo_descenso: this.tiempoDescenso,
    similitud: this.similitudProp,
    n_embeddings: this.nEmbeddings,
    minimo_personas: this.minimoPersonas,
    densidad: this.densidadAglomeracion,
    tiempo_abandono: this.tiempoAbandono,
    max_speed: this.maxSpeed,
    min_points_for_speed: this.minPointsForSpeed,
    distancia_a_b: this.distanciaAB,
    distancia_b_c: this.distanciaBC,
    tiempo_comportamiento: this.tiempoComportamiento,
    confianza_postura: this.confianzaPostura,
    confianza_rf: this.confianzaRF,
    n_detecciones_rf: this.nDeteccionesRF,
    n_reconocimientos_rf: this.nReconocimientosRF,
    aforo_maximo: this.aforoMaximo,
    aforo_actual: this.aforoActual
  };
  readonly selectedListId = computed<string>(() => this.selectedListIds()[0] || '');
  readonly isFixedModelAnalytic = computed<boolean>(() => {
    const selId = this.selectedType();
    return selId === 'face_recognition' || selId === 'license_plate_recognition';
  });

  readonly isModelDropdownBelow = computed<boolean>(() => {
    return this.selectedType() === 'human_behavior';
  });

  readonly classTimes = signal<number[]>([]);
  readonly draggedClassIndex = signal<number | null>(null);
  readonly previewClassTargetIndex = signal<number | null>(null);
  readonly draggedClassCardHeight = signal<number>(0);
  readonly isClassTransitionDisabled = signal<boolean>(false);
  private isClassPointerDragging = false;
  private classDragProxyEl: HTMLElement | null = null;

  getClassRowTransform(index: number): string | null {
    const dragged = this.draggedClassIndex();
    if (dragged === index) return null;

    const target = this.previewClassTargetIndex();
    if (dragged !== null && target !== null && dragged !== target) {
      const shiftHeight = this.draggedClassCardHeight() > 0 ? this.draggedClassCardHeight() + 8 : 45;
      if (dragged < target && index > dragged && index <= target) {
        return `translate3d(0, -${shiftHeight}px, 0)`;
      }
      if (dragged > target && index < dragged && index >= target) {
        return `translate3d(0, ${shiftHeight}px, 0)`;
      }
    }
    return null;
  }

  startClassPointerDrag(index: number, event: PointerEvent): void {
    if (this.selectedClassIndexes().length <= 1) return;

    const target = event.target as HTMLElement;
    if (target && target.closest('input, button, select, textarea')) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const rowElements = Array.from(document.querySelectorAll('.class-time-row')) as HTMLElement[];
    const targetRowEl = rowElements[index] || (event.currentTarget as HTMLElement);
    if (!targetRowEl) return;

    const rect = targetRowEl.getBoundingClientRect();
    const grabOffsetX = event.clientX - rect.left;
    const grabOffsetY = event.clientY - rect.top;
    const draggedHeight = rect.height;

    this.draggedClassCardHeight.set(draggedHeight);

    const slotMidpoints = rowElements.map((el) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2;
    });

    const thresholds: number[] = [];
    for (let i = 0; i < slotMidpoints.length - 1; i++) {
      thresholds.push((slotMidpoints[i] + slotMidpoints[i + 1]) / 2);
    }

    const proxy = targetRowEl.cloneNode(true) as HTMLElement;
    proxy.classList.add('global-drag-proxy-card');
    proxy.style.position = 'fixed';
    proxy.style.top = '0px';
    proxy.style.left = '0px';
    proxy.style.width = `${rect.width}px`;
    proxy.style.height = `${rect.height}px`;
    proxy.style.zIndex = '999999';
    proxy.style.pointerEvents = 'none';
    proxy.style.transform = `translate3d(${event.clientX - grabOffsetX}px, ${event.clientY - grabOffsetY}px, 0)`;

    document.body.appendChild(proxy);
    this.classDragProxyEl = proxy;

    this.isClassPointerDragging = true;
    this.draggedClassIndex.set(index);
    this.previewClassTargetIndex.set(index);

    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';

    const onPointerMove = (moveEv: PointerEvent) => {
      if (!this.isClassPointerDragging || !this.classDragProxyEl) return;

      const posX = moveEv.clientX - grabOffsetX;
      const posY = moveEv.clientY - grabOffsetY;
      this.classDragProxyEl.style.transform = `translate3d(${posX}px, ${posY}px, 0)`;

      const draggedCenterY = posY + draggedHeight / 2;
      let candidateIndex = 0;
      for (let i = 0; i < thresholds.length; i++) {
        if (draggedCenterY >= thresholds[i]) {
          candidateIndex = i + 1;
        }
      }

      if (this.previewClassTargetIndex() !== candidateIndex) {
        this.previewClassTargetIndex.set(candidateIndex);
      }
    };

    const onPointerUp = () => {
      if (!this.isClassPointerDragging) return;

      if (this.classDragProxyEl && this.classDragProxyEl.parentNode) {
        this.classDragProxyEl.parentNode.removeChild(this.classDragProxyEl);
        this.classDragProxyEl = null;
      }

      const sourceIdx = this.draggedClassIndex();
      const targetIdx = this.previewClassTargetIndex();
      this.isClassPointerDragging = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);

      this.isClassTransitionDisabled.set(true);

      if (sourceIdx !== null && targetIdx !== null && sourceIdx !== targetIdx) {
        this.selectedClassIndexes.update(list => {
          const updated = [...list];
          const [movedItem] = updated.splice(sourceIdx, 1);
          updated.splice(targetIdx, 0, movedItem);
          return updated;
        });
        this.classTimes.update(times => {
          const updated = [...times];
          const movedTime = updated[sourceIdx] ?? 1;
          updated.splice(sourceIdx, 1);
          updated.splice(targetIdx, 0, movedTime);
          return updated;
        });
        this.emitFormValues();
      }

      this.draggedClassIndex.set(null);
      this.previewClassTargetIndex.set(null);

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          this.isClassTransitionDisabled.set(false);
        });
      });
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  }

  readonly watchlists = computed(() => this.listService.lists());

  getListsForType(type: 'RF' | 'LPR'): any[] {
    const all = this.watchlists();
    if (type === 'RF') {
      return all.filter(l => {
        const t = (l.list_type || '').toLowerCase();
        return t === 'rf' || t === 'face_recognition' || t === 'rostros' || t === 'faces';
      });
    } else {
      return all.filter(l => {
        const t = (l.list_type || '').toLowerCase();
        return t === 'lpr' || t === 'license_plate_recognition' || t === 'plate_recognition' || t === 'vehiculos' || t === 'placas';
      });
    }
  }

  isListSelected(listId: string): boolean {
    return this.selectedListIds().includes(listId);
  }

  toggleControlList(listId: string, event?: Event): void {
    event?.stopPropagation();
    this.toggleListSelection(listId);
  }

  getSelectedLists(): Array<{ list_id: string; name: string; description: string }> {
    const allLists = this.watchlists();
    const rawClasses = this.initialValues?.detection_classes || this.initialValues?.detectionClasses;
    return this.selectedListIds().map(id => {
      const found = allLists.find(l => l.list_id === id);
      if (found) {
        return {
          list_id: found.list_id,
          name: found.name,
          description: found.description || ''
        };
      }
      const matchingRaw = Array.isArray(rawClasses)
        ? rawClasses.find((r: any) => (r?.list_id || r?.listId) === id)
        : null;
      return {
        list_id: id,
        name: matchingRaw?.class_name || id,
        description: ''
      };
    });
  }

  toggleListSelection(listId: string): void {
    this.selectedListIds.update(ids => {
      if (ids.includes(listId)) {
        return ids.filter(id => id !== listId);
      } else {
        return [...ids, listId];
      }
    });
  }

  // Catálogo Estructurado de Modelos y Clases del Nodo
  readonly nodeModelCatalog = computed<NodeModelItem[]>(() => {
    const raw = this.availableModelsSignal() || this.availableModels;
    if (!raw) return [];
    if (!raw) return [];

    const items: NodeModelItem[] = [];
    const infoModels = raw.info_models || raw.infoModels || raw;

    if (typeof infoModels === 'object' && infoModels !== null) {
      for (const catKey of Object.keys(infoModels)) {
        const catVal = infoModels[catKey];
        if (typeof catVal === 'object' && catVal !== null) {
          for (const modelPath of Object.keys(catVal)) {
            const classesObj = catVal[modelPath];
            const classList: ModelClassOption[] = [];

            if (typeof classesObj === 'object' && classesObj !== null) {
              for (const idxKey of Object.keys(classesObj)) {
                const idx = parseInt(idxKey, 10);
                if (!isNaN(idx)) {
                  classList.push({
                    classIndex: idx,
                    className: String(classesObj[idxKey])
                  });
                }
              }
            }

            classList.sort((a, b) => a.classIndex - b.classIndex);

            const cleanName = modelPath.split(/[/\\]/).pop() || modelPath;
            items.push({
              fullPath: modelPath,
              cleanName: cleanName,
              category: catKey,
              classes: classList
            });
          }
        }
      }
    }

    return items;
  });

  // Modelos dinámicos del nodo filtrados según el tipo de analítica seleccionada actualmente (Punto 1)
  readonly availableModelsForSelectedType = computed<NodeModelItem[]>(() => {
    const catalog = this.nodeModelCatalog();
    if (catalog.length === 0) return [];

    const typeObj = this.getSelectedAnalyticTypeObj();
    if (!typeObj) return catalog;

    if (typeObj.id === 'human_behavior' || typeObj.category === 'pose_estimation_models') {
      const poseModels = catalog.filter(m =>
        m.category === 'pose_estimation_models' ||
        m.category.toLowerCase().includes('pose') ||
        m.cleanName.endsWith('.pth')
      );
      return poseModels.length > 0 ? poseModels : catalog;
    }

    if (typeObj.id === 'face_recognition' || typeObj.category === 'face_recognition_models') {
      const faceModels = catalog.filter(m =>
        m.category.toLowerCase().includes('face') ||
        m.cleanName.toLowerCase().includes('face')
      );
      return faceModels.length > 0 ? faceModels : catalog;
    }

    if (typeObj.id === 'license_plate_recognition' || typeObj.category === 'license_plate_models') {
      const plateModels = catalog.filter(m =>
        m.category.toLowerCase().includes('plate') ||
        m.category.toLowerCase().includes('placa') ||
        m.cleanName.toLowerCase().includes('placas')
      );
      return plateModels.length > 0 ? plateModels : catalog;
    }

    // Por defecto (Analíticas de detección de objetos)
    const objectModels = catalog.filter(m =>
      !m.category.toLowerCase().includes('pose') &&
      !m.category.toLowerCase().includes('face') &&
      !m.category.toLowerCase().includes('plate') &&
      !m.category.toLowerCase().includes('placa')
    );
    return objectModels.length > 0 ? objectModels : catalog;
  });

  readonly modelCategories = computed(() => {
    const catalog = this.nodeModelCatalog();
    const typeObj = this.getSelectedAnalyticTypeObj();
    const isHumanBehavior = typeObj?.id === 'human_behavior';

    const map = new Map<string, NodeModelItem[]>();
    for (const item of catalog) {
      const isPose = item.category === 'pose_estimation_models' || item.category.toLowerCase().includes('pose') || item.cleanName.endsWith('.pth');

      if (isHumanBehavior) {
        if (!isPose) continue;
      } else {
        if (isPose) continue;
      }

      const catLabel = isPose
        ? '🧍 Modelos de Estimación de Pose'
        : (item.category === 'objet_detection_models' || item.category === 'object_detection_models')
          ? '🔷 Detección de Objetos'
          : item.category === 'face_recognition_models'
            ? '👤 Reconocimiento Facial'
            : item.category === 'license_plate_models'
              ? '🚘 Reconocimiento de Placas'
              : item.category;

      if (!map.has(catLabel)) {
        map.set(catLabel, []);
      }
      map.get(catLabel)!.push(item);
    }
    return Array.from(map.entries()).map(([label, models]) => ({ label, models }));
  });

  // Modelos del grupo pose_estimation_models para el selector específico de Comportamiento Humano (Punto 3)
  readonly availablePoseEstimationModels = computed<NodeModelItem[]>(() => {
    const catalog = this.nodeModelCatalog();
    return catalog.filter(m =>
      m.category === 'pose_estimation_models' ||
      m.category.toLowerCase().includes('pose') ||
      m.cleanName.endsWith('.pth')
    );
  });

  readonly availableModelList = computed<string[]>(() => {
    return this.nodeModelCatalog().map(m => m.cleanName);
  });

  readonly currentModelClasses = computed<ModelClassOption[]>(() => {
    if (this.isFixedModelAnalytic()) {
      return [];
    }
    const catalog = this.nodeModelCatalog();
    const selModel = this.selectedModel();
    if (!selModel && catalog.length > 0) return catalog[0].classes;
    const target = (selModel.split(/[/\\]/).pop() || selModel).toLowerCase();
    const found = catalog.find(
      m => m.cleanName.toLowerCase() === target ||
        m.fullPath.toLowerCase().endsWith(target)
    );
    return found ? found.classes : (catalog[0]?.classes || []);
  });

  readonly filteredModelClasses = computed<ModelClassOption[]>(() => {
    const classes = this.currentModelClasses();
    const query = this.classSearchQuery().trim().toLowerCase();
    if (!query) return classes;
    return classes.filter(c => c.className.toLowerCase().includes(query) || String(c.classIndex).includes(query));
  });

  getSelectedClassesSummary(): string {
    const selectedCount = this.selectedClassIndexes().length;
    if (this.selectedType() === 'object_proximity') {
      return `${selectedCount}/2 objetos`;
    }
    const total = this.currentModelClasses().length;
    return `${selectedCount}/${total} activas`;
  }

  isClassSelectionValid(): boolean {
    if (this.isFixedModelAnalytic()) {
      return true;
    }
    const count = this.selectedClassIndexes().length;
    if (this.selectedType() === 'object_proximity') {
      return count === 2;
    }
    return count >= 1;
  }

  /** Descriptores de campos numéricos (`app-metric-input`) para el tipo de analítica seleccionado. */
  readonly numericParamFields = computed<readonly NumericParamFieldDescriptor[]>(() => {
    return NUMERIC_PARAM_FIELDS_BY_TYPE[this.selectedType()] ?? [];
  });

  /** Cantidad de controles en grilla de Parámetros Específicos (sin sliders ni selector de listas). */
  readonly specificGridControlCount = computed<number>(() => {
    const sel = this.selectedType();
    let count = this.numericParamFields().length;
    if (sel === 'persons_with_objects') count += 2;
    if (sel === 'line_crossing' || sel === 'capacity_control') count += 1;
    if (sel === 'object_in_area' || sel === 'line_crossing') count += 1;
    if (sel === 'human_behavior') count += 1;
    return count;
  });

  readonly specificGridColClass = computed<string>(() =>
    this.specificGridControlCount() === 3 ? 'col-4' : 'col-6'
  );

  /** Valor actual del parámetro numérico por clave. */
  paramValue(paramKey: string): number {
    return this.paramSignals[paramKey]?.() ?? 0;
  }

  /** Actualiza el parámetro numérico por clave. */
  setParamValue(paramKey: string, value: number): void {
    this.paramSignals[paramKey]?.set(value);
  }

  /** Límites del parámetro para el tipo elegido (sin límites si el tipo no lo tiene). */
  paramSpec(paramKey: string): AnalyticParamSpec {
    return ANALYTIC_PARAM_SPECS[this.selectedType()]?.[paramKey] ?? NO_PARAM_SPEC;
  }

  /** Tooltip del parámetro: descripción y rango. */
  paramHint(paramKey: string): string {
    return analyticParamHint(this.paramSpec(paramKey));
  }

  /** Error bajo el campo del parámetro. */
  paramError(paramKey: string): string {
    const suffix = paramKey === 'humbral_minimo' ? ' (<= máx)' : '';
    return analyticParamRangeError(this.paramSpec(paramKey)) + suffix;
  }

  /** Tiempo mínimo mayor que el máximo (Permanencia de objeto). */
  private isMinAboveMax(paramKey: string): boolean {
    return paramKey === 'humbral_minimo' && this.humbralMinimo() > this.humbralMaximo();
  }

  /** Reconocimiento facial y de placas exigen al menos una lista de control. */
  private isListMissing(): boolean {
    const sel = this.selectedType();
    return (sel === 'face_recognition' || sel === 'license_plate_recognition') && this.selectedListIds().length === 0;
  }

  isParamInvalid(paramKey: string): boolean {
    if (paramKey === 'list_id') {
      return this.isListMissing();
    }
    const spec = ANALYTIC_PARAM_SPECS[this.selectedType()]?.[paramKey];
    const param = this.paramSignals[paramKey];
    return !!spec && !!param && (isAnalyticParamOutOfRange(spec, param()) || this.isMinAboveMax(paramKey));
  }

  /**
   * Al elegir un tipo, los parámetros que quedan fuera de su rango vuelven a su valor inicial: p. ej. escala_orbita,
   * que comparten Personas con objetos (0.1-0.9) y Cercanía entre objetos (1.0-1.9).
   */
  private applyParamDefaultsForType(typeId: string): void {
    for (const [key, spec] of Object.entries(ANALYTIC_PARAM_SPECS[typeId] ?? {})) {
      const param = this.paramSignals[key];
      if (param && isAnalyticParamOutOfRange(spec, param())) {
        param.set(spec.default);
      }
    }
  }

  /** Se intentó guardar con la selección de clases inválida: el mensaje se muestra bajo el selector. */
  readonly classSelectionAttempted = signal<boolean>(false);

  private classSelectionMessage(): string {
    return this.selectedType() === 'object_proximity'
      ? 'Para la analítica "Cercanía entre objetos" debes seleccionar exactamente 2 objetos (1º Núcleo, 2º Órbita) antes de guardar.'
      : 'Por favor, selecciona al menos un objeto o clase a monitorear antes de guardar.';
  }

  /** Mensaje bajo el selector de clases; desaparece solo en cuanto la selección es válida. */
  readonly classSelectionError = computed<string | null>(() => {
    if (this.classSelectionAttempted() && !this.isClassSelectionValid()) {
      return this.classSelectionMessage();
    }
    const server = this.serverFieldErrorSignal();
    return server?.target === 'classes' ? server.message : null;
  });

  /** Mensaje del servidor para un campo concreto (null si el error no es de ese campo). */
  serverErrorFor(target: string): string | null {
    const server = this.serverFieldErrorSignal();
    return server?.target === target ? server.message : null;
  }

  validateAllParams(): { valid: boolean; target?: string; message?: string } {
    if (!this.isClassSelectionValid()) {
      this.classSelectionAttempted.set(true);
      return {
        valid: false,
        target: 'classes',
        message: this.classSelectionMessage()
      };
    }
    this.classSelectionAttempted.set(false);

    const sel = this.selectedType();
    if (this.isListMissing()) {
      const listKind = sel === 'face_recognition' ? 'Facial' : 'LPR';
      return {
        valid: false,
        target: 'list_id',
        message: `Debes seleccionar al menos una Lista de Control ${listKind} para continuar.`
      };
    }
    for (const [key, spec] of Object.entries(ANALYTIC_PARAM_SPECS[sel] ?? {})) {
      const param = this.paramSignals[key];
      if (param && isAnalyticParamOutOfRange(spec, param())) {
        return { valid: false, target: key, message: analyticParamValidationMessage(spec) };
      }
      if (this.isMinAboveMax(key)) {
        return { valid: false, target: key, message: 'El Tiempo Mínimo no puede ser superior al Tiempo Máximo.' };
      }
    }

    return { valid: true };
  }

  getSelectedClassNames(): string {
    const selectedIndexes = this.selectedClassIndexes();
    const currentClasses = this.currentModelClasses();

    if (this.selectedType() === 'object_proximity') {
      if (selectedIndexes.length === 0) {
        return 'Elegir 2 objetos (1º Núcleo, 2º Órbita)';
      }
      if (selectedIndexes.length === 1) {
        const name0 = this.getObjectRoleName(0);
        return `1º Núcleo: ${name0} | (Falta 2º Órbita)`;
      }
      if (selectedIndexes.length >= 2) {
        const name0 = this.getObjectRoleName(0);
        const name1 = this.getObjectRoleName(1);
        return `1º Núcleo: ${name0} | 2º Órbita: ${name1}`;
      }
    }

    if (selectedIndexes.length === 0) {
      return 'Sin clases seleccionadas';
    }

    if (selectedIndexes.length === currentClasses.length && currentClasses.length > 0) {
      return 'Todas las clases';
    }
    const selectedNames = selectedIndexes.map(idx => {
      const found = currentClasses.find(c => c.classIndex === idx);
      return found ? found.className : String(idx);
    });

    return selectedNames.join(', ') || 'Sin clases seleccionadas';
  }

  getObjectRoleInfo(classIdx: number): { label: string; role: string; type: 'nucleus' | 'orbit' } | null {
    if (this.selectedType() !== 'object_proximity') return null;
    const indexes = this.selectedClassIndexes();
    const pos = indexes.indexOf(classIdx);
    if (pos === 0) {
      return { label: '1º Núcleo', role: 'Objeto Principal', type: 'nucleus' };
    }
    if (pos === 1) {
      return { label: '2º Órbita', role: 'Objeto Secundario', type: 'orbit' };
    }
    return null;
  }

  getObjectRoleName(index: number): string {
    const indexes = this.selectedClassIndexes();
    if (index < 0 || index >= indexes.length) return '';
    const classIdx = indexes[index];
    const found = this.currentModelClasses().find(c => c.classIndex === classIdx);
    return found ? found.className : `#${classIdx}`;
  }

  isClassSelectionDisabled(classIdx: number): boolean {
    if (this.selectedType() === 'object_proximity') {
      const indexes = this.selectedClassIndexes();
      return !indexes.includes(classIdx) && indexes.length >= 2;
    }
    return false;
  }

  getClassObj(classIdx: number): ModelClassOption | undefined {
    return this.currentModelClasses().find(c => c.classIndex === classIdx);
  }

  getClassTime(rowIdx: number): number {
    return this.classTimes()[rowIdx] ?? 1;
  }

  updateClassTime(rowIdx: number, rawValue: number | string | null): void {
    const val = Math.max(1, Number(rawValue) || 1);
    this.classTimes.update(times => {
      const next = [...times];
      while (next.length <= rowIdx) {
        next.push(1);
      }
      next[rowIdx] = val;
      return next;
    });
    this.emitFormValues();
  }

  readonly colorFiltroOptions = [
    { value: 'Sin color', label: 'Sin filtro de color' },
    { value: 'rojo', label: 'Rojo', color: '#ef4444' },
    { value: 'rosado', label: 'Rosado', color: '#ec4899' },
    { value: 'azul', label: 'Azul', color: '#3b82f6' },
    { value: 'celeste', label: 'Celeste', color: '#38bdf8' },
    { value: 'verde', label: 'Verde', color: '#22c55e' },
    { value: 'amarillo', label: 'Amarillo', color: '#eab308' },
    { value: 'anaranjado', label: 'Anaranjado', color: '#f97316' },
    { value: 'negro', label: 'Negro', color: '#111827' },
    { value: 'blanco', label: 'Blanco', color: '#e2e8f0' },
    { value: 'gris claro', label: 'Gris Claro', color: '#94a3b8' },
    { value: 'gris oscuro', label: 'Gris Oscuro', color: '#475569' },
    { value: 'marron', label: 'Marrón', color: '#92400e' }
  ];

  readonly trackerOptions = [
    { value: 'Sort', label: 'Sort (Básico y Ligero)' },
    { value: 'Oc-Sort', label: 'Oc-Sort (Intermedio)' },
    { value: 'Bot-Sort', label: 'Bot-Sort (Complejo y Robusto)' }
  ];

  readonly parteCuerpoOptions = [
    { value: 'Cabeza', label: 'Cabeza' },
    { value: 'Rostro', label: 'Rostro' },
    { value: 'Manos', label: 'Manos' },
    { value: 'Pies', label: 'Pies' },
    { value: 'Rodillas', label: 'Rodillas' },
    { value: 'Pecho/Espalda', label: 'Pecho/Espalda' },
    { value: 'Cintura', label: 'Cintura' }
  ];

  readonly pertenenciaOptions = [
    { value: 'Con objeto', label: 'Con objeto' },
    { value: 'Sin objeto', label: 'Sin objeto' }
  ];

  readonly condicionOptions = [
    { value: 'Cumple', label: 'Cumple' },
    { value: 'No cumple', label: 'No cumple' }
  ];

  readonly directionOptions = [
    { value: 'Bidireccional', label: 'Bidireccional' },
    { value: 'De A a B', label: 'De A a B' },
    { value: 'De B a A', label: 'De B a A' }
  ];

  readonly selectedModelClean = computed<string>(
    () => this.selectedModel().split(/[/\\]/).pop() || this.selectedModel()
  );

  readonly analyticTypeSelectOptions = computed<SelectOption[]>(() => {
    const groups: { geom: AnalyticGeometryType; label: string; color: string }[] = [
      { geom: 'polygon', label: 'Área', color: '#3b82f6' },
      { geom: 'speed_quad', label: 'Tramo', color: '#f59e0b' },
      { geom: 'line', label: 'Línea', color: '#10b981' }
    ];
    const options: SelectOption[] = [];
    for (const grp of groups) {
      for (const t of this.analyticTypes) {
        if (t.geometryType !== grp.geom) continue;
        const supported = this.isAnalyticTypeSupported(t);
        options.push({
          value: t.id,
          label: supported ? t.name : `${t.name} (No instalado)`,
          group: grp.label,
          color: grp.color,
          disabled: !supported,
          hint: t.fixedModel ? `Modelo fijo: ${t.fixedModel.split(/[/\\]/).pop()}` : undefined
        });
      }
    }
    return options;
  });

  readonly modelSelectOptions = computed<SelectOption[]>(() => {
    const catalog = this.nodeModelCatalog();
    if (catalog.length === 0) {
      return [{ value: 'yolo26m.pt', label: 'yolo26m.pt' }];
    }
    const fixed = !!this.getSelectedAnalyticTypeObj()?.fixedModel;
    const options: SelectOption[] = [];
    for (const cat of this.modelCategories()) {
      for (const m of cat.models) {
        const disabled = this.isModelOptionDisabled(m);
        options.push({
          value: m.cleanName,
          label: m.cleanName,
          group: cat.label,
          badge: `${m.classes.length} clases`,
          badgeTone: 'neutral',
          disabled,
          hint: disabled ? (fixed ? 'Modelo fijo' : 'No compatible') : undefined
        });
      }
    }
    return options;
  });

  readonly trackerSelectOptions: SelectOption[] = this.trackerOptions.map(o => ({
    value: o.value,
    label: o.label
  }));

  readonly colorFiltroSelectOptions: SelectOption[] = this.colorFiltroOptions.map(o => ({
    value: o.value,
    label: o.label,
    color: o.color
  }));

  readonly parteCuerpoSelectOptions: SelectOption[] = this.parteCuerpoOptions.map(o => ({
    value: o.value,
    label: o.label
  }));

  readonly pertenenciaSelectOptions: SelectOption[] = this.pertenenciaOptions.map(o => ({
    value: o.value,
    label: o.label
  }));

  readonly condicionSelectOptions: SelectOption[] = this.condicionOptions.map(o => ({
    value: o.value,
    label: o.label
  }));

  readonly directionSelectOptions: SelectOption[] = this.directionOptions.map(o => ({
    value: o.value,
    label: o.label
  }));

  canonicalOptionValue(options: readonly { value: string }[], raw: string | null | undefined): string {
    const val = raw || '';
    const match = options.find(o => o.value.toLowerCase() === val.toLowerCase());
    return match ? match.value : val;
  }

  toggleClassesDropdown(event: Event): void {
    event.stopPropagation();
    const next = !this.isClassesDropdownOpen();
    this.closeDropdowns();
    this.isClassesDropdownOpen.set(next);
  }

  toggleListsDropdown(event: Event): void {
    event.stopPropagation();
    const next = !this.isListsDropdownOpen();
    this.closeDropdowns();
    this.isListsDropdownOpen.set(next);
  }

  selectTracker(val: string, event?: Event): void {
    if (event) event.stopPropagation();
    this.selectedTracker.set(val);
    this.emitFormValues();
  }

  selectColorFiltro(val: string, event?: Event): void {
    if (event) event.stopPropagation();
    this.colorFiltro.set(val);
    this.emitFormValues();
  }

  selectParteCuerpo(val: string, event?: Event): void {
    if (event) event.stopPropagation();
    this.parteDeCuerpo.set(val);
    this.emitFormValues();
  }

  selectPertenencia(val: string, event?: Event): void {
    if (event) event.stopPropagation();
    this.pertenenciaObjeto.set(val);
    this.emitFormValues();
  }

  selectCondicion(val: string, event?: Event): void {
    if (event) event.stopPropagation();
    this.condicionEventoComportamiento.set(val);
    this.emitFormValues();
  }

  selectDirection(val: string, event?: Event): void {
    if (event) event.stopPropagation();
    this.strDirection.set(val);
    this.emitFormValues();
  }

  isListSelectionValid(): boolean {
    return this.selectedListIds().length > 0;
  }

  getSelectedListNames(type: 'RF' | 'LPR'): string {
    const selectedIds = this.selectedListIds();
    if (selectedIds.length === 0) {
      return type === 'RF' ? '-- Seleccionar Listas RF --' : '-- Seleccionar Listas LPR --';
    }
    const allLists = this.watchlists();
    const rawClasses = this.initialValues?.detection_classes || this.initialValues?.detectionClasses;
    const names = selectedIds.map(id => {
      const found = allLists.find(l => l.list_id === id);
      if (found) return found.name;
      if (Array.isArray(rawClasses)) {
        const matchingRaw = rawClasses.find((r: any) => (r?.list_id || r?.listId) === id);
        if (matchingRaw?.class_name) return matchingRaw.class_name;
      }
      return id;
    });
    return names.join(', ');
  }

  isModelOptionDisabled(m: NodeModelItem): boolean {
    if (this.getSelectedAnalyticTypeObj()?.fixedModel) {
      const cleanSel = this.selectedModel().split(/[/\\]/).pop() || this.selectedModel();
      return m.cleanName !== cleanSel;
    }
    return !this.isModelCompatibleWithSelectedType(m);
  }

  @HostListener('document:click')
  closeDropdowns(): void {
    this.isClassesDropdownOpen.set(false);
    this.isListsDropdownOpen.set(false);
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscapeKey(event: Event): void {
    if (this.isClassesDropdownOpen() || this.isListsDropdownOpen()) {
      this.closeDropdowns();
      event.stopPropagation();
    }
  }

  isAnalyticTypeSupported(type: AnalyticTypeOption): boolean {
    // Analíticas con modelos fijos hardcodeados siempre se consideran instaladas/soportadas (no dependen del endpoint de detectores)
    if (type.id === 'human_behavior' || type.category === 'pose_estimation_models') {
      return true;
    }
    if (type.id === 'face_recognition' || type.category === 'face_recognition_models') {
      return true;
    }
    if (type.id === 'license_plate_recognition' || type.category === 'license_plate_models') {
      return true;
    }

    const catalog = this.nodeModelCatalog();
    if (catalog.length === 0) return true;

    return catalog.some(m =>
      m.category.toLowerCase().includes('objet') ||
      m.category.toLowerCase().includes('object') ||
      m.cleanName.endsWith('.pt') ||
      m.cleanName.endsWith('.onnx') ||
      m.cleanName.endsWith('.engine')
    );
  }

  isModelCompatibleWithSelectedType(model: NodeModelItem): boolean {
    const typeObj = this.getSelectedAnalyticTypeObj();
    if (!typeObj) return true;

    if (typeObj.id === 'human_behavior' || typeObj.category === 'pose_estimation_models') {
      return model.category === 'pose_estimation_models' ||
        model.category.toLowerCase().includes('pose') ||
        model.cleanName.endsWith('.pth');
    }
    if (typeObj.id === 'face_recognition' || typeObj.category === 'face_recognition_models') {
      return model.category.toLowerCase().includes('face') || model.cleanName.toLowerCase().includes('face');
    }
    if (typeObj.id === 'license_plate_recognition' || typeObj.category === 'license_plate_models') {
      return model.category.toLowerCase().includes('plate') || model.category.toLowerCase().includes('placa') || model.cleanName.toLowerCase().includes('placas');
    }

    return model.category.toLowerCase().includes('objet') ||
      model.category.toLowerCase().includes('object') ||
      model.cleanName.endsWith('.pt') ||
      model.cleanName.endsWith('.onnx') ||
      model.cleanName.endsWith('.engine');
  }

  readonly supportedAnalyticTypesCount = computed(() => {
    return this.analyticTypes.filter(t => this.isAnalyticTypeSupported(t)).length;
  });

  constructor() {
    // Cargar listas de control al inicializar
    this.listService.loadLists().subscribe();

    // Sincronización inicial del catálogo de modelos
    effect(() => {
      const catalog = this.nodeModelCatalog();
      if (this.initialValues) {
        if (this.restoredInitialRef !== this.initialValues) {
          this.restoreInitialValues();
        }
        return;
      }

      const typeObj = this.getSelectedAnalyticTypeObj();
      if (typeObj?.fixedModel) {
        const cleanFixed = typeObj.fixedModel.split(/[/\\]/).pop() || typeObj.fixedModel;
        this.selectedModel.set(cleanFixed);
        return;
      }

      if (catalog.length > 0) {
        const available = this.availableModelsForSelectedType();
        if (available.length > 0) {
          const currentSel = this.selectedModel();
          const target = (currentSel.split(/[/\\]/).pop() || currentSel).toLowerCase();
          const exists = available.some(m => m.cleanName.toLowerCase() === target || m.fullPath.toLowerCase().endsWith(target));
          if (!exists) {
            this.selectModel(available[0].cleanName);
          }
        }
      }
    });

    // Sincronizar geometrías e informar al Canvas y emitir cambios de cualquier control del formulario
    effect(() => {
      const typeObj = this.analyticTypes.find(t => t.id === this.selectedType());
      if (typeObj) {
        this.geometryTypeChanged.emit(typeObj.geometryType);
        if (typeObj.fixedModel) {
          const cleanFixed = typeObj.fixedModel.split(/[/\\]/).pop() || typeObj.fixedModel;
          this.selectedModel.set(cleanFixed);
        }
      }

      // Suscribirse de forma reactiva a la modificación de cualquier control del formulario
      this.selectedType();
      this.selectedModel();
      this.selectedTracker();
      this.selectedClassIndexes();
      this.confThres();
      this.iouThres();
      this.maxAge();
      this.minHits();
      this.iouTrackerThreshold();
      this.tiempoReactivacion();
      this.metadatos();
      this.scaleFactor();
      this.zonaLinea();
      this.colorFiltro();
      this.parteDeCuerpo();
      this.pertenenciaObjeto();
      this.condicionEventoComportamiento();
      this.strDirection();
      this.selectedListIds();
      for (const sig of Object.values(this.paramSignals)) {
        sig();
      }

      this.emitFormValues();
    });

    // Auto-resolución reactiva de selectedListIds a partir de initialValues
    effect(() => {
      const currentListIds = this.selectedListIds();
      const selType = this.selectedType();

      if (!this.hasAutoRestoredLists && currentListIds.length === 0 && (selType === 'face_recognition' || selType === 'license_plate_recognition') && this.initialValues) {
        const rawClasses = this.initialValues.detection_classes || this.initialValues.detectionClasses;
        const restoredIds: string[] = [];

        if (Array.isArray(rawClasses) && rawClasses.length > 0) {
          rawClasses.forEach((item: any) => {
            if (item && typeof item === 'object') {
              const lid = String(item.list_id || item.listId || '');
              if (lid && !restoredIds.includes(lid)) {
                restoredIds.push(lid);
              }
            }
          });
        }

        if (restoredIds.length === 0) {
          const params = this.initialValues.parameters || {};
          if (params['list_id']) {
            restoredIds.push(String(params['list_id']));
          }
        }

        if (restoredIds.length > 0) {
          this.hasAutoRestoredLists = true;
          this.selectedListIds.set(restoredIds);
        }
      }
    }, { allowSignalWrites: true });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['availableModels']) {
      this.availableModelsSignal.set(this.availableModels);
    }

    if (changes['initialValues']) {
      this.closeDropdowns();
      this.restoredInitialRef = null;
      this.hasAutoRestoredLists = false;
      if (this.initialValues) {
        this.restoreInitialValues();
      } else {
        this.selectedType.set('object_in_area');
        this.selectedClassIndexes.set([]);
        this.metadatos.set(false);
        this.strDirection.set('Bidireccional');
        this.geometryTypeChanged.emit('polygon');
      }
    }
  }

  findAnalyticType(rawType: string): AnalyticTypeOption {
    if (!rawType) return this.analyticTypes[0];

    const clean = stripDiacritics(String(rawType))
      .toLowerCase()
      .replace(/[-_]/g, ' ')
      .trim();

    const found = this.analyticTypes.find(t => {
      const cleanId = t.id.replace(/[-_]/g, ' ').toLowerCase();
      const cleanBackend = stripDiacritics(t.backendType).toLowerCase().replace(/[-_]/g, ' ').trim();
      const cleanName = stripDiacritics(t.name).toLowerCase().replace(/[-_]/g, ' ').trim();

      return clean === cleanId || clean === cleanBackend || clean === cleanName;
    });

    return found || this.analyticTypes[0];
  }

  private restoreInitialValues(): void {
    if (!this.initialValues) return;
    this.restoredInitialRef = this.initialValues;

    const rawType = this.initialValues.analytic_type || this.initialValues.type || 'object_in_area';
    const typeObj = this.findAnalyticType(rawType);

    this.selectedType.set(typeObj.id);

    const params = this.initialValues.parameters || {};

    const rawModel = params['Modelo'] || params['model'];
    if (typeObj?.id === 'human_behavior') {
      const poseModelParam = params['pose_estimation_model'] || rawModel;
      if (poseModelParam) {
        this.poseEstimationModel.set(String(poseModelParam));
        const cleanPose = String(poseModelParam).split(/[/\\]/).pop() || String(poseModelParam);
        this.selectedModel.set(cleanPose);
      }
    } else if (typeObj?.fixedModel) {
      const cleanFixed = typeObj.fixedModel.split(/[/\\]/).pop() || typeObj.fixedModel;
      this.selectedModel.set(cleanFixed);
    } else if (rawModel) {
      const cleanModel = String(rawModel).split(/[/\\]/).pop() || String(rawModel);
      this.selectedModel.set(cleanModel);
    }

    // Restaurar clases seleccionadas preservando el orden de selección y los nombres de clase
    const rawClasses = this.initialValues.detection_classes || this.initialValues.detectionClasses;
    if (Array.isArray(rawClasses) && rawClasses.length > 0) {
      const modelClasses = this.currentModelClasses();
      const restoredIndexes: number[] = [];
      const restoredTimes: number[] = [];

      rawClasses.forEach((item: any) => {
        let idx: number | undefined = undefined;
        let t: number = 1;
        if (typeof item === 'number') {
          idx = item;
        } else if (item && typeof item === 'object') {
          const name = String(item.class_name || item.className || '').trim();
          if (name) {
            const found = modelClasses.find(mc => mc.className.toLowerCase() === name.toLowerCase());
            if (found) {
              idx = found.classIndex;
            } else if (item.class_index !== undefined && item.class_index !== null) {
              idx = Number(item.class_index);
            } else if (item.classIndex !== undefined && item.classIndex !== null) {
              idx = Number(item.classIndex);
            }
          } else if (item.class_index !== undefined && item.class_index !== null) {
            idx = Number(item.class_index);
          } else if (item.classIndex !== undefined && item.classIndex !== null) {
            idx = Number(item.classIndex);
          }

          if (item.tiempo !== undefined && item.tiempo !== null) {
            t = Math.max(1, Number(item.tiempo));
          }
        } else if (typeof item === 'string') {
          const name = item.toLowerCase();
          const found = modelClasses.find(mc => mc.className.toLowerCase() === name);
          if (found) idx = found.classIndex;
        }

        if (idx !== undefined) {
          restoredIndexes.push(idx);
          restoredTimes.push(t);
        }
      });

      if (restoredIndexes.length > 0) {
        this.selectedClassIndexes.set(restoredIndexes);
        this.classTimes.set(restoredTimes);
      }
    }

    if (params['tipo_de_tracker'] || params['tipo']) this.selectedTracker.set(params['tipo_de_tracker'] || params['tipo']);
    if (params['conf_thres'] !== undefined) this.confThres.set(Number(params['conf_thres']));
    if (params['iou_thres'] !== undefined) this.iouThres.set(Number(params['iou_thres']));
    if (params['max_age'] !== undefined) this.maxAge.set(Number(params['max_age']));
    if (params['min_hits'] !== undefined) this.minHits.set(Number(params['min_hits']));
    if (params['iou_threshold'] !== undefined) this.iouTrackerThreshold.set(Number(params['iou_threshold']));
    if (params['tiempo_reactivacion'] !== undefined) this.tiempoReactivacion.set(Number(params['tiempo_reactivacion']));
    if (params['metadatos'] !== undefined) {
      const m = params['metadatos'];
      this.metadatos.set(m === 'si' || m === 'Si' || m === 'SI' || m === true || m === 1 || m === 'true');
    } else {
      this.metadatos.set(false);
    }
    if (params['Escala'] !== undefined || params['scale_area'] !== undefined || params['scale_factor'] !== undefined) {
      this.scaleFactor.set(Number(params['Escala'] ?? params['scale_area'] ?? params['scale_factor']));
    }
    if (params['zona_analisis'] !== undefined || params['Zona'] !== undefined || params['zona'] !== undefined) {
      this.zonaLinea.set(Number(params['zona_analisis'] ?? params['Zona'] ?? params['zona']));
    }

    const rawGeo = this.initialValues.geometricObjects || this.initialValues.geometric_objects;
    const rawLines = rawGeo?.lines || rawGeo?.lineas;
    const lineDirection = Array.isArray(rawLines)
      ? rawLines.find((l: any) => typeof l?.str_direction === 'string' && l.str_direction.trim().length > 0)?.str_direction
      : undefined;

    if (lineDirection !== undefined) {
      this.strDirection.set(lineDirection);
    } else if (params['str_direction'] !== undefined) {
      this.strDirection.set(params['str_direction']);
    } else {
      this.strDirection.set('Bidireccional');
    }

    // Para Reconocimiento Facial y de Placas:
    // Se extraen todos los list_id o se resuelven por class_name
    if (typeObj.id === 'face_recognition' || typeObj.id === 'license_plate_recognition') {
      const restoredListIds: string[] = [];
      const allLists = this.watchlists();

      if (Array.isArray(rawClasses) && rawClasses.length > 0) {
        rawClasses.forEach((item: any) => {
          if (item && typeof item === 'object') {
            const lid = String(item.list_id || item.listId || '');
            if (lid && !restoredListIds.includes(lid)) {
              restoredListIds.push(lid);
            }
          }
        });
      }

      // Fallback para analíticas con list_id en parameters
      if (restoredListIds.length === 0 && params['list_id']) {
        restoredListIds.push(String(params['list_id']));
      }

      this.hasAutoRestoredLists = true;
      this.selectedListIds.set(restoredListIds);
    }

    if (params['Tiempo'] !== undefined) {
      const val = Number(params['Tiempo']);
      this.tiempoPermanencia.set(val);
      this.tiempoVigilanciaVehicular.set(val);
      this.tiempoComportamiento.set(val);
    }
    if (params['prueba_movimiento'] !== undefined) {
      const pm = Number(params['prueba_movimiento']);
      const spec = ANALYTIC_PARAM_SPECS['object_in_area']['prueba_movimiento'];
      this.pruebaMovimiento.set(Math.max(spec.min, Math.min(spec.max, isNaN(pm) ? spec.default : pm)));
    }
    if (params['Color'] !== undefined || params['color'] !== undefined) this.colorFiltro.set(params['Color'] ?? params['color']);
    if (params['N_validaciones'] !== undefined) this.nValidacionesEstacionamiento.set(Number(params['N_validaciones']));
    if (params['ParteDeCuerpo'] !== undefined) this.parteDeCuerpo.set(params['ParteDeCuerpo']);
    if (params['Pertenencia'] !== undefined) this.pertenenciaObjeto.set(params['Pertenencia']);
    if (params['escala_orbita'] !== undefined) this.escalaOrbita.set(Number(params['escala_orbita']));
    if (params['N_Detecciones'] !== undefined) {
      const numDet = Number(params['N_Detecciones']);
      this.nDeteccionesPersonasObjetos.set(numDet);
      this.nDeteccionesRF.set(numDet);
    }
    if (params['humbral_maximo'] !== undefined) this.humbralMaximo.set(Number(params['humbral_maximo']));
    if (params['humbral_minmo'] !== undefined) this.humbralMinimo.set(Number(params['humbral_minmo']));
    if (params['N_objetos'] !== undefined) this.nObjetosCercanos.set(Number(params['N_objetos']));
    if (params['consecutive_frames_matched'] !== undefined) {
      const parsedVal = Number(params['consecutive_frames_matched']);
      this.consecutiveFramesMatched.set(isNaN(parsedVal) ? FRAMES_MATCHED_DEFAULT : Math.round(parsedVal));
    } else {
      this.consecutiveFramesMatched.set(FRAMES_MATCHED_DEFAULT);
    }
    if (params['tiempo_descenso'] !== undefined) this.tiempoDescenso.set(Number(params['tiempo_descenso']));
    if (params['similitud'] !== undefined) this.similitudProp.set(Number(params['similitud']));
    if (params['N_embedings'] !== undefined) this.nEmbeddings.set(Number(params['N_embedings']));
    if (params['minimo_personas'] !== undefined) this.minimoPersonas.set(Number(params['minimo_personas']));
    if (params['densidad'] !== undefined) this.densidadAglomeracion.set(Number(params['densidad']));
    if (params['tiempo_abandono'] !== undefined) this.tiempoAbandono.set(Number(params['tiempo_abandono']));
    if (params['max_speed'] !== undefined) this.maxSpeed.set(Number(params['max_speed']));
    if (params['distancia_a_b'] !== undefined) this.distanciaAB.set(Number(params['distancia_a_b']));
    if (params['distancia_b_c'] !== undefined) this.distanciaBC.set(Number(params['distancia_b_c']));
    if (params['min_points_for_speed'] !== undefined) this.minPointsForSpeed.set(Number(params['min_points_for_speed']));
    if (params['pose_estimation_model'] !== undefined) this.poseEstimationModel.set(params['pose_estimation_model']);
    if (params['condicion_evento'] !== undefined) this.condicionEventoComportamiento.set(params['condicion_evento']);
    if (params['confianza_postura'] !== undefined) this.confianzaPostura.set(Number(params['confianza_postura']));
    if (params['confianza'] !== undefined && params['confianza'] !== null && !Number.isNaN(Number(params['confianza']))) {
      const rawConf = Number(params['confianza']);
      const pct = Math.min(100, Math.max(0, Math.round((rawConf / FACE_SIMILARITY_MAX_RAW) * 100)));
      this.confianzaRF.set(pct);
    } else {
      this.confianzaRF.set(FACE_SIMILARITY_DEFAULT_PCT);
    }
    if (params['n_reconocimientos'] !== undefined) this.nReconocimientosRF.set(Number(params['n_reconocimientos']));
    if (params['Aforo'] !== undefined) this.aforoMaximo.set(Number(params['Aforo']));
    if (params['Aforo actual'] !== undefined) this.aforoActual.set(Number(params['Aforo actual']));

    if (typeObj) {
      this.geometryTypeChanged.emit(typeObj.geometryType);
    }
    this.emitFormValues();
  }

  getSelectedAnalyticTypeObj(): AnalyticTypeOption | undefined {
    return this.analyticTypes.find(t => t.id === this.selectedType());
  }

  selectAnalyticType(typeId: string): void {
    const typeChanged = typeId !== this.selectedType();
    this.closeDropdowns();
    this.selectedType.set(typeId);
    this.applyParamDefaultsForType(typeId);
    this.selectedClassIndexes.set([]); // Deseleccionar todas las clases al cambiar de tipo de analítica para evitar despasamientos u homónimos obsoletos
    if (typeChanged) {
      this.selectedListIds.set([]);
    }

    const typeObj = this.analyticTypes.find(t => t.id === typeId);
    if (typeObj) {
      this.geometryTypeChanged.emit(typeObj.geometryType); // Emite INMEDIATAMENTE en tiempo real al seleccionar en el desplegable
      if (typeObj.fixedModel) {
        const cleanFixed = typeObj.fixedModel.split(/[/\\]/).pop() || typeObj.fixedModel;
        this.selectedModel.set(cleanFixed);
        this.emitFormValues();
        return;
      }
    }

    const availableForType = this.availableModelsForSelectedType();
    if (availableForType.length > 0) {
      const currentSel = this.selectedModel();
      const target = (currentSel.split(/[/\\]/).pop() || currentSel).toLowerCase();
      const exists = availableForType.some(m => m.cleanName.toLowerCase() === target || m.fullPath.toLowerCase().endsWith(target));
      if (!exists) {
        this.selectedModel.set(availableForType[0].cleanName);
      }
    }

    this.emitFormValues();
  }

  selectModel(modelName: string): void {
    this.selectedModel.set(modelName);
    // Al cambiar o modificar el modelo de IA, deseleccionar todas las clases para que el usuario elija explícitamente las correspondientes al nuevo modelo
    this.selectedClassIndexes.set([]);

    const catalog = this.nodeModelCatalog();
    const foundItem = catalog.find(m => m.cleanName.toLowerCase() === modelName.toLowerCase() || m.fullPath.toLowerCase().endsWith(modelName.toLowerCase()));

    if (this.selectedType() === 'human_behavior') {
      if (foundItem) {
        this.poseEstimationModel.set(foundItem.fullPath);
      } else {
        this.poseEstimationModel.set(`dependencias/weights/pose_estimation/${modelName}`);
      }
    }

    this.emitFormValues();
  }

  toggleClassSelection(classIdx: number): void {
    const currentIdxs = this.selectedClassIndexes();
    if (currentIdxs.includes(classIdx)) {
      const pos = currentIdxs.indexOf(classIdx);
      this.selectedClassIndexes.update(indexes => indexes.filter((_, i) => i !== pos));
      this.classTimes.update(times => times.filter((_, i) => i !== pos));
    } else {
      if (this.selectedType() === 'object_proximity' && currentIdxs.length >= 2) {
        return; // Bloqueo estricto: máximo 2 objetos para Cercanía entre Objetos
      }
      this.selectedClassIndexes.update(indexes => [...indexes, classIdx]);
      this.classTimes.update(times => [...times, 1]);
    }
    this.emitFormValues();
  }

  selectAllClasses(): void {
    const classes = this.currentModelClasses();
    if (this.selectedType() === 'object_proximity') {
      if (classes.length >= 2) {
        this.selectedClassIndexes.set([classes[0].classIndex, classes[1].classIndex]);
        this.classTimes.set([1, 1]);
      } else if (classes.length === 1) {
        this.selectedClassIndexes.set([classes[0].classIndex]);
        this.classTimes.set([1]);
      }
    } else {
      this.selectedClassIndexes.set(classes.map(c => c.classIndex));
      this.classTimes.set(classes.map(() => 1));
    }
    this.emitFormValues();
  }

  deselectAllClasses(): void {
    this.selectedClassIndexes.set([]);
    this.classTimes.set([]);
    this.emitFormValues();
  }

  emitFormValues(): void {
    const selectedModelStr = this.selectedModel();
    const catalog = this.nodeModelCatalog();

    const selectedModelItem = catalog.find(
      m => m.cleanName.toLowerCase() === selectedModelStr.toLowerCase() ||
        m.fullPath.toLowerCase() === selectedModelStr.toLowerCase()
    );

    const typeObj = this.getSelectedAnalyticTypeObj();

    let fullModelPath = typeObj?.fixedModel || selectedModelItem?.fullPath || selectedModelStr;
    if (!typeObj?.fixedModel && !fullModelPath.includes('/') && !fullModelPath.includes('\\')) {
      const rawModelInInitial = this.initialValues?.parameters?.['Modelo'] || this.initialValues?.parameters?.['model'];
      if (rawModelInInitial && String(rawModelInInitial).endsWith(selectedModelStr)) {
        fullModelPath = String(rawModelInInitial);
      } else {
        fullModelPath = `dependencias/weights/objetc_detection/${fullModelPath}`;
      }
    }

    // Obtener clases seleccionadas activas preservando el orden de selección
    const availableClasses = selectedModelItem?.classes || [];
    const selectedIndexes = this.selectedClassIndexes();
    const selType = this.selectedType();

    let activeClasses: { class_index: number; class_name: string; list_id?: string; tiempo?: number }[] = [];

    if (this.isFixedModelAnalytic()) {
      // Para Reconocimiento Facial y Reconocimiento de Placas:
      // Se envía class_index, list_id y class_name de cada lista de control seleccionada
      const currentListIds = this.selectedListIds();
      const allLists = this.watchlists();
      activeClasses = currentListIds.map((listId, seqIdx) => {
        const foundList = allLists.find(l => l.list_id === listId);
        return {
          class_index: seqIdx,
          list_id: listId,
          class_name: foundList ? foundList.name : ''
        };
      });
    } else if (selType === 'object_proximity') {
      // Para Cercanía entre Objetos: Núcleo es siempre class_index: 0 y Órbita es class_index: 1
      activeClasses = selectedIndexes.map((idx, seqIdx) => {
        const found = availableClasses.find(c => c.classIndex === idx);
        return {
          class_index: seqIdx, // 0 para 1º Núcleo, 1 para 2º Órbita
          class_name: found ? found.className : String(idx)
        };
      });
    } else if (selType === 'human_behavior') {
      // Para Comportamiento Humano: incluye el atributo "tiempo" en segundos por cada clase según su posición
      activeClasses = selectedIndexes.map((idx, posIdx) => {
        const found = availableClasses.find(c => c.classIndex === idx);
        const t = this.classTimes()[posIdx] ?? 1;
        return {
          tiempo: t,
          class_name: found ? found.className : String(idx),
          class_index: found ? found.classIndex : idx
        };
      });
    } else {
      // Para analíticas estándar: se preservan los classIndex y classNames del modelo
      activeClasses = selectedIndexes.map(idx => {
        const found = availableClasses.find(c => c.classIndex === idx);
        return {
          class_index: found ? found.classIndex : idx,
          class_name: found ? found.className : String(idx)
        };
      });
    }

    // Construir mapa de parámetros exactos especificados en README_ANALYTICS.md
    const specificParams: Record<string, any> = {
      'Modelo': fullModelPath
    };

    if (selType === 'object_in_area') {
      specificParams['Tiempo'] = this.tiempoPermanencia();
      specificParams['prueba_movimiento'] = Number(this.pruebaMovimiento());
      specificParams['Color'] = this.colorFiltro();
    } else if (selType === 'parking_management') {
      specificParams['N_validaciones'] = Number(this.nValidacionesEstacionamiento());
    } else if (selType === 'object_surveillance') {
      specificParams['prueba_movimiento'] = Number(this.pruebaMovimiento());
    } else if (selType === 'persons_with_objects') {
      specificParams['escala_orbita'] = this.escalaOrbita();
      specificParams['ParteDeCuerpo'] = this.parteDeCuerpo();
      specificParams['Pertenencia'] = this.pertenenciaObjeto();
      specificParams['N_Detecciones'] = this.nDeteccionesPersonasObjetos();
    } else if (selType === 'object_permanence') {
      specificParams['humbral_maximo'] = this.humbralMaximo();
      specificParams['humbral_minmo'] = this.humbralMinimo();
    } else if (selType === 'object_proximity') {
      specificParams['N_objetos'] = this.nObjetosCercanos();
      specificParams['escala_orbita'] = this.escalaOrbita();
      const cfm = this.consecutiveFramesMatched();
      specificParams['consecutive_frames_matched'] = Number.isInteger(Number(cfm)) ? Number(cfm) : Math.round(Number(cfm) || FRAMES_MATCHED_DEFAULT);
    } else if (selType === 'vehicle_surveillance') {
      specificParams['Tiempo'] = this.tiempoVigilanciaVehicular();
      specificParams['tiempo_descenso'] = this.tiempoDescenso();
      specificParams['similitud'] = this.similitudProp();
      specificParams['N_embedings'] = this.nEmbeddings();
    } else if (selType === 'crowd_gathering') {
      specificParams['minimo_personas'] = this.minimoPersonas();
      specificParams['densidad'] = this.densidadAglomeracion();
    } else if (selType === 'object_out_of_area') {
      specificParams['tiempo_abandono'] = this.tiempoAbandono();
    } else if (selType === 'speed_measurement') {
      specificParams['max_speed'] = this.maxSpeed();
      specificParams['distancia_a_b'] = this.distanciaAB();
      specificParams['distancia_b_c'] = this.distanciaBC();
      specificParams['min_points_for_speed'] = this.minPointsForSpeed();
    } else if (selType === 'human_behavior') {
      specificParams['Modelo'] = 'dependencias/weights/keypoints_detection/yolo26m-pose.pt';
      specificParams['pose_estimation_model'] = this.poseEstimationModel();
      specificParams['Tiempo'] = this.tiempoComportamiento();
      specificParams['condicion_evento'] = this.condicionEventoComportamiento();
      specificParams['confianza_postura'] = this.confianzaPostura();
    } else if (selType === 'face_recognition') {
      specificParams['Modelo'] = 'dependencias/weights/face_detection/yolov8n-face-5keypoints.pt';
      specificParams['confianza'] = Number(((this.confianzaRF() / 100) * FACE_SIMILARITY_MAX_RAW).toFixed(4));
      specificParams['N_Detecciones'] = this.nDeteccionesRF();
      specificParams['n_reconocimientos'] = this.nReconocimientosRF();
    } else if (selType === 'license_plate_recognition') {
      specificParams['Modelo'] = 'dependencias/weights/licence_detector/placas.pt';
    } else if (selType === 'line_crossing') {
      specificParams['Color'] = this.colorFiltro();
    } else if (selType === 'capacity_control') {
      specificParams['Aforo'] = this.aforoMaximo();
      specificParams['Aforo actual'] = this.aforoActual();
    }

    const isLineType = typeObj?.geometryType === 'line';
    const detectionParams: Record<string, any> = {
      conf_thres: this.confThres(),
      iou_thres: this.iouThres(),
      tiempo_reactivacion: this.tiempoReactivacion(),
      metadatos: this.metadatos() ? 'si' : 'no'
    };

    if (isLineType) {
      detectionParams['zona_analisis'] = this.zonaLinea();
    } else {
      detectionParams['Escala'] = this.scaleFactor();
    }

    const payload = {
      analytic_type: typeObj?.backendType || this.selectedType(),
      maxAreas: typeObj ? typeObj.maxAreas : 10,
      model: fullModelPath,
      detection_classes: activeClasses,
      tracker: {
        tipo_de_tracker: this.selectedTracker(),
        max_age: this.maxAge(),
        min_hits: this.minHits(),
        iou_threshold: this.iouTrackerThreshold()
      },
      detection_params: detectionParams,
      specific_params: specificParams,
      ...(isLineType ? { str_direction: this.strDirection() } : {})
    };
    this.formChanged.emit(payload);
  }
}
