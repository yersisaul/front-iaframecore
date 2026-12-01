import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { Schedule } from '../../../core/domain/entities/schedule.models';
import { SchedulePickerComponent, formatScheduleDateRange, formatScheduleTimeRange } from './schedule-picker.component';

const schedule = (
  id: string,
  start: Date,
  end: Date,
  overrides: Partial<Schedule> = {}
): Schedule =>
  ({
    id,
    name: `Horario ${id}`,
    hostFingerprint: 'HOST-1',
    analyticIds: [],
    start,
    end,
    frequency: 'diario',
    status: 'activo',
    ...overrides
  }) as Schedule;

describe('SchedulePickerComponent', () => {
  let fixture: ComponentFixture<SchedulePickerComponent>;
  const host = () => fixture.nativeElement as HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [SchedulePickerComponent] });
    fixture = TestBed.createComponent(SchedulePickerComponent);
  });

  it('formatea la franja y las fechas en corto', () => {
    const sameDay = schedule('1', new Date(2026, 0, 5, 8, 0), new Date(2026, 0, 5, 18, 30));
    expect(formatScheduleTimeRange(sameDay)).toBe('08:00 a 18:30');
    expect(formatScheduleDateRange(sameDay)).toBe('05/01/26');
    expect(formatScheduleDateRange(schedule('2', new Date(2026, 0, 5), new Date(2026, 1, 1)))).toBe('05/01/26 al 01/02/26');
  });

  it('sin horarios muestra el aviso 24/7 con el sujeto, estado vacío estético y nunca enlace de navegación', () => {
    fixture.componentRef.setInput('subject', 'La regla');
    fixture.detectChanges();

    expect(host().querySelector('.schedule-continuous-note')?.textContent?.trim()).toBe(
      'Sin horarios programados (la regla opera 24/7)'
    );
    const btn = host().querySelector('.btn-add-schedule-dashed') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toContain('Añadir Horario');

    btn!.click();
    fixture.detectChanges();

    const menu = host().querySelector('.add-schedule-dropdown-menu') as HTMLElement | null;
    expect(menu).not.toBeNull();
    expect(menu?.querySelector('.dropdown-header-count')?.textContent?.trim()).toBe('0');
    expect(menu?.querySelector('.dropdown-empty-title')?.textContent?.trim()).toBe('Sin horarios activos');
    expect(menu?.querySelector('.dropdown-empty-hint')?.textContent).toContain('Horarios');
    expect(host().querySelector('.dropdown-manage-link')).toBeNull();
  });

  it('filtra horarios inactivos en el popover, muestra frecuencia/horario y permite elegir y quitar con clic o teclado', () => {
    fixture.componentRef.setInput('schedules', [
      schedule('a', new Date(2026, 0, 5, 8, 0), new Date(2026, 0, 5, 9, 0), { frequency: 'diario', status: 'activo' }),
      schedule('b', new Date(2026, 0, 5, 10, 0), new Date(2026, 0, 5, 11, 0), { frequency: 'semanal', status: 'active' }),
      schedule('off', new Date(2026, 0, 5, 12, 0), new Date(2026, 0, 5, 13, 0), { status: 'inactivo' })
    ]);
    fixture.detectChanges();

    const selected: (string | null)[] = [];
    fixture.componentInstance.selectedId.subscribe(id => selected.push(id));

    (host().querySelector('.btn-add-schedule-dashed') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(host().querySelector('.dropdown-header-count')?.textContent?.trim()).toBe('2');
    expect(host().querySelector('.dropdown-manage-link')).toBeNull();

    const items = Array.from(host().querySelectorAll<HTMLElement>('.add-schedule-dropdown-item'));
    expect(items.map(el => el.querySelector('.item-name')?.textContent?.trim())).toEqual(['Horario a', 'Horario b']);
    expect(items[1].classList.contains('freq-semanal')).toBe(true);
    expect(items[1].querySelector('.dropdown-item-freq')?.textContent?.trim()).toBe('Semanal');
    expect(items[1].querySelector('.item-meta')?.textContent).toContain('10:00 a 11:00');
    expect(items[1].querySelector('.item-meta')?.textContent).toContain('05/01/26');

    items[1].click();
    fixture.detectChanges();

    expect(host().querySelector('.add-schedule-dropdown-menu')).toBeNull();
    expect(host().querySelector('.btn-add-schedule-dashed')).toBeNull();

    const card = host().querySelector('.schedule-bento-card') as HTMLElement | null;
    expect(card).not.toBeNull();
    expect(card?.classList.contains('freq-semanal')).toBe(true);
    expect(card?.querySelector('.schedule-bento-name')?.textContent?.trim()).toBe('Horario b');
    expect(card?.querySelector('.schedule-bento-meta')?.textContent).toContain('10:00 a 11:00');
    expect(card?.querySelector('.schedule-bento-freq')?.textContent?.trim()).toBe('Semanal');

    card!.click();
    fixture.detectChanges();

    expect(host().querySelector('.schedule-bento-card')).toBeNull();
    expect(host().querySelector('.btn-add-schedule-dashed')).not.toBeNull();

    // Selección y eliminación con teclado
    (host().querySelector('.btn-add-schedule-dashed') as HTMLButtonElement).click();
    fixture.detectChanges();
    (host().querySelectorAll<HTMLElement>('.add-schedule-dropdown-item')[0]).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter' })
    );
    fixture.detectChanges();
    expect(host().querySelector('.schedule-bento-card')?.querySelector('.schedule-bento-name')?.textContent?.trim()).toBe('Horario a');

    (host().querySelector('.schedule-bento-card') as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ' })
    );
    fixture.detectChanges();

    expect(host().querySelector('.schedule-bento-card')).toBeNull();
    expect(selected).toEqual(['b', null, 'a', null]);
  });

  it('si un horario preseleccionado está inactivo muestra la tarjeta desactivada con pastilla «Desactivado» y permite quitarlo', () => {
    fixture.componentRef.setInput('schedules', [
      schedule('off', new Date(2026, 0, 5, 12, 0), new Date(2026, 0, 5, 13, 0), { status: 'inactivo' })
    ]);
    fixture.componentRef.setInput('selectedId', 'off');
    fixture.detectChanges();

    const card = host().querySelector('.schedule-bento-card') as HTMLElement | null;
    expect(card).not.toBeNull();
    expect(card?.classList.contains('schedule-bento-card--desactivado')).toBe(true);
    expect(card?.querySelector('.schedule-bento-status')?.textContent?.trim()).toBe('Desactivado');
    expect(card?.querySelector('.schedule-bento-freq')).toBeNull();

    card!.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.selectedId()).toBeNull();
  });

  it('cierra el popover al pulsar Escape o hacer clic fuera', () => {
    fixture.componentRef.setInput('schedules', [
      schedule('a', new Date(2026, 0, 5, 8, 0), new Date(2026, 0, 5, 9, 0))
    ]);
    fixture.detectChanges();

    (host().querySelector('.btn-add-schedule-dashed') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host().querySelector('.add-schedule-dropdown-menu')).not.toBeNull();
    expect(host().classList.contains('is-open')).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(host().querySelector('.add-schedule-dropdown-menu')).toBeNull();
    expect(host().classList.contains('is-open')).toBe(false);

    (host().querySelector('.btn-add-schedule-dashed') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(host().querySelector('.add-schedule-dropdown-menu')).not.toBeNull();

    document.body.click();
    fixture.detectChanges();
    expect(host().querySelector('.add-schedule-dropdown-menu')).toBeNull();
  });
});
