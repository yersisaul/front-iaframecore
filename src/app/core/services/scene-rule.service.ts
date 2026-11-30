import { Injectable, computed, signal, inject } from '@angular/core';
import { LoggerService } from '../../core/services/logger.service';
import { EMPTY, defer, Observable, of, Subscription, timer } from 'rxjs';
import { finalize, shareReplay, tap } from 'rxjs/operators';
import {
  CameraZonesStatusResponse,
  CompileRequest,
  CompileResponse,
  FromTemplateRequest,
  FromTemplateResponse,
  ResolveModelRequest,
  ResolveModelResponse,
  SceneRuleCatalogResponse,
  SceneRuleCreateRequest,
  SceneRuleCreateResponse,
  SceneRuleHostError,
  SceneRuleStatusWsBody,
  SceneRuleTemplateDeleteResponse,
  SceneRuleTemplateRequest,
  SceneRuleTemplateResponse,
  SceneRuleValidationEntry
} from '../domain/entities/scene-rule.models';
import { ISceneRuleRepository } from '../domain/repositories/scene-rule.repository';

/** Copia de un record sin la clave dada (la misma referencia si no la tenía, para no notificar en vano). */
function omitKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) {
    return record;
  }
  const next = { ...record };
  delete next[key];
  return next;
}

/** Si el host no confirma un cambio de estado en este tiempo, el interruptor se libera. */
const STATUS_TOGGLE_TIMEOUT_MS = 15_000;

@Injectable({
  providedIn: 'root'
})
export class SceneRuleService {
  private readonly logger = inject(LoggerService);
  readonly catalog = signal<SceneRuleCatalogResponse | null>(null);
  readonly compilerEnabled = computed(() => this.catalog()?.compiler_enabled ?? false);
  readonly isLoadingCatalog = signal<boolean>(false);

  /** Validación de cada regla en el host: pendiente de ACK, aceptada o rechazada (con su motivo). */
  readonly validationStatus = signal<Record<string, SceneRuleValidationEntry>>({});
  readonly missingZonesByAnalytic = signal<Record<string, string[]>>({});
  private readonly statusToggleTimeouts = new Map<string, Subscription>();
  readonly pendingStatusToggleIds = signal<Set<string>>(new Set());

  readonly templates = signal<SceneRuleTemplateResponse[]>([]);

  /** Petición del catálogo en curso: quien lo pida mientras tanto comparte la misma respuesta. */
  private catalogRequest$: Observable<SceneRuleCatalogResponse> | null = null;

  constructor(private sceneRuleRepository: ISceneRuleRepository) {}

  loadCatalog(forceRefresh = false): Observable<SceneRuleCatalogResponse> {
    const cached = this.catalog();
    if (!forceRefresh && cached) {
      return of(cached);
    }
    if (!forceRefresh && this.catalogRequest$) {
      return this.catalogRequest$;
    }
    this.catalogRequest$ = defer(() => {
      this.isLoadingCatalog.set(true);
      return this.sceneRuleRepository.getCatalog();
    }).pipe(
      tap(catalog => this.catalog.set(catalog)),
      finalize(() => {
        this.isLoadingCatalog.set(false);
        this.catalogRequest$ = null;
      }),
      shareReplay({ bufferSize: 1, refCount: false })
    );
    return this.catalogRequest$;
  }

  /** Rechazos registrados por el host: reemplazan a los anteriores (los que ya no figuran dejan de estar rechazados). */
  loadErrors(): Observable<Record<string, SceneRuleHostError>> {
    return this.sceneRuleRepository.getErrors().pipe(
      tap(errors => {
        this.validationStatus.update(current => {
          const next: Record<string, SceneRuleValidationEntry> = {};
          for (const [id, entry] of Object.entries(current)) {
            if (entry.state !== 'failed') {
              next[id] = entry;
            }
          }
          for (const [id, err] of Object.entries(errors)) {
            next[id] = {
              state: 'failed',
              detail: err.detail,
              error: err.error,
              hostOutdated: Boolean(err.host_outdated),
              at: err.at
            };
          }
          return next;
        });
      })
    );
  }

  loadCameraZonesStatus(cameraId: string): Observable<CameraZonesStatusResponse> {
    return this.sceneRuleRepository.getCameraZonesStatus(cameraId).pipe(
      tap(res => {
        for (const rule of res.reglas) {
          this.setMissingZones(rule.analytic_id, rule.zonas_faltantes);
        }
      })
    );
  }

  // ── Recargas en segundo plano: si fallan se conserva el último estado conocido; la vista funciona sin ellas ──

  refreshHostErrors(): void {
    this.loadErrors().pipe(this.logger.recover('SceneRuleService.refreshHostErrors', EMPTY)).subscribe();
  }

  refreshCameraZonesStatus(cameraId: string): void {
    this.loadCameraZonesStatus(cameraId).pipe(this.logger.recover('SceneRuleService.refreshCameraZonesStatus', EMPTY)).subscribe();
  }

  prefetchCatalog(): void {
    this.loadCatalog().pipe(this.logger.recover('SceneRuleService.prefetchCatalog', EMPTY)).subscribe();
  }

