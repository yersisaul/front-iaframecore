import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CustomSelectComponent, SelectOption } from './custom-select.component';

@Component({
  standalone: true,
  imports: [CustomSelectComponent],
  template: `
    <app-custom-select
      [variant]="variant()"
      [groupTabs]="groupTabs()"
      inputId="test-select"
      placeholder="Selecciona…"
      [options]="options"
      [value]="value"
      [disabled]="disabled()"
      (valueChange)="changes.push($event); value = $event">
    </app-custom-select>
    <button id="outside" type="button">fuera</button>
  `
})
class HostComponent {
  options: SelectOption[] = [
    { value: 'a', label: 'Alfa', hint: 'Primera', group: 'Catálogo' },
    { value: 'b', label: 'Beta', disabled: true, group: 'Catálogo' },
    { value: 'c', label: 'Gamma', group: 'Mis plantillas' }
  ];
  value: string | null = null;
  variant = signal<'pill' | 'field'>('field');
  disabled = signal(false);
  groupTabs = signal(false);
  changes: string[] = [];
}

describe('CustomSelectComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let el: HTMLElement;

  const trigger = () => el.querySelector('.custom-select-trigger') as HTMLButtonElement;
  const optionEls = () => Array.from(el.querySelectorAll('.custom-select-menu .dropdown-item')) as HTMLButtonElement[];

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    el = fixture.nativeElement;
    fixture.detectChanges();
  });

  it('keeps the compact pill look by default and the full-width field look with variant="field"', () => {
    expect(el.querySelector('.cs-field')).not.toBeNull();
    expect(el.querySelector('app-custom-select')?.classList.contains('is-field')).toBe(true);

    host.variant.set('pill');
    fixture.detectChanges();
    expect(el.querySelector('.cs-field')).toBeNull();
    expect(el.querySelector('.custom-select-wrapper')?.classList.contains('d-inline-block')).toBe(true);
  });

  it('shows the placeholder and exposes the id on the trigger for <label for>', () => {
    expect(el.querySelector('.custom-select-label')?.textContent?.trim()).toBe('Selecciona…');
    expect(trigger().id).toBe('test-select');
  });

  it('renders group titles once per group, the hint per option, marks the selection and emits on click', () => {
    trigger().click();
    fixture.detectChanges();

    expect(Array.from(el.querySelectorAll('.custom-select-group-label')).map(g => g.textContent?.trim())).toEqual([
      'Catálogo',
      'Mis plantillas'
    ]);
    expect(optionEls().map(o => o.dataset['value'])).toEqual(['a', 'b', 'c']);
    expect(optionEls()[0].querySelector('.option-hint')?.textContent).toContain('Primera');

    optionEls()[2].click();
    fixture.detectChanges();

    expect(host.changes).toEqual(['c']);
    expect(el.querySelector('.custom-select-menu')).toBeNull();
    expect(el.querySelector('.custom-select-label')?.textContent?.trim()).toBe('Gamma');

    trigger().click();
    fixture.detectChanges();
    expect(optionEls()[2].classList.contains('active')).toBe(true);
  });

  it('does not allow selecting a disabled option', () => {
    trigger().click();
    fixture.detectChanges();
    expect(optionEls()[1].disabled).toBe(true);
    optionEls()[1].click();
    fixture.detectChanges();
    expect(host.changes).toEqual([]);
  });

  it('closes on outside click and on Escape', () => {
    trigger().click();
    fixture.detectChanges();
    (el.querySelector('#outside') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.custom-select-menu')).toBeNull();

    trigger().click();
    fixture.detectChanges();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(el.querySelector('.custom-select-menu')).toBeNull();
  });

  it('supports keyboard navigation skipping disabled options and Enter to select', () => {
    const press = (key: string) => {
      trigger().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      fixture.detectChanges();
    };

    press('ArrowDown'); // abre y activa la primera habilitada (a)
    press('ArrowDown'); // salta b (deshabilitada) -> c
    press('Enter');

    expect(host.changes).toEqual(['c']);
    expect(el.querySelector('.custom-select-menu')).toBeNull();
  });

  it('shows Todas + one tab per group when groupTabs is on, and filters the list by tab', () => {
    // sin groupTabs no hay pestañas
    trigger().click();
    fixture.detectChanges();
    expect(el.querySelector('.custom-select-tabs')).toBeNull();
    (el.querySelector('#outside') as HTMLButtonElement).click();
    fixture.detectChanges();

    host.groupTabs.set(true);
    fixture.detectChanges();
    trigger().click();
    fixture.detectChanges();

    const tabEls = () => Array.from(el.querySelectorAll('.custom-select-tab')) as HTMLButtonElement[];
    expect(tabEls().map(t => t.textContent?.trim())).toEqual(['Todas', 'Catálogo', 'Mis plantillas']);
    expect(tabEls()[0].classList.contains('active')).toBe(true);
    expect(optionEls().length).toBe(3);
    expect(el.querySelectorAll('.custom-select-group-label').length).toBe(2);

    tabEls()[2].click();
    fixture.detectChanges();
    expect(el.querySelector('.custom-select-menu')).not.toBeNull(); // cambiar de pestaña no cierra el menú
    expect(optionEls().map(o => o.dataset['value'])).toEqual(['c']);
    expect(el.querySelectorAll('.custom-select-group-label').length).toBe(0); // título redundante oculto

    tabEls()[1].click();
    fixture.detectChanges();
    expect(optionEls().map(o => o.dataset['value'])).toEqual(['a', 'b']);

    tabEls()[0].click();
    fixture.detectChanges();
    expect(optionEls().length).toBe(3);

    // Seleccionar desde una pestaña filtrada emite el valor y cierra
    tabEls()[2].click();
    fixture.detectChanges();
    optionEls()[0].click();
    fixture.detectChanges();
    expect(host.changes).toEqual(['c']);

    // Al reabrir vuelve a "Todas"
    trigger().click();
    fixture.detectChanges();
    expect(tabEls()[0].classList.contains('active')).toBe(true);
    expect(optionEls().length).toBe(3);
  });

  it('switches tabs with ArrowLeft/ArrowRight while the menu is open', () => {
    host.groupTabs.set(true);
    fixture.detectChanges();
    const press = (key: string) => {
      trigger().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      fixture.detectChanges();
    };
    press('ArrowDown'); // abre
    press('ArrowRight');
    expect(optionEls().map(o => o.dataset['value'])).toEqual(['a', 'b']);
    press('ArrowRight');
    expect(optionEls().map(o => o.dataset['value'])).toEqual(['c']);
    press('ArrowLeft');
    press('ArrowLeft');
    expect(optionEls().length).toBe(3);
  });

  it('does not open when disabled', () => {
    host.disabled.set(true);
    fixture.detectChanges();
    expect(trigger().disabled).toBe(true);
    trigger().click();
    fixture.detectChanges();
    expect(el.querySelector('.custom-select-menu')).toBeNull();
  });
});

