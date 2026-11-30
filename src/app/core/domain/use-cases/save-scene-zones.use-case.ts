import { Injectable } from '@angular/core';
import { Observable, catchError, concatMap, from, last, map, of, switchMap } from 'rxjs';
import { Camera } from '../entities/camera.models';
import { SceneZoneMap, SceneZoneRename } from '../entities/scene-rule.models';
import { ICameraRepository } from '../repositories/camera.repository';
import { ISceneRuleRepository } from '../repositories/scene-rule.repository';

/** Resultado de guardar las zonas: la cámara actualizada y, si se propagaron renombres, su posible error. */
export interface SceneZonesSaveResult {
  camera: Camera;
  /** Hubo renombres de zonas que propagar a las reglas de la cámara. */
  renamed: boolean;
  /** Error al propagar los renombres (las zonas sí quedaron guardadas). */
  renameError: unknown | null;
}

/**
 * Guarda el mapa de zonas de una cámara y, si se pide y hay renombres, los propaga a sus reglas de escena.
 * Un fallo de los renombres no anula el guardado (se devuelve en `renameError`); un fallo del guardado (p. ej. 422
 * de validación) se propaga tal cual.
 */
@Injectable({
  providedIn: 'root'
})
export class SaveSceneZonesUseCase {
  constructor(
    private cameraRepository: ICameraRepository,
    private sceneRuleRepository: ISceneRuleRepository
  ) {}

  execute(
    cameraId: string,
    sceneZones: SceneZoneMap | null,
    renames: ReadonlyArray<SceneZoneRename>,
    options: { propagateRenames: boolean }
  ): Observable<SceneZonesSaveResult> {
    return this.cameraRepository.updateSceneZones(cameraId, sceneZones).pipe(
      switchMap(camera => {
        if (!options.propagateRenames || renames.length === 0) {
          return of<SceneZonesSaveResult>({ camera, renamed: false, renameError: null });
        }
        return this.propagateRenames(cameraId, renames).pipe(
          map((): SceneZonesSaveResult => ({ camera, renamed: true, renameError: null })),
          catchError(renameError => of<SceneZonesSaveResult>({ camera, renamed: true, renameError }))
        );
      })
    );
  }

  /** Uno tras otro: cada renombre reescribe las reglas que usan esa zona, así que no pueden ir en paralelo. */
  private propagateRenames(cameraId: string, renames: ReadonlyArray<SceneZoneRename>): Observable<unknown> {
    return from(renames).pipe(
      concatMap(rename =>
        this.sceneRuleRepository.renameZone({ camera_id: cameraId, anterior: rename.anterior, nuevo: rename.nuevo })
      ),
      last()
    );
  }
}
