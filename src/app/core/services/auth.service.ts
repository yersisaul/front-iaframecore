import { Injectable, inject } from '@angular/core';
import { Observable, throwError, of } from 'rxjs';
import { map, catchError, switchMap } from 'rxjs/operators';
import { User } from '../domain/entities/user.entity';
import { LoginRequestDTO } from '../../data/repositories/dtos/login-request.dto';
import { IAuthRepository } from '../domain/repositories/auth.repository';
import { PermissionsService } from './permissions.service';
import { SessionStore } from './session-store.service';

/**
 * Login, restauración y cierre de sesión. El estado (usuario, permisos y su persistencia) vive en `SessionStore`;
 * aquí solo se coordina: autenticar → abrir la sesión → cargar los permisos del rol.
 */
@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly session = inject(SessionStore);
  private readonly permissionsService = inject(PermissionsService);

  readonly currentUser = this.session.user;
  readonly isAuthenticated = this.session.isAuthenticated;
  /** Administrador: tiene el permiso exclusivo de gestión de roles. */
  readonly isAdmin = this.session.isAdmin;

  constructor(private authRepository: IAuthRepository) { }

  login(credentials: LoginRequestDTO): Observable<User> {
    return this.authRepository.login(credentials.email, credentials.password).pipe(
      switchMap(res => {
        // El usuario ya está en la sesión para que loadUserPermissions resuelva su perfil y su rol
        this.session.start(res.accessToken, res.user);
        return this.permissionsService.loadUserPermissions(res.user.roleId || '');
      }),
      map(() => this.session.user()!),
      catchError(err => {
        this.session.clear();
        return throwError(() => err);
      })
    );
  }

  logout(): Observable<void> {
    this.session.clear();
    return of(undefined);
  }

  checkSession(): Observable<User | null> {
    const user = this.session.restore();
    if (!user) {
      return of(null);
    }
    return user.roleId
      ? this.permissionsService.loadUserPermissions(user.roleId).pipe(map(() => this.session.user()))
      : of(user);
  }
}
