import { Injectable } from '@angular/core';
import { Observable, throwError } from 'rxjs';
import { IMetadataImageSource, ISimilaritySearchRepository, MetadataSearchError } from '../repositories/metadata.repository';
import { MetaImageSearchIndex, MetaRecord, isImageSearchableIndex } from '../entities/metadata.models';

/** Resultados por búsqueda; los endpoints del backend aceptan de 1 a 100. */
export const MAX_SIMILAR_RESULTS = 100;

/**
 * Búsqueda por similitud siempre en el backend (sin k-NN desde el navegador): por archivo, o
 * desde un registro descargando su imagen y enviándola al mismo endpoint. Los errores se
 * propagan; nunca se reemplazan por resultados cronológicos.
 */
@Injectable({
  providedIn: 'root'
})
export class SearchSimilarMetadataUseCase {
  constructor(
    private similarityRepository: ISimilaritySearchRepository,
    private imageSource: IMetadataImageSource
  ) {}

  execute(index: MetaImageSearchIndex, file: File, size = MAX_SIMILAR_RESULTS): Observable<MetaRecord[]> {
    if (!isImageSearchableIndex(index)) {
      return throwError(() => new MetadataSearchError('invalid_query', `"${index}" no admite búsqueda por imagen`));
    }
    const safeSize = Math.min(Math.max(1, Math.floor(size) || MAX_SIMILAR_RESULTS), MAX_SIMILAR_RESULTS);
    return this.similarityRepository.searchByImage(index, file, safeSize);
  }

  /** Imagen de un registro como archivo, lista para `execute`. */
  imageOf(record: MetaRecord): Observable<File> {
    const objectName = record?.imgMinioObjectName || '';
    if (!objectName) {
      return throwError(() => new MetadataSearchError('invalid_query', 'El registro no tiene imagen'));
    }
    return this.imageSource.downloadAsFile(objectName, objectName.split('/').pop() || 'imagen.jpg');
  }
}
