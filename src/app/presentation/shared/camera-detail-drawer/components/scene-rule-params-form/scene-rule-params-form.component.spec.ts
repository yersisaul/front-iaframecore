import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Subject, of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SceneRuleParamsFormComponent,
  SceneRuleUpdatedEvent
} from './scene-rule-params-form.component';
import {
  ANY_ZONE_VALUE,
  ZONE_GROUP_IN_CAMERA,
  ZONE_GROUP_OTHERS,
  buildTemplateParamOptions,
  describeTemplateParam,
  orderTemplateParams
} from '../../../../../core/utils/scene-rule-template.util';
import { SceneRuleService } from '../../../../../core/services/scene-rule.service';
import { ISceneRuleRepository } from '../../../../../core/domain/repositories/scene-rule.repository';
import { AnalyticService } from '../../../../../core/services/analytic.service';
import { PermissionsService } from '../../../../../core/services/permissions.service';
import { CameraService } from '../../../../../core/services/camera.service';
import { HostService } from '../../../../../core/services/host.service';
import { MediaFileService } from '../../../../../core/services/media-file.service';
import { Analytic } from '../../../../../core/domain/entities/analytic.models';
import { Camera } from '../../../../../core/domain/entities/camera.models';
import { Schedule } from '../../../../../core/domain/entities/schedule.models';
import {
  CompileResponse,
  SceneRuleCatalogResponse,
  SceneRuleTemplateParam,
  SceneRuleTemplateResponse
} from '../../../../../core/domain/entities/scene-rule.models';

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// Parámetros de plantilla (funciones puras)
// ═══════════════════════════════════════════════════════════════════════════════════════════════

describe('orderTemplateParams', () => {
  const personas: SceneRuleTemplateParam = { clave: 'personas', etiqueta: 'Personas (mínimo)', tipo: 'entero' };
  const distancia: SceneRuleTemplateParam = { clave: 'distancia_m', etiqueta: 'Distancia entre vecinos (m)', tipo: 'numero' };
  const duracion: SceneRuleTemplateParam = { clave: 'duracion_s', etiqueta: 'Durante (s)', tipo: 'entero' };
  const zona: SceneRuleTemplateParam = { clave: 'zona', etiqueta: 'Tipo de zona', tipo: ['puerta', 'acera'] };

  it('puts the list params (selectors) first, whatever position the core sends them in', () => {
    expect(orderTemplateParams([personas, distancia, duracion, zona]).map(p => p.clave)).toEqual([
      'zona',
      'personas',
      'distancia_m',
      'duracion_s'
    ]);
  });

  it('keeps the relative order inside each group and does not mutate the input', () => {
    const input = [duracion, zona, personas];
    expect(orderTemplateParams(input).map(p => p.clave)).toEqual(['zona', 'duracion_s', 'personas']);
    expect(input.map(p => p.clave)).toEqual(['duracion_s', 'zona', 'personas']);
  });

  it('tolerates missing params', () => {
    expect(orderTemplateParams(undefined)).toEqual([]);
    expect(orderTemplateParams(null)).toEqual([]);
  });
});

describe('describeTemplateParam', () => {
  const numeric = (etiqueta: string): SceneRuleTemplateParam => ({ clave: 'x', etiqueta, tipo: 'numero' });

  it.each([
    ['Distancia entre vecinos (m)', 'Distancia entre vecinos', 'm'],
    ['Duración mínima (s)', 'Duración mínima', 's'],
    ['Reactivación (min)', 'Reactivación', 'min'],
    ['Velocidad máxima (km/h)', 'Velocidad máxima', 'km/h'],
    ['Confianza (%)', 'Confianza', '%']
  ])('extracts the unit of "%s" as a badge value', (etiqueta, label, unit) => {
    expect(describeTemplateParam(numeric(etiqueta))).toEqual({ label, unit, kind: 'number' });
  });

  it('keeps parentheses that are not a unit as part of the label', () => {
    expect(describeTemplateParam(numeric('Personas (mínimo)'))).toEqual({ label: 'Personas (mínimo)', unit: null, kind: 'number' });
    expect(describeTemplateParam(numeric('Duración'))).toMatchObject({ label: 'Duración', unit: null });
  });

  it('classifies list params as selectors and never extracts a unit from them', () => {
    expect(describeTemplateParam({ clave: 'zona', etiqueta: 'Zona (m)', tipo: ['a'] })).toEqual({
      label: 'Zona (m)',
      unit: null,
      kind: 'select'
    });
  });
});

