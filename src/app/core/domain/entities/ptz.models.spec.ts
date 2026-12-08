import { describe, expect, it } from 'vitest';
import {
  PTZ_MAX_REQUEST_ID_LENGTH,
  clampPtzAxis,
  createPtzRequestId,
  sanitizePtzRequestId
} from './ptz.models';

describe('ptz.models helpers', () => {
  it('clampPtzAxis recorta valores fuera de [-1, 1] y convierte no finitos o -0 a 0', () => {
    expect(clampPtzAxis(0.5)).toBe(0.5);
    expect(clampPtzAxis(-0.6)).toBe(-0.6);
    expect(clampPtzAxis(2.4)).toBe(1);
    expect(clampPtzAxis(-3.1)).toBe(-1);
    expect(clampPtzAxis(Number.NaN)).toBe(0);
    expect(clampPtzAxis(Number.POSITIVE_INFINITY)).toBe(0);
    expect(Object.is(clampPtzAxis(-0), 0)).toBe(true);
  });

  it('sanitizePtzRequestId normaliza espacios y trunca al máximo de 128 caracteres', () => {
    expect(sanitizePtzRequestId(undefined)).toBeUndefined();
    expect(sanitizePtzRequestId('   ')).toBeUndefined();
    expect(sanitizePtzRequestId('  req-123  ')).toBe('req-123');

    const longId = 'x'.repeat(200);
    expect(sanitizePtzRequestId(longId)?.length).toBe(PTZ_MAX_REQUEST_ID_LENGTH);
  });

  it('createPtzRequestId genera IDs válidos dentro de 128 caracteres', () => {
    const id = createPtzRequestId('preset');
    expect(id.startsWith('preset-')).toBe(true);
    expect(id.length).toBeLessThanOrEqual(PTZ_MAX_REQUEST_ID_LENGTH);
  });
});

