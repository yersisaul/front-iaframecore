import { Component, computed, input, model } from '@angular/core';
import {
  Schedule,
  formatScheduleDateRange,
  formatScheduleTimeRange
} from '../../../core/domain/entities/schedule.models';

export { formatScheduleDateRange, formatScheduleTimeRange };

/**
 * Horarios programados del nodo con selección única (se quita volviendo a pulsar). Lo usan los formularios de
 * analítica y de regla de escena dentro de su tarjeta de sección.
 */
@Component({
  selector: 'app-schedule-picker',
  standalone: true,
  templateUrl: './schedule-picker.component.html',
  styleUrl: './schedule-picker.component.css'
})
export class SchedulePickerComponent {
  readonly schedules = input<Schedule[]>([]);
  /** Lo que se ejecuta de forma continua si no hay horarios («La analítica», «La regla»). */
  readonly subject = input<string>('La analítica');
  readonly selectedId = model<string | null>(null);

  readonly items = computed(() =>
    this.schedules().map(schedule => ({
      schedule,
      time: formatScheduleTimeRange(schedule),
      date: formatScheduleDateRange(schedule)
    }))
  );

  toggle(scheduleId: string): void {
    this.selectedId.update(current => (current === scheduleId ? null : scheduleId));
  }
}
