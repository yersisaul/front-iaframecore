import { Injectable, computed, signal } from '@angular/core';
import { User } from '../domain/entities/user.entity';
import { extractJwtIdentity, isJwtExpired } from '../utils/jwt.util';

const TOKEN_KEY = 'auth_token';
const USER_KEY = 'auth_user';
const PERMISSIONS_KEY = 'azor_active_permissions';

/** Código de permiso que identifica a un administrador (gestión de roles). */
const ADMIN_PERMISSION_CODE = 'roles.create';

interface StoredUser {
  id: string;
  email: string;
  name: string | null;
  firstName?: string;
  lastName?: string;
  role: string;
  roleId?: string;
  createdAt: string;
}

/**
 * Estado de la sesión: usuario actual, códigos de permiso activos y su persistencia (token y usuario en
 * `sessionStorage`; permisos en `localStorage` para el respaldo sin red). No depende de ningún servicio: `AuthService`
 * y `PermissionsService` escriben aquí y el resto de la app lo lee.
 */
@Injectable({
  providedIn: 'root'
})
export class SessionStore {
  private readonly userState = signal<User | null>(null);
  private readonly permissionState = signal<Set<string>>(this.cachedPermissions());

  readonly user = this.userState.asReadonly();
  readonly permissionCodes = this.permissionState.asReadonly();
  readonly isAuthenticated = computed(() => this.userState() !== null);
  readonly isAdmin = computed(() => this.permissionState().has(ADMIN_PERMISSION_CODE));

  has(code: string): boolean {
    return this.permissionState().has(code);
  }

  /** Token JWT de la sesión activa (o `null` si no hay). */
  token(): string | null {
    return sessionStorage.getItem(TOKEN_KEY);
  }

  /** Abre la sesión con el token del login y el usuario autenticado. */
  start(token: string, user: User): void {
    sessionStorage.setItem(TOKEN_KEY, token);
    this.setUser(user);
  }

  /**
   * Sesión guardada en el navegador (token + usuario), o `null` si no hay, está dañada, expiró o el
   * usuario guardado no es el del token (p. ej. una sesión del formato anterior, con el email como id).
   */
  restore(): User | null {
    const token = sessionStorage.getItem(TOKEN_KEY);
    const raw = sessionStorage.getItem(USER_KEY);
    if (!token || !raw) {
      return null;
    }
    if (isJwtExpired(token)) {
      this.clear();
      return null;
    }
    try {
      const stored = JSON.parse(raw) as StoredUser;
      const tokenUserId = extractJwtIdentity(token)?.userId;
      if (tokenUserId && tokenUserId !== stored.id) {
        this.clear();
        return null;
      }

      const user: User = {
        id: stored.id,
        email: stored.email,
        name: stored.name,
        firstName: stored.firstName || '',
        lastName: stored.lastName || '',
        role: stored.role,
        roleId: stored.roleId,
        createdAt: new Date(stored.createdAt)
      };
      this.userState.set(user);
      return user;
    } catch {
      this.clear();
      return null;
    }
  }

  setUser(user: User): void {
    this.userState.set(user);
    const stored: StoredUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      roleId: user.roleId || '',
      createdAt: (user.createdAt instanceof Date ? user.createdAt : new Date()).toISOString()
    };
    sessionStorage.setItem(USER_KEY, JSON.stringify(stored));
  }

  /** Actualiza datos del usuario actual (p. ej. tras resolver su perfil o un cambio de rol en caliente). */
  patchUser(changes: Partial<User>): void {
    const current = this.userState();
    if (current) {
      this.setUser({ ...current, ...changes });
    }
  }

  setPermissions(codes: Set<string>): void {
    this.permissionState.set(codes);
    localStorage.setItem(PERMISSIONS_KEY, JSON.stringify(Array.from(codes)));
  }

  clearPermissions(): void {
    this.permissionState.set(new Set());
    localStorage.removeItem(PERMISSIONS_KEY);
  }

  /** Permisos guardados de la última sesión (respaldo cuando no hay red). */
  cachedPermissions(): Set<string> {
    try {
      const cached = localStorage.getItem(PERMISSIONS_KEY);
      return cached ? new Set(JSON.parse(cached) as string[]) : new Set();
    } catch {
      return new Set();
    }
  }

  /** Cierra la sesión: usuario, token y permisos. */
  clear(): void {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
    this.userState.set(null);
    this.clearPermissions();
  }
}
