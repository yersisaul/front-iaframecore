import { Component, DestroyRef, ElementRef, computed, forwardRef, inject, input, linkedSignal, output, signal } from '@angular/core';
import { CommonModule, DOCUMENT } from '@angular/common';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { stripDiacritics } from '../../../core/utils/analytic-display.util';

export interface SelectOption {
  label: string;
  value: any;
  /** Texto secundario (p. ej. descripción corta) mostrado bajo la etiqueta. */
  hint?: string;
  disabled?: boolean;
  /** Título de grupo: se muestra un encabezado cuando cambia entre opciones consecutivas. */
  group?: string;
  /** Color del punto que identifica la opción (p. ej. el tipo de zona); también en el disparador. */
  color?: string;
  /** Insignia / cantidad opcional alineada a la derecha. */
  badge?: string | number;
  /** Tono visual de la insignia. */
  badgeTone?: 'neutral' | 'danger' | 'primary' | 'success';
  /** Clase `icon-*` opcional mostrada en la opción o disparador. */
  icon?: string;
}

/** Alto aproximado del menú desplegado (px): si no cabe debajo, se abre hacia arriba. */
const MENU_HEIGHT_PX = { pill: 210, field: 256, fieldWithTabs: 282 } as const;
const SEARCH_HEIGHT_PX = 46;
const UNSET_VALUE = Symbol('custom-select-unset');

const textOrEmpty = (value: string | null | undefined) => value ?? '';

