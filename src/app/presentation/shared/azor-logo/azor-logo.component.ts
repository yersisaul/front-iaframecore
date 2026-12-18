import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  input,
  viewChild
} from '@angular/core';
import gsap from 'gsap';

const HEAD_OUTER_PATH =
  'M658.103 361.043C658.056 361.105 658.009 361.168 657.961 361.23C809.232 340.102 767.849 275.119 685.672 174.855C707.443 126.032 611.883 18.8 464.305 22.568C316.727 26.3359 159.991 238.178 100.07 343.628C110.014 334.993 139.791 314.583 179.354 302.024C146.123 322.957 72.7528 381.936 45.1212 450.386C15.4734 523.832 -41.2758 768.898 266.587 915.105C158.598 858.295 71.6623 760.598 150.32 597.186C206.552 480.362 437.643 342.068 543.478 300.412L615.907 279.536C659.027 264.502 723.344 307.374 658.103 361.043Z';

const EYE_CUTOUT_PATH =
  'M488.626 166.329C523.614 189.284 547.367 203.198 563.895 211.326C581.246 219.859 579.648 224.411 560.316 224.762C506.388 225.744 476.69 213.901 457.091 195.579C441.75 181.239 471.068 154.809 488.626 166.329Z';

const CHEST_PATH =
  'M496.348 986.258C416.994 975.201 6.37543 896.233 150.32 597.186C206.552 480.363 437.643 342.068 543.478 300.412L615.907 279.536C659.038 264.498 723.375 307.395 658.056 361.082C667.835 306.475 663.228 306.764 629.188 308.896C614.797 309.798 595.147 311.029 569.099 308.581C537.299 326.416 475.705 390.091 465.824 499.682C435.045 520.182 407.381 547.111 385.001 579.977C297.828 707.995 323.848 877.613 443.118 958.829C460.017 970.337 477.882 979.452 496.348 986.258Z';

const PLUMA_1_PATH =
  'M979.963 560.364C999.663 515.273 1007.24 467.385 1003.43 421.406C997.11 461.562 982.022 500.987 957.623 536.818C869.405 666.371 692.867 699.879 563.314 611.661C520.147 582.267 487.643 543.066 466.752 499.066C462 550 480 595 514.186 629.261C531.169 654.23 552.855 676.315 579.033 694.141C698.303 775.357 865.659 737.416 952.832 609.397C962.519 595.172 970.808 580.432 977.727 565.357L979.963 560.364Z';

const PLUMA_2_PATH =
  'M456.177 705.238C470.605 764.819 505.188 818.351 558.177 854.434C677.447 935.65 844.803 897.709 931.976 769.69C976.061 704.949 991.197 629.569 979.963 560.364L977.727 565.357C974.044 604.425 960.724 643.139 937.076 677.868C862.359 787.593 712.839 815.974 603.113 741.257C561.194 712.712 531.147 673.251 514.186 629.261C480 645 458 672 456.177 705.238Z';

const PLUMA_3_PATH =
  'M466.752 499.066C435.601 519.641 407.606 546.78 385.001 579.976C297.828 707.995 323.847 877.613 443.117 958.829C549.693 1031.4 694.663 1008.83 786.511 911.865C714.52 941.042 629.749 934.838 560.726 887.837C497.246 844.61 460.992 776.348 456.177 705.238C468 672 490 648 514.186 629.261C494 588 478 544 466.752 499.066Z';

const FEATHERS_UNION_PATH =
  'M466.752 499.066C435.601 519.641 407.606 546.78 385.001 579.976C297.828 707.995 323.847 877.613 443.117 958.829C549.693 1031.4 694.663 1008.83 786.511 911.865C714.52 941.042 629.749 934.838 560.726 887.837C497.246 844.61 460.992 776.348 456.177 705.238C470.605 764.819 505.188 818.351 558.177 854.434C677.447 935.65 844.803 897.709 931.976 769.69C976.061 704.949 991.197 629.569 979.963 560.364C999.663 515.273 1007.24 467.385 1003.43 421.406C997.11 461.562 982.022 500.987 957.623 536.818C869.405 666.371 692.867 699.879 563.314 611.661C520.147 582.267 487.643 543.066 466.752 499.066ZM937.076 677.868C960.724 643.139 974.044 604.425 977.727 565.357C970.808 580.432 962.519 595.172 952.832 609.397C865.659 737.416 698.303 775.357 579.033 694.141C552.855 676.315 531.169 654.23 514.186 629.261C531.147 673.251 561.194 712.712 603.113 741.257C712.839 815.974 862.359 787.593 937.076 677.868Z';

