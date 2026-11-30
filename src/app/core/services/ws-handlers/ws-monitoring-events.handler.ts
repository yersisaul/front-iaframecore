import { Injectable, inject } from '@angular/core';
import { LoggerService } from '../logger.service';
import { MetadataService } from '../metadata.service';
import { EventService } from '../event.service';
import { MediaFileService } from '../media-file.service';
import { IMetadataRepository } from '../../domain/repositories/metadata.repository';
import { IEventRepository } from '../../domain/repositories/event.repository';

export type WsExitRemover = (viewActive: boolean, markDeleting: () => void, remove: () => void) => void;

/**
 * Maneja los mensajes WebSocket de ingesta en vivo (`nuevo_metadato`, `nuevo_evento`)
 * y su filtrado/similitud vectorial en pantalla.
 */
@Injectable({
  providedIn: 'root'
})
export class WsMonitoringEventsHandler {
  private readonly logger = inject(LoggerService);
  private readonly metadataService = inject(MetadataService);
  private readonly eventService = inject(EventService);
  private readonly mediaFileService = inject(MediaFileService);
  private readonly metadataRepository = inject(IMetadataRepository);
  private readonly eventRepository = inject(IEventRepository);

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

    this.logger.debug(`[WebSocket] Nuevo metadato indexado en: ${indexName} (ID: ${docId})`);

    // Incrementar el contador global del índice reactivamente
    this.metadataService.incrementIndexCount(indexName);

