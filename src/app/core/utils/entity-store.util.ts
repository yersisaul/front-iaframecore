import { Signal, WritableSignal, signal } from '@angular/core';
import { HighlightIds, createHighlightIds } from './highlight-ids.util';

export interface EntityStoreOptions<T> {
  getId: (item: T) => string;
  newHighlightMs?: number;
  updatedHighlightMs?: number;
  deletingHighlightMs?: number;
  statusHighlightMs?: number;
}

export interface UpsertEntityOptions {
  /** Dónde insertar un elemento nuevo (`'start'` al inicio, `'end'` al final). Por defecto `'end'`. */
  insertAt?: 'start' | 'end';
  /** Si es `true`, al actualizar fusiona `{ ...existing, ...incoming }`. */
  mergeExisting?: boolean;
  /** Si es `false`, no inserta cuando no existe todavía (útil al filtrar por un host distinto). */
  allowInsert?: boolean;
  /** Si es `true`, marca automáticamente como actualizado o nuevo según corresponda. */
  highlight?: boolean;
}

export interface EntityStore<T> {
  readonly items: WritableSignal<T[]>;
  readonly newIds: Signal<Set<string>>;
  readonly updatedIds: Signal<Set<string>>;
  readonly deletingIds: Signal<Set<string>>;
  readonly activeStatusIds: Signal<Set<string>>;
  readonly inactiveStatusIds: Signal<Set<string>>;
  markNew(id: string): void;
  markUpdated(id: string): void;
  markDeleting(id: string): void;
  markStatusActive(id: string): void;
  markStatusInactive(id: string): void;
  upsert(item: T, options?: UpsertEntityOptions): boolean;
  insertIfAbsent(item: T, insertAt?: 'start' | 'end'): boolean;
  patch(id: string, changes: Partial<T>): boolean;
  patchWhere(predicate: (item: T) => boolean, updater: (item: T) => T): void;
  remove(id: string): void;
}

/**
 * Contenedor reactivo reutilizable para entidades en memoria: centraliza la lista,
 * operaciones `*Local` (`upsert`, `insertIfAbsent`, `patch`, `patchWhere`, `remove`)
 * y los conjuntos de IDs resaltados temporalmente para animaciones de UI.
 */
export function createEntityStore<T>(options: EntityStoreOptions<T>): EntityStore<T> {
  const {
    getId,
    newHighlightMs = 1000,
    updatedHighlightMs = 1000,
    deletingHighlightMs = 1000,
    statusHighlightMs = 1200
  } = options;

  const items = signal<T[]>([]);
  const newHighlight: HighlightIds = createHighlightIds(newHighlightMs);
  const updatedHighlight: HighlightIds = createHighlightIds(updatedHighlightMs);
  const deletingHighlight: HighlightIds = createHighlightIds(deletingHighlightMs);
  const activeStatusHighlight: HighlightIds = createHighlightIds(statusHighlightMs);
  const inactiveStatusHighlight: HighlightIds = createHighlightIds(statusHighlightMs);

  return {
    items,
    newIds: newHighlight.ids,
    updatedIds: updatedHighlight.ids,
    deletingIds: deletingHighlight.ids,
    activeStatusIds: activeStatusHighlight.ids,
    inactiveStatusIds: inactiveStatusHighlight.ids,
    markNew: (id: string) => newHighlight.mark(id),
    markUpdated: (id: string) => updatedHighlight.mark(id),
    markDeleting: (id: string) => deletingHighlight.mark(id),
    markStatusActive: (id: string) => activeStatusHighlight.mark(id),
    markStatusInactive: (id: string) => inactiveStatusHighlight.mark(id),

    upsert(item: T, upsertOptions: UpsertEntityOptions = {}): boolean {
      const { insertAt = 'end', mergeExisting = false, allowInsert = true, highlight = false } = upsertOptions;
      const targetId = getId(item);
      let existed = false;

      items.update(list => {
        const idx = list.findIndex(existing => getId(existing) === targetId);
        if (idx !== -1) {
          existed = true;
          const copy = [...list];
          copy[idx] = mergeExisting ? { ...list[idx], ...item } : item;
          return copy;
        }
        if (!allowInsert) {
          return list;
        }
        return insertAt === 'start' ? [item, ...list] : [...list, item];
      });

      if (highlight) {
        if (existed) {
          updatedHighlight.mark(targetId);
        } else {
          newHighlight.mark(targetId);
        }
      }
      return existed;
    },

    insertIfAbsent(item: T, insertAt: 'start' | 'end' = 'start'): boolean {
      const targetId = getId(item);
      let inserted = false;
      items.update(list => {
        if (list.some(existing => getId(existing) === targetId)) {
          return list;
        }
        inserted = true;
        return insertAt === 'start' ? [item, ...list] : [...list, item];
      });
      return inserted;
    },

    patch(id: string, changes: Partial<T>): boolean {
      let found = false;
      items.update(list =>
        list.map(item => {
          if (getId(item) === id) {
            found = true;
            return { ...item, ...changes };
          }
          return item;
        })
      );
      return found;
    },

    patchWhere(predicate: (item: T) => boolean, updater: (item: T) => T): void {
      items.update(list => list.map(item => (predicate(item) ? updater(item) : item)));
    },

    remove(id: string): void {
      items.update(list => list.filter(item => getId(item) !== id));
    }
  };
}

/**
 * Reemplaza o mezcla la porción de entidades perteneciente a un host en un `EntityStore`,
 * respetando si la vista está en modo global (`activeHostFingerprint === null`) o filtrada por host.
 */
export function applyHostEntitySlice<T>(
  store: EntityStore<T>,
  hostItems: T[],
  activeHostFingerprint: WritableSignal<string | null>,
  hostFingerprint: string,
  getHostFingerprint: (item: T) => string,
  getId: (item: T) => string,
  animateNew: boolean
): void {
  const isHostMode = activeHostFingerprint() === hostFingerprint;
  const oldIds = animateNew ? new Set(store.items().map(getId)) : null;

  if (isHostMode) {
    store.items.set(hostItems);
  } else if (activeHostFingerprint() === null) {
    store.items.update(current => {
      const others = current.filter(item => getHostFingerprint(item) !== hostFingerprint);
      return [...others, ...hostItems];
    });
  } else {
    activeHostFingerprint.set(hostFingerprint);
    store.items.set(hostItems);
  }

  if (animateNew && oldIds) {
    for (const item of hostItems) {
      const id = getId(item);
      if (!oldIds.has(id)) {
        store.markNew(id);
      }
    }
  }
}

