import { ComponentFixture, TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SceneZonesParamsFormComponent } from './scene-zones-params-form.component';
import type { EditableSceneZone, SceneZonesCanvasController } from '../analytic-canvas/analytic-canvas.component';

/** Controlador del lienzo simulado: el formulario solo lee sus señales y llama a sus métodos. */
function fakeCanvas(zonas: EditableSceneZone[]) {
  const zones = signal<EditableSceneZone[]>(zonas);
  return {
    zones,
    hoveredZoneIndex: signal<number | null>(null),
    isCalibrationHovered: signal(false),
    selectedZoneIndexes: signal(new Set<number>()),
    activeOpenZone: signal<EditableSceneZone | null>(null),
    zoneTypeEntries: signal([
      { key: 'acera', label: 'acera', description: 'Acera peatonal' },
      { key: 'puerta', label: 'puerta', description: 'Puerta / acceso' }
    ]),
    calibrationPoints: signal([] as { x: number; y: number }[]),
    calibrationWidthM: signal(3),
    calibrationLengthM: signal(10),
    hasValidCalibration: signal(false),
    hasCalibrationError: signal(false),
    isCalibrationSelected: signal(false),
    calibrationErrorText: signal<string | null>(null),
    lastClosedZoneId: signal<string | null>(null),
    setHoveredZone: vi.fn(),
    setHoveredCalibration: vi.fn(),
    selectZone: vi.fn(),
    selectCalibration: vi.fn(),
    toggleZoneSelection: vi.fn(),
    onZoneNameChange: vi.fn(),
    onZoneTypeChange: vi.fn(),
    getZoneColor: vi.fn().mockReturnValue('#3b82f6'),
    errorsByZone: computed(() => zones().map((_, i) => (i === 1 ? ['zona 2: nombre duplicado'] : []))),
    generalErrorList: signal(['calibracion: se requieren 4 puntos']),
    generateDefaultCalibrationQuad: vi.fn(),
    removeCalibration: vi.fn(),
    onCalibrationDimensionChange: vi.fn()
  } satisfies SceneZonesCanvasController;
}

describe('SceneZonesParamsFormComponent', () => {
  let fixture: ComponentFixture<SceneZonesParamsFormComponent>;
  let canvas: ReturnType<typeof fakeCanvas>;
  const host = () => fixture.nativeElement as HTMLElement;

  const zona = (id: string, nombre: string, tipo: string, originalName: string | null = nombre): EditableSceneZone => ({
    id,
    originalName,
    nombre,
    tipo,
    puntos: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.5 }],
    isClosed: true
  });

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [SceneZonesParamsFormComponent] }).compileComponents();
    fixture = TestBed.createComponent(SceneZonesParamsFormComponent);
    canvas = fakeCanvas([zona('z1', 'Acera norte', 'acera'), zona('z2', 'Puerta sur', 'puerta', 'Puerta')]);
    fixture.componentInstance.canvas = canvas;
    fixture.detectChanges();
  });

  afterEach(() => vi.restoreAllMocks());

  it('lista una tarjeta por zona con su nombre, marca las renombradas y muestra los errores de cada zona y los generales', () => {
    const cards = host().querySelectorAll('.zone-item-card');
    expect(cards.length).toBe(2);
    const names = Array.from(host().querySelectorAll('.zone-name-inline-input')) as HTMLInputElement[];
    expect(names.map(n => n.getAttribute('aria-label'))).toEqual(['Nombre de la zona 1', 'Nombre de la zona 2']);
    expect(cards[0].querySelector('.zone-renamed-tag')).toBeNull();
    expect(cards[1].querySelector('.zone-renamed-tag')?.textContent).toContain('Renombrada');
    expect(cards[1].querySelector('.zone-item-errors')?.textContent).toContain('zona 2: nombre duplicado');
    expect(host().querySelector('.zones-general-errors')?.textContent).toContain('calibracion: se requieren 4 puntos');
  });

  it('renombrar y cambiar el tipo de una zona se delega al lienzo', () => {
    const input = host().querySelectorAll('.zone-name-inline-input')[0] as HTMLInputElement;
    input.value = 'Acera principal';
    input.dispatchEvent(new Event('input'));
    expect(canvas.onZoneNameChange).toHaveBeenCalledWith(0, 'Acera principal');

    (host().querySelectorAll('app-custom-select .custom-select-trigger')[0] as HTMLButtonElement).click();
    fixture.detectChanges();
    const options = Array.from(host().querySelectorAll('app-custom-select .dropdown-item')) as HTMLButtonElement[];
    expect(options.length).toBe(2);
    options.find(o => o.textContent?.includes('puerta'))!.click();
    fixture.detectChanges();
    expect(canvas.onZoneTypeChange).toHaveBeenCalledWith(0, 'puerta');
  });

  it('sin calibración ofrece «Agregar Calibración»; sin zonas muestra el estado vacío', () => {
    (host().querySelector('.calibration-add-card-btn') as HTMLButtonElement).click();
    expect(canvas.generateDefaultCalibrationQuad).toHaveBeenCalled();

    canvas.zones.set([]);
    fixture.detectChanges();
    expect(host().querySelector('.zone-item-card')).toBeNull();
    expect(host().querySelector('.zones-empty-title')?.textContent).toContain('Sin zonas configuradas');
  });

  it('al cerrar una zona sin nombre su campo de nombre recibe el foco; con nombre no se mueve el foco', async () => {
    canvas.zones.update(list => [...list, zona('z3', '', 'acera', null)]);
    fixture.detectChanges();
    canvas.lastClosedZoneId.set('z3');
    fixture.detectChanges();
    await fixture.whenStable();
    const input = host().querySelector('input[data-zone-id="z3"]') as HTMLInputElement;
    expect(document.activeElement).toBe(input);

    input.blur();
    canvas.lastClosedZoneId.set('z1');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.activeElement).not.toBe(host().querySelector('input[data-zone-id="z1"]'));
  });

  it('con calibración, pulsar su tarjeta la selecciona en el lienzo y los campos de medida no la deseleccionan', () => {
    canvas.calibrationPoints.set([{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }]);
    fixture.detectChanges();
    const card = host().querySelector('.calibration-zone-card') as HTMLElement;
    card.querySelector<HTMLElement>('.calibration-card-title')!.click();
    expect(canvas.selectCalibration).toHaveBeenCalledTimes(1);

    card.querySelector('app-metric-input')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(canvas.selectCalibration).toHaveBeenCalledTimes(2);
    canvas.isCalibrationSelected.set(true);
    card.querySelector('app-metric-input')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(canvas.selectCalibration).toHaveBeenCalledTimes(2);
  });

  it('el selector de tipo muestra el color y la descripción de cada tipo del catálogo', () => {
    const trigger = host().querySelector('app-custom-select .custom-select-trigger') as HTMLButtonElement;
    expect(trigger.querySelector('.custom-select-dot')).not.toBeNull();
    trigger.click();
    fixture.detectChanges();
    const options = Array.from(host().querySelectorAll('app-custom-select .dropdown-item'));
    expect(options.map(o => o.querySelector('.option-hint')?.textContent?.trim())).toEqual(['Acera peatonal', 'Puerta / acceso']);
    // Abrir el selector de una zona la selecciona en el lienzo
    expect(canvas.selectZone).toHaveBeenCalledWith(0);
  });
});
