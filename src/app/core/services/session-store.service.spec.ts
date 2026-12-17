import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { User } from '../domain/entities/user.entity';
import { SessionStore } from './session-store.service';

describe('SessionStore', () => {
  let store: SessionStore;
  const user: User = {
    id: 'u-1',
    email: 'ana@iaframecore.com',
    name: 'Ana',
    firstName: 'Ana',
    lastName: 'Pérez',
    role: 'ADMIN',
    roleId: 'r-1',
    createdAt: new Date('2026-01-02T03:04:05.000Z')
  };

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    TestBed.resetTestingModule();
    store = TestBed.inject(SessionStore);
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it('abre, restaura y cierra la sesión con su persistencia', () => {
    store.start('jwt-1', user);
    expect(store.isAuthenticated()).toBe(true);
    expect(store.token()).toBe('jwt-1');
    expect(sessionStorage.getItem('auth_token')).toBe('jwt-1');

    TestBed.resetTestingModule();
    const restored = TestBed.inject(SessionStore).restore();
    expect(restored).toEqual(user);

    store.clear();
    expect(store.user()).toBeNull();
    expect(store.token()).toBeNull();
    expect(sessionStorage.getItem('auth_token')).toBeNull();
    expect(sessionStorage.getItem('auth_user')).toBeNull();
  });

  it('sin token o con el usuario dañado no hay sesión que restaurar', () => {
    sessionStorage.setItem('auth_user', JSON.stringify({ id: 'u-1' }));
    expect(store.restore()).toBeNull();

    sessionStorage.setItem('auth_token', 'jwt');
    sessionStorage.setItem('auth_user', '{no es json');
    expect(store.restore()).toBeNull();
    expect(sessionStorage.getItem('auth_token')).toBeNull();
  });

  it('permisos: códigos activos, administrador y respaldo en localStorage', () => {
    store.setPermissions(new Set(['roles.create', 'cameras.read']));
    expect(store.isAdmin()).toBe(true);
    expect(store.has('cameras.read')).toBe(true);
    expect(store.cachedPermissions()).toEqual(new Set(['roles.create', 'cameras.read']));

    store.clearPermissions();
    expect(store.isAdmin()).toBe(false);
    expect(store.cachedPermissions().size).toBe(0);
  });

  it('patchUser actualiza el usuario actual y su copia guardada', () => {
    store.start('jwt', user);
    store.patchUser({ role: 'OPERADOR', roleId: 'r-2' });
    expect(store.user()?.role).toBe('OPERADOR');
    expect(JSON.parse(sessionStorage.getItem('auth_user')!).roleId).toBe('r-2');
  });

  it('restore limpia la sesión si el JWT está expirado', () => {
    const enc = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const expiredJwt = `${enc({ alg: 'HS256' })}.${enc({ sub: 'a@iaframecore.com', user_id: 'u-1', exp: 1000 })}.sig`;
    store.start(expiredJwt, user);

    TestBed.resetTestingModule();
    const freshStore = TestBed.inject(SessionStore);
    expect(freshStore.restore()).toBeNull();
    expect(sessionStorage.getItem('auth_token')).toBeNull();
    expect(sessionStorage.getItem('auth_user')).toBeNull();
  });

  describe('restore con el usuario del token', () => {
    const enc = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    // Claims que emite el backend al iniciar sesión
    const jwtFor = (userId: string) => `${enc({ alg: 'HS256' })}.${enc({
      sub: 'real@iaframecore.com', role: 'r-1', user_id: userId, exp: Math.floor(Date.now() / 1000) + 3600
    })}.sig`;

    it('descarta la sesión si el usuario guardado no es el del token', () => {
      store.start(jwtFor('u-real'), { ...user, id: 'real@iaframecore.com' });

      TestBed.resetTestingModule();
      const freshStore = TestBed.inject(SessionStore);
      expect(freshStore.restore()).toBeNull();
      expect(freshStore.user()).toBeNull();
      expect(sessionStorage.getItem('auth_token')).toBeNull();
      expect(sessionStorage.getItem('auth_user')).toBeNull();
    });

    it('restaura la sesión cuando el usuario guardado es el del token', () => {
      store.start(jwtFor('u-real'), { ...user, id: 'u-real' });

      TestBed.resetTestingModule();
      const freshStore = TestBed.inject(SessionStore);
      expect(freshStore.restore()?.id).toBe('u-real');
    });
  });
});