describe('CustomSelectComponent - placeholder reactivo', () => {
  @Component({
    standalone: true,
    imports: [CustomSelectComponent],
    template: `<app-custom-select [placeholder]="text()" [options]="[]" [value]="null" [disabled]="true"></app-custom-select>`
  })
  class PlaceholderHostComponent {
    text = signal('Resolviendo modelo…');
  }

  it('actualiza la etiqueta cuando el placeholder cambia después de crear el componente', async () => {
    await TestBed.configureTestingModule({ imports: [PlaceholderHostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(PlaceholderHostComponent);
    fixture.detectChanges();
    const label = () => (fixture.nativeElement as HTMLElement).querySelector('.custom-select-label')?.textContent?.trim();
    expect(label()).toBe('Resolviendo modelo…');

    fixture.componentInstance.text.set('Ningún modelo compatible');
    fixture.detectChanges();
    expect(label()).toBe('Ningún modelo compatible');
  });
});

/** Dos selects dentro de un contenedor que corta la propagación del clic y que también se cierra con Esc (como un drawer). */
@Component({
  standalone: true,
  imports: [CustomSelectComponent],
  template: `
    <div class="panel" (click)="$event.stopPropagation()">
      <app-custom-select id="first" [options]="options" />
      <app-custom-select id="second" [options]="options" />
    </div>
  `
})
class TwoSelectsHostComponent {
  options = ['uno', 'dos'];
}

describe('CustomSelectComponent dentro de un panel', () => {
  let fixture: ComponentFixture<TwoSelectsHostComponent>;
  let el: HTMLElement;
  const triggerOf = (id: string) => el.querySelector(`#${id} .custom-select-trigger`) as HTMLButtonElement;
  const openMenus = () => el.querySelectorAll('.custom-select-menu').length;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TwoSelectsHostComponent] }).compileComponents();
    fixture = TestBed.createComponent(TwoSelectsHostComponent);
    el = fixture.nativeElement;
    document.body.appendChild(el);
    fixture.detectChanges();
  });

  afterEach(() => el.remove());

  it('abrir un select cierra el otro aunque el panel corte la propagación del clic', () => {
    triggerOf('first').click();
    fixture.detectChanges();
    expect(openMenus()).toBe(1);

    triggerOf('second').click();
    fixture.detectChanges();
    expect(openMenus()).toBe(1);
    expect(el.querySelector('#second .custom-select-menu')).not.toBeNull();

    (el.querySelector('.panel') as HTMLElement).click();
    fixture.detectChanges();
    expect(openMenus()).toBe(0);
  });

  it('Esc con el menú abierto lo cierra sin llegar al contenedor; cerrado, Esc sigue su curso', () => {
    const containerEsc = vi.fn();
    const onKeydown = (event: KeyboardEvent) => event.key === 'Escape' && containerEsc();
    document.addEventListener('keydown', onKeydown);
    try {
      triggerOf('first').click();
      fixture.detectChanges();
      triggerOf('first').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(openMenus()).toBe(0);
      expect(containerEsc).not.toHaveBeenCalled();

      triggerOf('first').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(containerEsc).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('keydown', onKeydown);
    }
  });
});

