import { ChangeDetectionStrategy, Component, ElementRef, HostListener, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-export-menu',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './export-menu.component.html',
  styleUrl: './export-menu.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ExportMenuComponent {
  private readonly elementRef = inject(ElementRef<HTMLElement>);

  readonly title = input<string>('Exportar reporte');
  readonly disabled = input<boolean>(false);

  readonly exportXlsx = output<void>();
  readonly exportCsv = output<void>();

  readonly isOpen = signal<boolean>(false);

  toggle(event: Event): void {
    event.stopPropagation();
    if (this.disabled()) return;
    this.isOpen.update(v => !v);
  }

  onSelectXlsx(): void {
    this.isOpen.set(false);
    this.exportXlsx.emit();
  }

  onSelectCsv(): void {
    this.isOpen.set(false);
    this.exportCsv.emit();
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: Event): void {
    if (!this.isOpen()) return;
    const host = this.elementRef.nativeElement;
    if (!host.contains(event.target as Node)) {
      this.isOpen.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.isOpen()) {
      this.isOpen.set(false);
    }
  }
}

