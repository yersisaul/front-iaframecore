import { Signal, computed, signal } from '@angular/core';

export interface CanvasHistory<TSnapshot> {
  readonly undoStack: Signal<TSnapshot[]>;
  readonly redoStack: Signal<TSnapshot[]>;
  readonly canUndo: Signal<boolean>;
  readonly canRedo: Signal<boolean>;
  push(snapshot: TSnapshot): void;
  undo(currentSnapshot: TSnapshot): TSnapshot | null;
  redo(currentSnapshot: TSnapshot): TSnapshot | null;
  clear(): void;
}

/**
 * Pila genérica de deshacer/rehacer para el lienzo con límite acotado de pasos.
 */
export function createCanvasHistory<TSnapshot>(
  limit: number,
  isLocked: () => boolean
): CanvasHistory<TSnapshot> {
  const undoStack = signal<TSnapshot[]>([]);
  const redoStack = signal<TSnapshot[]>([]);

  return {
    undoStack: undoStack.asReadonly(),
    redoStack: redoStack.asReadonly(),
    canUndo: computed(() => !isLocked() && undoStack().length > 0),
    canRedo: computed(() => !isLocked() && redoStack().length > 0),

    push(snapshot: TSnapshot): void {
      undoStack.update(stack => [...stack.slice(-(limit - 1)), snapshot]);
      redoStack.set([]);
    },

    undo(currentSnapshot: TSnapshot): TSnapshot | null {
      if (isLocked()) return null;
      const stack = undoStack();
      if (stack.length === 0) return null;
      const prev = stack[stack.length - 1];
      redoStack.update(r => [...r, currentSnapshot]);
      undoStack.set(stack.slice(0, -1));
      return prev;
    },

    redo(currentSnapshot: TSnapshot): TSnapshot | null {
      if (isLocked()) return null;
      const stack = redoStack();
      if (stack.length === 0) return null;
      const next = stack[stack.length - 1];
      undoStack.update(u => [...u, currentSnapshot]);
      redoStack.set(stack.slice(0, -1));
      return next;
    },

    clear(): void {
      undoStack.set([]);
      redoStack.set([]);
    }
  };
}

