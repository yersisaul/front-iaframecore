import {
  Component,
  ElementRef,
  Injector,
  Input,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChildren
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CALIBRATION_COLOR, type SceneZonesCanvasController } from '../analytic-canvas/analytic-canvas.component';
import { MetricInputComponent } from '../../../metric-input/metric-input.component';
import { CustomSelectComponent, SelectOption } from '../../../custom-select/custom-select.component';
import { SCENE_ZONE_NAME_MAX } from '../../../../../core/domain/entities/scene-rule.models';

@Component({
  selector: 'app-scene-zones-params-form',
  standalone: true,
  imports: [CommonModule, FormsModule, MetricInputComponent, CustomSelectComponent],
  templateUrl: './scene-zones-params-form.component.html',
  styleUrl: './scene-zones-params-form.component.css'
})
export class SceneZonesParamsFormComponent {
  private readonly injector = inject(Injector);
  private readonly zoneNameInputs = viewChildren<ElementRef<HTMLInputElement>>('zoneNameInput');

  readonly canvasSignal = signal<SceneZonesCanvasController | null>(null);
  readonly calibrationColor = CALIBRATION_COLOR;
  readonly zoneNameMax = SCENE_ZONE_NAME_MAX;

  @Input() set canvas(value: SceneZonesCanvasController | null | undefined) {
    this.canvasSignal.set(value ?? null);
  }
  get canvas(): SceneZonesCanvasController | null {
    return this.canvasSignal();
  }

  /** Tipos de zona del catálogo como opciones del selector, con su color y descripción. */
  readonly zoneTypeOptions = computed<SelectOption[]>(() => {
    const c = this.canvasSignal();
    if (!c) {
      return [];
    }
    return c.zoneTypeEntries().map(entry => ({
      value: entry.key,
      label: entry.key,
      hint: entry.description || undefined,
      color: c.getZoneColor(entry.key)
    }));
  });

  private lastFocusedClosedId: string | null = null;

  constructor() {
    // Al cerrar una zona sin nombre, su campo de nombre recibe el foco (tras pintarse la tarjeta)
    effect(() => {
      const ctrl = this.canvasSignal();
      const closedId = ctrl?.lastClosedZoneId();
      if (!ctrl || !closedId || closedId === this.lastFocusedClosedId) {
        return;
      }
      this.lastFocusedClosedId = closedId;
      const zone = untracked(() => ctrl.zones().find(z => z.id === closedId));
      if (!zone || zone.nombre.trim().length > 0) {
        return;
      }
      afterNextRender(
        () => {
          const input = this.zoneNameInputs().find(ref => ref.nativeElement.dataset['zoneId'] === closedId)?.nativeElement;
          if (input && !input.value.trim()) {
            input.focus({ preventScroll: true });
          }
        },
        { injector: this.injector }
      );
    });
  }

  onCalibrationCardClick(c: SceneZonesCanvasController, event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, select, textarea, button, a')) {
      return;
    }
    c.selectCalibration();
  }

  onCalibrationFieldFocus(c: SceneZonesCanvasController): void {
    if (!c.isCalibrationSelected()) {
      c.selectCalibration();
    }
  }

  onZoneCardClick(c: SceneZonesCanvasController, index: number, event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, select, textarea, button, a')) {
      return;
    }
    c.toggleZoneSelection(index, event);
  }

  onZoneFieldFocus(c: SceneZonesCanvasController, index: number): void {
    if (!c.selectedZoneIndexes().has(index)) {
      c.selectZone(index);
    }
  }
}
