import { describe, expect, it } from 'vitest';
import {
  extractHttpErrorDetail,
  flattenHttpErrorDetail,
  getHttpErrorStatus
} from './http-error.util';

describe('http-error.util', () => {
  it('aplana el detail de FastAPI/Pydantic: texto, lista mixta con ruta (sin «body») u objeto con message', () => {
    expect(flattenHttpErrorDetail('  falta zona  ')).toEqual(['falta zona']);
    expect(
      flattenHttpErrorDetail([
        "zona 1: tipo desconocido: 'nave'",
        { loc: ['body', 'prompt'], msg: 'String should have at least 3 characters' }
      ])
    ).toEqual(["zona 1: tipo desconocido: 'nave'", 'prompt: String should have at least 3 characters']);
    expect(flattenHttpErrorDetail([{ loc: ['body', 'prompt'], msg: 'corto' }], { withLocation: false })).toEqual(['corto']);
    expect(flattenHttpErrorDetail({ message: 'sin rostro' })).toEqual(['sin rostro']);
    expect(flattenHttpErrorDetail(undefined)).toEqual([]);
  });

  it('extrae el detalle legible o devuelve el texto por defecto de quien llama', () => {
    expect(extractHttpErrorDetail({ error: { detail: 'yolo26m.pt no detecta Capucha' } }, 'x')).toBe(
      'yolo26m.pt no detecta Capucha'
    );
    expect(
      extractHttpErrorDetail(
        {
          error: {
            detail: [
              "zona 1: tipo desconocido: 'nave'",
              { loc: ['body', 'prompt'], msg: 'String should have at least 3 characters' }
            ]
          }
        },
        'x'
      )
    ).toBe("zona 1: tipo desconocido: 'nave'; prompt: String should have at least 3 characters");
    expect(extractHttpErrorDetail({ error: 'Bad Gateway' }, 'x')).toBe('Bad Gateway');
    expect(extractHttpErrorDetail({ message: 'Timeout has occurred' }, 'x')).toBe('Timeout has occurred');
    expect(extractHttpErrorDetail({}, 'No se pudo guardar.')).toBe('No se pudo guardar.');
  });

  it('lee el status HTTP solo si es numérico', () => {
    expect(getHttpErrorStatus({ status: 429 })).toBe(429);
    expect(getHttpErrorStatus({ status: '429' })).toBeUndefined();
    expect(getHttpErrorStatus(null)).toBeUndefined();
  });
});