@Component({
  standalone: true,
  imports: [CustomSelectComponent, ReactiveFormsModule],
  template: `
    <app-custom-select
      variant="field"
      [searchable]="true"
      searchPlaceholder="Buscar nodo..."
      [options]="options"
      [formControl]="ctrl">
    </app-custom-select>
  `
})
class CvaSearchHostComponent {
  options: SelectOption[] = [
    { value: 'n1', label: 'Cámara Norte', hint: '192.168.1.10', badge: 4, badgeTone: 'danger' },
    { value: 'n2', label: 'Portón Vehículos', hint: '192.168.1.20', badge: 0 }
  ];
  ctrl = new FormControl<string | null>('n1');
}

describe('CustomSelectComponent - ControlValueAccessor, búsqueda y badges', () => {
  it('enlaza Reactive Forms (formControl), filtra sin tildes y muestra badges', async () => {
    await TestBed.configureTestingModule({ imports: [CvaSearchHostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(CvaSearchHostComponent);
    const host = fixture.componentInstance;
    const el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();

    expect(el.querySelector('.custom-select-label')?.textContent?.trim()).toBe('Cámara Norte');
    expect(el.querySelector('.custom-select-trigger .custom-select-badge')?.textContent?.trim()).toBe('4');

    (el.querySelector('.custom-select-trigger') as HTMLButtonElement).click();
    fixture.detectChanges();

    const searchInput = el.querySelector('.custom-select-search-input') as HTMLInputElement;
    expect(searchInput).not.toBeNull();
    searchInput.value = 'vehiculo';
    searchInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    const items = Array.from(el.querySelectorAll('.custom-select-menu .dropdown-item')) as HTMLButtonElement[];
    expect(items.length).toBe(1);
    expect(items[0].dataset['value']).toBe('n2');

    items[0].click();
    fixture.detectChanges();

    expect(host.ctrl.value).toBe('n2');
    expect(el.querySelector('.custom-select-label')?.textContent?.trim()).toBe('Portón Vehículos');

    host.ctrl.disable();
    fixture.detectChanges();
    expect((el.querySelector('.custom-select-trigger') as HTMLButtonElement).disabled).toBe(true);
  });
});

@Component({
  standalone: true,
  imports: [CustomSelectComponent],
  template: `
    <div class="container-box" style="padding: 16px; border: 1px solid #ccc;">
      <app-custom-select
        variant="field"
        menuContainerSelector=".container-box"
        [options]="options">
      </app-custom-select>
    </div>
  `
})
class ContainerWidthHostComponent {
  options = ['uno', 'dos'];
}

describe('CustomSelectComponent - menuContainerSelector', () => {
  it('ajusta left y width del menú desplegado al ancho interno del contenedor indicado', async () => {
    await TestBed.configureTestingModule({ imports: [ContainerWidthHostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(ContainerWidthHostComponent);
    const el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();

    const box = el.querySelector('.container-box') as HTMLElement;
    const trigger = el.querySelector('.custom-select-trigger') as HTMLButtonElement;
    vi.spyOn(box, 'getBoundingClientRect').mockReturnValue({
      left: 100, top: 0, right: 440, bottom: 200, width: 340, height: 200, x: 100, y: 0, toJSON: () => ({})
    });
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: 270, top: 40, right: 423, bottom: 74, width: 153, height: 34, x: 270, y: 40, toJSON: () => ({})
    });

    trigger.click();
    fixture.detectChanges();

    const menu = el.querySelector('.custom-select-menu') as HTMLElement;
    expect(menu.style.left).toBe('-153px');
    expect(menu.style.width).toBe('306px');
    expect(menu.style.right).toBe('auto');
  });
});
