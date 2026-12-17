import { describe, expect, it } from 'vitest';
import { decodeJwtPayload, extractJwtIdentity, isJwtExpired } from './jwt.util';

function makeJwt(payload: Record<string, unknown>): string {
  const toBase64Url = (obj: unknown): string => {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    const binary = Array.from(bytes, b => String.fromCharCode(b)).join('');
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  return `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url(payload)}.sig`;
}

describe('jwt.util', () => {
  it('reads the identity claims the backend emits', () => {
    const token = makeJwt({
      sub: 'maria@iaframecore.com',
      role: 'role-admin',
      user_id: 'user-uuid-2',
      exp: 1900000000,
      iat: 1800000000,
      jti: 'abc',
      iss: 'azor',
      aud: 'frontend'
    });

    expect(extractJwtIdentity(token)).toEqual({
      userId: 'user-uuid-2',
      email: 'maria@iaframecore.com',
      roleId: 'role-admin',
      exp: 1900000000
    });
  });

  it('decodes UTF-8 payloads', () => {
    expect(decodeJwtPayload(makeJwt({ sub: 'peña@iaframecore.com' }))).toMatchObject({ sub: 'peña@iaframecore.com' });
  });

  it('returns null for non-JWT mock tokens or malformed inputs', () => {
    expect(decodeJwtPayload(null)).toBeNull();
    expect(decodeJwtPayload('')).toBeNull();
    expect(decodeJwtPayload('mock-jwt-token-xyz')).toBeNull();
    expect(decodeJwtPayload('a.not-valid-base64!.c')).toBeNull();
    expect(extractJwtIdentity('mock-jwt-token-xyz')).toBeNull();
  });

  it('evaluates expiration only for JWTs with numeric exp', () => {
    const nowSec = Math.floor(1700000000000 / 1000);
    expect(isJwtExpired(makeJwt({ user_id: 'u1', exp: nowSec - 10 }), nowSec * 1000)).toBe(true);
    expect(isJwtExpired(makeJwt({ user_id: 'u1', exp: nowSec + 60 }), nowSec * 1000)).toBe(false);
    expect(isJwtExpired(makeJwt({ user_id: 'u1' }), nowSec * 1000)).toBe(false);
    expect(isJwtExpired('mock-jwt-token-xyz', nowSec * 1000)).toBe(false);
  });
});
