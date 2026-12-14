export type WebRtcResultCode =
  | 'conectado'
  | 'tiempo_agotado'
  | 'srt_desactivado'
  | 'sin_publicador'
  | 'camara_desconocida'
  | 'parametro_invalido'
  | 'sin_permiso'
  | 'camara_no_encontrada'
  | 'host_desconectado'
  | 'sin_respuesta_host'
  | 'error_interno'
  | 'media_error'
  | 'sin_fotogramas'
  | 'camara_recuperando'
  | 'sin_senal'
  | (string & {});

export interface WebRtcStartBody {
  camera_id: string;
  request_id?: string;
}

export interface WebRtcStopBody {
  camera_id: string;
}

export interface WebRtcResultBody {
  camera_id: string;
  request_id: string | null;
  user_id?: string;
  ok: boolean;
  codigo: WebRtcResultCode;
  error?: string;
  fingerprint_host?: string;
}

export interface WebRtcSlotError {
  code: WebRtcResultCode;
  title: string;
  detail: string | null;
  message: string;
  retryable: boolean;
  awaitsHostReconnect: boolean;
}

export interface WebRtcResyncEvent {
  cameraId: string;
  requestId: string;
}

export const WEBRTC_MAX_REQUEST_ID_LENGTH = 128;
/** Tiempo máximo de espera en cliente antes de asumir falta de respuesta del backend/host (> 30 s del backend). */
export const WEBRTC_CLIENT_RESULT_TIMEOUT_MS = 35_000;
/** Tiempo máximo para recibir el primer fotograma real tras negociar MediaMTX (`ok: true`). */
export const WEBRTC_FIRST_FRAME_TIMEOUT_MS = 12_000;
/** Tiempo de gracia cuando ICE cae a `disconnected` antes de reportar pérdida de señal. */
export const WEBRTC_ICE_DISCONNECTED_TIMEOUT_MS = 8_000;
/** Intervalo de muestreo de estadísticas `inbound-rtp` de vídeo para detectar congelamiento de frames. */
export const WEBRTC_STATS_POLL_INTERVAL_MS = 3_000;
/** Ventana máxima sin avance real de fotogramas/bytes o con track silenciado antes de declarar stall. */
export const WEBRTC_STALL_TIMEOUT_MS = 8_000;
/** Máximo de renegociaciones automáticas consecutivas ante un stall de flujo antes de marcar error. */
export const WEBRTC_MAX_AUTO_RECOVERY_ATTEMPTS = 2;

/** Normaliza y acota un `request_id` al máximo permitido por el backend (128 caracteres). */
export function sanitizeWebRtcRequestId(requestId?: string | null): string | undefined {
  if (typeof requestId !== 'string') return undefined;
  const trimmed = requestId.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, WEBRTC_MAX_REQUEST_ID_LENGTH);
}

