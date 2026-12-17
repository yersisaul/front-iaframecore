import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AzorLogoComponent } from './azor-logo.component';

function mockMatchMedia(reducedMotion: boolean, finePointer = true): void {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches:
        query.includes('prefers-reduced-motion')
          ? reducedMotion
          : query.includes('pointer: fine')
            ? finePointer
            : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  });
}

describe('AzorLogoComponent', () => {
  const originalMatchMedia = window.matchMedia;
  const originalGetBBox = (SVGElement.prototype as unknown as { getBBox?: () => DOMRect }).getBBox;

  beforeEach(() => {
    (SVGElement.prototype as unknown as { getBBox: () => DOMRect }).getBBox = vi
      .fn()
      .mockReturnValue({ x: 0, y: 0, width: 1025, height: 1025 } as DOMRect);
  });

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: originalMatchMedia
    });
    if (originalGetBBox) {
      (SVGElement.prototype as unknown as { getBBox: () => DOMRect }).getBBox = originalGetBBox;
    } else {
      delete (SVGElement.prototype as unknown as { getBBox?: () => DOMRect }).getBBox;
    }
    vi.restoreAllMocks();
  });

  it('renderiza todas las capas separadas del Azor y elimina la mota residual', async () => {
    mockMatchMedia(false, true);
    await TestBed.configureTestingModule({
      imports: [AzorLogoComponent]
    }).compileComponents();

    const fixture: ComponentFixture<AzorLogoComponent> = TestBed.createComponent(AzorLogoComponent);
    await fixture.whenStable();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-part="pluma-1"]')).toBeTruthy();
    expect(el.querySelector('[data-part="pluma-2"]')).toBeTruthy();
    expect(el.querySelector('[data-part="pluma-3"]')).toBeTruthy();
    expect(el.querySelector('[data-part="pecho"]')).toBeTruthy();
    expect(el.querySelector('[data-part="cabeza"]')).toBeTruthy();
    expect(el.querySelector('[data-layer="cabeza-idle"]')).toBeTruthy();
    expect(el.querySelector('[data-part="ojo-cutout"]')).toBeTruthy();
    expect(el.querySelector('[data-part="sheen-beam"]')).toBeTruthy();

    fixture.destroy();
  });

  it('genera IDs únicos de mask y gradient por cada instancia', async () => {
    mockMatchMedia(false, true);
    await TestBed.configureTestingModule({
      imports: [AzorLogoComponent]
    }).compileComponents();

    const f1 = TestBed.createComponent(AzorLogoComponent);
    const f2 = TestBed.createComponent(AzorLogoComponent);
    await Promise.all([f1.whenStable(), f2.whenStable()]);

    const mask1 = (f1.nativeElement as HTMLElement).querySelector('mask')?.getAttribute('id');
    const mask2 = (f2.nativeElement as HTMLElement).querySelector('mask')?.getAttribute('id');
    expect(mask1).toBeTruthy();
    expect(mask2).toBeTruthy();
    expect(mask1).not.toBe(mask2);

    f1.destroy();
    f2.destroy();
  });

  it('soporta resetToNeutral() y triggerAttack() en modo movimiento completo y reduced-motion', async () => {
    for (const reduced of [false, true]) {
      TestBed.resetTestingModule();
      mockMatchMedia(reduced, true);
      await TestBed.configureTestingModule({
        imports: [AzorLogoComponent]
      }).compileComponents();

      const fixture = TestBed.createComponent(AzorLogoComponent);
      await fixture.whenStable();

      expect(() => fixture.componentInstance.triggerAttack()).not.toThrow();
      expect(() => fixture.componentInstance.resetToNeutral()).not.toThrow();
      expect(fixture.componentInstance.getSvgBoundingRect()).toBeTruthy();

      fixture.destroy();
    }
  });

  it('registra y limpia tracking global de puntero en window sin fugas tras destroy()', async () => {
    mockMatchMedia(false, true);
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    await TestBed.configureTestingModule({
      imports: [AzorLogoComponent]
    }).compileComponents();

    const fixture = TestBed.createComponent(AzorLogoComponent);
    fixture.componentRef.setInput('pointerTracking', 'global');
    await fixture.whenStable();

    expect(addSpy).toHaveBeenCalledWith('pointermove', expect.any(Function), { passive: true });
    expect(() =>
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 250, clientY: 180 }))
    ).not.toThrow();

    fixture.destroy();

    expect(removeSpy).toHaveBeenCalledWith('pointermove', expect.any(Function));
    expect(() =>
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 400, clientY: 320 }))
    ).not.toThrow();
  });

  it('funciona de forma segura cuando window.matchMedia no está disponible', async () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: undefined
    });

    await TestBed.configureTestingModule({
      imports: [AzorLogoComponent]
    }).compileComponents();

    const fixture = TestBed.createComponent(AzorLogoComponent);
    await fixture.whenStable();

    expect(() => fixture.componentInstance.triggerAttack()).not.toThrow();
    expect(() => fixture.componentInstance.resetToNeutral()).not.toThrow();

    fixture.destroy();
  });
});

