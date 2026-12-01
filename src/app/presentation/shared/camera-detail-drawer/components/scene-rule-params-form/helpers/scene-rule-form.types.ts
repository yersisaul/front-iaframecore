import {
  CompiledProposal,
  FromTemplateResponse,
  ResolveModelResponse,
  SceneRuleCatalogTemplate,
  SceneRuleCreateResponse
} from '../../../../../../core/domain/entities/scene-rule.models';

/** Pestañas del formulario: iguales al crear y al editar. */
export type SceneRuleFlowTab = 'prompt' | 'catalog' | 'json';

/**
 * Estado de la generación con IA: `compiling` = generando, `done` = hay propuestas listas, `attention` = terminó
 * sin una regla usable (aclaración, rechazo, error…). Con él el marco decide «Minimizar», el PiP y las confirmaciones.
 */
export interface RuleGenerationStatus {
  phase: 'idle' | 'compiling' | 'done' | 'attention';
  /** Tiempo transcurrido «mm:ss» de la generación en curso (o de la última). */
  elapsed: string;
  /** Propuestas visibles (no descartadas): si hay, existe una respuesta de la IA que se perdería al salir. */
  proposals: number;
}

export const IDLE_RULE_GENERATION: RuleGenerationStatus = { phase: 'idle', elapsed: '00:00', proposals: 0 };

export interface SceneRuleCreatedEvent {
  response: SceneRuleCreateResponse;
  scheduleId: string | null;
}

export interface SceneRuleUpdatedEvent {
  analyticId: string;
  scheduleId: string | null;
  ruleOrModelChanged: boolean;
  mode: 'manual' | 'recompile';
}

/** Propuesta de la IA (crear o recompilar al editar) con los cambios que el usuario le hace antes de guardarla. */
export interface ProposalDraft {
  index: number;
  proposal: CompiledProposal;
  editableNombre: string;
  editableReactivationMin: number;
  editableMetadatos: boolean;
  isSubmitting: boolean;
  submitError: string | null;
  isSavingTemplate: boolean;
  templateSavedMessage: string | null;
  templateError: string | null;
  /** Regla editada a mano en «Ver detalle técnico»; si existe sustituye a la de la propuesta. */
  reglaEditada: Record<string, any> | null;
  /** El JSON que se está escribiendo no es válido todavía. */
  reglaInvalida: boolean;
  discarded: boolean;
}

export interface CompileErrorState {
  status?: number;
  message: string;
  canRetry: boolean;
  /** Ofrece seguir sin prompt (crear: ir a Plantillas; editar: ir a JSON). */
  offerFallback: boolean;
}

export interface CatalogTemplateEntry {
  id: string;
  template: SceneRuleCatalogTemplate;
}

export interface ModelCoverageOption {
  path: string;
  displayName: string;
  faltan: string[];
  isValid: boolean;
}

export interface ResolverState {
  loading: boolean;
  valid: boolean;
  selectedModelo: string | null;
  modeloAccion: string | null;
}

export interface PreviewRequest {
  plantilla: string;
  parametros: Record<string, any>;
  cameraId: string | null;
  /** Al editar, la regla generada pasa al JSON de la regla en vez de quedarse como vista previa. */
  forEdit: boolean;
}

export type PreviewResult = { req: PreviewRequest; data?: FromTemplateResponse; err?: any };
export type ResolveResult = { kind: 'cancelled' } | { kind: 'ok'; data: ResolveModelResponse } | { kind: 'error'; err: any };