/** Genera un `request_id` único (≤ 128 caracteres) para correlacionar respuestas `webrtc_result`. */
export function createWebRtcRequestId(prefix = 'rtc'): string {
  const safePrefix = (prefix || 'rtc').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'rtc';
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${safePrefix}-${uuid}`.slice(0, WEBRTC_MAX_REQUEST_ID_LENGTH);
}

interface WebRtcErrorPolicy {
  title: string;
  defaultDetail?: string | null;
  includeServerErrorAsDetail?: boolean;
  fallbackMessage: string;
  retryable: boolean;
  awaitsHostReconnect: boolean;
}

const WEBRTC_ERROR_POLICIES: Record<string, WebRtcErrorPolicy> = {
  tiempo_agotado: {
    title: 'Tiempo agotado',
    includeServerErrorAsDetail: true,
    fallbackMessage: 'La cámara no inició la transmisión de vídeo a tiempo.',
    retryable: true,
    awaitsHostReconnect: false
  },
  sin_respuesta_host: {
    title: 'Sin respuesta del nodo',
    fallbackMessage: 'El nodo no respondió a la solicitud de vídeo.',
    retryable: true,
    awaitsHostReconnect: false
  },
  host_desconectado: {
    title: 'Nodo desconectado',
    defaultDetail: 'Esperando reconexión',
    fallbackMessage: 'El nodo de esta cámara está desconectado.',
    retryable: true,
    awaitsHostReconnect: true
  },
  error_interno: {
    title: 'Error de conexión',
    fallbackMessage: 'Ocurrió un error interno al iniciar la transmisión.',
    retryable: true,
    awaitsHostReconnect: false
  },
  media_error: {
    title: 'Error de vídeo',
    fallbackMessage: 'No se pudo establecer la transmisión de vídeo con MediaMTX.',
    retryable: true,
    awaitsHostReconnect: false
  },
  camara_recuperando: {
    title: 'Recuperando señal',
    defaultDetail: 'La cámara intenta reconectar',
    fallbackMessage: 'La cámara está en recuperación y aún no emite vídeo.',
    retryable: true,
    awaitsHostReconnect: false
  },
  sin_senal: {
    title: 'Cámara sin señal',
    defaultDetail: 'Sin transmisión de vídeo',
    fallbackMessage: 'La cámara está desconectada y no envía fotogramas.',
    retryable: true,
    awaitsHostReconnect: false
  },
  sin_fotogramas: {
    title: 'Sin señal de vídeo',
    defaultDetail: 'No llegan fotogramas',
    fallbackMessage: 'Se conectó al servidor de medios pero no se recibieron fotogramas.',
    retryable: true,
    awaitsHostReconnect: false
  },
  srt_desactivado: {
    title: 'Streaming desactivado',
    fallbackMessage: 'La publicación de vídeo (SRT) está desactivada en este nodo.',
    retryable: false,
    awaitsHostReconnect: false
  },
  sin_publicador: {
    title: 'Sin transmisión activa',
    fallbackMessage: 'La cámara no tiene publicador activo en el nodo.',
    retryable: false,
    awaitsHostReconnect: false
  },
  camara_desconocida: {
    title: 'Cámara no configurada',
    fallbackMessage: 'El nodo no reconoce esta cámara.',
    retryable: false,
    awaitsHostReconnect: false
  },
  sin_permiso: {
    title: 'Sin permisos',
    fallbackMessage: 'Tu rol no tiene permiso para ver esta cámara.',
    retryable: false,
    awaitsHostReconnect: false
  },
  camara_no_encontrada: {
    title: 'Cámara no encontrada',
    fallbackMessage: 'La cámara solicitada no existe.',
    retryable: false,
    awaitsHostReconnect: false
  },
  parametro_invalido: {
    title: 'Solicitud inválida',
    fallbackMessage: 'Parámetro inválido al solicitar el vídeo.',
    retryable: false,
    awaitsHostReconnect: false
  }
};

const DEFAULT_ERROR_POLICY: WebRtcErrorPolicy = {
  title: 'No se pudo cargar el vídeo',
  fallbackMessage: 'No se pudo iniciar la transmisión de esta cámara.',
  retryable: true,
  awaitsHostReconnect: false
};

/** Traduce un `webrtc_result` fallido o error de enlace a su estado visual y política de reintento. */
export function resolveWebRtcSlotError(
  result: Pick<WebRtcResultBody, 'codigo' | 'error'>
): WebRtcSlotError {
  const code = String(result.codigo || 'error_interno');
  const policy = WEBRTC_ERROR_POLICIES[code] ?? DEFAULT_ERROR_POLICY;
  const rawMessage = typeof result.error === 'string' ? result.error.trim() : '';
  const detail = policy.defaultDetail ?? (policy.includeServerErrorAsDetail ? (rawMessage || null) : null);

  return {
    code,
    title: policy.title,
    detail,
    message: rawMessage || policy.fallbackMessage,
    retryable: policy.retryable,
    awaitsHostReconnect: policy.awaitsHostReconnect
  };
}

