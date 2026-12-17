import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from './auth.service';
import { SessionStore } from './session-store.service';
import { AppEnvironment } from '../config/app-environment';
import { LoginRequestDTO } from '../../data/repositories/dtos/login-request.dto';
import { AuthResponseDTO } from '../../data/repositories/dtos/auth-response.dto';
import { IAuthRepository } from '../domain/repositories/auth.repository';
import { AuthHttpRepository } from '../../data/repositories/auth-http.repository';

describe('AuthService', () => {
  let service: AuthService;
  let httpMock: HttpTestingController;

  const mockAuthResponse: AuthResponseDTO = {
    access_token: 'mock-jwt-token-xyz',
    token_type: 'bearer',
    usuario: 'testadmin@iaframecore.com',
    rol_id: '73bd9b9e-53da-4901-8bd8-9a127081e61b'
  };

  beforeEach(() => {
    // Si un test deja peticiones abiertas, su afterEach falla antes que el reset global: así no arrastra al resto
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        AuthService,
        { provide: IAuthRepository, useClass: AuthHttpRepository }
      ]
    });

    service = TestBed.inject(AuthService);
    httpMock = TestBed.inject(HttpTestingController);
    sessionStorage.clear();
    AppEnvironment.apiKey = 'REPLACE_WITH_YOUR_JWT_API_KEY';
  });

  afterEach(() => {
    httpMock.verify();
    sessionStorage.clear();
  });

  it('should be created and have initial null state', () => {
    expect(service).toBeTruthy();
    expect(service.currentUser()).toBeNull();
    expect(service.isAuthenticated()).toBe(false);
    expect(service.isAdmin()).toBe(false);
  });

  describe('login', () => {
    it('should authenticate user, store token and update signals on success', () => {
      const credentials: LoginRequestDTO = { email: 'testadmin@iaframecore.com', password: 'secret' };
      let emitted = false;

      service.login(credentials).subscribe(user => {
        emitted = true;
        expect(user).toBeTruthy();
        expect(user.email).toBe('testadmin@iaframecore.com');
        expect(service.currentUser()).toEqual(user);
        expect(service.isAuthenticated()).toBe(true);
        // isAdmin ahora depende del permiso 'roles.create' que fue cargado desde el backend

        expect(sessionStorage.getItem('auth_token')).toBe('mock-jwt-token-xyz');
        expect(sessionStorage.getItem('auth_user')).toContain('testadmin@iaframecore.com');
      });

      const req = httpMock.expectOne(`${AppEnvironment.apiUrl}/auth/login`);
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ email: 'testadmin@iaframecore.com', password: 'secret' });
      req.flush(mockAuthResponse);

      const rolesReq = httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/roles/`);
      expect(rolesReq.request.method).toBe('GET');
      rolesReq.flush([
        { rol_id: '73bd9b9e-53da-4901-8bd8-9a127081e61b', nombre: 'ADMIN', descripcion: 'Admin role', id_permisos: ['p1'] }
      ]);

      const permissionsReq = httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/permisos/`);
      expect(permissionsReq.request.method).toBe('GET');
      permissionsReq.flush([
        { permiso_id: 'p1', codigo: 'roles.create', descripcion: 'Crear roles' }
      ]);

      // PermissionsService carga también los usuarios (forkJoin): sin esta respuesta el login nunca emite
      const usersReq = httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/users/`);
      expect(usersReq.request.method).toBe('GET');
      usersReq.flush([]);

      expect(emitted).toBe(true);
    });

    it('should clear local storage, user signal and throw error on failed login', () => {
      const credentials: LoginRequestDTO = { email: 'testadmin@iaframecore.com', password: 'wrong' };

      service.login(credentials).subscribe({
        next: () => expect.fail('should have failed'),
        error: (err) => {
          expect(err).toBeTruthy();
          expect(service.currentUser()).toBeNull();
          expect(service.isAuthenticated()).toBe(false);
          expect(sessionStorage.getItem('auth_token')).toBeNull();
        }
      });

      const req = httpMock.expectOne(`${AppEnvironment.apiUrl}/auth/login`);
      req.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });
    });

    it('should resolve the JWT user even when /frontend/users/ lists another user with the same rol_id first', () => {
      const makeJwt = (payload: Record<string, unknown>): string => {
        const enc = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        return `${enc({ alg: 'HS256', typ: 'JWT' })}.${enc(payload)}.sig`;
      };

      const roleId = 'role-shared-admin';
      const jwtToken = makeJwt({ sub: 'realb@iaframecore.com', user_id: 'uuid-real-b', role: roleId });
      let loggedUser: any;

      service.login({ email: 'realb@iaframecore.com', password: 'secret' }).subscribe(u => {
        loggedUser = u;
      });

      httpMock.expectOne(`${AppEnvironment.apiUrl}/auth/login`).flush({
        access_token: jwtToken,
        token_type: 'bearer',
        usuario: 'realb@iaframecore.com',
        rol_id: roleId
      });

      httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/roles/`).flush([
        { rol_id: roleId, nombre: 'ADMIN', descripcion: '', id_permisos: ['p1'] }
      ]);
      httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/permisos/`).flush([
        { permiso_id: 'p1', codigo: 'roles.create', descripcion: 'Crear roles' }
      ]);
      httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/users/`).flush([
        {
          user_id: 'uuid-other-a',
          email: 'othera@iaframecore.com',
          nombres: 'Otro',
          apellidos: 'Usuario',
          rol_id: roleId,
          created_at: '2026-01-01T00:00:00Z'
        },
        {
          user_id: 'uuid-real-b',
          email: 'realb@iaframecore.com',
          nombres: 'Real',
          apellidos: 'Usuario B',
          rol_id: roleId,
          created_at: '2026-01-02T00:00:00Z'
        }
      ]);

      expect(loggedUser).toBeTruthy();
      expect(loggedUser.id).toBe('uuid-real-b');
      expect(loggedUser.email).toBe('realb@iaframecore.com');
      expect(loggedUser.firstName).toBe('Real');
      expect(loggedUser.lastName).toBe('Usuario B');
      expect(loggedUser.role).toBe('ADMIN');
    });

    it('should keep the token user_id and email when /frontend/users/ fails with 403', () => {
      const enc = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const roleId = 'role-op';
      const jwtToken = `${enc({ alg: 'HS256' })}.${enc({ sub: 'operador@iaframecore.com', user_id: 'uuid-op-1', role: roleId })}.sig`;
      let loggedUser: any;

      service.login({ email: 'operador@iaframecore.com', password: 'secret' }).subscribe(u => {
        loggedUser = u;
      });

      httpMock.expectOne(`${AppEnvironment.apiUrl}/auth/login`).flush({
        access_token: jwtToken,
        token_type: 'bearer',
        usuario: 'operador@iaframecore.com',
        rol_id: roleId
      });

      httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/roles/`).flush([
        { rol_id: roleId, nombre: 'OPERADOR', descripcion: '', id_permisos: [] }
      ]);
      httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/permisos/`).flush([]);
      httpMock.expectOne(`${AppEnvironment.apiUrl}/frontend/users/`).flush('Forbidden', {
        status: 403,
        statusText: 'Forbidden'
      });

      expect(loggedUser).toBeTruthy();
      expect(loggedUser.id).toBe('uuid-op-1');
      expect(loggedUser.email).toBe('operador@iaframecore.com');
      expect(loggedUser.role).toBe('OPERADOR');
    });
  });

  describe('logout', () => {
    it('should clear user signal and remove token from local storage', () => {
      TestBed.inject(SessionStore).start('token', {
        id: 'testadmin',
        email: 'testadmin@iaframecore.com',
        name: 'Test Admin',
        role: 'ADMIN',
        createdAt: new Date()
      });
      expect(service.isAuthenticated()).toBe(true);

      service.logout().subscribe(() => {
        expect(service.currentUser()).toBeNull();
        expect(service.isAuthenticated()).toBe(false);
        expect(sessionStorage.getItem('auth_token')).toBeNull();
        expect(sessionStorage.getItem('auth_user')).toBeNull();
      });
    });
  });

  describe('checkSession', () => {
    it('should restore user state from local storage if data exists', () => {
      const userDate = new Date();
      sessionStorage.setItem('mock-jwt-token-xyz', 'mock-jwt-token-xyz'); // Wait, checkSession uses sessionStorage auth_token
      sessionStorage.setItem('auth_token', 'mock-jwt-token-xyz');
      sessionStorage.setItem('auth_user', JSON.stringify({
        id: 'testadmin',
        email: 'testadmin@iaframecore.com',
        name: 'Test Admin',
        role: 'ADMIN',
        createdAt: userDate.toISOString()
      }));

      service.checkSession().subscribe(user => {
        expect(user).toBeTruthy();
        expect(user?.email).toBe('testadmin@iaframecore.com');
        expect(user?.role).toBe('ADMIN');
        expect(service.currentUser()).toEqual(user);
        expect(service.isAuthenticated()).toBe(true);
      });
    });

    it('should return null and clear user state if no data exists in local storage', () => {
      service.checkSession().subscribe(user => {
        expect(user).toBeNull();
        expect(service.currentUser()).toBeNull();
        expect(service.isAuthenticated()).toBe(false);
      });
    });
  });
});
