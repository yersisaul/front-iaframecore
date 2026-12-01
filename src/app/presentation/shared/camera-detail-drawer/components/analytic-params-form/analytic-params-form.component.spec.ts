import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SimpleChange } from '@angular/core';
import { AnalyticParamsFormComponent } from './analytic-params-form.component';
import { ListService } from '../../../../../core/services/list.service';
import { signal } from '@angular/core';
import { of } from 'rxjs';

describe('AnalyticParamsFormComponent - Umbral de Similitud Facial', () => {
  let component: AnalyticParamsFormComponent;
  let fixture: ComponentFixture<AnalyticParamsFormComponent>;

  const mockListService = {
    lists: signal([]),
    isLoading: signal(false),
    loadLists: vi.fn().mockReturnValue(of([])),
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AnalyticParamsFormComponent],
      providers: [
        { provide: ListService, useValue: mockListService }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(AnalyticParamsFormComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('debe inicializar confianzaRF con valor estándar 86 (0.49 de 0.57 en escala 0 a 100)', () => {
    expect(component.confianzaRF()).toBe(86);
  });

  it('debe exponer sus tarjetas como secciones numerables, sin números escritos en el título', () => {
    fixture.detectChanges();
    const titles = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('.form-section-title.is-numbered')
    ).map(el => (el.textContent ?? '').trim());

    expect(titles.length).toBe(3);
    // La numeración la resuelve `.numbered-sections` (styles.css); el texto no debe llevar dígitos propios
    titles.forEach(t => expect(t).not.toMatch(/^\d+\./));
  });

  it('debe mostrar el tracker (izquierda) y el post-procesamiento de metadatos (derecha) en la misma fila', () => {
    fixture.detectChanges();
    const pair = (fixture.nativeElement as HTMLElement).querySelector('.slider-pair') as HTMLElement;
    expect(pair).not.toBeNull();

    const groups = Array.from(pair.children) as HTMLElement[];
    expect(groups.length).toBe(2);
    expect(groups.every(g => g.classList.contains('slider-field-group'))).toBe(true);
    // Primero el tracker (izquierda) y después los metadatos (derecha)
    expect(groups[0].textContent).toContain('Algoritmo');
    expect(groups[0].querySelector('app-custom-select')).not.toBeNull();
    expect(groups[1].textContent).toContain('Post-procesamiento');
    expect(groups[1].querySelector('.media-toggle-pill-wrapper')).not.toBeNull();
    // Ninguno de los dos se repite fuera de la fila
    expect(fixture.nativeElement.querySelectorAll('.media-toggle-pill-wrapper').length).toBe(1);
  });

  it('debe mostrar «Todos» y «Limpiar» como enlaces compactos en la línea del título, sin botones ni fila propia', () => {
    // Catálogo con un modelo y 3 clases
    component.availableModelsSignal.set({
      objeto: { 'dependencias/weights/yolo26m.pt': { 0: 'persona', 1: 'auto', 2: 'moto' } }
    });
    component.selectedType.set('object_counting');
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;

    const labelRow = host.querySelector('.classes-label-row') as HTMLElement;
    expect(labelRow).not.toBeNull();
    expect(labelRow.textContent).toContain('Clases / Objetos a Monitorear');
    const quick = Array.from(labelRow.querySelectorAll('.btn-class-quick')) as HTMLButtonElement[];
    expect(quick.map(b => b.textContent?.trim())).toEqual(['Todos', 'Limpiar']);
    // Ya no existen los dos botones grandes de media fila
    expect(host.querySelector('.btn-action-all')).toBeNull();
    expect(host.querySelector('.btn-action-clear')).toBeNull();
    expect(host.querySelector('.classes-multiselect-container .row.g-2')).toBeNull();

    // Limpiar está deshabilitado sin selección; Todos selecciona todas las clases
    expect(quick[1].disabled).toBe(true);
    quick[0].click();
    fixture.detectChanges();
    expect(component.selectedClassIndexes()).toEqual([0, 1, 2]);
    expect(quick[0].classList.contains('is-active')).toBe(true);
    expect(quick[1].disabled).toBe(false);
    quick[1].click();
    fixture.detectChanges();
    expect(component.selectedClassIndexes()).toEqual([]);
  });

  it('debe mostrar solo «Limpiar» en Cercanía entre Objetos (máximo 2 objetos)', () => {
    component.availableModelsSignal.set({
      objeto: { 'dependencias/weights/yolo26m.pt': { 0: 'persona', 1: 'auto', 2: 'moto' } }
    });
    component.selectedType.set('object_proximity');
    fixture.detectChanges();
    const quick = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('.classes-quick-actions .btn-class-quick')
    ) as HTMLButtonElement[];
    expect(quick.map(b => b.textContent?.trim())).toEqual(['Limpiar']);
  });

  it('el error de selección de clases aparece justo debajo del selector (no arriba) y se quita al elegir una clase', () => {
    component.availableModelsSignal.set({
      objeto: { 'dependencias/weights/yolo26m.pt': { 0: 'persona', 1: 'auto' } }
    });
    component.selectedType.set('object_counting');
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const container = host.querySelector('.classes-multiselect-container') as HTMLElement;
    expect(container.querySelector('.app-alert')).toBeNull();

    // Intento de guardar sin clases: la validación devuelve el error y el formulario lo muestra bajo el selector
    const result = component.validateAllParams();
    expect(result.valid).toBe(false);
    expect(result.target).toBe('classes');
    fixture.detectChanges();
    const alert = container.querySelector('.app-alert') as HTMLElement;
    expect(alert).not.toBeNull();
    expect(alert.textContent).toContain('selecciona al menos un objeto o clase a monitorear');
    // Está en el mismo contenedor, a continuación del selector (hermano siguiente del contenedor del trigger)
    const triggerWrapper = container.querySelector('.multiselect-trigger-btn')!.closest('.position-relative') as HTMLElement;
    expect(triggerWrapper.nextElementSibling).toBe(alert);

    // Al elegir una clase el mensaje desaparece solo
    component.toggleClassSelection(0);
    fixture.detectChanges();
    expect(container.querySelector('.app-alert')).toBeNull();
    expect(component.validateAllParams().valid).toBe(true);
  });

  it('en Cercanía entre Objetos el mensaje bajo el selector pide exactamente 2 objetos y sigue hasta tener 2', () => {
    component.availableModelsSignal.set({
      objeto: { 'dependencias/weights/yolo26m.pt': { 0: 'persona', 1: 'auto', 2: 'moto' } }
    });
    component.selectedType.set('object_proximity');
    fixture.detectChanges();
    const container = (fixture.nativeElement as HTMLElement).querySelector('.classes-multiselect-container') as HTMLElement;

    component.toggleClassSelection(0);
    expect(component.validateAllParams().valid).toBe(false);
    fixture.detectChanges();
    expect(container.querySelector('.app-alert')?.textContent).toContain('exactamente 2 objetos');

    component.toggleClassSelection(1);
    fixture.detectChanges();
    expect(container.querySelector('.app-alert')).toBeNull();
  });

  it('el menú de clases tiene una sola zona de scroll: la lista de opciones (sin padding derecho reservado)', () => {
    component.availableModelsSignal.set({
      objeto: { 'dependencias/weights/yolo26m.pt': { 0: 'persona', 1: 'auto' } }
    });
    component.selectedType.set('object_counting');
    component.isClassesDropdownOpen.set(true);
    fixture.detectChanges();
    const menu = (fixture.nativeElement as HTMLElement).querySelector('.classes-dropdown-menu') as HTMLElement;
    expect(menu).not.toBeNull();
    // Un único contenedor desplazable dentro del menú
    expect(menu.querySelectorAll('.multiselect-options-list').length).toBe(1);
    expect(menu.querySelector('.multiselect-options-list')?.querySelectorAll('.multiselect-option-item').length).toBe(2);
  });

  it('debe validar que confianza_rf sea válido entre 0 y 100', () => {
    component.selectedType.set('face_recognition');

    component.confianzaRF.set(0);
    expect(component.isParamInvalid('confianza_rf')).toBe(false);

    component.confianzaRF.set(57);
    expect(component.isParamInvalid('confianza_rf')).toBe(false);

    component.confianzaRF.set(100);
    expect(component.isParamInvalid('confianza_rf')).toBe(false);

    component.confianzaRF.set(-1);
    expect(component.isParamInvalid('confianza_rf')).toBe(true);

    component.confianzaRF.set(101);
    expect(component.isParamInvalid('confianza_rf')).toBe(true);
  });

  it('debe emitir 0.456 en BD cuando el slider está en 80% (80 * 0.57 / 100 = 0.456)', () => {
    component.selectedType.set('face_recognition');
    component.confianzaRF.set(80);

    let emittedPayload: any = null;
    component.formChanged.subscribe((payload) => {
      emittedPayload = payload;
    });

    (component as any).emitFormValues();

    expect(emittedPayload).not.toBeNull();
    expect(emittedPayload.specific_params.confianza).toBe(0.456);
  });

  it('debe emitir 0.0057 con 4 decimales cuando el slider está en 1% (1 * 0.57 / 100 = 0.0057)', () => {
    component.selectedType.set('face_recognition');
    component.confianzaRF.set(1);

    let emittedPayload: any = null;
    component.formChanged.subscribe((payload) => {
      emittedPayload = payload;
    });

    (component as any).emitFormValues();

    expect(emittedPayload).not.toBeNull();
    expect(emittedPayload.specific_params.confianza).toBe(0.0057);
  });

  it('debe emitir 0.57 en BD cuando el slider está en 100% (cota superior)', () => {
    component.selectedType.set('face_recognition');
    component.confianzaRF.set(100);

    let emittedPayload: any = null;
    component.formChanged.subscribe((payload) => {
      emittedPayload = payload;
    });

    (component as any).emitFormValues();

    expect(emittedPayload).not.toBeNull();
    expect(emittedPayload.specific_params.confianza).toBe(0.57);
  });

  it('debe emitir 0.0 en BD cuando el slider está en 0%', () => {
    component.selectedType.set('face_recognition');
    component.confianzaRF.set(0);

    let emittedPayload: any = null;
    component.formChanged.subscribe((payload) => {
      emittedPayload = payload;
    });

    (component as any).emitFormValues();

    expect(emittedPayload).not.toBeNull();
    expect(emittedPayload.specific_params.confianza).toBe(0);
  });

  it('debe cargar y convertir 0.456 de BD a 80% en el slider en ngOnChanges', () => {
    component.selectedType.set('face_recognition');
    component.initialValues = {
      type: 'face_recognition',
      parameters: {
        confianza: 0.456
      }
    };

    component.ngOnChanges({
      initialValues: new SimpleChange(null, component.initialValues, true)
    });

    expect(component.confianzaRF()).toBe(80);
  });

  it('debe cargar y convertir 0.0057 de BD a 1% en el slider en ngOnChanges', () => {
    component.selectedType.set('face_recognition');
    component.initialValues = {
      type: 'face_recognition',
      parameters: {
        confianza: 0.0057
      }
    };

    component.ngOnChanges({
      initialValues: new SimpleChange(null, component.initialValues, true)
    });

    expect(component.confianzaRF()).toBe(1);
  });

  it('debe cargar valor 0.57 de BD convirtiéndolo a 100% en el slider', () => {
    component.selectedType.set('face_recognition');
    component.initialValues = {
      type: 'face_recognition',
      parameters: {
        confianza: 0.57
      }
    };

    component.ngOnChanges({
      initialValues: new SimpleChange(null, component.initialValues, true)
    });

    expect(component.confianzaRF()).toBe(100);
  });

  it('debe cargar valor 0.0 de BD convirtiéndolo a 0% en el slider', () => {
    component.selectedType.set('face_recognition');
    component.initialValues = {
      type: 'face_recognition',
      parameters: {
        confianza: 0.0
      }
    };

    component.ngOnChanges({
      initialValues: new SimpleChange(null, component.initialValues, true)
    });

    expect(component.confianzaRF()).toBe(0);
  });

  it('debe emitir 0.4902 en BD con el valor estándar por defecto de 86%', () => {
    component.selectedType.set('face_recognition');

    let emittedPayload: any = null;
    component.formChanged.subscribe((payload) => {
      emittedPayload = payload;
    });

    component.emitFormValues();

    expect(component.confianzaRF()).toBe(86);
    expect(emittedPayload.specific_params.confianza).toBe(0.4902);
  });

  it('debe cargar valor estándar 0.49 de BD convirtiéndolo a 86% en el slider', () => {
    component.selectedType.set('face_recognition');
    component.initialValues = {
      type: 'face_recognition',
      parameters: {
        confianza: 0.49
      }
    };

    component.ngOnChanges({
      initialValues: new SimpleChange(null, component.initialValues, true)
    });

    expect(component.confianzaRF()).toBe(86);
  });

  it('debe restablecer confianzaRF a 86 si initialValues omite el parámetro confianza', () => {
    component.selectedType.set('face_recognition');
    component.confianzaRF.set(25);
    component.initialValues = {
      type: 'face_recognition',
      parameters: {}
    };

    component.ngOnChanges({
      initialValues: new SimpleChange(null, component.initialValues, true)
    });

    expect(component.confianzaRF()).toBe(86);
  });
});

