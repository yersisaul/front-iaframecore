import { Signal, signal } from '@angular/core';

/** Ids resaltados temporalmente (alta, cambio o baja recién recibidos) para animar su tarjeta o fila. */
export interface HighlightIds {
  readonly ids: Signal<Set<string>>;
  /** Resalta el id durante el tiempo configurado; si ya estaba resaltado, el tiempo vuelve a empezar. */
  mark(id: string): void;
}

export function createHighlightIds(durationMs: number): HighlightIds {
  const ids = signal<Set<string>>(new Set());
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  return {
    ids: ids.asReadonly(),
    mark(id: string): void {
      clearTimeout(timers.get(id));
      ids.update(current => new Set(current).add(id));
      timers.set(
        id,
        setTimeout(() => {
          timers.delete(id);
          ids.update(current => {
            const next = new Set(current);
            next.delete(id);
            return next;
          });
        }, durationMs)
      );
    }
  };
}
