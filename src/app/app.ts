import { Component, signal, inject, effect, untracked, ElementRef, viewChild } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { WebsocketService } from './core/services/websocket.service';
import { AuthTransitionService } from './core/services/auth-transition.service';
import { AppEnvironment } from './core/config/app-environment';
import { TooltipOverlayComponent } from './presentation/shared/tooltip-overlay/tooltip-overlay.component';

/** Trazos vectoriales del Azor (sistema de coordenadas del SVG de 1025 px) para la transición del login. */
const AZOR_WING_PATH = `
    M 496.348 986.258 C 416.994 975.201 6.37543 896.233 150.32 597.186 C 206.552 480.363 437.643 342.068 543.478 300.412 L 615.907 279.536 C 659.038 264.498 723.375 307.395 658.056 361.082 C 667.835 306.475 663.228 306.764 629.188 308.896 C 614.797 309.798 595.147 311.029 569.099 308.581 C 537.299 326.416 475.705 390.091 465.824 499.682 C 435.045 520.182 407.381 547.111 385.001 579.977 C 297.828 707.995 323.848 877.613 443.118 958.829 C 460.017 970.337 477.882 979.452 496.348 986.258 Z
  `;

const AZOR_HEAD_PATH = `
    M 658.103 361.043 C 658.056 361.105 658.009 361.168 657.961 361.23 C 809.232 340.102 767.849 275.119 685.672 174.855 C 707.443 126.032 611.883 18.8 464.305 22.568 C 316.727 26.3359 159.991 238.178 100.07 343.628 C 110.014 334.993 139.791 314.583 179.354 302.024 C 146.123 322.957 72.7528 381.936 45.1212 450.386 C 15.4734 523.832 -41.2758 768.898 266.587 915.105 C 158.598 858.295 71.6623 760.598 150.32 597.186 C 206.552 480.362 437.643 342.068 543.478 300.412 L 615.907 279.536 C 659.027 264.502 723.344 307.374 658.103 361.043 Z
    M 488.626 166.329 C 523.614 189.284 547.367 203.198 563.895 211.326 C 581.246 219.859 579.648 224.411 560.316 224.762 C 506.388 225.744 476.69 213.901 457.091 195.579 C 441.75 181.239 471.068 154.809 488.626 166.329 Z
  `;

