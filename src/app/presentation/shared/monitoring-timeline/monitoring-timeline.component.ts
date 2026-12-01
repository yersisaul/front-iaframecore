import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  computed,
  effect,
  inject,
  input,
  output,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { getAnalyticEventColor } from '../../../core/utils/analytic-display.util';
import { EventRecord } from '../../../core/domain/entities/event.models';
import {
  TIMELINE_ZOOM_PRESETS,
  TIMELINE_ZOOM_STEPS,
  TimelineDensityBar,
  TimelineFlagCluster,
  TimelineTick,
  clamp,
  computeClusterAutoZoom,
  computeFutureOverlayPct,
  computeRulerTicks,
  computeTimelineBounds,
  computeTimelineVisuals,
  computeVisibleWindow,
  computeZoomedWindow,
  filterAndSortTimelineEvents,
  findNearestEventsBinary,
  findNextEvent,
  findPreviousEvent,
  formatClockLabel,
  formatLiveOffsetLabel,
  formatShortDateLabel,
  formatZoomLabel
} from './monitoring-timeline.engine';

export type { TimelineDensityBar, TimelineFlagCluster, TimelineTick };

export interface TimelineHoverHud {
  visible: boolean;
  rawLeftPct: number;
  hudLeftPct: number;
  timeLabel: string;
  dateLabel: string;
  eventCount: number;
  eventColors: string[];
}

export interface TimelineCalendarCell {
  day: number | null;
  date: Date | null;
  isToday: boolean;
  isSelected: boolean;
  isFuture: boolean;
}

const MONTH_NAMES_FULL_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const WEEKDAY_LABELS_ES = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

