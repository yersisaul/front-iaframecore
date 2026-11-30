import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipOverlayComponent } from './tooltip-overlay.component';

describe('TooltipOverlayComponent', () => {
  let fixture: ComponentFixture<TooltipOverlayComponent>;
  let container: HTMLDivElement;

  beforeEach(async () => {
    vi.useFakeTimers();
    await TestBed.configureTestingModule({
      imports: [TooltipOverlayComponent]
    }).compileComponents();

    fixture = TestBed.createComponent(TooltipOverlayComponent);
    fixture.detectChanges();

    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
    fixture.destroy();
    vi.useRealTimers();
  });

  it('temporarily stashes title on target and parent during hover and restores both on pointerout', () => {
    container.innerHTML = `
      <div class="slider-field-group" title="Tooltip del contenedor">
        <span class="slider-field-label" title="Algoritmo de rastreo (min: 1 - max: 10).">Algoritmo</span>
      </div>
    `;

    const group = container.querySelector('.slider-field-group') as HTMLElement;
    const label = container.querySelector('.slider-field-label') as HTMLElement;

    label.dispatchEvent(new Event('pointerover', { bubbles: true }));
    expect(label.hasAttribute('title')).toBe(false);
    expect(group.hasAttribute('title')).toBe(false);

    vi.advanceTimersByTime(190);

    const overlay = fixture.nativeElement.querySelector('.app-tooltip-overlay') as HTMLElement;
    expect(overlay.classList.contains('is-visible')).toBe(true);
    expect(overlay.querySelector('.app-tooltip-text')?.textContent?.trim()).toBe('Algoritmo de rastreo');
    expect(overlay.querySelector('.app-tooltip-hint')?.textContent?.trim()).toBe('Rango: 1 – 10');

    label.dispatchEvent(new Event('pointerout', { bubbles: true }));
    vi.advanceTimersByTime(90);

    expect(overlay.classList.contains('is-visible')).toBe(false);
    expect(label.getAttribute('title')).toBe('Algoritmo de rastreo (min: 1 - max: 10).');
    expect(group.getAttribute('title')).toBe('Tooltip del contenedor');
  });

  it('shows immediately on keyboard focusin with data-tooltip-hint and closes on Escape', () => {
    container.innerHTML = `
      <button type="button" data-tooltip="Recapturar imagen" data-tooltip-hint="Barra de herramientas">Recapturar</button>
    `;
    const btn = container.querySelector('button') as HTMLElement;

    btn.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    const overlay = fixture.nativeElement.querySelector('.app-tooltip-overlay') as HTMLElement;
    expect(overlay.classList.contains('is-visible')).toBe(true);
    expect(overlay.querySelector('.app-tooltip-text')?.textContent?.trim()).toBe('Recapturar imagen');
    expect(overlay.querySelector('.app-tooltip-hint')?.textContent?.trim()).toBe('Barra de herramientas');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(overlay.classList.contains('is-visible')).toBe(false);
  });

  it('ignores svg title, iframe, data-native-title-preserve, and touch pointerover', () => {
    container.innerHTML = `
      <svg><g><title>SVG nativo</title><circle cx="5" cy="5" r="4"></circle></g></svg>
      <iframe title="Frame dashboard"></iframe>
      <button type="button" title="Nativo conservado" data-native-title-preserve>Keep</button>
      <button type="button" class="touch-btn" title="Solo desktop">Touch</button>
    `;

    const svgTitle = container.querySelector('svg title') as Element;
    const iframe = container.querySelector('iframe') as HTMLElement;
    const keepBtn = container.querySelector('[data-native-title-preserve]') as HTMLElement;
    const touchBtn = container.querySelector('.touch-btn') as HTMLElement;
    const overlay = fixture.nativeElement.querySelector('.app-tooltip-overlay') as HTMLElement;

    svgTitle.dispatchEvent(new Event('pointerover', { bubbles: true }));
    iframe.dispatchEvent(new Event('pointerover', { bubbles: true }));
    keepBtn.dispatchEvent(new Event('pointerover', { bubbles: true }));

    const touchEv = new Event('pointerover', { bubbles: true }) as Event & { pointerType?: string };
    touchEv.pointerType = 'touch';
    touchBtn.dispatchEvent(touchEv);

    vi.advanceTimersByTime(300);

    expect(overlay.classList.contains('is-visible')).toBe(false);
    expect(keepBtn.getAttribute('title')).toBe('Nativo conservado');
    expect(iframe.getAttribute('title')).toBe('Frame dashboard');
    expect(touchBtn.getAttribute('title')).toBe('Solo desktop');
  });

  it('hides cleanly on scroll if active target was removed from DOM', () => {
    container.innerHTML = `<button type="button" title="Eliminar alerta">Borrar</button>`;
    const btn = container.querySelector('button') as HTMLElement;

    btn.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    const overlay = fixture.nativeElement.querySelector('.app-tooltip-overlay') as HTMLElement;
    expect(overlay.classList.contains('is-visible')).toBe(true);

    btn.remove();
    window.dispatchEvent(new Event('scroll'));

    expect(overlay.classList.contains('is-visible')).toBe(false);
  });
});

