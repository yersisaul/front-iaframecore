import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Login } from './login';
import { IAuthRepository } from '../../../core/domain/repositories/auth.repository';
import { AuthHttpRepository } from '../../../data/repositories/auth-http.repository';
import { AuthService } from '../../../core/services/auth.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { AuthTransitionService } from '../../../core/services/auth-transition.service';

describe('Login', () => {
  let component: Login;
  let fixture: ComponentFixture<Login>;
  let authService: AuthService;
  let permissionsService: PermissionsService;
  let transitionService: AuthTransitionService;
  let router: Router;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Login],
      providers: [
        provideHttpClient(),
        provideRouter([]),
        { provide: IAuthRepository, useClass: AuthHttpRepository }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Login);
    component = fixture.componentInstance;
    authService = TestBed.inject(AuthService);
    permissionsService = TestBed.inject(PermissionsService);
    transitionService = TestBed.inject(AuthTransitionService);
    router = TestBed.inject(Router);
    await fixture.whenStable();
  });

  afterEach(() => {
    transitionService.cancelTransition();
    vi.restoreAllMocks();
    fixture?.destroy();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('navega directo a getDefaultRedirectRoute y llama notifyDestinationReady tras el pintado', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(authService, 'login').mockReturnValue(of({ id: 'u1', email: 'admin@azor.ai' } as any));
      vi.spyOn(permissionsService, 'getDefaultRedirectRoute').mockReturnValue('/dashboard/nodos');
      const navigateSpy = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
      const startSpy = vi.spyOn(transitionService, 'startEyeZoomTransition');
      const readySpy = vi.spyOn(transitionService, 'notifyDestinationReady');
      vi.spyOn(window, 'requestAnimationFrame')
        .mockImplementation((cb: FrameRequestCallback) => setTimeout(() => cb(0), 16) as unknown as number);

      component.loginForm.setValue({ email: 'admin@azor.ai', password: 'password123' });
      component.onSubmit();

      await Promise.resolve();
      await Promise.resolve();
      expect(readySpy).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(40);

      expect(component.isTransitioning()).toBe(true);
      expect(startSpy).toHaveBeenCalledTimes(1);
      expect(navigateSpy).toHaveBeenCalledWith('/dashboard/nodos');
      expect(readySpy).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancela la transición y restaura isTransitioning si la navegación es rechazada o falla', async () => {
    vi.spyOn(authService, 'login').mockReturnValue(of({ id: 'u1', email: 'admin@azor.ai' } as any));
    vi.spyOn(permissionsService, 'getDefaultRedirectRoute').mockReturnValue('/dashboard/nodos');
    vi.spyOn(router, 'navigateByUrl').mockResolvedValue(false);
    const cancelSpy = vi.spyOn(transitionService, 'cancelTransition');
    const readySpy = vi.spyOn(transitionService, 'notifyDestinationReady');

    component.loginForm.setValue({ email: 'admin@azor.ai', password: 'password123' });
    component.onSubmit();

    await Promise.resolve();
    await Promise.resolve();

    expect(component.isTransitioning()).toBe(false);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(readySpy).not.toHaveBeenCalled();
  });
});
