import { Injectable, inject, effect, computed } from '@angular/core';
import { LoggerService } from '../../core/services/logger.service';
import { Subject } from 'rxjs';
import { AuthService } from './auth.service';
import { SessionStore } from './session-store.service';
import { HttpClient } from '@angular/common/http';
import { AppEnvironment } from '../config/app-environment';

@Injectable({
  providedIn: 'root'
})
export class WebsocketConnectionService {
  private readonly logger = inject(LoggerService);
  private readonly session = inject(SessionStore);
  private authService = inject(AuthService);
  private http = inject(HttpClient);

  private socket: WebSocket | null = null;
  private reconnectTimeout: any = null;
  private isConnecting = false;
  private maxReconnectDelay = 30000;
  private reconnectDelay = 2000;

  // Stream expuesto para que los despachadores (handlers) consuman los mensajes del WebSocket
  readonly messages$ = new Subject<any>();
  // Notifica cada apertura exitosa del canal WebSocket (conexión inicial y reconexiones)
  readonly connected$ = new Subject<void>();

  // Computed que rastrea solo el ID del usuario.
  // Evita reconexiones innecesarias cuando el objeto currentUser se actualiza (ej. al agregar el roleId).
  private currentUserId = computed(() => {
    const id = this.authService.currentUser()?.id;
    this.logger.debug('[WebSocket Connection] currentUserId evaluado:', id);
    return id;
  });

  constructor() {
    this.logger.debug('[WebSocket Connection] Servicio instanciado');
    // Escuchar cambios de sesión de usuario de forma reactiva
    effect(() => {
      const userId = this.currentUserId();
      this.logger.debug('[WebSocket Connection] Effect ejecutado, userId:', userId);
      // Limpiar cualquier conexión o intento previo antes de conectar para evitar bloqueos por tokens obsoletos
      this.disconnect();
      
      if (userId) {
        this.connect();
      }
    });
  }

  private buildWsUrl(token: string): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    const wsPath = AppEnvironment.wsPath || '/ws/client';
    return `${protocol}//${host}${wsPath}?token=${token}`;
  }

  private connect(): void {
    this.logger.debug('[WebSocket Connection] Intentando conectar. isConnecting:', this.isConnecting, 'socket:', !!this.socket);
    if (this.socket || this.isConnecting) return;

    const token = this.session.token();
    if (!token) {
      this.logger.debug('[WebSocket Connection] Conexión omitida: no se encontró un token de sesión de usuario real.');
      return;
    }

    this.isConnecting = true;
    const url = this.buildWsUrl(token);

    this.logger.debug('[WebSocket Connection] Conectando a:', url.split('?')[0]);

    try {
      const ws = new WebSocket(url);
      this.socket = ws;

      ws.onopen = () => {
        if (this.socket !== ws) return; // Ignorar si es un socket cancelado
        this.logger.debug('[WebSocket Connection] Conexión abierta');
        this.isConnecting = false;
        this.reconnectDelay = 2000; // Resetear retraso de reintento
        this.connected$.next();
      };

      ws.onmessage = (event) => {
        if (this.socket !== ws) return; // Ignorar si es un socket cancelado
        try {
          const data = JSON.parse(event.data);
          // Difundir el mensaje a los suscriptores
          this.messages$.next(data);
        } catch (e) {
          this.logger.warn('[WebSocket Connection] Mensaje recibido no es JSON:', event.data);
        }
      };

      ws.onclose = (event) => {
        if (this.socket !== ws) {
          this.logger.debug('[WebSocket Connection] Conexión cerrada de un socket antiguo (ignorado)');
          return;
        }
        const handshakeFailed = this.isConnecting;
        this.logger.debug('[WebSocket Connection] Conexión cerrada. Handshake fallido:', handshakeFailed, 'razón:', event.reason);
        this.socket = null;
        this.isConnecting = false;

        if (handshakeFailed) {
          this.validateSessionToken();
        }

        this.scheduleReconnect();
      };

      ws.onerror = (err) => {
        if (this.socket !== ws) return;
        this.logger.error('[WebSocket Connection] Error detectado:', err);
      };
    } catch (e) {
      this.logger.error('[WebSocket Connection] Fallo al instanciar el cliente:', e);
      this.isConnecting = false;
      this.scheduleReconnect();
    }
  }

  private validateSessionToken(): void {
    const token = this.session.token();
    if (!token) return;

    this.logger.debug('[WebSocket Connection] Lanzando petición HTTP de verificación de sesión...');
    // Realizamos una petición simple que requiera autenticación.
    // Si la petición retorna 401/403, el errorInterceptor del HTTP se encargará
    // automáticamente de cerrar la sesión, limpiar sessionStorage y desactivar la señal currentUser.
    this.http.get(`${AppEnvironment.apiUrl}/frontend/permisos/`).subscribe({
      next: () => {
        this.logger.debug('[WebSocket Connection] El token sigue siendo válido según la API HTTP.');
      },
      error: (err) => {
        this.logger.warn('[WebSocket Connection] La validación HTTP del token falló.', err);
        // Si el servidor HTTP retorna 401 (Token inválido o expirado), forzamos el logout
        // para limpiar la sesión en sessionStorage y en la señal currentUser, deteniendo así el bucle de reconexión.
        if (err.status === 401) {
          this.logger.warn('[WebSocket Connection] Token inválido detectado (401). Forzando logout local.');
          this.authService.logout().subscribe();
        }
      }
    });
  }

  private disconnect(): void {
    this.logger.debug('[WebSocket Connection] disconnect() llamado');
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.socket) {
      this.logger.debug('[WebSocket Connection] Cerrando socket existente');
      this.socket.close();
      this.socket = null;
    }
    this.isConnecting = false;
  }

  private closeAndReconnect(): void {
    if (this.socket) {
      try {
        this.socket.close();
      } catch (e) {}
      this.socket = null;
    }
    this.isConnecting = false;
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimeout) return;

    // Solo reconectar si el usuario continúa logueado
    if (!this.authService.currentUser()) return;

    this.logger.debug(`[WebSocket Connection] Programando reconexión en ${this.reconnectDelay}ms`);
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect();
    }, this.reconnectDelay);

    this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.maxReconnectDelay);
  }

  send(payload: any): boolean {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      try {
        const jsonStr = typeof payload === 'string' ? payload : JSON.stringify(payload);
        this.socket.send(jsonStr);
        this.logger.debug('[WebSocket Connection] Mensaje enviado al servidor:', payload);
        return true;
      } catch (err) {
        this.logger.error('[WebSocket Connection] Error enviando mensaje por WebSocket:', err);
        return false;
      }
    } else {
      this.logger.warn('[WebSocket Connection] No se pudo enviar el mensaje: El socket no está conectado.');
      return false;
    }
  }
}
