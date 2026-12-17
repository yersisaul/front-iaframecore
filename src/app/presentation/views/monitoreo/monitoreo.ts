import { Component, OnInit, OnDestroy, AfterViewInit, inject, signal, computed, effect, HostListener, ChangeDetectorRef, afterRenderEffect, untracked, ViewChild, ElementRef } from '@angular/core';
import { getAnalyticEventColor, getAnalyticEventLabel } from '../../../core/utils/analytic-display.util';
import { LoggerService } from '../../../core/services/logger.service';
import { CommonModule } from '@angular/common';
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { debounceTime, distinctUntilChanged, finalize } from 'rxjs/operators';

import { CameraService } from '../../../core/services/camera.service';
import { CameraDetailDrawerService } from '../../../core/services/camera-detail-drawer.service';
import { HostService } from '../../../core/services/host.service';
import { AnalyticService } from '../../../core/services/analytic.service';
import { EventService } from '../../../core/services/event.service';
import { SidebarService } from '../../../core/services/sidebar.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { WebsocketService } from '../../../core/services/websocket.service';
import { IEventRepository } from '../../../core/domain/repositories/event.repository';

import {
  Camera,
  CameraVisualizationKey,
  PtzPreset,
  buildCameraVisualizationPatch,
  resolveCameraVisualization
} from '../../../core/domain/entities/camera.models';
import { PtzResultBody, createPtzRequestId } from '../../../core/domain/entities/ptz.models';
import { Host } from '../../../core/domain/entities/host.models';
import { EventRecord, isExcludedEventAnalytic } from '../../../core/domain/entities/event.models';
import { parseUtcDate } from '../../../core/utils/date-utils';
import { getCameraEffectiveStatus, getCameraStatusCssClass, getCameraStatusFilterLabel } from '../../../core/utils/camera-status.utils';
import { EventDetailModalComponent } from '../../shared/event-detail-modal/event-detail-modal.component';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';
import { SearchInputComponent } from '../../shared/search-input/search-input.component';
import { CameraGridCanvasComponent } from '../../shared/camera-grid-canvas/camera-grid-canvas.component';
import { CameraSelectionModalComponent } from '../../shared/camera-selection-modal/camera-selection-modal.component';
import { MonitoringTimelineComponent } from '../../shared/monitoring-timeline/monitoring-timeline.component';
import { MonitoringEventsSidebarComponent } from '../../shared/monitoring-events-sidebar/monitoring-events-sidebar.component';
import { MediaUrlPipe } from '../../shared/pipes/media-url.pipe';

import { MAX_MONITORING_CAMERAS, MonitoringStateService, GridSlot, CanvasStateSnapshot } from '../../../core/services/monitoring-state.service';
import { MonitoringStreamService } from '../../../core/services/monitoring-stream.service';
import {
  DEFAULT_PTZ_POPOVER_HEIGHT_PX,
  DEFAULT_PTZ_POPOVER_WIDTH_PX,
  PtzControlKey,
  PtzPopoverFeedback,
  computeCursorAnchoredPosition,
  createPtzKeyboardController,
  mapKeyboardEventToPtzKey
} from './helpers/monitoreo-ptz.util';
import {
  ExpanderDimensions,
  computeBadgeCompensatedScale,
  computeCanvasLodMode,
  computeDockCompensatedScale,
  computeEmptySlotCompensatedScale,
  computeExpanderDimensions,
  computeFitCanvasTransform,
  computeMinimapSlotRect,
  computeMinimapViewportRect,
  computeMinimapWorldBounds,
  computeTimeCompensatedScale,
  computeUiCompensatedScale,
  constrainCanvasPan
} from './helpers/monitoreo-canvas.util';
import {
  buildSimulatedAiBoundingBoxes,
  computeTimelineDayBounds,
  computeTimelineRange,
  filterMonitoringEvents,
  findPlaybackSnapshotForCamera
} from './helpers/monitoreo-timeline.util';
export type { GridSlot, CanvasStateSnapshot };

@Component({
  selector: 'app-monitoreo',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, EventDetailModalComponent, PageHeaderComponent, SearchInputComponent, CameraGridCanvasComponent, CameraSelectionModalComponent, MonitoringTimelineComponent, MonitoringEventsSidebarComponent, MediaUrlPipe],
  templateUrl: './monitoreo.html',
  styleUrl: './monitoreo.css'
})
export class Monitoreo implements OnInit, OnDestroy, AfterViewInit {
  readonly getAnalyticColor = getAnalyticEventColor;
  readonly getAnalyticLabel = getAnalyticEventLabel;
  private readonly logger = inject(LoggerService);
  public monitoringStateService = inject(MonitoringStateService);
  public streamService = inject(MonitoringStreamService);
  private cameraService = inject(CameraService);
  private cameraDrawer = inject(CameraDetailDrawerService);
  private hostService = inject(HostService);
  public analyticService = inject(AnalyticService);
  private eventService = inject(EventService);
  private sidebarService = inject(SidebarService);
  private websocketService = inject(WebsocketService);
  private eventRepository = inject(IEventRepository);
  public permissionsService = inject(PermissionsService);
  private cdr = inject(ChangeDetectorRef);

  readonly canEditCameraVisualization = computed(() => this.permissionsService.hasPermission('Cámaras', 'editar'));
  readonly pendingVisualizationCameraIds = signal<ReadonlySet<string>>(new Set());

  // Panel de detalle de cámara: es el panel global del layout (CameraDetailDrawerService)
  readonly showCameraConfigDrawer = this.cameraDrawer.isOpen;

  openCameraConfig(camera: Camera, event?: MouseEvent): void {
    if (event) event.stopPropagation();
    this.cameraDrawer.open(camera, camera.hostFingerprint || null);
  }

  // WebRTC Live Video Connections & States vinculados al servicio singleton
  private get activeWebRtcConnections() { return this.monitoringStateService.activeWebRtcConnections; }
  private get activeGridCamerasMap() { return this.monitoringStateService.activeGridCamerasMap; }
  readonly webRtcStates = this.monitoringStateService.webRtcStates;
  readonly webRtcErrors = this.monitoringStateService.webRtcErrors;
  readonly webRtcDebugInfo = this.monitoringStateService.webRtcDebugInfo;

  // Layout Grid States (Coordinate slots) - Persistentes en MonitoringStateService
  readonly rows = this.monitoringStateService.rows;
  readonly cols = this.monitoringStateService.cols;
  readonly gridSlots = this.monitoringStateService.gridSlots;

  readonly targetAddCol = signal<number | null>(null);
  readonly targetAddRow = signal<number | null>(null);
  readonly modalTriggerMode = signal<'general' | 'add-row' | 'add-column' | 'slot'>('general');

  // Custom Drag & Resize Signals
  readonly draggingSlotId = signal<string | null>(null);
  readonly isGroupDragging = signal<boolean>(false);
  readonly draggingDropTargets = signal<{ col: number; row: number; spanX: number; spanY: number; isValid: boolean; isSwap?: boolean }[]>([]);
  readonly resizingSlotId = signal<string | null>(null);
  readonly swapPulseSlotId = signal<string | null>(null);
  readonly activeHoveredExpander = signal<'column' | 'row' | 'both' | null>(null);

  // Canvas Mode, Panning and Zooming Signals for Grid > 4x4
  readonly canvasPanX = this.monitoringStateService.canvasPanX;
  readonly canvasPanY = this.monitoringStateService.canvasPanY;
  readonly canvasZoom = this.monitoringStateService.canvasZoom;
  readonly showMinimap = signal<boolean>(false);
  readonly isCanvasPinned = this.monitoringStateService.isCanvasPinned;
  readonly isCanvasActive = signal<boolean>(true);
  readonly isCanvasAnimating = signal<boolean>(false);
  private canvasAnimationTimeout: any = null;
  private marqueeZoomRaf: number | null = null;
  readonly isCanvasMode = computed(() => this.gridSlots().some(s => s.camera !== null));
  private readonly slotCameraSignature = computed(() =>
    this.gridSlots()
      .filter(s => s.camera !== null)
      .map(s => `${s.id}:${s.camera!.id}`)
      .sort()
      .join('|')
  );

  readonly uiCompensatedScale = computed<number>(() =>
    computeUiCompensatedScale(this.isCanvasMode(), this.canvasZoom())
  );

  readonly dockCompensatedScale = computed<number>(() =>
    computeDockCompensatedScale(this.isCanvasMode(), this.uiCompensatedScale())
  );

  readonly badgeCompensatedScale = computed<number>(() =>
    computeBadgeCompensatedScale(this.isCanvasMode(), this.uiCompensatedScale())
  );

  readonly timeCompensatedScale = computed<number>(() =>
    computeTimeCompensatedScale(this.isCanvasMode(), this.uiCompensatedScale())
  );

  readonly emptySlotCompensatedScale = computed<number>(() =>
    computeEmptySlotCompensatedScale(this.isCanvasMode(), this.uiCompensatedScale())
  );

  readonly canvasLodMode = computed<'compact' | 'normal' | 'detailed'>(() =>
    computeCanvasLodMode(this.isCanvasMode(), this.canvasZoom())
  );

  readonly isRightPanelCollapsed = signal<boolean>(false);
  private canvasActivityTimer: any = null;

  // Zen Mode & Canvas Dropup Menu Signals
  readonly isZenMode = signal<boolean>(false);
  readonly isZenHintVisible = signal<boolean>(false);
  readonly showCanvasMenuDropdown = signal<boolean>(false);
  private zenHintTimeout: any = null;