    // Si el índice del metadato coincide con el activo en pantalla, recargar los detalles
    const activeFilters = this.metadataService.filters();
    const isKnnActive = !!(activeFilters?.imageSearchUrl || (activeFilters?.imageEmbedding && activeFilters.imageEmbedding.length > 0));
    if (this.metadataService.isViewActive() && this.metadataService.activeIndex() === indexName && !isKnnActive) {
      this.logger.debug(`[WebSocket] Consultando OpenSearch para metadato en vivo del índice activo "${indexName}"`);
      this.metadataRepository.getById(indexName, docId).subscribe({
        next: (newRecord) => {
          if (newRecord?.imgMinioObjectName) {
            this.mediaFileService.prefetchFileUrl(newRecord.imgMinioObjectName);
          }
          if ('imgPlateCropMinioObjectName' in newRecord && newRecord.imgPlateCropMinioObjectName) {
            this.mediaFileService.prefetchFileUrl(newRecord.imgPlateCropMinioObjectName);
          }

          if (!this.matchesMetadataFilters(newRecord, activeFilters)) {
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

    if (this.eventService.isViewActive()) {
      this.eventRepository.getById(docId).subscribe({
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

  /**
   * Verifica si un registro de metadato recibido en tiempo real vía WebSocket
   * cumple con todos los filtros activos aplicados en la vista.
   */
  private matchesMetadataFilters(record: any, filters: any): boolean {
    if (!filters || !record) return true;

    if (filters.camaras && filters.camaras.length > 0) {
      const recCam = (record.camara || '').toLowerCase();
      if (!filters.camaras.some((c: string) => c.toLowerCase() === recCam)) {
        return false;
      }
    }

    if (filters.tipoObjeto && filters.tipoObjeto.length > 0) {
      const recType = (record.tipoObjeto || '').toLowerCase();
      if (!filters.tipoObjeto.some((t: string) => t.toLowerCase() === recType)) {
        return false;
      }
    }

    if (filters.edad && filters.edad.length > 0) {
      const recEdad = (record.edad || '').toLowerCase();
      if (!filters.edad.some((e: string) => e.toLowerCase() === recEdad)) {
        return false;
      }
    }

    if (filters.genero && filters.genero.length > 0) {
      const recGenero = (record.genero || '').toLowerCase();
      if (!filters.genero.some((g: string) => g.toLowerCase() === recGenero)) {
        return false;
      }
    }

    if (filters.reconocimiento && filters.reconocimiento.length > 0) {
      const recVal = (record.reconocimiento || '').toLowerCase().trim();
      if (!recVal) return false;
      const recNorm = recVal.replace(/[^a-z0-9]/gi, '');

      const matchesAny = filters.reconocimiento.some((r: string) => {
        const filterVal = (r || '').toLowerCase().trim();
        if (!filterVal) return false;
        const filterNorm = filterVal.replace(/[^a-z0-9]/gi, '');
        return recVal.includes(filterVal) || (filterNorm && recNorm.includes(filterNorm));
      });

      if (!matchesAny) {
        return false;
      }
    }

    if (filters.colores && filters.colores.length > 0) {
      const recordColors = (record.colores || []).map((c: any) => (c.colorText || '').toLowerCase());
      const hasMatch = filters.colores.some((fc: string) => recordColors.includes(fc.toLowerCase()));
      if (!hasMatch) return false;
    }

    if (filters.posturas && filters.posturas.length > 0) {
      const recordPosturas = (record.posturas || []).map((p: any) => (p.postura || '').toLowerCase());
      const hasMatch = filters.posturas.some((fp: string) => recordPosturas.includes(fp.toLowerCase()));
      if (!hasMatch) return false;
    }

    const conf = record.confiabilidad;
    if (conf !== undefined && conf !== null) {
      if (filters.confiabilidadMin > 0 && conf < filters.confiabilidadMin) return false;
      if (filters.confiabilidadMax < 1 && conf > filters.confiabilidadMax) return false;
    }

    if (record.timestamp) {
      const recTime = new Date(record.timestamp).getTime();
      if (filters.timestampDesde && recTime < new Date(filters.timestampDesde).getTime()) return false;
      if (filters.timestampHasta && recTime > new Date(filters.timestampHasta).getTime()) return false;
    }

    if (filters.coincidenciaFiltro && filters.coincidenciaFiltro !== 'all') {
      const recVal = (record.reconocimiento || '').trim().toLowerCase();
      const nonMatchPrefixes = ['desconocid', 'pendient', 'unknown', 'none', 'null', 'sin_coincidencia', 'sin coincidencia', 'no_match', 'no match', 'n/a', '-'];
      const isNonMatch = !recVal || nonMatchPrefixes.some(prefix => recVal.startsWith(prefix) || recVal === prefix);

      if (filters.coincidenciaFiltro === 'coincidencia' && isNonMatch) {
        return false;
      }
      if (filters.coincidenciaFiltro === 'sin_coincidencia' && !isNonMatch) {
        return false;
      }
    }

    if (filters.search && filters.search.trim()) {
      const q = filters.search.trim().toLowerCase();
      const matchesSearch =
        (record.id && record.id.toLowerCase().includes(q)) ||
        (record.camara && record.camara.toLowerCase().includes(q)) ||
        (record.reconocimiento && record.reconocimiento.toLowerCase().includes(q)) ||
        (record.tipoObjeto && record.tipoObjeto.toLowerCase().includes(q));
      if (!matchesSearch) return false;
    }

    if (filters.imageEmbedding && Array.isArray(filters.imageEmbedding) && filters.imageEmbedding.length > 0) {
      if (!record.embedding || !Array.isArray(record.embedding) || record.embedding.length === 0) {
        return false;
      }
      const similarity = this.calculateCosineSimilarity(filters.imageEmbedding, record.embedding);
      if (similarity < 0.60) {
        return false;
      }
    }

    return true;
  }

  private calculateCosineSimilarity(vecA: number[], vecB: number[]): number {
    if (!vecA || !vecB || vecA.length === 0 || vecB.length === 0) return 0;
    const len = Math.min(vecA.length, vecB.length);
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < len; i++) {
      dot += vecA[i] * vecB[i];
      normA += vecA[i] * vecA[i];
      normB += vecB[i] * vecB[i];
    }
    if (normA === 0 || normB === 0) return 0;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
  }
}

