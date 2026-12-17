import { Injectable } from '@angular/core';
import { Observable, switchMap, throwError } from 'rxjs';
import { ISimilaritySearchRepository, MetadataSearchError } from '../repositories/metadata.repository';
import { MetaImageSearchIndex, MetaRecord, isImageSearchableIndex } from '../entities/metadata.models';

/** Resultados por búsqueda; los endpoints del backend aceptan de 1 a 100. */
export const MAX_SIMILAR_RESULTS = 100;

/**
 * Búsqueda por similitud. Un archivo subido va al endpoint del backend, que calcula su vector;
 * "Buscar similares" desde un registro compara su vector guardado directo en OpenSearch (k-NN),
 * sin depender del modelo del backend. Los errores se propagan; nunca se reemplazan por
 * resultados cronológicos.
 */
@Injectable({
  providedIn: 'root'
})
export class SearchSimilarMetadataUseCase {
  constructor(private similarityRepository: ISimilaritySearchRepository) {}

  execute(index: MetaImageSearchIndex, file: File, size = MAX_SIMILAR_RESULTS): Observable<MetaRecord[]> {
    if (!isImageSearchableIndex(index)) {
      return throwError(() => new MetadataSearchError('invalid_query', `"${index}" no admite búsqueda por imagen`));
    }
    return this.similarityRepository.searchByImage(index, file, safeSize(size));
  }

  /** Registros parecidos al registro `docId`, usando su vector guardado. */
  similarTo(index: MetaImageSearchIndex, docId: string, size = MAX_SIMILAR_RESULTS): Observable<MetaRecord[]> {
    if (!isImageSearchableIndex(index)) {
      return throwError(() => new MetadataSearchError('invalid_query', `"${index}" no admite búsqueda por similitud`));
    }
    return this.similarityRepository.findEmbedding(index, docId).pipe(
      switchMap(embedding => embedding && embedding.length > 0
        ? this.similarityRepository.searchByEmbedding(index, embedding, safeSize(size))
        : throwError(() => new MetadataSearchError('no_vector', `El registro "${docId}" no tiene vector de características`)))
    );
  }
}

function safeSize(size: number): number {
  return Math.min(Math.max(1, Math.floor(size) || MAX_SIMILAR_RESULTS), MAX_SIMILAR_RESULTS);
}