  // Off-screen Viewport Throttling Signal & Observer
  readonly offscreenSlotIds = signal<Set<string>>(new Set());
  private offscreenObserver: IntersectionObserver | null = null;
  private readonly onVisibilityChange = (): void => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    if (this.monitoringStateService.isMonitoringPaused()) return;
    this.reconcileOffscreenSlots();
    this.monitoringStateService.onDocumentVisible();
  };

  // Box Selection (Recuadro de Selección por Clic + Arrastre) Signals & Sync State
  readonly isSyncMode = this.monitoringStateService.isSyncMode;
  readonly isBoxSelecting = signal<boolean>(false);
  readonly selectionBox = signal<{ x: number; y: number; width: number; height: number } | null>(null);
  readonly selectedCanvasSlotIds = this.monitoringStateService.selectedCanvasSlotIds;

  // Pilas Undo / Redo
  readonly undoStack = this.monitoringStateService.undoStack;
  readonly redoStack = this.monitoringStateService.redoStack;

  // Camera Fullscreen Overlay Signal & Origin Animation
  readonly fullscreenSlot = signal<GridSlot | null>(null);
  readonly fullscreenTransformOrigin = signal<string>('center center');

  // --- Control PTZ por Teclado (WASD + Z/X) y Popover de Presets ---
  readonly activePtzCamera = computed<Camera | null>(() => {
    const allCams = this.cameraService.cameras();
    const fsSlot = this.fullscreenSlot();
    if (fsSlot?.camera) {
      return allCams.find(c => c.id === fsSlot.camera!.id) ?? fsSlot.camera;
    }
    const selectedIds = this.selectedCanvasSlotIds();
    if (selectedIds.size !== 1) return null;
    const [slotId] = Array.from(selectedIds);
    const slot = this.gridSlots().find(s => s.id === slotId && s.camera !== null);
    if (!slot?.camera) return null;
    return allCams.find(c => c.id === slot.camera!.id) ?? slot.camera;
  });

  readonly isPtzKeyboardEnabled = computed<boolean>(() => {
    const cam = this.activePtzCamera();
    return !!cam && cam.ptzMode !== 'desactivado';
  });

  readonly activePtzKeys = signal<Set<PtzControlKey>>(new Set());
  readonly ptzHudFeedback = signal<{ text: string; type: 'success' | 'danger' | 'info' } | null>(null);
  readonly ptzKnobTransform = computed<string>(() => {
    const keys = this.activePtzKeys();
    const dx = (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0);
    const dy = (keys.has('s') ? 1 : 0) - (keys.has('w') ? 1 : 0);
    return `translate(${dx * 7}px, ${dy * 7}px)`;
  });
  private readonly ptzPointerPressedKeys = new Set<PtzControlKey>();

  @ViewChild('monitoringCanvasEl') monitoringCanvasElRef?: ElementRef<HTMLElement>;
  @ViewChild('ptzPresetsPopoverEl') ptzPresetsPopoverElRef?: ElementRef<HTMLElement>;

  readonly ptzPresetsMenu = signal<{
    camera: Camera;
    x: number;
    y: number;
    boundsWidth: number;
    boundsHeight: number;
    host: 'canvas' | 'fullscreen';
  } | null>(null);
  readonly ptzPopoverMeasuredSize = signal<{ width: number; height: number }>({
    width: DEFAULT_PTZ_POPOVER_WIDTH_PX,
    height: DEFAULT_PTZ_POPOVER_HEIGHT_PX
  });
  readonly ptzPopoverPlacement = computed<{ left: number; top: number; transformOrigin: string }>(() => {
    const menu = this.ptzPresetsMenu();
    if (!menu) return { left: 0, top: 0, transformOrigin: 'top left' };
    const size = this.ptzPopoverMeasuredSize();
    return computeCursorAnchoredPosition({
      x: menu.x,
      y: menu.y,
      width: size.width,
      height: size.height,
      viewportWidth: menu.boundsWidth,
      viewportHeight: menu.boundsHeight
    });
  });
  readonly isPtzPopoverDisabled = computed<boolean>(() => {
    const cam = this.ptzPresetsMenu()?.camera;
    return (this.ptzPresetsClase() || cam?.ptzMode) === 'desactivado';
  });
  readonly ptzPresetsList = signal<PtzPreset[]>([]);
  readonly ptzPresetsClase = signal<string | null>(null);
  readonly ptzPresetsLoading = signal<boolean>(false);
  readonly ptzPresetsError = signal<string | null>(null);
  readonly ptzSendingPresetToken = signal<string | null>(null);
  readonly ptzPopoverFeedback = signal<PtzPopoverFeedback | null>(null);

  private readonly ptzPresetsCache = new Map<string, { presets: PtzPreset[]; clasePtz: string | null; fetchedAt: number }>();
  private readonly ptzPendingRequestMeta = new Map<string, { comando: string; cameraId: string; presetName?: string; presetToken?: string }>();
  private ptzResultSub: Subscription | null = null;
  private ptzPresetsReqSub: Subscription | null = null;
  private ptzHudFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
  private ptzPopoverFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
  private suppressNextContextMenu = false;
  private contextMenuSuppressTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly ptzKeyboardController = createPtzKeyboardController({
    onMove: (cameraId, vector, modo) => {
      const requestId = createPtzRequestId('ptz');
      this.ptzPendingRequestMeta.set(requestId, { comando: 'ptz_move', cameraId });
      const sent = this.websocketService.sendPtzMove(cameraId, vector, { modo, requestId });
      if (!sent) {
        this.ptzPendingRequestMeta.delete(requestId);
        this.showPtzHudFeedback('Sin conexión WebSocket para enviar comando PTZ', 'danger');
      }
    },
    onStop: (cameraId) => {
      const requestId = createPtzRequestId('stop');
      this.ptzPendingRequestMeta.set(requestId, { comando: 'ptz_stop', cameraId });
      this.websocketService.sendPtzStop(cameraId, requestId);
    },
    onActiveKeysChange: (keys) => {
      this.activePtzKeys.set(keys);
    }
  });

  // --- Bridge Methods para CameraGridCanvasComponent ---
  readonly getCameraAnalyticsBound = (camera: Camera) => this.getCameraAnalytics(camera);
  readonly isSlotInPlaybackModeBound = (slot: GridSlot) => this.isSlotInPlaybackMode(slot);
  readonly isFeedPausedBound = (cameraName: string) => this.isFeedPaused(cameraName);
  readonly isSlotDimmedBound = (slot: GridSlot) => this.isSlotDimmed(slot);
  // --- Bridge Methods para MonitoringTimelineComponent ---
  readonly getAnalyticColorBound = getAnalyticEventColor;

  onTimelineTimeChange(date: Date): void {
    this.currentTimePointer.set(date);
  }

  onTimelinePlaybackModeChange(mode: 'live' | 'playback'): void {
    this.playbackMode.set(mode);
    if (mode === 'live') {
      this.selectedManualDate.set(null);
      this.selectedFlagId.set(null);
      this.selectedCanvasSlotIds.set(new Set());
      this.highlightedCellCameraName.set(null);
    }
  }

  onTimelinePausedChange(paused: boolean): void {
    this.paused.set(paused);
  }

  onTimelinePlaybackWindowEndChange(end: Date | null): void {
    this.playbackWindowEnd.set(end);
  }

  onTimelineFlagClick(data: { event: EventRecord; count: number; nativeEvent?: MouseEvent }): void {
    this.toggleTimelineFlag(data.event, data.count, data.nativeEvent);
  }

  onTimelineZoomChange(zoomSeconds: number): void {
    this.zoomRangeSeconds.set(zoomSeconds);
  }

  onTimelineDateChange(date: Date | null): void {
    if (!date) {
      this.zoomRangeSeconds.set(86400);
      this.setLiveMode();
      return;
    }

    const dayDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const dayEnd = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
    const now = new Date();
    const targetTime = dayEnd.getTime() > now.getTime() ? now : dayEnd;

    this.selectedFlagId.set(null);
    this.selectedManualDate.set(dayDate);
    this.zoomRangeSeconds.set(86400);
    this.playbackMode.set('playback');
    this.paused.set(true);
    this.playbackWindowEnd.set(dayEnd);
    this.currentTimePointer.set(targetTime);
  }


  onSharedSlotClick(data: { slot: GridSlot; event: MouseEvent }): void {
    if (data.slot.isEmpty) {
      this.openSelectionModal(data.slot.col, data.slot.row, 'slot');
    }
  }

  onSharedSlotDblClick(data: { slot: GridSlot; event: MouseEvent }): void {
    if (!data.slot.isEmpty) {
      this.openFullscreen(data.slot, data.event);
    }
  }

  onSharedSlotMouseDown(data: { slot: GridSlot; event: MouseEvent; index: number }): void {
    if (!data.slot.isEmpty) {
      this.onSlotMouseDown(data.slot, data.event, data.index);
    }
  }

  onSharedExpanderClick(data: { col: number; row: number; type: 'add-column' | 'add-row' }): void {
    this.openSelectionModal(data.col, data.row, data.type);
  }

  toggleZenMode(): void {
    const next = !this.isZenMode();
    this.isZenMode.set(next);
    this.showCanvasMenuDropdown.set(false);
    if (next) {
      this.isRightPanelCollapsed.set(true);
      document.body.classList.add('zen-mode-active');
      this.isZenHintVisible.set(true);
      if (this.zenHintTimeout) clearTimeout(this.zenHintTimeout);
      this.zenHintTimeout = setTimeout(() => {
        this.isZenHintVisible.set(false);
        this.zenHintTimeout = null;
      }, 3200);
    } else {
      document.body.classList.remove('zen-mode-active');
      this.isZenHintVisible.set(false);
      if (this.zenHintTimeout) {
        clearTimeout(this.zenHintTimeout);
        this.zenHintTimeout = null;
      }
    }
    this.showToast(next ? '🖥️ Modo Zen activado (Pantalla completa)' : 'Modo estándar restaurado', 'primary');
    setTimeout(() => this.resetCanvas(), 100);
  }

  toggleCanvasMenuDropdown(event?: Event): void {
    if (event) {
      event.stopPropagation();
    }
    this.showCanvasMenuDropdown.update(v => !v);
  }

  closeCanvasMenuDropdown(): void {
    this.showCanvasMenuDropdown.set(false);
  }

  checkSlotMarquee(cardEl: HTMLElement): void {
    if (!cardEl) return;
    const titleEl = cardEl.querySelector('.slot-camera-name') as HTMLElement | null;
    const containerEl = cardEl.querySelector('.slot-camera-name-container') as HTMLElement | null;
    if (!titleEl || !containerEl) return;

    // Medir ancho visible del contenedor y longitud real de texto
    const availableWidth = containerEl.clientWidth;
    const textWidth = titleEl.scrollWidth;

    if (textWidth > (availableWidth + 2) && availableWidth > 0) {
      const shift = Math.ceil(textWidth - availableWidth) + 20;
      titleEl.style.setProperty('--marquee-shift', `-${shift}px`);
      cardEl.classList.add('camera-title-needs-marquee');
    } else {
      titleEl.style.removeProperty('--marquee-shift');
      cardEl.classList.remove('camera-title-needs-marquee');
    }
  }

  clearSlotMarquee(cardEl: HTMLElement): void {
    if (!cardEl) return;
    cardEl.classList.remove('camera-title-needs-marquee');
    const titleEl = cardEl.querySelector('.slot-camera-name') as HTMLElement | null;
    if (titleEl) {
      titleEl.style.removeProperty('--marquee-shift');
    }
  }

  onSlotMouseEnter(cardEl: HTMLElement): void {
    this.checkSlotMarquee(cardEl);
  }

  onSlotMouseLeave(cardEl: HTMLElement): void {
    this.clearSlotMarquee(cardEl);
  }


  openFullscreen(slot: GridSlot, event?: MouseEvent): void {
    if (event) {
      event.stopPropagation();
      event.preventDefault();

      const target = (event.currentTarget || event.target) as HTMLElement;
      const cardEl = target ? target.closest('.grid-slot-cell') as HTMLElement : null;
      if (cardEl) {
        const rect = cardEl.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        this.fullscreenTransformOrigin.set(`${centerX}px ${centerY}px`);
      } else {
        this.fullscreenTransformOrigin.set('center center');
      }
    } else {
      this.fullscreenTransformOrigin.set('center center');
    }

    if (!slot.camera) return;

    this.fullscreenSlot.set(slot);
    this.showToast(`📺 Pantalla completa: ${slot.camera.name}`, 'primary');

    // Sincronizar la transmisión de vídeo WebRTC al elemento de vídeo en pantalla completa
    setTimeout(() => {
      const mainVideo = document.getElementById(`video-feed-${slot.id}`) as HTMLVideoElement;
      const fsVideo = document.getElementById(`video-feed-fullscreen-${slot.id}`) as HTMLVideoElement;
      if (mainVideo && fsVideo && mainVideo.srcObject) {
        fsVideo.srcObject = mainVideo.srcObject;
      }
    }, 50);
  }

  closeFullscreen(): void {
    if (this.fullscreenSlot()) {
      this.fullscreenSlot.set(null);
    }
  }

  @HostListener('document:keydown.escape')
  handleEscapeKey(): void {
    if (this.ptzPresetsMenu()) {
      this.closePtzPresetsMenu();
    } else if (this.fullscreenSlot()) {
      this.closeFullscreen();
    } else if (this.showCanvasMenuDropdown()) {
      this.showCanvasMenuDropdown.set(false);
    } else if (this.isZenMode()) {
      this.isZenMode.set(false);
      this.isZenHintVisible.set(false);
      if (this.zenHintTimeout) clearTimeout(this.zenHintTimeout);
      document.body.classList.remove('zen-mode-active');
      this.showToast('Modo estándar restaurado', 'primary');
      setTimeout(() => this.resetCanvas(), 100);
    }
  }

  showZenHintDirectly(): void {
    if (!this.isZenMode()) return;
    if (this.zenHintTimeout) {
      clearTimeout(this.zenHintTimeout);
      this.zenHintTimeout = null;
    }
    if (!this.isZenHintVisible()) {
      this.isZenHintVisible.set(true);
    }
  }

  hideZenHintDirectly(): void {
    if (!this.isZenMode()) return;
    if (!this.zenHintTimeout && this.isZenHintVisible()) {
      this.isZenHintVisible.set(false);
    }
  }

  @HostListener('window:mousemove', ['$event'])
  handleZenTopMouseMove(event: MouseEvent): void {
    if (!this.isZenMode()) return;
    const clientY = event.clientY;
    if (clientY <= 120) {
      this.showZenHintDirectly();
    } else if (clientY > 160) {
      this.hideZenHintDirectly();
    }
  }

  toggleSyncMode(): void {
    this.isSyncMode.update(s => !s);
    // No se limpia la selección al cambiar de modo: persiste en ambos
    if (this.playbackMode() === 'playback' && !this.isSyncMode()) {
      // Solo revertir a LIVE si pasamos a SYNC sin selección activa para playback individual
    }
    if (this.isSyncMode()) {
      this.showToast('🔒 Modo SYNC activado: Selección activa filtra el panel e info, lienzo sincronizado', 'primary');
    } else {
      this.showToast('🔓 Modo ASYNC activado: Selección e interacción independiente de cámaras', 'warning');
    }
  }

  readonly selectedCameraNames = computed(() => {
    const selectedSlotIds = this.selectedCanvasSlotIds();
    if (selectedSlotIds.size === 0) return new Set<string>();

    const slots = this.gridSlots().filter(s => selectedSlotIds.has(s.id) && s.camera !== null);
    return new Set(slots.map(s => s.camera!.name));
  });

  // Canvas History Stack Signals (Undo/Redo)
  readonly canUndo = computed(() => this.undoStack().length > 0);
  readonly canRedo = computed(() => this.redoStack().length > 0);
  readonly isGridFullyOccupied = computed(() => {
    const totalArea = this.cols() * this.rows();
    const occupiedArea = this.gridSlots()
      .filter(s => s.camera !== null)
      .reduce((sum, s) => sum + s.spanX * s.spanY, 0);
    return occupiedArea >= totalArea;
  });

  // Multi-select camera signal inside the modal
  readonly selectedCameraIds = signal<Set<string>>(new Set());
  /** Tope de cámaras en el lienzo; el modal de selección no deja pasar de aquí. */
  readonly maxMonitoringCameras = MAX_MONITORING_CAMERAS;



  // Player & Timeline States
  readonly playbackMode = signal<'live' | 'playback'>('live');
  readonly paused = signal<boolean>(false);
  readonly playbackSpeed = signal<number>(1);
  readonly zoomRangeSeconds = signal<number>(86400); // 24 horas por defecto
  readonly currentTimePointer = signal<Date>(new Date());
  readonly playbackWindowEnd = signal<Date | null>(null);


  // Collections
  readonly allCameras = this.cameraService.cameras;
  readonly allHosts = this.hostService.allHosts;
  readonly eventsList = this.monitoringStateService.eventsList;
  readonly bufferedEvents = signal<EventRecord[]>([]);
  readonly latestEventsMap = this.monitoringStateService.latestEventsMap;
  readonly isLoadingEvents = signal<boolean>(false);

  // Individual feed configurations (Delegados a MonitoringStreamService)
  readonly activeAiOverlays = this.streamService.activeAiOverlays;
  readonly activeRecStatuses = this.streamService.activeRecStatuses;
  readonly flashEffects = this.streamService.flashEffects;

  refreshCameraStream(slot: GridSlot, event?: MouseEvent): void {
    this.streamService.refreshCameraStream(slot, event);
  }

  retryCameraStream(slot: GridSlot, event?: MouseEvent): void {
    if (event) event.stopPropagation();
    this.monitoringStateService.retryCameraStream(slot);
  }



  // Highlight effect
  readonly highlightedCellCameraName = signal<string | null>(null);

  // Logs Feed Control
  readonly isLogsFeedPaused = this.monitoringStateService.isLogsFeedPaused;

  // UI Tabs & Toggles
  readonly showModal = signal<boolean>(false);
  readonly selectedEvent = signal<EventRecord | null>(null);
  readonly selectedModalEvent = signal<EventRecord | null>(null);
  readonly isZoomed = signal<boolean>(false);

  // Right log filters
  readonly eventSearchControl = new FormControl('');
  readonly eventSearchQuery = signal<string>('');
  readonly eventAnalyticFilter = signal<string>('all');
  readonly eventDesdeFilter = signal<Date | null>(null);
  readonly eventHastaFilter = signal<Date | null>(null);

  // Sidebar filter panel visibility
  readonly showSidebarFilters = signal<boolean>(false);
  readonly hasActiveSidebarFilters = computed(() =>
    this.eventAnalyticFilter() !== 'all'
  );

  // Magnifier lens state
  readonly zoomX = signal<number>(0);
  readonly zoomY = signal<number>(0);
  readonly zoomBgX = signal<number>(0);
  readonly zoomBgY = signal<number>(0);
  readonly zoomBgWidth = signal<number>(0);
  readonly zoomBgHeight = signal<number>(0);

  onImageError(event: Event): void {
    const target = event.target as HTMLImageElement;
    if (!target || !target.src || target.src === window.location.href) {
      return;
    }

    const currentRetries = parseInt(target.getAttribute('data-retry-count') || '0', 10);
    const maxRetries = 2;

    if (currentRetries < maxRetries) {
      target.setAttribute('data-retry-count', String(currentRetries + 1));
      const rawSrc = target.getAttribute('data-src') || target.src;
      const delayMs = (currentRetries + 1) * 600;

      setTimeout(() => {
        try {
          const url = new URL(rawSrc, window.location.href);
          url.searchParams.set('_r', `${Date.now()}`);
          target.src = url.toString();
        } catch {
          target.src = `${rawSrc}${rawSrc.includes('?') ? '&' : '?'}_r=${Date.now()}`;
        }
      }, delayMs);
    } else {
      target.style.opacity = '0';
    }
  }

  onImageLoad(event: Event): void {
    const target = event.target as HTMLElement;
    if (target) {
      target.style.display = '';
      target.style.opacity = '1';
      target.removeAttribute('data-retry-count');
    }
  }

  // Sidebar state
  readonly isSidebarCollapsed = this.sidebarService.isCollapsed;

  private wsSubscription?: Subscription;
  private eventsHistorySub?: Subscription;
  private timelineTimer: any;

  constructor() {
    // Re-evaluar dinámicamente el marquee de tarjetas en hover cuando cambia el zoom o la escala del lienzo
    effect(() => {
      this.uiCompensatedScale();
      this.canvasZoom();

      if (this.marqueeZoomRaf !== null) {
        cancelAnimationFrame(this.marqueeZoomRaf);
      }

      this.marqueeZoomRaf = requestAnimationFrame(() => {
        this.marqueeZoomRaf = null;
        const hoveredCard = document.querySelector('.grid-slot-cell:hover') as HTMLElement | null;

        // Limpiar marquee en cualquier tarjeta que ya no esté bajo hover
        document.querySelectorAll('.grid-slot-cell.camera-title-needs-marquee').forEach(el => {
          if (el !== hoveredCard) {
            this.clearSlotMarquee(el as HTMLElement);
          }
        });

        // Evaluar la tarjeta actualmente bajo el cursor
        if (hoveredCard) {
          this.checkSlotMarquee(hoveredCard);
        }
      });
    });

    // Restablecer automáticamente el reproductor a EN VIVO si no quedan cámaras seleccionadas en modo ASYNC
    effect(() => {
      const sync = this.isSyncMode();
      const selectedCount = this.selectedCanvasSlotIds().size;
      const mode = this.playbackMode();

      // Solo en ASYNC: si se deseleccionan todas las cámaras y estaba en playback, volver a LIVE
      if (!sync && selectedCount === 0 && mode === 'playback') {
        this.setLiveMode();
      }
    }, { allowSignalWrites: true });

    this.eventSearchControl.valueChanges.pipe(
      debounceTime(200),
      distinctUntilChanged()
    ).subscribe(val => {
      this.eventSearchQuery.set(val || '');
    });



    // Cargar eventos históricos SOLO cuando realmente se agregan nuevas cámaras al lienzo o cambia la fecha manual
    let lastCameraIdSet = new Set<string>();
    let lastEventsQueryKey = '';
    let lastManualDateTime = 0;

    effect(() => {
      const activeCams = this.gridSlots()
        .map(s => s.camera)
        .filter((c): c is Camera => c !== null);

      const currentIds = Array.from(new Set(activeCams.map(c => c.id))).sort();
      const currentIdSet = new Set(currentIds);
      const key = currentIds.join(',');
      const manualDate = this.selectedManualDate();
      const manualDateTime = manualDate ? manualDate.getTime() : 0;
      const queryKey = `${key}_${manualDateTime}`;

      if (!key) {
        this.eventsHistorySub?.unsubscribe();
        lastEventsQueryKey = '';
        lastCameraIdSet.clear();
        lastManualDateTime = manualDateTime;
        this.eventsList.set([]);
        this.latestEventsMap.set({});
        this.isLoadingEvents.set(false);
        return;
      }

      // Si el conjunto de cámaras y la fecha no han cambiado (ej. solo cambio de posición/swap), no hacer nada
      if (queryKey === lastEventsQueryKey) {
        return;
      }

      // CASO 1: Si solo se ELIMINARON cámaras (el conjunto actual es un subconjunto estricto del anterior con la misma fecha)
      const isOnlyRemoval = lastEventsQueryKey.endsWith(`_${manualDateTime}`) &&
        lastCameraIdSet.size > 0 &&
        currentIds.every(id => lastCameraIdSet.has(id)) &&
        currentIds.length < lastCameraIdSet.size;

      if (isOnlyRemoval) {
        lastEventsQueryKey = queryKey;
        lastCameraIdSet = currentIdSet;

        const activeCamNamesSet = new Set(activeCams.map(c => c.name.trim().toLowerCase()));
        const activeCamIdsSet = new Set(activeCams.map(c => c.id));

        // Filtrar en memoria instantáneamente SIN petición de red ni spinner de carga
        this.eventsList.update(list => list.filter(e => {
          const matchName = e.nombreCamara && activeCamNamesSet.has(e.nombreCamara.trim().toLowerCase());
          const matchId = e.idCamara && activeCamIdsSet.has(e.idCamara);
          return matchName || matchId;
        }));

        this.latestEventsMap.update(map => {
          const nextMap: Record<string, EventRecord> = {};
          Object.entries(map).forEach(([k, evt]) => {
            const matchName = evt.nombreCamara && activeCamNamesSet.has(evt.nombreCamara.trim().toLowerCase());
            const matchId = evt.idCamara && activeCamIdsSet.has(evt.idCamara);
            if (matchName || matchId) {
              nextMap[k] = evt;
            }
          });
          return nextMap;
        });
        return;
      }

      const dateChanged = manualDateTime !== lastManualDateTime;
      lastEventsQueryKey = queryKey;
      lastCameraIdSet = currentIdSet;
      lastManualDateTime = manualDateTime;

      // CASO 2: Se agregaron cámaras nuevas o cambió la fecha manual -> Consultar cancelando petición previa si existe
      let start: Date;
      let end: Date;
      if (!manualDate) {
        end = new Date();
        start = new Date(end.getTime() - 24 * 3600 * 1000);
      } else {
        start = new Date(manualDate.getFullYear(), manualDate.getMonth(), manualDate.getDate(), 0, 0, 0, 0);
        end = new Date(manualDate.getFullYear(), manualDate.getMonth(), manualDate.getDate(), 23, 59, 59, 999);
      }

      const cameraNames = Array.from(new Set(activeCams.map(c => c.name)));
      if (dateChanged || this.eventsList().length === 0) {
        this.isLoadingEvents.set(true);
      }

      this.eventsHistorySub?.unsubscribe();
      this.eventsHistorySub = this.eventRepository.search({
        search: '',
        camaras: cameraNames,
        analiticas: [],
        objetos: [],
        timestampDesde: start,
        timestampHasta: end
      }, 1, 10000).subscribe({
        next: (res) => {
          const visibleRecords = res.records.filter(r => !isExcludedEventAnalytic(r.analitica));
          const recordsWithMs = visibleRecords.map(r => {
            r.timestampMs = r.timestampMs || new Date(r.timestamp).getTime();
            return r;
          });
          this.eventsList.set(recordsWithMs);
          this.pruneEventsOlderThan24h();
          this.isLoadingEvents.set(false);

          // Rellenar mapa de últimos eventos de forma insensible a mayúsculas/minúsculas y por ID/Nombre
          const latestMap: Record<string, EventRecord> = {};
          visibleRecords.forEach(r => {
            if (r.nombreCamara) {
              if (!latestMap[r.nombreCamara]) latestMap[r.nombreCamara] = r;
              const lowerName = r.nombreCamara.trim().toLowerCase();
              if (!latestMap[lowerName]) latestMap[lowerName] = r;
            }
            if (r.idCamara) {
              if (!latestMap[r.idCamara]) latestMap[r.idCamara] = r;
            }
          });
          this.latestEventsMap.set(latestMap);
        },
        error: (err) => {
          this.logger.error('[Monitoreo] Error al cargar histórico de eventos:', err);
          this.isLoadingEvents.set(false);
        }
      });
    }, { allowSignalWrites: true });

    // Sincronizar conexiones de WebRTC con las celdas ocupadas, tras pintar la vista (los <video> ya existen). Solo
    // reacciona a asignaciones (slot, camera.id), arrastre/redimensión y pausa; no a cambios locales como lock/unlock o visualizacion.
    afterRenderEffect(() => {
      this.slotCameraSignature();
      const isDragging = this.draggingSlotId() !== null;
      const isResizing = this.resizingSlotId() !== null;
      this.monitoringStateService.isMonitoringPaused();
      untracked(() => {
        const slots = this.gridSlots();
        this.streamService.syncWebRtcConnections(slots, isDragging, isResizing);
      });
    });

    // Sincronizar eventos WebSocket (webrtc_start y webrtc_stop) cuando cambian las cámaras del lienzo
    effect(() => {
      this.streamService.syncWebSocketCameras(this.gridSlots());
    }, { allowSignalWrites: true });

    // Detener movimiento PTZ continuo si cambia o se pierde la selección única de cámara
    effect(() => {
      const camId = this.activePtzCamera()?.id ?? null;
      const enabled = this.isPtzKeyboardEnabled();
      untracked(() => {
        if (!camId || !enabled) {
          this.ptzKeyboardController.stopAndReset();
        } else {
          this.ptzKeyboardController.stopAndReset();
        }
      });
    }, { allowSignalWrites: true });

    // Medir dimensiones reales del popover de presets tras renderizar para anclarlo junto al cursor
    afterRenderEffect(() => {
      const menu = this.ptzPresetsMenu();
      this.ptzPresetsLoading();
      this.ptzPresetsList();
      this.ptzPresetsError();
      this.ptzPopoverFeedback();
      const el = this.ptzPresetsPopoverElRef?.nativeElement;
      if (!menu || !el) return;
      untracked(() => {
        const w = el.offsetWidth || DEFAULT_PTZ_POPOVER_WIDTH_PX;
        const h = el.offsetHeight || DEFAULT_PTZ_POPOVER_HEIGHT_PX;
        const cur = this.ptzPopoverMeasuredSize();
        if (cur.width !== w || cur.height !== h) {
          this.ptzPopoverMeasuredSize.set({ width: w, height: h });
        }
      });
    });

    // Reconciliar slots visibles al terminar animaciones de pan/zoom para que ninguno quede pausado
    effect(() => {
      const animating = this.isCanvasAnimating();
      if (!animating) {
        untracked(() => this.reconcileOffscreenSlots());
      }
    });
  }

  readonly liveTickerClock = signal<Date>(new Date());

  ngOnInit(): void {
    this.monitoringStateService.onEnterMonitoreo();
    this.cameraService.isViewActive.set(true);
    this.analyticService.isViewActive.set(true);
    this.hostService.isViewActive.set(true);
    this.eventService.isViewActive.set(true);

    this.cameraService.getAllCameras().subscribe();
    this.hostService.loadAllHosts().subscribe();
    this.analyticService.getAllAnalytics().subscribe();

    this.setupWebSocketSubscription();
    this.resetCanvasActivityTimer();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    // Si ya existen conexiones previas con MediaStream, re-adjuntarlas a los elementos de video
    setTimeout(() => {
      for (const slot of this.gridSlots()) {
        if (slot.camera) {
          const videoId = `video-feed-${slot.id}`;
          const videoEl = document.getElementById(videoId) as HTMLVideoElement;
          if (videoEl) {
            this.monitoringStateService.attachStreamToVideo(slot.id, videoEl);
          }
        }
      }
    }, 150);
  }

  // WebSocket en tiempo real (consumido una sola vez desde MonitoringStateService)
  private setupWebSocketSubscription(): void {
    this.wsSubscription = this.monitoringStateService.incomingCameraEvent$.subscribe(event => {
      if (this.isLogsFeedPaused()) {
        this.bufferedEvents.update(prev => [event, ...prev]);
      } else if (this.playbackMode() === 'live') {
        this.currentTimePointer.set(new Date());
      }
      this.pruneEventsOlderThan24h();
    });

    this.ptzResultSub = this.websocketService.ptzResult$.subscribe(result => {
      this.handlePtzResult(result);
    });

    // Reloj digital y pulso reactivo en tiempo real
    this.timelineTimer = setInterval(() => {
      const now = new Date();
      this.liveTickerClock.set(now);
      if (this.playbackMode() === 'live') {
        this.currentTimePointer.set(now);
      }
      this.pruneEventsOlderThan24h();
      this.cdr.markForCheck();
    }, 1000);

    // Inicializar temporizador de inactividad
    this.resetCanvasActivityTimer();
  }

  pruneEventsOlderThan24h(): void {
    if (this.selectedManualDate()) return;

    const bounds = this.activeDayBounds();
    const startMs = bounds.start.getTime();
    const endMs = bounds.end.getTime();

    this.eventsList.update(list => list.filter(e => {
      const t = new Date(e.timestamp).getTime();
      return t >= startMs && t <= endMs;
    }));

    this.bufferedEvents.update(buf => buf.filter(e => {
      const t = new Date(e.timestamp).getTime();
      return t >= startMs && t <= endMs;
    }));

    this.latestEventsMap.update(map => {
      const nextMap: Record<string, EventRecord> = {};
      Object.entries(map).forEach(([camName, evt]) => {
        const t = new Date(evt.timestamp).getTime();
        if (t >= startMs && t <= endMs) {
          nextMap[camName] = evt;
        }
      });
      return nextMap;
    });
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    const container = document.querySelector('.monitoring-grid-container');
    if (container && container.clientWidth > 0 && container.clientHeight > 0) {
      this.monitoringStateService.monitoreoViewportSize.set({
        width: container.clientWidth,
        height: container.clientHeight
      });
    }
  }

  ngAfterViewInit(): void {
    setTimeout(() => {
      const container = document.querySelector('.monitoring-grid-container');
      if (container && container.clientWidth > 0 && container.clientHeight > 0) {
        this.monitoringStateService.monitoreoViewportSize.set({
          width: container.clientWidth,
          height: container.clientHeight
        });
      }

      const currentZoom = this.canvasZoom();
      if (!currentZoom || currentZoom <= 0.05) {
        this.resetCanvas();
      }
      this.setupOffscreenObserver();
    }, 150);
  }

  /**
   * Configura un IntersectionObserver para detectar qué cámaras quedan fuera del viewport visible
   * en modo lienzo (paneo/zoom) y pausar su decodificación de video para ahorrar CPU/GPU.
   */
  setupOffscreenObserver(): void {
    if (typeof IntersectionObserver === 'undefined') return;
    const container = document.querySelector('.monitoring-grid-container');
    if (!container) return;

    this.offscreenObserver?.disconnect();
    this.offscreenObserver = new IntersectionObserver((entries) => {
      // Ignorar eventos durante la animación activa de zoom/pan para evitar parpadeo y recarga de videos
      if (this.isCanvasAnimating()) return;

      const currentOffscreen = new Set(this.offscreenSlotIds());
      let changed = false;

      entries.forEach(entry => {
        const slotId = entry.target.getAttribute('data-id');
        if (!slotId) return;

        const videoEl = entry.target.querySelector('video') as HTMLVideoElement;
        if (!entry.isIntersecting) {
          if (!currentOffscreen.has(slotId)) {
            currentOffscreen.add(slotId);
            changed = true;
            if (videoEl && !videoEl.paused) {
              videoEl.pause();
            }
          }
        } else {
          if (currentOffscreen.has(slotId)) {
            currentOffscreen.delete(slotId);
            changed = true;
            if (videoEl && videoEl.paused) {
              videoEl.play().catch(() => { });
            }
          }
        }
      });

      if (changed) {
        this.offscreenSlotIds.set(currentOffscreen);
      }
    }, {
      root: container,
      rootMargin: '120px', // Buffer de precarga para transiciones suaves al mover el lienzo
      threshold: 0.01
    });

    // Observar cada celda del grid
    document.querySelectorAll('.grid-slot-cell').forEach(cell => {
      this.offscreenObserver?.observe(cell);
    });
  }

  private reconcileOffscreenSlots(): void {
    if (typeof document === 'undefined' || this.isCanvasAnimating()) return;
    const container = document.querySelector('.monitoring-grid-container');
    if (!container) return;

    const containerRect = container.getBoundingClientRect();
    if (containerRect.width <= 0 || containerRect.height <= 0) return;

    const margin = 120;
    const prevOffscreen = this.offscreenSlotIds();
    const nextOffscreen = new Set<string>();

    document.querySelectorAll('.grid-slot-cell').forEach(cell => {
      const slotId = cell.getAttribute('data-id');
      if (!slotId) return;

      const r = cell.getBoundingClientRect();
      const intersects =
        r.width > 0 &&
        r.height > 0 &&
        r.right >= containerRect.left - margin &&
        r.left <= containerRect.right + margin &&
        r.bottom >= containerRect.top - margin &&
        r.top <= containerRect.bottom + margin;

      const videoEl = cell.querySelector('video') as HTMLVideoElement | null;
      if (!intersects) {
        nextOffscreen.add(slotId);
        if (videoEl && !videoEl.paused) {
          videoEl.pause();
        }
      } else if (videoEl && videoEl.paused && !this.monitoringStateService.isMonitoringPaused()) {
        videoEl.play().catch(() => { });
      }
    });

    const changed =
      nextOffscreen.size !== prevOffscreen.size ||
      Array.from(nextOffscreen).some(id => !prevOffscreen.has(id));
    if (changed) {
      this.offscreenSlotIds.set(nextOffscreen);
    }
  }

  ngOnDestroy(): void {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (this.offscreenObserver) {
      this.offscreenObserver.disconnect();
      this.offscreenObserver = null;
    }

    this.cameraService.isViewActive.set(false);
    this.analyticService.isViewActive.set(false);
    this.hostService.isViewActive.set(false);
    this.eventService.isViewActive.set(false);

    if (this.wsSubscription) {
      this.wsSubscription.unsubscribe();
    }
    if (this.ptzResultSub) {
      this.ptzResultSub.unsubscribe();
    }
    if (this.ptzPresetsReqSub) {
      this.ptzPresetsReqSub.unsubscribe();
    }
    if (this.ptzHudFeedbackTimer) {
      clearTimeout(this.ptzHudFeedbackTimer);
    }
    if (this.ptzPopoverFeedbackTimer) {
      clearTimeout(this.ptzPopoverFeedbackTimer);
    }
    if (this.contextMenuSuppressTimer) {
      clearTimeout(this.contextMenuSuppressTimer);
    }
    this.ptzKeyboardController.destroy();
    if (this.eventsHistorySub) {
      this.eventsHistorySub.unsubscribe();
    }
    if (this.timelineTimer) {
      clearInterval(this.timelineTimer);
    }
    if (this.canvasActivityTimer) {
      clearTimeout(this.canvasActivityTimer);
    }
    if (this.zenHintTimeout) {
      clearTimeout(this.zenHintTimeout);
    }
    if (this.marqueeZoomRaf !== null) {
      cancelAnimationFrame(this.marqueeZoomRaf);
    }

    document.body.classList.remove('zen-mode-active');

    // Delegar ciclo de vida de salida a MonitoringStateService
    this.monitoringStateService.onLeaveMonitoreo();
  }

  startWebRtcStreamByKey(slot: GridSlot, connKey: string): Promise<void> {
    return this.streamService.startWebRtcStreamByKey(slot, connKey);
  }

  stopWebRtcStreamByKey(connKey: string): void {
    this.streamService.stopWebRtcStreamByKey(connKey);
  }

  // Notificaciones Toast Deshabilitadas
  showToast(msg?: string, type?: 'success' | 'warning' | 'danger' | 'primary'): void {
    // Deshabilitado por completo
  }

  // --- Limpiar y pausar feed de logs ---
  clearLogs(): void {
    this.eventsList.set([]);
    this.latestEventsMap.set({});
    this.showToast('Historial de alertas limpio', 'warning');
  }

  toggleLogsFeed(): void {
    this.isLogsFeedPaused.update(p => !p);
    if (!this.isLogsFeedPaused() && this.bufferedEvents().length > 0) {
      const buffer = this.bufferedEvents();
      this.eventsList.update(list => [...buffer, ...list]);

      const newLatestMap = { ...this.latestEventsMap() };
      buffer.forEach(e => {
        if (!newLatestMap[e.nombreCamara]) {
          newLatestMap[e.nombreCamara] = e;
        }
      });
      this.latestEventsMap.set(newLatestMap);
      this.bufferedEvents.set([]);
      this.pruneEventsOlderThan24h();
    }
    this.showToast(this.isLogsFeedPaused() ? 'Feed de alertas pausado' : 'Feed de alertas reanudado', 'primary');
  }

  // --- Métodos de Lienzo (Canvas Mode) y Minimapa interactivo ---
  getMinZoom(): number {
    const gridContainer = document.querySelector('.monitoring-grid-container');
    if (!gridContainer) return 0.15;

    const { width: totalW, height: totalH } = this.getCanvasDimensions();
    const viewportW = gridContainer.clientWidth;
    const viewportH = gridContainer.clientHeight;

    if (totalW === 0 || totalH === 0) return 0.15;

    const zoomToFitX = viewportW / totalW;
    const zoomToFitY = viewportH / totalH;
    const zoomToFit = Math.min(zoomToFitX, zoomToFitY);

    // Permitir zoom out hasta un 20% más alejado del ajuste perfecto (zoomToFit * 0.8),
    // pero con un tope mínimo estándar de 0.5 si el canvas cabe completo,
    // y un piso absoluto de seguridad de 0.02 (2%).
    return Math.max(0.02, Math.min(0.5, zoomToFit * 0.8));
  }

  getCellDimensions(): { cellW: number; cellH: number } {
    const isCanvas = this.isCanvasMode();
    if (isCanvas) {
      // En modo lienzo, dimensiones base fijas (16:9) para consistencia absoluta en transformaciones
      const cellW = 280;
      const cellH = 158;
      return { cellW, cellH };
    }

    const gridContainer = document.querySelector('.monitoring-grid-container');
    if (!gridContainer) return { cellW: 240, cellH: 135 };

    const colsVal = this.cols();
    const rowsVal = this.rows();

    const totalWidth = gridContainer.clientWidth - 20;
    const availableWidth = totalWidth - (colsVal - 1) * 12;
    const cellW = availableWidth / colsVal;

    const totalHeight = gridContainer.clientHeight - 20;
    const availableHeight = totalHeight - (rowsVal - 1) * 12;
    const cellH = availableHeight / rowsVal;

    return { cellW, cellH };
  }

  getExtenderDimensions(): ExpanderDimensions {
    const isCanvas = this.isCanvasMode();
    const z = Math.max(0.05, this.canvasZoom());
    const { cellW, cellH } = this.getCellDimensions();
    return computeExpanderDimensions(isCanvas, z, cellW, cellH, this.cols(), this.rows());
  }

  getCanvasDimensions(): { width: number; height: number } {
    const { cellW, cellH } = this.getCellDimensions();
    const colsVal = this.cols();
    const rowsVal = this.rows();

    const showColExpander = this.isCanvasMode() && !this.isCanvasPinned() && this.activeHoveredExpander() !== 'column' && this.activeHoveredExpander() !== 'both';
    const showRowExpander = this.isCanvasMode() && !this.isCanvasPinned() && this.activeHoveredExpander() !== 'row' && this.activeHoveredExpander() !== 'both';
    const extDim = this.getExtenderDimensions();
    const draggingOffsetW = showColExpander ? extDim.width + 12 : 0;
    const draggingOffsetH = showRowExpander ? extDim.height + 12 : 0;

    const width = colsVal * cellW + (colsVal - 1) * 12 + 20 + draggingOffsetW;
    const height = rowsVal * cellH + (rowsVal - 1) * 12 + 20 + draggingOffsetH;

    return { width, height };
  }

  constrainPan(panX: number, panY: number, zoom: number): { x: number; y: number } {
    const gridContainer = document.querySelector('.monitoring-grid-container');
    if (!gridContainer) return { x: panX, y: panY };

    const { width: totalW, height: totalH } = this.getCanvasDimensions();
    return constrainCanvasPan(panX, panY, zoom, totalW, totalH, gridContainer.clientWidth, gridContainer.clientHeight);
  }

  getMinimapWorldBounds(): { minX: number; maxX: number; minY: number; maxY: number; width: number; height: number } {
    const gridContainer = document.querySelector('.monitoring-grid-container');
    const viewportW = gridContainer ? gridContainer.clientWidth : 1200;
    const viewportH = gridContainer ? gridContainer.clientHeight : 700;
    const { width: layoutW, height: layoutH } = this.getCanvasDimensions();
    return computeMinimapWorldBounds(layoutW, layoutH, viewportW, viewportH, this.canvasZoom(), this.canvasPanX(), this.canvasPanY());
  }

  getMinimapAspectRatio(): string {
    const world = this.getMinimapWorldBounds();
    if (!world || !world.height || world.height === 0) return '16 / 9';
    const ratio = world.width / world.height;
    const clampedRatio = Math.max(0.5, Math.min(2.5, ratio));
    return `${clampedRatio.toFixed(3)}`;
  }

  getMinimapLayoutRect(): { left: number; top: number; width: number; height: number } {
    const world = this.getMinimapWorldBounds();
    const { width: layoutW, height: layoutH } = this.getCanvasDimensions();

    return {
      left: ((0 - world.minX) / world.width) * 100,
      top: ((0 - world.minY) / world.height) * 100,
      width: (layoutW / world.width) * 100,
      height: (layoutH / world.height) * 100
    };
  }

  getMinimapSlotRect(slot: GridSlot): { left: number; top: number; width: number; height: number } {
    const world = this.getMinimapWorldBounds();
    const { cellW, cellH } = this.getCellDimensions();
    return computeMinimapSlotRect(slot, world, cellW, cellH);
  }

  getMinimapViewportRect(): { left: number; top: number; width: number; height: number } {
    const gridContainer = document.querySelector('.monitoring-grid-container');
    if (!gridContainer) return { left: 0, top: 0, width: 100, height: 100 };

    return computeMinimapViewportRect(
      this.getMinimapWorldBounds(),
      gridContainer.clientWidth,
      gridContainer.clientHeight,
      this.canvasZoom(),
      this.canvasPanX(),
      this.canvasPanY()
    );
  }

  adjustZoom(amount: number): void {
    const gridContainer = document.querySelector('.monitoring-grid-container');
    if (!gridContainer) return;

    const currentZoom = this.canvasZoom();
    const minZoom = this.getMinZoom();
    const nextZoom = Math.max(minZoom, Math.min(5.0, currentZoom + amount));

    const rect = gridContainer.getBoundingClientRect();
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;

    const canvasX = (centerX - this.canvasPanX()) / currentZoom;
    const canvasY = (centerY - this.canvasPanY()) / currentZoom;

    const newPanX = centerX - canvasX * nextZoom;
    const newPanY = centerY - canvasY * nextZoom;

    const constrained = this.constrainPan(newPanX, newPanY, nextZoom);

    this.canvasZoom.set(nextZoom);
    this.canvasPanX.set(constrained.x);
    this.canvasPanY.set(constrained.y);
  }

  resetCanvasActivityTimer(delayMs: number = 5000): void {
    this.isCanvasActive.set(true);
    if (this.canvasActivityTimer) {
      clearTimeout(this.canvasActivityTimer);
    }
    this.canvasActivityTimer = setTimeout(() => {
      this.isCanvasActive.set(false);
    }, delayMs);
  }

  resetCanvas(): void {
    const gridContainer = document.querySelector('.monitoring-grid-container');
    if (!gridContainer) return;

    const { width: totalW, height: totalH } = this.getCanvasDimensions();
    const fit = computeFitCanvasTransform(totalW, totalH, gridContainer.clientWidth, gridContainer.clientHeight, 0.95, 0.02, 3.0);
    if (!fit) return;

    this.canvasZoom.set(fit.zoom);
    this.canvasPanX.set(fit.panX);
    this.canvasPanY.set(fit.panY);
  }

  animateFitCanvas(durationMs: number = 480): void {
    const gridContainer = document.querySelector('.monitoring-grid-container') as HTMLElement;
    if (!gridContainer) return;

    const { cellW, cellH } = this.getCellDimensions();
    const colsVal = Math.max(1, this.cols());
    const rowsVal = Math.max(1, this.rows());

    const totalW = colsVal * cellW + (colsVal - 1) * 12 + 20;
    const totalH = rowsVal * cellH + (rowsVal - 1) * 12 + 20;
    const fit = computeFitCanvasTransform(totalW, totalH, gridContainer.clientWidth, gridContainer.clientHeight, 0.94, 0.05, 3.0);
    if (!fit) return;

    if (this.canvasAnimationTimeout) {
      clearTimeout(this.canvasAnimationTimeout);
    }

    this.isCanvasAnimating.set(true);

    requestAnimationFrame(() => {
      this.canvasZoom.set(fit.zoom);
      this.canvasPanX.set(fit.panX);
      this.canvasPanY.set(fit.panY);
    });

    this.canvasAnimationTimeout = setTimeout(() => {
      this.isCanvasAnimating.set(false);
      this.canvasAnimationTimeout = null;
    }, durationMs + 50);
  }

  centerOnSlot(slot: GridSlot): void {
    const gridContainer = document.querySelector('.monitoring-grid-container');
    if (!gridContainer) return;

    const { cellW, cellH } = this.getCellDimensions();
    const slotLeft = (slot.col - 1) * (cellW + 12) + 10;
    const slotTop = (slot.row - 1) * (cellH + 12) + 10;
    const slotW = slot.spanX * cellW + (slot.spanX - 1) * 12;
    const slotH = slot.spanY * cellH + (slot.spanY - 1) * 12;

    const slotCenterX = slotLeft + slotW / 2;
    const slotCenterY = slotTop + slotH / 2;

    const viewportW = gridContainer.clientWidth;
    const viewportH = gridContainer.clientHeight;

    const targetZoom = Math.max(0.6, Math.min(1.5, Math.min((viewportW * 0.75) / slotW, (viewportH * 0.75) / slotH)));

    const targetPanX = (viewportW / 2) - (slotCenterX * targetZoom);
    const targetPanY = (viewportH / 2) - (slotCenterY * targetZoom);

    const constrained = this.constrainPan(targetPanX, targetPanY, targetZoom);

    this.canvasZoom.set(targetZoom);
    this.canvasPanX.set(constrained.x);
    this.canvasPanY.set(constrained.y);
  }

  toggleRightPanel(): void {
    const willCollapse = !this.isRightPanelCollapsed();
    this.isRightPanelCollapsed.set(willCollapse);
    this.isCanvasAnimating.set(true);

    const gridContainer = document.querySelector('.monitoring-grid-container') as HTMLElement;
    const rightPanel = document.querySelector('.monitoring-right-panel') as HTMLElement;

    if (gridContainer && rightPanel) {
      const currentViewportW = gridContainer.clientWidth;
      const currentViewportH = gridContainer.clientHeight;
      const currentRightW = rightPanel.offsetWidth;

      // Calcular el ancho proyectado del viewport con base en el nuevo estado del panel
      const collapsedRightW = Math.max(38, Math.round(window.innerWidth * 0.025));
      const expandedRightW = Math.max(352, Math.min(512, Math.round(window.innerWidth * 0.30)));
      const deltaW = willCollapse ? (currentRightW - collapsedRightW) : (collapsedRightW - expandedRightW);
      const projectedViewportW = Math.max(100, currentViewportW + deltaW);

      const { cellW, cellH } = this.getCellDimensions();
      const colsVal = Math.max(1, this.cols());
      const rowsVal = Math.max(1, this.rows());
      const totalW = colsVal * cellW + (colsVal - 1) * 12 + 20;
      const totalH = rowsVal * cellH + (rowsVal - 1) * 12 + 20;

      if (totalW > 0 && totalH > 0 && projectedViewportW > 0 && currentViewportH > 0) {
        const padding = 0.94;
        const zoomToFitX = (projectedViewportW * padding) / totalW;
        const zoomToFitY = (currentViewportH * padding) / totalH;
        const targetZoom = Math.max(0.05, Math.min(3.0, zoomToFitX, zoomToFitY));

        const targetPanX = (projectedViewportW - totalW * targetZoom) / 2;
        const targetPanY = (currentViewportH - totalH * targetZoom) / 2;

        requestAnimationFrame(() => {
          this.canvasZoom.set(targetZoom);
          this.canvasPanX.set(targetPanX);
          this.canvasPanY.set(targetPanY);
        });
      }
    }

    if (this.canvasAnimationTimeout) {
      clearTimeout(this.canvasAnimationTimeout);
    }
    // Conclusión precisa y limpia en un solo movimiento sin rebote
    this.canvasAnimationTimeout = setTimeout(() => {
      this.isCanvasAnimating.set(false);
      this.canvasAnimationTimeout = null;
    }, 390);
  }

  // --- Sistema de Historial Undo/Redo para distribución, formato y eliminación de cámaras ---
  saveStateToHistory(): void {
    const slots = this.gridSlots().map(s => ({
      ...s,
      camera: s.camera ? { ...s.camera } : null
    }));
    const cols = this.cols();
    const rows = this.rows();
    this.pushToUndoStack({ slots, cols, rows });
  }

  pushToUndoStack(snapshot: CanvasStateSnapshot): void {
    this.undoStack.update(prev => [...prev, snapshot]);
    this.redoStack.set([]); // Limpiar la pila de Rehacer al realizar una nueva acción
  }

  undo(): void {
    const undo = this.undoStack();
    if (undo.length === 0) return;

    const prevSnapshot = undo[undo.length - 1];
    this.undoStack.update(prev => prev.slice(0, -1));

    // Guardar el estado actual en la pila de Rehacer antes de revertir
    const currentSnapshot: CanvasStateSnapshot = {
      slots: this.gridSlots().map(s => ({
        ...s,
        camera: s.camera ? { ...s.camera } : null
      })),
      cols: this.cols(),
      rows: this.rows()
    };
    this.redoStack.update(prev => [...prev, currentSnapshot]);

    // Restaurar estado anterior
    const restoredSlots = prevSnapshot.slots.map(s => ({
      ...s,
      camera: s.camera ? { ...s.camera } : null
    }));
    this.gridSlots.set(restoredSlots);
    this.cols.set(prevSnapshot.cols);
    this.rows.set(prevSnapshot.rows);

    this.recalculateGridDimensions(true);
    this.showToast('Cambio deshecho', 'warning');
  }

  redo(): void {
    const redo = this.redoStack();
    if (redo.length === 0) return;

    const nextSnapshot = redo[redo.length - 1];
    this.redoStack.update(prev => prev.slice(0, -1));

    // Guardar el estado actual en la pila de Deshacer antes de avanzar
    const currentSnapshot: CanvasStateSnapshot = {
      slots: this.gridSlots().map(s => ({
        ...s,
        camera: s.camera ? { ...s.camera } : null
      })),
      cols: this.cols(),
      rows: this.rows()
    };
    this.undoStack.update(prev => [...prev, currentSnapshot]);

    // Restaurar estado siguiente
    const restoredSlots = nextSnapshot.slots.map(s => ({
      ...s,
      camera: s.camera ? { ...s.camera } : null
    }));
    this.gridSlots.set(restoredSlots);
    this.cols.set(nextSnapshot.cols);
    this.rows.set(nextSnapshot.rows);

    this.recalculateGridDimensions(true);
    this.showToast('Cambio rehecho', 'primary');
  }

  // --- Manejo Global de Teclado (Delete / Suprimir para eliminación masiva, Ctrl+Z / Ctrl+Y para Undo/Redo) ---
  @HostListener('window:keydown', ['$event'])
  onGlobalKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable || target.closest('input, textarea, select, .modal, app-camera-detail-drawer, .drawer-container, [class*="drawer"]'))) {
      return;
    }

    // Ignorar atajos de monitoreo si hay drawer o modal abierto
    if (this.showCameraConfigDrawer() || this.showModal() || this.selectedModalEvent()) {
      this.ptzKeyboardController.stopAndReset();
      return;
    }

    // Tecla Delete / Suprimir -> Eliminar cámara(s) seleccionada(s)
    if (event.key === 'Delete' || event.key === 'Del') {
      if (this.selectedCanvasSlotIds().size > 0) {
        event.preventDefault();
        this.deleteSelectedCameras();
      }
    }

    // Ctrl + Z -> Deshacer (Undo)
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.shiftKey) {
      event.preventDefault();
      if (this.canUndo()) {
        this.undo();
      }
      return;
    }

    // Ctrl + Y o Ctrl + Shift + Z -> Rehacer (Redo)
    if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === 'y' || (event.shiftKey && event.key.toLowerCase() === 'z'))) {
      event.preventDefault();
      if (this.canRedo()) {
        this.redo();
      }
      return;
    }

    // Control PTZ por teclado (WASD + Z/X) con exactamente 1 cámara seleccionada y sin modificadores
    if (!event.ctrlKey && !event.metaKey && !event.altKey) {
      const ptzKey = mapKeyboardEventToPtzKey(event);
      const ptzCam = this.activePtzCamera();
      if (ptzKey && ptzCam && this.isPtzKeyboardEnabled()) {
        if (event.repeat) {
          event.preventDefault();
          return;
        }
        const handled = this.ptzKeyboardController.handleKeyDown(ptzCam.id, ptzKey, ptzCam.ptzMode);
        if (handled) {
          event.preventDefault();
        }
      }
    }
  }

  @HostListener('window:keyup', ['$event'])
  onGlobalKeyUp(event: KeyboardEvent): void {
    const ptzKey = mapKeyboardEventToPtzKey(event);
    if (ptzKey) {
      this.ptzKeyboardController.handleKeyUp(ptzKey);
    }
  }

  @HostListener('window:blur')
  onWindowBlur(): void {
    this.ptzKeyboardController.stopAndReset();
  }

  @HostListener('document:mousedown', ['$event'])
  onDocumentMouseDownForPtz(event: MouseEvent): void {
    if (!this.ptzPresetsMenu()) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('.ptz-presets-popover')) return;
    if (event.button === 0) {
      this.closePtzPresetsMenu();
    }
  }

  toggleLockSlot(slot: GridSlot): void {
    const backupSlots = this.gridSlots().map(s => ({ ...s }));
    const originalCols = this.cols();
    const originalRows = this.rows();

    this.pushToUndoStack({ slots: backupSlots, cols: originalCols, rows: originalRows });

    const targetSlot = this.gridSlots().find(s => s.id === slot.id);
    if (targetSlot) {
      targetSlot.isLocked = !targetSlot.isLocked;
      this.gridSlots.set([...this.gridSlots()]);
      this.showToast(
        targetSlot.isLocked
          ? `Posición de ${slot.camera?.name || 'canal'} bloqueada`
          : `Posición de ${slot.camera?.name || 'canal'} desbloqueada`,
        targetSlot.isLocked ? 'primary' : 'warning'
      );
    }
  }

  toggleCameraVisualization(slot: GridSlot, key: CameraVisualizationKey): void {
    const cam = slot.camera;
    if (!cam?.id || !this.canEditCameraVisualization()) return;
    if (this.pendingVisualizationCameraIds().has(cam.id)) return;

    const liveCam = this.cameraService.cameras().find(c => c.id === cam.id);
    const current = resolveCameraVisualization(liveCam?.visualizacion ?? cam.visualizacion);
    const payload = buildCameraVisualizationPatch(current, key);
    if (!payload) return;

    this.pendingVisualizationCameraIds.update(set => {
      const next = new Set(set);
      next.add(cam.id);
      return next;
    });

    this.cameraService
      .updateCameraVisualization(cam.id, payload)
      .pipe(
        finalize(() => {
          this.pendingVisualizationCameraIds.update(set => {
            const next = new Set(set);
            next.delete(cam.id);
            return next;
          });
        })
      )
      .subscribe({
        error: err => {
          this.logger.error('Error updating camera visualization:', err);
          this.showToast('No se pudo actualizar la visualización de la cámara', 'danger');
        }
      });
  }

  onCanvasMouseDown(event: MouseEvent): void {
    if (!this.isCanvasMode()) return;

    // ── Clic Derecho (button === 2 con umbral de arrastre > 5px) o Clic Central (button === 1): Paneo del Lienzo ───
    if (event.button === 2 || event.button === 1) {
      if (this.isCanvasPinned()) return;
      if (event.button === 1) {
        event.preventDefault();
      }

      const startX = event.clientX;
      const startY = event.clientY;
      const startPanX = this.canvasPanX();
      const startPanY = this.canvasPanY();
      const zoom = this.canvasZoom();
      let didPan = event.button === 1;

      if (didPan) {
        document.body.classList.add('is-panning-canvas');
        this.closePtzPresetsMenu();
      }

      const onMouseMove = (moveEvent: MouseEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;

        if (!didPan) {
          if (Math.hypot(dx, dy) <= 5) return;
          didPan = true;
          this.suppressNextContextMenu = true;
          this.closePtzPresetsMenu();
          document.body.classList.add('is-panning-canvas');
        }

        const targetPanX = startPanX + dx;
        const targetPanY = startPanY + dy;

        const constrained = this.constrainPan(targetPanX, targetPanY, zoom);
        this.canvasPanX.set(constrained.x);
        this.canvasPanY.set(constrained.y);
      };

      const onMouseUp = () => {
        document.body.classList.remove('is-panning-canvas');
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        window.removeEventListener('blur', onMouseUp);

        if (didPan && event.button === 2) {
          if (this.contextMenuSuppressTimer) {
            clearTimeout(this.contextMenuSuppressTimer);
          }
          this.contextMenuSuppressTimer = setTimeout(() => {
            this.suppressNextContextMenu = false;
            this.contextMenuSuppressTimer = null;
          }, 80);
        }
      };

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
      window.addEventListener('blur', onMouseUp, { once: true });
      return;
    }

    // ── Clic Izquierdo (button === 0): Recuadro de Selección por Arrastre ───
    if (event.button === 0) {
      // Limpiar filtro por texto del buscador superior al hacer clic en el lienzo
      if (this.eventSearchControl.value) {
        this.eventSearchControl.setValue('');
      }

      const target = event.target as HTMLElement;

      // No iniciar recuadro si se hace clic en un elemento interactivo o sobre una celda del grid
      if (target.closest('button, input, select, .feed-actions-dock, .feed-resize-handle, .canvas-control-dock, .canvas-minimap-container, .grid-cell-placeholder-vertical, .grid-cell-placeholder-wide, .grid-slot-cell')) {
        return;
      }

      const gridContainer = document.querySelector('.monitoring-grid-container') as HTMLElement;
      if (!gridContainer) return;

      const containerRect = gridContainer.getBoundingClientRect();
      const startX = event.clientX - containerRect.left + gridContainer.scrollLeft;
      const startY = event.clientY - containerRect.top + gridContainer.scrollTop;
      const clientStartX = event.clientX;
      const clientStartY = event.clientY;

      let hasMoved = false;

      const onMouseMove = (moveEvent: MouseEvent) => {
        const currentX = moveEvent.clientX - containerRect.left + gridContainer.scrollLeft;
        const currentY = moveEvent.clientY - containerRect.top + gridContainer.scrollTop;

        const dist = Math.hypot(moveEvent.clientX - clientStartX, moveEvent.clientY - clientStartY);
        if (dist > 4) {
          hasMoved = true;
          this.isBoxSelecting.set(true);
          document.body.classList.add('is-box-selecting');
        }

        if (!hasMoved) return;

        const x = Math.min(startX, currentX);
        const y = Math.min(startY, currentY);
        const width = Math.abs(currentX - startX);
        const height = Math.abs(currentY - startY);

        this.selectionBox.set({ x, y, width, height });

        // Intersección directa en coordenadas de pantalla mediante getBoundingClientRect
        const boxLeft = Math.min(clientStartX, moveEvent.clientX);
        const boxTop = Math.min(clientStartY, moveEvent.clientY);
        const boxRight = Math.max(clientStartX, moveEvent.clientX);
        const boxBottom = Math.max(clientStartY, moveEvent.clientY);

        const slotEls = gridContainer.querySelectorAll('.grid-slot-cell');
        const selectedIds = new Set<string>();

        slotEls.forEach(el => {
          const slotId = el.getAttribute('data-id');
          if (!slotId) return;

          const rect = el.getBoundingClientRect();
          const intersects = !(rect.right < boxLeft || rect.left > boxRight || rect.bottom < boxTop || rect.top > boxBottom);
          if (intersects) {
            selectedIds.add(slotId);
          }
        });

        this.selectedCanvasSlotIds.set(selectedIds);
      };

      const onMouseUp = () => {
        document.body.classList.remove('is-box-selecting');
        this.isBoxSelecting.set(false);
        this.selectionBox.set(null);

        // Si fue un clic simple sin arrastrar sobre el fondo neutro, limpiar la selección previa
        if (!hasMoved && !target.closest('.grid-slot-cell')) {
          this.selectedCanvasSlotIds.set(new Set());
        }

        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
      };

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    }
  }

  private zoomToPoint(nextZoom: number, clientX: number, clientY: number, containerEl?: HTMLElement | null): void {
    const minZoom = this.getMinZoom();
    const clampedZoom = Math.max(minZoom, Math.min(5.0, nextZoom));
    const currentZoom = this.canvasZoom();

    const targetEl = containerEl || (document.querySelector('.monitoring-grid-container') as HTMLElement);
    if (!targetEl) {
      this.canvasZoom.set(clampedZoom);
      return;
    }

    const rect = targetEl.getBoundingClientRect();
    const mouseX = clientX - rect.left;
    const mouseY = clientY - rect.top;

    const canvasX = (mouseX - this.canvasPanX()) / currentZoom;
    const canvasY = (mouseY - this.canvasPanY()) / currentZoom;

    const newPanX = mouseX - canvasX * clampedZoom;
    const newPanY = mouseY - canvasY * clampedZoom;

    const constrained = this.constrainPan(newPanX, newPanY, clampedZoom);

    this.canvasZoom.set(clampedZoom);
    this.canvasPanX.set(constrained.x);
    this.canvasPanY.set(constrained.y);
  }

  onCanvasWheel(event: WheelEvent): void {
    if (!this.isCanvasMode() || this.isCanvasPinned()) return;
    event.preventDefault();

    // Si no hay variación vertical relevante, ignorar
    if (event.deltaY === 0) return;

    let zoomDelta = 0;

    if (event.ctrlKey) {
      // Gesto pinch-to-zoom en touchpad/trackpad
      zoomDelta = -(event.deltaY) * 0.01;
    } else if (event.deltaMode === WheelEvent.DOM_DELTA_LINE || Math.abs(event.deltaY) >= 80) {
      // Rueda discreta de ratón físico (pasos estándar ±100, ±120 o DOM_DELTA_LINE)
      zoomDelta = event.deltaY < 0 ? 0.08 : -0.08;
    } else {
      // Scroll continuo suave de touchpad/trackpad: solo zoom progresivo proporcional, CERO desplazamiento de lienzo
      zoomDelta = -(event.deltaY) * 0.0012;
    }

    // Acotar el incremento unitario de zoom para garantizar transiciones fluidas y controladas
    zoomDelta = Math.max(-0.12, Math.min(0.12, zoomDelta));

    const currentZoom = this.canvasZoom();
    const nextZoom = currentZoom + zoomDelta;
    const gridContainer = (event.currentTarget || document.querySelector('.monitoring-grid-container')) as HTMLElement;
    this.zoomToPoint(nextZoom, event.clientX, event.clientY, gridContainer);
  }

  onCanvasContextMenu(event: MouseEvent): void {
    if (this.isCanvasMode()) {
      event.preventDefault();
      event.stopPropagation();
    }
    this.closePtzPresetsMenu();
  }

  onSharedSlotContextMenu(data: { slot: GridSlot; event: MouseEvent }): void {
    data.event.preventDefault();
    data.event.stopPropagation();
    if (this.suppressNextContextMenu) return;
    if (!data.slot.camera) return;

    this.selectedCanvasSlotIds.set(new Set([data.slot.id]));
    const canvasEl = this.monitoringCanvasElRef?.nativeElement;
    const rect = canvasEl?.getBoundingClientRect();
    const localX = rect ? data.event.clientX - rect.left + (canvasEl?.scrollLeft || 0) : data.event.clientX;
    const localY = rect ? data.event.clientY - rect.top + (canvasEl?.scrollTop || 0) : data.event.clientY;
    const boundsWidth = rect?.width ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
    const boundsHeight = rect?.height ?? (typeof window !== 'undefined' ? window.innerHeight : 720);

    this.openPtzPresetsMenu(data.slot.camera, localX, localY, { boundsWidth, boundsHeight, host: 'canvas' });
  }

  onFullscreenContextMenu(slot: GridSlot, event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (!slot.camera) return;

    const fsContainer = event.currentTarget as HTMLElement | null;
    const rect = fsContainer?.getBoundingClientRect();
    const localX = rect ? event.clientX - rect.left : event.clientX;
    const localY = rect ? event.clientY - rect.top : event.clientY;
    const boundsWidth = rect?.width ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
    const boundsHeight = rect?.height ?? (typeof window !== 'undefined' ? window.innerHeight : 720);

    this.openPtzPresetsMenu(slot.camera, localX, localY, { boundsWidth, boundsHeight, host: 'fullscreen' });
  }

  openPtzPresetsMenu(
    camera: Camera,
    x: number,
    y: number,
    options: { boundsWidth: number; boundsHeight: number; host: 'canvas' | 'fullscreen'; forceRefresh?: boolean }
  ): void {
    const { boundsWidth, boundsHeight, host, forceRefresh = false } = options;
    this.ptzPresetsReqSub?.unsubscribe();
    this.ptzPopoverFeedback.set(null);
    this.ptzSendingPresetToken.set(null);
    this.ptzPresetsError.set(null);
    this.ptzPresetsMenu.set({ camera, x, y, boundsWidth, boundsHeight, host });

    const cached = this.ptzPresetsCache.get(camera.id);
    if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 60_000) {
      this.ptzPresetsList.set(cached.presets);
      this.ptzPresetsClase.set(cached.clasePtz);
      this.ptzPresetsLoading.set(false);
      return;
    }

    this.ptzPresetsList.set([]);
    this.ptzPresetsClase.set(camera.ptzMode ?? null);
    this.ptzPresetsLoading.set(true);

    this.ptzPresetsReqSub = this.cameraService
      .getPtzPresets(camera.id)
      .pipe(finalize(() => this.ptzPresetsLoading.set(false)))
      .subscribe({
        next: (res) => {
          const presets = Array.isArray(res?.presets) ? res.presets : [];
          const clasePtz = res?.clase_ptz ?? camera.ptzMode ?? null;
          this.ptzPresetsCache.set(camera.id, { presets, clasePtz, fetchedAt: Date.now() });
          if (this.ptzPresetsMenu()?.camera.id === camera.id) {
            this.ptzPresetsList.set(presets);
            this.ptzPresetsClase.set(clasePtz);
          }
        },
        error: (err) => {
          this.logger.error('[Monitoreo] Error al obtener presets PTZ:', err);
          if (this.ptzPresetsMenu()?.camera.id === camera.id) {
            this.ptzPresetsError.set(err?.error?.detail || err?.message || 'No se pudieron obtener los presets PTZ.');
          }
        }
      });
  }

  refreshPtzPresetsMenu(event?: MouseEvent): void {
    event?.stopPropagation();
    if (this.ptzPresetsLoading()) return;
    const current = this.ptzPresetsMenu();
    if (!current) return;
    this.openPtzPresetsMenu(current.camera, current.x, current.y, {
      boundsWidth: current.boundsWidth,
      boundsHeight: current.boundsHeight,
      host: current.host,
      forceRefresh: true
    });
  }

  closePtzPresetsMenu(event?: MouseEvent): void {
    event?.stopPropagation();
    this.ptzPresetsReqSub?.unsubscribe();
    this.ptzPresetsMenu.set(null);
    this.ptzPresetsLoading.set(false);
    this.ptzPresetsError.set(null);
    this.ptzSendingPresetToken.set(null);
    this.ptzPopoverFeedback.set(null);
  }

  onPtzPresetCardClick(preset: PtzPreset, event: MouseEvent): void {
    event.stopPropagation();
    if (this.ptzSendingPresetToken() === preset.token) return;
    this.onSelectPtzPreset(preset);
  }

  onPtzPadPointerDown(key: PtzControlKey, event: PointerEvent): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const cam = this.activePtzCamera();
    if (!cam || !this.isPtzKeyboardEnabled()) return;
    if (!this.ptzPointerPressedKeys.has(key)) {
      this.ptzPointerPressedKeys.add(key);
      this.ptzKeyboardController.handleKeyDown(cam.id, key, cam.ptzMode);
    }
  }

  onPtzPadPointerUp(key: PtzControlKey, event: Event): void {
    event.stopPropagation();
    if (this.ptzPointerPressedKeys.delete(key)) {
      this.ptzKeyboardController.handleKeyUp(key);
    }
  }

  onSelectPtzPreset(preset: PtzPreset): void {
    const current = this.ptzPresetsMenu();
    if (!current || !preset?.token) return;

    const requestId = createPtzRequestId('preset');
    this.ptzSendingPresetToken.set(preset.token);
    this.ptzPopoverFeedback.set(null);
    this.ptzPendingRequestMeta.set(requestId, {
      comando: 'ptz_goto_preset',
      cameraId: current.camera.id,
      presetName: preset.name,
      presetToken: preset.token
    });

    const sent = this.websocketService.sendPtzGotoPreset(current.camera.id, preset.token, requestId);
    if (!sent) {
      this.ptzPendingRequestMeta.delete(requestId);
      this.ptzSendingPresetToken.set(null);
      this.showPtzPopoverFeedback('Sin conexión WebSocket para enviar el preset.', 'danger');
      this.showPtzHudFeedback('Sin conexión WebSocket para enviar el preset', 'danger');
    }
  }

  private handlePtzResult(result: PtzResultBody): void {
    const pendingMeta = result.request_id ? this.ptzPendingRequestMeta.get(result.request_id) : undefined;
    if (result.request_id) {
      this.ptzPendingRequestMeta.delete(result.request_id);
    }

    const menuCamId = this.ptzPresetsMenu()?.camera.id;
    const isForOpenPopover = !!menuCamId && menuCamId === result.camera_id;

    if (!result.ok) {
      const msg = result.error || result.codigo || 'Error ejecutando comando PTZ';
      if (result.comando === 'ptz_goto_preset') {
        this.ptzSendingPresetToken.set(null);
        if (isForOpenPopover) {
          this.showPtzPopoverFeedback(msg, 'danger');
        }
      }
      this.showPtzHudFeedback(msg, 'danger');
      return;
    }

    if (result.comando === 'ptz_goto_preset') {
      this.ptzSendingPresetToken.set(null);
      const label = pendingMeta?.presetName || (pendingMeta?.presetToken ? `#${pendingMeta.presetToken}` : 'preset');
      this.showPtzHudFeedback(`Preset "${label}" aplicado`, 'success');
      if (isForOpenPopover) {
        this.closePtzPresetsMenu();
      }
    }
  }

  private showPtzHudFeedback(text: string, type: 'success' | 'danger' | 'info'): void {
    if (this.ptzHudFeedbackTimer) {
      clearTimeout(this.ptzHudFeedbackTimer);
    }
    this.ptzHudFeedback.set({ text, type });
    this.ptzHudFeedbackTimer = setTimeout(() => {
      this.ptzHudFeedback.set(null);
      this.ptzHudFeedbackTimer = null;
    }, 3500);
  }

  private showPtzPopoverFeedback(text: string, type: 'success' | 'danger'): void {
    if (this.ptzPopoverFeedbackTimer) {
      clearTimeout(this.ptzPopoverFeedbackTimer);
    }
    this.ptzPopoverFeedback.set({ text, type });
    this.ptzPopoverFeedbackTimer = setTimeout(() => {
      this.ptzPopoverFeedback.set(null);
      this.ptzPopoverFeedbackTimer = null;
    }, 3500);
  }

  onMinimapMouseDown(event: MouseEvent): void {
    if (!this.isCanvasMode() || this.isCanvasPinned()) return;
    event.preventDefault();
    event.stopPropagation();

    const minimapArea = event.currentTarget as HTMLElement;
    const updatePan = (clientX: number, clientY: number) => {
      const rect = minimapArea.getBoundingClientRect();
      const relX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const relY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));

      const world = this.getMinimapWorldBounds();
      const canvasTargetX = world.minX + relX * world.width;
      const canvasTargetY = world.minY + relY * world.height;

      const gridContainer = document.querySelector('.monitoring-grid-container');
      if (!gridContainer) return;

      const zoom = this.canvasZoom();
      const viewportW = gridContainer.clientWidth;
      const viewportH = gridContainer.clientHeight;

      const targetPanX = -(canvasTargetX - (viewportW / zoom) / 2) * zoom;
      const targetPanY = -(canvasTargetY - (viewportH / zoom) / 2) * zoom;

      const constrained = this.constrainPan(targetPanX, targetPanY, zoom);
      this.canvasPanX.set(constrained.x);
      this.canvasPanY.set(constrained.y);
    };

    updatePan(event.clientX, event.clientY);

    const onMouseMove = (moveEvent: MouseEvent) => {
      updatePan(moveEvent.clientX, moveEvent.clientY);
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }

  getOptimalColumnsForCount(N: number): number {
    if (N <= 1) return 1;
    if (N <= 2) return 2;
    if (N <= 4) return 2;
    if (N <= 6) return 3;
    if (N <= 9) return 3;
    if (N <= 12) return 4;
    if (N <= 16) return 4;
    if (N <= 20) return 5;
    if (N <= 25) return 5;
    if (N <= 30) return 6;
    if (N <= 36) return 6;
    if (N <= 42) return 7;
    if (N <= 49) return 7;
    if (N <= 56) return 8;
    if (N <= 64) return 8;
    if (N <= 72) return 9;
    if (N <= 81) return 9;
    return Math.ceil(Math.sqrt(N * 1.2));
  }

  /**
   * Compacta y optimiza la distribución del lienzo eliminando huecos vacíos
   * y reorganizando todas las cámaras activas en una cuadrícula óptima balanceada (16:9 / cuadrada).
   */
  autoPackGrid(): void {
    const occupiedSlots = this.gridSlots().filter(s => s.camera !== null);
    if (occupiedSlots.length === 0) {
      this.showToast('No hay cámaras en el lienzo para compactar', 'warning');
      return;
    }

    this.saveStateToHistory();

    const N = occupiedSlots.length;
    const C = this.getOptimalColumnsForCount(N);
    const R = Math.max(1, Math.ceil(N / C));

    // Ordenar cámaras de forma natural (fila por fila, de izquierda a derecha) para preservar el orden visual
    const sortedCams = [...occupiedSlots].sort((a, b) => {
      if (a.row !== b.row) return a.row - b.row;
      return a.col - b.col;
    });

    const newSlots: GridSlot[] = sortedCams.map((slot, i) => {
      const col = (i % C) + 1;
      const row = Math.floor(i / C) + 1;
      return {
        ...slot,
        col,
        row,
        spanX: 1,
        spanY: 1
      };
    });

    this.gridSlots.set(newSlots);
    this.recalculateGridDimensions(true);
    this.showToast(`Lienzo optimizado y compactado (${C}x${R})`, 'success');
  }

  recalculateGridDimensions(animate: boolean = false): void {
    this.compressGrid();

    const slots = this.gridSlots();
    const occupied = slots.filter(s => s.camera !== null);
    if (occupied.length === 0) {
      this.cols.set(1);
      this.rows.set(1);
      if (animate) {
        this.animateFitCanvas();
      } else {
        this.resetCanvas();
      }
      return;
    }

    const dims = this.getDimensionsForArray(occupied);
    this.cols.set(dims.cols);
    this.rows.set(dims.rows);

    if (animate) {
      this.animateFitCanvas();
    } else {
      // Ajustar zoom actual si el lienzo se encoge y excede el zoom mínimo dinámico
      const minZoom = this.getMinZoom();
      if (this.canvasZoom() < minZoom) {
        this.canvasZoom.set(minZoom);
        const constrained = this.constrainPan(this.canvasPanX(), this.canvasPanY(), minZoom);
        this.canvasPanX.set(constrained.x);
        this.canvasPanY.set(constrained.y);
      }
    }

    setTimeout(() => this.setupOffscreenObserver(), animate ? 550 : 120);
  }

  compressGrid(): void {
    const slots = this.gridSlots();
    const occupiedSlots = slots.filter(s => s.camera !== null);

    if (occupiedSlots.length === 0) {
      this.gridSlots.set([
        { id: 'slot-1-1', camera: null, col: 1, row: 1, spanX: 1, spanY: 1 }
      ]);
      this.cols.set(1);
      this.rows.set(1);
      return;
    }

    // 1. Desplazar columnas hacia la izquierda si hay columnas vacías intermedias o iniciales
    let changed = true;
    while (changed) {
      changed = false;
      const maxCol = Math.max(...occupiedSlots.map(s => s.col + s.spanX - 1));
      for (let c = 1; c <= maxCol; c++) {
        const colHasCamera = occupiedSlots.some(s => s.col <= c && (s.col + s.spanX - 1) >= c);
        if (!colHasCamera) {
          occupiedSlots.forEach(s => {
            if (s.col > c) s.col -= 1;
          });
          changed = true;
          break;
        }
      }
    }

    // 2. Desplazar filas hacia arriba si hay filas vacías intermedias o iniciales
    changed = true;
    while (changed) {
      changed = false;
      const maxRow = Math.max(...occupiedSlots.map(s => s.row + s.spanY - 1));
      for (let r = 1; r <= maxRow; r++) {
        const rowHasCamera = occupiedSlots.some(s => s.row <= r && (s.row + s.spanY - 1) >= r);
        if (!rowHasCamera) {
          occupiedSlots.forEach(s => {
            if (s.row > r) s.row -= 1;
          });
          changed = true;
          break;
        }
      }
    }

    const finalCols = Math.max(1, ...occupiedSlots.map(s => s.col + s.spanX - 1));
    const finalRows = Math.max(1, ...occupiedSlots.map(s => s.row + s.spanY - 1));

    this.gridSlots.set(occupiedSlots);
    this.cols.set(finalCols);
    this.rows.set(finalRows);
  }

  // Resuelve solapamientos desplazando celdas en orden de lectura concéntrico para mantener cuadrículas proporcionadas
  resolveOverlapConflicts(activeCam: GridSlot): void {
    const slots = this.gridSlots();
    this.resolveOverlapConflictsForArray(activeCam, slots);
    this.gridSlots.set([...slots]);
  }

  private resolveOverlapConflictsForArray(activeCam: GridSlot, slots: GridSlot[]): void {
    const occupied = new Set<string>();
    const colsLimit = Math.max(1, this.cols());

    // Marcar espacio de la cámara activa
    const startC = activeCam.col;
    const startR = activeCam.row;
    const spanX = activeCam.spanX;
    const spanY = activeCam.spanY;
    for (let r = startR; r < startR + spanY; r++) {
      for (let c = startC; c < startC + spanX; c++) {
        occupied.add(`${r},${c}`);
      }
    }

    // Filtrar y ordenar el resto de cámaras activas
    const otherCams = slots.filter(s => s.id !== activeCam.id && s.camera !== null);
    otherCams.sort((a, b) => {
      if (a.row !== b.row) return a.row - b.row;
      return a.col - b.col;
    });

    otherCams.forEach(cam => {
      let col = cam.col;
      let row = cam.row;
      const cSpanX = cam.spanX;
      const cSpanY = cam.spanY;

      // Comprobar si cabe en su posición actual sin colisionar con lo ya reservado y respetando el límite
      let fitsCurrent = true;
      const maxAllowedCol = Math.max(colsLimit, cSpanX);
      for (let r = row; r < row + cSpanY; r++) {
        for (let c = col; c < col + cSpanX; c++) {
          if (c > maxAllowedCol || occupied.has(`${r},${c}`)) {
            fitsCurrent = false;
            break;
          }
        }
        if (!fitsCurrent) break;
      }

      if (!fitsCurrent) {
        let found = false;
        let checkRow = 1;
        let checkCol = 1;

        while (!found && checkRow < 1000) {
          if (this.doesSlotFit(checkCol, checkRow, cSpanX, cSpanY, occupied, colsLimit)) {
            col = checkCol;
            row = checkRow;
            found = true;
          } else {
            checkCol++;
            if (checkCol > colsLimit) {
              checkCol = 1;
              checkRow++;
            }
          }
        }
      }

      // Asignar nuevas coordenadas y marcar como ocupado
      cam.col = col;
      cam.row = row;
      for (let r = row; r < row + cSpanY; r++) {
        for (let c = col; c < col + cSpanX; c++) {
          occupied.add(`${r},${c}`);
        }
      }
    });
  }

  // Resuelve solapamientos para arrastres grupales garantizando que las cámaras del grupo mantengan su posición exacta
  private resolveGroupOverlapConflicts(groupSlots: GridSlot[], slots: GridSlot[]): void {
    const occupied = new Set<string>();
    const colsLimit = Math.max(1, this.cols());
    const groupSlotIdSet = new Set(groupSlots.map(s => s.id));

    // 1. Reservar el espacio exacto de todas las cámaras del grupo
    groupSlots.forEach(gSlot => {
      for (let r = gSlot.row; r < gSlot.row + gSlot.spanY; r++) {
        for (let c = gSlot.col; c < gSlot.col + gSlot.spanX; c++) {
          occupied.add(`${r},${c}`);
        }
      }
    });

    // 2. Ordenar las cámaras ajenas al grupo para mantener estabilidad
    const nonGroupCams = slots.filter(s => !groupSlotIdSet.has(s.id) && s.camera !== null);
    nonGroupCams.sort((a, b) => {
      if (a.row !== b.row) return a.row - b.row;
      return a.col - b.col;
    });

    // 3. Reubicar únicamente las cámaras ajenas que colisionan con las reservadas por el grupo
    nonGroupCams.forEach(cam => {
      let col = cam.col;
      let row = cam.row;
      const cSpanX = cam.spanX;
      const cSpanY = cam.spanY;

      let fitsCurrent = true;
      const maxAllowedCol = Math.max(colsLimit, cSpanX);
      for (let r = row; r < row + cSpanY; r++) {
        for (let c = col; c < col + cSpanX; c++) {
          if (c > maxAllowedCol || occupied.has(`${r},${c}`)) {
            fitsCurrent = false;
            break;
          }
        }
        if (!fitsCurrent) break;
      }

      if (!fitsCurrent) {
        let found = false;
        let checkRow = 1;
        let checkCol = 1;

        while (!found && checkRow < 1000) {
          if (this.doesSlotFit(checkCol, checkRow, cSpanX, cSpanY, occupied, colsLimit)) {
            col = checkCol;
            row = checkRow;
            found = true;
          } else {
            checkCol++;
            if (checkCol > colsLimit) {
              checkCol = 1;
              checkRow++;
            }
          }
        }
      }

      cam.col = col;
      cam.row = row;
      for (let r = row; r < row + cSpanY; r++) {
        for (let c = col; c < col + cSpanX; c++) {
          occupied.add(`${r},${c}`);
        }
      }
    });
  }

  private getDimensionsForArray(slots: GridSlot[]): { cols: number; rows: number } {
    let maxCol = 1;
    let maxRow = 1;
    slots.forEach(s => {
      const endCol = s.col + s.spanX - 1;
      const endRow = s.row + s.spanY - 1;
      if (endCol > maxCol) maxCol = endCol;
      if (endRow > maxRow) maxRow = endRow;
    });
    return { cols: maxCol, rows: maxRow };
  }

  private doesSlotFit(col: number, row: number, spanX: number, spanY: number, occupied: Set<string>, colsLimit: number): boolean {
    const maxCol = Math.max(colsLimit, spanX);
    for (let r = row; r < row + spanY; r++) {
      for (let c = col; c < col + spanX; c++) {
        if (c > maxCol || occupied.has(`${r},${c}`)) {
          return false;
        }
      }
    }
    return true;
  }

  readonly visibleGridSlots = computed(() => {
    const slots = this.gridSlots();
    const totalCols = this.cols();
    const totalRows = this.rows();

    const cells: (GridSlot & { isEmpty: boolean })[] = [];
    const occupiedSet = new Set<string>();

    slots.forEach(s => {
      for (let r = s.row; r < s.row + s.spanY; r++) {
        for (let c = s.col; c < s.col + s.spanX; c++) {
          occupiedSet.add(`${r},${c}`);
        }
      }
      cells.push({ ...s, isEmpty: s.camera === null });
    });

    for (let r = 1; r <= totalRows; r++) {
      for (let c = 1; c <= totalCols; c++) {
        const key = `${r},${c}`;
        if (!occupiedSet.has(key)) {
          cells.push({
            id: `empty-${c}-${r}`,
            camera: null,
            col: c,
            row: r,
            spanX: 1,
            spanY: 1,
            isEmpty: true
          });
          occupiedSet.add(key);
        }
      }
    }

    // Retornar celdas en orden estable sin re-ordenar el DOM para evitar desconexiones/recargas del pipeline de video
    return cells;
  });

  // --- Manejador Inteligente: Clic de Selección vs Arrastre de Reordenamiento ---
  onSlotMouseDown(slot: GridSlot, event: MouseEvent, index: number): void {
    if (!slot.camera) return;
    if (event.button !== 0) return; // Solo clic izquierdo

    // Detener propagación para evitar que el mousedown del slot active el recuadro de selección del lienzo
    event.stopPropagation();

    const targetEl = event.target as HTMLElement;
    if (targetEl.closest('.feed-actions-dock') || targetEl.closest('.feed-resize-handle') || targetEl.closest('button') || targetEl.closest('input')) {
      return;
    }

    const startX = event.clientX;
    const startY = event.clientY;
    let isDragActivated = false;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const dist = Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY);
      if (dist >= 5 && !isDragActivated) {
        isDragActivated = true;
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
        if (!slot.isLocked) {
          this.initDrag(slot, event, index);
        }
      }
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);

      // Si no hubo movimiento (clic simple): Seleccionar / alternar selección de esta cámara
      if (!isDragActivated) {
        // Limpiar el buscador de texto superior al hacer clic sobre cualquier cámara
        if (this.eventSearchControl.value) {
          this.eventSearchControl.setValue('');
        }

        const currentSelected = new Set(this.selectedCanvasSlotIds());
        if (event.ctrlKey || event.shiftKey) {
          if (currentSelected.has(slot.id)) {
            currentSelected.delete(slot.id);
          } else {
            currentSelected.add(slot.id);
          }
        } else {
          if (currentSelected.has(slot.id) && currentSelected.size === 1) {
            currentSelected.clear();
          } else {
            currentSelected.clear();
            currentSelected.add(slot.id);
          }
        }
        this.selectedCanvasSlotIds.set(currentSelected);
      }
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }

  // --- Arrastre por Mousedown con Clonación Ghost y Detección de Destino (Individual y en Grupo) ---
  initDrag(slot: GridSlot, event: MouseEvent, index: number): void {
    if (this.isCanvasPinned()) {
      return;
    }
    if (slot.isLocked) {
      return;
    }
    const targetEl = event.target as HTMLElement;
    if (targetEl.closest('.feed-actions-dock') || targetEl.closest('.feed-resize-handle') || targetEl.closest('button') || targetEl.closest('input')) {
      return;
    }

    // Arrastrar únicamente con clic izquierdo
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();

    const startX = event.clientX;
    const startY = event.clientY;

    const cellEl = targetEl.closest('.grid-slot-cell') as HTMLElement;
    if (!cellEl) return;

    // GUARDAR ESTADO ORIGINAL PARA PREVIEWS TEMPORALES
    const backupSlots = this.gridSlots().map(s => ({ ...s }));
    const originalCols = this.cols();
    const originalRows = this.rows();

    // Detección de arrastre en grupo si la celda pertenece a una multiselección activa
    const selectedIds = this.selectedCanvasSlotIds();
    const isSlotInSelection = selectedIds.has(slot.id);
    const groupSlots = (isSlotInSelection && selectedIds.size > 1)
      ? backupSlots.filter(s => selectedIds.has(s.id) && !s.isLocked && s.camera !== null)
      : [slot];
    const isGroup = groupSlots.length > 1;
    this.isGroupDragging.set(isGroup);

    // Contenedor maestro de clones Ghost acelerado por GPU (translate3d) para seguimiento 1:1 del cursor
    const ghostContainer = document.createElement('div');
    ghostContainer.className = 'ghost-multi-drag-container';
    ghostContainer.style.position = 'fixed';
    ghostContainer.style.left = '0px';
    ghostContainer.style.top = '0px';
    ghostContainer.style.width = '0px';
    ghostContainer.style.height = '0px';
    ghostContainer.style.pointerEvents = 'none';
    ghostContainer.style.zIndex = '99999';
    ghostContainer.style.willChange = 'transform';
    ghostContainer.style.transform = 'translate3d(0px, 0px, 0px)';

    groupSlots.forEach(gSlot => {
      const gCellEl = document.querySelector(`.grid-slot-cell[data-id="${gSlot.id}"]`) as HTMLElement;
      if (gCellEl) {
        const gRect = gCellEl.getBoundingClientRect();
        const clone = gCellEl.cloneNode(true) as HTMLElement;
        clone.classList.add('ghost-drag-card');
        clone.style.position = 'absolute';
        clone.style.width = `${gRect.width}px`;
        clone.style.height = `${gRect.height}px`;
        clone.style.left = `${gRect.left}px`;
        clone.style.top = `${gRect.top}px`;
        clone.style.margin = '0px';
        clone.style.transition = 'none';
        clone.style.willChange = 'transform';
        clone.style.pointerEvents = 'none';
        clone.style.opacity = '0.88';
        clone.style.boxShadow = '0 20px 40px rgba(0, 0, 0, 0.6)';
        clone.style.border = '2px solid var(--primary)';
        clone.style.borderRadius = '0.6rem';
        clone.querySelectorAll('.feed-actions-dock, .feed-resize-handle').forEach(el => el.remove());
        ghostContainer.appendChild(clone);
      }
    });

    document.body.appendChild(ghostContainer);
    this.draggingSlotId.set(slot.id);
    document.body.classList.add('grabbing-active');

    const groupSlotIdSet = new Set(groupSlots.map(s => s.id));
    const groupDeltas = groupSlots.map(s => ({
      id: s.id,
      dCol: s.col - slot.col,
      dRow: s.row - slot.row,
      spanX: s.spanX,
      spanY: s.spanY
    }));

    let lastTargetKey = '';
    let finalSlots = [...backupSlots];
    let hoverSuccess = false;
    let pendingExpanderDrop: 'column' | 'row' | 'both' | null = null;
    let lastHoverTargetCol = 1;
    let lastHoverTargetRow = 1;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;

      // Actualizar posición fluida por GPU sin reflows ni transiciones CSS en cada frame
      ghostContainer.style.transform = `translate3d(${dx}px, ${dy}px, 0px)`;

      const wrapperEl = document.querySelector('.monitoring-grid-canvas-wrapper') as HTMLElement;
      if (!wrapperEl) return;
      const wrapperRect = wrapperEl.getBoundingClientRect();

      const isOutside = (
        moveEvent.clientX < wrapperRect.left - 200 ||
        moveEvent.clientX > wrapperRect.right + 200 ||
        moveEvent.clientY < wrapperRect.top - 200 ||
        moveEvent.clientY > wrapperRect.bottom + 200
      );

      if (!isOutside) {
        const { cellW, cellH } = this.getCellDimensions();
        const gap = 12;
        const zoom = this.isCanvasMode() ? this.canvasZoom() : 1.0;

        const localX = (moveEvent.clientX - wrapperRect.left) / zoom;
        const localY = (moveEvent.clientY - wrapperRect.top) / zoom;

        const rawCol = Math.floor(localX / (cellW + gap)) + 1;
        const rawRow = Math.floor(localY / (cellH + gap)) + 1;

        let anchorCol = Math.max(1, rawCol);
        let anchorRow = Math.max(1, rawRow);

        // Si es arrastre en grupo, calibrar para que ninguna celda quede con col < 1 o row < 1
        if (isGroup) {
          const minGroupCol = Math.min(...groupDeltas.map(d => anchorCol + d.dCol));
          const minGroupRow = Math.min(...groupDeltas.map(d => anchorRow + d.dRow));
          if (minGroupCol < 1) anchorCol += (1 - minGroupCol);
          if (minGroupRow < 1) anchorRow += (1 - minGroupRow);
        }

        // Calcular el límite máximo que ocupará la selección (individual o grupo)
        const maxGroupCol = isGroup ? Math.max(...groupDeltas.map(d => anchorCol + d.dCol + d.spanX - 1)) : (anchorCol + slot.spanX - 1);
        const maxGroupRow = isGroup ? Math.max(...groupDeltas.map(d => anchorRow + d.dRow + d.spanY - 1)) : (anchorRow + slot.spanY - 1);

        const isExpandingCols = maxGroupCol > originalCols;
        const isExpandingRows = maxGroupRow > originalRows;

        let type: 'cell' | 'vertical-expander' | 'horizontal-expander' | 'both-expanders' = 'cell';
        if (isExpandingCols && isExpandingRows) {
          type = 'both-expanders';
        } else if (isExpandingCols) {
          type = 'vertical-expander';
        } else if (isExpandingRows) {
          type = 'horizontal-expander';
        } else {
          type = 'cell';
        }

        lastHoverTargetCol = anchorCol;
        lastHoverTargetRow = anchorRow;

        const targetKey = `${type}-${anchorCol}-${anchorRow}-${maxGroupCol}-${maxGroupRow}`;

        if (targetKey !== lastTargetKey) {
          lastTargetKey = targetKey;

          if (isExpandingCols || isExpandingRows) {
            // El grupo o celda está extendiendo la cuadrícula en filas, columnas o ambas
            this.cols.set(Math.max(originalCols, maxGroupCol));
            this.rows.set(Math.max(originalRows, maxGroupRow));

            const tempSlots = backupSlots.map(s => ({ ...s }));
            if (isGroup) {
              const updatedGroupSlots: GridSlot[] = [];
              groupDeltas.forEach(d => {
                const gSlot = tempSlots.find(s => s.id === d.id);
                if (gSlot) {
                  gSlot.col = anchorCol + d.dCol;
                  gSlot.row = anchorRow + d.dRow;
                  updatedGroupSlots.push(gSlot);
                }
              });
              this.resolveGroupOverlapConflicts(updatedGroupSlots, tempSlots);
              this.draggingDropTargets.set(groupDeltas.map(d => ({
                col: anchorCol + d.dCol,
                row: anchorRow + d.dRow,
                spanX: d.spanX,
                spanY: d.spanY,
                isValid: true
              })));
            } else {
              const dragSlot = tempSlots.find(s => s.id === slot.id);
              if (dragSlot) {
                dragSlot.col = anchorCol;
                dragSlot.row = anchorRow;
                this.resolveOverlapConflictsForArray(dragSlot, tempSlots);
              }
              this.draggingDropTargets.set([{
                col: anchorCol,
                row: anchorRow,
                spanX: slot.spanX,
                spanY: slot.spanY,
                isValid: true
              }]);
            }

            finalSlots = tempSlots;
            hoverSuccess = true;
            pendingExpanderDrop = (isExpandingCols && isExpandingRows) ? 'both' : (isExpandingCols ? 'column' : 'row');
            this.activeHoveredExpander.set(pendingExpanderDrop);
            return;
          }

          // Dentro de los límites originales de la cuadrícula
          this.cols.set(originalCols);
          this.rows.set(originalRows);
          this.activeHoveredExpander.set(null);
          pendingExpanderDrop = null;

          if (anchorCol === slot.col && anchorRow === slot.row) {
            finalSlots = [...backupSlots];
            hoverSuccess = false;
            this.draggingDropTargets.set([]);
            return;
          }

          const tempSlots = backupSlots.map(s => ({ ...s }));
          let validHover = false;

          if (!isGroup) {
            // Arrastre individual interno
            const dragSlot = tempSlots.find(s => s.id === slot.id);
            if (!dragSlot) return;

            let dropTargetRect = {
              col: anchorCol,
              row: anchorRow,
              spanX: slot.spanX,
              spanY: slot.spanY,
              isSwap: false
            };

            const overlapsLocked = backupSlots.some(s =>
              s.isLocked && s.id !== slot.id &&
              anchorCol < s.col + s.spanX && anchorCol + slot.spanX > s.col &&
              anchorRow < s.row + s.spanY && anchorRow + slot.spanY > s.row
            );

            if (!overlapsLocked) {
              const targetSlotInBackup = backupSlots.find(s =>
                s.camera !== null &&
                anchorCol >= s.col && anchorCol < s.col + s.spanX &&
                anchorRow >= s.row && anchorRow < s.row + s.spanY
              );

              if (targetSlotInBackup && targetSlotInBackup.id !== slot.id) {
                const hoverSlot = tempSlots.find(s => s.id === targetSlotInBackup.id);
                if (hoverSlot) {
                  const tempCol = dragSlot.col;
                  const tempRow = dragSlot.row;
                  dragSlot.col = hoverSlot.col;
                  dragSlot.row = hoverSlot.row;
                  hoverSlot.col = tempCol;
                  hoverSlot.row = tempRow;

                  this.resolveOverlapConflictsForArray(dragSlot, tempSlots);
                  validHover = true;
                  dropTargetRect = {
                    col: targetSlotInBackup.col,
                    row: targetSlotInBackup.row,
                    spanX: targetSlotInBackup.spanX,
                    spanY: targetSlotInBackup.spanY,
                    isSwap: true
                  };
                }
              } else {
                dragSlot.col = anchorCol;
                dragSlot.row = anchorRow;
                this.resolveOverlapConflictsForArray(dragSlot, tempSlots);
                validHover = true;
              }
            }

            if (validHover) {
              finalSlots = tempSlots;
              hoverSuccess = true;
              this.draggingDropTargets.set([{
                ...dropTargetRect,
                isValid: true
              }]);
            } else {
              finalSlots = [...backupSlots];
              hoverSuccess = false;
              this.draggingDropTargets.set([]);
            }
          } else {
            // Arrastre en grupo interno
            const overlapsLocked = backupSlots.some(s =>
              s.isLocked && !groupSlotIdSet.has(s.id) &&
              groupDeltas.some(d => {
                const c = anchorCol + d.dCol;
                const r = anchorRow + d.dRow;
                return c < s.col + s.spanX && c + d.spanX > s.col &&
                  r < s.row + s.spanY && r + d.spanY > s.row;
              })
            );

            if (!overlapsLocked) {
              const updatedGroupSlots: GridSlot[] = [];
              groupDeltas.forEach(d => {
                const gSlot = tempSlots.find(s => s.id === d.id);
                if (gSlot) {
                  gSlot.col = anchorCol + d.dCol;
                  gSlot.row = anchorRow + d.dRow;
                  updatedGroupSlots.push(gSlot);
                }
              });

              // Resolver conflictos con las celdas ajenas respetando el grupo intacto
              this.resolveGroupOverlapConflicts(updatedGroupSlots, tempSlots);

              validHover = true;
            }

            if (validHover) {
              finalSlots = tempSlots;
              hoverSuccess = true;
              this.draggingDropTargets.set(groupDeltas.map(d => ({
                col: anchorCol + d.dCol,
                row: anchorRow + d.dRow,
                spanX: d.spanX,
                spanY: d.spanY,
                isValid: true
              })));
            } else {
              finalSlots = [...backupSlots];
              hoverSuccess = false;
              this.draggingDropTargets.set([]);
            }
          }
        }
      } else {
        if (lastTargetKey !== '') {
          lastTargetKey = '';
          this.cols.set(originalCols);
          this.rows.set(originalRows);
          finalSlots = [...backupSlots];
          hoverSuccess = false;
          pendingExpanderDrop = null;
          this.activeHoveredExpander.set(null);
          this.draggingDropTargets.set([]);
        }
      }
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);

      if (ghostContainer && ghostContainer.parentNode) {
        ghostContainer.parentNode.removeChild(ghostContainer);
      }

      document.body.classList.remove('grabbing-active');
      this.draggingSlotId.set(null);
      this.isGroupDragging.set(false);
      this.activeHoveredExpander.set(null);
      this.draggingDropTargets.set([]);

      if (hoverSuccess) {
        this.pushToUndoStack({ slots: backupSlots, cols: originalCols, rows: originalRows });
        this.gridSlots.set(finalSlots);
        this.recalculateGridDimensions(true);
        this.swapPulseSlotId.set(slot.id);
        setTimeout(() => this.swapPulseSlotId.set(null), 1000);
        this.showToast(isGroup ? `${groupSlots.length} cámaras reubicadas en grupo` : 'Distribución de canales reordenada', 'primary');
      } else {
        this.cols.set(originalCols);
        this.rows.set(originalRows);
        this.gridSlots.set(backupSlots);
        this.recalculateGridDimensions(true);
        this.showToast('Reordenamiento cancelado', 'warning');
      }
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }

  // --- Redimensionamiento suave por spans con previsualización temporal en tiempo real ---
  initResize(slot: GridSlot, event: MouseEvent, cardEl: HTMLElement): void {
    if (this.isCanvasPinned()) {
      return;
    }
    // Redimensionar únicamente con clic izquierdo
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    this.resizingSlotId.set(slot.id);

    const startX = event.clientX;
    const startWidth = cardEl.offsetWidth;

    const gridContainer = cardEl.closest('.monitoring-grid-container') as HTMLElement;
    const gridContainerRect = gridContainer.getBoundingClientRect();

    // GUARDAR ESTADO ORIGINAL PARA PREVIEWS TEMPORALES
    const backupSlots = this.gridSlots().map(s => ({ ...s }));
    const originalCols = this.cols();
    const originalRows = this.rows();

    const { cellW: initialCellW } = this.getCellDimensions();

    const panXVal = this.isCanvasMode() ? this.canvasPanX() : 0;
    const zoomVal = this.isCanvasMode() ? this.canvasZoom() : 1.0;

    // Calcular la posición inicial izquierda del card en pantalla (incluyendo pan y zoom)
    const initialCardLeft = gridContainerRect.left + panXVal + (10 + (slot.col - 1) * (initialCellW + 12)) * zoomVal;
    const handleOffset = startX - (initialCardLeft + startWidth * zoomVal);

    let lastSpanX = slot.spanX;
    let finalSlots = [...backupSlots];

    // Elevar temporalmente la capa de pintura (z-index) para que se dibuje por encima del resto
    cardEl.style.zIndex = '100';

    const onMouseMove = (moveEvent: MouseEvent) => {
      const colsVal = this.cols();
      const rowsVal = this.rows();

      const { cellW, cellH } = this.getCellDimensions();

      const currentGridRect = gridContainer.getBoundingClientRect();
      const currentPanX = this.isCanvasMode() ? this.canvasPanX() : 0;
      const currentZoom = this.isCanvasMode() ? this.canvasZoom() : 1.0;
      const currentCardLeft = currentGridRect.left + currentPanX + (10 + (slot.col - 1) * (cellW + 12)) * currentZoom;

      // Medir la distancia horizontal del cursor en espacio de lienzo (canvas space)
      const newWidth = Math.max(cellW, (moveEvent.clientX - handleOffset - currentCardLeft) / currentZoom);
      const newHeight = newWidth * (cellH / cellW);

      // Sensibilidad de redimensionamiento: Se activa al cruzar el 20% de la celda adyacente (en vez del 50%)
      const triggerThreshold = 0.2;
      const spanX = Math.max(1, Math.floor((newWidth + 12 - triggerThreshold * cellW) / (cellW + 12)) + 1);
      const spanY = spanX; // Enforzar escalamiento simétrico (1x1, 2x2, 3x3)

      const overlapsLocked = backupSlots.some(s =>
        s.isLocked && s.id !== slot.id &&
        slot.col < s.col + s.spanX && slot.col + spanX > s.col &&
        slot.row < s.row + s.spanY && slot.row + spanY > s.row
      );

      if (spanX !== lastSpanX && !overlapsLocked) {
        lastSpanX = spanX;

        const tempSlots = backupSlots.map(s => ({ ...s }));
        const dragSlot = tempSlots.find(s => s.id === slot.id);

        if (dragSlot) {
          dragSlot.spanX = spanX;
          dragSlot.spanY = spanY;
          this.resolveOverlapConflictsForArray(dragSlot, tempSlots);

          const dims = this.getDimensionsForArray(tempSlots);
          this.cols.set(dims.cols);
          this.rows.set(dims.rows);
          this.gridSlots.set(tempSlots);
          finalSlots = tempSlots;
        }
      }

      let finalWidth = newWidth;
      let finalHeight = newHeight;
      if (overlapsLocked) {
        finalWidth = lastSpanX * cellW + (lastSpanX - 1) * 12;
        finalHeight = finalWidth * (cellH / cellW);
      }

      cardEl.style.width = `${finalWidth}px`;
      cardEl.style.height = `${finalHeight}px`;
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);

      this.resizingSlotId.set(null);

      // Restablecer el z-index y los estilos inline para delegar el posicionamiento final a Angular
      cardEl.style.zIndex = '';
      cardEl.style.width = '';
      cardEl.style.height = '';

      const hasChanged = lastSpanX !== slot.spanX || finalSlots.some((s, idx) => s.col !== backupSlots[idx].col || s.row !== backupSlots[idx].row);
      if (hasChanged) {
        this.pushToUndoStack({ slots: backupSlots, cols: originalCols, rows: originalRows });
      }

      // Confirmar el cambio de redimensionamiento final forzando un clon del array final para reactividad
      this.gridSlots.set([...finalSlots]);
      this.recalculateGridDimensions(true);
      this.showToast(`Grid ajustado: Cámara redimensionada a ${lastSpanX}x${lastSpanX}`, 'primary');
    };

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }

  // --- Acciones de Feed Individual (Delegadas a MonitoringStreamService) ---
  toggleAiOverlay(cameraName: string): void {
    this.streamService.toggleAiOverlay(cameraName);
  }

  toggleFeedPause(cameraName: string): void {
    const isResumed = this.streamService.toggleFeedPause(cameraName);
    this.showToast(isResumed ? `Feed de ${cameraName} reanudado` : `Feed de ${cameraName} pausado`, 'warning');
  }

  isFeedPaused(cameraName: string): boolean {
    return this.streamService.isFeedPaused(cameraName);
  }

  toggleRecording(cameraName: string): void {
    const isStarted = this.streamService.toggleRecording(cameraName);
    this.showToast(isStarted ? `🔴 Grabando feed histórico de ${cameraName}` : `💾 Grabación de ${cameraName} guardada exitosamente`, isStarted ? 'danger' : 'success');
  }

  takeSnapshot(slotOrName: GridSlot | string): void {
    let slot: GridSlot | undefined;
    if (typeof slotOrName === 'string') {
      slot = this.gridSlots().find(s => s.camera?.name === slotOrName);
    } else {
      slot = slotOrName;
    }
    if (!slot || !slot.camera) return;

    const isPlayback = this.isSlotInPlaybackMode(slot);
    const playbackSnapshot = isPlayback ? this.getSnapshotForCameraAt(slot.camera.name) : null;
    const latestSnapshot = this.latestEventsMap()[slot.camera.name];

    this.streamService.takeSnapshot(slot, {
      isPlayback,
      playbackSnapshotUrl: playbackSnapshot?.urlImg,
      latestSnapshotUrl: latestSnapshot?.urlImg,
      onSuccess: (msg) => this.showToast(msg, 'success')
    });
  }

  isSlotInPlaybackMode(slot: GridSlot): boolean {
    if (this.playbackMode() !== 'playback') return false;

    // En modo ASYNC con cámaras seleccionadas, solo los slots de cámaras seleccionadas entran en modo playback
    if (!this.isSyncMode() && this.selectedCameraNames().size > 0) {
      if (!slot.camera || !this.selectedCameraNames().has(slot.camera.name)) {
        return false;
      }
    }
    return true;
  }

  // --- Bounding Boxes IA Simuladas reactivas (solo se calculan si algún overlay IA está activo) ---
  readonly aiBoundingBoxes = computed(() => {
    const overlays = this.streamService.activeAiOverlays();
    if (!Object.values(overlays).some(Boolean)) {
      return {};
    }
    return buildSimulatedAiBoundingBoxes(
      this.gridSlots(),
      overlays,
      name => this.isFeedPaused(name),
      this.currentTimePointer().getTime()
    );
  });

  readonly selectedManualDate = signal<Date | null>(null);

  readonly activeDayBounds = computed(() =>
    computeTimelineDayBounds(this.selectedManualDate(), this.liveTickerClock())
  );

  readonly maxTimelineEnd = computed(() => {
    return this.activeDayBounds().end;
  });

  // --- Línea de Tiempo y ventana estática en Playback ---
  readonly timelineRange = computed(() =>
    computeTimelineRange(this.activeDayBounds(), this.zoomRangeSeconds(), this.playbackWindowEnd())
  );

  getSnapshotForCameraAt(cameraName: string): EventRecord | null {
    if (this.playbackMode() === 'live') {
      return null;
    }

    // En modo ASYNC con cámaras seleccionadas, solo la(s) cámara(s) seleccionada(s) responden al playback
    if (!this.isSyncMode() && this.selectedCameraNames().size > 0) {
      if (!this.selectedCameraNames().has(cameraName)) {
        return null;
      }
    }

    return findPlaybackSnapshotForCamera(
      this.eventsList(),
      cameraName,
      this.currentTimePointer().getTime(),
      this.getLatestEventForCamera(cameraName) || null
    );
  }

  getLatestEventForCamera(cameraName: string, cameraId?: string): EventRecord | null {
    if (!cameraName && !cameraId) return null;
    const map = this.latestEventsMap();

    if (cameraId && map[cameraId]) return map[cameraId];
    if (cameraName && map[cameraName]) return map[cameraName];

    const nameLower = (cameraName || '').trim().toLowerCase();
    const idLower = (cameraId || '').trim().toLowerCase();

    if (idLower && map[idLower]) return map[idLower];
    if (nameLower && map[nameLower]) return map[nameLower];

    return null;
  }

  getDisplayedEventForSlot(slot: GridSlot): EventRecord | null {
    if (!slot || !slot.camera) return null;
    const camera = slot.camera;
    const cameraName = camera.name;
    const cameraId = camera.id;

    // 1. Si esta cámara coincide con el evento seleccionado explícitamente (sidebar, flag o Backward/Forward)
    const sel = this.selectedEvent();
    if (sel) {
      const matchesName = sel.nombreCamara && sel.nombreCamara.toLowerCase() === cameraName.toLowerCase();
      const matchesId = sel.idCamara && sel.idCamara === cameraId;
      if (matchesName || matchesId) {
        return sel;
      }
    }

    // 2. Si la celda está en modo playback / línea de tiempo, obtener la instantánea en o antes del scrubber
    if (this.isSlotInPlaybackMode(slot)) {
      const snap = this.getSnapshotForCameraAt(cameraName);
      if (snap) return snap;

      const latestEvt = this.getLatestEventForCamera(cameraName, cameraId);
      if (latestEvt) return latestEvt;

      return null;
    }

    // 3. Fallback en la lista/mapa de eventos para cámaras estáticas o como póster base mientras conecta WebRTC
    const latestEvt = this.getLatestEventForCamera(cameraName, cameraId);
    if (latestEvt) return latestEvt;

    return null;
  }

  isSlotPlayingLiveVideo(slot: GridSlot): boolean {
    if (!slot || !slot.camera) return false;
    if (this.isSlotInPlaybackMode(slot)) return false;
    return this.monitoringStateService.isSlotVideoPlaying(slot.id) ||
      this.monitoringStateService.isSlotWebRtcActive(slot.id);
  }

  onVideoPlaying(slotId: string, event: Event): void {
    const video = event.target as HTMLVideoElement;
    this.logger.debug(`%c[Monitoreo Fullscreen Slot ${slotId}] Evento 'playing' disparado -> Dimensiones: ${video?.videoWidth}x${video?.videoHeight}, currentTime: ${video?.currentTime}`, 'color: #2ed573; font-weight: bold;');
    if (video && video.videoWidth > 0 && video.videoHeight > 0) {
      this.monitoringStateService.setSlotVideoPlaying(slotId, true);
    }
  }

  onVideoLoadedData(slotId: string, event: Event): void {
    const video = event.target as HTMLVideoElement;
    this.logger.debug(`[Monitoreo Fullscreen Slot ${slotId}] Evento 'loadeddata' / frame recibido -> Dimensiones: ${video?.videoWidth}x${video?.videoHeight}`);
    if (video && video.videoWidth > 0 && video.videoHeight > 0) {
      this.monitoringStateService.setSlotVideoPlaying(slotId, true);
    }
  }

  onVideoPaused(slotId: string): void {
    this.logger.debug(`[Monitoreo Fullscreen Slot ${slotId}] Evento 'pause' o 'waiting' disparado`);
    this.monitoringStateService.setSlotVideoPlaying(slotId, false);
  }

  onVideoError(slotId: string, event: Event): void {
    this.logger.error(`[Monitoreo Fullscreen Slot ${slotId}] Error en elemento <video>:`, event);
    this.monitoringStateService.setSlotVideoPlaying(slotId, false);
  }

  isSlotShowingEventPhoto(slot: GridSlot): boolean {
    if (!slot || !slot.camera) return false;

    // Si la celda está reproduciendo video WebRTC en vivo o la conexión está activa, no se muestra badge de foto
    if (this.isSlotPlayingLiveVideo(slot) || this.monitoringStateService.isSlotWebRtcActive(slot.id)) {
      return false;
    }

    // Solo se muestra foto/insignia si se encontró un evento real válido con imagen
    const displayedEvt = this.getDisplayedEventForSlot(slot);
    return displayedEvt !== null && !!(displayedEvt.imgMinioObjectName || displayedEvt.urlImg);
  }


  togglePlayPause(): void {
    if (this.playbackMode() === 'live') {
      const now = new Date();
      this.liveTickerClock.set(now);
      this.playbackWindowEnd.set(now);
      this.currentTimePointer.set(now);
      this.playbackMode.set('playback');
      this.paused.set(true);
      this.showToast('⏸️ Modo Pausa activado', 'primary');
    } else {
      this.setLiveMode();
    }
  }

  setLiveMode(): void {
    const now = new Date();
    this.selectedManualDate.set(null);
    this.selectedFlagId.set(null);
    this.selectedCanvasSlotIds.set(new Set());
    this.highlightedCellCameraName.set(null);
    this.playbackMode.set('live');
    this.paused.set(false);
    this.playbackWindowEnd.set(null);
    this.currentTimePointer.set(now);

    // Vaciar eventos acumulados en el búfer ordenadamente a la lista principal
    if (this.bufferedEvents().length > 0) {
      const buffer = this.bufferedEvents();
      this.eventsList.update(list => {
        const combined = [...buffer, ...list];
        return combined.sort((a, b) => {
          const tA = a.timestampMs || new Date(a.timestamp).getTime();
          const tB = b.timestampMs || new Date(b.timestamp).getTime();
          return tB - tA;
        });
      });
      this.bufferedEvents.set([]);
      this.pruneEventsOlderThan24h();
    }
    this.showToast('⚡ Visualización En Vivo restablecida', 'success');
  }


  readonly selectedFlagId = signal<string | null>(null);

  isFlagSelected(flag: { event: EventRecord; events?: EventRecord[] }): boolean {
    const currentSelectedId = this.selectedFlagId();
    if (!currentSelectedId || !flag) return false;
    if (flag.event && flag.event.id === currentSelectedId) return true;
    if (flag.events && flag.events.length > 0) {
      return flag.events.some(e => e.id === currentSelectedId);
    }
    return false;
  }

  toggleTimelineFlag(eventRecord: EventRecord, clusterCount: number = 1, mouseEvent?: MouseEvent): void {
    if (mouseEvent) {
      mouseEvent.stopPropagation();
      mouseEvent.preventDefault();
    }
    if (!eventRecord || !eventRecord.timestamp) return;

    // Si la bandera individual ya está seleccionada -> Des-seleccionar y volver a EN VIVO
    if (clusterCount <= 1 && this.selectedFlagId() === eventRecord.id) {
      this.selectedFlagId.set(null);
      this.setLiveModeKeepWindow();
      return;
    }

    // Destacar la cámara correspondiente a este evento con borde azul (sin mover la vista ni alterar la selección previa del usuario)
    if (eventRecord.nombreCamara || eventRecord.idCamara) {
      const slotMatch = this.gridSlots().find(s => s.camera && (s.camera.name === eventRecord.nombreCamara || s.camera.id === eventRecord.idCamara));
      if (slotMatch) {
        // PRESERVAR SELECCIÓN DE CÁMARAS: Solo auto-seleccionar si el usuario no tiene ninguna cámara seleccionada previamente
        if (this.selectedCanvasSlotIds().size === 0) {
          this.selectedCanvasSlotIds.set(new Set([slotMatch.id]));
        }
        this.highlightedCellCameraName.set(slotMatch.camera!.name);
      } else if (eventRecord.nombreCamara) {
        this.highlightedCellCameraName.set(eventRecord.nombreCamara);
      }
    }

    // Seleccionar evento y guardar referencia
    this.selectedEvent.set(eventRecord);
    this.selectedFlagId.set(eventRecord.id);

    const eventDate = new Date(eventRecord.timestamp);
    const nowMs = new Date().getTime();
    const targetMs = Math.min(nowMs, eventDate.getTime());
    const targetDate = new Date(targetMs);

    if (this.playbackMode() === 'live') {
      if (this.playbackWindowEnd() === null) {
        this.playbackWindowEnd.set(new Date());
      }
      this.playbackMode.set('playback');
      this.paused.set(true);
    }

    this.currentTimePointer.set(targetDate);
    this.showToast(`📍 Evento activo: ${eventRecord.analitica || 'Alerta'} (${eventRecord.nombreCamara})`, 'primary');
  }


  setLiveModeKeepWindow(): void {
    const now = new Date();
    this.playbackMode.set('live');
    this.paused.set(false);
    this.selectedFlagId.set(null);
    this.selectedCanvasSlotIds.set(new Set());
    this.highlightedCellCameraName.set(null);
    this.currentTimePointer.set(now);

    this.showToast('⚡ Transmisión En Vivo reanudada', 'success');
  }




  readonly sortedEvents = computed(() => {
    return [...this.eventsList()].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  });

  // --- Filtros e Info Sidebar ---
  readonly filteredEvents = computed(() =>
    filterMonitoringEvents({
      events: this.eventsList(),
      selectedCameraNames: this.selectedCameraNames(),
      search: this.eventSearchQuery(),
      analytic: this.eventAnalyticFilter(),
      desde: this.eventDesdeFilter(),
      hasta: this.eventHastaFilter(),
      playbackMode: this.playbackMode(),
      pointerMs: this.currentTimePointer().getTime(),
      gridSlots: this.gridSlots()
    })
  );


  readonly activeAnalyticOptions = computed(() => {
    const set = new Set<string>();
    this.eventsList().forEach(e => {
      if (e.analitica && !isExcludedEventAnalytic(e.analitica)) set.add(e.analitica);
    });
    return Array.from(set).sort();
  });

  readonly activeAnalytics = computed(() => {
    const activeCamIds = this.gridSlots()
      .map(s => s.camera)
      .filter((c): c is Camera => c !== null)
      .map(c => c.id);

    if (activeCamIds.length === 0) return [];

    return this.analyticService.analytics().filter(a =>
      a.targetCameraIds.some(id => activeCamIds.includes(id))
    );
  });

  readonly camerasInCanvas = computed(() => {
    const seen = new Set<string>();
    const list: Camera[] = [];
    const selectedNames = this.selectedCameraNames();
    const search = this.eventSearchQuery().trim().toLowerCase();

    for (const slot of this.gridSlots()) {
      if (slot.camera && !seen.has(slot.camera.id)) {
        // Filtrar por selección en ambos modos (SYNC y ASYNC)
        // Sin selección → todas las cámaras del lienzo
        if (selectedNames.size > 0 && !selectedNames.has(slot.camera.name)) {
          continue;
        }
        // Filtrar por búsqueda de texto de cámara en la barra superior
        if (search && !slot.camera.name.toLowerCase().includes(search)) {
          continue;
        }
        seen.add(slot.camera.id);
        list.push(slot.camera);
      }
    }
    return list;
  });


  readonly camerasGroupedByHost = computed(() => {
    const hosts = this.allHosts();
    const cameras = this.allCameras();
    const grouped: { host: Host; cameras: Camera[] }[] = [];

    hosts.forEach(h => {
      const hostCams = cameras.filter(c => c.hostFingerprint === h.fingerprint);
      grouped.push({
        host: h,
        cameras: hostCams
      });
    });

    return grouped;
  });

  isCameraActiveInGrid(camera: Camera): boolean {
    return this.gridSlots().some(s => s.camera?.id === camera.id);
  }

  // --- Modal Cámara & Asignación (Confirmación delegada a CameraSelectionModalComponent) ---
  onCameraSelectionConfirmed(selectedIds: Set<string>): void {
    this.selectedCameraIds.set(selectedIds);
    this.confirmCameraSelection();
  }

  confirmCameraSelection(): void {
    this.saveStateToHistory();
    const nextIds = this.selectedCameraIds();
    const selectedCams = this.allCameras().filter(c => nextIds.has(c.id));
    const N = selectedCams.length;

    if (N === 0) {
      this.gridSlots.set([
        { id: 'slot-1-1', camera: null, col: 1, row: 1, spanX: 1, spanY: 1 }
      ]);
      this.cols.set(1);
      this.rows.set(1);
      this.showModal.set(false);
      this.targetAddCol.set(null);
      this.targetAddRow.set(null);
      this.showToast('Canales de monitoreo vaciados', 'warning');
      return;
    }

    // Obtener los slots ocupados actuales que siguen seleccionados
    const currentSlots = this.gridSlots().filter(s => s.camera !== null);
    const preservedSlots: GridSlot[] = currentSlots.filter(s => s.camera && nextIds.has(s.camera.id));

    if (preservedSlots.length === 0) {
      // Si no hay cámaras previas a conservar, generar una distribución limpia
      let C = 1;
      let R = 1;
      if (N <= 1) {
        C = 1; R = 1;
      } else if (N === 2) {
        C = 2; R = 1;
      } else if (N <= 4) {
        C = 2; R = 2;
      } else if (N <= 6) {
        C = 3; R = 2;
      } else if (N <= 9) {
        C = 3; R = 3;
      } else if (N <= 12) {
        C = 4; R = 3;
      } else if (N <= 16) {
        C = 4; R = 4;
      } else {
        C = Math.ceil(Math.sqrt(N));
        R = (C * (C - 1) >= N) ? C - 1 : C;
      }

      const nextSlots: GridSlot[] = selectedCams.map((cam, i) => {
        const col = (i % C) + 1;
        const row = Math.floor(i / C) + 1;
        return {
          id: `slot-${col}-${row}-${Math.floor(Math.random() * 1000000)}`,
          camera: cam,
          col,
          row,
          spanX: 1,
          spanY: 1
        };
      });

      this.gridSlots.set(nextSlots);
    } else {
      // Si hay cámaras previas, conservar sus posiciones y tamaños intactos
      const preservedCameraIds = new Set(preservedSlots.map(s => s.camera!.id));
      const newCams = selectedCams.filter(c => !preservedCameraIds.has(c.id));
      const nextSlots = preservedSlots.map(s => ({ ...s }));
      const mode = this.modalTriggerMode();

      // Determinar dimensiones máximas ocupadas actuales
      let currentMaxCol = 1;
      let currentMaxRow = 1;
      nextSlots.forEach(s => {
        const endCol = s.col + s.spanX - 1;
        const endRow = s.row + s.spanY - 1;
        if (endCol > currentMaxCol) currentMaxCol = endCol;
        if (endRow > currentMaxRow) currentMaxRow = endRow;
      });

      const isSlotOccupied = (col: number, row: number): boolean => {
        return nextSlots.some(s =>
          col >= s.col && col < s.col + s.spanX &&
          row >= s.row && row < s.row + s.spanY
        );
      };

      const totalCams = nextSlots.length + newCams.length;
      const optimalCols = this.getOptimalColumnsForCount(totalCams);
      const optimalRows = Math.max(1, Math.ceil(totalCams / optimalCols));

      if (mode === 'add-row') {
        // Modo Añadir Fila: Completar la fila hacia la derecha hasta colsLimit y luego saltar a la siguiente fila
        const colsLimit = Math.max(1, this.cols(), currentMaxCol, optimalCols);
        let targetRow = currentMaxRow + 1;
        let targetCol = 1;

        newCams.forEach(cam => {
          while (isSlotOccupied(targetCol, targetRow)) {
            targetCol++;
            if (targetCol > colsLimit) {
              targetCol = 1;
              targetRow++;
            }
          }

          nextSlots.push({
            id: `slot-${targetCol}-${targetRow}-${Math.floor(Math.random() * 1000000)}`,
            camera: cam,
            col: targetCol,
            row: targetRow,
            spanX: 1,
            spanY: 1
          });

          targetCol++;
          if (targetCol > colsLimit) {
            targetCol = 1;
            targetRow++;
          }
        });
      } else if (mode === 'add-column') {
        // Modo Añadir Columna: Completar la columna hacia abajo hasta rowsLimit y luego saltar a la siguiente columna
        const rowsLimit = Math.max(1, this.rows(), currentMaxRow, optimalRows);
        let targetCol = currentMaxCol + 1;
        let targetRow = 1;

        newCams.forEach(cam => {
          while (isSlotOccupied(targetCol, targetRow)) {
            targetRow++;
            if (targetRow > rowsLimit) {
              targetRow = 1;
              targetCol++;
            }
          }

          nextSlots.push({
            id: `slot-${targetCol}-${targetRow}-${Math.floor(Math.random() * 1000000)}`,
            camera: cam,
            col: targetCol,
            row: targetRow,
            spanX: 1,
            spanY: 1
          });

          targetRow++;
          if (targetRow > rowsLimit) {
            targetRow = 1;
            targetCol++;
          }
        });
      } else if (mode === 'slot' && this.targetAddCol() !== null && this.targetAddRow() !== null) {
        // Modo Slot: Primera cámara en la celda clickeada, las siguientes llenan los huecos vacíos o añaden filas proporcionadas
        const specifiedCol = this.targetAddCol()!;
        const specifiedRow = this.targetAddRow()!;
        const colsLimit = Math.max(1, this.cols(), currentMaxCol, optimalCols);

        newCams.forEach((cam, idx) => {
          let targetCol = specifiedCol;
          let targetRow = specifiedRow;

          if (idx === 0 && !isSlotOccupied(specifiedCol, specifiedRow)) {
            targetCol = specifiedCol;
            targetRow = specifiedRow;
          } else {
            // Buscar primer hueco vacío en el grid existente
            let foundEmpty = false;
            for (let r = 1; r <= currentMaxRow; r++) {
              for (let c = 1; c <= colsLimit; c++) {
                if (!isSlotOccupied(c, r)) {
                  targetCol = c;
                  targetRow = r;
                  foundEmpty = true;
                  break;
                }
              }
              if (foundEmpty) break;
            }

            // Si no hay huecos vacíos, agregar a la siguiente fila
            if (!foundEmpty) {
              let r = currentMaxRow + 1;
              let c = 1;
              while (isSlotOccupied(c, r)) {
                c++;
                if (c > colsLimit) {
                  c = 1;
                  r++;
                }
              }
              targetCol = c;
              targetRow = r;
            }
          }

          nextSlots.push({
            id: `slot-${targetCol}-${targetRow}-${Math.floor(Math.random() * 1000000)}`,
            camera: cam,
            col: targetCol,
            row: targetRow,
            spanX: 1,
            spanY: 1
          });
        });
      } else {
        // Modo General ("Gestionar Cámaras"): Rellenar huecos existentes y expandir proporcionalmente respetando la posición y orden previo
        const colsLimit = Math.max(1, this.cols(), currentMaxCol, optimalCols);

        newCams.forEach(cam => {
          let targetCol = 1;
          let targetRow = 1;
          let found = false;

          // 1. Intentar llenar huecos dentro de las filas existentes hasta el límite de columnas óptimo
          for (let r = 1; r <= currentMaxRow; r++) {
            for (let c = 1; c <= colsLimit; c++) {
              if (!isSlotOccupied(c, r)) {
                targetCol = c;
                targetRow = r;
                found = true;
                break;
              }
            }
            if (found) break;
          }

          // 2. Si no hay huecos en las filas existentes, añadir a las siguientes filas
          if (!found) {
            let r = currentMaxRow + 1;
            let c = 1;
            while (isSlotOccupied(c, r)) {
              c++;
              if (c > colsLimit) {
                c = 1;
                r++;
              }
            }
            targetCol = c;
            targetRow = r;
          }

          nextSlots.push({
            id: `slot-${targetCol}-${targetRow}-${Math.floor(Math.random() * 1000000)}`,
            camera: cam,
            col: targetCol,
            row: targetRow,
            spanX: 1,
            spanY: 1
          });
        });
      }

      this.gridSlots.set(nextSlots);
    }

    this.recalculateGridDimensions(true);

    this.showModal.set(false);
    this.targetAddCol.set(null);
    this.targetAddRow.set(null);
    this.modalTriggerMode.set('general');
    this.showToast('Canales de monitoreo actualizados', 'success');
  }

  deleteSelectedCameras(): void {
    const selectedIds = this.selectedCanvasSlotIds();
    if (selectedIds.size === 0) return;

    const occupiedSelectedSlots = this.gridSlots().filter(s => selectedIds.has(s.id) && s.camera !== null);
    if (occupiedSelectedSlots.length === 0) return;

    // Guardar estado actual en el historial de Deshacer antes de la eliminación masiva
    this.saveStateToHistory();

    const remainingSlots = this.gridSlots().filter(s => !selectedIds.has(s.id) && s.camera !== null);

    this.gridSlots.set(remainingSlots);
    this.selectedCanvasSlotIds.set(new Set());
    this.recalculateGridDimensions(true);

    if (occupiedSelectedSlots.length === 1) {
      const camName = occupiedSelectedSlots[0].camera?.name;
      this.showToast(`Cámara ${camName || ''} removida del slot`, 'warning');
    } else {
      this.showToast(`${occupiedSelectedSlots.length} cámaras removidas del lienzo`, 'warning');
    }
  }

  removeCameraFromSlot(col: number, row: number, event: Event): void {
    event.stopPropagation();

    // Si la cámara objetivo está seleccionada y hay múltiples cámaras seleccionadas, realizar eliminación masiva
    const targetSlot = this.gridSlots().find(s => s.col === col && s.row === row);
    if (targetSlot && this.selectedCanvasSlotIds().has(targetSlot.id) && this.selectedCanvasSlotIds().size > 1) {
      this.deleteSelectedCameras();
      return;
    }

    this.saveStateToHistory();

    const targetCameraName = targetSlot?.camera?.name;
    const remainingSlots = this.gridSlots().filter(s => s.id !== targetSlot?.id && s.camera !== null);

    if (targetSlot) {
      const nextSelected = new Set(this.selectedCanvasSlotIds());
      nextSelected.delete(targetSlot.id);
      this.selectedCanvasSlotIds.set(nextSelected);
    }

    this.gridSlots.set(remainingSlots);
    this.recalculateGridDimensions(true);

    if (targetCameraName) {
      this.showToast(`Cámara ${targetCameraName} removida del slot`, 'warning');
    }
  }

  openSelectionModal(col: number | null, row: number | null, mode?: 'general' | 'add-row' | 'add-column' | 'slot'): void {
    this.targetAddCol.set(col);
    this.targetAddRow.set(row);

    if (mode) {
      this.modalTriggerMode.set(mode);
    } else if (col === null && row === null) {
      this.modalTriggerMode.set('general');
    } else if (col === 1 && row === this.rows() + 1) {
      this.modalTriggerMode.set('add-row');
    } else if (col === this.cols() + 1 && row === 1) {
      this.modalTriggerMode.set('add-column');
    } else {
      this.modalTriggerMode.set('slot');
    }

    // Inicializar checklist de la modal con las cámaras activas en el grid
    const activeIds = new Set(
      this.gridSlots()
        .map(s => s.camera?.id)
        .filter((id): id is string => !!id)
    );
    this.selectedCameraIds.set(activeIds);

    this.showModal.set(true);
  }

  // --- Interacción con Alertas (Highlight Cell & Center) ---
  highlightCameraSlot(cameraName: string): void {
    this.highlightedCellCameraName.set(cameraName);

    const slotMatch = this.gridSlots().find(s => s.camera && s.camera.name === cameraName);
    if (slotMatch) {
      this.centerOnSlot(slotMatch);
    }

    setTimeout(() => {
      if (this.highlightedCellCameraName() === cameraName) {
        this.highlightedCellCameraName.set(null);
      }
    }, 3000);
  }


  toggleSidebar(): void {
    this.sidebarService.toggleSidebar();
  }

  openEventDetails(event: EventRecord): void {
    if (!event || !event.timestamp) return;

    this.selectedEvent.set(event);
    this.selectedModalEvent.set(event);
    this.selectedFlagId.set(event.id);
    this.isZoomed.set(false);

    // Auto-seleccionar y destacar la cámara correspondiente en el lienzo
    if (event.nombreCamara || event.idCamara) {
      const slotMatch = this.gridSlots().find(s => s.camera && (s.camera.name === event.nombreCamara || s.camera.id === event.idCamara));
      if (slotMatch && slotMatch.camera) {
        this.selectedCanvasSlotIds.set(new Set([slotMatch.id]));
        this.highlightedCellCameraName.set(slotMatch.camera.name);
      } else if (event.nombreCamara) {
        this.highlightedCellCameraName.set(event.nombreCamara);
      }
    }

    // Mover la aguja de la línea de tiempo y cambiar a modo PLAYBACK
    const eventDate = new Date(event.timestamp);
    const nowMs = new Date().getTime();
    const targetMs = Math.min(nowMs, eventDate.getTime());
    const targetDate = new Date(targetMs);

    if (this.playbackMode() === 'live') {
      if (this.playbackWindowEnd() === null) {
        this.playbackWindowEnd.set(new Date());
      }
      this.playbackMode.set('playback');
      this.paused.set(true);
    }

    this.currentTimePointer.set(targetDate);
  }

  closeEventDetails(): void {
    this.selectedModalEvent.set(null);
    this.isZoomed.set(false);
  }

  formatDate(date: any): string {
    if (!date) return '';
    const d = parseUtcDate(date);
    return d.toLocaleString('es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  formatDateCombined(date: any): string {
    if (!date) return '';
    const d = parseUtcDate(date);
    const day = d.getDate().toString().padStart(2, '0');
    const monthNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    const month = monthNames[d.getMonth()];
    const year = d.getFullYear();
    const hours = d.getHours().toString().padStart(2, '0');
    const mins = d.getMinutes().toString().padStart(2, '0');
    const secs = d.getSeconds().toString().padStart(2, '0');
    return `${day} ${month} ${year}, ${hours}:${mins}:${secs}`;
  }


  // --- Zoom Lens ---
  toggleZoom(event: MouseEvent): void {
    this.isZoomed.update(z => !z);
    if (this.isZoomed()) {
      this.onZoomMouseMove(event);
    }
  }

  onZoomMouseMove(event: MouseEvent): void {
    if (!this.isZoomed()) return;
    const container = event.currentTarget as HTMLElement;
    const rect = container.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, event.clientY - rect.top));

    this.zoomX.set(x);
    this.zoomY.set(y);

    const zoomFactor = 2.5;
    const lensEl = container.querySelector('.magnifier-lens') as HTMLElement;
    const lensSize = (lensEl && lensEl.offsetWidth > 0) ? lensEl.offsetWidth : 500;

    this.zoomBgX.set(Math.round(lensSize / 2 - x * zoomFactor));
    this.zoomBgY.set(Math.round(lensSize / 2 - y * zoomFactor));
    this.zoomBgWidth.set(Math.round(rect.width * zoomFactor));
    this.zoomBgHeight.set(Math.round(rect.height * zoomFactor));
  }

  hasMetrics(record: EventRecord): boolean {
    return record.conteoAforo !== null ||
      record.tiempoPermanencia !== null ||
      record.objetosEnArea !== null ||
      record.espaciosLibres !== null;
  }

  getGoogleMapsUrl(record: EventRecord): string {
    if (!record?.location) return '#';
    return `https://maps.google.com?q=${record.location.lat},${record.location.lon}`;
  }

  // --- Sidebar Filter Panel ---
  toggleSidebarFilters(event: Event): void {
    event.stopPropagation();
    this.showSidebarFilters.update(v => !v);
  }

  resetFilters(): void {
    this.eventSearchControl.setValue('');
    this.eventSearchQuery.set('');
    this.eventAnalyticFilter.set('all');
    this.eventDesdeFilter.set(null);
    this.eventHastaFilter.set(null);
  }

  @HostListener('document:click')
  onDocumentClick(): void {
    this.showCanvasMenuDropdown.set(false);
  }

  // --- Real association computed method ---
  getCameraAnalytics(camera: Camera): string[] {
    const list: string[] = [];
    const analytics = this.analyticService.analytics();
    analytics.forEach(a => {
      if (a.targetCameraIds.includes(camera.id)) {
        const label = this.getAnalyticLabel(a.type);
        if (!isExcludedEventAnalytic(a.type) && !isExcludedEventAnalytic(label)) {
          list.push(label);
        }
      }
    });

    // Mock fallbacks if none configured to look premium and fully styled
    if (list.length === 0) {
      const name = camera.name.toLowerCase();
      if (name.includes('facial') || name.includes('rostro')) {
        list.push('Facial');
      } else if (name.includes('vehiculo') || name.includes('placa') || name.includes('patente') || name.includes('porton')) {
        list.push('LPR');
      } else if (name.includes('intrusion') || name.includes('cerca') || name.includes('perimetro')) {
        list.push('Intrusión');
      } else {
        list.push('Detección');
      }
    }
    return list;
  }

  getCameraSpecs(camera: Camera): string {
    if (camera.streamType && camera.streamType.toLowerCase().includes('webrtc')) {
      return '4K @ 15 FPS';
    }
    if (camera.streamType && camera.streamType.toLowerCase() === 'mjpeg') {
      return '1080p @ 30 FPS';
    }
    return '1080p @ 25 FPS';
  }

  isCameraOnline(camera: Camera | null | undefined): boolean {
    const status = getCameraEffectiveStatus(camera, this.hostService.allHosts());
    return status === 'Online';
  }

  getCameraStatusClass(camera: Camera | null | undefined): string {
    const status = getCameraEffectiveStatus(camera, this.hostService.allHosts());
    return getCameraStatusCssClass(status);
  }

  getCameraStatusLabel(camera: Camera | null | undefined): string {
    return getCameraEffectiveStatus(camera, this.hostService.allHosts());
  }

  getClampedSpan(span: number): number {
    return span;
  }

  /**
   * Determina si un slot debe atenuarse (menor opacidad) durante una búsqueda por texto de cámara.
   * Solo atenúa cuando hay texto activo en el buscador superior y la cámara no coincide.
   */
  isSlotDimmed(slot: GridSlot): boolean {
    if (!slot.camera) return false;
    const search = this.eventSearchQuery().trim().toLowerCase();
    if (!search) return false;
    return !slot.camera.name.toLowerCase().includes(search);
  }

  getStatusFilterLabel(status: string): string {
    return getCameraStatusFilterLabel(status);
  }

  getStatusCssClass(status: string): string {
    const stLower = status.trim().toLowerCase();
    if (stLower === 'all' || stLower === 'todos') return 'all';
    if (stLower === 'online' || stLower === 'active' || stLower === 'activo') return 'online';
    if (stLower === 'degraded' || stLower === 'degradado') return 'degraded';
    if (stLower === 'recovering' || stLower === 'recuperando') return 'recovering';
    if (stLower === 'pending' || stLower === 'pendiente') return 'pending';
    return 'offline';
  }


}
