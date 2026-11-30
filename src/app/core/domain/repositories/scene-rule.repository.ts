import { Observable } from 'rxjs';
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
} from '../entities/scene-rule.models';

export abstract class ISceneRuleRepository {
  abstract getCatalog(): Observable<SceneRuleCatalogResponse>;
  abstract compile(request: CompileRequest): Observable<CompileResponse>;
  abstract resolveModel(request: ResolveModelRequest): Observable<ResolveModelResponse>;
  abstract createSceneRule(request: SceneRuleCreateRequest): Observable<SceneRuleCreateResponse>;
  abstract getErrors(): Observable<Record<string, SceneRuleHostError>>;
  abstract fromTemplate(request: FromTemplateRequest): Observable<FromTemplateResponse>;
  abstract listTemplates(cameraId?: string): Observable<SceneRuleTemplateResponse[]>;
  abstract createTemplate(request: SceneRuleTemplateRequest): Observable<SceneRuleTemplateResponse>;
  abstract getTemplate(templateId: string): Observable<SceneRuleTemplateResponse>;
  abstract updateTemplate(templateId: string, request: SceneRuleTemplateRequest): Observable<SceneRuleTemplateResponse>;
  abstract deleteTemplate(templateId: string): Observable<SceneRuleTemplateDeleteResponse>;
  abstract getCameraZonesStatus(cameraId: string): Observable<CameraZonesStatusResponse>;
  abstract renameZone(request: RenameZoneRequest): Observable<RenameZoneResponse>;
}

