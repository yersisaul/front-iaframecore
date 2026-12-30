import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Camera } from '../../../core/domain/entities/camera.models';
import { EventRecord } from '../../../core/domain/entities/event.models';
import { IAnalyticRepository } from '../../../core/domain/repositories/analytic.repository';
import { SearchEventsUseCase } from '../../../core/domain/use-cases/search-events.use-case';
import { AnalyticService } from '../../../core/services/analytic.service';
import { CameraDetailDrawerService } from '../../../core/services/camera-detail-drawer.service';
import { CameraService } from '../../../core/services/camera.service';
import { ReliabilityAlertService } from '../../../core/services/reliability-alert.service';
import { EventService, MAX_EVENT_POPUPS } from '../../../core/services/event.service';
import { EventPopupStackComponent } from './event-popup-stack.component';

describe('EventPopupStackComponent', () => {
  let fixture: ComponentFixture<EventPopupStackComponent>;
  let eventService: EventService;
  const getAll = vi.fn();
  const navigate = vi.fn();
  const closeModal = vi.fn();

  const event = (id: string, changes: Partial<EventRecord> = {}): EventRecord => ({
    id,
    analitica: 'Cruce de Linea',
    nombreCamara: `Cámara ${id}`,
    objeto: 'Persona',
    timestamp: new Date(2026, 0, 1, 14, 5, 9),
    ...changes
  } as EventRecord);

  const cameras = (): string[] => {
    fixture.detectChanges();
    return Array.from(fixture.nativeElement.querySelectorAll('.event-popup-data:not(.event-popup-main)') as NodeListOf<HTMLElement>)
      .map(el => el.textContent!.trim());
  };

  beforeEach(() => {
    vi.useFakeTimers();
    getAll.mockReset();
    navigate.mockReset();
    TestBed.configureTestingModule({
      imports: [EventPopupStackComponent],
      providers: [
        { provide: SearchEventsUseCase, useValue: {} },
        { provide: Router, useValue: { navigate } },
        { provide: ReliabilityAlertService, useValue: { closeModal } },
        { provide: CameraService, useValue: { cameras: () => [] } },
        { provide: IAnalyticRepository, useValue: { getAll } }
      ]
    });
    eventService = TestBed.inject(EventService);
    fixture = TestBed.createComponent(EventPopupStackComponent);
  });

  afterEach(() => vi.useRealTimers());

  it('destaca la persona o placa identificada en los reconocimientos y, en lo demás, la analítica', () => {
    const headline = (analitica: string, sujeto: string | null = null) =>
      fixture.componentInstance.headline(event('1', { analitica, sujeto }));

    expect(headline('Reconocimiento facial', 'Ana Pérez')).toEqual({ icon: 'icon-user', text: 'Ana Pérez' });
    expect(headline('Reconocimiento de placas', 'ABC123')).toEqual({ icon: 'icon-car', text: 'ABC-123' });
    expect(headline('Reconocimiento facial')).toEqual({ icon: 'icon-activity', text: 'Reconocimiento facial' });
    expect(headline('Cruce de Linea', 'ABC123').text).toBe('Cruce de Linea');
    expect(headline('Regla de escena: Control facial', 'Ana Pérez').text).toBe('Control facial');
    expect(headline('Regla de escena').text).toBe('Regla de escena');
  });

  it('anuncia la detección con analítica, cámara y hora', () => {
    eventService.notifyPopup(event('1'));
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent;
    for (const expected of ['Nueva detección', 'Cruce de Linea', 'Cámara 1', '14:05:09']) {
      expect(text).toContain(expected);
    }
  });

  it('apila el más reciente abajo, sin repetir un evento y con un máximo de avisos', () => {
    for (let i = 1; i <= MAX_EVENT_POPUPS + 1; i++) eventService.notifyPopup(event(String(i)));
    eventService.notifyPopup(event('3'));
    expect(cameras()).toEqual(['Cámara 2', 'Cámara 3', 'Cámara 4', 'Cámara 5', 'Cámara 6']);
  });

  it('retira el aviso al agotarse su tiempo en pantalla', () => {
    eventService.notifyPopup(event('1'));
    eventService.notifyPopup(event('2'));
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.event-popup-progress').dispatchEvent(new Event('animationend'));
    expect(cameras()).toEqual(['Cámara 2']);
  });

  it('al hacer clic retira el aviso y abre el detalle del evento en la vista Eventos', () => {
    const clicked = event('1');
    eventService.notifyPopup(clicked);
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.event-popup-card').click();

    expect(eventService.eventToOpen()).toBe(clicked);
    expect(navigate).toHaveBeenCalledWith(['/dashboard/eventos']);
    expect(closeModal).toHaveBeenCalled();
    expect(cameras()).toEqual([]);
  });

  it('con el panel de cámara abierto solo informa', () => {
    TestBed.inject(CameraDetailDrawerService).open({ id: 'cam-1' } as Camera);
    eventService.notifyPopup(event('1'));
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.event-popup-card').click();

    expect(navigate).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.event-popup-card').disabled).toBe(true);
    expect(cameras()).toEqual(['Cámara 1']);
  });

  it('el catálogo de analíticas se pide una vez hasta que cambia, y se reintenta si llegó vacío', () => {
    const analyticService = TestBed.inject(AnalyticService);
    const read = () => analyticService.getCatalog().subscribe();

    getAll.mockReturnValue(of([{ id: 'a-1' }]));
    read();
    read();
    expect(getAll).toHaveBeenCalledTimes(1);

    getAll.mockReturnValue(of([]));
    analyticService.invalidateCatalog();
    read();
    read();
    expect(getAll).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(30_000);
    read();
    expect(getAll).toHaveBeenCalledTimes(3);
  });
});
