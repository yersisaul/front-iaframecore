import { Injectable, signal, inject } from '@angular/core';
import { applyHostEntitySlice, createEntityStore } from '../utils/entity-store.util';
import { LoggerService } from '../../core/services/logger.service';
import { EMPTY, Observable, map, of } from 'rxjs';
import { tap } from 'rxjs/operators';
import {
  Camera,
  CameraProbeRequest,
  CameraProbeResponse,
  CameraRegisterRequest,
  CameraUpdateRequest,
  CameraVisualization,
  CameraVisualizationUpdateRequest,
  PtzPresetsResponse,
  DigitalOutputsResponse
} from '../domain/entities/camera.models';
import type { SceneZoneMap, SceneZoneRename } from '../domain/entities/scene-rule.models';
import { ICameraRepository } from '../domain/repositories/camera.repository';
import { GetCamerasUseCase } from '../domain/use-cases/get-cameras.use-case';
import { SaveSceneZonesUseCase, SceneZonesSaveResult } from '../domain/use-cases/save-scene-zones.use-case';

@Injectable({
  providedIn: 'root'
})
export class CameraService {
  private readonly logger = inject(LoggerService);
  private readonly store = createEntityStore<Camera>({ getId: c => c.id });
  readonly cameras = this.store.items;
  readonly isLoading = signal(false);
  readonly activeHostFingerprint = signal<string | null>(null);
  readonly isViewActive = signal<boolean>(false);

  readonly newRecordIds = this.store.newIds;
  readonly updatedRecordIds = this.store.updatedIds;
  readonly deletingRecordIds = this.store.deletingIds;
  readonly activeStatusIds = this.store.activeStatusIds;
  readonly inactiveStatusIds = this.store.inactiveStatusIds;

  markAsNew(id: string): void {
    this.store.markNew(id);
  }

  markAsUpdated(id: string): void {
    this.store.markUpdated(id);
  }

  markAsDeleting(id: string): void {
    this.store.markDeleting(id);
  }

  markAsStatusActive(id: string): void {
    this.store.markStatusActive(id);
  }

  markAsStatusInactive(id: string): void {
    this.store.markStatusInactive(id);
  }

  constructor(
    private cameraRepository: ICameraRepository,
    private getCamerasUseCase: GetCamerasUseCase,
    private saveSceneZonesUseCase: SaveSceneZonesUseCase
  ) { }

  getCamerasByHost(hostFingerprint: string, animateNew = false): Observable<Camera[]> {
    this.isLoading.set(true);
    return this.getCamerasUseCase.execute(hostFingerprint).pipe(
      tap(cameras => {
        applyHostEntitySlice(
          this.store,
          cameras,
          this.activeHostFingerprint,
          hostFingerprint,
          c => c.hostFingerprint,
          c => c.id,
          animateNew
        );
        this.isLoading.set(false);
      })
    );
  }

  getAllCameras(): Observable<Camera[]> {
    this.isLoading.set(true);
    this.activeHostFingerprint.set(null);
    return this.cameraRepository.getAll().pipe(
      tap(cameras => {
        this.cameras.set(cameras);
        this.isLoading.set(false);
      })
    );
  }

  /**
   * Cámaras de cada host en todos los nodos, sin tocar la lista del store (que puede estar filtrada por host).
   * Si la consulta falla no hay conteos.
   */
  countCamerasByHost(): Observable<Record<string, number>> {
    return this.cameraRepository.getAll().pipe(
      map(cameras =>
        cameras.reduce<Record<string, number>>((counts, camera) => {
          if (camera.hostFingerprint) {
            counts[camera.hostFingerprint] = (counts[camera.hostFingerprint] ?? 0) + 1;
          }
          return counts;
        }, {})
      ),
      this.logger.recover('CameraService.countCamerasByHost', of({}))
    );
  }

  getCameraById(cameraId: string): Observable<Camera> {
    return this.cameraRepository.getById(cameraId).pipe(
      tap(cam => this.upsertCameraLocal(cam))
    );
  }