const AZOR_BODY_PATH = `
    M 466.752 499.066 C 435.601 519.641 407.606 546.78 385.001 579.976 C 297.828 707.995 323.847 877.613 443.117 958.829 C 549.693 1031.4 694.663 1008.83 786.511 911.865 C 714.52 941.042 629.749 934.838 560.726 887.837 C 497.246 844.61 460.992 776.348 456.177 705.238 C 470.605 764.819 505.188 818.351 558.177 854.434 C 677.447 935.65 844.803 897.709 931.976 769.69 C 976.061 704.949 991.197 629.569 979.963 560.364 C 999.663 515.273 1007.24 467.385 1003.43 421.406 C 997.11 461.562 982.022 500.987 957.623 536.818 C 869.405 666.371 692.867 699.879 563.314 611.661 C 520.147 582.267 487.643 543.066 466.752 499.066 Z
    M 937.076 677.868 C 960.724 643.139 974.044 604.425 977.727 565.357 C 970.808 580.432 962.519 595.172 952.832 609.397 C 865.659 737.416 698.303 775.357 579.033 694.141 C 552.855 676.315 531.169 654.23 514.186 629.261 C 531.147 673.251 561.194 712.712 603.113 741.257 C 712.839 815.974 862.359 787.593 937.076 677.868 Z
  `;

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, TooltipOverlayComponent],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  private websocketService = inject(WebsocketService);
  protected readonly authTransitionService = inject(AuthTransitionService);
  protected readonly title = signal('iaframecore');
  readonly appVersion = AppEnvironment.version;

  private portalCanvas = viewChild<ElementRef<HTMLCanvasElement>>('portalCanvas');

  /** Path2D del Azor: se crean la primera vez que se anima (no en cada arranque de la app). */
  private azorPaths: { wing: Path2D; head: Path2D; body: Path2D } | null = null;

  private loginBackdrop = viewChild<ElementRef<HTMLDivElement>>('loginBackdrop');

  private animFrameId: number | null = null;

  constructor() {
    effect(() => {
      if (this.authTransitionService.isZoomTransitioning()) {
        untracked(() => this.runNativeVectorZoom());
      } else {
        if (this.animFrameId !== null) {
          cancelAnimationFrame(this.animFrameId);
          this.animFrameId = null;
        }
        const canvas = this.portalCanvas()?.nativeElement;
        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
        const backdrop = this.loginBackdrop()?.nativeElement;
        if (backdrop) {
          backdrop.style.maskImage = '';
          backdrop.style.webkitMaskImage = '';
          backdrop.style.opacity = '0';
        }
      }
    });
  }

  /**
   * Motor de renderizado vectorial continuo en 2 fases con Canvas2D y aceleración por GPU:
   * 1) `holding`: enfoca el Azor manteniendo el backdrop opaco mientras el destino carga/pinta.
   * 2) `revealing`: abre el ojo desde la escala actual revelando el panel ya montado.
   */
  private runNativeVectorZoom(): void {
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }

    const backdropEl = this.loginBackdrop()?.nativeElement;
    if (backdropEl) {
      backdropEl.style.maskImage = '';
      backdropEl.style.webkitMaskImage = '';
      backdropEl.style.opacity = '1';
    }

    const canvas = this.portalCanvas()?.nativeElement;
    if (!canvas) return;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    this.azorPaths ??= {
      wing: new Path2D(AZOR_WING_PATH),
      head: new Path2D(AZOR_HEAD_PATH),
      body: new Path2D(AZOR_BODY_PATH)
    };
    const paths = this.azorPaths;

    const dpr = window.devicePixelRatio || 1;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    canvas.width = vw * dpr;
    canvas.height = vh * dpr;

    const minHoldMs = Math.max(1, this.authTransitionService.minHoldMs());
    const revealDurationMs = Math.max(100, this.authTransitionService.revealDurationMs());
    const holdStartedAt = performance.now();

    const params = this.authTransitionService.transformParams();
    const startDy = params.dy || 0;
    const startScale = params.s0 || (92 / Math.min(vw, vh));
    const holdScale = Math.max(startScale * 3.2, 0.34);
    const targetScale = 90;

    const fullSize = Math.min(vw, vh);
    const eyeSvgX = 512.5;
    const eyeSvgY = 192.5;

    const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);
    const easeInOutCubic = (t: number): number =>
      t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    let revealStartedAt: number | null = null;
    let revealStartScale = holdScale;
    let revealStartDy = 0;
    let lastScale = startScale;
    let lastDy = startDy;

    const render = (currentTime: number) => {
      const phase = this.authTransitionService.phase();
      if (phase === 'idle') {
        this.animFrameId = null;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }

      let curDy = 0;
      let curScale = holdScale;
      let backdropOpacity = 1;
      let azorOpacity = 1;
      let revealProgress = 0;
      let revealEased = 0;

      if (phase === 'holding') {
        const holdElapsed = Math.max(0, currentTime - holdStartedAt);
        if (holdElapsed <= minHoldMs) {
          const focusEased = easeOutCubic(Math.min(holdElapsed / minHoldMs, 1));
          curDy = startDy * (1 - focusEased);
          curScale = startScale + (holdScale - startScale) * focusEased;
        } else {
          // Respiración sutil mientras termina de cargar/pintar el panel en caché fría
          const pulseElapsed = holdElapsed - minHoldMs;
          curDy = 0;
          curScale = holdScale * (1 + 0.035 * Math.sin(pulseElapsed * 0.0045));
        }
        lastScale = curScale;
        lastDy = curDy;
      } else {
        if (revealStartedAt === null) {
          revealStartedAt = currentTime;
          revealStartScale = lastScale;
          revealStartDy = lastDy;
        }
        revealProgress = Math.min(Math.max(0, (currentTime - revealStartedAt) / revealDurationMs), 1);
        revealEased = easeInOutCubic(revealProgress);

        curDy = revealStartDy * (1 - revealEased);
        curScale = revealStartScale + (targetScale - revealStartScale) * revealEased;

        // 1. El fondo del login desaparece PRIMERO (entre 35% y 65% de la apertura)
        if (revealProgress > 0.35) {
          backdropOpacity = Math.max(0, Math.cos((revealProgress - 0.35) / 0.30 * Math.PI / 2));
        }

        // 2. El logo del Azor permanece visible y desaparece DESPUÉS (entre 70% y 95%)
        if (revealProgress > 0.70) {
          azorOpacity = Math.max(0, Math.cos((revealProgress - 0.70) / 0.25 * Math.PI / 2));
        }
      }

      // Posición concéntrica del ojo: siempre centrado horizontalmente en el viewport
      const screenEyeX = vw / 2;
      const screenEyeY = (vh - fullSize) / 2 + fullSize * (eyeSvgY / 1025) + curDy;

      // Máscara del ojo: opaca durante 'holding', apertura radial progresiva en 'revealing'
      const backdrop = this.loginBackdrop()?.nativeElement;
      if (backdrop) {
        if (phase === 'holding') {
          backdrop.style.maskImage = '';
          backdrop.style.webkitMaskImage = '';
          backdrop.style.opacity = '1';
        } else {
          const baseRx = 72;
          const baseRy = 40;

          const expansionMultiplier = 1 + revealEased * 1.5;
          const rx = Math.max(0, baseRx * curScale * expansionMultiplier);

          const morphProgress = Math.min(revealEased * 1.8, 1);
          const morphRy = baseRy + (baseRx - baseRy) * morphProgress;
          const ry = Math.max(0, morphRy * curScale * expansionMultiplier);

          const maskVal = `radial-gradient(ellipse ${rx}px ${ry}px at ${screenEyeX}px ${screenEyeY}px, transparent 0%, transparent 60%, rgba(0, 0, 0, 0.4) 85%, black 100%)`;
          backdrop.style.maskImage = maskVal;
          backdrop.style.webkitMaskImage = maskVal;
          backdrop.style.opacity = String(backdropOpacity);
        }
      }

      // Renderizado vectorial en Canvas del Azor
      ctx.save();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.scale(dpr, dpr);
      ctx.globalAlpha = azorOpacity;

      ctx.translate(screenEyeX, screenEyeY);
      ctx.scale(curScale, curScale);
      ctx.translate(-eyeSvgX, -eyeSvgY);

      ctx.fillStyle = '#5b78a7';
      ctx.fill(paths.wing);

      ctx.fillStyle = '#f8fafc';
      ctx.fill(paths.head, 'evenodd');

      ctx.fillStyle = '#f8fafc';
      ctx.fill(paths.body, 'evenodd');

      ctx.restore();

      if (phase === 'holding' || revealProgress < 1) {
        this.animFrameId = requestAnimationFrame(render);
      } else {
        this.animFrameId = null;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        this.authTransitionService.completeTransition();
      }
    };

    // Pintar fotograma 0 de inmediato
    render(holdStartedAt);
  }
}
