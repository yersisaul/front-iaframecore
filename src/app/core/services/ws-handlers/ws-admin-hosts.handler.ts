import { Injectable, OnDestroy, inject } from '@angular/core';
import { Router } from '@angular/router';
import { Subject, Subscription, switchMap, throttleTime } from 'rxjs';
import { SessionStore } from '../session-store.service';
import { LoggerService } from '../logger.service';
import { AuthService } from '../auth.service';
import { UserService } from '../user.service';
import { PermissionsService } from '../permissions.service';
import { HostService } from '../host.service';
import { CameraService } from '../camera.service';
import { AnalyticService } from '../analytic.service';
import { ScheduleService } from '../schedule.service';
import { DashboardService } from '../dashboard.service';
import { ReliabilityAlertService } from '../reliability-alert.service';
import { IUserRepository } from '../../domain/repositories/user.repository';
import { IDashboardRepository } from '../../domain/repositories/dashboard.repository';
import { HostMetrics } from '../../domain/entities/host.models';
import { ReliabilityAlertMapper } from '../../domain/entities/reliability-alert.models';
import { WsExitRemover } from './ws-monitoring-events.handler';

/**
 * Maneja los eventos WebSocket de administración (usuarios, roles), nodos (`host_*`, `metrics`),
 * tableros (`dashboard_*`) y alertas del sistema (`system_alert`).
 */
