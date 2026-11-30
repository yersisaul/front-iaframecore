import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHighlightIds } from './highlight-ids.util';

describe('createHighlightIds', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('resalta el id durante el tiempo indicado', () => {
    const highlight = createHighlightIds(1000);
    highlight.mark('a');
    expect(highlight.ids().has('a')).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(highlight.ids().has('a')).toBe(false);
  });

  it('marcar de nuevo el mismo id reinicia su tiempo en lugar de quitarlo antes', () => {
    const highlight = createHighlightIds(1000);
    highlight.mark('a');
    vi.advanceTimersByTime(800);
    highlight.mark('a');
    vi.advanceTimersByTime(800);
    expect(highlight.ids().has('a')).toBe(true);
    vi.advanceTimersByTime(200);
    expect(highlight.ids().has('a')).toBe(false);
  });

  it('cada id lleva su propio tiempo', () => {
    const highlight = createHighlightIds(1000);
    highlight.mark('a');
    vi.advanceTimersByTime(500);
    highlight.mark('b');
    vi.advanceTimersByTime(500);
    expect([...highlight.ids()]).toEqual(['b']);
  });
});