interface FeatherConfig {
  id: 'pluma-1' | 'pluma-2' | 'pluma-3';
  path: string;
  origin: string;
  entranceRotation: number;
  idleRotation: number;
  idleDuration: number;
  hoverRotation: number;
  attackRotation: number;
}

const FEATHER_CONFIGS: readonly FeatherConfig[] = [
  {
    id: 'pluma-3',
    path: PLUMA_3_PATH,
    origin: '445 730',
    entranceRotation: -8,
    idleRotation: 2.6,
    idleDuration: 2.95,
    hoverRotation: -2,
    attackRotation: -3
  },
  {
    id: 'pluma-2',
    path: PLUMA_2_PATH,
    origin: '460 680',
    entranceRotation: -11,
    idleRotation: -3.2,
    idleDuration: 2.65,
    hoverRotation: 3,
    attackRotation: 4
  },
  {
    id: 'pluma-1',
    path: PLUMA_1_PATH,
    origin: '470 555',
    entranceRotation: -14,
    idleRotation: 4.2,
    idleDuration: 2.2,
    hoverRotation: 6.5,
    attackRotation: 8
  }
];

const FEATHER_STAGGER_ORDER: readonly FeatherConfig[] = [
  FEATHER_CONFIGS[2], // pluma-1 (top)
  FEATHER_CONFIGS[1], // pluma-2 (middle)
  FEATHER_CONFIGS[0]  // pluma-3 (bottom)
];

/**
 * Reusable GSAP-animated Azor SVG brand mark with separated feather layers,
 * masked eye blink, idle aerodynamic tension, 2.5D pointer parallax and attack pose.
 */
