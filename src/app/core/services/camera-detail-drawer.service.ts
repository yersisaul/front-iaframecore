import { Injectable, computed, inject, signal } from '@angular/core';
import { Camera } from '../domain/entities/camera.models';
import { CameraService } from './camera.service';

/**
 * Estado del panel de detalle de cámara, montado una sola vez en el layout. Las vistas solo piden abrirlo y el panel
 * sobrevive a la navegación (una regla generándose minimizada no se pierde al cambiar de página).
 */
@Injectable({
  providedIn: 'root'
})
export class CameraDetailDrawerService {
  private readonly cameraService = inject(CameraService);

  private readonly openState = signal<boolean>(false);
  private readonly hostIdState = signal<string | null>(null);
  private readonly selection = signal<Camera | null>(null);

  readonly isOpen = this.openState.asReadonly();
  readonly hostId = this.hostIdState.asReadonly();

  /** Cámara del panel con su versión más reciente del store (se conserva al cerrar para el resaltado en la vista). */
  readonly camera = computed(() => {
    const selected = this.selection();
    if (!selected) return null;
    return this.cameraService.cameras().find(c => c.id === selected.id) ?? selected;
  });

  open(camera: Camera, hostId: string | null = null): void {
    this.selection.set(camera);
    this.hostIdState.set(hostId);
    this.openState.set(true);
  }

  close(): void {
    this.openState.set(false);
  }
}
