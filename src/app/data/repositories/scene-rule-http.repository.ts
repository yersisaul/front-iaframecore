import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { timeout } from 'rxjs/operators';
import {
  CameraZonesStatusResponse,
  CompileRequest,
  CompileResponse,
  FromTemplateRequest,
  FromTemplateResponse,
  RenameZoneRequest,
  RenameZoneResponse,
  ResolveModelRequest,
  ResolveModelResponse,
  SceneRuleCatalogResponse,
  SceneRuleCreateRequest,
  SceneRuleCreateResponse,
  SceneRuleHostError,
  SceneRuleTemplateDeleteResponse,
  SceneRuleTemplateRequest,
  SceneRuleTemplateResponse
} from '../../core/domain/entities/scene-rule.models';
import { ISceneRuleRepository } from '../../core/domain/repositories/scene-rule.repository';
import { AppEnvironment } from '../../core/config/app-environment';

@Injectable({
  providedIn: 'root'
})
export class SceneRuleHttpRepository implements ISceneRuleRepository {
  private readonly apiUrl = `${AppEnvironment.apiUrl}/frontend/scene_rules`;

  constructor(private http: HttpClient) {}

  getCatalog(): Observable<SceneRuleCatalogResponse> {
    return this.http.get<SceneRuleCatalogResponse>(`${this.apiUrl}/catalog`);
  }

  /** Sin reintentos automáticos: cada compilación es costosa en CPU y el backend limita la frecuencia. */
  compile(request: CompileRequest): Observable<CompileResponse> {
    return this.http
      .post<CompileResponse>(`${this.apiUrl}/compile`, request)
      .pipe(timeout(AppEnvironment.sceneRuleCompileTimeoutMs));
  }

  resolveModel(request: ResolveModelRequest): Observable<ResolveModelResponse> {
    return this.http.post<ResolveModelResponse>(`${this.apiUrl}/resolve_model`, request);
  }

  createSceneRule(request: SceneRuleCreateRequest): Observable<SceneRuleCreateResponse> {
    // Barra final obligatoria (FastAPI redirect_slashes=False)
    return this.http.post<SceneRuleCreateResponse>(`${this.apiUrl}/`, request);
  }

  getErrors(): Observable<Record<string, SceneRuleHostError>> {
    return this.http.get<Record<string, SceneRuleHostError>>(`${this.apiUrl}/errors`);
  }

  fromTemplate(request: FromTemplateRequest): Observable<FromTemplateResponse> {
    return this.http.post<FromTemplateResponse>(`${this.apiUrl}/from_template`, request);
  }

  listTemplates(cameraId?: string): Observable<SceneRuleTemplateResponse[]> {
    let params = new HttpParams();
    if (cameraId && cameraId.trim().length > 0) {
      params = params.set('camera_id', cameraId);
    }
    return this.http.get<SceneRuleTemplateResponse[]>(`${this.apiUrl}/templates`, { params });
  }

  createTemplate(request: SceneRuleTemplateRequest): Observable<SceneRuleTemplateResponse> {
    return this.http.post<SceneRuleTemplateResponse>(`${this.apiUrl}/templates`, request);
  }

  getTemplate(templateId: string): Observable<SceneRuleTemplateResponse> {
    const encodedId = encodeURIComponent(templateId);
    return this.http.get<SceneRuleTemplateResponse>(`${this.apiUrl}/templates/${encodedId}`);
  }

  updateTemplate(
    templateId: string,
    request: SceneRuleTemplateRequest
  ): Observable<SceneRuleTemplateResponse> {
    const encodedId = encodeURIComponent(templateId);
    return this.http.put<SceneRuleTemplateResponse>(
      `${this.apiUrl}/templates/${encodedId}`,
      request
    );
  }

  deleteTemplate(templateId: string): Observable<SceneRuleTemplateDeleteResponse> {
    const encodedId = encodeURIComponent(templateId);
    return this.http.delete<SceneRuleTemplateDeleteResponse>(
      `${this.apiUrl}/templates/${encodedId}`
    );
  }

  getCameraZonesStatus(cameraId: string): Observable<CameraZonesStatusResponse> {
    const encodedId = encodeURIComponent(cameraId);
    return this.http.get<CameraZonesStatusResponse>(
      `${this.apiUrl}/cameras/${encodedId}/zones_status`
    );
  }

  renameZone(request: RenameZoneRequest): Observable<RenameZoneResponse> {
    return this.http.post<RenameZoneResponse>(`${this.apiUrl}/rename_zone`, request);
  }
}

