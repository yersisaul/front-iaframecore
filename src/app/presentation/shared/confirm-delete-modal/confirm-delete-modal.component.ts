import { Component, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-confirm-delete-modal',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './confirm-delete-modal.component.html',
  styleUrl: './confirm-delete-modal.component.css',
  host: { '[attr.title]': 'null' }
})
export class ConfirmDeleteModalComponent {
  @Input() show: boolean = false;
  @Input() title: string = 'Confirmar eliminación';
  @Input() itemName: string = '';
  @Input() messagePrefix: string = '¿Estás seguro de que deseas eliminar permanentemente ';
  @Input() messageSuffix: string = '? Esta acción no se puede deshacer.';
  @Input() confirmText: string = 'Eliminar';
  @Input() cancelText: string = 'Cancelar';
  @Input() isDeleting: boolean = false;
  /** Icono de papelera en el botón de confirmar (para confirmaciones que no eliminan nada, se apaga). */
  @Input() showConfirmIcon: boolean = true;

  @Output() confirm = new EventEmitter<void>();
  @Output() cancel = new EventEmitter<void>();

  private backdropMouseDownTarget: EventTarget | null = null;

  onBackdropMouseDown(event: MouseEvent): void {
    if (event.button === 0) {
      this.backdropMouseDownTarget = event.target;
    }
  }

  onBackdropMouseUp(event: MouseEvent): void {
    if (
      event.button === 0 &&
      this.backdropMouseDownTarget === event.currentTarget &&
      event.target === event.currentTarget
    ) {
      this.onCancel();
    }
    this.backdropMouseDownTarget = null;
  }

  onCancel(): void {
    if (!this.isDeleting) {
      this.cancel.emit();
    }
  }

  onConfirm(): void {
    if (!this.isDeleting) {
      this.confirm.emit();
    }
  }
}
