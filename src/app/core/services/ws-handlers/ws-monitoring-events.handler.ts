import { Injectable, inject } from '@angular/core';
import { filter, shareReplay, switchMap } from 'rxjs/operators';
import { LoggerService } from '../logger.service';
import { MetadataService } from '../metadata.service';
import { EventService } from '../event.service';
import { AnalyticService } from '../analytic.service';
import { MediaFileService } from '../media-file.service';
import { GetMetadataByIdUseCase } from '../../domain/use-cases/get-metadata-by-id.use-case';
import { eventTriggersPopup, hasPopupAction } from '../../domain/entities/analytic.models';
import { isMetaIndexName } from '../../domain/entities/metadata.models';
import { similaritySourceOf } from '../../domain/entities/metadata.filters.models';
import { IEventRepository } from '../../domain/repositories/event.repository';

export type WsExitRemover = (viewActive: boolean, markDeleting: () => void, remove: () => void) => void;

/**
 * Maneja los mensajes WebSocket de ingesta en vivo (`nuevo_metadato`, `nuevo_evento`)
 * y su filtrado en pantalla con la misma regla que la consulta a OpenSearch.
 */
@Injectable({
  providedIn: 'root'
})
export class WsMonitoringEventsHandler {
  private readonly logger = inject(LoggerService);
  private readonly metadataService = inject(MetadataService);
  private readonly eventService = inject(EventService);
  private readonly analyticService = inject(AnalyticService);
  private readonly mediaFileService = inject(MediaFileService);
  private readonly getMetadataById = inject(GetMetadataByIdUseCase);
  private readonly eventRepository = inject(IEventRepository);
  /** Valores de `indice` ya avisados, para no repetir el aviso con cada metadato. */
  private readonly reportedUnknownIndices = new Set<string>();

  handle(action: string, body: any, msg: any, _removeWithExit: WsExitRemover): boolean {
    if (action === 'nuevo_metadato') {
      this.handleNewMetadata(body, msg);
      return true;
    }
    if (action === 'nuevo_evento') {
      this.handleNewEvent(body, msg);
      return true;
    }
    return false;
  }

  private handleNewMetadata(body: any, msg: any): void {
    const indexName = body.indice || msg.indice;
    const docId = body.doc_id || msg.doc_id;
    if (!indexName || !docId) return;

    // Contrato PRD-OSR-01: `indice` es la familia. No se deduce de un nombre físico ("personas-000001"):
    // se descarta y se avisa una vez para detectar al host que lo envía
    if (!isMetaIndexName(indexName)) {
      const reported = String(indexName);
      if (!this.reportedUnknownIndices.has(reported)) {
        this.reportedUnknownIndices.add(reported);
        this.logger.warn(`[WebSocket] nuevo_metadato descartado: "indice" = "${reported}" no es una familia de metadatos (personas, vehiculos, rostros, otros).`);
      }
      return;
    }

    if (this.metadataService.hasRecordId(indexName, String(docId))) {
      this.logger.debug(`[WebSocket] nuevo_metadato ${docId} en "${indexName}" ya estaba cargado; se omite incremento duplicado.`);
      return;
    }

    this.logger.debug(`[WebSocket] Nuevo metadato indexado en: ${indexName} (ID: ${docId})`);

    // Incrementar el contador global del índice reactivamente
    this.metadataService.incrementIndexCount(indexName);

    // Si el índice del metadato coincide con el activo en pantalla, recargar los detalles.
    // Con una búsqueda por imagen activa la lista es el top del backend: no se insertan registros en vivo.
    const activeFilters = this.metadataService.filters();
    const isImageSearchActive = !!(activeFilters?.imageSearchUrl || similaritySourceOf(activeFilters));
    if (this.metadataService.isViewActive() && this.metadataService.activeIndex() === indexName && !isImageSearchActive) {
      this.logger.debug(`[WebSocket] Consultando OpenSearch para metadato en vivo del índice activo "${indexName}"`);
      this.getMetadataById.executeJustIndexed(indexName, String(docId)).subscribe({
        next: (newRecord) => {
          if (!this.metadataService.isViewActive() || this.metadataService.activeIndex() !== indexName) {
            return;
          }
          if (newRecord?.imgMinioObjectName) {
            this.mediaFileService.prefetchFileUrl(newRecord.imgMinioObjectName);
          }
          if ('imgPlateCropMinioObjectName' in newRecord && newRecord.imgPlateCropMinioObjectName) {
            this.mediaFileService.prefetchFileUrl(newRecord.imgPlateCropMinioObjectName);
          }

          if (!this.metadataService.matchesActiveFilters(newRecord)) {
            this.logger.debug(`[WebSocket] Nuevo metadato ${docId} descartado porque no coincide con los filtros activos.`);
            return;
          }

          this.metadataService.addNewRecord(newRecord);
        },
        error: (err) => {
          this.logger.error('[WebSocket] Error al cargar nuevo metadato individual desde OpenSearch:', err);
        }
      });
    }
  }

  private handleNewEvent(body: any, msg: any): void {
    const docId = body.doc_id || msg.doc_id;
    if (!docId) return;

    this.logger.debug(`[WebSocket] Nuevo evento registrado con ID: ${docId}`);

    // Una sola lectura del documento para la vista Eventos y la ventana emergente
    const event$ = this.eventRepository.getById(docId).pipe(shareReplay(1));

    // Ventana emergente: solo se lee el evento si alguna analítica tiene la acción programada
    this.analyticService.getCatalog().pipe(
      filter(analytics => analytics.some(hasPopupAction)),
      switchMap(analytics => event$.pipe(filter(event => eventTriggersPopup(analytics, event))))
    ).subscribe({
      next: event => this.eventService.notifyPopup(event),
      error: err => this.logger.error('[WebSocket] No se pudo avisar del evento con una ventana emergente:', err)
    });

    if (this.eventService.isViewActive()) {
      event$.subscribe({
        next: (newEvent) => {
          const imgTarget = newEvent?.imgMinioObjectName || newEvent?.urlImg;
          if (imgTarget) {
            this.mediaFileService.prefetchFileUrl(imgTarget);
          }

          this.eventService.addNewEvent(newEvent);
        },
        error: (err) => {
          this.logger.error('[WebSocket] No se pudo obtener el evento para actualización en vivo:', err);
        }
      });
    }
  }
}
