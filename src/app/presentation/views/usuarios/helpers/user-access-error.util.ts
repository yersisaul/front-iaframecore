import {
  extractHttpErrorDetail,
  flattenHttpErrorDetail,
  getHttpErrorStatus
} from '../../../../core/utils/http-error.util';

export type UserAccessAction =
  | 'load_users'
  | 'register_user'
  | 'update_user'
  | 'change_password'
  | 'delete_user'
  | 'create_role'
  | 'delete_role'
  | 'update_role_permissions';

interface ActionErrorMetadata {
  forbiddenMessage: string;
  notFoundMessage: string;
  conflictMessage: string;
  fallbackMessage: string;
}

const ACTION_ERROR_METADATA: Record<UserAccessAction, ActionErrorMetadata> = {
  load_users: {
    forbiddenMessage: 'No tienes permisos para consultar la lista de usuarios.',
    notFoundMessage: 'No se encontró el recurso de usuarios en el servidor.',
    conflictMessage: 'Conflicto al consultar la lista de usuarios.',
    fallbackMessage: 'No se pudieron cargar los usuarios.'
  },
  register_user: {
    forbiddenMessage: 'No tienes permisos para registrar nuevos usuarios.',
    notFoundMessage: 'El rol seleccionado ya no existe en el sistema.',
    conflictMessage: 'Ya existe una cuenta registrada con ese correo electrónico.',
    fallbackMessage: 'No se pudo registrar el nuevo usuario.'
  },
  update_user: {
    forbiddenMessage: 'No tienes permisos para editar usuarios o modificar este rol.',
    notFoundMessage: 'El usuario o el rol seleccionado ya no existe en el sistema.',
    conflictMessage: 'No se pudo actualizar: el correo ya está en uso o el cambio entra en conflicto.',
    fallbackMessage: 'No se pudieron actualizar los datos del usuario.'
  },
  change_password: {
    forbiddenMessage: 'No tienes permisos para cambiar la contraseña de este usuario.',
    notFoundMessage: 'El usuario seleccionado ya no existe en el sistema.',
    conflictMessage: 'No se pudo actualizar la contraseña por conflicto con el estado actual.',
    fallbackMessage: 'No se pudo actualizar la contraseña.'
  },
  delete_user: {
    forbiddenMessage: 'No tienes permisos para eliminar usuarios.',
    notFoundMessage: 'El usuario ya no existe o fue eliminado previamente.',
    conflictMessage: 'No se puede eliminar este usuario porque está protegido o tiene dependencias activas.',
    fallbackMessage: 'No se pudo eliminar al usuario.'
  },
  create_role: {
    forbiddenMessage: 'No tienes permisos para crear roles del sistema.',
    notFoundMessage: 'No se encontraron los permisos base necesarios para crear el rol.',
    conflictMessage: 'Ya existe un rol registrado con ese nombre.',
    fallbackMessage: 'No se pudo crear el rol.'
  },
  delete_role: {
    forbiddenMessage: 'No tienes permisos para eliminar roles.',
    notFoundMessage: 'El rol ya no existe o fue eliminado previamente.',
    conflictMessage: 'No se puede eliminar el rol porque está asignado a uno o más usuarios.',
    fallbackMessage: 'No se pudo eliminar el rol.'
  },
  update_role_permissions: {
    forbiddenMessage: 'No tienes permisos para modificar los permisos de este rol.',
    notFoundMessage: 'El rol o permiso seleccionado ya no existe en el sistema.',
    conflictMessage: 'Conflicto al actualizar los permisos del rol.',
    fallbackMessage: 'No se pudo actualizar el permiso del rol.'
  }
};

