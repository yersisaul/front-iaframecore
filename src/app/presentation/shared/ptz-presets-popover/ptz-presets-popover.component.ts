import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Camera, PtzPreset } from '../../../core/domain/entities/camera.models';

export interface PtzPopoverFeedback {
  text: string;
  type: 'success' | 'danger';
}

const POPOVER_WIDTH_PX = 296;
const POPOVER_MAX_HEIGHT_PX = 360;
const VIEWPORT_MARGIN_PX = 12;

@Component({
  selector: 'app-ptz-presets-popover',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './ptz-presets-popover.component.html',
  styleUrl: './ptz-presets-popover.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class PtzPresetsPopoverComponent {
  @Input() show = false;
  @Input() camera: Camera | null = null;
  @Input() x = 0;
  @Input() y = 0;
  @Input() presets: PtzPreset[] = [];
  @Input() clasePtz: string | null = null;
  @Input() isLoading = false;
  @Input() errorMessage: string | null = null;
  @Input() activePresetToken: string | null = null;
  @Input() feedbackMessage: PtzPopoverFeedback | null = null;

  @Output() selectPreset = new EventEmitter<PtzPreset>();
  @Output() refresh = new EventEmitter<void>();
  @Output() close = new EventEmitter<void>();

  get computedLeft(): number {
    if (typeof window === 'undefined') return this.x;
    const maxLeft = Math.max(VIEWPORT_MARGIN_PX, window.innerWidth - POPOVER_WIDTH_PX - VIEWPORT_MARGIN_PX);
    return Math.min(Math.max(VIEWPORT_MARGIN_PX, this.x), maxLeft);
  }

  get computedTop(): number {
    if (typeof window === 'undefined') return this.y;
    const maxTop = Math.max(VIEWPORT_MARGIN_PX, window.innerHeight - POPOVER_MAX_HEIGHT_PX - VIEWPORT_MARGIN_PX);
    return Math.min(Math.max(VIEWPORT_MARGIN_PX, this.y), maxTop);
  }

  get isPtzDisabled(): boolean {
    return (this.clasePtz || this.camera?.ptzMode) === 'desactivado';
  }

  onCardClick(preset: PtzPreset, event: MouseEvent): void {
    event.stopPropagation();
    if (this.activePresetToken === preset.token) return;
    this.selectPreset.emit(preset);
  }

  onRefreshClick(event: MouseEvent): void {
    event.stopPropagation();
    if (this.isLoading) return;
    this.refresh.emit();
  }

  onCloseClick(event: MouseEvent): void {
    event.stopPropagation();
    this.close.emit();
  }
}

