import { Component, DestroyRef, ElementRef, NgZone, OnInit, afterNextRender, inject, signal, viewChild } from '@angular/core';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { AuthTransitionService, TransitionTransformParams } from '../../../core/services/auth-transition.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { LoginRequestDTO } from '../../../data/repositories/dtos/login-request.dto';
import { AppEnvironment } from '../../../core/config/app-environment';
import { AzorLogoComponent } from '../../shared/azor-logo/azor-logo.component';

interface RadarTarget {
  layer: 'inner' | 'outer';
  angleDeg: number;
  radius: number;
  detectedAt: number | null;
  lifetimeMs: number;
  pulseDurationMs: number;
  maxPulseRadius: number;
}

@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule, AzorLogoComponent],
  templateUrl: './login.html',
  styleUrl: './login.css',
})
export class Login implements OnInit {
  private fb = inject(FormBuilder);
  private authService = inject(AuthService);
  private permissionsService = inject(PermissionsService);
  private router = inject(Router);
  private authTransitionService = inject(AuthTransitionService);
  private destroyRef = inject(DestroyRef);
  private ngZone = inject(NgZone);
  private readonly azorLogo = viewChild(AzorLogoComponent);
  private readonly radarInnerBeam = viewChild<ElementRef<HTMLDivElement>>('radarInnerBeam');
  private readonly radarOuterBeam = viewChild<ElementRef<HTMLDivElement>>('radarOuterBeam');
  private readonly radarBlipsCanvas = viewChild<ElementRef<HTMLCanvasElement>>('radarBlipsCanvas');

  readonly appVersion = AppEnvironment.version;

  loginForm: FormGroup;

  // Estados locales de la vista
  readonly isLoading = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly showPassword = signal(false);
  readonly isTransitioning = signal(false);

  constructor() {
    this.loginForm = this.fb.group({
      email: ['', [Validators.required, Validators.email]],
      password: ['', [Validators.required, Validators.minLength(6)]]
    });

    afterNextRender(() => this.initRadarEngine());
  }

  ngOnInit(): void {
    this.schedulePostLoginPreload();
  }

  togglePasswordVisibility(): void {
    this.showPassword.update(show => !show);
  }

  onSubmit(): void {
    if (this.loginForm.invalid) {
      this.loginForm.markAllAsTouched();
      return;
    }

    this.isLoading.set(true);
    this.errorMessage.set(null);

    const credentials: LoginRequestDTO = this.loginForm.value;

    this.authService.login(credentials).subscribe({
      next: () => {
        this.isLoading.set(false);

        const params = this.computeTransitionTransform();
        const targetRoute = this.permissionsService.getDefaultRedirectRoute();

        // Activar estado de transición y mantener el backdrop opaco hasta que el destino haya pintado
        this.isTransitioning.set(true);
        this.authTransitionService.startEyeZoomTransition(params);

        this.router.navigateByUrl(targetRoute).then(
          (navigated) => {
            if (!navigated) {
              this.isTransitioning.set(false);
              this.authTransitionService.cancelTransition();
              return;
            }
            this.waitForNextPaint(() => {
              this.authTransitionService.notifyDestinationReady();
            });
          },
          () => {
            this.isTransitioning.set(false);
            this.authTransitionService.cancelTransition();
          }
        );
      },
      error: (err) => {
        this.isLoading.set(false);
        if (err.status === 401) {
          this.errorMessage.set('Correo o contraseña incorrectos.');
        } else {
          this.errorMessage.set('Ocurrió un error en el servidor. Inténtelo más tarde.');
        }
      }
    });
  }

  private computeTransitionTransform(): TransitionTransformParams {
    const logoCmp = this.azorLogo();
    logoCmp?.resetToNeutral();
    const rect =
      logoCmp?.getSvgBoundingRect() ??
      (document.querySelector('.login-brand-logo') as Element | null)?.getBoundingClientRect();

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const fullSize = Math.min(vw, vh);

    const targetWidth = (rect && rect.width > 0) ? rect.width : 116;
    const targetHeight = (rect && rect.height > 0) ? rect.height : 116;
    const targetTop = (rect && rect.top > 0) ? rect.top : vh * 0.28;

    const scale0 = targetWidth / 1025;
    const fullEyeY = (vh - fullSize) / 2 + fullSize * (192.5 / 1025);
    const targetEyeY = targetTop + targetHeight * (192.5 / 1025);

    return {
      dx: 0,
      dy: targetEyeY - fullEyeY,
      s0: scale0
    };
  }