function extractCleanServerDetail(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err.trim();

  const anyErr = err as { error?: unknown; detail?: unknown; message?: unknown } | null;
  const body = anyErr?.error as { detail?: unknown; message?: unknown } | string | undefined;

  const rawDetail = typeof body === 'object' && body ? body.detail ?? anyErr?.detail : anyErr?.detail;
  const flattened = flattenHttpErrorDetail(rawDetail, { withLocation: true });
  if (flattened.length > 0) {
    return flattened.join('; ');
  }

  if (typeof body === 'string' && body.trim()) {
    return body.trim();
  }
  if (typeof body === 'object' && body && typeof body.message === 'string' && body.message.trim()) {
    return body.message.trim();
  }

  const fallbackDetail = extractHttpErrorDetail(err, '');
  if (fallbackDetail && !/^Http failure response/i.test(fallbackDetail)) {
    return fallbackDetail.trim();
  }
  return '';
}

function translateKnownDetail(action: UserAccessAction, detail: string): string | null {
  const lower = detail.toLowerCase();

  if (lower.includes('assigned to one or more users')) {
    return 'No se puede eliminar el rol porque está asignado a uno o más usuarios.';
  }
  if (
    lower.includes('email already') ||
    lower.includes('already registered') ||
    lower.includes('correo ya') ||
    (action === 'register_user' && lower.includes('already exists')) ||
    (action === 'update_user' && lower.includes('already exists') && lower.includes('email'))
  ) {
    return 'Ya existe una cuenta registrada con ese correo electrónico.';
  }
  if (action === 'create_role' && (lower.includes('already exists') || lower.includes('ya existe'))) {
    return 'Ya existe un rol con ese nombre.';
  }
  if (
    action === 'change_password' &&
    (lower.includes('incorrect') || lower.includes('invalid password') || lower.includes('wrong password') || lower.includes('contraseña actual'))
  ) {
    return 'La contraseña actual ingresada es incorrecta.';
  }
  if (
    lower.includes('own role') ||
    lower.includes('propio rol') ||
    lower.includes('yourself') ||
    lower.includes('mismo usuario') ||
    lower.includes('self')
  ) {
    return `El servidor no permite modificar tu propio usuario en esta acción (${detail}).`;
  }
  if (lower.includes('last admin') || lower.includes('último administrador') || lower.includes('only admin')) {
    return 'No se puede realizar el cambio porque el sistema requiere al menos un administrador activo.';
  }
  if (lower.includes('missing api key')) {
    return 'Falta la clave de autenticación (API Key) hacia el servidor.';
  }
  return null;
}

/**
 * Convierte errores HTTP/Pydantic/locales de Gestión de Accesos en un mensaje específico y accionable.
 */
export function formatUserAccessError(action: UserAccessAction, err: unknown): string {
  const meta = ACTION_ERROR_METADATA[action];
  const status = getHttpErrorStatus(err);
  const rawDetail = extractCleanServerDetail(err);
  const translated = rawDetail ? translateKnownDetail(action, rawDetail) : null;

  if (translated) {
    return translated;
  }

  if (status === 0) {
    return 'Sin conexión con el servidor. Verifica tu red e inténtalo nuevamente.';
  }
  if (status === 401) {
    return 'Tu sesión ha expirado o no es válida. Vuelve a iniciar sesión.';
  }
  if (status === 403) {
    return rawDetail ? `${meta.forbiddenMessage} (${rawDetail})` : meta.forbiddenMessage;
  }
  if (status === 404) {
    return rawDetail ? `${meta.notFoundMessage} (${rawDetail})` : meta.notFoundMessage;
  }
  if (status === 409) {
    return rawDetail || meta.conflictMessage;
  }
  if (status === 400 || status === 422) {
    if (rawDetail) {
      return `Datos inválidos o rechazados: ${rawDetail}`;
    }
    return 'Los datos enviados no cumplen con las validaciones del servidor.';
  }
  if (status !== undefined && status >= 500) {
    return rawDetail
      ? `Error interno del servidor (${status}): ${rawDetail}`
      : `Error interno del servidor (${status}). Inténtalo nuevamente en unos momentos.`;
  }

  return rawDetail || meta.fallbackMessage;
}

