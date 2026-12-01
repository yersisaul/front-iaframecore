import {
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  inject,
  input,
  output,
  signal,
  viewChild
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Subscription, timer } from 'rxjs';

import { copyToClipboard } from '../../../core/utils/clipboard.util';

let nextDisclosureId = 0;

/** Tiempo que el botón muestra «Copiado» antes de volver a «Copiar». */
const COPIED_FEEDBACK_MS = 2000;

/** JSON indentado a 2 espacios para mostrarlo o editarlo (`{}` si no hay valor). */
export function formatJson(value: unknown): string {
  return JSON.stringify(value ?? {}, null, 2);
}

/**
 * Panel de código JSON compartido por todas las vistas que muestran o editan un JSON (reglas DSL y
 * payloads de comandos): barra superior (lenguaje, «Editado», «Restablecer», «Copiar») y cuerpo oscuro
 * en monoespaciado. Es de solo lectura (`readonly`) o un editor que emite el texto tal cual se escribe;
 * la validación es del padre, que devuelve el mensaje por `error`.
 *
 * Con `collapsible` se presenta como un desplegable compacto («Ver detalle técnico» / «Regla DSL v1») que al
 * abrirse muestra el panel: así lo usan las reglas de escena para el detalle técnico de la regla.
 */
@Component({
  selector: 'app-json-code',
  standalone: true,
  imports: [NgTemplateOutlet],
  templateUrl: './json-code.component.html',
  styleUrl: './json-code.component.css',
  host: {
    '[class.is-fill]': 'autoGrow()',
    '[attr.title]': 'null'
  }
})
export class JsonCodeComponent {
  readonly value = input('');
  readonly readonly = input(false);
  /** Mensaje de validación a mostrar bajo el editor. */
  readonly error = input<string | null>(null);
  /** El contenido difiere del original: muestra «Editado» y habilita «Restablecer». */
  readonly modified = input(false);
  readonly inputId = input<string | null>(null);
  readonly ariaLabel = input('Regla DSL v1 en JSON');
  readonly placeholder = input('');
  /** Alto fijo (en filas) cuando no hay `autoGrow`: las vistas con contenido debajo lo usan tal cual. */
  readonly rows = input(13);
  /**
   * El editor crece con su contenido para mostrarse completo, hasta el espacio que le deje el contenedor
   * (que debe ser una columna flex de alto acotado); si no cabe, el propio editor hace scroll interno.
   */
  readonly autoGrow = input(false);
  /** Se muestra plegado, como una fila con título y subtítulo que despliega el panel de código. */
  readonly collapsible = input(false);
  readonly title = input('Ver detalle técnico');
  readonly caption = input('Regla DSL v1');

  readonly valueChange = output<string>();
  /** El editor perdió el foco: momento para que el padre normalice el texto (p. ej. formatear un JSON válido). */
  readonly commit = output<void>();
  readonly restore = output<void>();

  readonly copied = signal(false);
  /** Desplegable abierto (solo con `collapsible`). */
  readonly open = signal(false);
  readonly panelId = `json-code-disclosure-${nextDisclosureId++}`;

  private readonly editor = viewChild<ElementRef<HTMLTextAreaElement>>('editor');
  private copiedReset: Subscription | null = null;

  constructor() {
    // Con `autoGrow`, el editor se ajusta a su contenido cada vez que cambia el texto
    afterRenderEffect(() => {
      const el = this.editor()?.nativeElement;
      this.value();
      if (el && this.autoGrow()) {
        el.style.height = 'auto';
        if (el.scrollHeight > 0) {
          // scrollHeight excluye el borde (box-sizing: border-box)
          el.style.height = `${el.scrollHeight + (el.offsetHeight - el.clientHeight)}px`;
        }
      }
    });
    inject(DestroyRef).onDestroy(() => this.copiedReset?.unsubscribe());
  }

  toggleOpen(): void {
    this.open.update(v => !v);
  }

  copy(event: Event): void {
    event.stopPropagation();
    copyToClipboard(this.value()).then(
      () => {
        this.copied.set(true);
        this.copiedReset?.unsubscribe();
        this.copiedReset = timer(COPIED_FEEDBACK_MS).subscribe(() => this.copied.set(false));
      },
      // El navegador no permitió copiar: el botón se queda en «Copiar»
      () => this.copied.set(false)
    );
  }
}