describe('buildTemplateParamOptions', () => {
  const zoneParam: SceneRuleTemplateParam = { clave: 'zona', etiqueta: 'Tipo de zona', tipo: ['acera', ANY_ZONE_VALUE, 'puerta', 'acera'] };
  const zoneDescriptions = { puerta: 'Acceso a un recinto', acera: 'Franja peatonal' };

  it('uses the zone type as label and its description as hint, without mixing them in one text', () => {
    const options = buildTemplateParamOptions(zoneParam, { zoneDescriptions, cameraZoneTypes: new Set(['puerta']) });
    const puerta = options.find(o => o.value === 'puerta')!;
    expect(puerta.label).toBe('puerta');
    expect(puerta.hint).toBe('Acceso a un recinto');
    expect(options.find(o => o.value === ANY_ZONE_VALUE)).toMatchObject({ label: ANY_ZONE_VALUE, hint: 'Toda la escena' });
  });

  it('orders the camera zones first, then "(cualquiera)", then the rest, without duplicates', () => {
    const options = buildTemplateParamOptions(zoneParam, { zoneDescriptions, cameraZoneTypes: new Set(['puerta']) });
    expect(options.map(o => o.value)).toEqual(['puerta', ANY_ZONE_VALUE, 'acera']);
    expect(options.map(o => o.group)).toEqual([ZONE_GROUP_IN_CAMERA, ZONE_GROUP_OTHERS, ZONE_GROUP_OTHERS]);
  });

  it('does not add group titles when the camera has none of the template zones', () => {
    const options = buildTemplateParamOptions(zoneParam, { zoneDescriptions, cameraZoneTypes: new Set() });
    expect(options.every(o => o.group === undefined)).toBe(true);
  });

  it('keeps value and label equal for non-zone list params and returns nothing for numeric params', () => {
    const list: SceneRuleTemplateParam = { clave: 'modo', etiqueta: 'Modo', tipo: ['a', 'b'] };
    const numeric: SceneRuleTemplateParam = { clave: 'n', etiqueta: 'N', tipo: 'entero' };
    const ctx = { zoneDescriptions, cameraZoneTypes: new Set<string>() };
    expect(buildTemplateParamOptions(list, ctx)).toEqual([
      { value: 'a', label: 'a' },
      { value: 'b', label: 'b' }
    ]);
    expect(buildTemplateParamOptions(numeric, ctx)).toEqual([]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// Formulario de reglas de escena (crear y editar)
// ═══════════════════════════════════════════════════════════════════════════════════════════════

/** Abre un app-custom-select (variante field) y devuelve sus opciones renderizadas. */
function openDropdown(host: HTMLElement, fixture: { detectChanges: () => void }): HTMLButtonElement[] {
  (host.querySelector('.custom-select-trigger') as HTMLButtonElement).click();
  fixture.detectChanges();
  return Array.from(host.querySelectorAll('.custom-select-menu .dropdown-item')) as HTMLButtonElement[];
}

/** Títulos de las tarjetas numeradas en orden de aparición (la numeración visible la ponen los contadores CSS). */
function numberedSectionTitles(host: HTMLElement): string[] {
  return Array.from(host.querySelectorAll('.form-section-title.is-numbered')).map(el => (el.textContent ?? '').trim());
}

describe('SceneRuleParamsFormComponent', () => {
  let fixture: ComponentFixture<SceneRuleParamsFormComponent>;
  let component: SceneRuleParamsFormComponent;
  let sceneRuleService: SceneRuleService;
  let repo: any;
  let analyticServiceMock: any;
  let permissions: Record<string, boolean>;

  const camera: Camera = {
    id: 'cam-55',
    name: 'Acceso Norte',
    hostFingerprint: 'HOST-55',
    streamType: 'rtsp',
    status: 'online',
    decoder: 'opencv',
    location: { lat: '0', lon: '0' },
    createdAt: null,
    sceneZones: {
      version: 1,
      catalogo: 1,
      zonas: [{ nombre: 'Entrada principal', tipo: 'puerta', puntos: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.6 }] }]
    }
  };

  const catalog = (compilerEnabled = true): SceneRuleCatalogResponse => ({
    dsl_version: 1,
    predicates_version: 1,
    zone_map_version: 1,
    analytic_type: 'Regla de escena',
    compiler_enabled: compilerEnabled,
    catalogo: {
      dsl_version: 1,
      predicates_version: 1,
      zone_map_version: 1,
      zone_catalog_version: 1,
      tipos_zona: { puerta: 'Puerta / acceso', acera: 'Acera peatonal' },
      grupos_clases: { '@persona': ['persona'] },
      modos: ['track', 'escena'],
      operadores: ['>='],
      metricas: {},
      predicados: {},
      no_soportadas: {},
      limites: {
        max_nodos: 64,
        max_profundidad: 16,
        max_duracion_s: 86400,
        max_largo_mensaje: 200,
        radio_m: [0.1, 50],
        tolerancia_s: [0, 60],
        max_zonas: 64,
        max_puntos_zona: 64
      },
      plantillas: {
        merodeo: {
          titulo: 'Merodeo en zona',
          descripcion: 'Detecta una persona permaneciendo tiempo excesivo en una zona.',
          parametros: [
            { clave: 'zona', etiqueta: 'Tipo de zona', tipo: ['acera', 'puerta', '(cualquiera)'], defecto: '(cualquiera)' },
            { clave: 'duracion_s', etiqueta: 'Duración mínima (s)', tipo: 'entero', defecto: 30, minimo: 5, maximo: 600 },
            { clave: 'distancia_m', etiqueta: 'Distancia máxima (m)', tipo: 'numero', defecto: 1.5, minimo: 0.5, maximo: 20 },
            { clave: 'personas', etiqueta: 'Personas (mínimo)', tipo: 'entero', defecto: 2, minimo: 2 }
          ],
          ejemplo: { zona: 'puerta', duracion_s: 30, distancia_m: 1.5 }
        },
        pelea: { titulo: 'Pelea en escena', descripcion: 'Detecta violencia física mediante acción corporal.', parametros: [], ejemplo: {} }
      }
    }
  });

  const editedAnalytic: Analytic = {
    id: 'sr-edit-10',
    hostFingerprint: 'HOST-55',
    type: 'Regla de escena: Aglomeración inicial',
    status: 'inactive',
    targetCameraIds: ['cam-55'],
    targetCameraNames: ['Acceso Norte'],
    detectionClasses: [],
    parameters: {
      nombre_regla: 'Aglomeración inicial',
      tiempo_reactivacion: 15,
      Modelo: 'dependencias/weights/yolo26m.pt',
      modelo_accion: null,
      regla: { version: 1, modo: 'escena', minimo: 3 },
      origen: {
        prompt: 'avísame si se juntan 3 personas en la acera',
        supuestos: ['Umbral de 3 personas'],
        coincide_con_regla: true,
        huella: 'abc-1'
      }
    },
    geometricObjects: {},
    acciones: { 'Notificación SMS': { tipo: 'Notificacion SMS', accion: { numero: '+51999888777', mensaje: 'Alerta en acera' } } }
  };

  const schedule: Schedule = {
    id: 'sched-1',
    name: 'Turno Noche',
    hostFingerprint: 'HOST-55',
    analyticIds: [],
    start: new Date('2026-11-25T20:00:00'),
    end: new Date('2026-11-26T06:00:00'),
    frequency: 'diario',
    status: 'active'
  } as Schedule;

  const okCompile = (propuestas: any[], extra: Record<string, unknown> = {}) =>
    of({ estado: 'ok', propuestas, pregunta: '', motivo: '', intentos: 1, duracion_s: 1, descartadas: [], errores: [], ...extra });

  beforeEach(async () => {
    TestBed.resetTestingModule();
    permissions = {};
    repo = {
      getCatalog: vi.fn().mockReturnValue(of(catalog())),
      compile: vi.fn(),
      resolveModel: vi.fn().mockReturnValue(
        of({
          modelo: 'dependencias/weights/yolo26m.pt',
          modelo_accion: null,
          cobertura: {
            'dependencias/weights/yolo26m.pt': { cubre: ['@persona'], faltan: [] },
            'dependencias/weights/solo_autos.pt': { cubre: ['auto'], faltan: ['@persona'] }
          },
          motivo: ''
        })
      ),
      createSceneRule: vi.fn().mockReturnValue(of({ analytic: { analytic_id: 'sr-new-1', analytic_status: 'inactive' }, zonas_faltantes: [] })),
      getErrors: vi.fn().mockReturnValue(of({})),
      fromTemplate: vi.fn().mockReturnValue(
        of({
          regla: { version: 1, modo: 'track', filtros: { clase: '@persona' } },
          nombre: 'Merodeo en puerta',
          descripcion: 'Alerta si una persona merodea en puerta más de 30s',
          zonas_faltantes: []
        })
      ),
      listTemplates: vi.fn().mockReturnValue(of([])),
      createTemplate: vi.fn().mockReturnValue(of({ template_id: 'tpl-new', nombre: 'Guardada', regla: {}, zonas_faltantes: [] })),
      getTemplate: vi.fn(),
      updateTemplate: vi.fn(),
      deleteTemplate: vi.fn().mockReturnValue(of({ deleted: true, template_id: 'tpl-1' })),
      getCameraZonesStatus: vi.fn().mockReturnValue(of({ camera_id: 'cam-55', afectadas: 0, reglas: [] })),
      renameZone: vi.fn()
    };
    analyticServiceMock = { analytics: signal([]), updateAnalytic: vi.fn().mockReturnValue(of({})) };

    await TestBed.configureTestingModule({
      imports: [SceneRuleParamsFormComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        SceneRuleService,
        { provide: ISceneRuleRepository, useValue: repo },
        { provide: AnalyticService, useValue: analyticServiceMock },
        { provide: PermissionsService, useValue: { hasPermission: vi.fn((m: string, a: string) => permissions[`${m}.${a}`] ?? true) } },
        {
          provide: CameraService,
          useValue: {
            cameras: signal([camera]),
            getPtzPresets: vi.fn().mockReturnValue(of({ presets: [] })),
            getDigitalOutputs: vi.fn().mockReturnValue(of({ outputs: [] }))
          }
        },
        { provide: HostService, useValue: { allHosts: signal([]) } },
        { provide: MediaFileService, useValue: { getFileUrl: vi.fn((url: string) => of(url)) } }
      ]
    }).compileComponents();
    sceneRuleService = TestBed.inject(SceneRuleService);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function create(opts: { analytic?: Analytic | null; schedules?: Schedule[] } = {}): HTMLElement {
    fixture = TestBed.createComponent(SceneRuleParamsFormComponent);
    component = fixture.componentInstance;
    component.camera = camera;
    component.hostFingerprint = 'HOST-55';
    component.schedules = opts.schedules ?? [];
    component.analytic = opts.analytic ?? null;
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const host = () => fixture.nativeElement as HTMLElement;
  const tabs = () => Array.from(host().querySelectorAll('.flow-mode-tab')) as HTMLButtonElement[];
  const clickTab = (label: string) => {
    tabs().find(t => t.textContent?.trim() === label)!.click();
    fixture.detectChanges();
  };
  const typeInto = (el: HTMLTextAreaElement | HTMLInputElement, text: string) => {
    el.value = text;
    el.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const techToggle = () => host().querySelector('app-json-code.tech-detail .json-code-disclosure-toggle') as HTMLButtonElement;
  const restoreButton = () =>
    Array.from(host().querySelectorAll('.json-code-copy')).find(b => b.textContent?.trim() === 'Restablecer') as HTMLButtonElement;

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  describe('pestañas (crear)', () => {
    it('sin compilador abre Plantillas, avisa compiler_enabled: false y solo ofrece Plantillas | JSON', () => {
      repo.getCatalog.mockReturnValue(of(catalog(false)));
      create();
      expect(component.compilerEnabled()).toBe(false);
      expect(component.activeTab()).toBe('catalog');
      expect(host().textContent).toContain('compiler_enabled: false');
      expect(host().querySelector('.prompt-flow-container')).toBeNull();
      expect(host().querySelector('.catalog-flow-container')).not.toBeNull();
      expect(host().querySelectorAll('.flow-mode-tabs').length).toBe(1);
      expect(host().querySelector('.flow-mode-tabs--3')).toBeNull();
      expect(tabs().map(t => t.textContent?.trim())).toEqual(['Plantillas', 'JSON']);

      clickTab('JSON');
      expect(host().querySelector('.json-flow-container')).not.toBeNull();
      expect(host().querySelector('.catalog-flow-container')).toBeNull();
    });

    it('con compilador muestra un único selector de 3 pestañas y cambia de flujo', () => {
      create();
      const tabsEl = host().querySelector('.flow-mode-tabs') as HTMLElement;
      expect(tabsEl.classList.contains('flow-mode-tabs--3')).toBe(true);
      expect(tabs().map(t => t.textContent?.trim())).toEqual(['Prompt IA', 'Plantillas', 'JSON']);
      expect(host().querySelector('.prompt-flow-container')).not.toBeNull();

      clickTab('Plantillas');
      expect(tabsEl.getAttribute('data-active')).toBe('catalog');
      expect(host().querySelector('.catalog-flow-container')).not.toBeNull();
      expect(host().querySelector('.prompt-flow-container')).toBeNull();

      clickTab('JSON');
      expect(tabsEl.getAttribute('data-active')).toBe('json');
      expect(host().querySelector('.json-flow-container')).not.toBeNull();
    });

    it('las secciones numeradas siguen el orden del DOM al aparecer o desaparecer «Parámetros y Modelo»', () => {
      create();
      const withoutParams = ['Definición de la Regla', 'Horarios Programados', 'Acciones Programadas'];
      const withParams = ['Definición de la Regla', 'Parámetros y Modelo', 'Horarios Programados', 'Acciones Programadas'];
      expect(numberedSectionTitles(host())).toEqual(withoutParams);

      repo.compile.mockReturnValueOnce(
        okCompile([
          {
            nombre: 'Capucha en acera',
            descripcion: 'Detecta capucha',
            regla: { version: 1, modo: 'track' },
            tiempo_reactivacion_min: 5,
            supuestos: [],
            modelo: 'dependencias/weights/encubiertos.pt',
            perdida: '',
            origen: { huella: 'h1' }
          }
        ])
      );
      typeInto(host().querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement, 'avísame si hay capucha en la acera');
      (host().querySelector('.btn-compile-prompt') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(numberedSectionTitles(host())).toEqual(withParams);

      // El detalle técnico de la propuesta activa es un desplegable propio, antes de la sección 1 y fuera de las tarjetas
      const techDetail = host().querySelector('app-json-code.tech-detail') as HTMLElement;
      const firstSection = host().querySelector('.form-section-card') as HTMLElement;
      expect(techDetail).not.toBeNull();
      expect(techDetail.closest('.form-section-card')).toBeNull();
      expect(techDetail.compareDocumentPosition(firstSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(host().querySelectorAll('app-json-code.tech-detail').length).toBe(1);

      clickTab('Plantillas');
      expect(numberedSectionTitles(host())).toEqual(withoutParams);
      clickTab('JSON');
      expect(numberedSectionTitles(host())).toEqual(withParams);
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  describe('Prompt IA (crear)', () => {
    it('compila sin modelo ni selector, con temporizador en vivo; Cancelar sin marco aborta la suscripción', () => {
      create();
      vi.useFakeTimers();
      const compile$ = new Subject<CompileResponse>();
      repo.compile.mockReturnValue(compile$.asObservable());
      expect(host().querySelector('select')).toBeNull();

      // El marco confirma la cancelación y llama a cancelCompile()
      component.cancelRequested.subscribe(() => component.cancelCompile());
      typeInto(host().querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement, 'avísame si hay 4 personas en la acera');
      (host().querySelector('.btn-compile-prompt') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(repo.compile).toHaveBeenCalledWith({ camera_id: 'cam-55', prompt: 'avísame si hay 4 personas en la acera' });
      expect(component.generation().phase).toBe('compiling');
      expect(host().textContent).toContain('Generando reglas… 00:00');
      vi.advanceTimersByTime(5000);
      fixture.detectChanges();
      expect(host().textContent).toContain('Generando reglas… 00:05');
      // Las pestañas se bloquean mientras se genera
      expect(tabs().every(t => t.disabled)).toBe(true);

      (host().querySelector('.btn-outline-danger') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(compile$.observed).toBe(false);
      expect(host().textContent).not.toContain('Generando reglas…');
      expect((host().querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement).value).toContain('4 personas');
    });

    it('con marco, Cancelar pide confirmación (cancelRequested) y la generación sigue hasta cancelCompile()', () => {
      create();
      const compile$ = new Subject<CompileResponse>();
      repo.compile.mockReturnValue(compile$.asObservable());
      const requested = vi.fn();
      component.cancelRequested.subscribe(requested);
      const statuses: string[] = [];
      component.generationStatus.subscribe(s => statuses.push(s.phase));

      component.promptText.set('regla de prueba');
      component.compilePrompt();
      fixture.detectChanges();
      (host().querySelector('.btn-outline-danger') as HTMLButtonElement).click();
      expect(requested).toHaveBeenCalledTimes(1);
      expect(compile$.observed).toBe(true);
      component.cancelCompile();
      fixture.detectChanges();
      expect(compile$.observed).toBe(false);
      expect(statuses).toContain('compiling');
      expect(statuses[statuses.length - 1]).toBe('idle');
    });

    it('maneja 429 y 503/504 con Reintentar y «Usar plantilla sin prompt» (que lleva a Plantillas)', () => {
      create();
      typeInto(host().querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement, 'regla de prueba');
      repo.compile.mockReturnValueOnce(throwError(() => ({ status: 429 })));
      (host().querySelector('.btn-compile-prompt') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(host().textContent).toContain('Demasiadas solicitudes, espere un minuto.');

      repo.compile.mockReturnValueOnce(throwError(() => ({ status: 504, error: { detail: 'El compilador de reglas no respondió a tiempo' } })));
      (host().querySelector('.btn-compile-prompt') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(host().textContent).toContain('El compilador de reglas no respondió a tiempo');
      expect(host().textContent).toContain('Reintentar');
      const fallback = Array.from(host().querySelectorAll('.app-alert.is-danger button')).find(
        b => b.textContent?.trim() === 'Usar plantilla sin prompt'
      ) as HTMLButtonElement;
      fallback.click();
      fixture.detectChanges();
      expect(component.activeTab()).toBe('catalog');
    });

    it('distingue los estados de compilación (aclaración vacía o con alternativas, no soportado, rechazado, error)', () => {
      create();
      typeInto(host().querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement, 'avísame si ocurre algo');
      const compileWith = (result: Record<string, unknown>) => {
        repo.compile.mockReturnValueOnce(
          of({ propuestas: [], pregunta: '', motivo: '', intentos: 1, duracion_s: 1, descartadas: [], errores: [], ...result })
        );
        (host().querySelector('.btn-compile-prompt') as HTMLButtonElement).click();
        fixture.detectChanges();
      };

      compileWith({ estado: 'aclaracion', pregunta: 'Dibuja en esta cámara una zona de tipo "puerta".' });
      expect(host().textContent).toContain('Dibuja en esta cámara una zona de tipo "puerta".');
      expect(host().querySelector('.proposal-card')).toBeNull();
      // Tarjeta de aclaración: texto a la izquierda y solo «Ir a Zonas de Escena» a la derecha (sin «Reformular»)
      const card = host().querySelector('.app-alert.is-info') as HTMLElement;
      expect(card.querySelector(':scope > .alert-body')).not.toBeNull();
      expect(Array.from(card.children).map(c => c.tagName)).toEqual(['DIV', 'DIV']);
      expect(Array.from(card.querySelectorAll('.app-alert-actions button')).map(b => b.textContent?.trim())).toEqual(['Ir a Zonas de Escena']);
      expect(Array.from(host().querySelectorAll('button')).some(b => b.textContent?.includes('Reformular'))).toBe(false);

      compileWith({
        estado: 'aclaracion',
        propuestas: [
          {
            nombre: 'Capucha en acera',
            descripcion: 'Detecta capucha',
            regla: { version: 1, modo: 'track' },
            tiempo_reactivacion_min: 5,
            supuestos: [],
            modelo: 'dependencias/weights/encubiertos.pt',
            perdida: 'No se comprueba que haya una persona.',
            origen: { huella: 'h1' }
          }
        ],
        pregunta: 'Ningún modelo detecta persona y capucha a la vez.',
        descartadas: ['Descartada X']
      });
      expect(host().textContent).toContain('Qué se pierde');
      expect(host().textContent).toContain('No se comprueba que haya una persona.');
      expect(host().textContent).toContain('Ideas descartadas (1)');

      compileWith({ estado: 'no_soportado', motivo: 'Ningún modelo de acción del host reconoce Bailando.' });
      expect(host().textContent).toContain('Ningún modelo de acción del host reconoce Bailando.');
      expect(Array.from(host().querySelectorAll('.app-alert button')).map(b => b.textContent?.trim())).toEqual([
        'Usar flujo sin prompt'
      ]);

      compileWith({ estado: 'rechazado' });
      expect(host().textContent).toContain('El modelo no atendió la petición');
      expect(host().querySelector('.app-alert button')).toBeNull();

      compileWith({ estado: 'error', errores: ['SyntaxError en DSL'] });
      expect(host().textContent).toContain('No se obtuvo una regla válida');
      expect(host().textContent).toContain('SyntaxError en DSL');
    });

    it('los mensajes de estado se cierran a la primera tecla, no con un clic ni con «Ir a Zonas de Escena»; las propuestas se conservan', () => {
      create();
      const textarea = () => host().querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement;
      const compileWith = (result: Record<string, unknown>) => {
        repo.compile.mockReturnValueOnce(
          of({ propuestas: [], pregunta: '', motivo: '', intentos: 1, duracion_s: 1, descartadas: [], errores: [], ...result })
        );
        component.promptText.set('avísame si entran por la puerta');
        component.compilePrompt();
        fixture.detectChanges();
      };

      compileWith({ estado: 'aclaracion', pregunta: '¿Qué zona?' });
      textarea().dispatchEvent(new Event('focus'));
      textarea().click();
      fixture.detectChanges();
      expect(host().querySelector('.app-alert.is-info')).not.toBeNull();
      const zonesSpy = vi.fn();
      component.openZonesEditor.subscribe(zonesSpy);
      (host().querySelector('.btn-zones-redirect') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(zonesSpy).toHaveBeenCalledTimes(1);
      expect(host().querySelector('.app-alert.is-info')).not.toBeNull();
      typeInto(textarea(), 'avísame si entran por la puerta o');
      expect(host().querySelector('.app-alert')).toBeNull();
      expect(component.compileResult()).toBeNull();

      repo.compile.mockReturnValueOnce(throwError(() => ({ status: 429 })));
      component.compilePrompt();
      fixture.detectChanges();
      expect(host().querySelector('.app-alert.is-danger')).not.toBeNull();
      typeInto(textarea(), 'algo nuevo');
      expect(host().querySelector('.app-alert.is-danger')).toBeNull();

      const propuesta = {
        nombre: 'Regla A',
        descripcion: 'd',
        regla: { version: 1 },
        tiempo_reactivacion_min: 5,
        supuestos: [],
        modelo: 'dependencias/weights/yolo26m.pt',
        modelo_accion: null,
        origen: { prompt: 'x', coincide_con_regla: true }
      };
      compileWith({ estado: 'ok', propuestas: [propuesta] });
      typeInto(textarea(), 'seguir escribiendo');
      expect(host().querySelector('.proposal-card')).not.toBeNull();

      component.discardProposal(0);
      fixture.detectChanges();
      expect(host().textContent).toContain('Todas las propuestas fueron descartadas');
      typeInto(textarea(), 'seguir escribiendo más');
      expect(host().textContent).not.toContain('Todas las propuestas fueron descartadas');
      expect(component.proposalDrafts().length).toBe(0);
    });

    it('crea la propuesta tal cual con prompt y supuestos, el horario elegido y permite «Guardar plantilla» (409 bajo su cabecera)', () => {
      create({ schedules: [schedule] });
      const exactRegla = { version: 1, modo: 'escena', condicion: { metrica: 'grupo_max', op: '>=', valor: 4 } };
      const exactSupuestos = ['«Juntarse» = menos de 2 m durante 10 s'];
      repo.compile.mockReturnValue(
        okCompile([
          {
            nombre: 'Aglomeración acera',
            descripcion: '4 o más personas juntas 10s.',
            regla: exactRegla,
            tiempo_reactivacion_min: 10,
            supuestos: exactSupuestos,
            modelo: 'dependencias/weights/objetc_detection/yolo26m.pt',
            modelo_accion: 'dependencias/weights/action/generic_stgcn_model.pth',
            origen: { prompt: 'avísame aglomeración', supuestos: exactSupuestos }
          }
        ])
      );
      repo.createTemplate.mockReturnValueOnce(throwError(() => ({ status: 409, error: { detail: 'Ya existe una plantilla con ese nombre' } })));

      typeInto(host().querySelector('#sceneRulePromptTextarea') as HTMLTextAreaElement, 'avísame si hay aglomeración');
      (host().querySelector('.btn-compile-prompt') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(host().textContent).toContain('Detección: yolo26m.pt');
      expect(host().textContent).toContain('Acción: generic_stgcn_model.pth');
      // La respuesta de la IA (supuestos) siempre visible, sin desplegable
      const aiResponse = host().querySelector('.proposal-card .ai-response') as HTMLElement;
      expect(Array.from(aiResponse.querySelectorAll('.ai-response-list li')).map(li => li.textContent?.trim())).toEqual(exactSupuestos);
      expect(aiResponse.querySelector('details, summary')).toBeNull();

      typeInto(host().querySelector('#prop-name-0') as HTMLInputElement, 'Aglomeración Entrada');
      typeInto(host().querySelector('#prop-react-0') as HTMLInputElement, '15');

      // Horario: botón punteado «Añadir Horario», popover y tarjeta .schedule-bento-card
      (host().querySelector('.btn-add-schedule-dashed') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(host().querySelector('.add-schedule-dropdown-menu')?.getAttribute('role')).toBe('listbox');
      (host().querySelector('.add-schedule-dropdown-item') as HTMLElement).click();
      fixture.detectChanges();
      const schedCard = host().querySelector('.schedule-bento-card') as HTMLElement;
      expect(schedCard).not.toBeNull();
      schedCard.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      fixture.detectChanges();
      expect(host().querySelector('.schedule-bento-card')).toBeNull();
      (host().querySelector('.btn-add-schedule-dashed') as HTMLButtonElement).click();
      fixture.detectChanges();
      (host().querySelector('.add-schedule-dropdown-item') as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
      fixture.detectChanges();
      expect(host().querySelector('.schedule-bento-card')).not.toBeNull();

      // «Guardar plantilla» va en la cabecera de la propuesta, junto a «Descartar»; el error queda justo debajo
      const saveTplBtn = host().querySelector('.proposal-card .btn-section-action') as HTMLButtonElement;
      expect(saveTplBtn.textContent?.trim()).toBe('Guardar plantilla');
      expect(saveTplBtn.closest('.proposal-card')!.querySelector('.btn-discard-proposal')?.parentElement).toBe(saveTplBtn.parentElement);
      saveTplBtn.click();
      fixture.detectChanges();
      const card = saveTplBtn.closest('.proposal-card') as HTMLElement;
      expect(card.children[1].classList.contains('proposal-feedback')).toBe(true);
      expect(card.textContent).toContain('Ya existe una plantilla con ese nombre');

      const emitted: any[] = [];
      component.ruleCreated.subscribe(e => emitted.push(e));
      expect(component.canSubmit()).toBe(true);
      component.submit();
      fixture.detectChanges();
      expect(repo.createSceneRule).toHaveBeenCalledWith({
        camera_id: 'cam-55',
        nombre: 'Aglomeración Entrada',
        regla: exactRegla,
        tiempo_reactivacion_min: 15,
        metadatos: 'no',
        modelo: 'dependencias/weights/objetc_detection/yolo26m.pt',
        modelo_accion: 'dependencias/weights/action/generic_stgcn_model.pth',
        prompt: 'avísame si hay aglomeración',
        supuestos: exactSupuestos,
        acciones: {}
      });
      expect(emitted[0].response.analytic.analytic_id).toBe('sr-new-1');
      expect(emitted[0].scheduleId).toBe('sched-1');
    });

    it('se elige otra propuesta tocando su tarjeta (sin <select>) y se crea la seleccionada', () => {
      create();
      repo.compile.mockReturnValueOnce(
        okCompile([
          { nombre: 'Propuesta Uno', descripcion: 'Primera', regla: { version: 1, option: 1 }, tiempo_reactivacion_min: 5, supuestos: [], modelo: 'dependencias/weights/yolo26m.pt' },
          { nombre: 'Propuesta Dos', descripcion: 'Segunda', regla: { version: 1, option: 2 }, tiempo_reactivacion_min: 12, supuestos: ['S2'], modelo: 'dependencias/weights/encubiertos.pt' }
        ])
      );
      component.promptText.set('dos propuestas distintas');
      component.compilePrompt();
      fixture.detectChanges();
      expect(host().querySelector('select')).toBeNull();
      const cards = host().querySelectorAll('.proposal-card') as NodeListOf<HTMLElement>;
      expect(cards[0].classList.contains('is-selected')).toBe(true);
      cards[1].click();
      fixture.detectChanges();
      expect(cards[1].classList.contains('is-selected')).toBe(true);
      component.submit();
      expect(repo.createSceneRule).toHaveBeenCalledWith(
        expect.objectContaining({ nombre: 'Propuesta Dos', regla: { version: 1, option: 2 }, modelo: 'dependencias/weights/encubiertos.pt', tiempo_reactivacion_min: 12 })
      );
    });

    it('el JSON de la propuesta es editable, bloquea con JSON inválido y la regla editada es la que se crea', () => {
      create();
      const propuesta = {
        nombre: 'Aglomeración en acera',
        descripcion: 'Personas juntas',
        regla: { version: 1, modo: 'escena', zona: { tipo: 'acera' } },
        tiempo_reactivacion_min: 5,
        supuestos: ['Más de 3 personas'],
        modelo: 'dependencias/weights/yolo26m.pt',
        modelo_accion: null,
        origen: { prompt: 'avísame si se juntan personas', coincide_con_regla: true }
      };
      repo.compile.mockReturnValueOnce(okCompile([propuesta]));
      component.promptText.set('avísame si se juntan personas');
      component.compilePrompt();
      fixture.detectChanges();

      techToggle().click();
      fixture.detectChanges();
      const editor = host().querySelector('app-json-code.tech-detail textarea.json-code-editor') as HTMLTextAreaElement;
      typeInto(editor, '{ "version": ');
      expect(host().querySelector('.json-code-error')?.textContent).toContain('Error de sintaxis JSON');
      expect(component.canSubmit()).toBe(false);

      const edited = { ...propuesta.regla, nota: 'editada a mano' };
      typeInto(editor, JSON.stringify(edited));
      expect(host().querySelector('.json-code-modified')).not.toBeNull();
      // El texto escrito no se reescribe con el eco de la regla
      expect(editor.value).toBe(JSON.stringify(edited));
      expect(component.canSubmit()).toBe(true);
      component.submit();
      expect(repo.createSceneRule.mock.calls[0][0].regla).toEqual(edited);

      restoreButton().click();
      fixture.detectChanges();
      expect(host().querySelector('.json-code-modified')).toBeNull();
      expect(component.selectedDraft()?.reglaEditada).toBeNull();
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  describe('Plantillas (crear)', () => {
    function pickFirstCatalogTemplate(): void {
      clickTab('Plantillas');
      openDropdown(host().querySelector('.catalog-flow-container app-custom-select') as HTMLElement, fixture)[0].click();
      fixture.detectChanges();
    }

    it('B1: prioriza las zonas de la cámara, llama from_template + resolve_model y crea SIN prompt ni supuestos', () => {
      vi.useFakeTimers();
      create();
      clickTab('Plantillas');
      expect(host().querySelector('select')).toBeNull();
      const options = openDropdown(host().querySelector('.catalog-flow-container app-custom-select') as HTMLElement, fixture);
      expect(options.length).toBe(2);
      options[0].click();
      fixture.detectChanges();
      expect(repo.fromTemplate).toHaveBeenCalledWith({
        plantilla: 'merodeo',
        parametros: { zona: '(cualquiera)', duracion_s: 30, distancia_m: 1.5, personas: 2 },
        camera_id: 'cam-55'
      });

      // El detalle técnico es un desplegable propio antes de la sección 1, no dentro de una tarjeta
      const detail = host().querySelector('app-json-code.tech-detail') as HTMLElement;
      expect(detail).not.toBeNull();
      expect(detail.closest('.form-section-card')).toBeNull();
      expect(host().querySelectorAll('app-json-code.tech-detail').length).toBe(1);

      // Zona: primero las de la cámara, luego «(cualquiera)» y el resto
      const zonaHost = (host().querySelector('#cat-param-zona') as HTMLElement).closest('app-custom-select') as HTMLElement;
      expect(openDropdown(zonaHost, fixture).map(o => o.dataset['value'])).toEqual(['puerta', '(cualquiera)', 'acera']);
      // Parámetros numéricos: la unidad va como badge en el campo; sin unidad conocida, campo simple con su mínimo
      expect((host().querySelector('label[for="cat-param-distancia_m"]') as HTMLElement).textContent?.trim()).toBe('Distancia máxima');
      expect(host().querySelector('#cat-param-distancia_m')?.closest('app-metric-input')?.querySelector('.metric-input-unit')?.textContent?.trim()).toBe('m');
      const personas = host().querySelector('#cat-param-personas') as HTMLInputElement;
      expect(personas.closest('.rule-input-wrap')).not.toBeNull();
      expect(personas.getAttribute('min')).toBe('2');
      expect(personas.getAttribute('step')).toBe('1');
      expect((host().querySelector('#cat-param-zona') as HTMLElement).closest('.rule-field-group')?.classList.contains('is-wide')).toBe(true);

      vi.advanceTimersByTime(400);
      fixture.detectChanges();

      // «Nombre de la regla», debajo Modelo de detección a ancho completo y luego Reactivación + Metadatos lado a lado
      const nameField = host().querySelector('#cat-rule-name')!.closest('.rule-field-group') as HTMLElement;
      const modelRow = host().querySelector('.rule-model-row') as HTMLElement;
      expect(nameField.nextElementSibling).toBe(modelRow);
      expect(modelRow.firstElementChild?.classList.contains('resolver-field')).toBe(true);
      expect(modelRow.querySelector('.resolver-label')?.textContent?.trim()).toBe('Modelo de detección');
      const paramsPair = modelRow.nextElementSibling as HTMLElement;
      expect(paramsPair.classList.contains('rule-params-pair')).toBe(true);
      expect(paramsPair.children[0].querySelector('#cat-rule-react')).not.toBeNull();
      expect(paramsPair.children[1].querySelector('.media-toggle-pill-wrapper')).not.toBeNull();
      // «Guardar plantilla» en la cabecera de la sección; sin pie con «Crear regla» (se guarda desde el marco)
      const sectionCard = modelRow.closest('.form-section-card') as HTMLElement;
      expect((sectionCard.firstElementChild as HTMLElement).querySelector('.btn-section-action')?.textContent?.trim()).toBe('Guardar plantilla');
      expect(sectionCard.querySelector('.btn-create-rule')).toBeNull();

      const createdSpy = vi.fn();
      component.ruleCreated.subscribe(createdSpy);
      expect(component.canSubmit()).toBe(true);
      component.submit();
      const payload = repo.createSceneRule.mock.calls[0][0];
      expect(payload.camera_id).toBe('cam-55');
      expect(payload.nombre).toBe('Merodeo en puerta');
      expect(payload.modelo).toBe('dependencias/weights/yolo26m.pt');
      expect(payload.metadatos).toBe('no');
      expect(payload.prompt).toBeUndefined();
      expect(payload.supuestos).toBeUndefined();
      expect(createdSpy).toHaveBeenCalled();
    });

    it('el modelo: aviso a todo lo ancho con tooltip y éxito de «Guardar plantilla» efímero', () => {
      vi.useFakeTimers();
      create();
      // 422 largo del backend: un único aviso, hijo directo de la fila (ocupa la fila completa) y con el texto
      // completo en el tooltip
      const longDetail = "condicion: falta 'condicion'; zona: campo requerido; accion: valor inválido; version: debe ser 1";
      repo.resolveModel.mockReturnValueOnce(throwError(() => ({ status: 422, error: { detail: longDetail } })));
      pickFirstCatalogTemplate();
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      const alert = host().querySelector('.rule-model-row > .app-alert.is-danger') as HTMLElement;
      expect(alert.textContent?.trim()).toBe(longDetail);
      expect(alert.getAttribute('title')).toBe(longDetail);
      expect(alert.parentElement?.classList.contains('rule-model-row')).toBe(true);
      expect(component.canSubmit()).toBe(false);

      // Guardar plantilla: el mensaje de éxito se cierra solo
      component.editableNombre.set('Mi plantilla');
      component.saveRuleAsTemplate();
      fixture.detectChanges();
      expect(host().querySelector('.app-alert.is-success')?.textContent).toContain('Guardada en tu biblioteca');
      vi.advanceTimersByTime(4100);
      fixture.detectChanges();
      expect(host().querySelector('.app-alert.is-success')).toBeNull();
    });

    it('el JSON de «Ver detalle técnico» es editable, bloquea con JSON inválido y la regla editada es la que se crea', () => {
      vi.useFakeTimers();
      create();
      pickFirstCatalogTemplate();
      vi.advanceTimersByTime(400);
      fixture.detectChanges();

      techToggle().click();
      fixture.detectChanges();
      const editor = host().querySelector('app-json-code.tech-detail textarea.json-code-editor') as HTMLTextAreaElement;
      expect(host().querySelector('.json-code-modified')).toBeNull();
      expect(component.canSubmit()).toBe(true);

      typeInto(editor, '{ "version": ');
      expect(host().querySelector('.json-code-error')?.textContent).toContain('Error de sintaxis JSON');
      expect(component.canSubmit()).toBe(false);

      const edited = { ...component.preview()!.regla, nota: 'editada a mano' };
      typeInto(editor, JSON.stringify(edited));
      expect(host().querySelector('.json-code-modified')).not.toBeNull();
      expect(editor.value).toBe(JSON.stringify(edited));
      // La regla cambió: el modelo se vuelve a resolver antes de poder crear
      expect(component.canSubmit()).toBe(false);
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(repo.resolveModel).toHaveBeenLastCalledWith(expect.objectContaining({ regla: edited }));
      expect(component.canSubmit()).toBe(true);
      component.submit();
      expect(repo.createSceneRule.mock.calls[0][0].regla).toEqual(edited);

      restoreButton().click();
      fixture.detectChanges();
      expect(host().querySelector('.json-code-modified')).toBeNull();
      expect(JSON.parse((host().querySelector('app-json-code.tech-detail textarea.json-code-editor') as HTMLTextAreaElement).value)).toEqual(
        component.preview()!.regla
      );
    });

    it('B2: catálogo y plantillas guardadas en UN selector agrupado; la guardada se edita en la misma tarjeta (409) y se elimina con confirmación', () => {
      vi.useFakeTimers();
      const userTemplates: SceneRuleTemplateResponse[] = [
        {
          template_id: 'tpl-1',
          nombre: 'Merodeo puerta (con prompt)',
          descripcion: 'Guardada desde prompt',
          regla: { version: 1, modo: 'track', zona: { tipo: 'puerta' } },
          prompt: 'avísame si alguien merodea en la puerta',
          supuestos: ['umbral 30s'],
          creado_por: 'admin@ia.local',
          zonas_faltantes: ['tipo=acera']
        }
      ];
      repo.listTemplates.mockReturnValue(of(userTemplates));
      repo.getTemplate.mockReturnValue(of(userTemplates[0]));
      repo.updateTemplate.mockReturnValueOnce(throwError(() => ({ status: 409, error: { detail: 'Ya existe una plantilla con ese nombre.' } })));
      create();
      clickTab('Plantillas');
      expect(repo.listTemplates).toHaveBeenCalledWith('cam-55');

      const select = host().querySelector('.catalog-flow-container app-custom-select') as HTMLElement;
      const options = openDropdown(select, fixture);
      expect(Array.from(select.querySelectorAll('.custom-select-group-label')).map(g => g.textContent?.trim())).toEqual(['Catálogo', 'Mis plantillas']);
      expect(options.map(o => o.dataset['value'])).toEqual(['catalog:merodeo', 'catalog:pelea', 'user:tpl-1']);
      expect(options[2].querySelector('.option-hint')?.textContent).toContain('Guardada desde prompt');
      const groupTabs = Array.from(select.querySelectorAll('.custom-select-tab')) as HTMLButtonElement[];
      expect(groupTabs.map(t => t.textContent?.trim())).toEqual(['Todas', 'Catálogo', 'Mis plantillas']);
      options[2].click();
      fixture.detectChanges();

      const flowText = host().querySelector('.catalog-flow-container')!.textContent as string;
      expect(flowText).not.toContain('Guardada desde prompt');
      expect(flowText).toContain('Creada por');
      expect(flowText).toContain('admin@ia.local');
      const zonesAlert = host().querySelector('.app-alert.is-warning') as HTMLElement;
      expect(zonesAlert.querySelector(':scope > .alert-body')).not.toBeNull();
      expect(Array.from(zonesAlert.children).map(c => c.tagName)).toEqual(['SPAN', 'BUTTON']);
      expect(Array.from(host().querySelectorAll('.template-actions > .btn-inline-action')).map(b => b.textContent?.trim())).toEqual([
        'Eliminar plantilla',
        'Editar plantilla'
      ]);
      // Sección 2 de la plantilla guardada: nombre precargado y sin «Guardar plantilla»
      expect(host().querySelector('#tpl-apply-name')).not.toBeNull();
      expect(component.editableNombre()).toBe('Merodeo puerta (con prompt)');

      component.editSelectedUserTemplate();
      fixture.detectChanges();
      expect(repo.getTemplate).toHaveBeenCalledWith('tpl-1');
      expect(component.isEditingTemplateForm()).toBe(true);
      const cards = host().querySelectorAll('.catalog-flow-container > .form-section-card');
      expect(cards.length).toBe(1);
      expect(cards[0].querySelector('#tpl-edit-name')).not.toBeNull();
      expect(host().querySelector('.catalog-flow-container')!.textContent).not.toContain('Definición de la Regla');
      expect(host().querySelector('#cat-template-select')).toBeNull();
      expect(host().querySelector('app-json-code.tech-detail')).toBeNull();
      component.saveTemplateForm();
      fixture.detectChanges();
      expect(host().textContent).toContain('Ya existe una plantilla con ese nombre.');

      component.cancelTemplateEdit();
      fixture.detectChanges();
      expect(component.isEditingTemplateForm()).toBe(false);
      component.openDeleteTemplate();
      fixture.detectChanges();
      component.confirmDeleteTemplate();
      fixture.detectChanges();
      expect(repo.deleteTemplate).toHaveBeenCalledWith('tpl-1');
      expect(component.selectedUserTemplateId()).toBeNull();
    });

    it('B2: aplicar una plantilla guardada conserva prompt y supuestos al crear la regla', () => {
      vi.useFakeTimers();
      const tpl: SceneRuleTemplateResponse = {
        template_id: 'tpl-1',
        nombre: 'Merodeo puerta (con prompt)',
        descripcion: 'Guardada desde prompt',
        regla: { version: 1, modo: 'track', zona: { tipo: 'puerta' } },
        prompt: 'avísame si alguien merodea en la puerta',
        supuestos: ['umbral 30s'],
        creado_por: 'admin@ia.local',
        zonas_faltantes: []
      };
      repo.listTemplates.mockReturnValue(of([tpl]));
      create();
      clickTab('Plantillas');
      component.onTemplateSelect('user:tpl-1');
      fixture.detectChanges();
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(component.canSubmit()).toBe(true);
      component.submit();
      expect(repo.createSceneRule).toHaveBeenCalledWith(
        expect.objectContaining({
          camera_id: 'cam-55',
          modelo: 'dependencias/weights/yolo26m.pt',
          prompt: 'avísame si alguien merodea en la puerta',
          supuestos: ['umbral 30s']
        })
      );
    });

    it('mientras se edita una plantilla guardada no se ven Horarios ni Acciones ni se puede guardar; al cancelar vuelven con el horario elegido', () => {
      const savedTpl = { template_id: 'tpl-9', nombre: 'Mi plantilla guardada', descripcion: 'd', regla: { version: 1, modo: 'track' }, zonas_faltantes: [] };
      repo.listTemplates.mockReturnValue(of([savedTpl]));
      repo.getTemplate.mockReturnValue(of(savedTpl));
      create({ schedules: [{ ...schedule, id: 'sched-keep' } as Schedule] });

      (host().querySelector('.btn-add-schedule-dashed') as HTMLButtonElement).click();
      fixture.detectChanges();
      (host().querySelector('.add-schedule-dropdown-item') as HTMLElement).click();
      fixture.detectChanges();
      expect(component.selectedScheduleId()).toBe('sched-keep');

      clickTab('Plantillas');
      component.onTemplateSelect('user:tpl-9');
      fixture.detectChanges();
      Array.from(host().querySelectorAll('button')).find(b => b.textContent?.includes('Editar plantilla'))!.click();
      fixture.detectChanges();
      expect(component.showScheduleAndActions()).toBe(false);
      expect(component.canSubmit()).toBe(false);

      (Array.from(host().querySelectorAll<HTMLButtonElement>('.template-actions button')).find(b => b.textContent?.trim() === 'Cancelar')!).click();
      fixture.detectChanges();
      expect(component.showScheduleAndActions()).toBe(true);
      expect(component.selectedScheduleId()).toBe('sched-keep');
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  describe('JSON (crear)', () => {
    it('sin botón «Formatear JSON»: un JSON válido se formatea al salir del campo y uno inválido no se toca', () => {
      create();
      clickTab('JSON');
      const editor = () => host().querySelector('#sceneRuleRawJsonInput') as HTMLTextAreaElement;
      expect(Array.from(host().querySelectorAll('button')).some(b => b.textContent?.includes('Formatear'))).toBe(false);
      typeInto(editor(), '{"version":1,"modo":"track"}');
      expect(editor().value).toBe('{"version":1,"modo":"track"}');
      editor().dispatchEvent(new Event('blur'));
      fixture.detectChanges();
      expect(editor().value).toBe('{\n  "version": 1,\n  "modo": "track"\n}');
      expect(component.ruleJsonError()).toBeNull();

      typeInto(editor(), '{"version": ');
      editor().dispatchEvent(new Event('blur'));
      fixture.detectChanges();
      expect(editor().value).toBe('{"version": ');
      expect(host().querySelector('.json-code-error')).not.toBeNull();
    });

    it('el selector de modelo nunca queda vacío: sin regla va deshabilitado con un texto de estado', () => {
      vi.useFakeTimers();
      create();
      clickTab('JSON');
      const trigger = () => host().querySelector('.rule-model-row .custom-select-trigger') as HTMLButtonElement;
      const label = () => host().querySelector('.rule-model-row .custom-select-label')?.textContent?.trim();
      expect(trigger().disabled).toBe(true);
      expect(label()).toBe('Se elegirá al haber una regla válida');
      expect(repo.resolveModel).not.toHaveBeenCalled();

      component.onRuleJsonInput('{"version":1,"modo":"track"}');
      fixture.detectChanges();
      expect(label()).toBe('Resolviendo modelo…');
      expect(trigger().disabled).toBe(true);
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(trigger().disabled).toBe(false);
      expect(label()).toContain('yolo26m.pt');

      // Preselecciona el modelo del core y deshabilita los que no cubren la regla
      const options = openDropdown(host().querySelector('.rule-model-row app-custom-select') as HTMLElement, fixture);
      expect(options.find(o => o.classList.contains('active'))?.dataset['value']).toBe('dependencias/weights/yolo26m.pt');
      expect(options[1].textContent).toContain('no detecta: @persona');
      expect(options[1].disabled).toBe(true);

      component.onRuleJsonInput('');
      fixture.detectChanges();
      expect(trigger().disabled).toBe(true);
      expect(label()).toBe('Se elegirá al haber una regla válida');
    });

    it('B3: valida la sintaxis, resuelve el modelo con debounce, crea SIN prompt ni supuestos y guarda como plantilla', () => {
      vi.useFakeTimers();
      create();
      clickTab('JSON');
      component.onRuleJsonInput('{bad json');
      fixture.detectChanges();
      expect(component.ruleJsonError()).toContain('Error de sintaxis JSON');
      expect(component.canSubmit()).toBe(false);

      component.onRuleJsonInput('{"version":1,"modo":"track"}');
      fixture.detectChanges();
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(repo.resolveModel).toHaveBeenCalledWith({ camera_id: 'cam-55', regla: { version: 1, modo: 'track' } });

      // Modelo sin cobertura (y modelo de acción en solo lectura) tras un 422 recuperable
      repo.resolveModel.mockReturnValueOnce(
        of({ modelo: null, modelo_accion: 'dependencias/weights/action/generic_stgcn_model.pth', cobertura: {}, motivo: 'Ningún modelo del host cubre Capucha.' })
      );
      component.onRuleJsonInput('{"version":1,"modo":"escena"}');
      fixture.detectChanges();
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(host().textContent).toContain('Ningún modelo del host cubre Capucha.');
      expect(host().textContent).toContain('generic_stgcn_model.pth');
      expect(component.canSubmit()).toBe(false);

      component.onRuleJsonInput('{"version":1,"modo":"track"}');
      fixture.detectChanges();
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      component.editableNombre.set('Regla JSON directa');
      expect(component.canSubmit()).toBe(true);
      component.submit();
      const payload = repo.createSceneRule.mock.calls[0][0];
      expect(payload.nombre).toBe('Regla JSON directa');
      expect(payload.prompt).toBeUndefined();
      expect(payload.supuestos).toBeUndefined();

      const headerSave = host().querySelector('.json-flow-container .btn-section-action') as HTMLButtonElement;
      expect(headerSave.closest('.form-section-card')!.querySelector('.form-section-title')?.textContent).toContain('Parámetros y Modelo');
      component.saveRuleAsTemplate();
      expect(repo.createTemplate).toHaveBeenCalledWith({
        nombre: 'Regla JSON directa',
        descripcion: 'Regla personalizada en JSON DSL v1',
        regla: { version: 1, modo: 'track' }
      });
    });
  });

  // ─────────────────────────────────────────────────────────────────────────────────────────────
  describe('Editar', () => {
    it('precarga nombre y reactivación, marca «Editada a mano» y sin compilador oculta Prompt IA', () => {
      repo.getCatalog.mockReturnValue(of(catalog(false)));
      const handEdited: Analytic = {
        ...editedAnalytic,
        parameters: { ...editedAnalytic.parameters, origen: { ...editedAnalytic.parameters!['origen'], coincide_con_regla: false } }
      };
      create({ analytic: handEdited });
      expect(component.editableNombre()).toBe('Aglomeración inicial');
      expect(component.editableReactivationMin()).toBe(15);
      expect(host().querySelector('.edited-hand-badge')?.textContent).toContain('Editada a mano');
      expect(tabs().map(t => t.textContent?.trim())).toEqual(['Plantillas', 'JSON']);
      expect(host().textContent).not.toContain('Creada desde');
    });

    it('usa las mismas pestañas que crear, fuera de las tarjetas, y abre en JSON con el editor en la tarjeta 1', () => {
      create({ analytic: editedAnalytic });
      const tabsEl = host().querySelector('.flow-mode-tabs') as HTMLElement;
      expect(tabsEl.className).toBe('flow-mode-tabs flex-shrink-0 flow-mode-tabs--3');
      expect(tabsEl.getAttribute('role')).toBe('tablist');
      expect(tabs().map(t => t.textContent?.trim())).toEqual(['Prompt IA', 'Plantillas', 'JSON']);
      expect(tabsEl.closest('.form-section-card')).toBeNull();
      expect(tabsEl.getAttribute('data-active')).toBe('json');
      const firstCard = host().querySelector('.form-section-card') as HTMLElement;
      expect(firstCard.querySelector('.form-section-title')?.textContent?.trim()).toBe('Definición de la Regla');
      expect(firstCard.querySelector('#edit-manual-json')).not.toBeNull();
      expect(firstCard.querySelector('#edit-recompile-prompt')).toBeNull();
      // Las pestañas no se bloquean al editar y no hay nota fija sobre `origen`
      expect(host().querySelector('.edit-hand-note')).toBeNull();
      expect(host().textContent).not.toContain('no se reenvía');

      clickTab('Plantillas');
      expect(tabsEl.getAttribute('data-active')).toBe('catalog');
      const catalogCard = host().querySelector('.catalog-flow-container .form-section-card') as HTMLElement;
      expect(catalogCard.querySelector('app-custom-select')).not.toBeNull();
      expect(catalogCard.querySelector('#edit-manual-json')).toBeNull();

      clickTab('Prompt IA');
      expect(host().querySelector('#edit-recompile-prompt')).not.toBeNull();
    });

    it('JSON: guarda con PUT SIN parameters.origen, conservando acciones; muestra el 422 y guarda como plantilla', () => {
      vi.useFakeTimers();
      create({ analytic: editedAnalytic });
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(repo.resolveModel).toHaveBeenCalledTimes(1);

      // Sin botón «Formatear JSON»: se formatea al salir del campo
      const editor = () => host().querySelector('#edit-manual-json') as HTMLTextAreaElement;
      expect(Array.from(host().querySelectorAll('button')).some(b => b.textContent?.includes('Formatear'))).toBe(false);
      typeInto(editor(), '{"version":1,"modo":"track"}');
      editor().dispatchEvent(new Event('blur'));
      fixture.detectChanges();
      expect(editor().value).toBe('{\n  "version": 1,\n  "modo": "track"\n}');
      vi.advanceTimersByTime(400);
      fixture.detectChanges();

      component.editableNombre.set('Regla ajustada a mano');
      component.saveRuleAsTemplate();
      expect(repo.createTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ nombre: 'Regla ajustada a mano', descripcion: 'Plantilla guardada desde regla "Regla ajustada a mano"' })
      );

      analyticServiceMock.updateAnalytic.mockReturnValueOnce(throwError(() => ({ status: 422, error: { detail: 'Regla inválida en servidor' } })));
      component.submit();
      fixture.detectChanges();
      expect(host().textContent).toContain('Regla inválida en servidor');

      const updated: SceneRuleUpdatedEvent[] = [];
      component.ruleUpdated.subscribe(ev => updated.push(ev));
      component.submit();
      const put = analyticServiceMock.updateAnalytic.mock.calls[1][1];
      expect(put.analytic_type).toBe('Regla de escena');
      expect(put.parameters.nombre_regla).toBe('Regla ajustada a mano');
      expect(put.parameters.Modelo).toBe('dependencias/weights/yolo26m.pt');
      expect(put.parameters.metadatos).toBe('no');
      expect('origen' in put.parameters).toBe(false);
      // Las acciones salen del constructor de acciones, con su formato indexado (el mismo que en producción)
      expect(put.acciones).toEqual({
        '0': expect.objectContaining({
          tipo: 'Notificacion SMS-00',
          accion: expect.objectContaining({ numero: '+51999888777', mensaje: 'Alerta en acera' })
        })
      });
      expect(updated[0]).toEqual({ analyticId: 'sr-edit-10', scheduleId: null, ruleOrModelChanged: true, mode: 'manual' });
    });

    it('el selector de modelo nunca queda vacío: con el JSON vacío o inválido va deshabilitado con un texto de estado', () => {
      vi.useFakeTimers();
      create({ analytic: editedAnalytic });
      const trigger = () => host().querySelector('.rule-model-row .custom-select-trigger') as HTMLButtonElement;
      const label = () => host().querySelector('.rule-model-row .custom-select-label')?.textContent?.trim();
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(trigger().disabled).toBe(false);
      expect(label()).toContain('yolo26m.pt');
      component.onRuleJsonInput('');
      fixture.detectChanges();
      expect(trigger().disabled).toBe(true);
      expect(label()).toBe('Se elegirá al haber una regla válida');
      component.onRuleJsonInput('{ "version": ');
      fixture.detectChanges();
      expect(trigger().disabled).toBe(true);
    });

    it('Plantillas: la regla actual (y la generada al elegir plantilla) se edita en «Ver detalle técnico» y bloquea guardar si queda inválida', () => {
      vi.useFakeTimers();
      create({ analytic: editedAnalytic });
      vi.advanceTimersByTime(400);
      clickTab('Plantillas');
      expect(component.selectedTemplateId()).toBeNull();
      const detail = () => host().querySelector('app-json-code.tech-detail') as HTMLElement;
      expect(detail()).not.toBeNull();
      const firstCard = host().querySelector('.catalog-flow-container .form-section-card') as HTMLElement;
      expect(detail().compareDocumentPosition(firstCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(host().querySelectorAll('.catalog-flow-container > .form-section-card').length).toBe(2);
      expect(host().querySelector('#edit-rule-name')).not.toBeNull();
      expect(repo.fromTemplate).not.toHaveBeenCalled();

      component.onTemplateSelect('catalog:merodeo');
      fixture.detectChanges();
      expect(repo.fromTemplate).toHaveBeenCalled();
      expect(JSON.parse(component.ruleJsonText())).toEqual({ version: 1, modo: 'track', filtros: { clase: '@persona' } });

      techToggle().click();
      fixture.detectChanges();
      const editor = detail().querySelector('textarea.json-code-editor') as HTMLTextAreaElement;
      typeInto(editor, '{"version":1,"modo":"track","nota":"desde el detalle"}');
      expect(component.ruleJson()).toEqual({ version: 1, modo: 'track', nota: 'desde el detalle' });
      expect(component.detailJsonInvalid()).toBe(false);

      typeInto(editor, '{ "version": ');
      expect(component.detailJsonInvalid()).toBe(true);
      expect(component.canSaveWorkingRule()).toBe(false);
      repo.createTemplate.mockClear();
      component.saveRuleAsTemplate();
      expect(repo.createTemplate).not.toHaveBeenCalled();

      typeInto(editor, '{"version":1,"modo":"track"}');
      expect(component.detailJsonInvalid()).toBe(false);
      clickTab('JSON');
      expect(JSON.parse((host().querySelector('#edit-manual-json') as HTMLTextAreaElement).value)).toEqual({ version: 1, modo: 'track' });
    });

    it('Prompt IA antes de generar muestra la regla actual (editable) y «Parámetros y Modelo»; al generar pasa a las propuestas', () => {
      vi.useFakeTimers();
      create({ analytic: editedAnalytic });
      vi.advanceTimersByTime(400);
      clickTab('Prompt IA');
      expect(component.promptText()).toBe('avísame si se juntan 3 personas en la acera');
      expect(component.workingRuleActive()).toBe(true);
      expect(host().querySelector('app-json-code.tech-detail')).not.toBeNull();
      expect(host().querySelector('#edit-rule-name')).not.toBeNull();

      techToggle().click();
      fixture.detectChanges();
      const editor = host().querySelector('app-json-code.tech-detail textarea.json-code-editor') as HTMLTextAreaElement;
      typeInto(editor, '{"version":1,"modo":"track","nota":"antes de generar"}');
      expect(component.ruleJson()).toEqual({ version: 1, modo: 'track', nota: 'antes de generar' });
      typeInto(editor, '{ "version": ');
      expect(component.canSubmit()).toBe(false);
      typeInto(editor, '{"version":1,"modo":"track"}');
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(component.canSubmit()).toBe(true);

      // Cambiar de pestaña no deja pegado el bloqueo por JSON inválido
      typeInto(editor, '{ "version": ');
      clickTab('JSON');
      expect(component.detailJsonInvalid()).toBe(false);
      clickTab('Prompt IA');

      repo.compile.mockReturnValueOnce(
        okCompile([
          {
            nombre: 'Pelea en acera',
            descripcion: 'd',
            regla: { version: 1, modo: 'escena', evento: 'pelea' },
            tiempo_reactivacion_min: 10,
            supuestos: [],
            modelo: 'dependencias/weights/yolo26m.pt',
            modelo_accion: null,
            origen: { prompt: 'pelea', supuestos: [], coincide_con_regla: true, huella: 'x' }
          }
        ])
      );
      component.promptText.set('pelea en la acera');
      component.compilePrompt();
      fixture.detectChanges();
      expect(component.workingRuleActive()).toBe(false);
      expect(host().querySelectorAll('app-json-code.tech-detail').length).toBe(1);
      expect(host().querySelector('#edit-rule-name')).toBeNull();
      expect(host().querySelector('.proposal-card')).not.toBeNull();
      techToggle().click();
      fixture.detectChanges();
      expect(JSON.parse((host().querySelector('app-json-code.tech-detail textarea.json-code-editor') as HTMLTextAreaElement).value)).toEqual({
        version: 1,
        modo: 'escena',
        evento: 'pelea'
      });
    });

    it('recompilar: aplica la propuesta reemplazando parameters.origen y conservando acciones; su JSON editado es el que se guarda', () => {
      create({ analytic: editedAnalytic });
      clickTab('Prompt IA');
      const newOrigin = { prompt: 'avísame si hay una pelea en la acera', supuestos: ['Acción pelea'], coincide_con_regla: true, huella: 'xyz-99' };
      const propuestaRegla = { version: 1, modo: 'escena', evento: 'pelea' };
      repo.compile.mockReturnValueOnce(
        okCompile([
          {
            nombre: 'Pelea en acera',
            descripcion: 'Detecta pelea con modelo de acción',
            regla: propuestaRegla,
            tiempo_reactivacion_min: 10,
            supuestos: ['Acción pelea'],
            modelo: 'dependencias/weights/yolo26m.pt',
            modelo_accion: 'dependencias/weights/action/generic_stgcn_model.pth',
            origen: newOrigin
          }
        ])
      );
      component.promptText.set('avísame si hay una pelea en la acera');
      component.compilePrompt();
      fixture.detectChanges();
      expect(repo.compile).toHaveBeenCalledWith({ camera_id: 'cam-55', prompt: 'avísame si hay una pelea en la acera' });
      expect(host().querySelector('#rec-name-0')).not.toBeNull();

      techToggle().click();
      fixture.detectChanges();
      const editor = host().querySelector('app-json-code.tech-detail textarea.json-code-editor') as HTMLTextAreaElement;
      typeInto(editor, '{ "version": ');
      expect(component.canSubmit()).toBe(false);
      component.applyProposal(0);
      expect(analyticServiceMock.updateAnalytic).not.toHaveBeenCalled();
      expect(component.selectedDraft()?.submitError).toContain('Corrige el JSON');

      const edited = { ...propuestaRegla, nota: 'editada a mano' };
      typeInto(editor, JSON.stringify(edited));
      expect(component.canSubmit()).toBe(true);
      const updated: SceneRuleUpdatedEvent[] = [];
      component.ruleUpdated.subscribe(ev => updated.push(ev));
      component.submit();
      const put = analyticServiceMock.updateAnalytic.mock.calls[0][1];
      expect(put.parameters.nombre_regla).toBe('Pelea en acera');
      expect(put.parameters.tiempo_reactivacion).toBe(10);
      expect(put.parameters.modelo_accion).toBe('dependencias/weights/action/generic_stgcn_model.pth');
      expect(put.parameters.origen).toEqual(newOrigin);
      expect(put.parameters.regla).toEqual(edited);
      // Las acciones salen del constructor de acciones, con su formato indexado (el mismo que en producción)
      expect(put.acciones).toEqual({
        '0': expect.objectContaining({
          tipo: 'Notificacion SMS-00',
          accion: expect.objectContaining({ numero: '+51999888777', mensaje: 'Alerta en acera' })
        })
      });
      expect(updated[0]).toEqual({ analyticId: 'sr-edit-10', scheduleId: null, ruleOrModelChanged: true, mode: 'recompile' });
    });

    it('recompilar: la aclaración se cierra a la primera tecla y el fallback lleva a JSON («Editar manualmente»)', () => {
      create({ analytic: editedAnalytic });
      clickTab('Prompt IA');
      repo.compile.mockReturnValueOnce(
        of({ estado: 'aclaracion', propuestas: [], pregunta: '¿Qué zona?', motivo: '', intentos: 1, duracion_s: 1, descartadas: [], errores: [] })
      );
      component.promptText.set('avísame si entran por la puerta');
      component.compilePrompt();
      fixture.detectChanges();
      const textarea = host().querySelector('#edit-recompile-prompt') as HTMLTextAreaElement;
      expect(host().querySelector('.app-alert.is-info')).not.toBeNull();
      expect(host().textContent).not.toContain('Reformular');
      textarea.click();
      fixture.detectChanges();
      expect(host().querySelector('.app-alert.is-info')).not.toBeNull();
      typeInto(textarea, 'avísame si entran por la puerta principal');
      expect(host().querySelector('.app-alert')).toBeNull();

      repo.compile.mockReturnValueOnce(of({ estado: 'no_soportado', propuestas: [], pregunta: '', motivo: 'sin modelo', intentos: 1, duracion_s: 1, descartadas: [], errores: [] }));
      component.compilePrompt();
      fixture.detectChanges();
      const fallback = host().querySelector('.app-alert .btn-inline-action') as HTMLButtonElement;
      expect(fallback.textContent?.trim()).toBe('Editar manualmente');
      fallback.click();
      fixture.detectChanges();
      expect(component.activeTab()).toBe('json');
    });

    it('«Respuesta de la IA» (supuestos del origen) vive solo en Prompt IA, siempre visible justo bajo la consulta', () => {
      create({ analytic: editedAnalytic });
      expect(host().querySelector('.ai-response')).toBeNull();
      clickTab('Plantillas');
      expect(host().querySelector('.ai-response')).toBeNull();
      clickTab('Prompt IA');
      const block = host().querySelector('.ai-response') as HTMLElement;
      expect(block.closest('.form-section-card')).toBe(host().querySelector('.prompt-flow-container .form-section-card'));
      expect(Array.from(block.querySelectorAll('.ai-response-list li')).map(li => li.textContent?.trim())).toEqual(['Umbral de 3 personas']);
      expect(block.querySelector('details, summary')).toBeNull();
      const composerGroup = host().querySelector('#edit-recompile-prompt')!.closest('.rule-field-group') as HTMLElement;
      expect(composerGroup.nextElementSibling).toBe(block);
    });

    it('muestra los errores del host y las zonas faltantes de la regla editada', () => {
      sceneRuleService.validationStatus.set({ 'sr-edit-10': { state: 'failed', detail: 'Modelo ausente en host' } });
      sceneRuleService.missingZonesByAnalytic.set({ 'sr-edit-10': ["tipo='puerta'"] });
      create({ analytic: editedAnalytic });
      expect(host().textContent).toContain('Modelo ausente en host');
      expect(host().textContent).toContain("tipo='puerta'");
    });

    it('toggle de Metadatos: crear envía "no" por defecto o "si" al activarlo; editar precarga el valor y lo conserva al recompilar', () => {
      vi.useFakeTimers();

      // 1) Crear desde JSON activando Metadatos = Sí
      create();
      clickTab('JSON');
      component.editableNombre.set('Regla con metadatos');
      component.onRuleJsonInput(JSON.stringify({ version: 1, modo: 'track' }));
      vi.advanceTimersByTime(400);
      fixture.detectChanges();

      const toggleBtns = () => Array.from(host().querySelectorAll('.btn-media-toggle')) as HTMLButtonElement[];
      expect(toggleBtns().map(b => b.textContent?.trim())).toEqual(['Sí', 'No']);
      expect(toggleBtns()[1].classList.contains('active')).toBe(true);
      toggleBtns()[0].click();
      fixture.detectChanges();
      expect(toggleBtns()[0].classList.contains('active')).toBe(true);

      component.submit();
      expect(repo.createSceneRule).toHaveBeenCalledWith(expect.objectContaining({ metadatos: 'si' }));

      // 2) Crear desde Prompt IA activando Metadatos = Sí en la propuesta
      repo.createSceneRule.mockClear();
      clickTab('Prompt IA');
      repo.compile.mockReturnValueOnce(
        okCompile([
          {
            nombre: 'Personas en acera',
            descripcion: 'd',
            regla: { version: 1, modo: 'escena' },
            tiempo_reactivacion_min: 10,
            supuestos: [],
            modelo: 'dependencias/weights/yolo26m.pt'
          }
        ])
      );
      component.promptText.set('avísame si hay personas en la acera');
      component.compilePrompt();
      fixture.detectChanges();
      expect(toggleBtns()[1].classList.contains('active')).toBe(true);
      toggleBtns()[0].click();
      fixture.detectChanges();
      component.submit();
      expect(repo.createSceneRule).toHaveBeenCalledWith(expect.objectContaining({ metadatos: 'si' }));

      // 3) Editar regla con metadatos: 'si' precargado, cambiar a 'no' en PUT y conservar al recompilar
      const withMetadata: Analytic = {
        ...editedAnalytic,
        parameters: { ...editedAnalytic.parameters, metadatos: 'si' }
      };
      create({ analytic: withMetadata });
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(toggleBtns()[0].classList.contains('active')).toBe(true);

      // Cambiar a No y guardar edición manual
      toggleBtns()[1].click();
      fixture.detectChanges();
      component.submit();
      expect(analyticServiceMock.updateAnalytic.mock.calls[0][1].parameters.metadatos).toBe('no');

      // Volver a Sí y recompilar por Prompt IA: la propuesta hereda 'si' y permite cambiarlo antes de aplicar
      toggleBtns()[0].click();
      fixture.detectChanges();
      clickTab('Prompt IA');
      repo.compile.mockReturnValueOnce(
        okCompile([
          {
            nombre: 'Regla recompilada',
            descripcion: 'd',
            regla: { version: 1, modo: 'escena' },
            tiempo_reactivacion_min: 10,
            supuestos: [],
            modelo: 'dependencias/weights/yolo26m.pt'
          }
        ])
      );
      component.promptText.set('recompilar con metadatos');
      component.compilePrompt();
      fixture.detectChanges();
      expect(toggleBtns()[0].classList.contains('active')).toBe(true);
      toggleBtns()[1].click();
      fixture.detectChanges();
      component.submit();
      expect(analyticServiceMock.updateAnalytic.mock.calls[1][1].parameters.metadatos).toBe('no');
    });
  });
});
