import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Observable } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SceneRuleHttpRepository } from './scene-rule-http.repository';
import { AppEnvironment } from '../../core/config/app-environment';

describe('SceneRuleHttpRepository', () => {
  let repository: SceneRuleHttpRepository;
  let httpMock: HttpTestingController;
  const baseUrl = `${AppEnvironment.apiUrl}/frontend/scene_rules`;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), SceneRuleHttpRepository]
    });
    repository = TestBed.inject(SceneRuleHttpRepository);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.useRealTimers();
    httpMock.verify();
  });

  it('should call GET /frontend/scene_rules/catalog without trailing slash', () => {
    const mockCatalog = {
      dsl_version: 1,
      predicates_version: 1,
      zone_map_version: 1,
      analytic_type: 'Regla de escena',
      compiler_enabled: true,
      catalogo: {
        dsl_version: 1,
        predicates_version: 1,
        zone_map_version: 1,
        zone_catalog_version: 1,
        tipos_zona: { acera: 'Acera peatonal' },
        grupos_clases: { '@persona': ['persona'] },
        modos: ['track', 'escena'],
        operadores: ['>=', '=='],
        metricas: {},
        predicados: {},
        no_soportadas: {},
        limites: {
          max_nodos: 64,
          max_profundidad: 16,
          max_duracion_s: 86400,
          max_largo_mensaje: 200,
          radio_m: [0.1, 50],
          tolerancia_s: [0, 60],
          max_zonas: 64,
          max_puntos_zona: 64
        },
        plantillas: {}
      }
    };

    repository.getCatalog().subscribe(res => {
      expect(res.compiler_enabled).toBe(true);
      expect(res.analytic_type).toBe('Regla de escena');
    });

    const req = httpMock.expectOne(`${baseUrl}/catalog`);
    expect(req.request.method).toBe('GET');
    req.flush(mockCatalog);
  });

  it('should call POST /frontend/scene_rules/ WITH mandatory trailing slash in createSceneRule()', () => {
    const payload = {
      camera_id: 'cam-1',
      nombre: 'Aglomeración en acera',
      regla: { version: 1, modo: 'escena' },
      tiempo_reactivacion_min: 5,
      modelo: 'dependencias/weights/yolo26m.pt',
      modelo_accion: null,
      prompt: 'avísame si hay gente',
      supuestos: ['> 3 personas'],
      acciones: {}
    };

    repository.createSceneRule(payload).subscribe(res => {
      expect(res.analytic.analytic_id).toBe('an-1');
      expect(res.analytic.analytic_status).toBe('inactive');
      expect(res.zonas_faltantes).toEqual([]);
    });

    const req = httpMock.expectOne(`${baseUrl}/`);
    expect(req.request.method).toBe('POST');
    expect(req.request.url.endsWith('/frontend/scene_rules/')).toBe(true);
    expect(req.request.body).toEqual(payload);
    req.flush({
      analytic: {
        analytic_id: 'an-1',
        fingerprint_host: 'HOST-1',
        analytic_type: 'Regla de escena',
        analytic_status: 'inactive',
        target_cameras: [{ camera_id: 'cam-1', camera_name: 'Cam 1' }],
        detection_classes: [],
        parameters: {},
        geometric_objects: {},
        acciones: {}
      },
      zonas_faltantes: []
    });
  });

  it('should call POST /frontend/scene_rules/compile with the camera and prompt, without automatic retries', () => {
    let receivedError: any = null;
    const request = { camera_id: 'cam-1', prompt: 'avísame si entra alguien' };

    repository.compile(request).subscribe({
      next: () => {},
      error: err => {
        receivedError = err;
      }
    });

    const requests = httpMock.match(`${baseUrl}/compile`);
    expect(requests.length).toBe(1);
    const req = requests[0];
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(request);

    req.flush({ detail: 'El compilador de reglas no respondió a tiempo' }, { status: 504, statusText: 'Gateway Timeout' });
    httpMock.expectNone(`${baseUrl}/compile`);
    expect(receivedError?.status).toBe(504);
    expect(receivedError?.error?.detail).toBe('El compilador de reglas no respondió a tiempo');
  });

  it('should keep compile() client timeout >= 15 minutes (960000 ms)', () => {
    vi.useFakeTimers();
    let errorCaught: any = null;

    expect(AppEnvironment.sceneRuleCompileTimeoutMs).toBeGreaterThanOrEqual(15 * 60 * 1000);

    repository.compile({ camera_id: 'cam-1', prompt: 'regla lenta cpu' }).subscribe({
      next: () => {},
      error: err => {
        errorCaught = err;
      }
    });

    const req = httpMock.expectOne(`${baseUrl}/compile`);

    // A los 14 minutos aún NO debe expirar por timeout de cliente
    vi.advanceTimersByTime(14 * 60 * 1000);
    expect(errorCaught).toBeNull();

    // Al superar AppEnvironment.sceneRuleCompileTimeoutMs (16 min), RxJS timeout dispara TimeoutError
    vi.advanceTimersByTime(2 * 60 * 1000 + 50);
    expect(errorCaught).not.toBeNull();
    expect(errorCaught.name).toBe('TimeoutError');
    expect(req.cancelled).toBe(true);
  });

  it('should call POST /resolve_model, POST /from_template, GET /errors, GET /zones_status and POST /rename_zone', () => {
    repository.resolveModel({ camera_id: 'cam-1', regla: { version: 1 } }).subscribe();
    const resolveReq = httpMock.expectOne(`${baseUrl}/resolve_model`);
    expect(resolveReq.request.method).toBe('POST');
    resolveReq.flush({ modelo: 'yolo26m.pt', modelo_accion: null, cobertura: {}, motivo: '' });

    repository.fromTemplate({ plantilla: 'merodeo', parametros: { duracion_s: 30 }, camera_id: 'cam-1' }).subscribe();
    const fromTplReq = httpMock.expectOne(`${baseUrl}/from_template`);
    expect(fromTplReq.request.method).toBe('POST');
    fromTplReq.flush({ regla: {}, nombre: 'Merodeo', descripcion: 'desc', zonas_faltantes: [] });

    repository.getErrors().subscribe();
    const errReq = httpMock.expectOne(`${baseUrl}/errors`);
    expect(errReq.request.method).toBe('GET');
    errReq.flush({});

    repository.getCameraZonesStatus('cam/1').subscribe();
    const zonesReq = httpMock.expectOne(`${baseUrl}/cameras/cam%2F1/zones_status`);
    expect(zonesReq.request.method).toBe('GET');
    zonesReq.flush({ camera_id: 'cam/1', afectadas: 0, reglas: [] });

    repository.renameZone({ camera_id: 'cam-1', anterior: 'A', nuevo: 'B' }).subscribe();
    const renameReq = httpMock.expectOne(`${baseUrl}/rename_zone`);
    expect(renameReq.request.method).toBe('POST');
    renameReq.flush({ camera_id: 'cam-1', anterior: 'A', nuevo: 'B', actualizadas: [] });
  });

  it('should handle all templates CRUD endpoints with and without camera_id query param', () => {
    repository.listTemplates().subscribe();
    const listAllReq = httpMock.expectOne(r => r.url === `${baseUrl}/templates` && !r.params.has('camera_id'));
    expect(listAllReq.request.method).toBe('GET');
    listAllReq.flush([]);

    repository.listTemplates('cam-42').subscribe();
    const listCamReq = httpMock.expectOne(
      r => r.url === `${baseUrl}/templates` && r.params.get('camera_id') === 'cam-42'
    );
    expect(listCamReq.request.method).toBe('GET');
    listCamReq.flush([]);

    repository.createTemplate({ nombre: 'Tpl 1', regla: { version: 1 } }).subscribe();
    const createTplReq = httpMock.expectOne(`${baseUrl}/templates`);
    expect(createTplReq.request.method).toBe('POST');
    createTplReq.flush({ template_id: 'tpl-1', nombre: 'Tpl 1', descripcion: '', regla: { version: 1 }, supuestos: [] });

    repository.getTemplate('tpl-1').subscribe();
    const getTplReq = httpMock.expectOne(`${baseUrl}/templates/tpl-1`);
    expect(getTplReq.request.method).toBe('GET');
    getTplReq.flush({ template_id: 'tpl-1', nombre: 'Tpl 1', descripcion: '', regla: { version: 1 }, supuestos: [] });

    repository.updateTemplate('tpl-1', { nombre: 'Tpl 1 Edit', regla: { version: 1 } }).subscribe();
    const putTplReq = httpMock.expectOne(`${baseUrl}/templates/tpl-1`);
    expect(putTplReq.request.method).toBe('PUT');
    putTplReq.flush({ template_id: 'tpl-1', nombre: 'Tpl 1 Edit', descripcion: '', regla: { version: 1 }, supuestos: [] });

    repository.deleteTemplate('tpl-1').subscribe();
    const delTplReq = httpMock.expectOne(`${baseUrl}/templates/tpl-1`);
    expect(delTplReq.request.method).toBe('DELETE');
    delTplReq.flush({ deleted: true, template_id: 'tpl-1' });
  });

  it('should propagate 404, 409, 422, 429 and 503 HTTP errors intact', () => {
    const cases: Array<{ status: number; url: string; call: () => Observable<unknown>; detail: string }> = [
      { status: 404, url: `${baseUrl}/templates/missing`, call: () => repository.getTemplate('missing'), detail: 'Not found' },
      { status: 409, url: `${baseUrl}/templates`, call: () => repository.createTemplate({ nombre: 'Dup', regla: {} }), detail: 'Nombre duplicado' },
      { status: 422, url: `${baseUrl}/`, call: () => repository.createSceneRule({ camera_id: 'c1', nombre: 'n', regla: {} }), detail: 'yolo26m.pt no detecta Capucha' },
      { status: 429, url: `${baseUrl}/compile`, call: () => repository.compile({ camera_id: 'c1', prompt: 'test rule' }), detail: 'Too Many Requests' },
      { status: 503, url: `${baseUrl}/compile`, call: () => repository.compile({ camera_id: 'c1', prompt: 'test rule' }), detail: 'Compilador de reglas no disponible' }
    ];

    for (const c of cases) {
      let errRes: any = null;
      c.call().subscribe({ error: (err: any) => { errRes = err; } });
      const req = httpMock.expectOne(c.url);
      req.flush({ detail: c.detail }, { status: c.status, statusText: 'Error' });
      expect(errRes?.status).toBe(c.status);
      expect(errRes?.error?.detail).toBe(c.detail);
    }
  });
});

