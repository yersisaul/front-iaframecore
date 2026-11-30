import { Injectable, inject, signal } from '@angular/core';
import { createEntityStore } from '../utils/entity-store.util';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { DashboardItem } from '../domain/entities/dashboard.models';
import { IDashboardRepository } from '../domain/repositories/dashboard.repository';

@Injectable({
  providedIn: 'root'
})
export class DashboardService {
  private dashboardRepository = inject(IDashboardRepository);
  private readonly store = createEntityStore<DashboardItem>({
    getId: d => d.id,
    newHighlightMs: 2000,
    updatedHighlightMs: 2000
  });

  readonly dashboards = this.store.items;
  readonly isLoading = signal<boolean>(false);
  readonly isViewActive = signal<boolean>(false);
  readonly selectedDashboard = signal<DashboardItem | null>(null);

  // Señales reactivas para animaciones en vivo vía WebSocket
  readonly newRecordIds = this.store.newIds;
  readonly updatedRecordIds = this.store.updatedIds;
  readonly deletingRecordIds = this.store.deletingIds;

  markAsNew(id: string): void {
    this.store.markNew(id);
  }

  markAsUpdated(id: string): void {
    this.store.markUpdated(id);
  }

  markAsDeleting(id: string): void {
    this.store.markDeleting(id);
  }

  loadDashboards(): Observable<DashboardItem[]> {
    this.isLoading.set(true);
    return this.dashboardRepository.getAll().pipe(
      tap({
        next: (items) => {
          this.dashboards.set(items);
          this.isLoading.set(false);
        },
        error: () => {
          this.isLoading.set(false);
        }
      })
    );
  }

  addOrUpdateDashboardLocal(item: DashboardItem): void {
    this.store.upsert(item, { insertAt: 'start', mergeExisting: true });

    // Si el tablero actualizado es el que está abierto actualmente en el visor, actualizar su referencia
    if (this.selectedDashboard()?.id === item.id) {
      this.selectedDashboard.set(item);
    }
  }

  deleteDashboardLocal(id: string): void {
    this.store.remove(id);

    // Si el tablero que se eliminó estaba abierto en pantalla completa o lienzo, deseleccionarlo
    if (this.selectedDashboard()?.id === id) {
      this.selectedDashboard.set(null);
    }
  }
}