describe('AnalyticParamsFormComponent - Dirección en Cruce de Línea (str_direction)', () => {
  let component: AnalyticParamsFormComponent;
  let fixture: ComponentFixture<AnalyticParamsFormComponent>;

  const mockListService = {
    lists: signal([]),
    isLoading: signal(false),
    loadLists: vi.fn().mockReturnValue(of([])),
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AnalyticParamsFormComponent],
      providers: [
        { provide: ListService, useValue: mockListService }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(AnalyticParamsFormComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('debe emitir str_direction en el nivel raíz y omitirlo de specific_params para line_crossing', () => {
    component.selectedType.set('line_crossing');

    let emittedPayload: any = null;
    component.formChanged.subscribe((payload) => {
      emittedPayload = payload;
    });

    component.selectDirection('De A a B');
    expect(emittedPayload).not.toBeNull();
    expect(emittedPayload.str_direction).toBe('De A a B');
    expect(emittedPayload.specific_params.str_direction).toBeUndefined();

    component.selectDirection('De B a A');
    expect(emittedPayload.str_direction).toBe('De B a A');
    expect(emittedPayload.specific_params.str_direction).toBeUndefined();
  });

  it('debe restaurar strDirection desde geometricObjects.lines cuando parameters no incluye str_direction', () => {
    const initial = {
      type: 'Cruce de Linea',
      parameters: {},
      geometricObjects: {
        lines: [
          {
            label: 'Linea0',
            str_direction: 'De B a A',
            extreme_points: [{ x: 10, y: 10 }, { x: 100, y: 100 }],
            analysis_zone: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
          }
        ]
      }
    };
    component.initialValues = initial;

    component.ngOnChanges({
      initialValues: new SimpleChange(null, initial, true)
    });

    expect(component.strDirection()).toBe('De B a A');
  });

  it('debe priorizar geometricObjects.lines[0].str_direction sobre parameters.str_direction legado', () => {
    const initial = {
      type: 'Cruce de Linea',
      parameters: {
        str_direction: 'De B a A'
      },
      geometricObjects: {
        lines: [
          {
            label: 'Linea0',
            str_direction: 'De A a B',
            extreme_points: [{ x: 10, y: 10 }, { x: 100, y: 100 }],
            analysis_zone: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
          }
        ]
      }
    };
    component.initialValues = initial;

    component.ngOnChanges({
      initialValues: new SimpleChange(null, initial, true)
    });

    expect(component.strDirection()).toBe('De A a B');
  });

  it('debe usar parameters.str_direction como fallback si geometricObjects.lines no trae str_direction', () => {
    const initial = {
      type: 'Cruce de Linea',
      parameters: {
        str_direction: 'De A a B'
      },
      geometricObjects: {
        lines: [
          {
            label: 'Linea0',
            extreme_points: [{ x: 10, y: 10 }, { x: 100, y: 100 }],
            analysis_zone: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
          }
        ]
      }
    };
    component.initialValues = initial;

    component.ngOnChanges({
      initialValues: new SimpleChange(null, initial, true)
    });

    expect(component.strDirection()).toBe('De A a B');
  });

  it('debe restablecer strDirection a Bidireccional cuando initialValues pasa a null', () => {
    component.selectDirection('De A a B');
    expect(component.strDirection()).toBe('De A a B');

    component.initialValues = null;
    component.ngOnChanges({
      initialValues: new SimpleChange({ type: 'Cruce de Linea' }, null, false)
    });

    expect(component.strDirection()).toBe('Bidireccional');
  });

  describe('límites desde ANALYTIC_PARAM_SPECS', () => {
    it('al elegir Personas con objetos, escala_orbita (1.15 por defecto) vuelve a un valor válido; y al revés', () => {
      expect(component.escalaOrbita()).toBe(1.15);
      component.selectAnalyticType('persons_with_objects');
      expect(component.escalaOrbita()).toBe(0.5);
      expect(component.isParamInvalid('escala_orbita')).toBe(false);

      component.selectAnalyticType('object_proximity');
      expect(component.escalaOrbita()).toBe(1.15);
      expect(component.isParamInvalid('escala_orbita')).toBe(false);
    });

    it('un valor válido del usuario se conserva al volver a elegir el tipo', () => {
      component.selectAnalyticType('object_proximity');
      component.escalaOrbita.set(1.6);
      component.selectAnalyticType('object_proximity');
      expect(component.escalaOrbita()).toBe(1.6);
    });

    it('aforo_maximo: el campo y la validación empiezan en 1', () => {
      component.selectAnalyticType('capacity_control');
      expect(component.paramSpec('aforo_maximo').min).toBe(1);
      component.aforoMaximo.set(0);
      expect(component.isParamInvalid('aforo_maximo')).toBe(true);
      expect(component.paramError('aforo_maximo')).toBe('Debe estar entre 1 y 10000');
      component.aforoMaximo.set(1);
      expect(component.isParamInvalid('aforo_maximo')).toBe(false);
    });

    it('validateAllParams: lista obligatoria primero y luego cada parámetro con su mensaje', () => {
      component.selectAnalyticType('face_recognition');
      expect(component.validateAllParams()).toMatchObject({ valid: false, target: 'list_id' });

      component.selectedListIds.set(['lista-1']);
      component.nDeteccionesRF.set(9);
      expect(component.validateAllParams()).toEqual({
        valid: false,
        target: 'n_detecciones_rf',
        message: 'Filtro de Detecciones Previas debe estar entre 1 y 5.'
      });

      component.nDeteccionesRF.set(3);
      expect(component.validateAllParams()).toEqual({ valid: true });
    });

    it('Permanencia de objeto: el tiempo mínimo no puede superar al máximo', () => {
      component.selectedType.set('object_permanence');
      component.selectedClassIndexes.set([0]);
      component.humbralMaximo.set(60);
      component.humbralMinimo.set(100);
      expect(component.isParamInvalid('humbral_minimo')).toBe(true);
      expect(component.paramError('humbral_minimo')).toBe('Debe estar entre 3 y 600 s (<= máx)');
      expect(component.validateAllParams()).toMatchObject({
        valid: false,
        target: 'humbral_minimo',
        message: 'El Tiempo Mínimo no puede ser superior al Tiempo Máximo.'
      });
    });

    it('la plantilla toma rango, tooltip y error de la tabla', () => {
      component.selectAnalyticType('object_out_of_area');
      component.tiempoAbandono.set(10);
      fixture.detectChanges();
      const host = fixture.nativeElement as HTMLElement;
      const input = host.querySelector('app-metric-input[title*="abandono"]') as HTMLElement;
      expect(input.getAttribute('title')).toBe('Representa el tiempo(s) de abandono del área (min: 30 - max: 600).');
      const error = input.parentElement!.querySelector('.app-field-error') as HTMLElement;
      expect(error.textContent!.trim()).toBe('Debe estar entre 30 y 600 s');
    });
  });

  describe('homologación visual de dropdowns y multiselect', () => {
    it('el selector de Clases / Objetos no muestra iconos ni clases de color de validación', () => {
      component.availableModelsSignal.set({
        objeto: { 'dependencias/weights/yolo26m.pt': { 0: 'persona', 1: 'auto' } }
      });
      component.selectedType.set('object_counting');
      fixture.detectChanges();

      const host = fixture.nativeElement as HTMLElement;
      const trigger = host.querySelector('.multiselect-trigger-btn') as HTMLButtonElement;
      expect(trigger).not.toBeNull();
      expect(trigger.classList.contains('btn-proximity-warning')).toBe(false);
      expect(trigger.classList.contains('btn-proximity-success')).toBe(false);
      expect(trigger.querySelector('.icon-warning')).toBeNull();
      expect(trigger.querySelector('.icon-check')).toBeNull();

      // Al seleccionar una clase tampoco añade iconos ni clases de validación dentro del trigger
      component.toggleClassSelection(0);
      fixture.detectChanges();
      expect(trigger.classList.contains('btn-proximity-warning')).toBe(false);
      expect(trigger.classList.contains('btn-proximity-success')).toBe(false);
      expect(trigger.querySelector('.icon-warning')).toBeNull();
      expect(trigger.querySelector('.icon-check')).toBeNull();
    });

    it('Tipo de Analítica, Modelo de IA y Tracker configuran menuContainerSelector=".form-section-card"', () => {
      component.availableModelsSignal.set({
        objeto: { 'dependencias/weights/yolo26m.pt': { 0: 'persona' } }
      });
      component.selectedType.set('object_counting');
      fixture.detectChanges();

      const host = fixture.nativeElement as HTMLElement;
      const selects = Array.from(host.querySelectorAll('app-custom-select'));
      const typeSelect = selects.find(s => s.getAttribute('ariaLabel') === 'Tipo de Analítica de IA');
      const modelSelect = selects.find(s => s.getAttribute('ariaLabel') === 'Modelo de IA de Detección');
      const trackerSelect = selects.find(s => s.getAttribute('ariaLabel') === 'Algoritmo de Rastreo (Tracker)');

      expect(typeSelect?.getAttribute('menuContainerSelector')).toBe('.form-section-card');
      expect(modelSelect?.getAttribute('menuContainerSelector')).toBe('.form-section-card');
      expect(trackerSelect?.getAttribute('menuContainerSelector')).toBe('.form-section-card');
    });

    it('los tabs de Tipo de Analítica usan nombres cortos sin paréntesis: Área, Tramo y Línea', () => {
      const groups = Array.from(new Set(component.analyticTypeSelectOptions().map(o => o.group)));
      expect(groups).toEqual(['Área', 'Tramo', 'Línea']);
    });

    it('Parámetros Específicos usa 3 columnas (col-4) cuando tiene 3 controles de grilla y col-6 con slider + 2 inputs', () => {
      const host = fixture.nativeElement as HTMLElement;
      const specificCols = () => {
        const cards = Array.from(host.querySelectorAll('.form-section-card')) as HTMLElement[];
        const specificRow = cards[2].querySelector('.row.align-inputs-bottom') as HTMLElement;
        return Array.from(specificRow.children) as HTMLElement[];
      };

      for (const typeId of ['object_in_area', 'object_proximity', 'human_behavior', 'capacity_control']) {
        component.selectAnalyticType(typeId);
        fixture.detectChanges();
        const cols = specificCols();
        expect(cols.length).toBe(3);
        expect(cols.every(c => c.classList.contains('col-4'))).toBe(true);
      }

      component.selectAnalyticType('face_recognition');
      fixture.detectChanges();
      const rfCols = specificCols();
      // Lista (col-12) + Slider (col-12) + 2 inputs numéricos (col-6)
      const numericCols = rfCols.filter(c => c.querySelector('app-metric-input'));
      expect(numericCols.length).toBe(2);
      expect(numericCols.every(c => c.classList.contains('col-6'))).toBe(true);
    });

    it('Listas de control (RF y LPR) mantienen un único seleccionable compacto y permiten seleccionar/deseleccionar múltiples listas desde el dropdown', () => {
      mockListService.lists.set([
        { list_id: 'rf-1', name: 'Personal Autorizado', description: 'Empleados de planta', list_type: 'face_recognition' },
        { list_id: 'rf-2', name: 'Visitantes VIP', description: '', list_type: 'face_recognition' },
        { list_id: 'lpr-1', name: 'Flota Interna', description: 'Camiones autorizados', list_type: 'lpr' }
      ] as any);

      try {
        component.selectAnalyticType('face_recognition');
        fixture.detectChanges();
        const host = fixture.nativeElement as HTMLElement;

        const triggerBtn = () => host.querySelector('.btn-add-control-list-dashed') as HTMLButtonElement | null;
        expect(triggerBtn()?.textContent).toContain('Añadir Listas de Control');
        expect(triggerBtn()?.classList.contains('has-selection')).toBe(false);
        expect(host.querySelectorAll('.control-list-bento-card').length).toBe(0);

        // Abrir dropdown y seleccionar múltiples listas sin cerrar el menú ni apilar tarjetas
        triggerBtn()!.click();
        fixture.detectChanges();
        const menu = host.querySelector('.control-list-dropdown-menu') as HTMLElement;
        expect(menu).not.toBeNull();
        expect(menu.querySelector('.list-picker-header-count')?.textContent?.trim()).toBe('2');
        const options = () => Array.from(host.querySelectorAll('.control-list-dropdown-menu .list-picker-item')) as HTMLElement[];
        expect(options().length).toBe(2);

        options()[0].click();
        fixture.detectChanges();
        options()[1].click();
        fixture.detectChanges();

        expect(component.selectedListIds()).toEqual(['rf-1', 'rf-2']);
        expect(host.querySelectorAll('.control-list-bento-card').length).toBe(0);
        expect(host.querySelectorAll('.btn-add-control-list-dashed').length).toBe(1);
        expect(triggerBtn()?.classList.contains('has-selection')).toBe(true);
        expect(triggerBtn()?.textContent).toContain('Personal Autorizado, Visitantes VIP');
        expect(triggerBtn()?.querySelector('.control-list-selected-count')?.textContent?.trim()).toBe('2');

        // Cerrar con Escape, volver a abrir y deseleccionar desde el dropdown
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(host.querySelector('.control-list-dropdown-menu')).toBeNull();

        triggerBtn()!.click();
        fixture.detectChanges();
        options()[0].click();
        fixture.detectChanges();
        expect(component.selectedListIds()).toEqual(['rf-2']);
        expect(triggerBtn()?.querySelector('.control-list-selected-count')?.textContent?.trim()).toBe('1');

        options()[1].click();
        fixture.detectChanges();
        expect(component.selectedListIds()).toEqual([]);
        expect(triggerBtn()?.classList.contains('has-selection')).toBe(false);
        expect(triggerBtn()?.textContent).toContain('Añadir Listas de Control');

        // Cambio a LPR: muestra botón LPR y estado kind-lpr en el mismo único botón
        component.selectAnalyticType('license_plate_recognition');
        fixture.detectChanges();
        expect(triggerBtn()?.textContent).toContain('Añadir Listas de Control LPR');
        triggerBtn()!.click();
        fixture.detectChanges();
        (host.querySelector('.list-picker-item') as HTMLElement).click();
        fixture.detectChanges();
        expect(triggerBtn()?.classList.contains('has-selection')).toBe(true);
        expect(triggerBtn()?.classList.contains('kind-lpr')).toBe(true);
        expect(triggerBtn()?.textContent).toContain('Flota Interna');

        // Al editar una analítica con lista previa, quitarla desde el dropdown no la restaura automáticamente
        component.initialValues = {
          analytic_type: 'Reconocimiento facial',
          detection_classes: [{ class_index: 0, list_id: 'rf-1', class_name: 'Personal Autorizado' }],
          parameters: {}
        };
        component.ngOnChanges({
          initialValues: new SimpleChange(null, component.initialValues, false)
        });
        fixture.detectChanges();
        expect(component.selectedListIds()).toEqual(['rf-1']);
        triggerBtn()!.click();
        fixture.detectChanges();
        options()[0].click();
        fixture.detectChanges();
        expect(component.selectedListIds()).toEqual([]);
      } finally {
        mockListService.lists.set([]);
      }
    });
  });
});