@Injectable({
  providedIn: 'root'
})
export class WsAdminHostsHandler implements OnDestroy {
  private readonly session = inject(SessionStore);
  private readonly logger = inject(LoggerService);
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);
  private readonly userService = inject(UserService);
  private readonly permissionsService = inject(PermissionsService);
  private readonly hostService = inject(HostService);
  private readonly cameraService = inject(CameraService);
  private readonly analyticService = inject(AnalyticService);
  private readonly scheduleService = inject(ScheduleService);
  private readonly dashboardService = inject(DashboardService);
  private readonly reliabilityAlertService = inject(ReliabilityAlertService);
  private readonly userRepository = inject(IUserRepository);
  private readonly dashboardRepository = inject(IDashboardRepository);

  private readonly reliabilityRefresh$ = new Subject<void>();
  private reliabilitySub: Subscription | null = null;

  constructor() {
    this.reliabilitySub = this.reliabilityRefresh$
      .pipe(
        throttleTime(10_000, undefined, { leading: true, trailing: true }),
        switchMap(() => this.hostService.loadReliabilityHosts())
      )
      .subscribe();
  }

  handle(action: string, body: any, msg: any, removeWithExit: WsExitRemover): boolean {
    switch (action) {
      case 'user_created':
        this.handleUserCreated(body, msg);
        return true;
      case 'user_updated':
        this.handleUserUpdated(body, msg);
        return true;
      case 'user_deleted':
        this.handleUserDeleted(body, msg, removeWithExit);
        return true;
      case 'role_created':
        this.handleRoleCreated(body, msg);
        return true;
      case 'role_updated':
        this.handleRoleUpdated(body, msg);
        return true;
      case 'role_deleted':
        this.handleRoleDeleted(body, msg, removeWithExit);
        return true;
      case 'host_migrated':
        this.handleHostMigrated(body, msg, removeWithExit);
        return true;
      case 'host_connected': {
        const fingerprint = body.fingerprint || msg.fingerprint;
        if (!fingerprint) return true;
        this.logger.debug(`[WebSocket] Host conectado en tiempo real: ${fingerprint}`);
        this.hostService.updateHostStatus(fingerprint, 'online');
        return true;
      }
      case 'host_disconnected': {
        const fingerprint = body.fingerprint || msg.fingerprint;
        if (!fingerprint) return true;
        this.logger.debug(`[WebSocket] Host desconectado en tiempo real: ${fingerprint}`);
        this.hostService.updateHostStatus(fingerprint, 'offline');
        return true;
      }
      case 'host_deleted': {
        const fingerprint = body.fingerprint || msg.fingerprint || body.fingerprint_host || msg.fingerprint_host;
        if (!fingerprint) return true;
        this.logger.debug(`[WebSocket] Host eliminado: ${fingerprint}`);
        removeWithExit(
          this.hostService.isViewActive(),
          () => this.hostService.markAsDeletingHost(fingerprint),
          () => this.hostService.deleteHostLocal(fingerprint)
        );
        return true;
      }
      case 'metrics':
        this.handleMetrics(body, msg);
        return true;
      case 'dashboard_created':
      case 'dashboard_updated':
        this.handleDashboardUpsert(body, msg);
        return true;
      case 'dashboard_deleted': {
        const dashboardId = body.dashboard_id || msg.dashboard_id || body.id || msg.id;
        if (!dashboardId) return true;
        this.logger.debug(`[WebSocket] Dashboard eliminado recibido: ${dashboardId}`);
        removeWithExit(
          this.dashboardService.isViewActive(),
          () => this.dashboardService.markAsDeleting(dashboardId),
          () => this.dashboardService.deleteDashboardLocal(dashboardId)
        );
        return true;
      }
      case 'system_alert':
        this.logger.debug('[WebSocket] Nueva alerta del sistema recibida:', body);
        try {
          const alert = ReliabilityAlertMapper.toDomain(body);
          this.reliabilityAlertService.notifyAlert(alert);
        } catch (err) {
          this.logger.error('[WebSocket] Error al procesar system_alert:', err);
        }
        return true;
      default:
        return false;
    }
  }

  private handleUserCreated(body: any, msg: any): void {
    const userId = body.user_id || msg.user_id || body.usuario_id || msg.usuario_id || body.id || msg.id;
    if (!userId) return;
    this.logger.debug(`[WebSocket] Usuario creado recibido: ${userId}`);

    if (this.userService.isViewActive()) {
      this.userRepository.getAll().subscribe({
        next: (usersList) => {
          this.userService.users.set(usersList);
          this.userService.markAsNew(userId);
        },
        error: (err) => {
          this.logger.error('[WebSocket] Error al recargar lista de usuarios tras creación:', err);
        }
      });
    }
  }

  private handleUserUpdated(body: any, msg: any): void {
    const userId = body.user_id || msg.user_id || body.usuario_id || msg.usuario_id || body.id || msg.id;
    if (!userId) return;
    this.logger.debug(`[WebSocket] Usuario actualizado recibido: ${userId}`);

    const currentUser = this.session.user();
    this.userRepository.getAll().subscribe({
      next: (usersList) => {
        if (this.userService.isViewActive()) {
          this.userService.users.set(usersList);
          this.userService.markAsUpdated(userId);
        }

        const updatedUser = usersList.find(u => u.id === userId);
        const currentEmail = (currentUser?.email || '').trim().toLowerCase();
        const updatedEmail = (updatedUser?.email || '').trim().toLowerCase();
        const isCurrentUser = currentUser && (
          userId === currentUser.id ||
          (!!currentEmail && !!updatedEmail && updatedEmail === currentEmail)
        );

        if (isCurrentUser && updatedUser && updatedUser.roleId) {
          this.logger.debug(`[WebSocket] Mi usuario ha sido modificado en caliente (Email: ${updatedUser.email}). Sincronizando permisos para rol ID: ${updatedUser.roleId}`);

          this.session.patchUser({
            id: updatedUser.id,
            roleId: updatedUser.roleId,
            name: updatedUser.name || currentUser.name,
            firstName: updatedUser.firstName ?? currentUser.firstName,
            lastName: updatedUser.lastName ?? currentUser.lastName,
            email: updatedUser.email || currentUser.email
          });

          this.permissionsService.loadUserPermissions(updatedUser.roleId).subscribe();
        }
      },
      error: (err) => {
        this.logger.error('[WebSocket] Error al recargar lista de usuarios tras actualización:', err);
      }
    });
  }

  private handleUserDeleted(body: any, msg: any, removeWithExit: WsExitRemover): void {
    const userId = body.user_id || msg.user_id || body.usuario_id || msg.usuario_id || body.id || msg.id;
    if (!userId) return;
    this.logger.debug(`[WebSocket] Usuario eliminado recibido: ${userId}`);

    const currentUser = this.session.user();
    const currentEmail = (currentUser?.email || '').trim().toLowerCase();
    const normalizedTargetId = String(userId).trim().toLowerCase();
    const isCurrentUser = currentUser && (
      userId === currentUser.id ||
      (!!currentEmail && currentEmail === normalizedTargetId)
    );

    if (isCurrentUser) {
      this.logger.warn('[WebSocket] El usuario actual ha sido eliminado. Forzando logout.');
      this.authService.logout().subscribe({
        next: () => {
          this.router.navigate(['/login']);
        },
        error: () => {
          this.router.navigate(['/login']);
        }
      });
    }

    removeWithExit(
      this.userService.isViewActive(),
      () => this.userService.markAsDeleting(userId),
      () => this.userService.deleteUserLocal(userId)
    );
  }

  private handleRoleCreated(body: any, msg: any): void {
    const rolId = body.rol_id || msg.rol_id || body.id || msg.id;
    if (!rolId) return;
    this.logger.debug(`[WebSocket] Rol creado recibido: ${rolId}`);

    if (this.permissionsService.isViewActive()) {
      this.permissionsService.loadAllRoles().subscribe({
        next: () => {
          this.permissionsService.markAsNewRole(rolId);
        },
        error: (err) => {
          this.logger.error('[WebSocket] Error al recargar lista de roles tras creación:', err);
        }
      });
    }
  }

  private handleRoleUpdated(body: any, msg: any): void {
    const rolId = body.rol_id || msg.rol_id || body.id || msg.id;
    if (!rolId) return;
    this.logger.debug(`[WebSocket] Rol actualizado recibido: ${rolId}`);

    const currentUser = this.session.user();
    if (this.permissionsService.isViewActive() || (currentUser && currentUser.roleId === rolId)) {
      this.permissionsService.loadAllRoles().subscribe({
        next: () => {
          if (this.permissionsService.isViewActive()) {
            this.permissionsService.markAsUpdatedRole(rolId);
          }

          if (currentUser && currentUser.roleId === rolId) {
            this.logger.debug(`[WebSocket] El rol del usuario actual ha sido modificado. Sincronizando permisos.`);
            this.permissionsService.loadUserPermissions(rolId).subscribe();
          }
        },
        error: (err) => {
          this.logger.error('[WebSocket] Error al recargar lista de roles tras actualización:', err);
        }
      });
    }
  }

  private handleRoleDeleted(body: any, msg: any, removeWithExit: WsExitRemover): void {
    const rolId = body.rol_id || msg.rol_id || body.id || msg.id;
    if (!rolId) return;
    this.logger.debug(`[WebSocket] Rol eliminado recibido: ${rolId}`);
    removeWithExit(
      this.permissionsService.isViewActive(),
      () => this.permissionsService.markAsDeletingRole(rolId),
      () => this.permissionsService.deleteRoleLocal(rolId)
    );
  }

  private handleHostMigrated(body: any, msg: any, removeWithExit: WsExitRemover): void {
    const oldFingerprint = body.old_fingerprint || msg.old_fingerprint;
    const newFingerprint = body.new_fingerprint || msg.new_fingerprint;
    if (!oldFingerprint || !newFingerprint) return;

    this.logger.debug(`[WebSocket] Host migrado: ${oldFingerprint} -> ${newFingerprint}`);

    const activeFp = this.cameraService.activeHostFingerprint();

    removeWithExit(
      activeFp === oldFingerprint,
      () => {
        this.cameraService.cameras()
          .filter(c => c.hostFingerprint === oldFingerprint)
          .forEach(c => this.cameraService.markAsDeleting(c.id));
        this.analyticService.analytics()
          .filter(a => a.hostFingerprint === oldFingerprint)
          .forEach(a => this.analyticService.markAsDeleting(a.id));
      },
      () => {
        this.hostService.migrateHostLocal(oldFingerprint, newFingerprint);
        this.cameraService.migrateHostLocal(oldFingerprint, newFingerprint);
        this.analyticService.migrateHostLocal(oldFingerprint, newFingerprint);
        this.scheduleService.migrateHostLocal(oldFingerprint, newFingerprint);
        if (this.hostService.isViewActive()) {
          this.hostService.markAsUpdatedHost(newFingerprint);
        }
      }
    );

    if (activeFp === newFingerprint) {
      this.cameraService.getCamerasByHost(newFingerprint, true).subscribe();
      this.analyticService.getAnalyticsByHost(newFingerprint, true).subscribe();
      this.scheduleService.getAllSchedules().subscribe();
    }
  }

  private handleMetrics(body: any, msg: any): void {
    const fingerprint = body.fingerprint_host || msg.fingerprint_host || body.fingerprint || msg.fingerprint || body.host_fingerprint || msg.host_fingerprint;
    if (!fingerprint) return;

    const rawGpus = body.gpus_observability ?? body.metrics?.gpus_observability ?? msg.gpus_observability ?? msg.metrics?.gpus_observability;
    const gpusObservability = Array.isArray(rawGpus)
      ? rawGpus.map((g: any) => ({
          gpu_id: Number(g.gpu_id ?? 0),
          alive: Boolean(g.alive),
          fps: Number(g.fps ?? 0),
          latency_ms: Number(g.latency_ms ?? 0),
          queue: Number(g.queue ?? 0),
          queue_max: Number(g.queue_max ?? 0),
          dropped_s: Number(g.dropped_s ?? 0),
          result_dropped_s: Number(g.result_dropped_s ?? 0)
        }))
      : undefined;

    const newMetrics: HostMetrics = {
      lastSeen: new Date(),
      cpu: Number(body.cpu ?? msg.cpu ?? 0),
      memory: Number(body.memory ?? msg.memory ?? 0),
      gpu: Number(body.gpu ?? msg.gpu ?? 0),
      vram: Number(body.vram ?? msg.vram ?? 0),
      ...(gpusObservability ? { gpusObservability } : {})
    };

    this.logger.debug(`[WebSocket] Métricas en tiempo real recibidas para nodo: ${fingerprint}`);
    this.hostService.updateHostMetrics(fingerprint, newMetrics, 'online');
    this.reliabilityRefresh$.next();
  }

  private handleDashboardUpsert(body: any, msg: any): void {
    const dashboardId = body.dashboard_id || msg.dashboard_id || body.id || msg.id;
    if (!dashboardId) return;
    this.logger.debug(`[WebSocket] Dashboard creado/actualizado recibido: ${dashboardId}`);

    const isUpdate = this.dashboardService.dashboards().some(d => d.id === dashboardId);
    this.dashboardRepository.getById(dashboardId).subscribe({
      next: (dashboard) => {
        this.dashboardService.addOrUpdateDashboardLocal(dashboard);
        if (this.dashboardService.isViewActive()) {
          if (isUpdate) {
            this.dashboardService.markAsUpdated(dashboardId);
          } else {
            this.dashboardService.markAsNew(dashboardId);
          }
        }
      },
      error: (err) => {
        this.logger.error('[WebSocket] Error al cargar dashboard individual desde API:', err);
        this.dashboardService.loadDashboards().subscribe();
      }
    });
  }

  ngOnDestroy(): void {
    this.destroy();
  }

  destroy(): void {
    if (this.reliabilitySub) {
      this.reliabilitySub.unsubscribe();
      this.reliabilitySub = null;
    }
  }
}