  compile(request: CompileRequest): Observable<CompileResponse> {
    return this.sceneRuleRepository.compile(request);
  }

  resolveModel(request: ResolveModelRequest): Observable<ResolveModelResponse> {
    return this.sceneRuleRepository.resolveModel(request);
  }

  fromTemplate(request: FromTemplateRequest): Observable<FromTemplateResponse> {
    return this.sceneRuleRepository.fromTemplate(request);
  }

  /** Crea la regla; queda pendiente del ACK del host y con las zonas que le faltan a la cámara. */
  createRule(request: SceneRuleCreateRequest): Observable<SceneRuleCreateResponse> {
    return this.sceneRuleRepository.createSceneRule(request).pipe(
      tap(res => {
        const analyticId = res.analytic.analytic_id;
        this.markPendingAck(analyticId);
        this.setMissingZones(analyticId, res.zonas_faltantes);
      })
    );
  }

  loadTemplates(cameraId?: string): Observable<SceneRuleTemplateResponse[]> {
    return this.sceneRuleRepository.listTemplates(cameraId).pipe(tap(list => this.templates.set(list)));
  }

  getTemplate(templateId: string): Observable<SceneRuleTemplateResponse> {
    return this.sceneRuleRepository.getTemplate(templateId);
  }

  createTemplate(request: SceneRuleTemplateRequest): Observable<SceneRuleTemplateResponse> {
    return this.sceneRuleRepository.createTemplate(request).pipe(
      tap(created => this.templates.update(list => [created, ...list]))
    );
  }

  updateTemplate(templateId: string, request: SceneRuleTemplateRequest): Observable<SceneRuleTemplateResponse> {
    return this.sceneRuleRepository.updateTemplate(templateId, request).pipe(
      tap(updated => {
        this.templates.update(list => {
          const exists = list.some(t => t.template_id === updated.template_id);
          return exists
            ? list.map(t => (t.template_id === updated.template_id ? updated : t))
            : [updated, ...list];
        });
      })
    );
  }

  deleteTemplate(templateId: string): Observable<SceneRuleTemplateDeleteResponse> {
    return this.sceneRuleRepository.deleteTemplate(templateId).pipe(
      tap(() => this.templates.update(list => list.filter(t => t.template_id !== templateId)))
    );
  }

  markPendingAck(analyticId: string): void {
    this.validationStatus.update(current => ({ ...current, [analyticId]: { state: 'pending' } }));
  }

  /**
   * Cambio de estado pedido: el interruptor queda bloqueado hasta que el host lo confirme (WS analytic_status) o, si
   * no responde, hasta que vence el seguro.
   */
  markStatusTogglePending(analyticId: string): void {
    this.pendingStatusToggleIds.update(set => new Set([...set, analyticId]));
    this.statusToggleTimeouts.get(analyticId)?.unsubscribe();
    this.statusToggleTimeouts.set(
      analyticId,
      timer(STATUS_TOGGLE_TIMEOUT_MS).subscribe(() => this.clearStatusTogglePending(analyticId))
    );
  }

  clearStatusTogglePending(analyticId: string): void {
    this.statusToggleTimeouts.get(analyticId)?.unsubscribe();
    this.statusToggleTimeouts.delete(analyticId);
    this.pendingStatusToggleIds.update(set => {
      if (!set.has(analyticId)) {
        return set;
      }
      const next = new Set(set);
      next.delete(analyticId);
      return next;
    });
  }

  /** Resultado de la validación en el host (o de un cambio de zonas) recibido por WebSocket. */
  handleWsSceneRuleStatus(body: SceneRuleStatusWsBody): void {
    const analyticId = body.analytic_id;

    if (body.origen === 'zonas') {
      this.setMissingZones(analyticId, body.zonas_faltantes);
      return;
    }

    if (body.result === 'accepted') {
      this.validationStatus.update(current => ({
        ...current,
        [analyticId]: { state: 'accepted', hostOutdated: Boolean(body.host_outdated), at: body.at }
      }));
    } else if (body.result === 'failed') {
      this.validationStatus.update(current => ({
        ...current,
        [analyticId]: {
          state: 'failed',
          detail: body.detail || body.error,
          error: body.error,
          hostOutdated: Boolean(body.host_outdated),
          at: body.at
        }
      }));
    }
  }

  /** La regla se eliminó: se olvida todo su estado. */
  clearAnalyticState(analyticId: string): void {
    this.validationStatus.update(current => omitKey(current, analyticId));
    this.missingZonesByAnalytic.update(current => omitKey(current, analyticId));
    this.clearStatusTogglePending(analyticId);
  }

  /** Zonas que la regla usa y la cámara no tiene; sin ninguna, la regla deja de figurar. */
  private setMissingZones(analyticId: string, zones: readonly string[] | null | undefined): void {
    this.missingZonesByAnalytic.update(current =>
      zones && zones.length > 0 ? { ...current, [analyticId]: [...zones] } : omitKey(current, analyticId)
    );
  }
}