@Component({
  selector: 'app-azor-logo',
  standalone: true,
  templateUrl: './azor-logo.component.html',
  styleUrl: './azor-logo.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class AzorLogoComponent {
  private static nextId = 0;

  private readonly destroyRef = inject(DestroyRef);
  private readonly svgHost = viewChild.required<ElementRef<HTMLElement>>('svgHost');
  private readonly svgEl = viewChild.required<ElementRef<SVGSVGElement>>('svgEl');

  readonly uid = `azor-logo-${++AzorLogoComponent.nextId}`;

  readonly size = input<number>(56);
  readonly accentColor = input<string>('#5b78a7');
  readonly interactive = input<boolean>(true);
  readonly animateEntrance = input<boolean>(true);
  readonly enableIdle = input<boolean>(true);
  readonly motionProfile = input<'hero' | 'subtle'>('hero');
  readonly pointerTracking = input<'global' | 'local' | 'none'>('global');
  readonly ariaLabel = input<string>('AZOR');

  protected readonly headOuterPath = HEAD_OUTER_PATH;
  protected readonly eyeCutoutPath = EYE_CUTOUT_PATH;
  protected readonly headWithEyeCutoutPath = `${HEAD_OUTER_PATH} ${EYE_CUTOUT_PATH}`;
  protected readonly chestPath = CHEST_PATH;
  protected readonly feathersUnionPath = FEATHERS_UNION_PATH;
  protected readonly feathers = FEATHER_CONFIGS;

  private mm: gsap.MatchMedia | null = null;
  private idleTl: gsap.core.Timeline | null = null;
  private blinkCall: gsap.core.Tween | null = null;
  private sheenCall: gsap.core.Tween | null = null;
  private intersectionObserver: IntersectionObserver | null = null;
  private cleanupListeners: (() => void)[] = [];

  private isReducedMotion = false;
  private isHovered = false;
  private isInViewport = true;
  private isDocumentHidden = false;
  private isNeutralFrozen = false;
  private lastSheenAt = 0;

  constructor() {
    afterNextRender(() => this.initAnimations());

    this.destroyRef.onDestroy(() => {
      this.cleanup();
    });
  }

  /**
   * Freezes GSAP motion and resets all SVG layers to neutral transforms so external
   * transitions can measure exact bounding coordinates without animation offsets.
   */
  resetToNeutral(): void {
    this.isNeutralFrozen = true;
    this.isHovered = false;
    this.idleTl?.pause(0);
    this.blinkCall?.kill();
    this.blinkCall = null;
    this.sheenCall?.kill();
    this.sheenCall = null;

    const hostEl = this.svgHost()?.nativeElement;
    const svgEl = this.svgEl()?.nativeElement;
    if (!hostEl || !svgEl) return;

    const layers = this.collectAnimatedNodes(hostEl);
    gsap.killTweensOf([svgEl, ...layers]);
    gsap.set(svgEl, { clearProps: 'opacity,transform' });
    gsap.set(layers, {
      x: 0,
      y: 0,
      rotation: 0,
      scale: 1,
      scaleX: 1,
      scaleY: 1,
      opacity: 1
    });

    const sheenBeam = hostEl.querySelector('[data-part="sheen-beam"]');
    if (sheenBeam) {
      gsap.killTweensOf(sheenBeam);
      gsap.set(sheenBeam, { x: 0, opacity: 0 });
    }
  }

  /** Returns the current bounding rect of the inner SVG element. */
  getSvgBoundingRect(): DOMRect | null {
    return this.svgEl()?.nativeElement.getBoundingClientRect() ?? null;
  }

  /** Triggers an aggressive attack lunge and diagonal sheen sweep. */
  triggerAttack(): void {
    const hostEl = this.svgHost()?.nativeElement;
    if (!hostEl || this.isNeutralFrozen || !this.interactive()) return;

    const sheenBeam = hostEl.querySelector('[data-part="sheen-beam"]');
    if (this.isReducedMotion) {
      if (sheenBeam) {
        gsap.fromTo(
          sheenBeam,
          { x: 0, opacity: 0 },
          { opacity: 0.22, duration: 0.14, yoyo: true, repeat: 1, ease: 'power1.out', overwrite: 'auto' }
        );
      }
      return;
    }

    const headPose = hostEl.querySelector('[data-part="cabeza"] [data-layer="cabeza-pose"]');

    if (headPose) {
      const targetRot = this.isHovered ? 4 : 0;
      const targetX = this.isHovered ? 10 : 0;
      const targetY = this.isHovered ? 6 : 0;
      gsap.killTweensOf(headPose);
      gsap
        .timeline()
        .to(headPose, {
          rotation: 6.5,
          x: 16,
          y: 8,
          svgOrigin: '430 340',
          duration: 0.12,
          ease: 'expo.out'
        })
        .to(headPose, {
          rotation: targetRot,
          x: targetX,
          y: targetY,
          svgOrigin: '430 340',
          duration: 0.28,
          ease: 'power3.out'
        });
    }

    for (const cfg of FEATHER_CONFIGS) {
      const featherPose = hostEl.querySelector(`[data-part="${cfg.id}"] [data-layer="pluma-pose"]`);
      if (!featherPose) continue;
      gsap.killTweensOf(featherPose);
      gsap
        .timeline()
        .to(featherPose, {
          rotation: cfg.attackRotation,
          svgOrigin: cfg.origin,
          duration: 0.12,
          ease: 'expo.out'
        })
        .to(featherPose, {
          rotation: this.isHovered ? cfg.hoverRotation : 0,
          svgOrigin: cfg.origin,
          duration: 0.3,
          ease: 'power3.out'
        });
    }

    this.playEyeBlink(hostEl, 'tactical');
    this.playSheenSweep(hostEl, true);
  }

  private initAnimations(): void {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const hostEl = this.svgHost().nativeElement;
    const svgEl = this.svgEl().nativeElement;
    this.isDocumentHidden = typeof document !== 'undefined' ? document.hidden : false;

    this.mm = gsap.matchMedia(hostEl);

    this.mm.add(
      {
        isReduced: '(prefers-reduced-motion: reduce)',
        hasFinePointer: '(pointer: fine)'
      },
      (context) => {
        const { isReduced, hasFinePointer } = context.conditions as {
          isReduced: boolean;
          hasFinePointer: boolean;
        };

        this.isReducedMotion = isReduced;
        this.idleTl = null;
        this.isNeutralFrozen = false;

        const onPointerClick = () => {
          if (!this.interactive() || this.isNeutralFrozen) return;
          this.triggerAttack();
        };
        hostEl.addEventListener('click', onPointerClick);

        if (isReduced) {
          if (this.animateEntrance()) {
            gsap.fromTo(svgEl, { opacity: 0 }, { opacity: 1, duration: 0.25, ease: 'power2.out' });
          }
          return () => {
            hostEl.removeEventListener('click', onPointerClick);
          };
        }

        this.setupIdleTimeline(hostEl);

        if (this.animateEntrance()) {
          this.playEntranceTimeline(hostEl);
        } else {
          this.syncIdlePlayback();
          if (this.enableIdle()) {
            this.scheduleNextBlink(hostEl, 2.2);
            this.scheduleNextAmbientSheen(hostEl);
          }
        }

        const teardownPointer = hasFinePointer ? this.bindFinePointerInteractions(hostEl) : () => {};

        return () => {
          hostEl.removeEventListener('click', onPointerClick);
          teardownPointer();
          this.blinkCall?.kill();
          this.blinkCall = null;
          this.sheenCall?.kill();
          this.sheenCall = null;
          this.idleTl?.kill();
          this.idleTl = null;
        };
      }
    );

    this.bindVisibilityAndViewportObservers(hostEl);
  }

  private playEntranceTimeline(hostEl: HTMLElement): void {
    const rootEntrance = hostEl.querySelector('[data-layer="root-entrance"]');
    const headEntrance = hostEl.querySelector('[data-layer="cabeza-entrance"]');
    const chestEntrance = hostEl.querySelector('[data-layer="pecho-entrance"]');
    const eyeCutout = hostEl.querySelector('[data-part="ojo-cutout"]');

    const tl = gsap.timeline({
      onComplete: () => {
        if (!this.isNeutralFrozen) {
          this.syncIdlePlayback();
          if (this.enableIdle()) {
            this.scheduleNextBlink(hostEl, 0.45);
            this.scheduleNextAmbientSheen(hostEl);
          }
        }
      }
    });

    if (rootEntrance) {
      tl.fromTo(
        rootEntrance,
        { y: -46, scale: 0.94, opacity: 0 },
        { y: 0, scale: 1, opacity: 1, svgOrigin: '512 512', duration: 0.75, ease: 'expo.out' },
        0
      );
    }

    if (headEntrance) {
      tl.fromTo(
        headEntrance,
        { y: -26, x: -10, rotation: -3 },
        { y: 0, x: 0, rotation: 0, svgOrigin: '430 340', duration: 0.71, ease: 'expo.out' },
        0
      );
    }

    if (chestEntrance) {
      tl.fromTo(
        chestEntrance,
        { y: 20, x: -16 },
        { y: 0, x: 0, svgOrigin: '440 560', duration: 0.71, ease: 'expo.out' },
        0.04
      );
    }

    FEATHER_STAGGER_ORDER.forEach((cfg, idx) => {
      const featherEntrance = hostEl.querySelector(`[data-part="${cfg.id}"] [data-layer="pluma-entrance"]`);
      if (!featherEntrance) return;
      tl.fromTo(
        featherEntrance,
        { rotation: cfg.entranceRotation, opacity: 0 },
        { rotation: 0, opacity: 1, svgOrigin: cfg.origin, duration: 0.56, ease: 'expo.out' },
        0.12 + idx * 0.06
      );
    });

    if (eyeCutout) {
      gsap.set(eyeCutout, { scaleY: 0, svgOrigin: '515 196' });
      tl.to(eyeCutout, { scaleY: 1, svgOrigin: '515 196', duration: 0.24, ease: 'expo.out' }, 0.45);
    }
  }

  private setupIdleTimeline(hostEl: HTMLElement): void {
    if (!this.enableIdle()) return;

    const scale = this.motionProfile() === 'subtle' ? 0.55 : 1;
    const rootEntrance = hostEl.querySelector('[data-layer="root-entrance"]');
    const chestIdle = hostEl.querySelector('[data-layer="pecho-idle"]');
    const headIdle = hostEl.querySelector('[data-layer="cabeza-idle"]');
    const tl = gsap.timeline({ paused: true });

    if (rootEntrance) {
      tl.to(
        rootEntrance,
        {
          y: -34 * scale,
          scaleY: 1 + 0.022 * scale,
          scaleX: 1 + 0.012 * scale,
          svgOrigin: '512 560',
          duration: 2.2,
          ease: 'sine.inOut',
          repeat: -1,
          yoyo: true
        },
        0
      );
    }

    if (chestIdle) {
      tl.to(
        chestIdle,
        {
          scale: 1 + 0.024 * scale,
          y: -8 * scale,
          svgOrigin: '440 620',
          duration: 2.2,
          ease: 'sine.inOut',
          repeat: -1,
          yoyo: true
        },
        0
      );
    }

    if (headIdle) {
      tl.to(
        headIdle,
        {
          rotation: 1.8 * scale,
          y: -6 * scale,
          svgOrigin: '430 340',
          duration: 2.55,
          ease: 'sine.inOut',
          repeat: -1,
          yoyo: true
        },
        0
      );
    }

    for (const cfg of FEATHER_CONFIGS) {
      const featherIdle = hostEl.querySelector(`[data-part="${cfg.id}"] [data-layer="pluma-idle"]`);
      if (!featherIdle) continue;
      tl.to(
        featherIdle,
        {
          rotation: cfg.idleRotation * scale,
          svgOrigin: cfg.origin,
          duration: cfg.idleDuration,
          ease: 'sine.inOut',
          repeat: -1,
          yoyo: true
        },
        0
      );
    }

    this.idleTl = tl;
  }

  private playEyeBlink(hostEl: HTMLElement, mode: 'natural' | 'tactical' = 'natural'): void {
    if (this.isNeutralFrozen || this.isReducedMotion) return;
    const eyeCutout = hostEl.querySelector('[data-part="ojo-cutout"]');
    if (!eyeCutout) return;

    const closeDur = mode === 'tactical' ? 0.19 : 0.28;
    const holdDur = mode === 'tactical' ? 0.10 : 0.14;
    const openDur = mode === 'tactical' ? 0.25 : 0.34;

    gsap.killTweensOf(eyeCutout);
    gsap
      .timeline()
      .to(eyeCutout, { scaleY: 0, svgOrigin: '515 196', duration: closeDur, ease: 'sine.in' })
      .to(eyeCutout, { scaleY: 1, svgOrigin: '515 196', duration: openDur, ease: 'power2.out' }, `+=${holdDur}`);
  }

  private scheduleNextBlink(hostEl: HTMLElement, delaySeconds?: number): void {
    this.blinkCall?.kill();
    this.blinkCall = null;
    if (this.isReducedMotion || !this.enableIdle() || this.isNeutralFrozen) return;

    const delay = delaySeconds ?? 2.0 + Math.random() * 1.4;
    this.blinkCall = gsap.delayedCall(delay, () => {
      if (this.isNeutralFrozen || this.isReducedMotion || !this.enableIdle()) return;
      if (!this.isDocumentHidden && this.isInViewport) {
        this.playEyeBlink(hostEl, 'natural');
      }
      this.scheduleNextBlink(hostEl);
    });
    if (this.isDocumentHidden || !this.isInViewport) {
      this.blinkCall.pause();
    }
  }

  private scheduleNextAmbientSheen(hostEl: HTMLElement): void {
    this.sheenCall?.kill();
    this.sheenCall = null;
    if (this.motionProfile() !== 'hero' || !this.enableIdle() || this.isReducedMotion || this.isNeutralFrozen) {
      return;
    }

    const delay = 8.5 + Math.random() * 2.5;
    this.sheenCall = gsap.delayedCall(delay, () => {
      if (this.isNeutralFrozen || this.isReducedMotion || !this.enableIdle() || this.motionProfile() !== 'hero') {
        return;
      }
      if (!this.isDocumentHidden && this.isInViewport) {
        this.playSheenSweep(hostEl, false);
      }
      this.scheduleNextAmbientSheen(hostEl);
    });
    if (this.isDocumentHidden || !this.isInViewport) {
      this.sheenCall.pause();
    }
  }

  private bindFinePointerInteractions(hostEl: HTMLElement): () => void {
    const mode = this.pointerTracking();
    const scale = this.motionProfile() === 'subtle' ? 0.72 : 1;

    const headParallax = hostEl.querySelector('[data-layer="cabeza-parallax"]');
    const eyeParallax = hostEl.querySelector('[data-layer="ojo-parallax"]');
    const chestParallax = hostEl.querySelector('[data-layer="pecho-parallax"]');
    const feathersParallax = hostEl.querySelector('[data-layer="plumas-parallax"]');

    const qHeadRot = headParallax ? gsap.quickTo(headParallax, 'rotation', { duration: 0.35, ease: 'power3.out' }) : null;
    const qHeadX = headParallax ? gsap.quickTo(headParallax, 'x', { duration: 0.35, ease: 'power3.out' }) : null;
    const qHeadY = headParallax ? gsap.quickTo(headParallax, 'y', { duration: 0.35, ease: 'power3.out' }) : null;

    const qEyeX = eyeParallax ? gsap.quickTo(eyeParallax, 'x', { duration: 0.3, ease: 'power3.out' }) : null;
    const qEyeY = eyeParallax ? gsap.quickTo(eyeParallax, 'y', { duration: 0.3, ease: 'power3.out' }) : null;

    const qChestX = chestParallax ? gsap.quickTo(chestParallax, 'x', { duration: 0.4, ease: 'power3.out' }) : null;
    const qChestY = chestParallax ? gsap.quickTo(chestParallax, 'y', { duration: 0.4, ease: 'power3.out' }) : null;

    const qFeathersX = feathersParallax
      ? gsap.quickTo(feathersParallax, 'x', { duration: 0.42, ease: 'power3.out' })
      : null;
    const qFeathersY = feathersParallax
      ? gsap.quickTo(feathersParallax, 'y', { duration: 0.42, ease: 'power3.out' })
      : null;

    if (headParallax) {
      gsap.set(headParallax, { svgOrigin: '430 340' });
    }

    const applyParallax = (nx: number, ny: number) => {
      qHeadRot?.((nx * 5.5 + ny * 1.8) * scale);
      qHeadX?.(nx * 18 * scale);
      qHeadY?.(ny * 13 * scale);

      qEyeX?.(nx * 20 * scale);
      qEyeY?.(ny * 14 * scale);

      // 2.5D inverse parallax for chest and feathers
      qChestX?.(-nx * 15 * scale);
      qChestY?.(-ny * 11 * scale);

      qFeathersX?.(-nx * 10 * scale);
      qFeathersY?.(-ny * 7 * scale);
    };

    const resetParallax = () => {
      qHeadRot?.(0);
      qHeadX?.(0);
      qHeadY?.(0);
      qEyeX?.(0);
      qEyeY?.(0);
      qChestX?.(0);
      qChestY?.(0);
      qFeathersX?.(0);
      qFeathersY?.(0);
    };

    const onLocalPointerMove = (ev: PointerEvent) => {
      if (!this.interactive() || this.isNeutralFrozen) return;
      const rect = hostEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nx = Math.max(-1, Math.min(1, ((ev.clientX - rect.left) / rect.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, ((ev.clientY - rect.top) / rect.height) * 2 - 1));
      applyParallax(nx, ny);
    };

    const onGlobalPointerMove = (ev: PointerEvent) => {
      if (!this.interactive() || this.isNeutralFrozen || !this.isInViewport || this.isDocumentHidden) return;
      const rect = hostEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const radius = 360;
      const nx = Math.max(-1, Math.min(1, (ev.clientX - cx) / radius));
      const ny = Math.max(-1, Math.min(1, (ev.clientY - cy) / radius));
      applyParallax(nx, ny);
    };

    const onPointerEnter = () => {
      if (!this.interactive() || this.isNeutralFrozen) return;
      this.isHovered = true;
      this.applyHoverPose(hostEl, true);
      this.playSheenSweep(hostEl, false);
    };

    const onPointerLeave = () => {
      this.isHovered = false;
      if (mode === 'local') {
        resetParallax();
      }
      if (!this.isNeutralFrozen) {
        this.applyHoverPose(hostEl, false);
      }
    };

    const teardowns: (() => void)[] = [];

    if (mode === 'global') {
      window.addEventListener('pointermove', onGlobalPointerMove, { passive: true });
      teardowns.push(() => window.removeEventListener('pointermove', onGlobalPointerMove));

      if (typeof document !== 'undefined') {
        document.addEventListener('mouseleave', resetParallax);
        teardowns.push(() => document.removeEventListener('mouseleave', resetParallax));
      }
      window.addEventListener('blur', resetParallax);
      teardowns.push(() => window.removeEventListener('blur', resetParallax));
    } else if (mode === 'local') {
      hostEl.addEventListener('pointermove', onLocalPointerMove, { passive: true });
      teardowns.push(() => hostEl.removeEventListener('pointermove', onLocalPointerMove));
    }

    hostEl.addEventListener('pointerenter', onPointerEnter);
    hostEl.addEventListener('pointerleave', onPointerLeave);
    teardowns.push(
      () => hostEl.removeEventListener('pointerenter', onPointerEnter),
      () => hostEl.removeEventListener('pointerleave', onPointerLeave)
    );

    return () => {
      for (const off of teardowns) {
        off();
      }
    };
  }

  private applyHoverPose(hostEl: HTMLElement, active: boolean): void {
    const headPose = hostEl.querySelector('[data-part="cabeza"] [data-layer="cabeza-pose"]');
    if (headPose) {
      gsap.to(headPose, {
        rotation: active ? 4 : 0,
        x: active ? 10 : 0,
        y: active ? 6 : 0,
        svgOrigin: '430 340',
        duration: active ? 0.24 : 0.32,
        ease: active ? 'expo.out' : 'power3.out',
        overwrite: 'auto'
      });
    }

    for (const cfg of FEATHER_CONFIGS) {
      const featherPose = hostEl.querySelector(`[data-part="${cfg.id}"] [data-layer="pluma-pose"]`);
      if (!featherPose) continue;
      gsap.to(featherPose, {
        rotation: active ? cfg.hoverRotation : 0,
        svgOrigin: cfg.origin,
        duration: active ? 0.24 : 0.32,
        ease: active ? 'expo.out' : 'power3.out',
        overwrite: 'auto'
      });
    }
  }

  private playSheenSweep(hostEl: HTMLElement, force: boolean): void {
    const now = performance.now();
    if (!force && now - this.lastSheenAt < 500) return;
    this.lastSheenAt = now;

    const sheenBeam = hostEl.querySelector('[data-part="sheen-beam"]');
    if (!sheenBeam) return;

    gsap.killTweensOf(sheenBeam);
    gsap.fromTo(
      sheenBeam,
      { x: -480, opacity: 0.9 },
      { x: 1380, opacity: 0, duration: 0.48, ease: 'power2.inOut' }
    );
  }

  private bindVisibilityAndViewportObservers(hostEl: HTMLElement): void {
    if (typeof document !== 'undefined') {
      const onVisibilityChange = () => {
        this.isDocumentHidden = document.hidden;
        this.syncIdlePlayback();
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      this.cleanupListeners.push(() => {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      });
    }

    if (typeof IntersectionObserver !== 'undefined') {
      this.intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          this.isInViewport = entry.isIntersecting;
          this.syncIdlePlayback();
        },
        { threshold: 0.05 }
      );
      this.intersectionObserver.observe(hostEl);
    }
  }

  private syncIdlePlayback(): void {
    const shouldPlay =
      !this.isReducedMotion &&
      this.enableIdle() &&
      !this.isNeutralFrozen &&
      !this.isDocumentHidden &&
      this.isInViewport;

    if (shouldPlay) {
      this.idleTl?.play();
      this.blinkCall?.resume();
      this.sheenCall?.resume();
    } else {
      this.idleTl?.pause();
      this.blinkCall?.pause();
      this.sheenCall?.pause();
    }
  }

  private collectAnimatedNodes(hostEl: HTMLElement): Element[] {
    return Array.from(
      hostEl.querySelectorAll(
        '[data-layer="root-entrance"], [data-layer$="-entrance"], [data-layer$="-parallax"], [data-layer$="-pose"], [data-layer$="-idle"], [data-part="ojo-cutout"]'
      )
    );
  }

  private cleanup(): void {
    this.blinkCall?.kill();
    this.blinkCall = null;
    this.sheenCall?.kill();
    this.sheenCall = null;
    this.idleTl?.kill();
    this.idleTl = null;
    this.mm?.revert();
    this.mm = null;
    this.intersectionObserver?.disconnect();
    this.intersectionObserver = null;
    for (const off of this.cleanupListeners) {
      off();
    }
    this.cleanupListeners = [];
  }
}

