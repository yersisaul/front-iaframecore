import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  Signal,
  SimpleChanges,
  ViewChild,
  WritableSignal,
  computed,
  inject,
  input,
  model,
  signal
} from '@angular/core';
import { LoggerService } from '../../../../../core/services/logger.service';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { Subscription, fromEvent, map, of, switchMap, take } from 'rxjs';
import { CommonModule } from '@angular/common';
import { MediaFileService } from '../../../../../core/services/media-file.service';
import type {
  NormalizedPoint,
  SceneZoneMap,
  SceneZoneRename
} from '../../../../../core/domain/entities/scene-rule.models';
import {
  SCENE_ZONE_CALIBRATION_DEFAULTS,
  type SceneZoneCalibrationDraft,
  toSceneZoneMap,
  validateSceneZones
} from '../../../../../core/domain/entities/scene-rule.models';
import {
  PointXY,
  ZoneBadgeLayout,
  averagePoint,
  calculatePolygonArea,
  calculatePolygonCentroid,
  computeDragTooltipOrbit,
  computeZoneBadgeLayout,
  denormalizeToSvgPoint,
  distanceBetweenPoints,
  distanceToOtherPolygonEdges,
  findNearestPolygonEdge,
  isNearFirstVertex,
  isPointInPolygon,
  normalizeSvgPoint,
  outwardEdgeBadgePosition,
  roundNormalizedCoord,
  translatePolygonNormalized,
  trimSegment
} from '../../../../../core/utils/canvas-geometry.util';
import { createCanvasHistory } from '../../../../../core/utils/canvas-history.util';
import {
  ANALYTIC_GEOMETRY_DEFAULTS,
  AnalyticGeometryPayload,
  AnalyticGeometryType,
  ImageBounds,
  LineDirection,
  PixelPoint,
  buildAnalyticGeometryPayload,
  calculateAnalysisZone,
  calculateDirectionPoints,
  calculateOuterArea,
  parseAnalyticGeometry
} from '../../../../../core/domain/entities/analytic.models';

/* =========================================================================
   LIENZO ÚNICO DEL DRAWER DE CÁMARA
   Un solo motor de edición (figuras en coordenadas normalizadas 0..1) con dos perfiles:
   - 'analytic': analítica tradicional. Polígonos, líneas con sentido A/B o cuadrilátero de velocidad. Las figuras se
     convierten a píxeles reales de la imagen solo al cargar `initialData` y al emitir `geometryChanged`, con el
     formato que guarda el formulario de la analítica.
   - 'edit-zones': editor de zonas de escena y calibración del suelo; entrega el mapa de zonas con
     `saveRequested`. Su formulario (columna derecha) lo controla con `SceneZonesCanvasController`.
   - 'view': zonas de solo lectura (seleccionables) junto a las reglas de escena.
   ========================================================================= */

/**
 * Bloqueo de la analítica sin captura de la cámara (solo lectura). Desactivado temporalmente a pedido del usuario
 * para poder trazar sin imágenes; para reactivarlo basta con ponerlo a `true`.
 */
const ANALYTIC_LOCK_WITHOUT_CAPTURE = false;

/** Resolución nativa por defecto de la captura mientras no se conoce la real. */
const DEFAULT_NATURAL_WIDTH = 1920;
const DEFAULT_NATURAL_HEIGHT = 1080;

/** Calibración del suelo (lienzo y formulario de zonas) y sentido de las líneas de cruce. */
export const CALIBRATION_COLOR = '#facc15';
const DIRECTION_COLOR = '#f59e0b';

/** Imán al primer vértice para cerrar un polígono. */
const MAGNET_RADIUS_PX = 16;
/** Punto (+) para partir una arista: distancia del cursor, lado mínimo y despejes de vértices y otras aristas. */
const SPLIT_EDGE_HOVER_PX = 6;
const SPLIT_EDGE_MIN_LENGTH_PX = 52;
const SPLIT_EDGE_VERTEX_CLEARANCE_PX = 18;
const SPLIT_EDGE_OTHER_EDGES_CLEARANCE_PX = 22;
/** Pasos de deshacer que se conservan. */
const HISTORY_LIMIT = 30;
/** Arrastre: desplazamiento mínimo para empezar y pausa tras soltar que evita el clic fantasma. */
const DRAG_START_THRESHOLD_PX = 3;
const DRAG_COOLDOWN_MS = 100;
/** Destello de la figura recién cerrada. */
const CLOSE_FLASH_MS = 600;
/** Menú contextual: margen al borde del lienzo y tamaño estimado para que no se salga. */
const CONTEXT_MENU_MARGIN_PX = 8;
const CONTEXT_MENU_WIDTH_PX = 240;
const CONTEXT_MENU_SINGLE_HEIGHT_PX = 52;
const CONTEXT_MENU_LIST_BASE_PX = 78;
const CONTEXT_MENU_ITEM_HEIGHT_PX = 32;
/** Líneas de cruce: separación de las insignias A/B en pantalla y recorte de la flecha. */
const DIRECTION_BADGE_OFFSET_PX = 42;
const DIRECTION_ARROW_TRIM_PX = 22;

/** Perfil del lienzo: analítica tradicional, editor de zonas o vista de zonas de solo lectura. */
export type AnalyticCanvasMode = 'analytic' | 'edit-zones' | 'view';

/** Geometría emitida al drawer: el formato guardado y si la cambió el usuario. */
export type AnalyticGeometryChange = AnalyticGeometryPayload & { hasUserModified: boolean };

/** Overlays de una línea de cruce en coordenadas del SVG. */
interface LineOverlay {
  analysisZone: string;
  arrow: { x1: number; y1: number; x2: number; y2: number };
  badges: PointXY[];
}

/** Estado del indicador de la toolbar del lienzo. */
export type CanvasStatus = 'locked' | 'drawing' | 'closed' | 'calibrated' | 'empty';

const GEOMETRY_TYPE_LABELS: Record<AnalyticGeometryType, string> = {
  polygon: 'Polígono',
  speed_quad: 'Cuadrilátero',
  line: 'Línea'
};

/** Figura de la analítica tradicional en píxeles reales de la imagen. */
export interface CanvasShape {
  id: string;
  points: PixelPoint[];
  isClosed: boolean;
}

/** Figura editable del lienzo (zona o área de la analítica), en coordenadas normalizadas 0..1. */
export interface EditableSceneZone {
  id: string;
  originalName: string | null;
  nombre: string;
  tipo: string;
  puntos: NormalizedPoint[];
  isClosed: boolean;
}

export interface SceneZonesSaveEvent {
  sceneZones: SceneZoneMap | null;
  renames: SceneZoneRename[];
}

/** Lo que el formulario de zonas (`app-scene-zones-params-form`) lee y llama del lienzo. */
export interface SceneZonesCanvasController {
  readonly zones: Signal<EditableSceneZone[]>;
  readonly hoveredZoneIndex: Signal<number | null>;
  readonly isCalibrationHovered: Signal<boolean>;
  readonly selectedZoneIndexes: Signal<Set<number>>;
  readonly activeOpenZone: Signal<EditableSceneZone | null>;
  readonly zoneTypeEntries: Signal<Array<{ key: string; label: string; description: string }>>;
  readonly calibrationPoints: Signal<NormalizedPoint[]>;
  readonly calibrationWidthM: WritableSignal<number>;
  readonly calibrationLengthM: WritableSignal<number>;
  readonly hasValidCalibration: Signal<boolean>;
  readonly hasCalibrationError: Signal<boolean>;
  readonly isCalibrationSelected: Signal<boolean>;
  readonly calibrationErrorText: Signal<string | null>;
  readonly lastClosedZoneId: Signal<string | null>;
  readonly errorsByZone: Signal<string[][]>;
  readonly generalErrorList: Signal<string[]>;

  setHoveredZone(index: number | null): void;
  setHoveredCalibration(hovered: boolean): void;
  selectZone(index: number | null): void;
  selectCalibration(): void;
  toggleZoneSelection(index: number, event?: MouseEvent): void;
  onZoneNameChange(index: number, newName: string): void;
  onZoneTypeChange(index: number, newType: string): void;
  getZoneColor(tipo: string): string;
  generateDefaultCalibrationQuad(): void;
  removeCalibration(): void;
  onCalibrationDimensionChange(): void;
}

interface CanvasHistorySnapshot {
  zones: EditableSceneZone[];
  calibrationPoints: NormalizedPoint[];
  calibrationWidthM: number;
  calibrationLengthM: number;
}

type CanvasHitTarget =
  | { kind: 'zone'; index: number; areaPx: number }
  | { kind: 'calibration'; areaPx: number };

interface ContextMenuCandidate {
  kind: 'zone' | 'calibration';
  zoneIndex?: number;
  label: string;
  color: string;
  isSelected: boolean;
}

type OrderedFillSurface =
  | { kind: 'zone'; id: string; zone: EditableSceneZone; index: number; areaPx: number; isSelected: boolean }
  | { kind: 'calibration'; id: '__calibration__'; areaPx: number; isSelected: boolean };

interface DragTooltipInfo {
  x: number;
  y: number;
  ptX: string;
  ptY: string;
  transX: number;
  transY: number;
}

const DEFAULT_ZONE_TYPES: Record<string, string> = {
  acera: 'Acera o vereda peatonal',
  calzada: 'Calzada o carril de circulación vehicular',
  puerta: 'Puerta o acceso',
  entrada: 'Entrada o umbral',
  estacionamiento: 'Zona de estacionamiento',
  perimetro: 'Perímetro',
  patio: 'Patio o área abierta',
  otro: 'Otra zona'
};

const ZONE_TYPE_COLORS: Record<string, string> = {
  acera: '#06b6d4',
  calzada: '#f59e0b',
  puerta: '#10b981',
  entrada: '#22c55e',
  estacionamiento: '#6366f1',
  perimetro: '#ef4444',
  patio: '#3b82f6',
  otro: '#a855f7'
};

const FALLBACK_PALETTE = ['#06b6d4', '#10b981', '#f59e0b', '#3b82f6', '#a855f7', '#ef4444', '#14b8a6', '#ec4899'];

/** Colores por área de la analítica tradicional (las zonas se colorean por su tipo). */
const SHAPE_PALETTE = [
  '#3b82f6', // Azul
  '#10b981', // Esmeralda
  '#f59e0b', // Ámbar
  '#a855f7', // Violeta
  '#ec4899', // Rosa
  '#06b6d4', // Cian
  '#ef4444', // Rojo
  '#84cc16', // Lima
  '#6366f1', // Índigo
  '#f97316' // Naranja
];

@Component({
  selector: 'app-analytic-canvas',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './analytic-canvas.component.html',
  styleUrl: './analytic-canvas.component.css',
  host: {
    '[attr.data-mode]': 'currentMode()'
  }
})
export class AnalyticCanvasComponent implements SceneZonesCanvasController, OnChanges, AfterViewInit, OnDestroy {
  private readonly logger = inject(LoggerService);
  private mediaFileService = inject(MediaFileService);

  // ── Entradas comunes ──
  readonly imageUrl = input<string>('');
  @Input() mode: AnalyticCanvasMode = 'analytic';

  // ── Entradas de la analítica tradicional ──
  @Input() cameraId: string = '';
  /** Sentido de la línea; las insignias A/B lo cambian y el padre lo recibe por `strDirectionChange`. */
  readonly strDirection = model<LineDirection>('Bidireccional');
  @Input() geometryType: AnalyticGeometryType = 'polygon';
  readonly maxShapes = input<number>(10);
  readonly scaleFactor = input<number>(ANALYTIC_GEOMETRY_DEFAULTS.scaleFactor);
  readonly zoneWidth = input<number>(ANALYTIC_GEOMETRY_DEFAULTS.zoneWidthPx);
  readonly speedDistAB = input<number>(ANALYTIC_GEOMETRY_DEFAULTS.speedDistAbM);
  readonly speedDistBC = input<number>(ANALYTIC_GEOMETRY_DEFAULTS.speedDistBcM);
  @Input() initialData: Record<string, any> | null | undefined = null;
  @Input() highlightError: boolean = false;

  // ── Entradas del editor de zonas ──
  @Input() sceneZones: SceneZoneMap | null | undefined = null;
  readonly zoneTypes = input<Record<string, string>>({});
  readonly limits = input<{ max_zonas?: number; max_puntos_zona?: number } | null>(null);
  readonly validationErrorsByZone = input<Record<number, string[]>>({});
  readonly generalErrors = input<string[]>([]);
  @Input() isSaving: boolean = false;

  @Output() geometryChanged = new EventEmitter<AnalyticGeometryChange>();
  @Output() saveRequested = new EventEmitter<SceneZonesSaveEvent>();

