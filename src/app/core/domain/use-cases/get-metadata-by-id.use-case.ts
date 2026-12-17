import { Injectable } from '@angular/core';
import { Observable, throwError, timer } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { IMetadataSearchRepository, MetadataSearchError } from '../repositories/metadata.repository';
import { MetaIndexName, MetaRecord } from '../entities/metadata.models';

/**
 * Espera antes de volver a buscar un documento recién indexado. La lectura por id usa `_search`
 * (el proxy solo expone `_doc` para `eventos`), que ve los documentos nuevos tras el
 * `refresh_interval` del índice (1 s por defecto); el margen cubre la latencia de la notificación.
 */
export const JUST_INDEXED_RETRY_MS = 1200;

/** Detalle de un registro por familia e id; sin coincidencia falla con `MetadataSearchError('not_found')`. */
@Injectable({
  providedIn: 'root'
})
export class GetMetadataByIdUseCase {
  constructor(private searchRepository: IMetadataSearchRepository) {}

  execute(index: MetaIndexName, docId: string): Observable<MetaRecord> {
    return this.searchRepository.getById(index, docId);
  }

  /**
   * Documento recién notificado como indexado (`nuevo_metadato`): si aún no es visible para la
   * búsqueda, se pide una vez más pasado el refresh del índice.
   */
  executeJustIndexed(index: MetaIndexName, docId: string): Observable<MetaRecord> {
    return this.execute(index, docId).pipe(
      catchError(err => err instanceof MetadataSearchError && err.kind === 'not_found'
        ? timer(JUST_INDEXED_RETRY_MS).pipe(switchMap(() => this.execute(index, docId)))
        : throwError(() => err))
    );
  }
}