@Component({
  selector: 'app-monitoring-timeline',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './monitoring-timeline.component.html',
  styleUrl: './monitoring-timeline.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MonitoringTimelineComponent implements AfterViewInit, OnDestroy {
  private readonly hostRef = inject(ElementRef<HTMLElement>);

  // ── Signal Inputs ──────────────────────────────────────────────────────────
  readonly events = input<EventRecord[]>([]);
  readonly currentTime = input<Date>(new Date());
  readonly playbackMode = input<'live' | 'playback'>('live');
  readonly paused = input<boolean>(false);
  readonly playbackWindowEnd = input<Date | null>(null);
  readonly zoomRangeSeconds = input<number>(86400);
  readonly selectedManualDate = input<Date | null>(null);
  readonly selectedCameraNames = input<Set<string>>(new Set());
  readonly eventSearchQuery = input<string>('');
  readonly analyticFilter = input<string>('all');
  readonly selectedFlagId = input<string | null>(null);
  readonly liveTickerClock = input<Date | null>(null);
  readonly isLoading = input<boolean>(false);
  readonly getAnalyticColor = input<(type: string) => string>(getAnalyticEventColor);

  // ── Signal Outputs ─────────────────────────────────────────────────────────
  readonly timeChange = output<Date>();
  readonly playbackModeChange = output<'live' | 'playback'>();
  readonly pausedChange = output<boolean>();
  readonly playbackWindowEndChange = output<Date | null>();
  readonly zoomChange = output<number>();
  readonly dateChange = output<Date | null>();
  readonly flagClick = output<{ event: EventRecord; count: number; nativeEvent?: MouseEvent }>();
  readonly returnToLive = output<void>();

  // ── Track Element & Layout Observation ───────────────────────────────────
  @ViewChild('trackViewport') trackViewportRef?: ElementRef<HTMLElement>;

  readonly trackWidthPx = signal<number>(960);
  private resizeObserver: ResizeObserver | null = null;
  private cachedTrackRect: DOMRect | null = null;

  // ── Clock Signals (No duplicate timer when parent provides liveTickerClock)
  private readonly internalClock = signal<Date>(new Date());
  private fallbackTimer: ReturnType<typeof setInterval> | null = null;

  readonly effectiveNow = computed<Date>(() => this.liveTickerClock() ?? this.internalClock());

  // ── Local Overrides for Smooth Immediate UI Feedback ───────────────────────
  readonly isScrubbing = signal<boolean>(false);
  readonly isPanning = signal<boolean>(false);

  // Editable HH:MM:SS clock segments (commit cleanly on Enter/blur)
  readonly hoursSegmentStr = signal<string>('00');
  readonly minutesSegmentStr = signal<string>('00');
  readonly secondsSegmentStr = signal<string>('00');
  private isEditingTime = false;

  // Hover HUD state
  readonly hoverHud = signal<TimelineHoverHud>({
    visible: false,
    rawLeftPct: 0,
    hudLeftPct: 50,
    timeLabel: '00:00:00',
    dateLabel: '',
    eventCount: 0,
    eventColors: []
  });

  // Popover States
  readonly openCluster = signal<TimelineFlagCluster | null>(null);
  readonly zoomMenuOpen = signal<boolean>(false);
  readonly calendarOpen = signal<boolean>(false);
  readonly calendarViewMonth = signal<number>(new Date().getMonth());
  readonly calendarViewYear = signal<number>(new Date().getFullYear());

  // Constants exposed to template
  readonly zoomPresets = TIMELINE_ZOOM_PRESETS;
  readonly weekdayLabels = WEEKDAY_LABELS_ES;

  // ── Pointer & RAF Internals ────────────────────────────────────────────────
  private interactionMode: 'none' | 'scrub' | 'pan' = 'none';
  private activePointerId: number | null = null;
  private panStartX = 0;
  private panStartEndMs = 0;
  private pendingMoveEvent: PointerEvent | null = null;
  private rafPending = false;
  private suppressedFlagDrag = false;

  constructor() {
    // Sync HH:MM:SS display from effective pointer when user is not editing
    effect(() => {
      const displayDate = this.effectivePointerDate();
      if (!this.isEditingTime) {
        const pad = (n: number) => n.toString().padStart(2, '0');
        this.hoursSegmentStr.set(pad(displayDate.getHours()));
        this.minutesSegmentStr.set(pad(displayDate.getMinutes()));
        this.secondsSegmentStr.set(pad(displayDate.getSeconds()));
      }
    });

    // Sync calendar view month/year when manual date changes while calendar is closed
    effect(() => {
      const target = this.selectedManualDate() ?? this.effectiveNow();
      if (!this.calendarOpen()) {
        this.calendarViewMonth.set(target.getMonth());
        this.calendarViewYear.set(target.getFullYear());
      }
    });

    // Only start fallback clock if parent does not inject liveTickerClock
    if (this.liveTickerClock() === null) {
      this.fallbackTimer = setInterval(() => {
        if (this.liveTickerClock() === null && this.playbackMode() === 'live') {
          this.internalClock.set(new Date());
        }
      }, 1000);
    }
  }

  ngAfterViewInit(): void {
    const el = this.trackViewportRef?.nativeElement;
    if (!el) return;

    this.updateTrackMetrics();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(entries => {
        const width = entries[0]?.contentRect?.width;
        if (width && width > 0) {
          this.trackWidthPx.set(Math.round(width));
          this.cachedTrackRect = el.getBoundingClientRect();
        }
      });
      this.resizeObserver.observe(el);
    }
  }

  ngOnDestroy(): void {
    if (this.fallbackTimer) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (typeof document !== 'undefined') {
      document.body.classList.remove('is-timeline-dragging');
    }
  }

  // ── Core Computed Timeline State ───────────────────────────────────────────
  readonly effectivePointerDate = computed<Date>(() =>
    this.playbackMode() === 'live' ? this.effectiveNow() : this.currentTime()
  );

  readonly timelineBounds = computed(() =>
    computeTimelineBounds(this.selectedManualDate(), this.effectiveNow())
  );

  readonly visibleWindow = computed(() =>
    computeVisibleWindow(
      this.timelineBounds(),
      this.zoomRangeSeconds(),
      this.playbackWindowEnd()
    )
  );

  readonly futureOverlayPct = computed(() =>
    computeFutureOverlayPct(this.visibleWindow(), this.effectiveNow().getTime())
  );

  readonly playheadLeftPct = computed<number>(() => {
    const win = this.visibleWindow();
    const pointerMs = this.effectivePointerDate().getTime();
    if (pointerMs <= win.startMs) return 0;
    if (pointerMs >= win.endMs) return 100;
    return ((pointerMs - win.startMs) / win.durationMs) * 100;
  });

  readonly rulerTicks = computed<TimelineTick[]>(() =>
    computeRulerTicks(this.visibleWindow(), this.trackWidthPx(), this.zoomRangeSeconds())
  );

  readonly sortedFilteredEvents = computed<EventRecord[]>(() =>
    filterAndSortTimelineEvents(
      this.events(),
      this.selectedCameraNames(),
      this.eventSearchQuery(),
      this.analyticFilter()
    )
  );

  readonly timelineVisuals = computed(() =>
    computeTimelineVisuals(
      this.sortedFilteredEvents(),
      this.visibleWindow(),
      this.trackWidthPx(),
      this.getAnalyticColor(),
      20
    )
  );

  readonly visibleFlags = computed<TimelineFlagCluster[]>(() => this.timelineVisuals().clusters);
  readonly densityBars = computed<TimelineDensityBar[]>(() => this.timelineVisuals().densityBars);

  readonly zoomLabel = computed(() => formatZoomLabel(this.zoomRangeSeconds()));
  readonly canZoomIn = computed(() => this.zoomRangeSeconds() > TIMELINE_ZOOM_STEPS[0]);
  readonly canZoomOut = computed(() => this.zoomRangeSeconds() < 86400);

  readonly liveOffsetLabel = computed(() =>
    formatLiveOffsetLabel(
      this.playbackMode(),
      this.effectivePointerDate().getTime(),
      this.effectiveNow().getTime()
    )
  );

  readonly dateButtonLabel = computed<string>(() => {
    const manual = this.selectedManualDate();
    if (!manual) return 'Últ. 24h';
    return formatShortDateLabel(manual);
  });

  readonly clusterPopoverLeftPct = computed<number>(() => {
    const cluster = this.openCluster();
    if (!cluster) return 50;
    return clamp(cluster.leftPct, 14, 86);
  });

  readonly calendarHeaderLabel = computed<string>(() => {
    return `${MONTH_NAMES_FULL_ES[this.calendarViewMonth()]} ${this.calendarViewYear()}`;
  });

  readonly calendarDays = computed<TimelineCalendarCell[]>(() => {
    const year = this.calendarViewYear();
    const month = this.calendarViewMonth();
    const now = this.effectiveNow();
    const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const selected = this.selectedManualDate();
    const selectedMid = selected
      ? new Date(selected.getFullYear(), selected.getMonth(), selected.getDate()).getTime()
      : null;

    const firstDay = new Date(year, month, 1);
    // Monday-first grid: Mon=0 .. Sun=6
    const offset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: TimelineCalendarCell[] = [];

    for (let i = 0; i < offset; i++) {
      cells.push({ day: null, date: null, isToday: false, isSelected: false, isFuture: false });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(year, month, day);
      const mid = date.getTime();
      cells.push({
        day,
        date,
        isToday: mid === todayMid,
        isSelected: selectedMid === mid,
        isFuture: mid > todayMid
      });
    }
    return cells;
  });

  // ── Pointer & Wheel Interaction on Single Track Surface ────────────────────
  onTrackPointerDown(event: PointerEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('.timeline-pin') || target?.closest('.timeline-cluster-popover')) {
      return;
    }

    event.preventDefault();
    this.closeAllPopovers();
    this.updateTrackMetrics();

    const viewport = this.trackViewportRef?.nativeElement;
    if (viewport && typeof viewport.setPointerCapture === 'function') {
      try {
        viewport.setPointerCapture(event.pointerId);
        this.activePointerId = event.pointerId;
      } catch {
        this.activePointerId = null;
      }
    }

    const isPanGesture = event.button === 2 || event.button === 1 || (event.button === 0 && event.shiftKey);
    if (isPanGesture) {
      this.interactionMode = 'pan';
      this.isPanning.set(true);
      this.panStartX = event.clientX;
      this.panStartEndMs = this.visibleWindow().endMs;
      document.body.classList.add('is-timeline-dragging');
    } else if (event.button === 0) {
      this.interactionMode = 'scrub';
      this.isScrubbing.set(true);
      document.body.classList.add('is-timeline-dragging');
      this.scrubToClientX(event.clientX);
    }
  }

  onTrackPointerMove(event: PointerEvent): void {
    this.pendingMoveEvent = event;
    if (this.rafPending) return;

    this.rafPending = true;
    const schedule = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame
      : (fn: FrameRequestCallback) => setTimeout(() => fn(Date.now()), 0);

    schedule(() => {
      this.rafPending = false;
      const ev = this.pendingMoveEvent;
      if (!ev) return;

      if (this.interactionMode === 'pan') {
        this.panToClientX(ev.clientX);
      } else if (this.interactionMode === 'scrub') {
        this.scrubToClientX(ev.clientX);
      }
      this.updateHoverHud(ev.clientX);
    });
  }

  onTrackPointerUp(event: PointerEvent): void {
    if (this.interactionMode === 'none') return;
    this.finishPointerInteraction(event.pointerId);
  }

  onTrackPointerLeave(): void {
    if (this.interactionMode === 'none') {
      this.hoverHud.update(h => (h.visible ? { ...h, visible: false } : h));
    }
  }

  onTrackWheel(event: WheelEvent): void {
    event.preventDefault();
    event.stopPropagation();

    const direction: 1 | -1 = event.deltaY > 0 ? 1 : -1;
    const rect = this.getTrackRect();
    const ratio = rect && rect.width > 0
      ? clamp((event.clientX - rect.left) / rect.width, 0, 1)
      : this.playheadLeftPct() / 100;

    this.applyZoomStep(direction, ratio);
  }

  private finishPointerInteraction(pointerId?: number): void {
    const viewport = this.trackViewportRef?.nativeElement;
    const targetId = pointerId ?? this.activePointerId;
    if (viewport && targetId !== null && typeof viewport.releasePointerCapture === 'function') {
      try {
        if (typeof viewport.hasPointerCapture !== 'function' || viewport.hasPointerCapture(targetId)) {
          viewport.releasePointerCapture(targetId);
        }
      } catch {
        // Ignore if pointer already released
      }
    }
    this.interactionMode = 'none';
    this.activePointerId = null;
    this.isPanning.set(false);
    this.isScrubbing.set(false);
    this.suppressedFlagDrag = false;
    document.body.classList.remove('is-timeline-dragging');
  }

  private updateTrackMetrics(): void {
    const el = this.trackViewportRef?.nativeElement;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0) {
      this.cachedTrackRect = rect;
      this.trackWidthPx.set(Math.round(rect.width));
    }
  }

  private getTrackRect(): DOMRect | null {
    const el = this.trackViewportRef?.nativeElement;
    if (!el) return null;
    if (!this.cachedTrackRect || this.cachedTrackRect.width === 0) {
      this.cachedTrackRect = el.getBoundingClientRect();
    }
    return this.cachedTrackRect;
  }

  private scrubToClientX(clientX: number): void {
    const rect = this.getTrackRect();
    const width = rect && rect.width > 0 ? rect.width : this.trackWidthPx();
    const left = rect ? rect.left : 0;
    const ratio = width > 0 ? clamp((clientX - left) / width, 0, 1) : 0;

    const win = this.visibleWindow();
    const bounds = this.timelineBounds();
    const nowMs = this.effectiveNow().getTime();
    const maxAllowedMs = Math.min(bounds.endMs, nowMs);
    const rawTargetMs = win.startMs + win.durationMs * ratio;
    const targetMs = clamp(rawTargetMs, bounds.startMs, maxAllowedMs);

    if (!bounds.isManual && nowMs - targetMs < 1000 && this.playbackMode() === 'live') {
      return;
    }

    if (this.playbackMode() === 'live') {
      const frozenWindowEnd = this.playbackWindowEnd() ?? new Date(win.endMs);
      this.playbackWindowEndChange.emit(frozenWindowEnd);
      this.playbackModeChange.emit('playback');
      this.pausedChange.emit(true);
    }

    this.timeChange.emit(new Date(targetMs));
  }

  private panToClientX(clientX: number): void {
    const win = this.visibleWindow();
    const bounds = this.timelineBounds();
    const width = Math.max(1, this.trackWidthPx());
    const deltaX = clientX - this.panStartX;
    const deltaMs = -(deltaX / width) * win.durationMs;

    const minEndMs = bounds.startMs + win.durationMs;
    const nextEndMs = clamp(this.panStartEndMs + deltaMs, minEndMs, bounds.endMs);
    const atLiveEdge = !bounds.isManual && Math.abs(bounds.endMs - nextEndMs) < 1000;

    this.playbackWindowEndChange.emit(atLiveEdge ? null : new Date(nextEndMs));
  }

  private updateHoverHud(clientX: number): void {
    const rect = this.getTrackRect();
    const width = rect && rect.width > 0 ? rect.width : this.trackWidthPx();
    if (width <= 0) return;

    const left = rect ? rect.left : 0;
    const rawPct = clamp(((clientX - left) / width) * 100, 0, 100);
    const win = this.visibleWindow();
    const targetMs = win.startMs + win.durationMs * (rawPct / 100);
    const hoverDate = new Date(targetMs);

    const halfWindowMs = Math.max(5000, win.durationMs * 0.015);
    const nearby = findNearestEventsBinary(this.sortedFilteredEvents(), targetMs, halfWindowMs);
    const getColor = this.getAnalyticColor();
    const uniqueColors: string[] = [];
    for (const ev of nearby) {
      const c = getColor(ev.analitica);
      if (!uniqueColors.includes(c)) {
        uniqueColors.push(c);
        if (uniqueColors.length >= 3) break;
      }
    }

    const startDay = new Date(win.startMs).getDate();
    const endDay = new Date(win.endMs).getDate();
    const dateLabel = startDay !== endDay || this.selectedManualDate() !== null
      ? `${hoverDate.getDate()}/${hoverDate.getMonth() + 1}`
      : '';

    this.hoverHud.set({
      visible: true,
      rawLeftPct: rawPct,
      hudLeftPct: clamp(rawPct, 7, 93),
      timeLabel: formatClockLabel(hoverDate, true),
      dateLabel,
      eventCount: nearby.length,
      eventColors: uniqueColors
    });
  }

  // ── Zoom Controls ──────────────────────────────────────────────────────────
  stepZoom(direction: -1 | 1): void {
    this.zoomMenuOpen.set(false);
    const anchorRatio = this.playheadLeftPct() / 100;
    this.applyZoomStep(direction, anchorRatio);
  }

  selectZoomPreset(seconds: number): void {
    this.zoomMenuOpen.set(false);
    const anchorRatio = this.playheadLeftPct() / 100;
    this.commitZoom(seconds, anchorRatio);
  }

  toggleZoomMenu(event: Event): void {
    event.stopPropagation();
    this.calendarOpen.set(false);
    this.openCluster.set(null);
    this.zoomMenuOpen.update(v => !v);
  }

  private applyZoomStep(direction: 1 | -1, anchorRatio: number): void {
    const current = this.zoomRangeSeconds();
    let idx = TIMELINE_ZOOM_STEPS.findIndex(s => s >= current);
    if (idx === -1) idx = TIMELINE_ZOOM_STEPS.length - 1;

    const nextIdx = clamp(idx + direction, 0, TIMELINE_ZOOM_STEPS.length - 1);
    const nextSec = TIMELINE_ZOOM_STEPS[nextIdx];
    if (nextSec !== current) {
      this.commitZoom(nextSec, anchorRatio);
    }
  }

  private commitZoom(nextZoomSeconds: number, anchorRatio: number): void {
    const result = computeZoomedWindow(
      this.visibleWindow(),
      this.timelineBounds(),
      nextZoomSeconds,
      anchorRatio
    );
    this.zoomChange.emit(result.zoomSeconds);
    this.playbackWindowEndChange.emit(result.windowEnd);
  }

  // ── Event Flags & Cluster Popover ──────────────────────────────────────────
  isFlagSelected(cluster: TimelineFlagCluster): boolean {
    const selId = this.selectedFlagId();
    if (!selId) return false;
    return cluster.event.id === selId || cluster.events.some(e => e.id === selId);
  }

  onFlagClicked(cluster: TimelineFlagCluster, event: MouseEvent): void {
    event.stopPropagation();
    event.preventDefault();
    if (this.suppressedFlagDrag) return;

    this.zoomMenuOpen.set(false);
    this.calendarOpen.set(false);

    if (cluster.count <= 1) {
      this.openCluster.set(null);
      this.flagClick.emit({ event: cluster.event, count: 1, nativeEvent: event });
      return;
    }

    const autoZoom = computeClusterAutoZoom(
      cluster,
      this.timelineBounds(),
      this.zoomRangeSeconds()
    );
    if (autoZoom) {
      this.openCluster.set(null);
      this.zoomChange.emit(autoZoom.zoomSeconds);
      this.playbackWindowEndChange.emit(autoZoom.windowEnd);
      this.flagClick.emit({ event: cluster.event, count: cluster.count, nativeEvent: event });
      return;
    }

    // Max zoom / simultaneous alerts: toggle compact cluster list popover
    const currentlyOpen = this.openCluster();
    if (currentlyOpen && currentlyOpen.id === cluster.id) {
      this.openCluster.set(null);
    } else {
      this.openCluster.set(cluster);
    }
  }

  selectClusterEvent(ev: EventRecord, mouseEvent: MouseEvent): void {
    mouseEvent.stopPropagation();
    mouseEvent.preventDefault();
    this.openCluster.set(null);
    this.flagClick.emit({ event: ev, count: 1, nativeEvent: mouseEvent });
  }

  closeClusterPopover(event?: Event): void {
    event?.stopPropagation();
    this.openCluster.set(null);
  }

  // ── Event-Driven Transport Controls (3 buttons: Prev, Play/Pause, Next) ──
  goToPreviousEvent(): void {
    this.closeAllPopovers();
    const target = findPreviousEvent(
      this.sortedFilteredEvents(),
      this.selectedFlagId(),
      this.effectivePointerDate().getTime()
    );
    if (target) {
      this.flagClick.emit({ event: target, count: 1 });
    }
  }

  goToNextEvent(): void {
    this.closeAllPopovers();
    if (this.playbackMode() === 'live') return;

    const target = findNextEvent(
      this.sortedFilteredEvents(),
      this.selectedFlagId(),
      this.effectivePointerDate().getTime()
    );
    if (target) {
      this.flagClick.emit({ event: target, count: 1 });
    } else {
      this.goLive();
    }
  }

  togglePlayPause(): void {
    this.closeAllPopovers();
    if (this.playbackMode() === 'live') {
      const now = this.effectiveNow();
      this.playbackWindowEndChange.emit(now);
      this.timeChange.emit(now);
      this.playbackModeChange.emit('playback');
      this.pausedChange.emit(true);
    } else {
      this.goLive();
    }
  }

  goLive(): void {
    this.closeAllPopovers();
    const now = new Date();
    this.playbackModeChange.emit('live');
    this.pausedChange.emit(false);
    this.playbackWindowEndChange.emit(null);
    this.timeChange.emit(now);
    this.returnToLive.emit();
  }

  // ── Clock Segment Editing (Commit on Enter or Blur only) ───────────────────
  onTimeSegmentFocus(event: FocusEvent): void {
    this.isEditingTime = true;
    const input = event.target as HTMLInputElement | null;
    input?.select();
  }

  onTimeSegmentInput(segment: 'h' | 'm' | 's', rawVal: string, nextInput?: HTMLInputElement): void {
    const clean = rawVal.replace(/\D/g, '').slice(0, 2);
    if (segment === 'h') this.hoursSegmentStr.set(clean);
    else if (segment === 'm') this.minutesSegmentStr.set(clean);
    else this.secondsSegmentStr.set(clean);

    if (clean.length === 2 && nextInput) {
      nextInput.focus();
      nextInput.select();
    }
  }

  onTimeSegmentKeydown(
    event: KeyboardEvent,
    prevInput?: HTMLInputElement,
    nextInput?: HTMLInputElement
  ): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      this.isEditingTime = false;
      this.commitTimeSegments();
      (event.target as HTMLInputElement | null)?.blur();
      return;
    }
    if (event.key === 'ArrowRight' && nextInput) {
      event.preventDefault();
      nextInput.focus();
      nextInput.select();
    } else if (event.key === 'ArrowLeft' && prevInput) {
      event.preventDefault();
      prevInput.focus();
      prevInput.select();
    }
  }

  onTimeSegmentBlur(): void {
    if (!this.isEditingTime) return;
    this.isEditingTime = false;
    this.commitTimeSegments();
  }

  private commitTimeSegments(): void {
    let h = parseInt(this.hoursSegmentStr(), 10);
    let m = parseInt(this.minutesSegmentStr(), 10);
    let s = parseInt(this.secondsSegmentStr(), 10);

    h = Number.isFinite(h) ? clamp(h, 0, 23) : 0;
    m = Number.isFinite(m) ? clamp(m, 0, 59) : 0;
    s = Number.isFinite(s) ? clamp(s, 0, 59) : 0;

    const pad = (n: number) => n.toString().padStart(2, '0');
    this.hoursSegmentStr.set(pad(h));
    this.minutesSegmentStr.set(pad(m));
    this.secondsSegmentStr.set(pad(s));

    const baseDate = this.selectedManualDate() ?? this.effectivePointerDate();
    const updated = new Date(
      baseDate.getFullYear(),
      baseDate.getMonth(),
      baseDate.getDate(),
      h, m, s, 0
    );
    const now = this.effectiveNow();

    if (updated.getTime() >= now.getTime()) {
      this.goLive();
      return;
    }

    if (this.playbackMode() === 'live') {
      this.playbackWindowEndChange.emit(new Date(this.timelineBounds().endMs));
      this.playbackModeChange.emit('playback');
      this.pausedChange.emit(true);
    }
    this.timeChange.emit(updated);
  }

  // ── Visual Calendar Popover ────────────────────────────────────────────────
  toggleCalendar(event: Event): void {
    event.stopPropagation();
    this.zoomMenuOpen.set(false);
    this.openCluster.set(null);
    this.calendarOpen.update(v => {
      const next = !v;
      if (next) {
        const ref = this.selectedManualDate() ?? this.effectiveNow();
        this.calendarViewMonth.set(ref.getMonth());
        this.calendarViewYear.set(ref.getFullYear());
      }
      return next;
    });
  }

  prevCalendarMonth(event: Event): void {
    event.stopPropagation();
    const m = this.calendarViewMonth();
    if (m > 0) {
      this.calendarViewMonth.set(m - 1);
    } else {
      this.calendarViewMonth.set(11);
      this.calendarViewYear.update(y => y - 1);
    }
  }

  nextCalendarMonth(event: Event): void {
    event.stopPropagation();
    const m = this.calendarViewMonth();
    if (m < 11) {
      this.calendarViewMonth.set(m + 1);
    } else {
      this.calendarViewMonth.set(0);
      this.calendarViewYear.update(y => y + 1);
    }
  }

  selectCalendarDate(cell: TimelineCalendarCell, event: Event): void {
    event.stopPropagation();
    if (!cell.date || cell.isFuture) return;
    this.calendarOpen.set(false);
    this.dateChange.emit(new Date(cell.date.getFullYear(), cell.date.getMonth(), cell.date.getDate()));
  }

  selectRolling24h(event: Event): void {
    event.stopPropagation();
    this.calendarOpen.set(false);
    this.zoomChange.emit(86400);
    this.dateChange.emit(null);
    this.returnToLive.emit();
  }

  // ── Helpers ────────────────────────────────────────────────────────────────
  formatEventTime(ts: Date): string {
    return formatClockLabel(new Date(ts), true);
  }

  private closeAllPopovers(): void {
    this.openCluster.set(null);
    this.zoomMenuOpen.set(false);
    this.calendarOpen.set(false);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (!target || !this.hostRef.nativeElement.contains(target)) {
      this.closeAllPopovers();
    } else if (
      !target.closest('.timeline-zoom-wrapper') &&
      !target.closest('.timeline-date-wrapper') &&
      !target.closest('.timeline-cluster-popover') &&
      !target.closest('.timeline-pin')
    ) {
      this.closeAllPopovers();
    }
  }

  @HostListener('document:keydown', ['$event'])
  onDocumentKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (this.openCluster() || this.zoomMenuOpen() || this.calendarOpen()) {
        this.closeAllPopovers();
        event.stopPropagation();
      }
      return;
    }

    const active = document.activeElement as HTMLElement | null;
    if (!active || !this.hostRef.nativeElement.contains(active)) {
      return;
    }
    const tag = active.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active.isContentEditable) {
      return;
    }

    if (event.key === ' ' || event.code === 'Space') {
      event.preventDefault();
      this.togglePlayPause();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this.goToPreviousEvent();
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      this.goToNextEvent();
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      this.stepZoom(-1);
    } else if (event.key === '-') {
      event.preventDefault();
      this.stepZoom(1);
    } else if (event.key === 'l' || event.key === 'L') {
      event.preventDefault();
      this.goLive();
    }
  }
}
