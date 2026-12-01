import { TitleCasePipe } from '@angular/common';
import {
  Component,
  ElementRef,
  HostListener,
  computed,
  inject,
  input,
  model,
  signal
} from '@angular/core';
import {
  Schedule,
  formatScheduleDateRange,
  formatScheduleTimeRange
} from '../../../core/domain/entities/schedule.models';

export { formatScheduleDateRange, formatScheduleTimeRange };

function isScheduleActive(schedule: Schedule): boolean {
  const st = (schedule.status || '').trim().toLowerCase();
  return !st || st === 'activo' || st === 'active';
}

/**
 * Selector único de horario programado para formularios de analíticas y reglas de escena.
 * Cuando hay horario seleccionado muestra la tarjeta `.schedule-bento-card` (clic para quitar);
 * cuando no hay ninguno muestra el aviso 24/7 y el botón punteado `+ Añadir Horario` con su popover contextual.
 */
@Component({
  selector: 'app-schedule-picker',
  standalone: true,
  imports: [TitleCasePipe],
  host: {
    '[class.is-open]': 'isOpen()'
  },
  templateUrl: './schedule-picker.component.html',
  styleUrl: './schedule-picker.component.css'
})
export class SchedulePickerComponent {
  private readonly hostEl = inject(ElementRef<HTMLElement>);

  readonly schedules = input<Schedule[]>([]);
  /** Lo que se ejecuta de forma continua si no hay horarios («La analítica», «La regla»). */
  readonly subject = input<string>('La analítica');
  readonly selectedId = model<string | null>(null);

  readonly isOpen = signal<boolean>(false);
  readonly openDownward = signal<boolean>(false);

  readonly items = computed(() =>
    this.schedules().map(schedule => ({
      schedule,
      time: formatScheduleTimeRange(schedule),
      date: formatScheduleDateRange(schedule),
      isActive: isScheduleActive(schedule)
    }))
  );

  readonly selectedItem = computed(() => {
    const id = this.selectedId();
    if (!id) return null;
    return this.items().find(item => item.schedule.id === id) ?? null;
  });

  readonly availableItems = computed(() => this.items().filter(item => item.isActive));

  readonly continuousNotice = computed(
    () => `Sin horarios programados (${this.subject().toLowerCase()} opera 24/7)`
  );

  toggleDropdown(event: Event): void {
    event.stopPropagation();
    const nextOpen = !this.isOpen();
    if (nextOpen) {
      const rect = this.hostEl.nativeElement.getBoundingClientRect();
      if (
        rect.height > 0 &&
        rect.top < 240 &&
        typeof window !== 'undefined' &&
        window.innerHeight - rect.bottom > rect.top
      ) {
        this.openDownward.set(true);
      } else {
        this.openDownward.set(false);
      }
    }
    this.isOpen.set(nextOpen);
  }

  selectSchedule(scheduleId: string, event?: Event): void {
    event?.stopPropagation();
    this.selectedId.set(scheduleId);
    this.isOpen.set(false);
  }

  clearSelection(event?: Event): void {
    event?.stopPropagation();
    this.selectedId.set(null);
    this.isOpen.set(false);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event): void {
    if (this.isOpen() && !this.hostEl.nativeElement.contains(event.target as Node)) {
      this.isOpen.set(false);
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: Event): void {
    if (this.isOpen()) {
      this.isOpen.set(false);
      event.stopPropagation();
    }
  }
}
