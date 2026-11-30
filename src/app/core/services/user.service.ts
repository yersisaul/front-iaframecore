import { Injectable, inject, signal } from '@angular/core';
import { createEntityStore } from '../utils/entity-store.util';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { User } from '../domain/entities/user.entity';
import { GetUsersUseCase } from '../domain/use-cases/get-users.use-case';

@Injectable({
  providedIn: 'root'
})
export class UserService {
  private getUsersUseCase = inject(GetUsersUseCase);
  private readonly store = createEntityStore<User>({
    getId: u => u.id,
    newHighlightMs: 2000,
    updatedHighlightMs: 2000
  });

  readonly users = this.store.items;
  readonly isLoading = signal(false);
  readonly isViewActive = signal<boolean>(false);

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

  loadUsers(): Observable<User[]> {
    this.isLoading.set(true);
    return this.getUsersUseCase.execute().pipe(
      tap(users => {
        this.users.set(users);
        this.isLoading.set(false);
      })
    );
  }

  addUserLocal(user: User): void {
    this.store.insertIfAbsent(user, 'start');
  }

  updateUserLocal(id: string, updatedFields: Partial<User>): void {
    this.store.patch(id, updatedFields);
  }

  deleteUserLocal(id: string): void {
    this.store.remove(id);
  }
}