  @ViewChild('canvasContainer', { static: false }) canvasContainer?: ElementRef<HTMLDivElement>;
  @ViewChild('quickHelpBar', { static: false }) quickHelpBarRef?: ElementRef<HTMLDivElement>;

  // =========================================================================
  // ESTADO
  // =========================================================================

  readonly currentMode = signal<AnalyticCanvasMode>('analytic');
  readonly isAnalytic = computed(() => this.currentMode() === 'analytic');

  readonly containerWidth = signal<number>(800);
  readonly containerHeight = signal<number>(450);
  readonly imageAspectRatio = signal<number | null>(null);
  readonly imageUrlSignal = signal<string>('');
  readonly imageFailed = signal<boolean>(false);
  readonly effectiveImageUrl = computed(() => this.imageUrlSignal() || this.imageUrl());

  /** Proporción del lienzo: la de la imagen; sin imagen, la resolución nativa (analítica) o 16:9. */
  readonly wrapperAspectRatio = computed<number | string>(() => {
    const ratio = this.imageAspectRatio();
    if (ratio) return ratio;
    if (this.isAnalytic()) {
      return this.naturalImageWidth() / this.naturalImageHeight();
    }
    return '1.7778';
  });

  /** Figuras: zonas de escena o áreas de la analítica (el mismo motor de edición para ambas). */
  readonly zones = signal<EditableSceneZone[]>([]);
  readonly calibrationPoints = signal<NormalizedPoint[]>([]);
  readonly calibrationWidthM = signal<number>(SCENE_ZONE_CALIBRATION_DEFAULTS.widthM);
  readonly calibrationLengthM = signal<number>(SCENE_ZONE_CALIBRATION_DEFAULTS.lengthM);

  readonly hoveredZoneIndex = signal<number | null>(null);
  readonly isCalibrationHovered = signal<boolean>(false);
  readonly hoveredOverlapCount = signal<number>(0);
  readonly selectedZoneIndexes = signal<Set<number>>(new Set());
  readonly isCalibrationSelected = signal<boolean>(false);

  private readonly history = createCanvasHistory<CanvasHistorySnapshot>(HISTORY_LIMIT, () => this.isCanvasLocked());
  readonly undoStack = this.history.undoStack;
  readonly redoStack = this.history.redoStack;
  readonly canUndo = this.history.canUndo;
  readonly canRedo = this.history.canRedo;

  readonly activeDrag = signal<{
    kind: 'zone-vertex' | 'cal-vertex';
    zoneIndex?: number;
    pointIndex?: number;
  } | null>(null);
  readonly draggingGroupInfo = signal<{
    zoneIndexes: number[];
    startMouseNorm: NormalizedPoint;
    initialZonesPoints: Map<number, NormalizedPoint[]>;
  } | null>(null);
  readonly draggingCalibrationBody = signal<{
    startMouseNorm: NormalizedPoint;
    initialPoints: NormalizedPoint[];
  } | null>(null);
  readonly isAnyDragActive = computed<boolean>(
    () => this.activeDrag() !== null || this.draggingGroupInfo() !== null || this.draggingCalibrationBody() !== null
  );

  readonly hoverEdge = signal<{
    shapeIndex: number;
    edgeIndex: number;
    splitPointNorm: NormalizedPoint;
  } | null>(null);
  readonly currentMouseNorm = signal<NormalizedPoint | null>(null);
  readonly isMagnetSnapped = signal<boolean>(false);
  readonly contextMenuState = signal<
    | { kind: 'zone'; zoneIndex: number; x: number; y: number; candidates: ContextMenuCandidate[] }
    | { kind: 'calibration'; x: number; y: number; candidates: ContextMenuCandidate[] }
    | null
  >(null);
  readonly recentlyClosedIndex = signal<number | null>(null);
  readonly lastClosedZoneId = signal<string | null>(null);

  // Desvanecimiento por proximidad de la barra flotante de atajos (Quick Help Bar)
  readonly isCursorNearHelpBar = signal<boolean>(false);
  readonly isHelpBarDodgeActive = computed<boolean>(() => this.isCursorNearHelpBar() || this.isAnyDragActive());

  readonly localValidationErrors = signal<Record<number, string[]>>({});
  readonly localCalibrationError = signal<string | null>(null);
  readonly hasCalibrationError = computed<boolean>(() => this.localCalibrationError() !== null);
  readonly calibrationErrorText = computed<string | null>(() => this.localCalibrationError());

  readonly maxZonesLimit = computed(() => Math.max(1, this.limits()?.max_zonas ?? 64));
  readonly maxPointsPerZoneLimit = computed(() => Math.max(3, this.limits()?.max_puntos_zona ?? 64));

  readonly effectiveZoneTypes = computed<Record<string, string>>(() => {
    const provided = this.zoneTypes();
    return Object.keys(provided).length > 0 ? provided : DEFAULT_ZONE_TYPES;
  });

  readonly zoneTypeEntries = computed<Array<{ key: string; label: string; description: string }>>(() =>
    Object.entries(this.effectiveZoneTypes()).map(([key, desc]) => ({
      key,
      label: desc ? `${key} — ${desc}` : key,
      description: desc || ''
    }))
  );

  readonly activeOpenZone = computed<EditableSceneZone | null>(() => {
    const list = this.zones();
    if (list.length === 0) return null;
    const last = list[list.length - 1];
    return !last.isClosed ? last : null;
  });

  readonly hasValidCalibration = computed(
    () =>
      this.calibrationPoints().length === 4 &&
      Number(this.calibrationWidthM()) > 0 &&
      Number(this.calibrationLengthM()) > 0
  );

  /**
   * Superficies rellenas ordenadas estrictamente de MAYOR a MENOR área (nunca por selección),
   * para evitar que una zona grande o la calibración seleccionada cubran zonas más pequeñas internas.
   */
  readonly orderedFillSurfaces = computed<OrderedFillSurface[]>(() => {
    const selected = this.selectedZoneIndexes();
    const calSelected = this.isCalibrationSelected();
    const w = this.containerWidth();
    const h = this.containerHeight();

    const surfaces: OrderedFillSurface[] = [];

    this.zones().forEach((zone, index) => {
      if (!zone.isClosed || zone.puntos.length < 3) {
        return;
      }
      const ptsPx = zone.puntos.map(p => denormalizeToSvgPoint(p, w, h));
      surfaces.push({
        kind: 'zone',
        id: zone.id,
        zone,
        index,
        areaPx: calculatePolygonArea(ptsPx),
        isSelected: selected.has(index)
      });
    });

    const calPts = this.calibrationPoints();
    if (calPts.length === 4) {
      const calPx = calPts.map(p => denormalizeToSvgPoint(p, w, h));
      surfaces.push({
        kind: 'calibration',
        id: '__calibration__',
        areaPx: calculatePolygonArea(calPx),
        isSelected: calSelected
      });
    }

    surfaces.sort((a, b) => {
      if (Math.abs(b.areaPx - a.areaPx) > 1e-3) {
        return b.areaPx - a.areaPx;
      }
      if (a.kind !== b.kind) {
        return a.kind === 'calibration' ? -1 : 1;
      }
      if (a.kind === 'zone' && b.kind === 'zone') {
        return b.index - a.index;
      }
      return 0;
    });

    return surfaces;
  });

  readonly orderedZones = computed<
    Array<{ zone: EditableSceneZone; index: number; areaPx: number; isSelected: boolean }>
  >(() => {
    const selected = this.selectedZoneIndexes();
    const w = this.containerWidth();
    const h = this.containerHeight();

    const items = this.zones()
      .map((zone, index) => {
        if (zone.puntos.length === 0) {
          return null;
        }
        const ptsPx = zone.puntos.map(p => denormalizeToSvgPoint(p, w, h));
        return {
          zone,
          index,
          areaPx: calculatePolygonArea(ptsPx),
          isSelected: selected.has(index)
        };
      })
      .filter(
        (entry): entry is { zone: EditableSceneZone; index: number; areaPx: number; isSelected: boolean } =>
          entry !== null
      );

    items.sort((a, b) => {
      if (a.zone.isClosed !== b.zone.isClosed) {
        return a.zone.isClosed ? -1 : 1;
      }
      if (a.isSelected !== b.isSelected) {
        return a.isSelected ? 1 : -1;
      }
      if (Math.abs(b.areaPx - a.areaPx) > 1e-3) {
        return b.areaPx - a.areaPx;
      }
      return a.index - b.index;
    });

    return items;
  });


  // ── Perfil de la analítica tradicional ──

  readonly naturalImageWidth = signal<number>(DEFAULT_NATURAL_WIDTH);
  readonly naturalImageHeight = signal<number>(DEFAULT_NATURAL_HEIGHT);
  readonly hasDeterminedResolution = signal<boolean>(false);
  readonly hasUserModifiedGeometry = signal<boolean>(false);
  readonly currentGeometryType = signal<AnalyticGeometryType>('polygon');
  readonly isSpeedQuad = computed(() => this.currentGeometryType() === 'speed_quad');
  readonly isLine = computed(() => this.currentGeometryType() === 'line');

  /** Analítica en solo lectura sin captura (hoy desactivado: ver ANALYTIC_LOCK_WITHOUT_CAPTURE). */
  readonly isCanvasLocked = computed<boolean>(
    () => ANALYTIC_LOCK_WITHOUT_CAPTURE && this.isAnalytic() && (!this.effectiveImageUrl() || this.imageFailed())
  );

  /** Áreas de la analítica en píxeles reales de la imagen (lo que se guarda). */
  readonly shapes = computed<CanvasShape[]>(() => {
    if (!this.isAnalytic()) return [];
    const w = this.naturalImageWidth();
    const h = this.naturalImageHeight();
    return this.zones().map(z => ({
      id: z.id,
      points: z.puntos.map(p => ({
        x: Math.max(0, Math.min(w, Math.round(p.x * w))),
        y: Math.max(0, Math.min(h, Math.round(p.y * h)))
      })),
      isClosed: z.isClosed
    }));
  });

  /** Se pueden trazar y mover figuras: editor de zonas o analítica sin bloqueo. */
  readonly isEditable = computed(
    () => this.currentMode() === 'edit-zones' || (this.isAnalytic() && !this.isCanvasLocked())
  );

  // ── Toolbar: la misma API en los tres perfiles ──

  readonly shapesCount = computed(() => this.zones().length);
  readonly canClear = computed(
    () => this.isEditable() && (this.zones().length > 0 || this.calibrationPoints().length > 0)
  );

  readonly status = computed<CanvasStatus>(() => {
    if (this.isCanvasLocked()) return 'locked';
    if (this.isEditable() && this.activeOpenZone()) return 'drawing';
    if (this.zones().length > 0) return 'closed';
    return this.calibrationPoints().length > 0 ? 'calibrated' : 'empty';
  });

  readonly statusLabel = computed(() => {
    const count = this.zones().length;
    const open = this.isEditable() ? this.activeOpenZone() : null;
    if (open) {
      const name = this.isAnalytic() ? '' : open.nombre.trim();
      return `Trazando ${name ? `"${name}" ` : ''}(${open.puntos.length} pts) · Clic en 1er punto para cerrar`;
    }
    switch (this.currentMode()) {
      case 'view':
        return `${count === 0 ? 'Sin zonas' : `${count} ${count === 1 ? 'zona' : 'zonas'}`} · Solo lectura`;
      case 'edit-zones':
        return `${count}/${this.maxZonesLimit()} ${count === 1 ? 'zona' : 'zonas'}${
          this.hasValidCalibration() ? ' · Calibrada' : ''
        }`;
      default: {
        if (this.isCanvasLocked()) {
          return count > 0 ? `${count} ${count === 1 ? 'área' : 'áreas'} (Solo lectura)` : 'Solo lectura · Sin captura';
        }
        const points = this.zones().reduce((acc, z) => acc + z.puntos.length, 0);
        const typeName = GEOMETRY_TYPE_LABELS[this.currentGeometryType()];
        return `${typeName} · ${count}/${this.shapesLimit()}${count > 0 ? ` (${points} pts)` : ''}`;
      }
    }
  });

  private readonly imageBounds = computed<ImageBounds>(() => ({
    width: this.naturalImageWidth(),
    height: this.naturalImageHeight()
  }));
  private readonly analysisHalfWidth = computed(
    () => (this.zoneWidth() > 0 ? this.zoneWidth() : ANALYTIC_GEOMETRY_DEFAULTS.zoneWidthPx) / 2
  );

  /** outer_area punteada: solo con una única área cerrada seleccionada. */
  readonly selectedOuterArea = computed<{ index: number; points: string } | null>(() => {
    const selected = this.selectedZoneIndexes();
    if (!this.isAnalytic() || this.isLine() || selected.size !== 1) return null;
    const [index] = selected;
    const shape = this.shapes()[index];
    if (!shape?.isClosed || shape.points.length < 3) return null;
    return { index, points: this.formatPxPoints(calculateOuterArea(shape.points, this.scaleFactor(), this.imageBounds())) };
  });

