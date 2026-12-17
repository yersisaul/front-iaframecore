import { Injectable, inject } from '@angular/core';
import { LoggerService } from '../../core/services/logger.service';
import { HttpClient } from '@angular/common/http';
import { Observable, of, timer, EMPTY, throwError } from 'rxjs';
import { map, shareReplay, catchError, retry, switchMap } from 'rxjs/operators';
import { AppEnvironment } from '../config/app-environment';

export interface ExtraFileResponse {
  url?: string;
  download_url?: string;
  presigned_url?: string;
  [key: string]: any;
}

/** Límite de entradas en la caché en memoria de URLs firmadas (evita crecimiento sin tope). */
const MAX_MEDIA_CACHE_ENTRIES = 500;

@Injectable({
  providedIn: 'root'
})
export class MediaFileService {
  private readonly logger = inject(LoggerService);
  private http = inject(HttpClient);
  private cache = new Map<string, Observable<string>>();

  /**
   * Obtiene la URL temporal de un objeto en MinIO a través del endpoint
   * GET /frontend/extra/{object_name}.
   * Implementa reintentos progresivos con backoff para absorber la latencia de
   * escritura cuando los eventos llegan en tiempo real por WebSocket.
   */
  getFileUrl(objectName: string | null | undefined): Observable<string> {
    if (!objectName || !objectName.trim()) {
      return of('');
    }

    const cleanName = objectName.trim().replace(/^\/+/, '');

    // Si ya es una URI en memoria (data:, blob:) o una URL absoluta directa (http://, https://)
    if (cleanName.startsWith('data:') || cleanName.startsWith('blob:') || /^https?:\/\//i.test(cleanName)) {
      return of(cleanName);
    }

    // Verificar si ya existe en caché en memoria
    const cached$ = this.cache.get(cleanName);
    if (cached$) {
      return cached$;
    }

    // Petición al endpoint GET /frontend/extra/{object_name} con reintentos automáticos
    const request$ = this.http.get<ExtraFileResponse>(`${AppEnvironment.apiUrl}/frontend/extra/${cleanName}`).pipe(
      map(res => {
        const rawUrl = res?.url || res?.download_url || res?.presigned_url || (typeof res === 'string' ? res : '');
        if (!rawUrl || !rawUrl.trim()) {
          throw new Error(`[MediaFileService] Respuesta vacía de URL para objeto "${cleanName}"`);
        }
        return rawUrl;
      }),
      // Reintentar hasta 3 veces con retardo incremental (400ms, 800ms, 1200ms)
      retry({
        count: 3,
        delay: (error, retryCount) => {
          return timer(retryCount * 400);
        }
      }),
      catchError(err => {
        this.logger.warn(`[MediaFileService] Error persistente al resolver URL para objeto "${cleanName}":`, err);
        this.cache.delete(cleanName);
        return of('');
      }),
      shareReplay({ bufferSize: 1, refCount: false })
    );

    if (this.cache.size >= MAX_MEDIA_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(cleanName, request$);
    return request$;
  }

  /**
   * Precarga de forma proactiva la URL de un objeto en la caché en memoria.
   * Muy útil al recibir eventos o metadatos nuevos por WebSocket para
   * que la imagen esté lista de inmediato al renderizar en el DOM.
   */
  prefetchFileUrl(objectName: string | null | undefined): void {
    if (!objectName || !objectName.trim()) return;
    // Precarga opcional: si falla, la imagen se vuelve a pedir al mostrarse
    this.getFileUrl(objectName).pipe(this.logger.recover('MediaFileService.prefetchFileUrl', EMPTY)).subscribe();
  }

  /**
   * Invalida la caché de un objeto específico o limpia toda la memoria
   */
  invalidate(objectName: string): void {
    if (objectName) {
      const cleanName = objectName.trim().replace(/^\/+/, '');
      this.cache.delete(cleanName);
    }
  }

  /**
   * Descarga un objeto de MinIO como archivo (p. ej. para reenviarlo a la búsqueda por imagen).
   * Falla con error explícito si el objeto no tiene URL disponible.
   */
  downloadAsFile(objectName: string, fileName = 'imagen.jpg'): Observable<File> {
    return this.getFileUrl(objectName).pipe(
      switchMap(url => url
        ? this.http.get(url, { responseType: 'blob' })
        : throwError(() => new Error(`[MediaFileService] Sin URL para el objeto "${objectName}"`))),
      map(blob => new File([blob], fileName, { type: blob.type || 'image/jpeg' }))
    );
  }

  /**
   * Limpia la caché en memoria de URLs
   */
  clearCache(): void {
    this.cache.clear();
  }
}
