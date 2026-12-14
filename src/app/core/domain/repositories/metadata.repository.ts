import { Observable } from 'rxjs';
import { MetaIndexName, MetaImageSearchIndex, MetaRecord, MetaIndexInfo } from '../entities/metadata.models';
import { MetaFilterState, MetaFilterOptions } from '../entities/metadata.filters.models';

export interface MetadataSearchResult {
  records: MetaRecord[];
  total: number;
  filterOptions: MetaFilterOptions;
}

export interface MetadataSearchOptions {
  snapshotHasta?: Date | null;
  excludeIds?: string[];
}

export abstract class IMetadataRepository {
  abstract getAvailableIndices(): Observable<MetaIndexInfo[]>;
  abstract search(
    index: MetaIndexName,
    filters: MetaFilterState,
    page: number,
    pageSize: number,
    options?: MetadataSearchOptions
  ): Observable<MetadataSearchResult>;
  abstract searchByImage(index: MetaImageSearchIndex, file: File, size: number): Observable<MetaRecord[]>;
  abstract getById(index: MetaIndexName, docId: string): Observable<MetaRecord>;
}
