import { Component, DestroyRef, OnInit, signal, inject, viewChild } from '@angular/core';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { AuthTransitionService, TransitionTransformParams } from '../../../core/services/auth-transition.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { LoginRequestDTO } from '../../../data/repositories/dtos/login-request.dto';
import { AppEnvironment } from '../../../core/config/app-environment';
import { AzorLogoComponent } from '../../shared/azor-logo/azor-logo.component';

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
  private readonly azorLogo = viewChild(AzorLogoComponent);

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

    const targetWidth = (rect && rect.width > 0) ? rect.width : 92;
    const targetHeight = (rect && rect.height > 0) ? rect.height : 92;
    const targetTop = (rect && rect.top > 0) ? rect.top : vh * 0.28;

    const scale0 = targetWidth / fullSize;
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
}
