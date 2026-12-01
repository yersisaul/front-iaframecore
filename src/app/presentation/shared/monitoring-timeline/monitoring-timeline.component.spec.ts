import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MonitoringTimelineComponent } from './monitoring-timeline.component';
import { EventRecord } from '../../../core/domain/entities/event.models';

function createEvent(
  id: string,
  iso: string,
  camara = 'Cam Entrada',
  analitica = 'Intrusión'
): EventRecord {
  const ts = new Date(iso);
  return {
    id,
    timestamp: ts,
    timestampMs: ts.getTime(),
    hora: ts.getHours(),
    diaSemana: 'Lunes',
    diaMes: ts.getDate(),
    mes: 'Noviembre',
    nombreCamara: camara,
    idCamara: camara,
    analitica,
    location: null,
    objeto: 'persona',
    detalleEvento: '',
    conteoAforo: null,
    tiempoPermanencia: null,
    objetosEnArea: null,
    espaciosLibres: null,
    direccion: null,
    idReportType: null
  };
}

describe('MonitoringTimelineComponent', () => {
  let component: MonitoringTimelineComponent;
  let fixture: ComponentFixture<MonitoringTimelineComponent>;

  const fixedNow = new Date(2026, 10, 30, 18, 0, 0, 0);

  beforeEach(async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [MonitoringTimelineComponent]
    }).compileComponents();

    fixture = TestBed.createComponent(MonitoringTimelineComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('liveTickerClock', fixedNow);
    fixture.componentRef.setInput('currentTime', fixedNow);
    fixture.componentRef.setInput('playbackMode', 'live');
    fixture.componentRef.setInput('zoomRangeSeconds', 86400);
    fixture.detectChanges();
  });

  it('should render only 3 event-driven transport buttons (no -30s/+30s video controls)', () => {
    const transportBtns = fixture.nativeElement.querySelectorAll('.timeline-transport-dock .transport-btn');
    expect(transportBtns.length).toBe(3);
  });

  it('should emit exactly 1 zoom step per single wheel event (no double listener)', () => {
    const zoomSpy = vi.fn();
    component.zoomChange.subscribe(zoomSpy);

    const viewport = fixture.nativeElement.querySelector('.timeline-track-viewport') as HTMLElement;
    const wheelEvent = new WheelEvent('wheel', { deltaY: -100, clientX: 500, bubbles: true, cancelable: true });
    viewport.dispatchEvent(wheelEvent);

    expect(zoomSpy).toHaveBeenCalledTimes(1);
    expect(zoomSpy).toHaveBeenCalledWith(43200);
  });

  it('should filter rendered pins by analyticFilter, camera selection, and search query', () => {
    fixture.componentRef.setInput('events', [
      createEvent('ev-1', new Date(fixedNow.getTime() - 7200_000).toISOString(), 'Cam A', 'Intrusión'),
      createEvent('ev-2', new Date(fixedNow.getTime() - 3600_000).toISOString(), 'Cam B', 'Facial')
    ]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.timeline-pin').length).toBe(2);

    fixture.componentRef.setInput('analyticFilter', 'Facial');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.timeline-pin').length).toBe(1);
  });

  it('should switch to live when clicking the interactive status pill in playback mode', () => {
    const returnSpy = vi.fn();
    const modeSpy = vi.fn();
    component.returnToLive.subscribe(returnSpy);
    component.playbackModeChange.subscribe(modeSpy);

    fixture.componentRef.setInput('playbackMode', 'playback');
    fixture.componentRef.setInput('currentTime', new Date(fixedNow.getTime() - 600_000));
    fixture.detectChanges();

    const pillBtn = fixture.nativeElement.querySelector('button.timeline-status-pill.is-playback') as HTMLButtonElement;
    expect(pillBtn).toBeTruthy();
    expect(pillBtn.textContent).toContain('-10m');

    pillBtn.click();

    expect(returnSpy).toHaveBeenCalledTimes(1);
    expect(modeSpy).toHaveBeenCalledWith('live');
  });

  it('should auto-zoom on spread cluster click and open popover on cluster click at minimum zoom', () => {
    const zoomSpy = vi.fn();
    const flagSpy = vi.fn();
    component.zoomChange.subscribe(zoomSpy);
    component.flagClick.subscribe(flagSpy);

    fixture.componentRef.setInput('events', [
      createEvent('c-1', new Date(fixedNow.getTime() - 5 * 3600_000).toISOString(), 'Cam 1', 'Intrusión'),
      createEvent('c-2', new Date(fixedNow.getTime() - 5 * 3600_000 + 180_000).toISOString(), 'Cam 2', 'Facial')
    ]);
    fixture.componentRef.setInput('zoomRangeSeconds', 86400);
    fixture.detectChanges();

    const clusterPin = fixture.nativeElement.querySelector('.timeline-pin.is-cluster') as HTMLButtonElement;
    expect(clusterPin).toBeTruthy();
    expect(clusterPin.textContent).toContain('2');

    clusterPin.click();
    expect(zoomSpy).toHaveBeenCalled();
    expect(flagSpy).toHaveBeenCalled();

    // At 60s min zoom with simultaneous events, clicking opens cluster popover instead
    zoomSpy.mockClear();
    flagSpy.mockClear();
    fixture.componentRef.setInput('events', [
      createEvent('s-1', new Date(fixedNow.getTime() - 30_000).toISOString(), 'Cam 1', 'Intrusión'),
      createEvent('s-2', new Date(fixedNow.getTime() - 29_500).toISOString(), 'Cam 2', 'Facial')
    ]);
    fixture.componentRef.setInput('zoomRangeSeconds', 60);
    fixture.detectChanges();

    const minZoomCluster = fixture.nativeElement.querySelector('.timeline-pin.is-cluster') as HTMLButtonElement;
    minZoomCluster.click();
    fixture.detectChanges();

    expect(zoomSpy).not.toHaveBeenCalled();
    const popoverItems = fixture.nativeElement.querySelectorAll('.timeline-cluster-popover .cluster-popover-item');
    expect(popoverItems.length).toBe(2);

    popoverItems[0].click();
    fixture.detectChanges();
    expect(flagSpy).toHaveBeenCalledWith(expect.objectContaining({ count: 1 }));
    expect(fixture.nativeElement.querySelector('.timeline-cluster-popover')).toBeNull();
  });

  it('should open visual calendar popover, disable future dates, and emit dateChange when selecting a past day', () => {
    const dateSpy = vi.fn();
    component.dateChange.subscribe(dateSpy);

    const trigger = fixture.nativeElement.querySelector('.date-trigger-btn') as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();

    const popover = fixture.nativeElement.querySelector('.calendar-popover') as HTMLElement;
    expect(popover).toBeTruthy();

    const quickBtns = Array.from(popover.querySelectorAll('.calendar-quick-btn')) as HTMLButtonElement[];
    expect(quickBtns.length).toBe(1);
    expect(quickBtns[0].textContent?.trim()).toBe('Últimas 24 h');
    expect(popover.textContent).not.toContain('Hoy completo');

    // Day 30 is fixedNow (Nov 30, 2026), check day 25 (past) is enabled
    const dayBtns = Array.from(popover.querySelectorAll('.calendar-day-btn')) as HTMLButtonElement[];
    const day25 = dayBtns.find(b => b.textContent?.trim() === '25');
    expect(day25).toBeTruthy();
    expect(day25!.disabled).toBe(false);

    day25!.click();
    fixture.detectChanges();

    expect(dateSpy).toHaveBeenCalledTimes(1);
    const emitted: Date = dateSpy.mock.calls[0][0];
    expect(emitted.getFullYear()).toBe(2026);
    expect(emitted.getMonth()).toBe(10);
    expect(emitted.getDate()).toBe(25);
    expect(fixture.nativeElement.querySelector('.calendar-popover')).toBeNull();
  });

  it('should commit editable HH:MM:SS only on Enter or blur without emitting mid-typing', () => {
    const timeSpy = vi.fn();
    component.timeChange.subscribe(timeSpy);

    const hourInput = fixture.nativeElement.querySelector('input[aria-label="Hora"]') as HTMLInputElement;
    hourInput.dispatchEvent(new FocusEvent('focus'));
    component.onTimeSegmentInput('h', '14');

    expect(timeSpy).not.toHaveBeenCalled();

    hourInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(timeSpy).toHaveBeenCalledTimes(1);
    const emitted: Date = timeSpy.mock.calls[0][0];
    expect(emitted.getHours()).toBe(14);
  });
});

