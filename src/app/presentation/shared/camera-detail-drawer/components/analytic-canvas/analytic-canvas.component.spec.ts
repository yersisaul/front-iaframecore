import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Component, SimpleChange, ViewChild, signal } from '@angular/core';
import { of } from 'rxjs';
import { AnalyticCanvasComponent, SceneZonesSaveEvent } from './analytic-canvas.component';
import { MediaFileService } from '../../../../../core/services/media-file.service';
import { SceneZoneMap } from '../../../../../core/domain/entities/scene-rule.models';
import { SceneZonesParamsFormComponent } from '../scene-zones-params-form/scene-zones-params-form.component';

describe('AnalyticCanvasComponent - Dirección en líneas (str_direction)', () => {
  let component: AnalyticCanvasComponent;
  let fixture: ComponentFixture<AnalyticCanvasComponent>;

  const mockMediaFileService = {
    getFileUrl: vi.fn((url: string) => of(url || '')),
  };

  beforeEach(async () => {
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      } as any;
    }

    await TestBed.configureTestingModule({
      imports: [AnalyticCanvasComponent],
      providers: [
        { provide: MediaFileService, useValue: mockMediaFileService }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(AnalyticCanvasComponent);
    component = fixture.componentInstance;
    component.geometryType = 'line';
    component.cameraId = 'cam-1';
    await fixture.whenStable();
  });

  it('debe incluir str_direction en cada objeto de lines al emitir geometría en modo line', () => {
    component.strDirection.set('De A a B');
    component.setShapes([
      {
        id: 'line_1',
        points: [
          { x: 100, y: 200 },
          { x: 400, y: 200 }
        ],
        isClosed: true
      }
    ]);

    let emittedPayload: any = null;
    component.geometryChanged.subscribe((payload) => {
      emittedPayload = payload;
    });

    component.emitGeometry(true);

    expect(emittedPayload).not.toBeNull();
    expect(emittedPayload.lines).toHaveLength(1);
    expect(emittedPayload.lines[0].str_direction).toBe('De A a B');
  });

  it('debe re-emitir str_direction actualizado en ngOnChanges sin marcar hasUserModified como true', () => {
    component.setShapes([
      {
        id: 'line_1',
        points: [
          { x: 100, y: 200 },
          { x: 400, y: 200 }
        ],
        isClosed: true
      }
    ]);
    component.hasUserModifiedGeometry.set(false);

    let emittedPayload: any = null;
    component.geometryChanged.subscribe((payload) => {
      emittedPayload = payload;
    });

    component.strDirection.set('De B a A');
    component.ngOnChanges({
      strDirection: new SimpleChange('De A a B', 'De B a A', false)
    });

    expect(emittedPayload).not.toBeNull();
    expect(emittedPayload.lines).toHaveLength(1);
    expect(emittedPayload.lines[0].str_direction).toBe('De B a A');
    expect(emittedPayload.hasUserModified).toBe(false);
  });
});

describe('AnalyticCanvasComponent - Insignias interactivas A y B', () => {
  let component: AnalyticCanvasComponent;
  let fixture: ComponentFixture<AnalyticCanvasComponent>;

  const mockMediaFileService = {
    getFileUrl: vi.fn((url: string) => of(url || '')),
  };

  const closedLineShape = {
    id: 'line_1',
    points: [
      { x: 200, y: 300 },
      { x: 600, y: 300 }
    ],
    isClosed: true
  };

  beforeEach(async () => {
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      } as any;
    }

    await TestBed.configureTestingModule({
      imports: [AnalyticCanvasComponent],
      providers: [
        { provide: MediaFileService, useValue: mockMediaFileService }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(AnalyticCanvasComponent);
    component = fixture.componentInstance;
    component.geometryType = 'line';
    component.currentGeometryType.set('line');
    component.cameraId = 'cam-1';
    component.imageUrlSignal.set('data:image/png;base64,test');
    component.setShapes([{ ...closedLineShape, points: closedLineShape.points.map(p => ({ ...p })) }]);
    component.hasUserModifiedGeometry.set(false);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  const createMouseEvent = () => ({
    stopPropagation: vi.fn(),
    preventDefault: vi.fn(),
  } as unknown as MouseEvent);

  it('desde Bidireccional: clic en A cambia a De A a B, desactiva A, mantiene B activo y conserva hasUserModified = false', () => {
    const emittedDirections: string[] = [];
    let lastGeoPayload: any = null;
    component.strDirection.subscribe(dir => emittedDirections.push(dir));
    component.geometryChanged.subscribe(geo => { lastGeoPayload = geo; });

    component.strDirection.set('Bidireccional');
    component.onDirectionBadgeClick('A', createMouseEvent());

    expect(component.strDirection()).toBe('De A a B');
    expect(component.isDirectionSideActive('A')).toBe(false);
    expect(component.isDirectionSideActive('B')).toBe(true);
    expect(emittedDirections).toEqual(['De A a B']);
    expect(lastGeoPayload.lines[0].str_direction).toBe('De A a B');
    expect(lastGeoPayload.hasUserModified).toBe(false);
  });

  it('desde Bidireccional: clic en B cambia a De B a A, desactiva B y mantiene A activo', () => {
    const emittedDirections: string[] = [];
    component.strDirection.subscribe(dir => emittedDirections.push(dir));

    component.strDirection.set('Bidireccional');
    component.onDirectionBadgeClick('B', createMouseEvent());

    expect(component.strDirection()).toBe('De B a A');
    expect(component.isDirectionSideActive('A')).toBe(true);
    expect(component.isDirectionSideActive('B')).toBe(false);
    expect(emittedDirections).toEqual(['De B a A']);
  });

  it('desde De A a B: clic en A (gris) vuelve a Bidireccional y clic en B (activo) invierte a De B a A', () => {
    component.strDirection.set('De A a B');
    component.onDirectionBadgeClick('A', createMouseEvent());
    expect(component.strDirection()).toBe('Bidireccional');
    expect(component.isDirectionSideActive('A')).toBe(true);
    expect(component.isDirectionSideActive('B')).toBe(true);

    component.strDirection.set('De A a B');
    component.onDirectionBadgeClick('B', createMouseEvent());
    expect(component.strDirection()).toBe('De B a A');
    expect(component.isDirectionSideActive('A')).toBe(true);
    expect(component.isDirectionSideActive('B')).toBe(false);
  });

  it('desde De B a A: clic en B (gris) vuelve a Bidireccional y clic en A (activo) invierte a De A a B', () => {
    component.strDirection.set('De B a A');
    component.onDirectionBadgeClick('B', createMouseEvent());
    expect(component.strDirection()).toBe('Bidireccional');
    expect(component.isDirectionSideActive('A')).toBe(true);
    expect(component.isDirectionSideActive('B')).toBe(true);

    component.strDirection.set('De B a A');
    component.onDirectionBadgeClick('A', createMouseEvent());
    expect(component.strDirection()).toBe('De A a B');
    expect(component.isDirectionSideActive('A')).toBe(false);
    expect(component.isDirectionSideActive('B')).toBe(true);
  });

  it('detiene la propagación en mousedown y click, e ignora clics mientras hay una forma abierta', () => {
    const downEvent = createMouseEvent();
    component.onDirectionBadgeMouseDown(downEvent);
    expect(downEvent.stopPropagation).toHaveBeenCalledTimes(1);
    expect(downEvent.preventDefault).toHaveBeenCalledTimes(1);

    const emittedDirections: string[] = [];
    component.strDirection.subscribe(dir => emittedDirections.push(dir));

    // Forma abierta en trazado
    component.setShapes([{ id: 'open_1', points: [{ x: 100, y: 100 }], isClosed: false }]);
    const openClick = createMouseEvent();
    component.onDirectionBadgeClick('B', openClick);
    expect(openClick.stopPropagation).toHaveBeenCalledTimes(1);
    expect(openClick.preventDefault).toHaveBeenCalledTimes(1);
    expect(component.strDirection()).toBe('Bidireccional');
    expect(emittedDirections).toHaveLength(0);
  });

  it('actualiza clases .is-active / .is-inactive y la flecha direccional en el DOM SVG al hacer clic en A y B', () => {
    const svg = fixture.nativeElement as HTMLElement;
    const getBadges = () => Array.from(svg.querySelectorAll('g.svg-direction-badge'));

    // Estado inicial Bidireccional
    let badges = getBadges();
    expect(badges).toHaveLength(2);
    expect(badges[0].classList.contains('is-active')).toBe(true);
    expect(badges[1].classList.contains('is-active')).toBe(true);
    expect(svg.querySelector('line[marker-start="url(#arrow-head-double-start)"]')).not.toBeNull();
    expect(svg.querySelector('line.svg-direction-arrow-flow')).toBeNull();

    // Clic en insignia A -> De A a B (A gris, B ámbar con punta de flecha única y flujo animado)
    badges[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    fixture.detectChanges();

    badges = getBadges();
    expect(component.strDirection()).toBe('De A a B');
    expect(badges[0].classList.contains('is-inactive')).toBe(true);
    expect(badges[0].classList.contains('is-active')).toBe(false);
    expect(badges[1].classList.contains('is-active')).toBe(true);
    const arrowAB = svg.querySelector('line.svg-direction-arrow-flow[marker-end="url(#arrow-head-single)"]');
    expect(arrowAB).not.toBeNull();

    // Clic en insignia B -> De B a A (B gris, A ámbar recibiendo la punta)
    badges[1].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    fixture.detectChanges();

    badges = getBadges();
    expect(component.strDirection()).toBe('De B a A');
    expect(badges[0].classList.contains('is-active')).toBe(true);
    expect(badges[1].classList.contains('is-inactive')).toBe(true);
    const arrowBA = svg.querySelector('line.svg-direction-arrow-flow[marker-end="url(#arrow-head-single)"]');
    expect(arrowBA).not.toBeNull();
  });
});

/**
 * Caracterización de la analítica tradicional: fija lo que hoy hace el lienzo (coordenadas en píxeles reales de
 * la imagen, 1920×1080 por defecto, sobre un contenedor de 800×450) para que la fusión con el lienzo de zonas no
 * lo cambie. Las interacciones se disparan como eventos del DOM, sin depender de nombres internos de manejadores.
 */
describe('AnalyticCanvasComponent - caracterización de la analítica tradicional', () => {
  let fixture: ComponentFixture<AnalyticCanvasComponent>;
  let component: AnalyticCanvasComponent;
  let host: HTMLElement;
  let wrapper: HTMLElement;
  let emitted: any[];

  const IMAGE = 'data:image/png;base64,test';
  const RECT = { left: 0, top: 0, right: 800, bottom: 450, width: 800, height: 450, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  const SQUARE = [{ x: 240, y: 240 }, { x: 720, y: 240 }, { x: 720, y: 720 }, { x: 240, y: 720 }];

  const mouse = (type: string, x: number, y: number, init: MouseEventInit = {}) =>
    new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, ...init });
  const press = (el: Element, x: number, y: number, init: MouseEventInit = {}) => {
    el.dispatchEvent(mouse('mousedown', x, y, { button: 0, ...init }));
    fixture.detectChanges();
  };
  /** Clic simple en el lienzo (sin botón mantenido: no inicia arrastre). */
  const click = (x: number, y: number) => press(wrapper, x, y);
  const move = (x: number, y: number) => {
    wrapper.dispatchEvent(mouse('mousemove', x, y));
    fixture.detectChanges();
  };
  const release = () => {
    window.dispatchEvent(mouse('mouseup', 0, 0));
    vi.advanceTimersByTime(150);
    fixture.detectChanges();
  };
  const key = (k: string, init: KeyboardEventInit = {}) => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
    fixture.detectChanges();
  };
  const last = () => emitted[emitted.length - 1];
  const points = (i = 0) => component.shapes()[i]?.points.map(p => ({ x: p.x, y: p.y }));
  const vertices = () => Array.from(host.querySelectorAll('g.svg-control-point'));
  const helpBar = () => host.querySelector('.canvas-quick-help-bar')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

  async function setup(inputs: Record<string, unknown> = {}, withImage = true): Promise<void> {
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      } as any;
    }
    await TestBed.configureTestingModule({
      imports: [AnalyticCanvasComponent],
      providers: [{ provide: MediaFileService, useValue: { getFileUrl: vi.fn((url: string) => of(url || '')) } }]
    }).compileComponents();

    fixture = TestBed.createComponent(AnalyticCanvasComponent);
    component = fixture.componentInstance;
    host = fixture.nativeElement;
    for (const [name, value] of Object.entries({ cameraId: 'cam-1', ...inputs })) {
      fixture.componentRef.setInput(name, value);
    }
    if (withImage) fixture.componentRef.setInput('imageUrl', IMAGE);
    fixture.detectChanges();

    wrapper = host.querySelector('.canvas-wrapper') as HTMLElement;
    vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue(RECT);
    component.containerWidth.set(800);
    component.containerHeight.set(450);
    emitted = [];
    component.geometryChanged.subscribe(payload => emitted.push(payload));
    vi.useFakeTimers();
    fixture.detectChanges();
  }

  const setShapes = (...shapes: { x: number; y: number }[][]) => {
    component.setShapes(shapes.map((pts, i) => ({ id: `s${i}`, points: pts.map(p => ({ ...p })), isClosed: true })));
    fixture.detectChanges();
  };

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('polígono: cada clic añade un punto en píxeles reales y el clic junto al primero lo cierra; emite original_area y outer_area', async () => {
    await setup({ geometryType: 'polygon' });

    click(100, 100);
    click(300, 100);
    click(300, 300);
    expect(points()).toEqual([{ x: 240, y: 240 }, { x: 720, y: 240 }, { x: 720, y: 720 }]);
    expect(component.shapes()[0].isClosed).toBe(false);
    expect(component.statusLabel()).toBe('Trazando (3 pts) · Clic en 1er punto para cerrar');
    expect(helpBar()).toContain('Trazando (3 pts)');

    click(103, 102);
    expect(component.shapes()[0].isClosed).toBe(true);
    expect(points()).toHaveLength(3);
    expect(component.statusLabel()).toBe('Polígono · 1/10 (3 pts)');
    expect(last()).toEqual({
      canvas_resolution: { width: 1920, height: 1080 },
      polygons: [{
        label: 'Polygon0',
        original_area: [{ x: 240, y: 240 }, { x: 720, y: 240 }, { x: 720, y: 720 }],
        outer_area: [{ x: 176, y: 208 }, { x: 752, y: 208 }, { x: 752, y: 784 }]
      }],
      lines: [],
      hasUserModified: true
    });
  });

  it('línea: dos clics la cierran; emite extremos, puntos de dirección, franja de análisis y sentido; doble clic en un extremo la borra', async () => {
    await setup({ geometryType: 'line', zoneWidth: 40 });

    click(100, 225);
    click(500, 225);
    expect(component.shapes()[0].isClosed).toBe(true);
    expect(last().polygons).toEqual([]);
    expect(last().lines).toEqual([{
      camera_id: 'cam-1',
      label: 'Linea0',
      str_direction: 'Bidireccional',
      extreme_points: [{ x: 240, y: 540 }, { x: 1200, y: 540 }],
      direction_points: [{ x: 720, y: 555 }, { x: 720, y: 525 }],
      analysis_zone: [{ x: 240, y: 520 }, { x: 240, y: 560 }, { x: 1200, y: 560 }, { x: 1200, y: 520 }]
    }]);
    expect(host.querySelectorAll('g.svg-direction-badge')).toHaveLength(2);
    expect(helpBar()).toContain('Cambiar sentido (Bidireccional)');

    vertices()[1].dispatchEvent(mouse('dblclick', 500, 225));
    fixture.detectChanges();
    expect(component.shapes()).toEqual([]);
  });

  it('cuadrilátero de velocidad: el preset A-B-C-D, distancias en metros por arista y world_points_to_speed; 4 clics lo cierran', async () => {
    await setup({ geometryType: 'speed_quad', speedDistAB: 14, speedDistBC: 60 });

    component.generateDefaultSpeedQuad();
    fixture.detectChanges();
    expect(points()).toEqual([{ x: 538, y: 302 }, { x: 1383, y: 302 }, { x: 1383, y: 777 }, { x: 538, y: 777 }]);
    expect(last().polygons[0].world_points_to_speed).toEqual([{ x: 0, y: 0 }, { x: 14, y: 0 }, { x: 14, y: 60 }, { x: 0, y: 60 }]);
    expect(Array.from(host.querySelectorAll('.canvas-edge-badge')).map(b => b.textContent?.trim())).toEqual(['14 m', '60 m', '14 m', '60 m']);
    expect(Array.from(host.querySelectorAll('text.svg-point-text')).map(t => t.textContent?.trim())).toEqual(['A', 'B', 'C', 'D']);

    component.deleteZone(0);
    click(100, 100);
    click(300, 100);
    click(300, 300);
    expect(component.shapes()[0].isClosed).toBe(false);
    click(100, 300);
    expect(component.shapes()[0].isClosed).toBe(true);
    expect(points()).toHaveLength(4);
  });

  it('respeta maxShapes: no inicia otra área al llegar al límite y recorta las sobrantes si el límite baja', async () => {
    await setup({ geometryType: 'polygon', maxShapes: 1 });
    click(100, 100);
    click(300, 100);
    click(300, 300);
    click(101, 101);
    click(500, 400);
    expect(component.shapes()).toHaveLength(1);
    expect(component.statusLabel()).toBe('Polígono · 1/1 (3 pts)');

    fixture.componentRef.setInput('maxShapes', 3);
    setShapes(SQUARE, SQUARE);
    fixture.componentRef.setInput('maxShapes', 1);
    fixture.detectChanges();
    expect(component.shapes()).toHaveLength(1);
    expect(last().polygons).toHaveLength(1);
    expect(last().hasUserModified).toBe(true);
  });

  it('deshacer/rehacer por teclado y botones, y borrar una figura se puede deshacer', async () => {
    await setup({ geometryType: 'polygon' });
    click(100, 100);
    click(300, 100);
    click(300, 300);
    click(101, 101);

    key('z', { ctrlKey: true });
    expect(component.shapes()[0].isClosed).toBe(false);
    expect(points()).toHaveLength(3);
    key('y', { ctrlKey: true });
    expect(component.shapes()[0].isClosed).toBe(true);
    expect(component.canUndo()).toBe(true);

    component.deleteZone(0);
    expect(component.shapes()).toEqual([]);
    component.undo();
    expect(component.shapes()).toHaveLength(1);
    component.redo();
    expect(component.shapes()).toEqual([]);
  });

  /** Selecciona el área pulsándola sin moverla (en el motor único los vértices solo se ven con la figura seleccionada). */
  const selectSquare = () => {
    press(host.querySelector('polygon.svg-polygon-fill')!, 200, 200);
    release();
  };

  it('arrastrar un vértice lo mueve con tooltip en px; el área se arrastra rígida hasta el borde; Esc deselecciona y Supr borra', async () => {
    await setup({ geometryType: 'polygon' });
    setShapes(SQUARE);
    selectSquare();
    expect(vertices()).toHaveLength(4);

    press(vertices()[1], 300, 100);
    const emittedBeforeDrag = emitted.length;
    move(350, 150);
    expect(points()[1]).toEqual({ x: 840, y: 360 });
    expect(host.querySelector('.canvas-drag-coord-tooltip')?.textContent?.replace(/\s+/g, '')).toBe('X:840px·Y:360px');
    // La geometría se emite al soltar, no en cada movimiento del arrastre
    expect(emitted.length).toBe(emittedBeforeDrag);
    release();
    expect(emitted.length).toBe(emittedBeforeDrag + 1);
    // Deshacer solo registra cambios reales: pulsar el área sin moverla no cuenta
    expect(component.undoStack()).toHaveLength(1);
    expect(last().hasUserModified).toBe(true);
    // Sin arrastre en curso el lienzo no sigue el ratón fuera de él
    window.dispatchEvent(mouse('mousemove', 100, 100, { buttons: 1 }));
    expect(points()[1]).toEqual({ x: 840, y: 360 });

    press(host.querySelector('polygon.svg-polygon-fill')!, 200, 200);
    move(790, 200);
    // Se detiene cuando el punto más a la derecha toca el borde: la forma no se deforma
    expect(points()).toEqual([{ x: 1320, y: 240 }, { x: 1920, y: 360 }, { x: 1800, y: 720 }, { x: 1320, y: 720 }]);
    release();
    expect(host.querySelector('polygon.svg-polygon-fill')?.classList.contains('selected')).toBe(true);
    expect(helpBar()).toContain('Eliminar área');

    key('Escape');
    expect(host.querySelector('polygon.svg-polygon-fill')?.classList.contains('selected')).toBe(false);
    key('Delete');
    expect(component.shapes()).toHaveLength(1);

    press(host.querySelector('polygon.svg-polygon-fill')!, 650, 200);
    release();
    key('Delete');
    expect(component.shapes()).toEqual([]);
  });

  it('el punto (+) aparece cerca de una arista del área seleccionada y al pulsarlo inserta un vértice que se arrastra', async () => {
    await setup({ geometryType: 'polygon' });
    setShapes(SQUARE);

    move(200, 103);
    expect(host.querySelector('g.svg-edge-split-point')).toBeNull();

    selectSquare();
    move(200, 103);
    expect(host.querySelector('g.svg-edge-split-point')).not.toBeNull();
    press(wrapper, 200, 103, { buttons: 1 });
    expect(points()).toHaveLength(5);
    expect(points()[1]).toEqual({ x: 480, y: 240 });
    move(200, 60);
    expect(points()[1]).toEqual({ x: 480, y: 144 });
    release();
    expect(points()[1]).toEqual({ x: 480, y: 144 });
  });

  it('doble clic en un vértice lo borra; con el mínimo de 3 puntos borra el área completa', async () => {
    await setup({ geometryType: 'polygon' });
    setShapes(SQUARE);
    selectSquare();

    vertices()[0].dispatchEvent(mouse('dblclick', 100, 100));
    fixture.detectChanges();
    expect(points()).toEqual([{ x: 720, y: 240 }, { x: 720, y: 720 }, { x: 240, y: 720 }]);

    vertices()[0].dispatchEvent(mouse('dblclick', 300, 100));
    fixture.detectChanges();
    expect(component.shapes()).toEqual([]);
  });

  it('arrastrar el último punto junto al primero lo imanta y al soltar cierra el polígono sin duplicar el punto', async () => {
    await setup({ geometryType: 'polygon' });
    click(100, 100);
    click(300, 100);
    click(300, 300);
    press(wrapper, 150, 250, { buttons: 1 });
    expect(points()).toHaveLength(4);

    move(104, 103);
    expect(points()[3]).toEqual({ x: 240, y: 240 });
    expect(host.querySelector('circle.svg-magnet-ring')).not.toBeNull();
    release();
    expect(component.shapes()[0].isClosed).toBe(true);
    expect(points()).toEqual([{ x: 240, y: 240 }, { x: 720, y: 240 }, { x: 720, y: 720 }]);
  });

  it('doble clic en el lienzo cierra el polígono en trazado y Esc cancela el trazo', async () => {
    await setup({ geometryType: 'polygon' });
    click(100, 100);
    click(300, 100);
    click(300, 300);
    wrapper.dispatchEvent(mouse('dblclick', 300, 300));
    fixture.detectChanges();
    expect(component.shapes()[0].isClosed).toBe(true);
    expect(points()).toHaveLength(3);

    click(500, 100);
    click(700, 100);
    expect(component.shapes()).toHaveLength(2);
    key('Escape');
    expect(component.shapes()).toHaveLength(1);
  });

  it('el clic derecho quita el último punto del trazo; en un área abre el menú contextual que la borra', async () => {
    await setup({ geometryType: 'polygon' });
    click(100, 100);
    click(300, 100);
    press(wrapper, 200, 200, { button: 2 });
    expect(points()).toHaveLength(1);
    press(wrapper, 200, 200, { button: 2 });
    expect(component.shapes()).toEqual([]);

    setShapes(SQUARE);
    host.querySelector('polygon.svg-polygon-fill')!.dispatchEvent(mouse('contextmenu', 200, 200, { button: 2 }));
    fixture.detectChanges();
    const menu = host.querySelector('.canvas-context-menu') as HTMLElement;
    expect(menu.textContent).toContain('Borrar esta área');
    (menu.querySelector('.btn-context-item') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.shapes()).toEqual([]);
  });

  it('Supr y Ctrl+Z escritos en un campo del formulario no tocan el lienzo', async () => {
    await setup({ geometryType: 'polygon' });
    setShapes(SQUARE);
    selectSquare();
    const input = document.createElement('input');
    document.body.appendChild(input);
    try {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
      fixture.detectChanges();
      expect(component.shapes()).toHaveLength(1);
      expect(host.querySelector('polygon.svg-polygon-fill')?.classList.contains('selected')).toBe(true);
    } finally {
      input.remove();
    }
  });

  it('sin captura (bloqueo desactivado por ahora) se traza sobre la rejilla con la resolución por defecto', async () => {
    await setup({ geometryType: 'polygon' }, false);
    expect(component.isCanvasLocked()).toBe(false);
    expect(host.querySelector('.zones-empty-grid-bg')?.textContent).toContain('Puedes trazar áreas directamente sobre la rejilla');
    click(100, 100);
    click(300, 100);
    click(300, 300);
    click(101, 101);
    expect(component.shapes()[0].isClosed).toBe(true);
    expect(last().canvas_resolution).toEqual({ width: 1920, height: 1080 });
    expect(last().polygons[0].original_area).toEqual([{ x: 240, y: 240 }, { x: 720, y: 240 }, { x: 720, y: 720 }]);
  });

  // Bloqueo sin captura: desactivado temporalmente (ANALYTIC_LOCK_WITHOUT_CAPTURE = false). Al reactivarlo, quitar el skip.
  it.skip('sin captura el lienzo queda bloqueado: no traza, no deshace y lo indica en la barra y el estado', async () => {
    await setup({ geometryType: 'polygon' }, false);
    click(100, 100);
    expect(component.shapes()).toEqual([]);
    expect(component.isCanvasLocked()).toBe(true);
    expect(component.canUndo()).toBe(false);
    expect(component.statusLabel()).toBe('Solo lectura · Sin captura');
    expect(helpBar()).toContain('Trazado deshabilitado');
  });

  it('la ida y vuelta píxeles → 0..1 → píxeles es exacta en 720p, 1080p y 4K', async () => {
    await setup({ geometryType: 'polygon' });
    for (const [w, h] of [[1280, 720], [1920, 1080], [3840, 2160]]) {
      component.onImageLoad({ target: { naturalWidth: w, naturalHeight: h } } as unknown as Event);
      const area = [{ x: 1, y: 1 }, { x: w - 1, y: 3 }, { x: 777, y: h - 2 }, { x: w / 2 + 13, y: h / 2 + 7 }];
      fixture.componentRef.setInput('initialData', { canvas_resolution: { width: w, height: h }, polygons: [{ original_area: area }] });
      fixture.detectChanges();
      expect(last().canvas_resolution).toEqual({ width: w, height: h });
      expect(last().polygons[0].original_area).toEqual(area);
    }
  });

  it('carga initialData normalizado 0..1 o en píxeles de otra resolución al conocer la resolución real de la imagen', async () => {
    await setup({ geometryType: 'polygon' });
    fixture.componentRef.setInput('initialData', {
      polygons: [{ original_area: [{ x: 0.25, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.75 }] }]
    });
    fixture.detectChanges();
    expect(component.shapes()).toEqual([]);

    component.onImageLoad({ target: { naturalWidth: 1280, naturalHeight: 720 } } as unknown as Event);
    expect(points()).toEqual([{ x: 320, y: 360 }, { x: 640, y: 360 }, { x: 640, y: 540 }]);
    expect(component.shapes()[0].isClosed).toBe(true);
    expect(last().canvas_resolution).toEqual({ width: 1280, height: 720 });
    expect(last().hasUserModified).toBe(false);

    fixture.componentRef.setInput('initialData', {
      canvas_resolution: { width: 1920, height: 1080 },
      polygons: [{ original_area: [{ x: 960, y: 540 }, { x: 1920, y: 1080 }, { x: 0, y: 1080 }] }]
    });
    fixture.detectChanges();
    expect(points()).toEqual([{ x: 640, y: 360 }, { x: 1280, y: 720 }, { x: 0, y: 720 }]);
  });

  it('sin imagen carga de inmediato las líneas guardadas como pares [x, y]', async () => {
    await setup({ geometryType: 'line' }, false);
    fixture.componentRef.setInput('initialData', { lines: [{ extreme_points: [[100, 200], [300, 200]] }] });
    fixture.detectChanges();
    expect(points()).toEqual([{ x: 100, y: 200 }, { x: 300, y: 200 }]);
    expect(component.shapes()[0].isClosed).toBe(true);
  });

  it('cambiar a un tipo de geometría incompatible reinicia el lienzo; a uno compatible lo conserva', async () => {
    await setup({ geometryType: 'polygon' });
    setShapes(SQUARE);
    fixture.componentRef.setInput('geometryType', 'speed_quad');
    fixture.detectChanges();
    expect(component.shapes()).toHaveLength(1);

    fixture.componentRef.setInput('geometryType', 'line');
    fixture.detectChanges();
    expect(component.shapes()).toEqual([]);
    expect(last()).toEqual({ canvas_resolution: { width: 1920, height: 1080 }, polygons: [], lines: [], hasUserModified: true });
  });
});

/** Editor de zonas como lo monta el drawer: el lienzo y, al lado, su formulario de zonas. */
@Component({
  standalone: true,
  imports: [AnalyticCanvasComponent, SceneZonesParamsFormComponent],
  template: `
    <app-analytic-canvas #zonesCanvas mode="edit-zones" [zoneTypes]="zoneTypes()" [limits]="limits()"
      [validationErrorsByZone]="validationErrors()"></app-analytic-canvas>
    <app-scene-zones-params-form [canvas]="zonesCanvas"></app-scene-zones-params-form>
  `
})
class ZonesEditorHostComponent {
  @ViewChild(AnalyticCanvasComponent, { static: true }) canvas!: AnalyticCanvasComponent;
  readonly zoneTypes = signal<Record<string, string>>({});
  readonly limits = signal<{ max_zonas?: number; max_puntos_zona?: number } | null>(null);
  readonly validationErrors = signal<Record<number, string[]>>({});
}

describe('AnalyticCanvasComponent - editor de zonas (modo edit-zones)', () => {
  let fixture: ComponentFixture<ZonesEditorHostComponent>;
  let component: AnalyticCanvasComponent;

  const mockMediaFileService = {
    getFileUrl: vi.fn((url: string) => of(url))
  };

  beforeEach(async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [ZonesEditorHostComponent],
      providers: [{ provide: MediaFileService, useValue: mockMediaFileService }]
    }).compileComponents();

    fixture = TestBed.createComponent(ZonesEditorHostComponent);
    component = fixture.componentInstance.canvas;
    fixture.componentInstance.zoneTypes.set({
      acera: 'Acera o vereda peatonal',
      calzada: 'Calzada vehicular',
      puerta: 'Puerta de acceso'
    });
    component.containerWidth.set(1000);
    component.containerHeight.set(500);
    fixture.detectChanges();
  });

  function stubCanvasRect(): void {
    const wrapper = component.canvasContainer!.nativeElement;
    vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 1000,
      height: 500,
      right: 1000,
      bottom: 500,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });
  }

  /** Movimiento del ratón durante un arrastre (el lienzo lo sigue en window hasta soltar). */
  function dragMove(x: number, y: number): void {
    stubCanvasRect();
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, buttons: 1 }));
  }

  function releaseDrag(): void {
    window.dispatchEvent(new MouseEvent('mouseup'));
  }

  function mockCanvasEvent(
    svgX: number,
    svgY: number,
    options: { button?: number; buttons?: number; shiftKey?: boolean; ctrlKey?: boolean } = {}
  ): MouseEvent {
    stubCanvasRect();
    return {
      button: options.button ?? 0,
      buttons: options.buttons,
      shiftKey: options.shiftKey ?? false,
      ctrlKey: options.ctrlKey ?? false,
      clientX: svgX,
      clientY: svgY,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn()
    } as unknown as MouseEvent;
  }

  const twoZonesMap: SceneZoneMap = {
    version: 1,
    catalogo: 1,
    zonas: [
      {
        nombre: 'Acera norte',
        tipo: 'acera',
        puntos: [
          { x: 0.1, y: 0.1 },
          { x: 0.4, y: 0.1 },
          { x: 0.4, y: 0.5 }
        ]
      },
      {
        nombre: 'Puerta principal',
        tipo: 'puerta',
        puntos: [
          { x: 0.5, y: 0.1 },
          { x: 0.8, y: 0.1 },
          { x: 0.8, y: 0.5 }
        ]
      }
    ]
  };

  function loadMap(map: SceneZoneMap, errors: Record<number, string[]> = {}): void {
    component.sceneZones = map;
    fixture.componentInstance.validationErrors.set(errors);
    component.ngOnChanges({ sceneZones: new SimpleChange(null, map, true) });
    fixture.detectChanges();
  }

  it('recalcula los tipos de zona y el límite cuando el catálogo llega después de abrir el editor', () => {
    expect(component.maxZonesLimit()).toBe(64);
    fixture.componentInstance.zoneTypes.set({ muelle: 'Muelle de carga' });
    fixture.componentInstance.limits.set({ max_zonas: 2, max_puntos_zona: 5 });
    fixture.detectChanges();
    expect(component.zoneTypeEntries().map(e => e.key)).toEqual(['muelle']);
    expect(component.maxZonesLimit()).toBe(2);
    expect(component.maxPointsPerZoneLimit()).toBe(5);
  });

  it('should persist drawn polygons strictly in normalized 0..1 coordinates with empty default name (no Zona N)', () => {
    component.onCanvasMouseDown(mockCanvasEvent(100, 100));
    component.onCanvasMouseDown(mockCanvasEvent(500, 100));
    component.onCanvasMouseDown(mockCanvasEvent(500, 400));
    // Clic cerca del 1er punto para cerrar con atracción magnética
    component.onCanvasMouseDown(mockCanvasEvent(104, 102));

    expect(component.zones().length).toBe(1);
    const closed = component.zones()[0];
    expect(closed.isClosed).toBe(true);
    expect(closed.nombre).toBe('');
    expect(closed.puntos).toEqual([
      { x: 0.1, y: 0.2 },
      { x: 0.5, y: 0.2 },
      { x: 0.5, y: 0.8 }
    ]);

    for (const pt of closed.puntos) {
      expect(pt.x).toBeGreaterThanOrEqual(0);
      expect(pt.x).toBeLessThanOrEqual(1);
      expect(pt.y).toBeGreaterThanOrEqual(0);
      expect(pt.y).toBeLessThanOrEqual(1);
    }

    component.onZoneNameChange(0, 'Acera norte');
    const built = component.buildSceneZoneMap();
    expect(built).toEqual({
      version: 1,
      catalogo: 1,
      zonas: [
        {
          nombre: 'Acera norte',
          tipo: 'acera',
          puntos: [
            { x: 0.1, y: 0.2 },
            { x: 0.5, y: 0.2 },
            { x: 0.5, y: 0.8 }
          ]
        }
      ]
    });
  });

  it('should render clean zone panel cards with Tipo de zona label, no calibration banner, and zone-relative selection glow', async () => {
    loadMap({
      version: 1,
      catalogo: 1,
      zonas: [
        {
          ...twoZonesMap.zonas[0],
          tipo: 'calzada'
        }
      ]
    });
    await fixture.whenStable();
    fixture.detectChanges();

    const hostEl: HTMLElement = fixture.nativeElement;
    expect(hostEl.querySelector('.btn-new-zone')).toBeNull();
    expect(hostEl.querySelector('.btn-delete-zone')).toBeNull();
    expect(hostEl.querySelector('.zone-index-lbl')).toBeNull();
    expect(hostEl.querySelector('.calibration-advice-box')).toBeNull();
    expect(hostEl.textContent).not.toContain('3 pts');
    expect(hostEl.textContent).not.toContain('Nombre único');
    expect(hostEl.textContent).toContain('Tipo de zona (catálogo)');

    const nameRow = hostEl.querySelector('.zone-card-name-row') as HTMLElement;
    expect(nameRow).not.toBeNull();
    expect(nameRow.querySelector('.zone-type-dot')).not.toBeNull();
    expect(nameRow.querySelector('.zone-name-input-wrap > input.zone-name-inline-input')).not.toBeNull();
    expect(nameRow.querySelector('.metric-input-unit')).toBeNull();
    const inlineInput = nameRow.querySelector('input.zone-name-inline-input') as HTMLInputElement;
    expect(inlineInput).not.toBeNull();
    expect(inlineInput.value).toBe('Acera norte');

    // Al seleccionar, el polígono conserva su propio color (calzada -> #f59e0b) sin reemplazarlo por celeste
    component.selectZone(0);
    fixture.detectChanges();

    const polygon = hostEl.querySelector('polygon.svg-polygon-fill.selected') as SVGPolygonElement;
    expect(polygon).not.toBeNull();
    expect(polygon.getAttribute('stroke')).toBe('#f59e0b');
    expect(polygon.getAttribute('fill')).toBe('#f59e0b40');
    expect(polygon.style.getPropertyValue('--zone-color')).toBe('#f59e0b');
  });

  it('should delete a zone via right-click context menu on the canvas', () => {
    loadMap(twoZonesMap);

    component.onZoneContextMenu(0, mockCanvasEvent(250, 120, { button: 2 }));
    fixture.detectChanges();

    const menuEl = fixture.nativeElement.querySelector('.canvas-context-menu') as HTMLElement;
    expect(menuEl).not.toBeNull();
    expect(menuEl.textContent).toContain('Borrar esta zona');

    const deleteBtn = menuEl.querySelector('.btn-context-item') as HTMLButtonElement;
    deleteBtn.click();
    fixture.detectChanges();

    expect(component.zones().length).toBe(1);
    expect(component.zones()[0].nombre).toBe('Puerta principal');
    expect(fixture.nativeElement.querySelector('.canvas-context-menu')).toBeNull();
  });

  it('should support Shift+Click multi-selection, Delete shortcut deletion with Undo/Redo, and ignore Delete inside input', () => {
    loadMap(twoZonesMap);

    component.startDragZoneBody(0, mockCanvasEvent(250, 120));
    releaseDrag();
    component.startDragZoneBody(1, mockCanvasEvent(650, 120, { shiftKey: true }));
    releaseDrag();
    fixture.detectChanges();

    expect(component.selectedZoneIndexes()).toEqual(new Set([0, 1]));

    // Tecla Delete enfocada en un input NO borra zonas
    const inputEl = fixture.nativeElement.querySelector('.zone-name-inline-input') as HTMLInputElement;
    const inputKeyEvent = {
      key: 'Delete',
      target: inputEl,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      stopImmediatePropagation: vi.fn()
    } as unknown as KeyboardEvent;
    component.onWindowKeyDown(inputKeyEvent);
    expect(component.zones().length).toBe(2);

    // Tecla Delete fuera de input borra las zonas seleccionadas
    const canvasKeyEvent = {
      key: 'Delete',
      target: document.body,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      stopImmediatePropagation: vi.fn()
    } as unknown as KeyboardEvent;
    component.onWindowKeyDown(canvasKeyEvent);
    expect(component.zones().length).toBe(0);

    component.undo();
    expect(component.zones().length).toBe(2);

    component.redo();
    expect(component.zones().length).toBe(0);
  });

  it('should delete a single vertex on double-click when >3 vertices, and delete the whole zone when 3 vertices remain', () => {
    loadMap({
      version: 1,
      catalogo: 1,
      zonas: [
        {
          nombre: 'Cuadrilátero',
          tipo: 'acera',
          puntos: [
            { x: 0.1, y: 0.1 },
            { x: 0.4, y: 0.1 },
            { x: 0.4, y: 0.4 },
            { x: 0.1, y: 0.4 }
          ]
        }
      ]
    });

    component.deleteZonePoint(0, 3, mockCanvasEvent(100, 200));
    expect(component.zones().length).toBe(1);
    expect(component.zones()[0].puntos.length).toBe(3);

    component.deleteZonePoint(0, 0, mockCanvasEvent(100, 50));
    expect(component.zones().length).toBe(0);

    component.undo();
    expect(component.zones().length).toBe(1);
    expect(component.zones()[0].puntos.length).toBe(3);
  });

  it('should deselect selected zones on empty background click without starting a new polygon until the next click', () => {
    loadMap({
      version: 1,
      catalogo: 1,
      zonas: [twoZonesMap.zonas[0]]
    });

    component.selectZone(0);
    expect(component.selectedZoneIndexes().size).toBe(1);

    // Primer clic vacío: solo deselecciona
    component.onCanvasMouseDown(mockCanvasEvent(850, 400));
    expect(component.selectedZoneIndexes().size).toBe(0);
    expect(component.zones().length).toBe(1);
    expect(component.activeOpenZone()).toBeNull();

    // Segundo clic vacío: inicia nuevo trazado
    component.onCanvasMouseDown(mockCanvasEvent(850, 400));
    expect(component.zones().length).toBe(2);
    expect(component.activeOpenZone()).not.toBeNull();
  });

  it('should render contextual quick help bar and normalized 0..1 drag coordinate tooltip', () => {
    fixture.detectChanges();
    const helpBar = () => fixture.nativeElement.querySelector('.canvas-quick-help-bar') as HTMLElement;

    expect(helpBar()).not.toBeNull();
    expect(helpBar().textContent).toContain('Crear zona');

    // Al iniciar trazado abierto
    component.onCanvasMouseDown(mockCanvasEvent(100, 100));
    fixture.detectChanges();
    expect(helpBar().textContent).toContain('Trazando');
    expect(helpBar().textContent).toContain('Esc');

    component.onCanvasMouseDown(mockCanvasEvent(300, 100));
    component.onCanvasMouseDown(mockCanvasEvent(300, 300));
    component.closeOpenPolygon();
    fixture.detectChanges();

    // Al seleccionar zona
    component.selectZone(0);
    fixture.detectChanges();
    expect(helpBar().textContent).toContain('Supr');
    expect(helpBar().textContent).toContain('Eliminar');

    // Arrastrando un vértice muestra coordenadas normalizadas 0..1 (sin px)
    component.startDragZoneVertex(0, 1, mockCanvasEvent(300, 100, { buttons: 1 }));
    dragMove(400, 250);
    fixture.detectChanges();

    const tooltip = fixture.nativeElement.querySelector('.canvas-drag-coord-tooltip') as HTMLElement;
    expect(tooltip).not.toBeNull();
    expect(tooltip.textContent).toContain('0.400');
    expect(tooltip.textContent).toContain('0.500');
    expect(tooltip.textContent).not.toContain('px');

    releaseDrag();
    component.generateDefaultCalibrationQuad();
    fixture.detectChanges();
    expect(helpBar().textContent).toContain('Eliminar calibración');
    expect(component.currentMode()).toBe('edit-zones');
  });

  it('should block saving locally when a zone name is empty or duplicated across zones', () => {
    loadMap(twoZonesMap);

    const saveSpy = vi.fn();
    component.saveRequested.subscribe(saveSpy);

    // Nombre vacío
    component.onZoneNameChange(0, '   ');
    component.requestSave();
    expect(saveSpy).not.toHaveBeenCalled();
    expect(component.errorsByZone()[0][0]).toContain('obligatorio');

    // Nombre duplicado (case-insensitive)
    component.onZoneNameChange(0, 'puerta principal');
    component.requestSave();
    expect(saveSpy).not.toHaveBeenCalled();
    expect(component.errorsByZone()[0].join(' ')).toContain('duplicado');
    expect(component.errorsByZone()[1].join(' ')).toContain('duplicado');
  });

  it('should detect renames on existing zones and emit sceneZones: null when all zones are removed', () => {
    loadMap({
      version: 1,
      catalogo: 1,
      zonas: [
        {
          nombre: 'Acera norte',
          tipo: 'acera',
          puntos: [
            { x: 0.1, y: 0.5 },
            { x: 0.9, y: 0.5 },
            { x: 0.9, y: 0.8 }
          ]
        }
      ]
    });

    const emitted: SceneZonesSaveEvent[] = [];
    component.saveRequested.subscribe(e => emitted.push(e));

    component.onZoneNameChange(0, 'Vereda peatonal');
    component.requestSave();

    expect(emitted.length).toBe(1);
    expect(emitted[0].renames).toEqual([{ anterior: 'Acera norte', nuevo: 'Vereda peatonal' }]);
    expect(emitted[0].sceneZones?.zonas[0].nombre).toBe('Vereda peatonal');

    component.deleteZone(0);
    component.requestSave();
    expect(emitted.length).toBe(2);
    expect(emitted[1]).toEqual({ sceneZones: null, renames: [] });
  });

  it('should support optional 4-point calibration and removing calibration without altering zones', () => {
    component.onCanvasMouseDown(mockCanvasEvent(100, 100));
    component.onCanvasMouseDown(mockCanvasEvent(400, 100));
    component.onCanvasMouseDown(mockCanvasEvent(400, 300));
    component.closeOpenPolygon();

    component.generateDefaultCalibrationQuad();
    component.calibrationWidthM.set(4.5);
    component.calibrationLengthM.set(12.0);
    fixture.detectChanges();

    const withCal = component.buildSceneZoneMap();
    expect(withCal?.calibracion).toEqual({
      puntos: [
        { x: 0.3, y: 0.55 },
        { x: 0.7, y: 0.55 },
        { x: 0.82, y: 0.88 },
        { x: 0.18, y: 0.88 }
      ],
      ancho_m: 4.5,
      largo_m: 12
    });

    component.removeCalibration();
    const withoutCal = component.buildSceneZoneMap();
    expect(withoutCal?.calibracion).toBeUndefined();
    expect(withoutCal?.zonas.length).toBe(1);
  });

  it('should support Undo and Redo across zone edits', () => {
    component.onCanvasMouseDown(mockCanvasEvent(100, 100));
    component.onCanvasMouseDown(mockCanvasEvent(400, 100));
    component.onCanvasMouseDown(mockCanvasEvent(400, 300));
    component.closeOpenPolygon();
    expect(component.zones().length).toBe(1);

    component.deleteZone(0);
    expect(component.zones().length).toBe(0);
    expect(component.canUndo()).toBe(true);

    component.undo();
    expect(component.zones().length).toBe(1);
    expect(component.zones()[0].isClosed).toBe(true);

    component.redo();
    expect(component.zones().length).toBe(0);
  });

  it('should display backend 422 validation errors next to the affected zone card', () => {
    loadMap(
      {
        version: 1,
        catalogo: 1,
        zonas: [
          {
            nombre: 'Zona A',
            tipo: 'acera',
            puntos: [
              { x: 0.1, y: 0.1 },
              { x: 0.3, y: 0.1 },
              { x: 0.3, y: 0.3 }
            ]
          }
        ]
      },
      { 0: ["zona 1: tipo desconocido: 'nave'"] }
    );

    expect(fixture.nativeElement.textContent).toContain("zona 1: tipo desconocido: 'nave'");
  });

  it('should always keep all zones visible without mode tabs and support Shift+Click group selection, drag and deletion across canvas and panel', () => {
    const threeZonesMap: SceneZoneMap = {
      version: 1,
      catalogo: 1,
      zonas: [
        ...twoZonesMap.zonas,
        {
          nombre: 'Calzada sur',
          tipo: 'calzada',
          puntos: [
            { x: 0.1, y: 0.6 },
            { x: 0.4, y: 0.6 },
            { x: 0.4, y: 0.9 }
          ]
        }
      ]
    };
    loadMap(threeZonesMap);
    const hostEl: HTMLElement = fixture.nativeElement;

    // Sin pestañas Todas/Selección ni botón Ver todas
    expect(hostEl.querySelector('.zones-mode-card')).toBeNull();
    expect(hostEl.querySelector('.zones-mode-tabs')).toBeNull();
    expect(hostEl.querySelector('.btn-help-show-all')).toBeNull();
    expect(hostEl.querySelectorAll('polygon.svg-polygon-fill').length).toBe(3);

    // Selección simple NO oculta las demás zonas
    component.startDragZoneBody(0, mockCanvasEvent(250, 120));
    releaseDrag();
    fixture.detectChanges();

    expect(component.selectedZoneIndexes()).toEqual(new Set([0]));
    expect(hostEl.querySelectorAll('polygon.svg-polygon-fill').length).toBe(3);
    expect(hostEl.querySelectorAll('.zone-item-card.is-hidden-in-canvas').length).toBe(0);

    // Shift+Clic en otra zona del lienzo acumula multiselección manteniendo todo visible y permite arrastre en grupo
    const initialZ2X = component.zones()[2].puntos[0].x;
    component.startDragZoneBody(2, mockCanvasEvent(250, 350, { shiftKey: true, buttons: 1 }));
    dragMove(350, 350);
    releaseDrag();
    fixture.detectChanges();

    expect(component.selectedZoneIndexes()).toEqual(new Set([0, 2]));
    expect(hostEl.querySelectorAll('polygon.svg-polygon-fill').length).toBe(3);
    expect(component.zones()[0].puntos[0].x).toBeCloseTo(0.2, 2);
    expect(component.zones()[2].puntos[0].x).toBeCloseTo(initialZ2X + 0.1, 2);
    expect(component.zones()[1].puntos[0].x).toBe(0.5);

    // Menú contextual con clic derecho sobre grupo seleccionado ofrece borrar ambas zonas
    component.onZoneContextMenu(0, mockCanvasEvent(300, 120, { button: 2 }));
    fixture.detectChanges();
    expect(hostEl.querySelector('.canvas-context-menu')?.textContent).toContain('Borrar zonas seleccionadas (2)');
    component.closeContextMenu();

    // Shift+Clic desde tarjetas/labels del panel derecho y foco en input dentro de multiselección
    component.selectZone(null);
    fixture.detectChanges();
    const cards = Array.from(hostEl.querySelectorAll('.zone-item-card')) as HTMLElement[];
    const card0Label = cards[0].querySelector('.zone-field-label') as HTMLElement;
    card0Label.dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true }));
    cards[2].dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true }));
    fixture.detectChanges();

    expect(component.selectedZoneIndexes()).toEqual(new Set([0, 2]));
    const card0Input = cards[0].querySelector('input.zone-name-inline-input') as HTMLInputElement;
    card0Input.dispatchEvent(new FocusEvent('focus'));
    card0Input.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
    expect(component.selectedZoneIndexes()).toEqual(new Set([0, 2]));
  });

  it('should enforce hybrid hoverEdge (+) rule: block short edges, acute wedges, unselected or multi-selected zones, while allowing clear long edges', () => {
    loadMap({
      version: 1,
      catalogo: 1,
      zonas: [
        {
          nombre: 'Triángulo pequeño',
          tipo: 'puerta',
          puntos: [
            { x: 0.2, y: 0.2 },
            { x: 0.24, y: 0.2 },
            { x: 0.22, y: 0.26 }
          ]
        },
        {
          nombre: 'Cuña aguda larga',
          tipo: 'calzada',
          puntos: [
            { x: 0.1, y: 0.4 },
            { x: 0.1, y: 0.448 },
            { x: 0.46, y: 0.424 }
          ]
        },
        {
          nombre: 'Cuadrado amplio',
          tipo: 'acera',
          puntos: [
            { x: 0.5, y: 0.2 },
            { x: 0.8, y: 0.2 },
            { x: 0.8, y: 0.6 },
            { x: 0.5, y: 0.6 }
          ]
        }
      ]
    });

    // Aristas cortas (< 52px): bloquea '+'
    component.selectZone(0);
    fixture.detectChanges();
    component.onPointerMove(mockCanvasEvent(220, 100));
    expect(component.hoverEdge()).toBeNull();

    // Cuña aguda con aristas largas (> 360px) pero cercanas (< 22px entre sí): bloquea '+' y permite arrastrar
    component.selectZone(1);
    fixture.detectChanges();
    component.onPointerMove(mockCanvasEvent(280, 218));
    expect(component.hoverEdge()).toBeNull();

    component.startDragZoneBody(1, mockCanvasEvent(280, 218, { buttons: 1 }));
    dragMove(300, 238);
    releaseDrag();
    expect(component.zones()[1].puntos.length).toBe(3);

    // Zona amplia sin seleccionar: bloquea '+'
    component.selectZone(null);
    fixture.detectChanges();
    component.onPointerMove(mockCanvasEvent(650, 100));
    expect(component.hoverEdge()).toBeNull();

    // Zona amplia en multiselección: bloquea '+'
    component.selectZone(2);
    component.toggleZoneSelection(0, new MouseEvent('click', { shiftKey: true }));
    fixture.detectChanges();
    component.onPointerMove(mockCanvasEvent(650, 100));
    expect(component.hoverEdge()).toBeNull();

    // Única zona amplia seleccionada, en tramo despejado (>= 18px de vértices y >= 22px de otras aristas): activa '+'
    component.selectZone(2);
    fixture.detectChanges();
    component.onPointerMove(mockCanvasEvent(650, 100));
    expect(component.hoverEdge()?.shapeIndex).toBe(2);
    expect(component.hoverEdge()?.edgeIndex).toBe(0);

    // Cerca del vértice (< 18px): bloquea '+'
    component.onPointerMove(mockCanvasEvent(512, 100));
    expect(component.hoverEdge()).toBeNull();
  });

  it('should render SVG polygons ordered larger-to-smaller in svg-layer-fills even when selected, and show vertices only for a single selected zone', () => {
    loadMap({
      version: 1,
      catalogo: 1,
      zonas: [
        {
          nombre: 'Pequeña interna',
          tipo: 'puerta',
          puntos: [
            { x: 0.3, y: 0.3 },
            { x: 0.4, y: 0.3 },
            { x: 0.4, y: 0.4 },
            { x: 0.3, y: 0.4 }
          ]
        },
        {
          nombre: 'Grande envolvente',
          tipo: 'acera',
          puntos: [
            { x: 0.1, y: 0.1 },
            { x: 0.8, y: 0.1 },
            { x: 0.8, y: 0.8 },
            { x: 0.1, y: 0.8 }
          ]
        }
      ]
    });

    const hostEl: HTMLElement = fixture.nativeElement;
    const fillsLayer = hostEl.querySelector('g.svg-layer-fills') as SVGGElement;
    const verticesLayer = hostEl.querySelector('g.svg-layer-vertices') as SVGGElement;
    expect(fillsLayer).not.toBeNull();
    expect(verticesLayer).not.toBeNull();
    expect(
      fillsLayer.compareDocumentPosition(verticesLayer) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeGreaterThan(0);

    const assertFillOrderLargeThenSmall = () => {
      const polygons = Array.from(fillsLayer.querySelectorAll('polygon.svg-polygon-fill'));
      expect(polygons.length).toBe(2);
      // Grande (acera -> #06b6d4) se renderiza primero (detrás); pequeña (puerta -> #10b981) después (delante)
      expect(polygons[0].getAttribute('stroke')).toBe(component.getZoneColor('acera'));
      expect(polygons[1].getAttribute('stroke')).toBe(component.getZoneColor('puerta'));
    };

    assertFillOrderLargeThenSmall();
    // Sin selección: 0 vértices visibles en el lienzo
    expect(verticesLayer.querySelectorAll('.svg-control-point').length).toBe(0);

    // Al seleccionar la zona grande (index 1): mantiene el orden por área (no tapa la pequeña) y muestra SOLO sus 4 vértices
    component.selectZone(1);
    fixture.detectChanges();
    assertFillOrderLargeThenSmall();
    expect(verticesLayer.querySelectorAll('.svg-control-point').length).toBe(4);

    // En multiselección (Shift): se ocultan los vértices para evitar deformaciones accidentales al mover en bloque
    component.toggleZoneSelection(0, new MouseEvent('click', { shiftKey: true }));
    fixture.detectChanges();
    expect(verticesLayer.querySelectorAll('.svg-control-point').length).toBe(0);
  });

  it('should render high-contrast adaptive zone-canvas-badge overlays instead of legacy SVG centroid labels', () => {
    loadMap({
      version: 1,
      catalogo: 1,
      zonas: [
        {
          nombre: 'Zona Grande',
          tipo: 'acera',
          puntos: [
            { x: 0.5, y: 0.2 },
            { x: 0.8, y: 0.2 },
            { x: 0.8, y: 0.6 },
            { x: 0.5, y: 0.6 }
          ]
        },
        {
          nombre: 'Pequeña Medio',
          tipo: 'puerta',
          puntos: [
            { x: 0.2, y: 0.4 },
            { x: 0.23, y: 0.4 },
            { x: 0.23, y: 0.448 },
            { x: 0.2, y: 0.448 }
          ]
        },
        {
          nombre: 'Pequeña Arriba',
          tipo: 'calzada',
          puntos: [
            { x: 0.35, y: 0.01 },
            { x: 0.38, y: 0.01 },
            { x: 0.38, y: 0.058 },
            { x: 0.35, y: 0.058 }
          ]
        }
      ]
    });

    const hostEl: HTMLElement = fixture.nativeElement;
    expect(hostEl.querySelector('.zone-centroid-label')).toBeNull();

    const badges = Array.from(hostEl.querySelectorAll('.zone-canvas-badge')) as HTMLElement[];
    expect(badges.length).toBe(3);

    const largeBadge = badges.find(b => b.textContent?.includes('Zona Grande'))!;
    expect(largeBadge.classList.contains('is-compact')).toBe(false);
    expect(largeBadge.querySelector('.zone-badge-type')?.textContent?.trim()).toBe('acera');

    const smallMidBadge = badges.find(b => b.textContent?.includes('Pequeña Medio'))!;
    expect(smallMidBadge.classList.contains('is-compact')).toBe(true);
    expect(smallMidBadge.classList.contains('is-above')).toBe(true);
    expect(smallMidBadge.querySelector('.zone-badge-type')).toBeNull();

    const smallTopBadge = badges.find(b => b.textContent?.includes('Pequeña Arriba'))!;
    expect(smallTopBadge.classList.contains('is-compact')).toBe(true);
    expect(smallTopBadge.classList.contains('is-below')).toBe(true);

    // Al hacer hover sobre zona pequeña se revela su píldora de tipo
    component.hoveredZoneIndex.set(1);
    fixture.detectChanges();
    const hoveredSmallBadge = Array.from(
      hostEl.querySelectorAll('.zone-canvas-badge')
    ).find(b => b.textContent?.includes('Pequeña Medio'))!;
    expect(hoveredSmallBadge.querySelector('.zone-badge-type')?.textContent?.trim()).toBe('puerta');
  });

  it('should match draggable vertex control points color to each selected zone border color (--zone-color)', () => {
    loadMap(twoZonesMap);
    const hostEl: HTMLElement = fixture.nativeElement;

    expect(hostEl.querySelectorAll('g.svg-layer-vertices g.svg-control-point').length).toBe(0);

    component.selectZone(0);
    fixture.detectChanges();
    const z0Points = Array.from(
      hostEl.querySelectorAll('g.svg-layer-vertices g.svg-control-point')
    ) as SVGGElement[];
    expect(z0Points.length).toBe(3);
    expect(z0Points.map(el => el.style.getPropertyValue('--zone-color'))).toEqual([
      component.getZoneColor('acera'),
      component.getZoneColor('acera'),
      component.getZoneColor('acera')
    ]);

    component.selectZone(1);
    fixture.detectChanges();
    const z1Points = Array.from(
      hostEl.querySelectorAll('g.svg-layer-vertices g.svg-control-point')
    ) as SVGGElement[];
    expect(z1Points.length).toBe(3);
    expect(z1Points.map(el => el.style.getPropertyValue('--zone-color'))).toEqual([
      component.getZoneColor('puerta'),
      component.getZoneColor('puerta'),
      component.getZoneColor('puerta')
    ]);
  });

  it('should render calibration as first item with Agregar Calibración, identical card layout, unified editing in edit-zones and SVG vertex layer parity', () => {
    loadMap(twoZonesMap);
    const hostEl: HTMLElement = fixture.nativeElement;

    // No existe dock inferior antiguo
    expect(hostEl.querySelector('.calibration-dock-card')).toBeNull();

    // Sin calibración, la primera opción en la lista es el botón "+ Agregar Calibración"
    const listContainer = hostEl.querySelector('.zones-list-container') as HTMLElement;
    const firstChildBtn = listContainer.firstElementChild as HTMLButtonElement;
    expect(firstChildBtn.classList.contains('calibration-add-card-btn')).toBe(true);
    expect(firstChildBtn.textContent).toContain('Agregar Calibración');

    // Al pulsar "Agregar Calibración", crea cuadrilátero y muestra tarjeta idéntica a zonas SIN cambiar de modo
    firstChildBtn.click();
    fixture.detectChanges();

    expect(component.currentMode()).toBe('edit-zones');
    expect(component.calibrationPoints().length).toBe(4);
    expect(component.isCalibrationSelected()).toBe(true);

    const calCard = listContainer.firstElementChild as HTMLElement;
    expect(calCard.classList.contains('zone-item-card')).toBe(true);
    expect(calCard.classList.contains('calibration-zone-card')).toBe(true);
    expect(calCard.classList.contains('selected')).toBe(true);
    expect(calCard.textContent).toContain('Calibración de suelo');
    expect(calCard.textContent).toContain('A-B-C-D');

    // Títulos limpios sin "(m)" y etiqueta derecha "m" integrada en cada input
    const calLabels = Array.from(calCard.querySelectorAll('.zone-field-label')).map(el =>
      el.textContent?.trim()
    );
    expect(calLabels).toEqual(['Ancho A-B', 'Largo B-C']);
    const metricFields = Array.from(calCard.querySelectorAll('app-metric-input'));
    expect(metricFields.length).toBe(2);
    expect(
      metricFields.map(w => w.querySelector('.metric-input-unit')?.textContent?.trim())
    ).toEqual(['m', 'm']);

    // En SVG: polígono en svg-layer-fills y vértices A-B-C-D dentro de svg-layer-vertices (siempre sobre zonas)
    expect(hostEl.querySelector('g.svg-layer-fills polygon.cal-polygon-fill.selected')).not.toBeNull();
    expect(hostEl.querySelectorAll('g.svg-layer-vertices g.cal-vertex-group').length).toBe(4);

    // Arrastrar cuerpo completo de calibración directamente en edit-zones (sin abrir nada)
    component.startDragCalibrationBody(mockCanvasEvent(500, 350, { buttons: 1 }));
    dragMove(600, 300);
    releaseDrag();
    fixture.detectChanges();
    expect(component.calibrationPoints()[0].x).toBeCloseTo(0.4, 3);
    expect(component.calibrationPoints()[0].y).toBeCloseTo(0.45, 3);

    component.undo();
    expect(component.calibrationPoints()[0].x).toBeCloseTo(0.3, 3);
    component.redo();
    expect(component.calibrationPoints()[0].x).toBeCloseTo(0.4, 3);

    // Seleccionar una zona deselecciona calibración, oculta los puntos A-B-C-D y sigue dejando todo editable
    component.startDragZoneBody(0, mockCanvasEvent(250, 120));
    releaseDrag();
    fixture.detectChanges();
    expect(component.isCalibrationSelected()).toBe(false);
    expect(component.selectedZoneIndexes()).toEqual(new Set([0]));
    expect(hostEl.querySelectorAll('g.svg-layer-vertices g.cal-vertex-group').length).toBe(0);

    // Clic en la tarjeta de calibración la vuelve a seleccionar (y vuelve a mostrar sus 4 puntos A-B-C-D)
    calCard.click();
    fixture.detectChanges();
    expect(component.isCalibrationSelected()).toBe(true);
    expect(component.selectedZoneIndexes().size).toBe(0);
    expect(hostEl.querySelectorAll('g.svg-layer-vertices g.cal-vertex-group').length).toBe(4);

    // Clic vacío deselecciona calibración sin eliminarla ni iniciar nueva zona
    component.onCanvasMouseDown(mockCanvasEvent(20, 20));
    fixture.detectChanges();
    expect(component.isCalibrationSelected()).toBe(false);
    expect(component.calibrationPoints().length).toBe(4);
    expect(component.zones().length).toBe(2);

    // Clic derecho abre menú contextual "Borrar calibración" en modo normal
    component.onCalibrationContextMenu(mockCanvasEvent(600, 300, { button: 2 }));
    fixture.detectChanges();
    const menuEl = hostEl.querySelector('.canvas-context-menu') as HTMLElement;
    expect(menuEl).not.toBeNull();
    expect(menuEl.textContent).toContain('Borrar calibración');

    (menuEl.querySelector('.btn-context-item') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(component.calibrationPoints().length).toBe(0);
    expect(hostEl.querySelector('.calibration-add-card-btn')).not.toBeNull();

    // Undo restaura; Delete con teclado y doble clic en esquina también eliminan (con Undo)
    component.undo();
    expect(component.calibrationPoints().length).toBe(4);

    component.startDragCalibrationBody(mockCanvasEvent(600, 300, { buttons: 1 }));
    releaseDrag();
    component.onWindowKeyDown({
      key: 'Delete',
      target: document.body,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      stopImmediatePropagation: vi.fn()
    } as unknown as KeyboardEvent);
    expect(component.calibrationPoints().length).toBe(0);

    component.undo();
    expect(component.calibrationPoints().length).toBe(4);
    component.deleteCalibrationPoint(0, mockCanvasEvent(400, 225));
    expect(component.calibrationPoints().length).toBe(0);
  });

  it('el tipo de zona usa el selector compartido: cambia el tipo y Esc cierra solo el menú sin deseleccionar la zona', () => {
    loadMap(twoZonesMap);
    const hostEl: HTMLElement = fixture.nativeElement;
    expect(hostEl.querySelector('select')).toBeNull();

    const triggers = () => Array.from(hostEl.querySelectorAll('app-custom-select .custom-select-trigger')) as HTMLButtonElement[];
    expect(triggers().length).toBe(2);
    expect(triggers()[0].getAttribute('aria-expanded')).toBe('false');
    expect(triggers()[0].textContent).toContain('acera');

    triggers()[0].click();
    fixture.detectChanges();
    expect(triggers()[0].getAttribute('aria-expanded')).toBe('true');
    // La tarjeta con el menú abierto sube de capa (`:has(app-custom-select.is-open)`)
    expect(hostEl.querySelector('.zone-item-card app-custom-select.is-open')).not.toBeNull();
    const options = Array.from(hostEl.querySelectorAll('app-custom-select .dropdown-item')) as HTMLButtonElement[];
    expect(options.length).toBe(3);
    expect(options.every(o => o.querySelector('.custom-select-dot'))).toBe(true);

    options.find(opt => opt.textContent?.includes('calzada'))!.click();
    fixture.detectChanges();
    expect(component.zones()[0].tipo).toBe('calzada');
    expect(hostEl.querySelector('app-custom-select .dropdown-item')).toBeNull();
    expect(triggers()[0].textContent).toContain('calzada');

    component.selectZone(0);
    triggers()[0].click();
    fixture.detectChanges();
    expect(hostEl.querySelector('app-custom-select .dropdown-item')).not.toBeNull();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(hostEl.querySelector('app-custom-select .dropdown-item')).toBeNull();
    expect(component.selectedZoneIndexes()).toEqual(new Set([0]));
  });

  it('should cycle overlapping zones/calibration on clean clicks, preserve drag on an already-selected underlying zone, and handle identical coincident zones', () => {
    loadMap({
      version: 1,
      catalogo: 1,
      zonas: [
        {
          nombre: 'Grande externa',
          tipo: 'acera',
          puntos: [
            { x: 0.1, y: 0.1 },
            { x: 0.9, y: 0.1 },
            { x: 0.9, y: 0.9 },
            { x: 0.1, y: 0.9 }
          ]
        },
        {
          nombre: 'Pequeña interna',
          tipo: 'puerta',
          puntos: [
            { x: 0.4, y: 0.6 },
            { x: 0.5, y: 0.6 },
            { x: 0.5, y: 0.75 },
            { x: 0.4, y: 0.75 }
          ]
        }
      ],
      calibracion: {
        puntos: [
          { x: 0.3, y: 0.55 },
          { x: 0.7, y: 0.55 },
          { x: 0.82, y: 0.88 },
          { x: 0.18, y: 0.88 }
        ],
        ancho_m: 3.5,
        largo_m: 10
      }
    });

    // Punto compartido (450, 340) -> (0.45, 0.68): dentro de Pequeña (idx 1), Calibración y Grande (idx 0)
    // Clic 1: selecciona la de menor área (Pequeña, index 1)
    component.startDragZoneBody(1, mockCanvasEvent(450, 340, { buttons: 1 }));
    releaseDrag();
    fixture.detectChanges();
    expect(component.selectedZoneIndexes()).toEqual(new Set([1]));
    expect(component.isCalibrationSelected()).toBe(false);

    // Clic 2 limpio en el mismo punto: cicla a Calibración
    component.startDragZoneBody(1, mockCanvasEvent(450, 340, { buttons: 1 }));
    releaseDrag();
    fixture.detectChanges();
    expect(component.isCalibrationSelected()).toBe(true);
    expect(component.selectedZoneIndexes().size).toBe(0);
    expect(fixture.nativeElement.querySelectorAll('g.cal-vertex-group').length).toBe(4);

    // Clic 3 limpio en el mismo punto: cicla a Grande (index 0)
    component.startDragZoneBody(1, mockCanvasEvent(450, 340, { buttons: 1 }));
    releaseDrag();
    fixture.detectChanges();
    expect(component.selectedZoneIndexes()).toEqual(new Set([0]));
    expect(component.isCalibrationSelected()).toBe(false);
    expect(fixture.nativeElement.querySelectorAll('g.svg-control-point').length).toBe(4);

    // Arrastre en zona superpuesta: con Grande (index 0) seleccionada, arrastrar desde (450,340) aunque la cima DOM sea Pequeña (index 1) mueve Grande y NO Pequeña
    const smallStartX = component.zones()[1].puntos[0].x;
    const largeStartX = component.zones()[0].puntos[0].x;
    component.startDragZoneBody(1, mockCanvasEvent(450, 340, { buttons: 1 }));
    dragMove(550, 340);
    releaseDrag();
    fixture.detectChanges();
    expect(component.selectedZoneIndexes()).toEqual(new Set([0]));
    expect(component.zones()[0].puntos[0].x).toBeCloseTo(largeStartX + 0.1, 3);
    expect(component.zones()[1].puntos[0].x).toBe(smallStartX);

    // Micro-temblor (< 3px) sigue contando como clic limpio y cicla de Grande -> Pequeña sin mover nada
    component.startDragZoneBody(1, mockCanvasEvent(450, 340, { buttons: 1 }));
    dragMove(451.5, 341);
    releaseDrag();
    fixture.detectChanges();
    expect(component.selectedZoneIndexes()).toEqual(new Set([1]));
    expect(component.zones()[0].puntos[0].x).toBeCloseTo(largeStartX + 0.1, 3);

    // Zonas 100% coincidentes (idénticas): ciclado determinista 0 -> 1 -> 0
    loadMap({
      version: 1,
      catalogo: 1,
      zonas: [
        {
          nombre: 'Capa A',
          tipo: 'acera',
          puntos: [
            { x: 0.2, y: 0.2 },
            { x: 0.6, y: 0.2 },
            { x: 0.6, y: 0.6 },
            { x: 0.2, y: 0.6 }
          ]
        },
        {
          nombre: 'Capa B',
          tipo: 'puerta',
          puntos: [
            { x: 0.2, y: 0.2 },
            { x: 0.6, y: 0.2 },
            { x: 0.6, y: 0.6 },
            { x: 0.2, y: 0.6 }
          ]
        }
      ]
    });

    component.startDragZoneBody(0, mockCanvasEvent(400, 200, { buttons: 1 }));
    releaseDrag();
    expect(component.selectedZoneIndexes()).toEqual(new Set([0]));

    component.startDragZoneBody(0, mockCanvasEvent(400, 200, { buttons: 1 }));
    releaseDrag();
    expect(component.selectedZoneIndexes()).toEqual(new Set([1]));

    component.startDragZoneBody(0, mockCanvasEvent(400, 200, { buttons: 1 }));
    releaseDrag();
    expect(component.selectedZoneIndexes()).toEqual(new Set([0]));
  });

  it('should render right-click disambiguation menu for overlapping shapes, show overlap help pill, and sync panel-to-canvas hover highlight', () => {
    loadMap({
      version: 1,
      catalogo: 1,
      zonas: [
        {
          nombre: 'Zona Fondo',
          tipo: 'acera',
          puntos: [
            { x: 0.1, y: 0.1 },
            { x: 0.8, y: 0.1 },
            { x: 0.8, y: 0.8 },
            { x: 0.1, y: 0.8 }
          ]
        },
        {
          nombre: 'Zona Frente',
          tipo: 'puerta',
          puntos: [
            { x: 0.3, y: 0.3 },
            { x: 0.5, y: 0.3 },
            { x: 0.5, y: 0.5 },
            { x: 0.3, y: 0.5 }
          ]
        }
      ]
    });

    const hostEl: HTMLElement = fixture.nativeElement;

    // Hover sobre superposición activa pill informativa en Quick Help Bar
    component.onPointerMove(mockCanvasEvent(400, 200));
    fixture.detectChanges();
    expect(component.hoveredOverlapCount()).toBe(2);
    expect(hostEl.querySelector('.help-overlap-pill')?.textContent).toContain('2 superpuestas');

    // Clic derecho sobre superposición abre menú de desambiguación sin borrar nada
    component.onZoneContextMenu(1, mockCanvasEvent(400, 200, { button: 2 }));
    fixture.detectChanges();

    const menuEl = hostEl.querySelector('.canvas-context-menu') as HTMLElement;
    expect(menuEl.textContent).toContain('En este punto (2)');
    const pickButtons = Array.from(
      menuEl.querySelectorAll('.btn-context-pick-item')
    ) as HTMLButtonElement[];
    expect(pickButtons.length).toBe(2);

    const fondoBtn = pickButtons.find(b => b.textContent?.includes('Zona Fondo'))!;
    fondoBtn.click();
    fixture.detectChanges();

    expect(component.selectedZoneIndexes()).toEqual(new Set([0]));
    expect(component.zones().length).toBe(2);
    expect(hostEl.querySelector('.canvas-context-menu')).toBeNull();

    // Hover desde tarjeta del panel resalta polígono en el lienzo
    const cards = Array.from(hostEl.querySelectorAll('.zone-item-card')) as HTMLElement[];
    cards[1].dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(component.hoveredZoneIndex()).toBe(1);
    const frontPoly = Array.from(hostEl.querySelectorAll('polygon.svg-polygon-fill')).find(
      p => p.getAttribute('stroke') === component.getZoneColor('puerta')
    )!;
    expect(frontPoly.classList.contains('panel-hovered')).toBe(true);

    cards[1].dispatchEvent(new MouseEvent('mouseleave'));
    fixture.detectChanges();
    expect(component.hoveredZoneIndex()).toBeNull();
  });
});
