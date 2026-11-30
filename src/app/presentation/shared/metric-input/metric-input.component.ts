import { ChangeDetectorRef, Component, ElementRef, EventEmitter, Input, Output, ViewChild, forwardRef, inject } from '@angular/core';
import { ControlValueAccessor, FormsModule, NG_VALUE_ACCESSOR } from '@angular/forms';

/**
 * Campo numérico con la unidad de medida como badge dentro del propio campo (seg, m, px, %…).
 * Es el único diseño de "número + unidad" de la app: cualquier formulario que lo necesite usa este
 * componente en vez de armar el campo y el addon a mano.
 *
 * El color de foco sale de `--metric-accent` (por defecto el primario); `--metric-accent-ink` ajusta el
 * color del texto del badge en foco y `--control-height` la altura.
 *
 * Funciona con `[value]`/`(valueChange)` y también con `formControlName` / `[formControl]` / `ngModel`.
 */
@Component({
  selector: 'app-metric-input',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './metric-input.component.html',
  styleUrl: './metric-input.component.css',
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => MetricInputComponent), multi: true }]
})
export class MetricInputComponent implements ControlValueAccessor {
  private readonly cdr = inject(ChangeDetectorRef);
  private onChange: (value: any) => void = () => {};
  private onTouched: () => void = () => {};

  @ViewChild('field', { static: true }) private field!: ElementRef<HTMLInputElement>;

  /** Unidad que se muestra como badge; sin unidad el campo se muestra sin badge. */
  @Input() unit: string | null = null;
  @Input() value: number | string | null = null;
  @Input() min: number | string | null = null;
  @Input() max: number | string | null = null;
  @Input() step: number | string | null = null;
  @Input() placeholder: string | null = null;
  /** id del <input>, para enlazarlo con un <label for>. */
  @Input() inputId: string | null = null;
  @Input() ariaLabel: string | null = null;
  /** Marca el campo con el estado de error (borde rojo). */
  @Input() invalid = false;
  @Input() disabled = false;

  /** Emite lo que entrega el campo numérico (número, o null si se vacía), igual que `ngModelChange`. */
  @Output() valueChange = new EventEmitter<any>();

  focus(): void {
    this.field.nativeElement.focus();
  }

  onFieldChange(next: any): void {
    this.value = next;
    this.onChange(next);
    this.valueChange.emit(next);
  }

  onFieldBlur(): void {
    this.onTouched();
  }

  // ── ControlValueAccessor
  writeValue(value: any): void {
    this.value = value;
    this.cdr.markForCheck();
  }

  registerOnChange(fn: (value: any) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.disabled = isDisabled;
    this.cdr.markForCheck();
  }
}