  /** Líneas de cruce (por figura): franja de análisis, flecha de sentido e insignias A/B en coordenadas del SVG. */
  readonly lineOverlays = computed<Array<LineOverlay | null>>(() => {
    if (!this.isAnalytic() || !this.isLine()) return [];
    const bounds = this.imageBounds();
    const halfWidth = this.analysisHalfWidth();
    return this.shapes().map(shape => {
      if (shape.points.length < 2) return null;
      const [p1, p2] = shape.points;
      const [a, b] = calculateDirectionPoints(p1, p2, DIRECTION_BADGE_OFFSET_PX, bounds).map(p => ({
        x: this.pxToSvgX(p.x),
        y: this.pxToSvgY(p.y)
      }));
      return {
        analysisZone: this.formatPxPoints(calculateAnalysisZone(p1, p2, halfWidth, bounds)),
        arrow: trimSegment(a, b, DIRECTION_ARROW_TRIM_PX),
        badges: [a, b]
      };
    });
  });

  readonly directionColor = DIRECTION_COLOR;
  readonly magnetRadiusPx = MAGNET_RADIUS_PX;
  readonly calibrationColor = CALIBRATION_COLOR;

  /** Errores de cada zona (por índice): los de la validación local y los del backend (422). */
  readonly errorsByZone = computed<string[][]>(() => {
    const local = this.localValidationErrors();
    const remote = this.validationErrorsByZone();
    return this.zones().map((_, index) => [...(local[index] ?? []), ...(remote[index] ?? [])]);
  });

  /** Errores generales: el de la calibración y los del backend que no son de una zona. */
  readonly generalErrorList = computed<string[]>(() => {
    const calibration = this.localCalibrationError();
    return calibration ? [calibration, ...this.generalErrors()] : this.generalErrors();
  });

  /** Área de la analítica en trazado (la última, abierta). */
  readonly activeOpenShape = computed<EditableSceneZone | null>(() =>
    this.isAnalytic() && !this.isCanvasLocked() ? this.activeOpenZone() : null
  );


  private dragStartSnapshot: CanvasHistorySnapshot | null = null;
  private dragMoved = false;
  private justFinishedDrag = false;
  private pendingCycleTarget: CanvasHitTarget | null = null;
  private dragStartPx: PointXY | null = null;
  private dragCooldownTimer: ReturnType<typeof setTimeout> | null = null;
  private closeAnimTimer: ReturnType<typeof setTimeout> | null = null;
  private dragTracking: Subscription | null = null;
  private zoneSeq = 0;
  private resizeObserver: ResizeObserver | null = null;
  private cachedInitialData: Record<string, any> | null = null;
  private hasAppliedInitialData = false;

  // =========================================================================
  // CICLO DE VIDA
  // =========================================================================

  constructor() {
    // URL de la captura: se resuelve con el servicio de medios (data:/blob:/http pasan tal cual) y cada cambio
    // cancela la resolución anterior
    toObservable(this.imageUrl)
      .pipe(
        switchMap(raw =>
          raw ? this.mediaFileService.getFileUrl(raw).pipe(map(resolved => resolved || raw), this.logger.recover('AnalyticCanvasComponent.constructor', of(raw))) : of('')
        ),
        takeUntilDestroyed()
      )
      .subscribe(url => {
        this.imageUrlSignal.set(url);
        this.imageFailed.set(false);
      });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['mode'] && this.mode) {
      this.currentMode.set(this.mode);
      this.closeContextMenu();
    }

    // ── Editor de zonas ──
    if (changes['sceneZones']) {
      this.loadFromSceneZonesInput(this.sceneZones ?? null);
    }