  /** Recarga una cámara en el store en segundo plano; si falla se conserva la que había. */
  refreshCamera(cameraId: string): void {
    this.getCameraById(cameraId).pipe(this.logger.recover('CameraService.refreshCamera', EMPTY)).subscribe();
  }

  registerCamera(request: CameraRegisterRequest): Observable<Camera> {
    return this.cameraRepository.register(request).pipe(
      tap(newCamera => {
        this.upsertCameraLocal(newCamera);
      })
    );
  }

  updateCamera(cameraId: string, body: CameraUpdateRequest): Observable<Camera> {
    return this.cameraRepository.update(cameraId, body).pipe(tap(updated => this.syncUpdatedCamera(cameraId, updated)));
  }

  updateCameraVisualization(cameraId: string, body: CameraVisualizationUpdateRequest): Observable<Camera> {
    return this.cameraRepository.updateVisualization(cameraId, body).pipe(tap(updated => this.syncUpdatedCamera(cameraId, updated)));
  }

  updateCameraVisualizationLocal(cameraId: string, visualizacion: CameraVisualization): void {
    this.store.patch(cameraId, { visualizacion });
  }

  /** Guarda el mapa de zonas (y propaga sus renombres a las reglas, si se pide) y actualiza la cámara en el store. */
  saveSceneZones(
    cameraId: string,
    sceneZones: SceneZoneMap | null,
    renames: ReadonlyArray<SceneZoneRename>,
    options: { propagateRenames: boolean }
  ): Observable<SceneZonesSaveResult> {
    return this.saveSceneZonesUseCase
      .execute(cameraId, sceneZones, renames, options)
      .pipe(tap(({ camera }) => this.syncUpdatedCamera(cameraId, camera)));
  }

  /** La respuesta del backend trae la cámara completa; si no trae id, solo se marca como actualizada. */
  private syncUpdatedCamera(cameraId: string, updated: Camera): void {
    if (updated.id) {
      this.upsertCameraLocal(updated);
    } else {
      this.markAsUpdated(cameraId);
    }
  }

  probeCamera<T = any>(req: CameraProbeRequest): Observable<CameraProbeResponse<T>> {
    return this.cameraRepository.probe<T>(req);
  }

  deleteCamera(cameraId: string): Observable<void> {
    return this.cameraRepository.delete(cameraId).pipe(
      tap(() => {
        this.deleteCameraLocal(cameraId);
      })
    );
  }

  getPtzPresets(cameraId: string): Observable<PtzPresetsResponse> {
    return this.cameraRepository.getPtzPresets(cameraId);
  }

  getDigitalOutputs(cameraId: string): Observable<DigitalOutputsResponse> {
    return this.cameraRepository.getDigitalOutputs(cameraId);
  }

  upsertCameraLocal(camera: Camera): void {
    this.store.upsert(camera, {
      insertAt: 'start',
      allowInsert: this.activeHostFingerprint() === null || this.activeHostFingerprint() === camera.hostFingerprint,
      highlight: true
    });
  }

  updateCameraStatusLocal(cameraId: string, status: string): void {
    this.store.patch(cameraId, { status });
  }

  deleteCameraLocal(cameraId: string): void {
    this.store.remove(cameraId);
  }

  migrateHostLocal(oldFingerprint: string, newFingerprint: string): void {
    if (this.activeHostFingerprint() === oldFingerprint) {
      this.activeHostFingerprint.set(newFingerprint);
    }
    this.store.patchWhere(c => c.hostFingerprint === oldFingerprint, c => ({ ...c, hostFingerprint: newFingerprint }));
  }

  migrateCamerasLocal(cameraIds: string[], newFingerprint: string): void {
    const idSet = new Set(cameraIds);
    this.store.patchWhere(c => idSet.has(c.id), c => ({ ...c, hostFingerprint: newFingerprint }));
  }
}