@Component({
  selector: 'app-custom-select',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './custom-select.component.html',
  styleUrl: './custom-select.component.css',
  host: { '[class.is-field]': "variant() === 'field'", '[class.is-open]': 'isOpen()' },
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => CustomSelectComponent),
      multi: true
    }
  ]
})
export class CustomSelectComponent implements ControlValueAccessor {
  private elementRef = inject(ElementRef);
  private document = inject(DOCUMENT);
  /** Listeners globales activos solo mientras el menú está abierto. */
  private detachGlobalListeners: (() => void) | null = null;
  private onChange: (value: any) => void = () => {};
  private onTouched: () => void = () => {};
  private readonly cvaDisabled = signal<boolean>(false);
  private readonly cvaValue = signal<any>(null);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.removeGlobalListeners());
  }

  readonly options = input.required<(string | number | SelectOption)[]>();
  readonly value = input<any>(UNSET_VALUE);
  readonly placeholder = input('Seleccionar', { transform: textOrEmpty });
  readonly labelPrefix = input('', { transform: textOrEmpty });
  readonly labelSuffix = input('', { transform: textOrEmpty });
  readonly disabled = input(false);
  readonly isDisabled = computed(() => this.disabled() || this.cvaDisabled());
  readonly size = input<'sm' | 'md' | 'lg'>('sm');
  /** 'pill' (por defecto): compacto, para límites y filtros. 'field': campo de formulario a todo el ancho. */
  readonly variant = input<'pill' | 'field'>('pill');
  /** id del botón disparador, para enlazarlo con un <label for>. */
  readonly inputId = input<string | null>(null);
  readonly ariaLabel = input('');
  /** Muestra pestañas en la cabecera del menú ("Todas" + una por cada `group`) para filtrar rápido. */
  readonly groupTabs = input(false);
  readonly allTabLabel = input('Todas');
  /** Muestra un buscador interno dentro del menú desplegable. */
  readonly searchable = input(false);
  readonly searchPlaceholder = input('Buscar...', { transform: textOrEmpty });
  readonly emptyText = input('Sin resultados', { transform: textOrEmpty });
  /** Clase `icon-*` opcional fija en el disparador (si la opción elegida no define `icon`). */
  readonly triggerIcon = input<string | null>(null);
  /** Ancho mínimo del menú desplegado (útil cuando el disparador es compacto pero el menú incluye búsqueda/hints). */
  readonly menuMinWidth = input<string | null>(null);
  /** Selector del contenedor ancestro cuyo ancho interno útil adoptará el menú desplegable. */
  readonly menuContainerSelector = input<string | null>(null);

  readonly valueChange = output<any>();
  /** El menú se abrió (`true`) o se cerró (`false`). */
  readonly openChange = output<boolean>();

  readonly normalizedOptions = computed<SelectOption[]>(() =>
    (this.options() || []).map(opt =>
      typeof opt === 'object' && opt !== null && 'value' in opt ? opt : { label: String(opt), value: opt }
    )
  );
  /** Valor mostrado: `[value]` explícito si está enlazado, o el recibido por ControlValueAccessor (`formControlName`). */
  readonly selectedValue = linkedSignal<any>(() => {
    const external = this.value();
    return external !== UNSET_VALUE ? external : this.cvaValue();
  });
  readonly isOpen = signal<boolean>(false);
  readonly openUpward = signal<boolean>(false);
  readonly menuLeftPx = signal<number | null>(null);
  readonly menuWidthPx = signal<number | null>(null);
  readonly activeIndex = signal<number>(-1);
  /** Grupo seleccionado en las pestañas; null = "Todas". */
  readonly activeTab = signal<string | null>(null);
  readonly searchQuery = signal<string>('');

  /** Grupos distintos, en orden de aparición. */
  readonly groupNames = computed<string[]>(() => {
    const names: string[] = [];
    for (const opt of this.normalizedOptions()) {
      if (opt.group && !names.includes(opt.group)) {
        names.push(opt.group);
      }
    }
    return names;
  });

  readonly hasTabs = computed<boolean>(() => this.groupTabs() && this.groupNames().length > 1);

  /** Opciones visibles según la pestaña activa y el buscador interno. */
  readonly visibleOptions = computed<SelectOption[]>(() => {
    const tab = this.activeTab();
    const all = this.normalizedOptions();
    const byTab = this.hasTabs() && tab !== null ? all.filter(opt => opt.group === tab) : all;
    if (!this.searchable()) return byTab;
    const rawQ = stripDiacritics(this.searchQuery().trim().toLowerCase());
    if (!rawQ) return byTab;
    return byTab.filter(opt => {
      const lbl = stripDiacritics((opt.label || '').toLowerCase());
      const hint = stripDiacritics((opt.hint || '').toLowerCase());
      return lbl.includes(rawQ) || hint.includes(rawQ);
    });
  });

  readonly resolvedTriggerIcon = computed(() => this.selectedOption()?.icon || this.triggerIcon());

  readonly selectedOption = computed(() => {
    const val = this.selectedValue();
    if (val === null || val === undefined) return null;
    return this.normalizedOptions().find(opt => String(opt.value) === String(val)) || null;
  });

  readonly displayLabel = computed(() => {
    const selected = this.selectedOption();
    if (selected) {
      return `${this.labelPrefix()}${selected.label}${this.labelSuffix()}`;
    }
    const rawVal = this.selectedValue();
    if (rawVal !== null && rawVal !== undefined && rawVal !== '') {
      return `${this.labelPrefix()}${rawVal}${this.labelSuffix()}`;
    }
    return this.placeholder();
  });

  readonly isPlaceholder = computed(() => {
    const rawVal = this.selectedValue();
    return !this.selectedOption() && (rawVal === null || rawVal === undefined || rawVal === '');
  });

  isSelected(optValue: any): boolean {
    const val = this.selectedValue();
    if (val === null || val === undefined) return false;
    return String(optValue) === String(val);
  }

  /** Indica si antes de la opción i hay que pintar el encabezado de su grupo. */
  showGroupHeader(index: number): boolean {
    // Con una pestaña de grupo activa el título sería redundante
    if (this.hasTabs() && this.activeTab() !== null) return false;
    const opts = this.visibleOptions();
    const group = opts[index]?.group;
    return !!group && (index === 0 || opts[index - 1].group !== group);
  }

  selectTab(tab: string | null, event?: Event): void {
    event?.stopPropagation();
    this.activeTab.set(tab);
    this.activeIndex.set(this.visibleOptions().findIndex(o => !o.disabled));
  }

  private shiftTab(step: 1 | -1): void {
    const tabs: (string | null)[] = [null, ...this.groupNames()];
    const idx = tabs.indexOf(this.activeTab());
    this.selectTab(tabs[(idx + step + tabs.length) % tabs.length]);
  }

  toggleOpen(event: Event): void {
    event.stopPropagation();
    if (this.isDisabled()) return;
    if (this.isOpen()) {
      this.close();
    } else {
      this.open();
    }
  }

  selectOption(opt: SelectOption, event?: Event): void {
    event?.stopPropagation();
    if (opt.disabled) return;
    this.cvaValue.set(opt.value);
    this.selectedValue.set(opt.value);
    this.onChange(opt.value);
    this.onTouched();
    this.valueChange.emit(opt.value);
    this.close();
  }

  writeValue(value: any): void {
    this.cvaValue.set(value);
  }

  registerOnChange(fn: (value: any) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(isDisabled: boolean): void {
    this.cvaDisabled.set(isDisabled);
  }

  onSearchInput(value: string): void {
    this.searchQuery.set(value);
    this.activeIndex.set(this.visibleOptions().findIndex(o => !o.disabled));
  }

  onSearchKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.moveActive(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const active = this.visibleOptions()[this.activeIndex()] ?? this.visibleOptions().find(o => !o.disabled);
      if (active) {
        this.selectOption(active);
      }
    }
  }

  onTriggerKeydown(event: KeyboardEvent): void {
    if (this.isDisabled()) return;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault();
        if (!this.isOpen()) {
          this.open();
        } else {
          this.moveActive(event.key === 'ArrowDown' ? 1 : -1);
        }
        break;
      case 'Enter':
      case ' ':
        if (this.isOpen()) {
          event.preventDefault();
          const active = this.visibleOptions()[this.activeIndex()];
          if (active) {
            this.selectOption(active);
          } else {
            this.close();
          }
        }
        break;
      case 'ArrowLeft':
      case 'ArrowRight':
        if (this.isOpen() && this.hasTabs()) {
          event.preventDefault();
          this.shiftTab(event.key === 'ArrowRight' ? 1 : -1);
        }
        break;
      case 'Tab':
        this.close();
        break;
    }
  }

  private open(): void {
    this.checkPlacement();
    this.activeTab.set(null);
    this.searchQuery.set('');
    const opts = this.visibleOptions();
    const selectedIdx = opts.findIndex(o => this.isSelected(o.value));
    this.activeIndex.set(selectedIdx >= 0 ? selectedIdx : opts.findIndex(o => !o.disabled));
    this.isOpen.set(true);
    this.addGlobalListeners();
    this.openChange.emit(true);
    if (this.searchable()) {
      queueMicrotask(() => {
        const inputEl = (this.elementRef.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.custom-select-search-input');
        inputEl?.focus();
      });
    }
  }

  private close(): void {
    if (!this.isOpen()) return;
    this.isOpen.set(false);
    this.activeIndex.set(-1);
    this.searchQuery.set('');
    this.removeGlobalListeners();
    this.onTouched();
    this.openChange.emit(false);
  }

  /**
   * Mientras está abierto: un clic fuera lo cierra y Esc lo cierra sin llegar a quien lo contiene (p. ej. un drawer
   * que también se cierra con Esc). Ambos en fase de captura: el clic que lo abrió ya pasó por `document` y no lo
   * vuelve a cerrar, y el clic en otro select cierra este antes de que aquel corte la propagación.
   */
  private addGlobalListeners(): void {
    if (this.detachGlobalListeners) return;
    const host = this.elementRef.nativeElement as HTMLElement;
    const onClick = (event: Event) => {
      if (!host.contains(event.target as Node)) {
        this.close();
      }
    };
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        this.close();
      }
    };
    this.document.addEventListener('click', onClick, true);
    this.document.addEventListener('keydown', onKeydown, true);
    this.detachGlobalListeners = () => {
      this.document.removeEventListener('click', onClick, true);
      this.document.removeEventListener('keydown', onKeydown, true);
    };
  }

  private removeGlobalListeners(): void {
    this.detachGlobalListeners?.();
    this.detachGlobalListeners = null;
  }

  private moveActive(step: 1 | -1): void {
    const opts = this.visibleOptions();
    if (opts.length === 0) return;
    let idx = this.activeIndex();
    for (let i = 0; i < opts.length; i++) {
      idx = (idx + step + opts.length) % opts.length;
      if (!opts[idx].disabled) {
        this.activeIndex.set(idx);
        return;
      }
    }
  }

  /** Abre hacia arriba si no cabe debajo, midiendo contra el contenedor con scroll más cercano (o el viewport). */
  private checkPlacement(): void {
    const hostEl = this.elementRef.nativeElement as HTMLElement;
    const trigger = hostEl.querySelector<HTMLElement>('.custom-select-trigger') ?? hostEl;
    const rect = trigger.getBoundingClientRect();

    const containerSelector = this.menuContainerSelector();
    const anchor = containerSelector ? trigger.closest<HTMLElement>(containerSelector) : null;
    const anchorRect = anchor?.getBoundingClientRect();
    if (anchor && anchorRect && anchorRect.width > 0) {
      const style = getComputedStyle(anchor);
      const padLeft = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.borderLeftWidth) || 0);
      const padRight = (parseFloat(style.paddingRight) || 0) + (parseFloat(style.borderRightWidth) || 0);
      const contentWidth = Math.round(anchorRect.width - padLeft - padRight);
      if (contentWidth > 0) {
        this.menuLeftPx.set(Math.round(anchorRect.left + padLeft - rect.left));
        this.menuWidthPx.set(contentWidth);
      } else {
        this.menuLeftPx.set(null);
        this.menuWidthPx.set(null);
      }
    } else {
      this.menuLeftPx.set(null);
      this.menuWidthPx.set(null);
    }

    const container = this.findScrollContainer(hostEl);
    const bounds = container ? container.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    const baseHeight =
      this.variant() === 'field'
        ? this.hasTabs()
          ? MENU_HEIGHT_PX.fieldWithTabs
          : MENU_HEIGHT_PX.field
        : MENU_HEIGHT_PX.pill;
    const menuHeight = baseHeight + (this.searchable() ? SEARCH_HEIGHT_PX : 0);

    const spaceBelow = bounds.bottom - rect.bottom;
    const spaceAbove = rect.top - bounds.top;
    this.openUpward.set(spaceBelow < menuHeight && spaceAbove > spaceBelow);
  }

  private findScrollContainer(el: HTMLElement): HTMLElement | null {
    let node: HTMLElement | null = el.parentElement;
    while (node) {
      const overflowY = getComputedStyle(node).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        return node;
      }
      node = node.parentElement;
    }
    return null;
  }
}
