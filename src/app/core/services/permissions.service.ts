import { Injectable, signal, inject } from '@angular/core';
import { createEntityStore } from '../utils/entity-store.util';
import { LoggerService } from './logger.service';
import { SessionStore } from './session-store.service';
import { HttpClient } from '@angular/common/http';
import { AppEnvironment } from '../config/app-environment';
import { forkJoin, Observable, of } from 'rxjs';
import { tap, map, catchError, switchMap } from 'rxjs/operators';
import { Router } from '@angular/router';
import { UserDTO } from '../../data/repositories/dtos/user-dto';

// Interfaz para un permiso del backend
export interface BackendPermiso {
  permiso_id: string;
  codigo: string;
  descripcion: string;
}

// Interfaz para un rol del backend
export interface BackendRol {
  rol_id: string;
  nombre: string;
  descripcion: string;
  id_permisos: string[];
}

@Injectable({
  providedIn: 'root'
})
export class PermissionsService {
  private readonly logger = inject(LoggerService);
  private readonly session = inject(SessionStore);
  private http = inject(HttpClient);
  private router = inject(Router);

  // Códigos de permisos activos del usuario actual (ej: 'cameras.read', 'users.create'); viven en la sesión
  readonly activePermissionCodes = this.session.permissionCodes;

  // Todos los permisos disponibles en el sistema (cargados desde el backend)
  readonly availablePermissions = signal<BackendPermiso[]>([]);

  // Todos los roles disponibles en el sistema (cargados desde el backend)
  private readonly roleStore = createEntityStore<BackendRol>({
    getId: r => r.rol_id,
    newHighlightMs: 2000,
    updatedHighlightMs: 2000
  });
  readonly allRoles = this.roleStore.items;

  readonly isViewActive = signal<boolean>(false);
  readonly newRoleIds = this.roleStore.newIds;
  readonly updatedRoleIds = this.roleStore.updatedIds;
  readonly deletingRoleIds = this.roleStore.deletingIds;

  markAsNewRole(id: string): void {
    this.roleStore.markNew(id);
  }

  markAsUpdatedRole(id: string): void {
    this.roleStore.markUpdated(id);
  }

  markAsDeletingRole(id: string): void {
    this.roleStore.markDeleting(id);
  }

  deleteRoleLocal(id: string): void {
    this.roleStore.remove(id);
  }

  addOrUpdateRoleLocal(role: BackendRol): void {
    this.roleStore.upsert(role);
  }

