import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { JsonCodeComponent, formatJson } from './json-code.component';

describe('formatJson', () => {
  it('indenta a 2 espacios y muestra {} sin valor', () => {
    expect(formatJson({ version: 1 })).toBe(JSON.stringify({ version: 1 }, null, 2));
    expect(formatJson(null)).toBe('{}');
  });
});

describe('JsonCodeComponent', () => {
  let fixture: ComponentFixture<JsonCodeComponent>;
  let el: HTMLElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [JsonCodeComponent] }).compileComponents();
    fixture = TestBed.createComponent(JsonCodeComponent);
    fixture.componentRef.setInput('value', '{\n  "version": 1\n}');
    el = fixture.nativeElement;
    fixture.detectChanges();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is an editor by default: dark toolbar with JSON label and a textarea carrying the id and placeholder', () => {
    fixture.componentRef.setInput('inputId', 'my-json');
    fixture.componentRef.setInput('placeholder', '{ }');
    fixture.detectChanges();

    expect(el.querySelector('.json-code-lang')?.textContent?.trim()).toBe('JSON');
    const area = el.querySelector('textarea.json-code-editor') as HTMLTextAreaElement;
    expect(area.id).toBe('my-json');
    expect(area.placeholder).toBe('{ }');
    expect(area.value).toBe('{\n  "version": 1\n}');
    // Alto fijo por defecto (sin autoGrow): las vistas con contenido debajo no se expanden
    expect(area.getAttribute('rows')).toBe('13');
    expect(el.classList.contains('is-fill')).toBe(false);
    expect(el.querySelector('.json-code-modified')).toBeNull();
  });

  it('emits the typed text as-is and shows the error under the editor', () => {
    const typed: string[] = [];
    fixture.componentInstance.valueChange.subscribe(v => typed.push(v));
    const area = el.querySelector('textarea') as HTMLTextAreaElement;
    area.value = '{ "a": ';
    area.dispatchEvent(new Event('input'));
    expect(typed).toEqual(['{ "a": ']);

    fixture.componentRef.setInput('error', 'JSON inválido');
    fixture.detectChanges();
    expect(el.querySelector('.json-code-error')?.textContent?.trim()).toBe('JSON inválido');
    expect(area.getAttribute('aria-invalid')).toBe('true');
  });

  it('with `autoGrow` fits the editor to its content and refits when the value changes', () => {
    let contentHeight = 300;
    vi.spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get').mockImplementation(() => contentHeight);
    expect(el.classList.contains('is-fill')).toBe(false);

    fixture.componentRef.setInput('autoGrow', true);
    fixture.detectChanges();
    const area = el.querySelector('textarea') as HTMLTextAreaElement;
    expect(el.classList.contains('is-fill')).toBe(true);
    expect(area.style.height).toBe('300px');

    contentHeight = 520;
    fixture.componentRef.setInput('value', '{\n  "version": 1,\n  "more": true\n}');
    fixture.detectChanges();
    expect(area.style.height).toBe('520px');
  });

  it('emits `commit` when the editor loses focus', () => {
    const committed = vi.fn();
    fixture.componentInstance.commit.subscribe(committed);
    (el.querySelector('textarea') as HTMLTextAreaElement).dispatchEvent(new Event('blur'));
    expect(committed).toHaveBeenCalledTimes(1);
  });

  it('renders a read-only <pre> without textarea when `readonly`', () => {
    fixture.componentRef.setInput('readonly', true);
    fixture.detectChanges();
    expect(el.querySelector('textarea')).toBeNull();
    expect(el.querySelector('pre.json-code-body')?.textContent).toBe('{\n  "version": 1\n}');
  });

  it('offers «Restablecer» only when modified, and copies the current text', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const restored = vi.fn();
    fixture.componentInstance.restore.subscribe(restored);

    fixture.componentRef.setInput('modified', true);
    fixture.detectChanges();
    const buttons = Array.from(el.querySelectorAll('.json-code-copy')) as HTMLButtonElement[];
    expect(buttons.map(b => b.textContent?.trim())).toEqual(['Restablecer', 'Copiar']);
    buttons[0].click();
    expect(restored).toHaveBeenCalledTimes(1);

    buttons[1].click();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    expect(writeText).toHaveBeenCalledWith('{\n  "version": 1\n}');
    expect(el.querySelectorAll('.json-code-copy')[1].textContent?.trim()).toBe('Copiado');
    vi.advanceTimersByTime(2000);
    fixture.detectChanges();
    expect(el.querySelectorAll('.json-code-copy')[1].textContent?.trim()).toBe('Copiar');
  });

  describe('modo desplegable (`collapsible`)', () => {
    beforeEach(() => {
      fixture.componentRef.setInput('collapsible', true);
      fixture.detectChanges();
    });

    it('empieza plegado con título y subtítulo, sin panel de código', () => {
      expect(el.querySelector('.json-code-disclosure-title')?.textContent?.trim()).toBe('Ver detalle técnico');
      expect(el.querySelector('.json-code-disclosure-caption')?.textContent?.trim()).toBe('Regla DSL v1');
      expect(el.querySelector('.json-code-disclosure-toggle')?.getAttribute('aria-expanded')).toBe('false');
      expect(el.querySelector('.json-code')).toBeNull();
    });

    it('al desplegarse muestra el panel enlazado al botón y vuelve a plegarse', () => {
      const toggle = el.querySelector('.json-code-disclosure-toggle') as HTMLButtonElement;
      toggle.click();
      fixture.detectChanges();
      const panel = el.querySelector('.json-code-disclosure-panel') as HTMLElement;
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(toggle.getAttribute('aria-controls')).toBe(panel.id);
      expect(JSON.parse((panel.querySelector('textarea.json-code-editor') as HTMLTextAreaElement).value)).toEqual({ version: 1 });

      toggle.click();
      fixture.detectChanges();
      expect(el.querySelector('.json-code-disclosure-panel')).toBeNull();
    });

    it('acepta título y subtítulo propios y emite lo que se escribe en el panel', () => {
      fixture.componentRef.setInput('title', 'Regla generada');
      fixture.componentRef.setInput('caption', 'DSL');
      const emitted: string[] = [];
      fixture.componentInstance.valueChange.subscribe(v => emitted.push(v));
      (el.querySelector('.json-code-disclosure-toggle') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(el.querySelector('.json-code-disclosure-title')?.textContent?.trim()).toBe('Regla generada');
      const editor = el.querySelector('textarea.json-code-editor') as HTMLTextAreaElement;
      editor.value = '{"version":2}';
      editor.dispatchEvent(new Event('input'));
      expect(emitted).toEqual(['{"version":2}']);
    });
  });
});
