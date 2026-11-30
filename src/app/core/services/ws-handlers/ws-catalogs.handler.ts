import { Injectable, inject } from '@angular/core';
import { LoggerService } from '../logger.service';
import { ScheduleService } from '../schedule.service';
import { ListService } from '../list.service';
import { IScheduleRepository } from '../../domain/repositories/schedule.repository';
import { IListRepository } from '../../domain/repositories/list.repository';
import { WsExitRemover } from './ws-monitoring-events.handler';

/**
 * Maneja los eventos WebSocket de catálogos configurables:
 * horarios (`schedule_*`), listas de control (`list_*`) y sujetos (`list_detail_*`).
 */
@Injectable({
  providedIn: 'root'
})
export class WsCatalogsHandler {
  private readonly logger = inject(LoggerService);
  private readonly scheduleService = inject(ScheduleService);
  private readonly listService = inject(ListService);
  private readonly scheduleRepository = inject(IScheduleRepository);
  private readonly listRepository = inject(IListRepository);

  handle(action: string, body: any, msg: any, removeWithExit: WsExitRemover): boolean {
    switch (action) {
      case 'schedule_created':
      case 'schedule_updated': {
        const scheduleId = body.schedule_id || msg.schedule_id || body.id || msg.id;
        if (!scheduleId) return true;
        this.logger.debug(`[WebSocket] Horario creado/actualizado: ${scheduleId}`);

        const isUpdate = this.scheduleService.schedules().some(s => s.id === scheduleId);
        this.scheduleRepository.getById(scheduleId).subscribe({
          next: (schedule) => {
            this.scheduleService.addOrUpdateScheduleLocal(schedule);

            if (this.scheduleService.isViewActive()) {
              if (isUpdate) {
                this.scheduleService.markAsUpdated(scheduleId);
              } else {
                this.scheduleService.markAsNew(scheduleId);
              }
            }
          },
          error: (err) => {
            this.logger.error('[WebSocket] Error al cargar horario individual:', err);
          }
        });
        return true;
      }

      case 'schedule_deleted': {
        const scheduleId = body.schedule_id || msg.schedule_id || body.id || msg.id;
        if (!scheduleId) return true;
        this.logger.debug(`[WebSocket] Horario eliminado localmente: ${scheduleId}`);
        removeWithExit(
          this.scheduleService.isViewActive(),
          () => this.scheduleService.markAsDeleting(scheduleId),
          () => this.scheduleService.deleteScheduleLocal(scheduleId)
        );
        return true;
      }

      case 'schedule_status': {
        const scheduleId = body.schedule_id || msg.schedule_id || body.id || msg.id;
        let status = body.status || msg.status || body.estado || msg.estado;
        if (!scheduleId || !status) return true;

        if (status === 'active') {
          status = 'activo';
        } else if (status === 'inactive') {
          status = 'inactivo';
        }

        this.logger.debug(`[WebSocket] Cambio de estado de horario: ${scheduleId} -> ${status}`);
        this.scheduleService.updateScheduleStatusLocal(scheduleId, status as 'activo' | 'inactivo');
        if (this.scheduleService.isViewActive()) {
          if (status === 'activo') {
            this.scheduleService.markAsStatusActive(scheduleId);
          } else {
            this.scheduleService.markAsStatusInactive(scheduleId);
          }
        }
        return true;
      }

      case 'list_created':
      case 'list_updated': {
        const listId = body.list_id || msg.list_id || body.id || msg.id;
        if (!listId) return true;
        this.logger.debug(`[WebSocket] Lista de control creada/actualizada: ${listId}`);

        if (this.listService.isViewActive()) {
          const isUpdate = this.listService.lists().some(l => l.list_id === listId);
          this.listRepository.getListById(listId).subscribe({
            next: (newList) => {
              this.listService.addOrUpdateListLocal(newList);
              if (isUpdate) {
                this.listService.markAsUpdated(listId);
              } else {
                this.listService.markAsNew(listId);
              }
            },
            error: (err) => {
              this.logger.error('[WebSocket] Error al cargar lista individual:', err);
            }
          });
        }
        return true;
      }

      case 'list_deleted': {
        const listId = body.list_id || msg.list_id || body.id || msg.id;
        if (!listId) return true;
        this.logger.debug(`[WebSocket] Lista de control eliminada localmente: ${listId}`);
        removeWithExit(
          this.listService.isViewActive(),
          () => this.listService.markAsDeleting(listId),
          () => this.listService.deleteListLocal(listId)
        );
        return true;
      }

      case 'list_detail_created':
      case 'list_detail_updated': {
        const detailId = body.detail_id || msg.detail_id || body.id || msg.id;
        if (!detailId) return true;
        this.logger.debug(`[WebSocket] Sujeto de lista creado/actualizado: ${detailId}`);

        if (this.listService.isViewActive()) {
          const activeList = this.listService.activeListId();
          if (activeList) {
            const isUpdate = this.listService.listDetails().some(d => d.detail_id === detailId);
            this.listRepository.getListDetailById(detailId).subscribe({
              next: (detail) => {
                if (detail.list_id === activeList) {
                  this.listService.addOrUpdateListDetailLocal(detail);
                  if (isUpdate) {
                    this.listService.markAsUpdated(detailId);
                  } else {
                    this.listService.markAsNew(detailId);
                  }
                }
              },
              error: (err) => {
                this.logger.error('[WebSocket] Error al cargar detalle de lista individual:', err);
              }
            });
          }
        }
        return true;
      }

      case 'list_detail_deleted': {
        const detailId = body.detail_id || msg.detail_id || body.id || msg.id;
        if (!detailId) return true;
        this.logger.debug(`[WebSocket] Sujeto de lista eliminado localmente: ${detailId}`);
        removeWithExit(
          this.listService.isViewActive(),
          () => this.listService.markAsDeleting(detailId),
          () => this.listService.deleteSubjectLocal(detailId)
        );
        return true;
      }

      default:
        return false;
    }
  }
}