  private waitForNextPaint(cb: () => void): void {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        requestAnimationFrame(cb);
      });
    } else {
      setTimeout(cb, 0);
    }
  }

  /**
   * Precarga en segundo plano los chunks lazy del shell del dashboard y nodos mientras el usuario
   * ingresa sus credenciales, evitando latencia de descarga en caché fría tras el login.
   */
  private schedulePostLoginPreload(): void {
    if (typeof window === 'undefined') return;

    const runPreload = () => {
      void import('../../layouts/dashboard-layout/dashboard-layout').catch(() => {});
      void import('../nodos/nodos').catch(() => {});
    };

    if (typeof window.requestIdleCallback === 'function') {
      const idleId = window.requestIdleCallback(runPreload, { timeout: 1500 });
      this.destroyRef.onDestroy(() => {
        if (typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(idleId);
        }
      });
    } else {
      const timerId = setTimeout(runPreload, 600);
      this.destroyRef.onDestroy(() => {
        clearTimeout(timerId);
      });
    }
  }

  /**
   * Motor Canvas2D del sistema de doble radar: mantiene sincronización exacta entre
   * los haces rotatorios y detecciones aleatorias que solo emergen al ser barridas,
   * desplegando un pulso radial extenso con estela desde el núcleo y decay orgánico.
   */
  private initRadarEngine(): void {
    if (typeof window === 'undefined' || typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
      return;
    }
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    const canvas = this.radarBlipsCanvas()?.nativeElement;
    const innerEl = this.radarInnerBeam()?.nativeElement;
    const outerEl = this.radarOuterBeam()?.nativeElement;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !innerEl || !outerEl) {
      return;
    }

    const INNER_PERIOD_MS = 14000;
    const OUTER_PERIOD_MS = 23000;

    let vw = window.innerWidth;
    let vh = window.innerHeight;
    let dpr = window.devicePixelRatio || 1;
    let innerAngle = 0;
    let outerAngle = 225;
    let lastTime: number | null = null;
    let rafId: number | null = null;

    const angularDistance = (a: number, b: number): number => {
      const diff = Math.abs(a - b) % 360;
      return diff > 180 ? 360 - diff : diff;
    };

    const isInsideSafeArea = (layer: 'inner' | 'outer', angleDeg: number, radius: number): boolean => {
      const rad = (angleDeg * Math.PI) / 180;
      const x = radius * Math.sin(rad);
      const y = -radius * Math.cos(rad);
      const margin = layer === 'inner' ? 54 : 46;

      if (Math.abs(x) > vw / 2 - margin || Math.abs(y) > vh / 2 - margin) {
        return false;
      }
      if (Math.abs(x) < 198 && y > -215 && y < 205) {
        return false;
      }
      if (Math.abs(x) > vw / 2 - 210 && Math.abs(y) > vh / 2 - 86) {
        return false;
      }
      return true;
    };

    const spawnTarget = (layer: 'inner' | 'outer', existing: RadarTarget[], exclude?: RadarTarget): RadarTarget => {
      const minR = layer === 'inner' ? 196 : 292;
      const maxOuterR = Math.max(minR + 55, Math.min(504, Math.min(vw, vh) * 0.48));
      const spanR = layer === 'inner' ? 58 : maxOuterR - minR;

      let chosenAngle = Math.random() * 360;
      let chosenRadius = minR + Math.random() * spanR;

      for (let attempt = 0; attempt < 40; attempt++) {
        const angleDeg = Math.random() * 360;
        const radius = minR + Math.random() * spanR;
        if (!isInsideSafeArea(layer, angleDeg, radius)) {
          continue;
        }
        const tooClose = existing.some(
          (other) => other !== exclude && other.layer === layer && angularDistance(other.angleDeg, angleDeg) < 50
        );
        if (!tooClose) {
          chosenAngle = angleDeg;
          chosenRadius = radius;
          break;
        }
      }

      return {
        layer,
        angleDeg: chosenAngle,
        radius: chosenRadius,
        detectedAt: null,
        lifetimeMs: layer === 'inner' ? 4800 + Math.random() * 1100 : 5800 + Math.random() * 1400,
        pulseDurationMs: layer === 'inner' ? 2300 : 2800,
        maxPulseRadius: layer === 'inner' ? 42 + Math.random() * 10 : 34 + Math.random() * 8
      };
    };

    const syncCanvasSize = () => {
      vw = window.innerWidth;
      vh = window.innerHeight;
      dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(vw * dpr));
      canvas.height = Math.max(1, Math.floor(vh * dpr));
    };

    syncCanvasSize();

    const targets: RadarTarget[] = [];
    for (let i = 0; i < 3; i++) {
      targets.push(spawnTarget('inner', targets));
    }
    for (let i = 0; i < 4; i++) {
      targets.push(spawnTarget('outer', targets));
    }

    const onResize = () => {
      syncCanvasSize();
      for (let i = 0; i < targets.length; i++) {
        const target = targets[i];
        if (!isInsideSafeArea(target.layer, target.angleDeg, target.radius)) {
          targets[i] = spawnTarget(target.layer, targets, target);
        }
      }
    };

    const onVisibilityChange = () => {
      if (!document.hidden) {
        lastTime = performance.now();
      }
    };

    this.ngZone.runOutsideAngular(() => {
      window.addEventListener('resize', onResize, { passive: true });
      document.addEventListener('visibilitychange', onVisibilityChange);

      const renderFrame = (now: number) => {
        rafId = requestAnimationFrame(renderFrame);

        if (this.isTransitioning() || document.hidden) {
          lastTime = now;
          return;
        }

        const dt = lastTime === null ? 0 : Math.min(Math.max(0, now - lastTime), 80);
        lastTime = now;

        const prevInner = innerAngle;
        const innerStep = (dt / INNER_PERIOD_MS) * 360;
        innerAngle = (innerAngle + innerStep) % 360;

        const prevOuter = outerAngle;
        const outerStep = (dt / OUTER_PERIOD_MS) * 360;
        outerAngle = (outerAngle - outerStep + 360) % 360;

        innerEl.style.transform = `translate(-50%, -50%) rotate(${innerAngle.toFixed(3)}deg)`;
        outerEl.style.transform = `translate(-50%, -50%) rotate(${outerAngle.toFixed(3)}deg)`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, vw, vh);

        if (vw <= 576) {
          return;
        }

        const cx = vw / 2;
        const cy = vh / 2;

        for (let i = 0; i < targets.length; i++) {
          const target = targets[i];
          if (vw <= 768 && target.layer === 'outer') {
            continue;
          }

          if (target.detectedAt === null) {
            if (target.layer === 'inner') {
              const distCW = (target.angleDeg - prevInner + 360) % 360;
              if (innerStep > 0 && distCW < innerStep) {
                target.detectedAt = now;
              }
            } else {
              const distCCW = (prevOuter - target.angleDeg + 360) % 360;
              if (outerStep > 0 && distCCW < outerStep) {
                target.detectedAt = now;
              }
            }
          }

          if (target.detectedAt === null) {
            continue;
          }

          const age = now - target.detectedAt;
          if (age >= target.lifetimeMs) {
            targets[i] = spawnTarget(target.layer, targets, target);
            continue;
          }

          const rad = (target.angleDeg * Math.PI) / 180;
          const x = cx + target.radius * Math.sin(rad);
          const y = cy - target.radius * Math.cos(rad);
          const isInner = target.layer === 'inner';

          // Pulso radial extenso con estela luminosa continua desde el centro hasta el frente de onda
          if (age < target.pulseDurationMs) {
            const p = age / target.pulseDurationMs;
            const eased = 1 - Math.pow(1 - p, 2.35);
            const pulseR = 3 + target.maxPulseRadius * eased;
            const intensity = Math.pow(1 - p, 1.65) * (isInner ? 0.92 : 0.56);

            const pulseGrad = ctx.createRadialGradient(x, y, 0, x, y, pulseR);
            pulseGrad.addColorStop(0, `rgba(125, 211, 252, ${(0.34 * intensity).toFixed(4)})`);
            pulseGrad.addColorStop(0.42, `rgba(56, 189, 248, ${(0.18 * intensity).toFixed(4)})`);
            pulseGrad.addColorStop(0.76, `rgba(56, 189, 248, ${(0.34 * intensity).toFixed(4)})`);
            pulseGrad.addColorStop(0.92, `rgba(186, 230, 253, ${(0.72 * intensity).toFixed(4)})`);
            pulseGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');

            ctx.fillStyle = pulseGrad;
            ctx.beginPath();
            ctx.arc(x, y, pulseR, 0, Math.PI * 2);
            ctx.fill();
          }

          // Núcleo luminoso y halo fosforescente con atenuación progresiva
          const coreFade = Math.pow(1 - age / target.lifetimeMs, 1.45) * (isInner ? 1.0 : 0.68);
          const haloR = isInner ? 10 : 8;
          const haloGrad = ctx.createRadialGradient(x, y, 0, x, y, haloR);
          haloGrad.addColorStop(0, `rgba(125, 211, 252, ${(0.52 * coreFade).toFixed(4)})`);
          haloGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');

          ctx.fillStyle = haloGrad;
          ctx.beginPath();
          ctx.arc(x, y, haloR, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = `rgba(224, 242, 254, ${coreFade.toFixed(4)})`;
          ctx.beginPath();
          ctx.arc(x, y, isInner ? 2.6 : 2.0, 0, Math.PI * 2);
          ctx.fill();
        }
      };

      rafId = requestAnimationFrame(renderFrame);
    });

    this.destroyRef.onDestroy(() => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    });
  }
}