  /**
   * Carga los permisos del usuario basándose en su rol_id.
   * Resuelve dinámicamente el nombre del rol y actualiza currentUser.
   */
  loadUserPermissions(rolId: string): Observable<void> {
    if (!rolId) {
      this.clearPermissions();
      return of(undefined);
    }

    return forkJoin({
      roles: this.http.get<BackendRol[]>(`${AppEnvironment.apiUrl}/frontend/roles/`),
      permisos: this.http.get<BackendPermiso[]>(`${AppEnvironment.apiUrl}/frontend/permisos/`),
      users: this.http.get<UserDTO[]>(`${AppEnvironment.apiUrl}/frontend/users/`).pipe(
        this.logger.recover('PermissionsService.loadUserPermissions', of([] as UserDTO[]))
      )
    }).pipe(
      map(({ roles, permisos, users }) => {
        const userRole = roles.find(r => r.rol_id === rolId);
        if (!userRole) {
          this.clearPermissions();
          return;
        }

        // Obtener permisos virtualmente deshabilitados de la descripción
        let disabledVirtuals: string[] = [];
        if (userRole.descripcion && userRole.descripcion.includes(' || disabled:')) {
          const parts = userRole.descripcion.split(' || disabled:');
          if (parts[1]) {
            disabledVirtuals = parts[1].split(',').map(s => s.trim().toLowerCase());
          }
        }

        // Construir el set de códigos de permiso activos
        const codes = new Set<string>();
        userRole.id_permisos.forEach((pId: string) => {
          const match = permisos.find(p => p.permiso_id === pId);
          if (match && match.codigo) {
            const lowerCode = match.codigo.toLowerCase();
            // Filtrar los permisos virtualmente desactivados
            if (!disabledVirtuals.includes(lowerCode)) {
              codes.add(lowerCode);
            }
          }
        });
        
        this.session.setPermissions(codes);

        // Cachear todos los permisos y roles disponibles para la UI
        this.availablePermissions.set(permisos);
        this.allRoles.set(roles);

        // Resolver y actualizar el nombre del rol dinámicamente sin suplantar identidad por rol/subcadena
        const roleName = userRole.nombre.toUpperCase();
        const currentUser = this.session.user();
        if (currentUser) {
          // El id y el email del usuario en sesión vienen del token (UserMapper al iniciar, SessionStore al restaurar)
          const currentUserId = (currentUser.id || '').trim();
          const currentEmail = (currentUser.email || '').trim().toLowerCase();

          const userList = users || [];
          const matchedById = currentUserId
            ? userList.find(u => (u.user_id || '').trim() === currentUserId)
            : undefined;
          const matchedByEmail = !matchedById && currentEmail
            ? userList.find(u => (u.email || '').trim().toLowerCase() === currentEmail)
            : undefined;
          const matchedUser = matchedById ?? matchedByEmail;

          let firstName = currentUser.firstName || '';
          let lastName = currentUser.lastName || '';
          let finalName = currentUser.name;
          let userEmail = currentUser.email;
          let userId = currentUser.id;

          if (matchedUser) {
            firstName = matchedUser.nombres || '';
            lastName = matchedUser.apellidos || '';
            finalName = `${matchedUser.nombres || ''} ${matchedUser.apellidos || ''}`.trim() || matchedUser.email || currentUser.name;
            userEmail = matchedUser.email || currentUser.email;
            userId = matchedUser.user_id || currentUser.id;
          }

          this.session.setUser({
            ...currentUser,
            id: userId,
            email: userEmail,
            name: finalName,
            firstName,
            lastName,
            role: roleName,
            roleId: rolId
          });
        }

        // Validar si el usuario actual sigue teniendo acceso a la ruta activa tras el cambio de permisos
        this.checkCurrentRoutePermissions();
      }),
      catchError(err => {
        this.logger.error('Error loading dynamic permissions:', err);
        const cached = this.session.cachedPermissions();
        // Solo usar permisos cacheados en caso de un fallo genuino de conexión a la red (status 0).
        // Si el servidor responde con 401/403, significa que la sesión es inválida o el rol no tiene permisos,
        // por lo que debemos limpiar los permisos cacheados inmediatamente.
        if (err.status === 0 && cached && cached.size > 0) {
          this.logger.warn('[Permissions Service] Usando permisos cacheados debido a fallo de conexión de red.');
          this.session.setPermissions(cached);
        } else {
          this.logger.warn('[Permissions Service] Error de autorización o servidor. Limpiando permisos.');
          this.clearPermissions();
        }
        return of(undefined);
      })
    );
  }

  /**
   * Carga todos los permisos del sistema desde el backend.
   */
  loadAllPermissions(): Observable<void> {
    return this.http.get<BackendPermiso[]>(`${AppEnvironment.apiUrl}/frontend/permisos/`).pipe(
      tap(permisos => this.availablePermissions.set(permisos)),
      map(() => undefined),
      catchError(err => {
        this.logger.error('Error loading all permissions:', err);
        return of(undefined);
      })
    );
  }

  /**
   * Carga todos los roles del sistema desde el backend.
   */
  loadAllRoles(): Observable<void> {
    return this.http.get<BackendRol[]>(`${AppEnvironment.apiUrl}/frontend/roles/`).pipe(
      tap(roles => this.allRoles.set(roles)),
      map(() => undefined),
      catchError(err => {
        this.logger.error('Error loading all roles:', err);
        return of(undefined);
      })
    );
  }

  /**
   * Actualiza los permisos de un rol en el backend.
   * PUT /frontend/roles/{rol_id}
   */
  updateRolePermissions(rolId: string, rolNombre: string, rolDescripcion: string, id_permisos: string[]): Observable<void> {
    const payload = {
      nombre: rolNombre,
      descripcion: rolDescripcion,
      id_permisos
    };
    return this.http.put<BackendRol>(`${AppEnvironment.apiUrl}/frontend/roles/${rolId}`, payload).pipe(
      tap(updatedRole => {
        // Actualizar el estado local con el rol modificado
        this.allRoles.update(roles =>
          roles.map(r => r.rol_id === rolId ? updatedRole : r)
        );
      }),
      map(() => undefined),
      catchError(err => {
        this.logger.error('Error updating role permissions:', err);
        throw err;
      })
    );
  }

  /**
   * Crea un nuevo rol en el backend.
   * POST /frontend/roles/
   */
  createRole(nombre: string, descripcion: string, id_permisos: string[]): Observable<BackendRol> {
    const payload = {
      nombre,
      descripcion,
      id_permisos
    };
    return this.http.post<BackendRol>(`${AppEnvironment.apiUrl}/frontend/roles/`, payload).pipe(
      switchMap(newRole => {
        if (newRole && typeof newRole.rol_id === 'string' && newRole.rol_id.trim()) {
          this.roleStore.upsert(newRole);
          return of(newRole);
        }
        // Si el backend respondió sin rol_id en el cuerpo, sincronizar el catálogo completo
        return this.loadAllRoles().pipe(
          map(() => {
            const matched = this.allRoles().find(
              r => r.nombre?.trim().toLowerCase() === nombre.trim().toLowerCase()
            );
            return matched ?? newRole;
          })
        );
      }),
      catchError(err => {
        this.logger.error('Error creating role:', err);
        throw err;
      })
    );
  }