    // ── Analítica tradicional ──
    if (changes['geometryType']) {
      this.applyGeometryTypeChange(changes['geometryType'].previousValue, changes['geometryType'].firstChange);
    }
    if (changes['initialData']) {
      this.cachedInitialData = this.initialData ?? null;
      if (this.initialData) {
        // Con la resolución real ya conocida (o sin imagen externa) se carga de inmediato
        if (this.hasDeterminedResolution() || !this.effectiveImageUrl()) {
          this.loadInitialData(this.initialData);
        }
      } else {
        this.zones.set([]);
        this.hasAppliedInitialData = false;
        this.hasUserModifiedGeometry.set(false);
      }
    }
    if (changes['maxShapes']) {
      const limit = this.maxShapes() || 10;
      if (this.zones().length > limit) {
        this.zones.update(list => list.slice(0, limit));
        this.emitGeometry(true);
      }
    }
    if (changes['zoneWidth'] && this.zones().length > 0) {
      this.emitGeometry(!changes['zoneWidth'].firstChange);
    }
    if (changes['scaleFactor'] && this.zones().length > 0) {
      this.emitGeometry(!changes['scaleFactor'].firstChange);
    }
    if (changes['strDirection'] && this.geometryType === 'line' && this.zones().length > 0) {
      this.emitGeometry(false);
    }
  }

  ngAfterViewInit(): void {
    this.measureContainer();
    if (typeof ResizeObserver !== 'undefined' && this.canvasContainer?.nativeElement) {
      this.resizeObserver = new ResizeObserver(() => this.measureContainer());
      this.resizeObserver.observe(this.canvasContainer.nativeElement);
    }
  }

  ngOnDestroy(): void {
    this.dragTracking?.unsubscribe();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.dragCooldownTimer !== null) {
      clearTimeout(this.dragCooldownTimer);
      this.dragCooldownTimer = null;
    }
    if (this.closeAnimTimer !== null) {
      clearTimeout(this.closeAnimTimer);
      this.closeAnimTimer = null;
    }
  }

  // =========================================================================
  // INFRAESTRUCTURA COMÚN
  // =========================================================================

  private measureContainer(): void {
    const el = this.canvasContainer?.nativeElement;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.containerWidth.set(Math.round(rect.width));
      this.containerHeight.set(Math.round(rect.height));
    }
  }

  onImageLoad(event: Event): void {
    const img = event.target as HTMLImageElement | null;
    if (!img) return;
    this.imageFailed.set(false);
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      this.imageAspectRatio.set(img.naturalWidth / img.naturalHeight);
      if (this.isAnalytic()) {
        this.applyNaturalResolution(img.naturalWidth, img.naturalHeight);
      }
    }
  }

  onImageError(): void {
    this.imageFailed.set(true);
  }

  /** Coordenadas SVG de un punto normalizado 0..1. */
  toSvgX(normX: number): number {
    return denormalizeToSvgPoint({ x: normX, y: 0 }, this.containerWidth(), this.containerHeight()).x;
  }

  toSvgY(normY: number): number {
    return denormalizeToSvgPoint({ x: 0, y: normY }, this.containerWidth(), this.containerHeight()).y;
  }

  formatSvgPoints(points: NormalizedPoint[]): string {
    return points.map(p => `${this.toSvgX(p.x).toFixed(1)},${this.toSvgY(p.y).toFixed(1)}`).join(' ');
  }

  /** Coordenadas SVG de un punto en píxeles reales de la imagen (capas propias de la analítica). */
  pxToSvgX(px: number): number {
    return (px / this.naturalImageWidth()) * this.containerWidth();
  }

  pxToSvgY(px: number): number {
    return (px / this.naturalImageHeight()) * this.containerHeight();
  }

  formatPxPoints(points: PixelPoint[]): string {
    return points.map(p => `${this.pxToSvgX(p.x).toFixed(1)},${this.pxToSvgY(p.y).toFixed(1)}`).join(' ');
  }

  /** Límite de figuras: `maxShapes` en la analítica, `max_zonas` en zonas. */
  private shapesLimit(): number {
    return this.isAnalytic() ? this.maxShapes() || 10 : this.maxZonesLimit();
  }

  /** Límite de puntos por figura: 2 en la línea, 4 en el cuadrilátero, `max_puntos_zona` en polígonos. */
  private pointsLimit(): number {
    if (this.isAnalytic() && this.isLine()) return 2;
    if (this.isAnalytic() && this.isSpeedQuad()) return 4;
    return this.maxPointsPerZoneLimit();
  }

  /** Solo los polígonos libres se cierran a mano (imán, doble clic) y admiten el punto (+). */
  private isFreePolygonProfile(): boolean {
    return !this.isAnalytic() || this.currentGeometryType() === 'polygon';
  }

  /** Línea y cuadrilátero muestran siempre sus vértices (extremos A/B y etiquetas A-B-C-D). */
  readonly alwaysShowVertices = computed(() => this.isAnalytic() && this.currentGeometryType() !== 'polygon');

  /** Coordenadas SVG formateadas y memorizadas por ID de zona/figura para no recalcular en cada mousemove. */
  readonly svgPointsByZoneId = computed<Record<string, string>>(() => {
    const w = this.containerWidth();
    const h = this.containerHeight();
    const result: Record<string, string> = {};
    for (const z of this.zones()) {
      result[z.id] = z.puntos
        .map(p => {
          const svg = denormalizeToSvgPoint(p, w, h);
          return `${svg.x.toFixed(1)},${svg.y.toFixed(1)}`;
        })
        .join(' ');
    }
    return result;
  });

  readonly calibrationSvgPoints = computed<string>(() => {
    const w = this.containerWidth();
    const h = this.containerHeight();
    return this.calibrationPoints()
      .map(p => {
        const svg = denormalizeToSvgPoint(p, w, h);
        return `${svg.x.toFixed(1)},${svg.y.toFixed(1)}`;
      })
      .join(' ');
  });

  readonly figureStyleByZoneId = computed<
    Record<string, { color: string; fillSelected: string; fillUnselected: string }>
  >(() => {
    const isAnalytic = this.isAnalytic();
    const result: Record<string, { color: string; fillSelected: string; fillUnselected: string }> = {};
    this.zones().forEach((zone, index) => {
      const color = isAnalytic ? this.getShapeColor(index) : this.getZoneColor(zone.tipo || 'acera');
      result[zone.id] = {
        color,
        fillSelected: `${color}40`,
        fillUnselected: `${color}24`
      };
    });
    return result;
  });

  /** Las figuras cambiaron: la analítica emite su geometría; las zonas se entregan al guardar (requestSave). */
  private emitChange(): void {
    if (this.isAnalytic()) {
      this.emitGeometry(true);
    }
  }

  // --- Historial deshacer/rehacer (últimos 30 pasos) ---

  private captureSnapshot(): CanvasHistorySnapshot {
    return {
      zones: this.zones().map(z => ({ ...z, puntos: z.puntos.map(p => ({ x: p.x, y: p.y })) })),
      calibrationPoints: this.calibrationPoints().map(p => ({ x: p.x, y: p.y })),
      calibrationWidthM: this.calibrationWidthM(),
      calibrationLengthM: this.calibrationLengthM()
    };
  }

  private pushUndoSnapshot(snapshot: CanvasHistorySnapshot = this.captureSnapshot()): void {
    this.history.push(snapshot);
  }

  undo(): void {
    const prev = this.history.undo(this.captureSnapshot());
    if (prev) {
      this.restoreSnapshot(prev);
    }
  }

  redo(): void {
    const next = this.history.redo(this.captureSnapshot());
    if (next) {
      this.restoreSnapshot(next);
    }
  }

  private restoreSnapshot(snapshot: CanvasHistorySnapshot): void {
    this.zones.set(snapshot.zones.map(z => ({ ...z, puntos: z.puntos.map(p => ({ x: p.x, y: p.y })) })));
    this.calibrationPoints.set(snapshot.calibrationPoints.map(p => ({ x: p.x, y: p.y })));
    this.calibrationWidthM.set(snapshot.calibrationWidthM);
    this.calibrationLengthM.set(snapshot.calibrationLengthM);
    this.hoverEdge.set(null);
    this.activeDrag.set(null);
    this.draggingGroupInfo.set(null);
    this.draggingCalibrationBody.set(null);
    this.isMagnetSnapped.set(false);
    this.selectedZoneIndexes.set(new Set());
    this.isCalibrationSelected.set(false);
    this.hoveredZoneIndex.set(null);
    this.isCalibrationHovered.set(false);
    this.hoveredOverlapCount.set(0);
    this.pendingCycleTarget = null;
    this.dragStartPx = null;
    this.localValidationErrors.set({});
    this.closeContextMenu();
    this.emitChange();
  }

  closeContextMenu(): void {
    if (this.contextMenuState() !== null) {
      this.contextMenuState.set(null);
    }
  }

  triggerCloseAnimation(index: number): void {
    if (this.closeAnimTimer !== null) {
      clearTimeout(this.closeAnimTimer);
    }
    this.recentlyClosedIndex.set(index);
    this.closeAnimTimer = setTimeout(() => {
      if (this.recentlyClosedIndex() === index) {
        this.recentlyClosedIndex.set(null);
      }
      this.closeAnimTimer = null;
    }, CLOSE_FLASH_MS);
  }

  // --- Colores de las figuras ---

  getZoneColor(tipo: string): string {
    const key = (tipo || '').trim().toLowerCase();
    if (ZONE_TYPE_COLORS[key]) {
      return ZONE_TYPE_COLORS[key];
    }
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
      hash = (hash * 31 + key.charCodeAt(i)) | 0;
    }
    return FALLBACK_PALETTE[Math.abs(hash) % FALLBACK_PALETTE.length];
  }

  /** Relleno de una figura a partir de su color: 14 % (25 % seleccionada), igual para zonas y analítica. */
  private fillFromColor(hex: string, isSelected: boolean): string {
    return isSelected ? `${hex}40` : `${hex}24`;
  }

  getCalibrationFill(isSelected: boolean): string {
    return this.fillFromColor(CALIBRATION_COLOR, isSelected);
  }

  getZoneFill(tipo: string, isSelected: boolean): string {
    return this.fillFromColor(this.getZoneColor(tipo), isSelected);
  }

  getShapeColor(shapeIndex: number): string {
    return SHAPE_PALETTE[shapeIndex % SHAPE_PALETTE.length];
  }

  /** Relleno suave (12 %) de las capas propias de la analítica: outer_area y franja de análisis. */
  getShapeFill(shapeIndex: number): string {
    return `${this.getShapeColor(shapeIndex)}1f`;
  }

  /** Color de una figura (perfil): por índice en la analítica, por tipo en zonas. */
  getFigureColor(index: number, zone?: EditableSceneZone | null): string {
    return this.isAnalytic() ? this.getShapeColor(index) : this.getZoneColor(zone?.tipo || 'acera');
  }

  getFigureFill(index: number, zone: EditableSceneZone, isSelected: boolean): string {
    return this.fillFromColor(this.getFigureColor(index, zone), isSelected);
  }

  // --- Tooltip y badges ---

  /** Tooltip de coordenadas en órbita opuesta a las aristas conectadas al punto arrastrado. */
  readonly dragTooltip = computed<DragTooltipInfo | null>(() => {
    const drag = this.activeDrag();
    if (!drag) return null;
    let points: NormalizedPoint[];
    let isClosed: boolean;
    if (drag.kind === 'zone-vertex' && drag.zoneIndex !== undefined) {
      const zone = this.zones()[drag.zoneIndex];
      if (!zone) return null;
      points = zone.puntos;
      // La línea (2 puntos) no une el último con el primero
      isClosed = zone.isClosed && !(this.isAnalytic() && this.isLine());
    } else if (drag.kind === 'cal-vertex') {
      points = this.calibrationPoints();
      isClosed = points.length === 4;
    } else {
      return null;
    }
    const ptIndex = drag.pointIndex ?? -1;
    const pt = points[ptIndex];
    if (!pt) return null;

    // Píxeles reales en la analítica; 0..1 en zonas
    const ptX = this.isAnalytic() ? `${Math.round(pt.x * this.naturalImageWidth())}px` : pt.x.toFixed(3);
    const ptY = this.isAnalytic() ? `${Math.round(pt.y * this.naturalImageHeight())}px` : pt.y.toFixed(3);
    const vx = this.toSvgX(pt.x);
    const vy = this.toSvgY(pt.y);
    const numPoints = points.length;
    const neighborSvgs: PointXY[] = [];

    if (numPoints > 1) {
      const neighbours: number[] = [];
      if (ptIndex > 0 || isClosed) neighbours.push((ptIndex - 1 + numPoints) % numPoints);
      if (ptIndex < numPoints - 1 || isClosed) neighbours.push((ptIndex + 1) % numPoints);
      for (const idx of neighbours) {
        const other = points[idx];
        if (!other) continue;
        neighborSvgs.push({ x: this.toSvgX(other.x), y: this.toSvgY(other.y) });
      }
    }

    const { x: anchorX, y: anchorY, transX, transY } = computeDragTooltipOrbit(
      { x: vx, y: vy },
      neighborSvgs,
      this.containerWidth(),
      this.containerHeight()
    );

    return { x: anchorX, y: anchorY, ptX, ptY, transX, transY };
  });

  private checkHelpBarProximity(clientX: number, clientY: number): void {
    const el = this.quickHelpBarRef?.nativeElement;
    if (!el || !this.canvasContainer?.nativeElement) {
      if (this.isCursorNearHelpBar()) this.isCursorNearHelpBar.set(false);
      return;
    }

    const helpRect = el.getBoundingClientRect();
    const canvasRect = this.canvasContainer.nativeElement.getBoundingClientRect();

    if (
      clientX < canvasRect.left ||
      clientX > canvasRect.right ||
      clientY < canvasRect.top ||
      clientY > canvasRect.bottom
    ) {
      if (this.isCursorNearHelpBar()) this.isCursorNearHelpBar.set(false);
      return;
    }

    // Se oculta solo al acercarse a corta distancia; 8px de histéresis para salir sin parpadeo
    const baseProximity = Math.max(12, Math.min(22, canvasRect.height * 0.04));
    const isCurrentlyNear = this.isCursorNearHelpBar();
    const proximityMargin = isCurrentlyNear ? baseProximity + 8 : baseProximity;

    const isInside =
      clientX >= helpRect.left - proximityMargin &&
      clientX <= helpRect.right + proximityMargin &&
      clientY >= helpRect.top - proximityMargin &&
      clientY <= helpRect.bottom + proximityMargin;

    if (isInside !== isCurrentlyNear) {
      this.isCursorNearHelpBar.set(isInside);
    }
  }

  // =========================================================================
  // ANALÍTICA TRADICIONAL: adaptador píxeles ⇄ 0..1, geometría y emisión
  // =========================================================================

  private pxToNorm(p: PixelPoint, w = this.naturalImageWidth(), h = this.naturalImageHeight()): NormalizedPoint {
    return { x: roundNormalizedCoord(p.x / w), y: roundNormalizedCoord(p.y / h) };
  }

  /** Reemplaza las áreas de la analítica a partir de figuras en píxeles reales de la imagen. */
  setShapes(list: CanvasShape[]): void {
    this.zones.set(
      list.map(s => ({
        id: s.id,
        originalName: null,
        nombre: '',
        tipo: '',
        puntos: s.points.map(p => this.pxToNorm(p)),
        isClosed: s.isClosed
      }))
    );
  }

  private applyGeometryTypeChange(oldType: AnalyticGeometryType | undefined, firstChange: boolean): void {
    const newType = this.geometryType || 'polygon';
    this.currentGeometryType.set(newType);
    if (firstChange || !oldType || oldType === newType) return;

    const current = this.zones();
    const isCompatible =
      (newType === 'polygon' && current.some(z => z.puntos.length >= 3)) ||
      (newType === 'line' && current.some(z => z.puntos.length === 2)) ||
      (newType === 'speed_quad' && current.some(z => z.puntos.length === 4));
    if (!isCompatible) {
      // Reiniciar el lienzo solo cuando el tipo de analítica cambia de verdad a uno incompatible
      this.zones.set([]);
      this.activeDrag.set(null);
      this.draggingGroupInfo.set(null);
      this.hoverEdge.set(null);
      this.selectedZoneIndexes.set(new Set());
      this.history.clear();
      this.closeContextMenu();
      this.emitGeometry(true);
    }
  }

  /** Al conocer la resolución real se recargan los datos guardados (las figuras 0..1 no necesitan reescalarse). */
  private applyNaturalResolution(newW: number, newH: number): void {
    this.naturalImageWidth.set(newW);
    this.naturalImageHeight.set(newH);
    this.hasDeterminedResolution.set(true);

    if (this.cachedInitialData && (!this.hasAppliedInitialData || !this.hasUserModifiedGeometry())) {
      this.loadInitialData(this.cachedInitialData);
    } else if (this.zones().length > 0) {
      this.emitGeometry(this.hasUserModifiedGeometry());
    }
  }

  private loadInitialData(data: Record<string, any>): void {
    this.cachedInitialData = data;
    this.hasAppliedInitialData = true;
    this.hasUserModifiedGeometry.set(false);

    const loaded = parseAnalyticGeometry(data, this.imageBounds(), this.hasDeterminedResolution());
    if (loaded) {
      this.setShapes(loaded.map((shape, idx) => ({ id: `shape_init_${idx}`, ...shape })));
      this.emitGeometry(false);
    }
  }

  /** Cuadrilátero de velocidad A-B-C-D centrado por defecto. */
  generateDefaultSpeedQuad(): void {
    if (this.isCanvasLocked()) return;
    const maxW = this.naturalImageWidth();
    const maxH = this.naturalImageHeight();

    const marginX = Math.round(maxW * 0.28);
    const marginY = Math.round(maxH * 0.28);
    const width = Math.round(maxW * 0.44);
    const height = Math.round(maxH * 0.44);

    this.pushUndoSnapshot();
    this.setShapes([
      {
        id: `shape_speed_${Date.now()}`,
        points: [
          { x: marginX, y: marginY }, // A: superior izquierdo
          { x: marginX + width, y: marginY }, // B: superior derecho
          { x: marginX + width, y: marginY + height }, // C: inferior derecho
          { x: marginX, y: marginY + height } // D: inferior izquierdo
        ],
        isClosed: true
      }
    ]);
    this.selectZone(null);
    this.activeDrag.set(null);
    this.triggerCloseAnimation(0);
    this.emitGeometry(true);
  }

  /** Etiquetas A/B/C/D del cuadrilátero de velocidad. */
  getLabelForPoint(pointIndex: number): string {
    return this.isSpeedQuad() ? ['A', 'B', 'C', 'D'][pointIndex] || '' : '';
  }

  /** Badges de metros de las aristas de cada cuadrilátero de velocidad cerrado, fuera del polígono. */
  readonly speedEdgeBadges = computed(() => {
    if (!this.isAnalytic() || !this.isSpeedQuad()) return [];
    const ab = this.speedDistAB() > 0 ? this.speedDistAB() : ANALYTIC_GEOMETRY_DEFAULTS.speedDistAbM;
    const bc = this.speedDistBC() > 0 ? this.speedDistBC() : ANALYTIC_GEOMETRY_DEFAULTS.speedDistBcM;
    return this.shapes().flatMap(shape => {
      if (!shape.isClosed || shape.points.length !== 4) return [];
      const svgPts = shape.points.map(p => ({ x: this.pxToSvgX(p.x), y: this.pxToSvgY(p.y) }));
      const centroid = averagePoint(svgPts);
      return [0, 1, 2, 3].map(edgeIndex => {
        // Más separación en los lados izquierdo y derecho del cuadrilátero (38px) que arriba/abajo (30px)
        const isVerticalEdge = edgeIndex === 1 || edgeIndex === 3;
        const pos = outwardEdgeBadgePosition(
          svgPts[edgeIndex],
          svgPts[(edgeIndex + 1) % 4],
          centroid,
          isVerticalEdge ? 38 : 30
        );
        return { key: `${shape.id}-${edgeIndex}`, edgeIndex, x: pos.x, y: pos.y, distanceMeters: isVerticalEdge ? bc : ab };
      });
    });
  });

  // --- Insignias de dirección A y B ---

  isDirectionSideActive(side: 'A' | 'B'): boolean {
    return side === 'A' ? this.strDirection() !== 'De A a B' : this.strDirection() !== 'De B a A';
  }

  getNextDirectionForToggle(side: 'A' | 'B'): LineDirection {
    if (side === 'A') {
      return this.strDirection() === 'De A a B' ? 'Bidireccional' : 'De A a B';
    }
    return this.strDirection() === 'De B a A' ? 'Bidireccional' : 'De B a A';
  }

  getDirectionBadgeTooltip(side: 'A' | 'B'): string {
    const otherSide = side === 'A' ? 'B' : 'A';
    if (!this.isDirectionSideActive(side)) {
      return `Lado ${side} desactivado · Clic para activar ${side} (Bidireccional)`;
    }
    if (this.strDirection() === 'Bidireccional') {
      return `Dirección actual: Bidireccional · Clic para desactivar ${side} (solo De ${side} a ${otherSide})`;
    }
    return `Lado ${side} activo (recibe la flecha) · Clic para invertir a De ${side} a ${otherSide}`;
  }

  onDirectionBadgeMouseDown(event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
  }

  onDirectionBadgeClick(side: 'A' | 'B', event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
    if (this.isCanvasLocked() || this.activeOpenShape() !== null) {
      return;
    }

    const nextDirection = this.getNextDirectionForToggle(side);
    this.strDirection.set(nextDirection);
    this.emitGeometry(false);
  }

  /** Emite la geometría en píxeles reales con el formato que guarda la analítica (polygons o lines). */
  emitGeometry(isUserAction: boolean = false): void {
    if (isUserAction) {
      this.hasUserModifiedGeometry.set(true);
    }
    const payload = buildAnalyticGeometryPayload(
      this.shapes().map(s => s.points),
      {
        geometryType: this.geometryType,
        bounds: this.imageBounds(),
        scaleFactor: this.scaleFactor(),
        zoneWidthPx: this.zoneWidth(),
        speedDistAbM: this.speedDistAB(),
        speedDistBcM: this.speedDistBC(),
        cameraId: this.cameraId,
        direction: this.strDirection()
      }
    );
    this.geometryChanged.emit({ ...payload, hasUserModified: this.hasUserModifiedGeometry() });
  }

  // =========================================================================
  // EDITOR DE ZONAS Y CALIBRACIÓN
  // =========================================================================

  private nextZoneId(): string {
    this.zoneSeq += 1;
    return `sz-${Date.now()}-${this.zoneSeq}`;
  }

  private getDefaultZoneType(): string {
    if (this.isAnalytic()) return '';
    const keys = Object.keys(this.effectiveZoneTypes());
    return keys.length > 0 ? keys[0] : 'acera';
  }

  private loadFromSceneZonesInput(map: SceneZoneMap | null): void {
    const loaded: EditableSceneZone[] = (map?.zonas || []).map((z, idx) => ({
      id: `sz-loaded-${idx}-${this.nextZoneId()}`,
      originalName: z.nombre || '',
      nombre: z.nombre || '',
      tipo: z.tipo || this.getDefaultZoneType(),
      puntos: Array.isArray(z.puntos)
        ? z.puntos.map(p => ({ x: roundNormalizedCoord(p.x), y: roundNormalizedCoord(p.y) }))
        : [],
      isClosed: true
    }));

    this.zones.set(loaded);

    if (map?.calibracion && Array.isArray(map.calibracion.puntos)) {
      this.calibrationPoints.set(
        map.calibracion.puntos.slice(0, 4).map(p => ({ x: roundNormalizedCoord(p.x), y: roundNormalizedCoord(p.y) }))
      );
      this.calibrationWidthM.set(Number(map.calibracion.ancho_m) > 0 ? Number(map.calibracion.ancho_m) : SCENE_ZONE_CALIBRATION_DEFAULTS.widthM);
      this.calibrationLengthM.set(Number(map.calibracion.largo_m) > 0 ? Number(map.calibracion.largo_m) : SCENE_ZONE_CALIBRATION_DEFAULTS.lengthM);
    } else {
      this.calibrationPoints.set([]);
      this.calibrationWidthM.set(SCENE_ZONE_CALIBRATION_DEFAULTS.widthM);
      this.calibrationLengthM.set(SCENE_ZONE_CALIBRATION_DEFAULTS.lengthM);
    }

    this.history.clear();
    this.hoverEdge.set(null);
    this.activeDrag.set(null);
    this.draggingGroupInfo.set(null);
    this.draggingCalibrationBody.set(null);
    this.isMagnetSnapped.set(false);
    this.closeContextMenu();
    this.localValidationErrors.set({});
    this.localCalibrationError.set(null);
    this.selectedZoneIndexes.set(new Set());
    this.isCalibrationSelected.set(false);
    this.hoveredZoneIndex.set(null);
    this.isCalibrationHovered.set(false);
    this.hoveredOverlapCount.set(0);
    this.pendingCycleTarget = null;
    this.dragStartPx = null;
    this.lastClosedZoneId.set(null);
  }


  setHoveredZone(index: number | null): void {
    this.hoveredZoneIndex.set(index);
  }

  setHoveredCalibration(hovered: boolean): void {
    this.isCalibrationHovered.set(hovered);
  }

  selectZone(index: number | null): void {
    this.pendingCycleTarget = null;
    if (index === null) {
      this.selectedZoneIndexes.set(new Set());
      this.hoverEdge.set(null);
      return;
    }
    this.isCalibrationSelected.set(false);
    this.selectedZoneIndexes.set(new Set([index]));
    this.hoverEdge.set(null);
  }

  selectCalibration(): void {
    if (this.currentMode() === 'view' || this.calibrationPoints().length === 0) return;
    this.pendingCycleTarget = null;
    this.selectedZoneIndexes.set(new Set());
    this.hoverEdge.set(null);
    this.closeContextMenu();
    this.isCalibrationSelected.set(true);
  }

  toggleZoneSelection(zoneIndex: number, event?: MouseEvent): void {
    this.isCalibrationSelected.set(false);
    if (event?.shiftKey || event?.ctrlKey) {
      this.selectedZoneIndexes.update(set => {
        const copy = new Set(set);
        if (copy.has(zoneIndex)) {
          copy.delete(zoneIndex);
        } else {
          copy.add(zoneIndex);
        }
        return copy;
      });
      this.hoverEdge.set(null);
      return;
    }
    this.selectZone(zoneIndex);
  }

  cancelOpenZone(): void {
    if (!this.activeOpenZone()) return;
    this.zones.update(list => list.slice(0, -1));
    this.activeDrag.set(null);
    this.isMagnetSnapped.set(false);
    this.selectZone(null);
    this.emitChange();
  }

  deleteZone(index: number, event?: MouseEvent): void {
    if (event) {
      event.stopPropagation();
      event.preventDefault();
    }
    if (index < 0 || index >= this.zones().length) return;
    this.pushUndoSnapshot();
    this.zones.update(curr => curr.filter((_, i) => i !== index));
    this.resetZoneSelectionAfterDelete();
  }

  deleteSelectedZones(): void {
    const selectedSet = this.selectedZoneIndexes();
    if (selectedSet.size === 0) return;
    this.pushUndoSnapshot();
    this.zones.update(curr => curr.filter((_, idx) => !selectedSet.has(idx)));
    this.resetZoneSelectionAfterDelete();
  }

  private resetZoneSelectionAfterDelete(): void {
    this.selectedZoneIndexes.set(new Set());
    this.hoveredZoneIndex.set(null);
    this.hoveredOverlapCount.set(0);
    this.pendingCycleTarget = null;
    this.dragStartPx = null;
    this.localValidationErrors.set({});
    this.activeDrag.set(null);
    this.draggingGroupInfo.set(null);
    this.hoverEdge.set(null);
    this.isMagnetSnapped.set(false);
    this.closeContextMenu();
    this.emitChange();
  }

  /**
   * Doble clic en un vértice: lo borra; si el polígono quedaría con <3 puntos se borra la figura entera
   * (en la línea y el cuadrilátero de la analítica, siempre la figura entera).
   */
  deleteZonePoint(zoneIndex: number, pointIndex: number, event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
    if (!this.isEditable()) return;

    const targetZone = this.zones()[zoneIndex];
    if (!targetZone) return;

    if (targetZone.puntos.length > 3 && this.isFreePolygonProfile()) {
      this.pushUndoSnapshot();
      this.zones.update(list =>
        list.map((z, i) => (i === zoneIndex ? { ...z, puntos: z.puntos.filter((_, pIdx) => pIdx !== pointIndex) } : z))
      );
      this.activeDrag.set(null);
      this.hoverEdge.set(null);
      this.pendingCycleTarget = null;
      this.dragStartPx = null;
      this.isMagnetSnapped.set(false);
      this.closeContextMenu();
      this.emitChange();
    } else {
      this.deleteZone(zoneIndex);
    }
  }

  /** Botón «Limpiar» de la toolbar: borra las figuras y la calibración. */
  clear(): void {
    if (!this.canClear()) return;
    this.pushUndoSnapshot();
    this.zones.set([]);
    this.calibrationPoints.set([]);
    this.localValidationErrors.set({});
    this.localCalibrationError.set(null);
    this.selectedZoneIndexes.set(new Set());
    this.isCalibrationSelected.set(false);
    this.hoveredZoneIndex.set(null);
    this.isCalibrationHovered.set(false);
    this.hoveredOverlapCount.set(0);
    this.pendingCycleTarget = null;
    this.dragStartPx = null;
    this.activeDrag.set(null);
    this.draggingGroupInfo.set(null);
    this.draggingCalibrationBody.set(null);
    this.hoverEdge.set(null);
    this.isMagnetSnapped.set(false);
    this.closeContextMenu();
    this.lastClosedZoneId.set(null);
    this.emitChange();
  }

  generateDefaultCalibrationQuad(): void {
    if (this.currentMode() === 'view' || this.isAnalytic()) return;
    this.pushUndoSnapshot();
    this.calibrationPoints.set([
      { x: 0.3, y: 0.55 },
      { x: 0.7, y: 0.55 },
      { x: 0.82, y: 0.88 },
      { x: 0.18, y: 0.88 }
    ]);
    if (!this.calibrationWidthM() || this.calibrationWidthM() <= 0) {
      this.calibrationWidthM.set(SCENE_ZONE_CALIBRATION_DEFAULTS.widthM);
    }
    if (!this.calibrationLengthM() || this.calibrationLengthM() <= 0) {
      this.calibrationLengthM.set(SCENE_ZONE_CALIBRATION_DEFAULTS.lengthM);
    }
    this.selectedZoneIndexes.set(new Set());
    this.hoverEdge.set(null);
    this.isCalibrationSelected.set(true);
    this.draggingCalibrationBody.set(null);
    this.localCalibrationError.set(null);
    this.closeContextMenu();
    this.emitChange();
  }

  removeCalibration(): void {
    if (this.calibrationPoints().length === 0) return;
    this.pushUndoSnapshot();
    this.calibrationPoints.set([]);
    this.activeDrag.set(null);
    this.draggingCalibrationBody.set(null);
    this.isCalibrationSelected.set(false);
    this.isCalibrationHovered.set(false);
    this.hoveredOverlapCount.set(0);
    this.pendingCycleTarget = null;
    this.dragStartPx = null;
    this.localCalibrationError.set(null);
    this.closeContextMenu();
    this.emitChange();
  }

  onZoneNameChange(index: number, newName: string): void {
    this.zones.update(list => list.map((z, i) => (i === index ? { ...z, nombre: newName } : z)));
    this.clearZoneErrorAt(index);
    this.emitChange();
  }

  onZoneTypeChange(index: number, newType: string): void {
    this.zones.update(list => list.map((z, i) => (i === index ? { ...z, tipo: newType } : z)));
    this.clearZoneErrorAt(index);
    this.emitChange();
  }

  onCalibrationDimensionChange(): void {
    this.localCalibrationError.set(null);
    this.emitChange();
  }

  private clearZoneErrorAt(index: number): void {
    this.localValidationErrors.update(curr => {
      if (!curr[index]) return curr;
      const next = { ...curr };
      delete next[index];
      return next;
    });
  }

  /** Etiqueta del nombre de cada zona (por índice). */
  readonly zoneBadgeLayouts = computed(() => this.zones().map((_, i) => this.zoneBadgeLayout(i)));

  /** Etiqueta del nombre de la zona: centrada si cabe; si la zona es pequeña, compacta encima o debajo. */
  private zoneBadgeLayout(zoneIndex: number): ZoneBadgeLayout | null {
    const zone = this.zones()[zoneIndex];
    if (!zone || !zone.isClosed || zone.puntos.length < 3) {
      return null;
    }

    const w = this.containerWidth() || 800;
    const h = this.containerHeight() || 450;
    const ptsPx = zone.puntos.map(p => denormalizeToSvgPoint(p, w, h));
    const isHighlighted = this.selectedZoneIndexes().has(zoneIndex) || this.hoveredZoneIndex() === zoneIndex;
    return computeZoneBadgeLayout(ptsPx, w, h, isHighlighted);
  }

  getCalibrationLabel(pointIndex: number): string {
    return ['A', 'B', 'C', 'D'][pointIndex] || String(pointIndex + 1);
  }

  /** Badges de metros de las aristas de la calibración (ancho A-B / C-D, largo B-C / D-A), fuera del cuadrilátero. */
  readonly calibrationEdgeBadges = computed(() => {
    const pts = this.calibrationPoints();
    return pts.length === 4 ? [0, 1, 2, 3].map(edgeIndex => this.calibrationEdgeBadge(pts, edgeIndex)) : [];
  });

  private calibrationEdgeBadge(pts: NormalizedPoint[], edgeIndex: number): { x: number; y: number; distanceMeters: number } {
    const w = this.containerWidth();
    const h = this.containerHeight();
    const ptsSvg = pts.map(p => denormalizeToSvgPoint(p, w, h));
    const isVerticalEdge = edgeIndex === 1 || edgeIndex === 3;
    const pos = outwardEdgeBadgePosition(
      ptsSvg[edgeIndex],
      ptsSvg[(edgeIndex + 1) % 4],
      calculatePolygonCentroid(ptsSvg),
      isVerticalEdge ? 38 : 30
    );

    const distanceMeters =
      edgeIndex === 0 || edgeIndex === 2
        ? Number(this.calibrationWidthM()) > 0
          ? Number(this.calibrationWidthM())
          : SCENE_ZONE_CALIBRATION_DEFAULTS.widthM
        : Number(this.calibrationLengthM()) > 0
          ? Number(this.calibrationLengthM())
          : SCENE_ZONE_CALIBRATION_DEFAULTS.lengthM;

    return { x: pos.x, y: pos.y, distanceMeters };
  }

  /** Posición del evento en el lienzo, en píxeles del SVG y normalizada 0..1 (una sola medición del rect). */
  private getEventPoint(event: MouseEvent): { px: PointXY; norm: NormalizedPoint } | null {
    const rect = this.canvasContainer?.nativeElement?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const px = {
      x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, event.clientY - rect.top))
    };
    return { px, norm: normalizeSvgPoint(px.x, px.y, rect.width, rect.height) };
  }

  private getEventSvgCoords(event: MouseEvent): PointXY | null {
    return this.getEventPoint(event)?.px ?? null;
  }

  private getEventNormalizedCoords(event: MouseEvent): NormalizedPoint | null {
    return this.getEventPoint(event)?.norm ?? null;
  }


  // =========================================================================
  // INTERACCIÓN (un solo motor para zonas y analítica)
  // =========================================================================

  onCanvasMouseDown(event: MouseEvent): void {
    if (!this.isEditable()) {
      return;
    }
    if (event.button === 2) {
      event.preventDefault();
      this.handleRightClick(event);
      return;
    }
    if (event.button !== 0) {
      return;
    }

    this.closeContextMenu();

    if (
      this.activeDrag() !== null ||
      this.draggingGroupInfo() !== null ||
      this.draggingCalibrationBody() !== null ||
      this.justFinishedDrag
    ) {
      return;
    }

    const normPt = this.getEventNormalizedCoords(event);
    const pxPt = this.getEventSvgCoords(event);
    if (!normPt || !pxPt) return;

    // Prioridad al punto fantasma (+) sobre la única figura seleccionada antes de deseleccionar
    const edgeCandidate = this.hoverEdge();
    if (
      edgeCandidate &&
      this.activeOpenZone() === null &&
      this.selectedZoneIndexes().size === 1 &&
      this.selectedZoneIndexes().has(edgeCandidate.shapeIndex)
    ) {
      this.splitEdge(event);
      return;
    }

    // Con la calibración seleccionada, el clic vacío solo la deselecciona
    if (this.activeOpenZone() === null && this.isCalibrationSelected()) {
      this.isCalibrationSelected.set(false);
      return;
    }

    // Con figuras cerradas seleccionadas, el clic vacío solo las deselecciona
    if (this.activeOpenZone() === null && this.selectedZoneIndexes().size > 0) {
      if (!event.shiftKey && !event.ctrlKey) {
        this.selectZone(null);
      }
      return;
    }

    const open = this.activeOpenZone();
    if (open) {
      if (open.puntos.length >= 3 && this.isFreePolygonProfile()) {
        const firstPx = denormalizeToSvgPoint(open.puntos[0], this.containerWidth(), this.containerHeight());
        if (isNearFirstVertex(pxPt, firstPx, MAGNET_RADIUS_PX)) {
          this.closeOpenPolygon();
          return;
        }
      }
      if (open.puntos.length >= this.pointsLimit()) {
        return;
      }
      this.pushUndoSnapshot();
      const idx = this.zones().length - 1;
      let newPtIdx = -1;
      this.zones.update(list =>
        list.map((z, i) => {
          if (i !== idx) return z;
          const nextPts = [...z.puntos, normPt];
          newPtIdx = nextPts.length - 1;
          return { ...z, puntos: nextPts };
        })
      );
      // La línea (2 puntos) y el cuadrilátero de velocidad (4) se cierran solos al completarse
      if (this.isAnalytic() && !this.isFreePolygonProfile() && newPtIdx + 1 >= this.pointsLimit()) {
        this.zones.update(list => list.map((z, i) => (i === idx ? { ...z, isClosed: true } : z)));
        this.triggerCloseAnimation(idx);
        this.selectZone(null);
      }
      if (newPtIdx >= 0 && event.buttons === 1) {
        this.dragStartSnapshot = null;
        this.dragMoved = false;
        this.activeDrag.set({ kind: 'zone-vertex', zoneIndex: idx, pointIndex: newPtIdx });
        this.trackDragUntilRelease();
      } else {
        this.activeDrag.set(null);
      }
      this.isMagnetSnapped.set(false);
      this.emitChange();
      return;
    }

    // Iniciar una figura nueva (las zonas, sin nombre por defecto)
    if (this.zones().length < this.shapesLimit()) {
      this.pushUndoSnapshot();
      const newZone: EditableSceneZone = {
        id: this.nextZoneId(),
        originalName: null,
        nombre: '',
        tipo: this.getDefaultZoneType(),
        puntos: [normPt],
        isClosed: false
      };
      this.zones.update(list => [...list, newZone]);
      const newIdx = this.zones().length - 1;
      this.selectZone(null);
      this.hoverEdge.set(null);
      if (event.buttons === 1) {
        this.dragStartSnapshot = null;
        this.dragMoved = false;
        this.activeDrag.set({ kind: 'zone-vertex', zoneIndex: newIdx, pointIndex: 0 });
        this.trackDragUntilRelease();
      }
      this.emitChange();
    }
  }

  onCanvasDblClick(event: MouseEvent): void {
    if (!this.isEditable() || !this.isFreePolygonProfile()) return;
    const open = this.activeOpenZone();
    if (open && open.puntos.length >= 3) {
      event.preventDefault();
      event.stopPropagation();
      this.closeOpenPolygon();
    }
  }

  /** El menú contextual nativo del navegador nunca se abre sobre el lienzo. */
  onCanvasContextMenu(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
  }

  /** Clic derecho: quita el último punto de la figura en trazado. */
  private handleRightClick(event: MouseEvent): void {
    if (!this.isEditable()) return;
    const open = this.activeOpenZone();
    if (!open) return;
    event.stopPropagation();
    this.pushUndoSnapshot();
    const lastIdx = this.zones().length - 1;
    if (open.puntos.length <= 1) {
      this.zones.update(list => list.slice(0, -1));
      this.selectZone(null);
    } else {
      this.zones.update(list => list.map((z, i) => (i === lastIdx ? { ...z, puntos: z.puntos.slice(0, -1) } : z)));
    }
    this.activeDrag.set(null);
    this.isMagnetSnapped.set(false);
    this.emitChange();
  }

  private compareHitTargets(a: CanvasHitTarget, b: CanvasHitTarget): number {
    if (Math.abs(a.areaPx - b.areaPx) > 1e-3) {
      return a.areaPx - b.areaPx;
    }
    if (a.kind !== b.kind) {
      return a.kind === 'zone' ? -1 : 1;
    }
    if (a.kind === 'zone' && b.kind === 'zone') {
      return a.index - b.index;
    }
    return 0;
  }

  /** Figuras y calibración bajo un punto, de menor a mayor área. */
  getHitTargetsAtPoint(pxPt: PointXY): CanvasHitTarget[] {
    const w = this.containerWidth();
    const h = this.containerHeight();
    const hits: CanvasHitTarget[] = [];

    this.zones().forEach((zone, index) => {
      if (!zone.isClosed || zone.puntos.length < 3) return;
      const ptsPx = zone.puntos.map(p => denormalizeToSvgPoint(p, w, h));
      if (isPointInPolygon(pxPt, ptsPx)) {
        hits.push({ kind: 'zone', index, areaPx: calculatePolygonArea(ptsPx) });
      }
    });

    const calPts = this.calibrationPoints();
    if (calPts.length === 4) {
      const calPx = calPts.map(p => denormalizeToSvgPoint(p, w, h));
      if (isPointInPolygon(pxPt, calPx)) {
        hits.push({ kind: 'calibration', areaPx: calculatePolygonArea(calPx) });
      }
    }

    hits.sort((a, b) => this.compareHitTargets(a, b));
    return hits;
  }

  private resolveHitTargetsForEvent(event: MouseEvent, fallback: CanvasHitTarget): CanvasHitTarget[] {
    const pxPt = this.getEventSvgCoords(event);
    const hits = pxPt ? this.getHitTargetsAtPoint(pxPt) : [];
    const hasFallback = hits.some(
      h => h.kind === fallback.kind && (h.kind !== 'zone' || (fallback.kind === 'zone' && h.index === fallback.index))
    );
    if (!hasFallback) {
      hits.push(fallback);
      hits.sort((a, b) => this.compareHitTargets(a, b));
    }
    return hits;
  }

  private applyHitTargetSelection(target: CanvasHitTarget): void {
    if (target.kind === 'calibration') {
      this.selectCalibration();
    } else {
      this.selectZone(target.index);
    }
  }

  private isTargetSinglySelected(target: CanvasHitTarget): boolean {
    if (target.kind === 'calibration') {
      return this.isCalibrationSelected() && this.selectedZoneIndexes().size === 0;
    }
    return (
      !this.isCalibrationSelected() &&
      this.selectedZoneIndexes().size === 1 &&
      this.selectedZoneIndexes().has(target.index)
    );
  }

  private zoneAreaPx(zone: EditableSceneZone): number {
    const w = this.containerWidth();
    const h = this.containerHeight();
    return calculatePolygonArea(zone.puntos.map(p => denormalizeToSvgPoint(p, w, h)));
  }

  private calibrationAreaPx(): number {
    const w = this.containerWidth();
    const h = this.containerHeight();
    return calculatePolygonArea(this.calibrationPoints().map(p => denormalizeToSvgPoint(p, w, h)));
  }

  onZoneContextMenu(zoneIndex: number, event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (!this.isEditable() || this.activeOpenZone() !== null) return;
    const zone = this.zones()[zoneIndex];
    if (!zone || !zone.isClosed) return;
    this.openContextMenuAtPoint(event, { kind: 'zone', index: zoneIndex, areaPx: this.zoneAreaPx(zone) });
  }

  onCalibrationContextMenu(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (this.currentMode() === 'view' || this.activeOpenZone() !== null || this.calibrationPoints().length !== 4) {
      return;
    }
    this.openContextMenuAtPoint(event, { kind: 'calibration', areaPx: this.calibrationAreaPx() });
  }

  /** Nombre de una figura en el menú contextual: el de la zona, o «Área N» / «Línea N» en la analítica. */
  private figureLabel(index: number, zone: EditableSceneZone | undefined): string {
    if (this.isAnalytic()) {
      return `${this.isLine() ? 'Línea' : 'Área'} ${index + 1}`;
    }
    return zone?.nombre?.trim() || 'Sin nombre';
  }

  /** Menú contextual con las figuras superpuestas bajo el cursor (para elegir) y la acción de borrar. */
  private openContextMenuAtPoint(event: MouseEvent, fallback: CanvasHitTarget): void {
    if (!this.canvasContainer?.nativeElement) return;
    const hits = this.resolveHitTargetsForEvent(event, fallback);

    // Preservar la selección si alguno de los objetivos bajo el cursor ya está seleccionado
    const calAlreadySelected = this.isCalibrationSelected() && hits.some(h => h.kind === 'calibration');
    const selectedZoneInHits = hits.find(
      (h): h is Extract<CanvasHitTarget, { kind: 'zone' }> => h.kind === 'zone' && this.selectedZoneIndexes().has(h.index)
    );
    if (!calAlreadySelected && !selectedZoneInHits) {
      this.applyHitTargetSelection(hits[0]);
    }

    const allZones = this.zones();
    const selectedSet = this.selectedZoneIndexes();
    const calSelected = this.isCalibrationSelected();

    const candidates: ContextMenuCandidate[] = hits.map(h => {
      if (h.kind === 'calibration') {
        return { kind: 'calibration', label: 'Calibración de suelo', color: CALIBRATION_COLOR, isSelected: calSelected };
      }
      const z = allZones[h.index];
      return {
        kind: 'zone',
        zoneIndex: h.index,
        label: this.figureLabel(h.index, z),
        color: this.getFigureColor(h.index, z),
        isSelected: selectedSet.has(h.index)
      };
    });

    const rect = this.canvasContainer.nativeElement.getBoundingClientRect();
    const rawX = Math.round(event.clientX - rect.left);
    const rawY = Math.round(event.clientY - rect.top);
    const estHeight =
      candidates.length >= 2
        ? CONTEXT_MENU_LIST_BASE_PX + candidates.length * CONTEXT_MENU_ITEM_HEIGHT_PX
        : CONTEXT_MENU_SINGLE_HEIGHT_PX;
    const m = CONTEXT_MENU_MARGIN_PX;
    const x = Math.max(m, Math.min(rawX, Math.max(m, Math.round(rect.width) - CONTEXT_MENU_WIDTH_PX)));
    const y = Math.max(m, Math.min(rawY, Math.max(m, Math.round(rect.height) - estHeight)));

    if (calSelected) {
      this.contextMenuState.set({ kind: 'calibration', x, y, candidates });
      return;
    }

    const activeZoneHit = selectedZoneInHits
      ? selectedZoneInHits.index
      : hits.find((h): h is Extract<CanvasHitTarget, { kind: 'zone' }> => h.kind === 'zone')?.index;

    if (activeZoneHit !== undefined) {
      this.contextMenuState.set({ kind: 'zone', zoneIndex: activeZoneHit, x, y, candidates });
    } else {
      this.contextMenuState.set({ kind: 'calibration', x, y, candidates });
    }
  }

  selectContextMenuCandidate(candidate: ContextMenuCandidate): void {
    if (candidate.kind === 'calibration') {
      this.selectCalibration();
    } else if (candidate.zoneIndex !== undefined) {
      this.selectZone(candidate.zoneIndex);
    }
    this.closeContextMenu();
  }

  closeOpenPolygon(recordUndo: boolean = true): void {
    const open = this.activeOpenZone();
    if (!open || open.puntos.length < 3) return;
    const idx = this.zones().length - 1;
    const closedId = open.id;
    if (recordUndo) {
      this.pushUndoSnapshot();
    }
    this.zones.update(list => list.map((z, i) => (i === idx ? { ...z, isClosed: true } : z)));
    this.isMagnetSnapped.set(false);
    this.triggerCloseAnimation(idx);
    this.lastClosedZoneId.set(closedId);
    this.selectZone(null);
    this.emitChange();
  }

  /** En la vista de solo lectura, el clic selecciona la zona (y alterna entre las superpuestas). */
  onZonePolygonClick(zoneIndex: number, event: MouseEvent): void {
    if (this.currentMode() !== 'view') return;
    event.stopPropagation();

    const zone = this.zones()[zoneIndex];
    if (!zone) return;
    const zoneHits = this.resolveHitTargetsForEvent(event, {
      kind: 'zone',
      index: zoneIndex,
      areaPx: this.zoneAreaPx(zone)
    }).filter((t): t is Extract<CanvasHitTarget, { kind: 'zone' }> => t.kind === 'zone');

    if (zoneHits.length >= 2) {
      const activeIdx = zoneHits.findIndex(t => this.selectedZoneIndexes().has(t.index));
      const next = activeIdx >= 0 ? zoneHits[(activeIdx + 1) % zoneHits.length] : zoneHits[0];
      this.selectZone(next.index);
      return;
    }

    this.selectZone(zoneIndex);
  }

  startDragZoneBody(zoneIndex: number, event: MouseEvent): void {
    if (!this.isEditable()) return;
    this.closeContextMenu();

    // Mientras se traza una figura nueva, el clic va al trazado activo
    if (this.activeOpenZone() !== null) {
      this.onCanvasMouseDown(event);
      return;
    }

    event.stopPropagation();

    if (event.button === 2) {
      this.onZoneContextMenu(zoneIndex, event);
      return;
    }
    if (event.button !== 0) return;

    // El botón (+) de división de arista tiene prioridad solo si es de la única figura seleccionada
    const edgeCandidate = this.hoverEdge();
    if (
      edgeCandidate &&
      this.selectedZoneIndexes().size === 1 &&
      this.selectedZoneIndexes().has(edgeCandidate.shapeIndex)
    ) {
      this.splitEdge(event);
      return;
    }

    const zone = this.zones()[zoneIndex];
    if (!zone || !zone.isClosed) return;
    this.handleSelectableSurfaceMouseDown(event, { kind: 'zone', index: zoneIndex, areaPx: this.zoneAreaPx(zone) });
  }

  private startBodyDragForTarget(target: CanvasHitTarget, normPt: NormalizedPoint, pxPt: PointXY | null): void {
    this.dragStartSnapshot = this.captureSnapshot();
    this.dragMoved = false;
    this.justFinishedDrag = false;
    this.dragStartPx = pxPt;

    if (target.kind === 'calibration') {
      this.draggingGroupInfo.set(null);
      this.draggingCalibrationBody.set({
        startMouseNorm: normPt,
        initialPoints: this.calibrationPoints().map(p => ({ x: p.x, y: p.y }))
      });
      this.trackDragUntilRelease();
      return;
    }

    this.draggingCalibrationBody.set(null);
    const selectedIndexes = Array.from(this.selectedZoneIndexes());
    const initialZonesPoints = new Map<number, NormalizedPoint[]>();
    const allZones = this.zones();
    for (const idx of selectedIndexes) {
      if (allZones[idx] && allZones[idx].isClosed) {
        initialZonesPoints.set(idx, allZones[idx].puntos.map(p => ({ x: p.x, y: p.y })));
      }
    }
    this.draggingGroupInfo.set({ zoneIndexes: selectedIndexes, startMouseNorm: normPt, initialZonesPoints });
    this.trackDragUntilRelease();
  }

  /**
   * Pulsar una superficie (figura o calibración): con varias superpuestas, el primer clic elige la más pequeña y los
   * siguientes alternan entre ellas al soltar sin mover; si se mueve ≥ 3px, arrastra la seleccionada.
   */
  private handleSelectableSurfaceMouseDown(event: MouseEvent, fallbackTarget: CanvasHitTarget): void {
    const hits = this.resolveHitTargetsForEvent(event, fallbackTarget);

    const normPt = this.getEventNormalizedCoords(event);
    const pxPt = this.getEventSvgCoords(event);
    if (!normPt) return;

    if (event.shiftKey || event.ctrlKey) {
      const zoneHits = hits.filter((h): h is Extract<CanvasHitTarget, { kind: 'zone' }> => h.kind === 'zone');
      if (zoneHits.length === 0) return;
      this.pendingCycleTarget = null;
      this.isCalibrationSelected.set(false);
      this.toggleZoneSelection(zoneHits[0].index, event);
      if (this.selectedZoneIndexes().size > 0) {
        this.startBodyDragForTarget(zoneHits[0], normPt, pxPt);
      }
      return;
    }

    if (hits.length === 1) {
      this.pendingCycleTarget = null;
      const single = hits[0];
      if (single.kind === 'calibration') {
        this.selectCalibration();
      } else {
        this.isCalibrationSelected.set(false);
        if (!this.selectedZoneIndexes().has(single.index)) {
          this.selectZone(single.index);
        }
      }
      this.startBodyDragForTarget(single, normPt, pxPt);
      return;
    }

    // Varias figuras seleccionadas y una de ellas bajo el cursor: arrastrar el grupo
    if (!this.isCalibrationSelected() && this.selectedZoneIndexes().size > 1) {
      const groupHit = hits.find(h => h.kind === 'zone' && this.selectedZoneIndexes().has(h.index));
      if (groupHit) {
        this.pendingCycleTarget = hits[0];
        this.startBodyDragForTarget(groupHit, normPt, pxPt);
        return;
      }
    }

    const activeIdx = hits.findIndex(h => this.isTargetSinglySelected(h));
    if (activeIdx === -1) {
      this.applyHitTargetSelection(hits[0]);
      this.pendingCycleTarget = null;
      this.startBodyDragForTarget(hits[0], normPt, pxPt);
      return;
    }

    const activeTarget = hits[activeIdx];
    this.pendingCycleTarget = hits[(activeIdx + 1) % hits.length];
    this.startBodyDragForTarget(activeTarget, normPt, pxPt);
  }

  startDragZoneVertex(zoneIndex: number, pointIndex: number, event: MouseEvent): void {
    if (!this.isEditable()) return;
    this.closeContextMenu();

    const open = this.activeOpenZone();
    if (open && zoneIndex !== this.zones().length - 1) {
      this.onCanvasMouseDown(event);
      return;
    }

    event.stopPropagation();
    if (event.button === 2) {
      event.preventDefault();
      return;
    }
    if (event.button !== 0) return;
    event.preventDefault();

    if (
      open &&
      zoneIndex === this.zones().length - 1 &&
      pointIndex === 0 &&
      open.puntos.length >= 3 &&
      this.isFreePolygonProfile()
    ) {
      this.closeOpenPolygon();
      return;
    }

    this.pendingCycleTarget = null;
    this.dragStartSnapshot = this.captureSnapshot();
    this.dragMoved = false;
    this.dragStartPx = this.getEventSvgCoords(event);
    this.justFinishedDrag = false;
    this.activeDrag.set({ kind: 'zone-vertex', zoneIndex, pointIndex });
    this.trackDragUntilRelease();
  }

  startDragCalibrationVertex(pointIndex: number, event: MouseEvent): void {
    if (this.currentMode() === 'view' || this.activeOpenZone() !== null || event.button !== 0) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    this.closeContextMenu();
    this.pendingCycleTarget = null;
    this.selectedZoneIndexes.set(new Set());
    this.hoverEdge.set(null);
    this.isCalibrationSelected.set(true);
    this.dragStartSnapshot = this.captureSnapshot();
    this.dragMoved = false;
    this.dragStartPx = this.getEventSvgCoords(event);
    this.justFinishedDrag = false;
    this.activeDrag.set({ kind: 'cal-vertex', pointIndex });
    this.trackDragUntilRelease();
  }

  startDragCalibrationBody(event: MouseEvent): void {
    if (this.currentMode() === 'view' || this.activeOpenZone() !== null || this.calibrationPoints().length !== 4) {
      return;
    }
    this.closeContextMenu();
    event.stopPropagation();

    if (event.button === 2) {
      this.onCalibrationContextMenu(event);
      return;
    }
    if (event.button !== 0) return;

    this.handleSelectableSurfaceMouseDown(event, { kind: 'calibration', areaPx: this.calibrationAreaPx() });
  }

  deleteCalibrationPoint(pointIndex: number, event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
    if (this.currentMode() === 'view' || this.activeOpenZone() !== null) return;
    if (pointIndex < 0 || pointIndex >= this.calibrationPoints().length) return;
    this.removeCalibration();
  }

  splitEdge(event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
    const info = this.hoverEdge();
    if (!info || !this.isEditable()) return;
    const targetZone = this.zones()[info.shapeIndex];
    if (!targetZone || !targetZone.isClosed || targetZone.puntos.length >= this.pointsLimit()) {
      return;
    }

    const newPointIdx = info.edgeIndex + 1;
    this.pushUndoSnapshot();
    this.zones.update(list =>
      list.map((z, i) => {
        if (i !== info.shapeIndex) return z;
        const nextPts = [...z.puntos];
        nextPts.splice(newPointIdx, 0, info.splitPointNorm);
        return { ...z, puntos: nextPts };
      })
    );
    this.hoverEdge.set(null);
    this.dragStartSnapshot = null;
    this.dragMoved = false;
    this.activeDrag.set({ kind: 'zone-vertex', zoneIndex: info.shapeIndex, pointIndex: newPointIdx });
    this.trackDragUntilRelease();
    this.emitChange();
  }

  /** El ratón sale del lienzo: se limpia el hover (el formulario de zonas resalta luego con `setHoveredZone`). */
  onPointerLeave(): void {
    this.isCursorNearHelpBar.set(false);
    this.hoverEdge.set(null);
    this.currentMouseNorm.set(null);
    this.hoveredOverlapCount.set(0);
    this.hoveredZoneIndex.set(null);
    this.isCalibrationHovered.set(false);
    if (!this.isAnyDragActive()) {
      this.isMagnetSnapped.set(false);
    }
  }

  /** Cierra el menú contextual al pulsar fuera de él. */
  @HostListener('document:mousedown', ['$event'])
  onDocumentMouseDown(event: MouseEvent): void {
    if (!this.contextMenuState()) return;
    const target = event.target as HTMLElement | null;
    if (!target?.closest?.('.canvas-context-menu')) {
      this.closeContextMenu();
    }
  }

  /** Arrastre en curso (vértice, figuras o calibración); se sigue en `window` hasta soltar. */
  private onDragMove(event: MouseEvent): void {
    const point = this.getEventPoint(event);
    if (!point) return;
    const { px: pxPt, norm: normPt } = point;

    const drag = this.activeDrag();
    if (drag) {
      this.dragMoved = true;
      if (drag.kind === 'zone-vertex' && drag.zoneIndex !== undefined && drag.pointIndex !== undefined) {
        const zIdx = drag.zoneIndex;
        const pIdx = drag.pointIndex;
        const targetZone = this.zones()[zIdx];

        // Imán al primer vértice del polígono en trazado
        let finalNorm = normPt;
        if (
          targetZone &&
          !targetZone.isClosed &&
          targetZone.puntos.length >= 3 &&
          pIdx > 0 &&
          this.isFreePolygonProfile()
        ) {
          const firstPx = denormalizeToSvgPoint(targetZone.puntos[0], this.containerWidth(), this.containerHeight());
          if (isNearFirstVertex(pxPt, firstPx, MAGNET_RADIUS_PX)) {
            finalNorm = { x: targetZone.puntos[0].x, y: targetZone.puntos[0].y };
            this.isMagnetSnapped.set(true);
          } else {
            this.isMagnetSnapped.set(false);
          }
        } else {
          this.isMagnetSnapped.set(false);
        }

        this.zones.update(list =>
          list.map((z, i) =>
            i === zIdx ? { ...z, puntos: z.puntos.map((pt, j) => (j === pIdx ? finalNorm : pt)) } : z
          )
        );
      } else if (drag.kind === 'cal-vertex' && drag.pointIndex !== undefined) {
        const pIdx = drag.pointIndex;
        this.calibrationPoints.update(pts => pts.map((pt, i) => (i === pIdx ? normPt : pt)));
      }
      return;
    }

    // Arrastre de figuras o de la calibración: se mueven rígidas (sin deformarse en los bordes) tras superar 3px
    const dragGroup = this.draggingGroupInfo();
    if (dragGroup) {
      if (!this.dragMoved && this.dragStartPx && distanceBetweenPoints(pxPt, this.dragStartPx) < DRAG_START_THRESHOLD_PX) {
        return;
      }
      this.dragMoved = true;
      this.pendingCycleTarget = null;
      const dx = normPt.x - dragGroup.startMouseNorm.x;
      const dy = normPt.y - dragGroup.startMouseNorm.y;
      this.zones.update(list =>
        list.map((z, i) => {
          const initialPts = dragGroup.initialZonesPoints.get(i);
          return initialPts ? { ...z, puntos: translatePolygonNormalized(initialPts, dx, dy) } : z;
        })
      );
      return;
    }

    const dragCal = this.draggingCalibrationBody();
    if (dragCal) {
      if (!this.dragMoved && this.dragStartPx && distanceBetweenPoints(pxPt, this.dragStartPx) < DRAG_START_THRESHOLD_PX) {
        return;
      }
      this.dragMoved = true;
      this.pendingCycleTarget = null;
      const dx = normPt.x - dragCal.startMouseNorm.x;
      const dy = normPt.y - dragCal.startMouseNorm.y;
      this.calibrationPoints.set(translatePolygonNormalized(dragCal.initialPoints, dx, dy));
    }
  }

  /** Hover sobre el lienzo sin arrastre: imán del trazado, arista partible (+) y figuras superpuestas. */
  onPointerMove(event: MouseEvent): void {
    if (!this.isEditable() || this.isAnyDragActive()) return;
    this.checkHelpBarProximity(event.clientX, event.clientY);
    const point = this.getEventPoint(event);
    if (!point) return;
    const { px: pxPt, norm: normPt } = point;

    this.currentMouseNorm.set(normPt);

    const open = this.activeOpenZone();
    if (open) {
      this.hoveredOverlapCount.set(0);
      if (open.puntos.length >= 3 && this.isFreePolygonProfile()) {
        const firstPx = denormalizeToSvgPoint(open.puntos[0], this.containerWidth(), this.containerHeight());
        this.isMagnetSnapped.set(isNearFirstVertex(pxPt, firstPx, MAGNET_RADIUS_PX));
      } else {
        this.isMagnetSnapped.set(false);
      }
      this.hoverEdge.set(null);
      return;
    }

    if (this.contextMenuState() !== null) {
      if (this.hoverEdge() !== null) this.hoverEdge.set(null);
      this.hoveredOverlapCount.set(0);
      return;
    }

    const canEdit = this.isEditable();
    this.hoveredOverlapCount.set(canEdit ? this.getHitTargetsAtPoint(pxPt).length : 0);

    const selectedSet = this.selectedZoneIndexes();
    if (!canEdit || !this.isFreePolygonProfile() || selectedSet.size !== 1) {
      if (this.hoverEdge() !== null) this.hoverEdge.set(null);
      return;
    }

    // (+) solo con 1 figura seleccionada, lado ≥ 52px, despeje de vértices ≥ 18px y de otras aristas ≥ 22px
    const w = this.containerWidth();
    const h = this.containerHeight();
    const maxPts = this.pointsLimit();
    const candidatePolygonsPx = this.zones().map((z, zIdx) => {
      if (!z.isClosed || z.puntos.length < 3 || z.puntos.length >= maxPts || !selectedSet.has(zIdx)) {
        return [];
      }
      return z.puntos.map(p => denormalizeToSvgPoint(p, w, h));
    });

    const nearest = findNearestPolygonEdge(pxPt, candidatePolygonsPx, SPLIT_EDGE_HOVER_PX);
    if (!nearest) {
      this.hoverEdge.set(null);
      return;
    }
    const polyPts = candidatePolygonsPx[nearest.shapeIndex];
    const a = polyPts[nearest.edgeIndex];
    const b = polyPts[(nearest.edgeIndex + 1) % polyPts.length];
    const edgeLen = a && b ? distanceBetweenPoints(a, b) : 0;
    const farFromVertices =
      a &&
      b &&
      distanceBetweenPoints(nearest.splitPointPx, a) >= SPLIT_EDGE_VERTEX_CLEARANCE_PX &&
      distanceBetweenPoints(nearest.splitPointPx, b) >= SPLIT_EDGE_VERTEX_CLEARANCE_PX;
    const clearOfOtherEdges = distanceToOtherPolygonEdges(nearest.splitPointPx, polyPts, nearest.edgeIndex) >=
      SPLIT_EDGE_OTHER_EDGES_CLEARANCE_PX;

    this.hoverEdge.set(
      edgeLen >= SPLIT_EDGE_MIN_LENGTH_PX && farFromVertices && clearOfOtherEdges
        ? {
            shapeIndex: nearest.shapeIndex,
            edgeIndex: nearest.edgeIndex,
            splitPointNorm: normalizeSvgPoint(nearest.splitPointPx.x, nearest.splitPointPx.y, w, h)
          }
        : null
    );
  }

  /** Durante un arrastre el ratón se sigue en `window` (puede salir del lienzo) y solo hasta soltar. */
  private trackDragUntilRelease(): void {
    this.dragTracking?.unsubscribe();
    const tracking = fromEvent<MouseEvent>(window, 'mousemove').subscribe(event => this.onDragMove(event));
    tracking.add(
      fromEvent(window, 'mouseup')
        .pipe(take(1))
        .subscribe(() => {
          tracking.unsubscribe();
          this.endDrag();
        })
    );
    this.dragTracking = tracking;
  }

  private endDrag(): void {
    const drag = this.activeDrag();
    const dragGroup = this.draggingGroupInfo();
    const dragCal = this.draggingCalibrationBody();
    if (!drag && !dragGroup && !dragCal) return;

    let didMove = this.dragMoved;

    // Soltar el último vértice sobre el primero cierra el polígono
    if (
      drag &&
      drag.kind === 'zone-vertex' &&
      drag.zoneIndex !== undefined &&
      drag.pointIndex !== undefined &&
      this.isFreePolygonProfile()
    ) {
      const zone = this.zones()[drag.zoneIndex];
      if (zone && !zone.isClosed && zone.puntos.length >= 3) {
        const w = this.containerWidth();
        const h = this.containerHeight();
        const firstPx = denormalizeToSvgPoint(zone.puntos[0], w, h);
        const curPt = zone.puntos[drag.pointIndex];
        const curPx = curPt ? denormalizeToSvgPoint(curPt, w, h) : null;

        if (this.isMagnetSnapped() || (curPx && isNearFirstVertex(curPx, firstPx, MAGNET_RADIUS_PX))) {
          const zIdx = drag.zoneIndex;
          const pIdx = drag.pointIndex;
          const closedId = zone.id;
          this.zones.update(list =>
            list.map((z, i) => {
              if (i !== zIdx) return z;
              const nextPts = [...z.puntos];
              if (pIdx === nextPts.length - 1 && nextPts.length > 3) {
                nextPts.pop();
              }
              return { ...z, isClosed: true, puntos: nextPts };
            })
          );
          this.triggerCloseAnimation(zIdx);
          this.lastClosedZoneId.set(closedId);
          this.selectZone(null);
          didMove = true;
        }
      }
    }

    // Un arrastre real se registra en el historial con el estado previo a empezar
    if (didMove && this.dragStartSnapshot) {
      this.pushUndoSnapshot(this.dragStartSnapshot);
    }

    const cycleTarget = this.pendingCycleTarget;
    this.pendingCycleTarget = null;
    this.dragStartSnapshot = null;
    this.dragMoved = false;
    this.dragStartPx = null;
    this.activeDrag.set(null);
    this.draggingGroupInfo.set(null);
    this.draggingCalibrationBody.set(null);
    this.isMagnetSnapped.set(false);

    if (!didMove && cycleTarget !== null) {
      this.applyHitTargetSelection(cycleTarget);
      return;
    }

    if (didMove) {
      this.justFinishedDrag = true;
      if (this.dragCooldownTimer !== null) {
        clearTimeout(this.dragCooldownTimer);
      }
      this.dragCooldownTimer = setTimeout(() => {
        this.justFinishedDrag = false;
        this.dragCooldownTimer = null;
      }, DRAG_COOLDOWN_MS);
      this.emitChange();
    }
  }

  /** Resuelve la prioridad de Escape dentro del lienzo antes de cerrar el drawer padre. */
  handleEscapeAction(): boolean {
    if (this.contextMenuState() !== null) {
      this.closeContextMenu();
      return true;
    }
    if (this.activeOpenZone() !== null) {
      this.cancelOpenZone();
      return true;
    }
    if (this.isCalibrationSelected()) {
      this.isCalibrationSelected.set(false);
      return true;
    }
    if (this.selectedZoneIndexes().size > 0) {
      this.selectZone(null);
      return true;
    }
    return false;
  }

  @HostListener('window:keydown', ['$event'])
  onWindowKeyDown(event: KeyboardEvent): void {
    if (!this.isEditable()) return;
    // Sin atajos mientras se escribe en un formulario
    const target = event.target as HTMLElement | null;
    const tag = target?.tagName?.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
      return;
    }

    const key = event.key.toLowerCase();

    if (key === 'delete' || key === 'del') {
      if (this.isCalibrationSelected() && this.calibrationPoints().length > 0) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        this.removeCalibration();
        return;
      }
      if (this.selectedZoneIndexes().size > 0) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        this.deleteSelectedZones();
        return;
      }
    }

    if ((event.ctrlKey || event.metaKey) && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) {
        this.redo();
      } else {
        this.undo();
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && key === 'y') {
      event.preventDefault();
      this.redo();
      return;
    }

    if (key === 'escape' && this.handleEscapeAction()) {
      event.stopPropagation();
    }
  }

  buildSceneZoneMap(): SceneZoneMap | null {
    return toSceneZoneMap(this.zones(), this.calibrationDraft());
  }

  /** Marca los errores en el lienzo y en el formulario y selecciona la primera zona con error. */
  private validateBeforeSave(): boolean {
    const { zoneErrors, calibrationError } = validateSceneZones(this.zones(), this.calibrationDraft());
    this.localValidationErrors.set(zoneErrors);
    this.localCalibrationError.set(calibrationError);
    const firstInvalid = Object.keys(zoneErrors)[0];
    if (firstInvalid !== undefined) {
      this.selectZone(Number(firstInvalid));
    }
    return firstInvalid === undefined && !calibrationError;
  }

  private calibrationDraft(): SceneZoneCalibrationDraft {
    return {
      puntos: this.calibrationPoints(),
      anchoM: Number(this.calibrationWidthM()),
      largoM: Number(this.calibrationLengthM())
    };
  }

  /** Valida y emite el mapa de zonas con los renombres (nombre guardado → nombre nuevo). */
  requestSave(): void {
    if (!this.validateBeforeSave()) {
      return;
    }

    const sceneZones = this.buildSceneZoneMap();
    const renames: SceneZoneRename[] = [];
    if (sceneZones) {
      for (const z of this.zones()) {
        const orig = (z.originalName || '').trim();
        const curr = (z.nombre || '').trim();
        if (orig && curr && orig !== curr) {
          renames.push({ anterior: orig, nuevo: curr });
        }
      }
    }

    this.saveRequested.emit({ sceneZones, renames });
  }
}
