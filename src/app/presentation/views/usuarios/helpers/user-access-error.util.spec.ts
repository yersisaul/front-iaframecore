import { describe, expect, it } from 'vitest';
import { formatUserAccessError } from './user-access-error.util';

describe('formatUserAccessError', () => {
  it('devuelve mensaje claro cuando no hay conexión (status 0)', () => {
    expect(formatUserAccessError('update_user', { status: 0 })).toContain('Sin conexión con el servidor');
  });

  it('muestra mensaje específico de sesión expirada en 401', () => {
    expect(formatUserAccessError('update_user', { status: 401 })).toContain('sesión ha expirado');
  });

  it('distingue errores 403 según la operación e incluye el detalle si existe', () => {
    expect(
      formatUserAccessError('update_user', { status: 403, error: { detail: 'No puedes degradarte' } })
    ).toBe('No tienes permisos para editar usuarios o modificar este rol. (No puedes degradarte)');

    expect(formatUserAccessError('create_role', { status: 403 })).toBe(
      'No tienes permisos para crear roles del sistema.'
    );
  });

  it('detecta conflictos conocidos (correo duplicado, rol duplicado, rol asignado)', () => {
    expect(
      formatUserAccessError('register_user', { status: 409, error: { detail: 'Email already registered' } })
    ).toBe('Ya existe una cuenta registrada con ese correo electrónico.');

    expect(
      formatUserAccessError('create_role', { status: 409, error: { detail: 'Role already exists' } })
    ).toBe('Ya existe un rol con ese nombre.');

    expect(
      formatUserAccessError('delete_role', {
        status: 409,
        error: { detail: 'Role is assigned to one or more users' }
      })
    ).toBe('No se puede eliminar el rol porque está asignado a uno o más usuarios.');
  });

  it('interpreta errores 422 de Pydantic en lista y de contraseña incorrecta', () => {
    expect(
      formatUserAccessError('update_user', {
        status: 422,
        error: {
          detail: [{ loc: ['body', 'rol_id'], msg: 'value is not a valid uuid' }]
        }
      })
    ).toBe('Datos inválidos o rechazados: rol_id: value is not a valid uuid');

    expect(
      formatUserAccessError('change_password', {
        status: 400,
        error: { detail: 'Incorrect current password' }
      })
    ).toBe('La contraseña actual ingresada es incorrecta.');
  });

  it('evita mostrar el mensaje falso de contraseña incorrecta en error 500 al cambiar clave', () => {
    const msg = formatUserAccessError('change_password', {
      status: 500,
      message: 'Http failure response for /api/frontend/users/1: 500 Internal Server Error'
    });
    expect(msg).toContain('Error interno del servidor (500)');
    expect(msg).not.toContain('contraseña actual');
  });

  it('traduce restricciones del servidor sobre auto-edición o último administrador', () => {
    expect(
      formatUserAccessError('update_user', {
        status: 400,
        error: { detail: 'Cannot change your own role' }
      })
    ).toContain('modificar tu propio usuario');

    expect(
      formatUserAccessError('update_user', {
        status: 409,
        error: { detail: 'Cannot remove the last admin user' }
      })
    ).toContain('al menos un administrador activo');
  });
});

