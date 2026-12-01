import { Observable } from 'rxjs';
import {
  CompiledProposal,
  ResolveModelResponse,
  SCENE_RULE_LIMITS,
  SceneRuleTemplateResponse,
  clampSceneRuleReactivation,
  formatSceneRuleModelName,
  validateSceneRuleBasics
} from '../../../../../../core/domain/entities/scene-rule.models';
import { extractHttpErrorDetail } from '../../../../../../core/utils/http-error.util';
import {
  SCHEDULED_ACTION_ERROR_MESSAGES,
  SEND_TO_API_PENDING_MESSAGE,
  validateScheduledActions
} from '../../../../../../core/utils/scheduled-actions-validation.util';
import { SelectOption } from '../../../../custom-select/custom-select.component';
import { AnalyticActionsBuilderComponent } from '../../analytic-actions-builder/analytic-actions-builder.component';
import {
  CatalogTemplateEntry,
  CompileErrorState,
  ModelCoverageOption,
  ProposalDraft
} from './scene-rule-form.types';

export interface SceneRuleFormValidation {
  ok: boolean;
  nombre: string;
  reactivacion: number;
  waitForChecks?: Observable<void>;
  errorMessage?: string;
}

export function validateSceneRuleFormInputs(
  rawNombre: string,
  rawReactivation: number,
  acciones: Record<string, any>,
  builder: AnalyticActionsBuilderComponent | null | undefined,
  sendToApiVerified: boolean
): SceneRuleFormValidation {
  const nombre = (rawNombre || '').trim();
  const reactivacion = Number(rawReactivation);
  const basicsError = validateSceneRuleBasics(nombre, reactivacion);
  if (basicsError) {
    return { ok: false, nombre, reactivacion, errorMessage: basicsError };
  }

  if (Object.keys(acciones).length > 0) {
    const validation = validateScheduledActions(acciones, builder?.getSendToApiStatuses() ?? {});
    if (!sendToApiVerified && validation.pendingSendToApi && !validation.invalid && builder) {
      return { ok: false, nombre, reactivacion, waitForChecks: builder.whenSendToApiSettled() };
    }
    if (validation.invalid) {
      return { ok: false, nombre, reactivacion, errorMessage: SCHEDULED_ACTION_ERROR_MESSAGES[validation.invalid.reason] };
    }
    if (validation.pendingSendToApi) {
      return { ok: false, nombre, reactivacion, errorMessage: SEND_TO_API_PENDING_MESSAGE };
    }
  }

  return { ok: true, nombre, reactivacion };
}

/**
 * Interpreta el texto de un editor JSON de regla DSL. Devuelve la regla (objeto no vacío) o el mensaje a mostrar.
 */
export function parseSceneRuleJson(
  raw: string | null | undefined,
  strict = false
): { regla: Record<string, any> | null; error: string | null } {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { regla: null, error: strict ? 'El JSON de la regla no puede estar vacío.' : null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (e) {
    return { regla: null, error: `Error de sintaxis JSON: ${e instanceof Error ? e.message : 'formato inválido'}` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { regla: null, error: 'El JSON de la regla debe ser un objeto ({ ... }).' };
  }
  if (Object.keys(parsed).length === 0) {
    return { regla: null, error: strict ? 'El objeto JSON de la regla no puede estar vacío.' : null };
  }
  return { regla: parsed as Record<string, any>, error: null };
}

export function formatElapsedMmSs(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
  const secs = (totalSeconds % 60).toString().padStart(2, '0');
  return `${mins}:${secs}`;
}

export function mapProposalsToDrafts(
  propuestas: ReadonlyArray<CompiledProposal> | null | undefined,
  forEdit: boolean,
  fallbackNombre: string,
  defaultMetadatos = false
): ProposalDraft[] {
  return (propuestas || []).map((proposal, index) => ({
    index,
    proposal,
    editableNombre: (proposal.nombre || (forEdit ? fallbackNombre : '') || '').slice(0, SCENE_RULE_LIMITS.nameMax),
    editableReactivationMin: clampSceneRuleReactivation(proposal.tiempo_reactivacion_min),
    editableMetadatos: defaultMetadatos,
    isSubmitting: false,
    submitError: null,
    isSavingTemplate: false,
    templateSavedMessage: null,
    templateError: null,
    reglaEditada: null,
    reglaInvalida: false,
    discarded: false
  }));
}

export function mapCompileHttpError(err: any, forEdit: boolean): CompileErrorState {
  if (err?.status === 429) {
    return { status: 429, message: 'Demasiadas solicitudes, espere un minuto.', canRetry: false, offerFallback: false };
  }
  if (err?.status === 503 || err?.status === 504 || err?.name === 'TimeoutError') {
    const fallback = err?.status === 503 ? 'Compilador de reglas no disponible.' : 'El compilador de reglas no respondió a tiempo.';
    return { status: err?.status, message: extractHttpErrorDetail(err, fallback), canRetry: true, offerFallback: true };
  }
  return {
    status: err?.status,
    message: extractHttpErrorDetail(err, forEdit ? 'No se pudo recompilar la regla.' : 'No se pudo compilar la regla.'),
    canRetry: false,
    offerFallback: false
  };
}

export function buildModelCoverageOptions(res: ResolveModelResponse): ModelCoverageOption[] {
  const options: ModelCoverageOption[] = Object.entries(res?.cobertura || {}).map(([path, cov]) => {
    const faltan = Array.isArray(cov?.faltan) ? cov.faltan : [];
    return { path, displayName: formatSceneRuleModelName(path) || path, faltan, isValid: faltan.length === 0 };
  });
  options.sort((a, b) => {
    if (a.isValid !== b.isValid) return a.isValid ? -1 : 1;
    if (a.path === res?.modelo) return -1;
    if (b.path === res?.modelo) return 1;
    return a.displayName.localeCompare(b.displayName);
  });
  return options;
}

export function pickResolvedModel(
  res: ResolveModelResponse,
  options: ModelCoverageOption[],
  preferredPath: string | null
): { selectedModelo: string | null; motivo: string } {
  if (!res?.modelo) {
    return {
      selectedModelo: null,
      motivo: (res?.motivo || '').trim() || 'Ningún modelo disponible en el host cubre todas las clases de esta regla.'
    };
  }
  const preferredOpt = preferredPath ? options.find(opt => opt.path === preferredPath && opt.isValid) : undefined;
  return {
    selectedModelo: preferredOpt ? preferredOpt.path : res.modelo,
    motivo: (res?.motivo || '').trim()
  };
}

export function buildTemplateSelectOptions(
  catalogEntries: ReadonlyArray<CatalogTemplateEntry>,
  userTemplates: ReadonlyArray<SceneRuleTemplateResponse> | null | undefined
): SelectOption[] {
  return [
    ...catalogEntries.map(entry => ({
      value: `catalog:${entry.id}`,
      label: entry.template.titulo,
      hint: entry.template.descripcion || undefined,
      group: 'Catálogo'
    })),
    ...(userTemplates || []).map(tpl => ({
      value: `user:${tpl.template_id}`,
      label: tpl.nombre,
      hint: tpl.descripcion || undefined,
      group: 'Mis plantillas'
    }))
  ];
}

