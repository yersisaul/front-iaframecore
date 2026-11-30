import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { Schedule } from '../../../core/domain/entities/schedule.models';
import { SchedulePickerComponent, formatScheduleDateRange, formatScheduleTimeRange } from './schedule-picker.component';

const schedule = (id: string, start: Date, end: Date): Schedule =>
  ({ id, name: `Horario ${id}`, start, end, frequency: 'diario', status: 'activo' }) as unknown as Schedule;

describe('SchedulePickerComponent', () => {
  let fixture: ComponentFixture<SchedulePickerComponent>;
  const host = () => fixture.nativeElement as HTMLElement;
  const chips = () => Array.from(host().querySelectorAll<HTMLElement>('.schedule-chip-item'));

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

  it('sin horarios muestra el estado vacío con el sujeto indicado', () => {
    fixture.componentRef.setInput('subject', 'La regla');
    fixture.detectChanges();
    expect(host().querySelector('.schedule-empty-subtitle')?.textContent).toContain('La regla ejecutará de forma continua');
  });

  it('selección única: pulsar elige, pulsar otra cambia y volver a pulsar la quita', () => {
    fixture.componentRef.setInput('schedules', [
      schedule('a', new Date(2026, 0, 5, 8), new Date(2026, 0, 5, 9)),
      schedule('b', new Date(2026, 0, 5, 10), new Date(2026, 0, 5, 11))
    ]);
    fixture.detectChanges();
    const selected: (string | null)[] = [];
    fixture.componentInstance.selectedId.subscribe(id => selected.push(id));

    chips()[0].click();
    fixture.detectChanges();
    expect(chips()[0].getAttribute('aria-checked')).toBe('true');
    chips()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();
    chips()[1].click();
    fixture.detectChanges();
    expect(selected).toEqual(['a', 'b', null]);
    expect(chips().some(c => c.classList.contains('is-selected'))).toBe(false);
  });
});
