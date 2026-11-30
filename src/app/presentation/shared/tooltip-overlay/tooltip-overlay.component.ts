import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import {
  computeTooltipPosition,
  ResolvedTooltipPlacement,
  splitTooltipContent,
  TooltipPlacement
} from '../../../core/utils/tooltip-position.util';

interface StashedTitleEntry {
  el: HTMLElement;
  value: string;
}

const SHOW_DELAY_MS = 180;
const WARMUP_DELAY_MS = 40;
const WARMUP_WINDOW_MS = 350;
const HIDE_DELAY_MS = 80;
const OFFSET_PX = 10;
const VIEWPORT_MARGIN_PX = 10;

@Component({
  selector: 'app-tooltip-overlay',
  standalone: true,
  imports: [],
  templateUrl: './tooltip-overlay.component.html',
  styleUrl: './tooltip-overlay.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TooltipOverlayComponent {
  private readonly document = inject(DOCUMENT);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);

  private readonly overlayRef = viewChild<ElementRef<HTMLDivElement>>('overlay');

  readonly visible = signal<boolean>(false);
  readonly measuring = signal<boolean>(false);
  readonly text = signal<string>('');
  readonly hint = signal<string>('');
  readonly placement = signal<ResolvedTooltipPlacement>('top');
  readonly topPx = signal<number>(0);
  readonly leftPx = signal<number>(0);
  readonly arrowLeftPx = signal<number | null>(null);
  readonly arrowTopPx = signal<number | null>(null);

  private activeTarget: HTMLElement | null = null;
  private activeRawText = '';
  private stashedTitles: StashedTitleEntry[] = [];
  private showTimer: ReturnType<typeof setTimeout> | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private lastHiddenAt = 0;

  constructor() {
    const doc = this.document;
    const win = doc.defaultView;

    const onPointerOver = (ev: Event) => {
      const pointerEv = ev as PointerEvent;
      if (pointerEv.pointerType === 'touch') return;
      const target = this.findTooltipTarget(ev.target);
      if (target && target !== this.activeTarget) {
        this.scheduleShow(target);
      }
    };

    const onPointerOut = (ev: Event) => {
      if (!this.activeTarget) return;
      const mouseEv = ev as MouseEvent;
      const related = mouseEv.relatedTarget as Node | null;
      if (related && this.activeTarget.contains(related)) return;
      this.scheduleHide();
    };

    const onFocusIn = (ev: FocusEvent) => {
      const target = this.findTooltipTarget(ev.target);
      if (target) {
        this.stashTitlesForTarget(target);
        this.showNow(target);
      }
    };

    const onFocusOut = (ev: FocusEvent) => {
      if (!this.activeTarget) return;
      const related = ev.relatedTarget as Node | null;
      if (related && this.activeTarget.contains(related)) return;
      this.scheduleHide();
    };

    const onDismiss = () => {
      this.hideImmediately();
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        this.hideImmediately();
      }
    };

    const onScrollOrResize = () => {
      if (!this.activeTarget) return;
      if (!this.activeTarget.isConnected) {
        this.hideImmediately();
        return;
      }
      if (this.visible()) {
        this.reposition(this.activeTarget);
      }
    };

    doc.addEventListener('pointerover', onPointerOver, true);
    doc.addEventListener('pointerout', onPointerOut, true);
    doc.addEventListener('focusin', onFocusIn, true);
    doc.addEventListener('focusout', onFocusOut, true);
    doc.addEventListener('pointerdown', onDismiss, true);
    doc.addEventListener('keydown', onKeyDown, true);
    win?.addEventListener('scroll', onScrollOrResize, true);
    win?.addEventListener('resize', onScrollOrResize);

    this.destroyRef.onDestroy(() => {
      this.clearTimers();
      this.restoreStashedTitles();
      doc.removeEventListener('pointerover', onPointerOver, true);
      doc.removeEventListener('pointerout', onPointerOut, true);
      doc.removeEventListener('focusin', onFocusIn, true);
      doc.removeEventListener('focusout', onFocusOut, true);
      doc.removeEventListener('pointerdown', onDismiss, true);
      doc.removeEventListener('keydown', onKeyDown, true);
      win?.removeEventListener('scroll', onScrollOrResize, true);
      win?.removeEventListener('resize', onScrollOrResize);
    });
  }

  private findTooltipTarget(rawNode: EventTarget | null): HTMLElement | null {
    if (!rawNode || typeof rawNode !== 'object' || !('parentElement' in rawNode)) {
      return null;
    }

    let curr: Element | null = rawNode as Element;
    while (curr) {
      const tag = curr.tagName?.toUpperCase();
      if (tag === 'IFRAME' || curr.hasAttribute('data-native-title-preserve')) {
        return null;
      }

      const isInsideSvg = tag === 'SVG' || !!curr.closest('svg');
      if (!isInsideSvg) {
        const htmlEl = curr as HTMLElement;
        const explicitData = htmlEl.getAttribute('data-tooltip')?.trim();
        if (explicitData) return htmlEl;

        const nativeTitle = htmlEl.getAttribute('title')?.trim();
        if (nativeTitle) return htmlEl;

        if (htmlEl === this.activeTarget && this.activeRawText) {
          return htmlEl;
        }
      }

      curr = curr.parentElement;
    }

    return null;
  }

  private readTargetRawText(target: HTMLElement): string {
    const fromData = target.getAttribute('data-tooltip')?.trim();
    if (fromData) return fromData;

    const fromTitle = target.getAttribute('title')?.trim();
    if (fromTitle) return fromTitle;

    if (target === this.activeTarget && this.activeRawText) {
      return this.activeRawText;
    }
    return '';
  }

  /**
   * Oculta temporalmente el atributo `title` del elemento activo y sus ancestros
   * para impedir que el navegador/Nx Witness muestre su tooltip nativo negro encima.
   */
  private stashTitlesForTarget(target: HTMLElement): void {
    const nextText = this.readTargetRawText(target);
    this.restoreStashedTitles();

    this.activeTarget = target;
    this.activeRawText = nextText;

    let curr: HTMLElement | null = target;
    while (curr) {
      const tag = curr.tagName?.toUpperCase();
      if (tag !== 'SVG' && tag !== 'IFRAME' && !curr.hasAttribute('data-native-title-preserve')) {
        if (curr.hasAttribute('title')) {
          const val = curr.getAttribute('title') ?? '';
          this.stashedTitles.push({ el: curr, value: val });
          curr.removeAttribute('title');
        }
      }
      curr = curr.parentElement;
    }
  }

  private restoreStashedTitles(): void {
    for (const entry of this.stashedTitles) {
      if (entry.el.isConnected && !entry.el.hasAttribute('title')) {
        entry.el.setAttribute('title', entry.value);
      }
    }
    this.stashedTitles = [];
  }

  private scheduleShow(target: HTMLElement): void {
    this.clearTimers();
    this.stashTitlesForTarget(target);

    const recentlyVisible = Date.now() - this.lastHiddenAt < WARMUP_WINDOW_MS;
    const delayAttr = target.getAttribute('data-tooltip-delay');
    const parsedDelay = delayAttr !== null ? Number(delayAttr) : NaN;
    const delay = recentlyVisible
      ? WARMUP_DELAY_MS
      : (Number.isFinite(parsedDelay) ? Math.max(0, parsedDelay) : SHOW_DELAY_MS);

    this.showTimer = setTimeout(() => {
      if (this.activeTarget === target && target.isConnected) {
        this.showNow(target);
      }
    }, delay);
  }

  private showNow(target: HTMLElement): void {
    const rawText = this.readTargetRawText(target);
    if (!rawText) {
      this.hideImmediately();
      return;
    }

    const parts = splitTooltipContent(rawText, target.getAttribute('data-tooltip-hint'));
    if (!parts.text) {
      this.hideImmediately();
      return;
    }

    this.text.set(parts.text);
    this.hint.set(parts.hint);
    this.measuring.set(true);
    this.visible.set(false);
    this.cdr.detectChanges();

    this.reposition(target);

    this.measuring.set(false);
    this.visible.set(true);
    this.cdr.detectChanges();
  }

  private scheduleHide(): void {
    this.clearTimers();
    this.hideTimer = setTimeout(() => this.hideImmediately(), HIDE_DELAY_MS);
  }

  private hideImmediately(): void {
    this.clearTimers();
    this.restoreStashedTitles();

    if (this.visible()) {
      this.lastHiddenAt = Date.now();
    }
    this.visible.set(false);
    this.measuring.set(false);
    this.activeTarget = null;
    this.activeRawText = '';
    this.cdr.detectChanges();
  }

  private clearTimers(): void {
    if (this.showTimer !== null) {
      clearTimeout(this.showTimer);
      this.showTimer = null;
    }
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private reposition(target: HTMLElement): void {
    const overlayEl = this.overlayRef()?.nativeElement;
    const win = this.document.defaultView;
    if (!overlayEl || !win) return;

    const targetRect = target.getBoundingClientRect();
    const tooltipRect = overlayEl.getBoundingClientRect();
    const preferred = (target.getAttribute('data-tooltip-placement') as TooltipPlacement) || 'auto';

    const resolved = computeTooltipPosition(
      targetRect,
      { width: tooltipRect.width, height: tooltipRect.height },
      { width: win.innerWidth, height: win.innerHeight },
      preferred,
      { offsetPx: OFFSET_PX, viewportMarginPx: VIEWPORT_MARGIN_PX }
    );

    this.topPx.set(resolved.top);
    this.leftPx.set(resolved.left);
    this.placement.set(resolved.placement);
    this.arrowLeftPx.set(resolved.arrowLeftPx);
    this.arrowTopPx.set(resolved.arrowTopPx);
  }
}