  /**
   * Elimina un rol del backend.
   * DELETE /frontend/roles/{rol_id}
   */
  deleteRole(rolId: string): Observable<void> {
    return this.http.delete<void>(`${AppEnvironment.apiUrl}/frontend/roles/${rolId}`).pipe(
      tap(() => {
        // Remover el rol de la señal local
        this.allRoles.update(roles => roles.filter(r => r.rol_id !== rolId));
      }),
      map(() => undefined),
      catchError(err => {
        this.logger.error('Error deleting role:', err);
        throw err;
      })
    );
  }

  clearPermissions(): void {
    this.session.clearPermissions();
  }

  /**
   * Traduce módulo + acción del frontend a código de permiso del backend.
   * Ejemplo: ('Cámaras', 'editar') → 'cameras.update'
   */
  mapToPermissionCode(module: string, action: string): string {
    let act = action.toLowerCase();
    // Acciones del frontend → verbos del backend
    if (act === 'agregar' || act === 'crear') act = 'create';
    if (act === 'modificar' || act === 'actualizar' || act === 'editar') act = 'update';
    if (act === 'activar_desactivar') act = 'update'; // El backend usa .update para el toggle de estado
    if (act === 'eliminar') act = 'delete';
    if (act === 'ver') act = 'read'; // El backend usa .read, no .view

    // Módulos del frontend → recursos del backend
    let mod = module.toLowerCase();
    if (mod === 'usuarios') mod = 'users';
    if (mod === 'hosts') mod = 'hosts';
    if (mod === 'cámaras' || mod === 'camaras') mod = 'cameras';
    if (mod === 'analíticas' || mod === 'analiticas') mod = 'analytics';
    if (mod === 'horarios') mod = 'schedules';
    if (mod === 'listas') mod = 'lists';
    if (mod === 'detalles listas' || mod === 'detalles_listas') mod = 'list_details';
    if (mod === 'dashboard' || mod === 'dashboards') mod = 'dashboard';
    if (
      mod === 'configuración' ||
      mod === 'configuracion' ||
      mod === 'parámetros del sistema' ||
      mod === 'parametros del sistema' ||
      mod === 'system_parameters'
    ) {
      mod = 'system_parameters';
    }

    return `${mod}.${act}`;
  }

  hasPermission(module: string, action: string): boolean {
    if (!this.session.user()) return false;

    const code = this.mapToPermissionCode(module, action);
    return this.activePermissionCodes().has(code);
  }

  getRoleById(rolId: string): Observable<BackendRol> {
    return this.http.get<BackendRol>(`${AppEnvironment.apiUrl}/frontend/roles/${rolId}`);
  }

  getDefaultRedirectRoute(): string {
    const active = this.activePermissionCodes();

    if (active.has('dashboard.read')) return '/dashboard/dashboards';
    if (active.has('hosts.read')) return '/dashboard/nodos';
    if (active.has('cameras.read')) return '/dashboard/camaras';
    if (active.has('schedules.read')) return '/dashboard/horarios';
    if (active.has('lists.read')) return '/dashboard/listas';
    if (active.has('users.read') || active.has('roles.read')) return '/dashboard/usuarios';
    if (active.has('system_parameters.read')) return '/dashboard/configuracion';
    return '/dashboard/eventos';
  }

  checkCurrentRoutePermissions(): void {
    try {
      let route = this.router.routerState.snapshot.root;
      while (route.firstChild) {
        route = route.firstChild;
      }
      const requiredPermissions = route.data?.['permissions'] as string[];
      if (requiredPermissions && requiredPermissions.length > 0) {
        const activeCodes = this.activePermissionCodes();
        const anyPermission = route.data?.['anyPermission'] as boolean;

        const hasMatch = anyPermission
          ? requiredPermissions.some(p => activeCodes.has(p))
          : requiredPermissions.every(p => activeCodes.has(p));

        if (!hasMatch) {
          const fallback = this.getDefaultRedirectRoute();
          this.logger.warn(`[Permissions Service] El usuario actual ha perdido el acceso a esta ruta en caliente. Redirigiendo a ${fallback}.`);
          this.router.navigate([fallback]);
        }
      }
    } catch (e) {
      this.logger.error('[Permissions Service] Error al comprobar los permisos de la ruta activa:', e);
    }
  }
}
