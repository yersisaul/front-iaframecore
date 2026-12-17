import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fitHorizontally, keepFloatingPanelsInView } from './floating-panel-fit.util';

const rect = (left: number, width: number, top = 100, height = 200) => ({
  left, width, top, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({})
}) as DOMRect;

const flushMutations = () => new Promise(resolve => setTimeout(resolve));

describe('fitHorizontally', () => {
  const bounds = { left: 248, right: 1272 };

  it('leaves a panel that fits where it is', () => {
    expect(fitHorizontally(400, 380, bounds)).toEqual({ shiftX: 0, maxWidth: null });
  });

  it('moves right a panel hidden behind the sidebar', () => {
    expect(fitHorizontally(100, 380, bounds)).toEqual({ shiftX: 148, maxWidth: null });
  });

  it('moves left a panel past the right edge', () => {
    expect(fitHorizontally(1100, 380, bounds)).toEqual({ shiftX: -208, maxWidth: null });
  });

  it('narrows a panel wider than the area and aligns it to the left edge', () => {
    expect(fitHorizontally(100, 1200, bounds)).toEqual({ shiftX: 148, maxWidth: 1024 });
  });
});

describe('keepFloatingPanelsInView', () => {
  let root: HTMLElement;
  let main: HTMLElement;
  let stop: () => void;

  const panel = (className: string, box: DOMRect, parent: HTMLElement = main) => {
    const el = document.createElement('div');
    el.className = className;
    el.getBoundingClientRect = () => box;
    parent.appendChild(el);
    return el;
  };

  beforeEach(() => {
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1280 });
    root = document.createElement('div');
    main = document.createElement('main');
    main.getBoundingClientRect = () => rect(240, 1040, 0, 768);
    root.appendChild(main);
    document.body.appendChild(root);
    stop = keepFloatingPanelsInView(root, { boundary: main });
  });

  afterEach(() => {
    stop();
    root.remove();
    vi.restoreAllMocks();
  });

  it('keeps an opened filter menu out from behind the sidebar', async () => {
    const menu = panel('filter-dropdown-menu dropdown-fechas', rect(100, 380));
    await flushMutations();
    expect(menu.style.translate).toBe('148px');
  });

  it('uses the window edges for panels outside the content area', async () => {
    const menu = panel('filter-dropdown-menu', rect(1100, 380), root);
    await flushMutations();
    expect(menu.style.translate).toBe('-208px');
  });

  it('fits a dropdown shown by toggling its class', async () => {
    const menu = panel('dropdown-menu', rect(1100, 380));
    await flushMutations();
    expect(menu.style.translate).toBe('');

    menu.classList.add('show');
    await flushMutations();
    expect(menu.style.translate).toBe('-208px');
  });

  it('adjusts nested popovers inside an opened panel', async () => {
    const wrapper = document.createElement('div');
    const calendar = document.createElement('div');
    calendar.className = 'custom-calendar-popover';
    calendar.getBoundingClientRect = () => rect(150, 280);
    wrapper.appendChild(calendar);
    main.appendChild(wrapper);
    await flushMutations();
    expect(calendar.style.translate).toBe('98px');
  });

  it('does not touch closed or hidden panels', async () => {
    const menu = panel('filter-dropdown-menu', rect(0, 0, 0, 0));
    await flushMutations();
    expect(menu.style.translate).toBe('');
  });

  it('limits the height of a scrollable panel cut by the bottom edge', async () => {
    const menu = panel('filter-dropdown-menu', rect(400, 220, 600, 300));
    menu.style.overflowY = 'auto';
    await flushMutations();
    expect(menu.style.maxHeight).toBe(`${window.innerHeight - 8 - 600}px`);
  });

  it('fits again when the window is resized', async () => {
    let box = rect(400, 380);
    const menu = panel('filter-dropdown-menu', box);
    menu.getBoundingClientRect = () => box;
    await flushMutations();
    expect(menu.style.translate).toBe('');

    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => { cb(0); return 1; });
    box = rect(1000, 380);
    window.dispatchEvent(new Event('resize'));
    expect(menu.style.translate).toBe('-108px');
  });

  it('stops adjusting once stopped', async () => {
    stop();
    const menu = panel('filter-dropdown-menu', rect(100, 380));
    await flushMutations();
    expect(menu.style.translate).toBe('');
  });
});
