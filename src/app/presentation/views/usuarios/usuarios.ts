import { Component, OnInit, OnDestroy, inject, signal, computed, HostListener, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule, FormControl } from '@angular/forms';
import { of } from 'rxjs';
import { debounceTime, switchMap } from 'rxjs/operators';
import { GetUsersUseCase } from '../../../core/domain/use-cases/get-users.use-case';
import { CreateUserUseCase } from '../../../core/domain/use-cases/create-user.use-case';
import { UpdateUserUseCase } from '../../../core/domain/use-cases/update-user.use-case';
import { UpdateUserPasswordUseCase } from '../../../core/domain/use-cases/update-user-password.use-case';
import { DeleteUserUseCase } from '../../../core/domain/use-cases/delete-user.use-case';
import { UserService } from '../../../core/services/user.service';
import { PermissionsService, BackendRol } from '../../../core/services/permissions.service';
import { SessionStore } from '../../../core/services/session-store.service';
import { SidebarService } from '../../../core/services/sidebar.service';
import { LoggerService } from '../../../core/services/logger.service';
import { User } from '../../../core/domain/entities/user.entity';
import { formatUserAccessError } from './helpers/user-access-error.util';
import { ConfirmDeleteModalComponent } from '../../shared/confirm-delete-modal/confirm-delete-modal.component';
import { PageHeaderComponent } from '../../shared/page-header/page-header.component';
import { EmptyStateComponent } from '../../shared/empty-state/empty-state.component';
import { SearchInputComponent } from '../../shared/search-input/search-input.component';
import { FilterActionsComponent } from '../../shared/filter-actions/filter-actions.component';
import { CustomSelectComponent, SelectOption } from '../../shared/custom-select/custom-select.component';

@Component({
  selector: 'app-usuarios',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, ConfirmDeleteModalComponent, PageHeaderComponent, EmptyStateComponent, SearchInputComponent, FilterActionsComponent, CustomSelectComponent],
  templateUrl: './usuarios.html',
  styleUrl: './usuarios.css',
  host: {
    '[class.is-roles-tab]': "activeTab() === 'roles'"
  }
})
export class Usuarios implements OnInit, OnDestroy {
  private readonly logger = inject(LoggerService);
  private getUsersUseCase = inject(GetUsersUseCase);
  private createUserUseCase = inject(CreateUserUseCase);
  private updateUserUseCase = inject(UpdateUserUseCase);
  private updateUserPasswordUseCase = inject(UpdateUserPasswordUseCase);
  private deleteUserUseCase = inject(DeleteUserUseCase);
  public userService = inject(UserService);
  public permissionsService = inject(PermissionsService);
  private readonly session = inject(SessionStore);
  public sidebarService = inject(SidebarService);
  private fb = inject(FormBuilder);

  readonly users = this.userService.users;
  readonly isLoading = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);
  readonly modalFormError = signal<string | null>(null);

  // Tab navigation
  readonly activeTab = signal<'usuarios' | 'roles'>('usuarios');

  readonly isSidebarCollapsed = this.sidebarService.isCollapsed;
  readonly searchControl = new FormControl('');
  readonly searchQuery = signal<string>('');
  readonly tempSelectedRoleFilter = signal<string | null>(null);
  readonly appliedRoleFilter = signal<string | null>(null);
  readonly selectedRoleFilter = this.appliedRoleFilter;
  readonly showFilters = signal<boolean>(true);
  readonly activeDropdown = signal<string | null>(null);

  readonly hasActiveFilters = computed<boolean>(() => {
    return this.searchQuery().trim().length > 0 || !!this.appliedRoleFilter();
  });

  readonly hasPendingFilterChanges = computed<boolean>(() => {
    return this.tempSelectedRoleFilter() !== this.appliedRoleFilter();
  });

  // Roles disponibles cargados dinámicamente desde el backend
  readonly availableRoles = this.permissionsService.allRoles;

  readonly roleSelectOptions = computed<SelectOption[]>(() =>
    this.availableRoles()
      .filter(rol => typeof rol.rol_id === 'string' && rol.rol_id.trim().length > 0)
      .map(rol => ({
        value: rol.rol_id,
        label: rol.nombre,
        hint: (rol.descripcion || '').split(' || disabled:')[0].trim() || undefined
      }))
  );

  // Estado de edición de permisos (tab Roles)
  readonly selectedRoleForEdit = signal<BackendRol | null>(null);
  readonly hoveredRoleId = signal<string | null>(null);
  readonly rolePermissionsEditing = signal<Set<string>>(new Set());
  readonly isSavingRole = signal<boolean>(false);

  // Agrupamiento y jerarquía de permisos
  readonly expandedGroups = signal<Set<string>>(new Set());

  private readonly resourceNames: Record<string, string> = {
    'dashboard': 'Gestión de Dashboards',
    'users': 'Gestión de Usuarios',
    'roles': 'Gestión de Roles',
    'hosts': 'Gestión de Nodos / Servidores',
    'cameras': 'Gestión de Cámaras',
    'analytics': 'Gestión de Analíticas',
    'schedules': 'Gestión de Horarios',
    'lists': 'Listas de Control',
    'list_details': 'Sujetos en Listas de Control',
    'system_parameters': 'Parámetros del Sistema'
  };

  readonly groupedPermissions = computed(() => {
    const rawPermissions = this.permissionsService.availablePermissions();
    if (!rawPermissions || rawPermissions.length === 0) return [];

    const groupsMap = new Map<string, { read: any; others: any[] }>();

    rawPermissions.forEach(p => {
      const parts = p.codigo.split('.');
      const resource = parts[0];
      const action = parts[1];

      // Ocultar el recurso 'files': se gestiona internamente, no en la UI
      if (resource === 'files') return;

      if (!groupsMap.has(resource)) {
        groupsMap.set(resource, { read: null, others: [] });
      }

      const group = groupsMap.get(resource)!;
      if (action === 'read') {
        group.read = p;
      } else {
        group.others.push(p);
      }
    });

    return Array.from(groupsMap.entries()).map(([resource, group]) => {
      const actionOrder = ['create', 'update', 'delete'];
      group.others.sort((a, b) => {
        const actionA = a.codigo.split('.')[1];
        const actionB = b.codigo.split('.')[1];
        return actionOrder.indexOf(actionA) - actionOrder.indexOf(actionB);
      });

      return {
        resource,
        displayName: this.resourceNames[resource] || resource,
        read: group.read,
        others: group.others
      };
    }).sort((a, b) => {
      const resourceOrder = ['dashboard', 'hosts', 'cameras', 'analytics', 'schedules', 'lists', 'list_details', 'users', 'roles', 'system_parameters'];
      const idxA = resourceOrder.indexOf(a.resource);
      const idxB = resourceOrder.indexOf(b.resource);
      return idxA - idxB;
    });
  });

  constructor() {
    // Sincronizar matriz de permisos de la interfaz en tiempo real cuando allRoles cambia por WebSocket
    effect(() => {
      const selected = this.selectedRoleForEdit();
      if (!selected) return;

      const roles = this.permissionsService.allRoles();
      const updatedRole = roles.find(r => r.rol_id === selected.rol_id);
      if (updatedRole) {
        const currentSet = this.rolePermissionsEditing();
        const incomingSet = new Set(updatedRole.id_permisos);

        // Filtrar permisos virtualmente desactivados
        let disabledVirtuals: string[] = [];
        if (updatedRole.descripcion && updatedRole.descripcion.includes(' || disabled:')) {
          const parts = updatedRole.descripcion.split(' || disabled:');
          if (parts[1]) {
            disabledVirtuals = parts[1].split(',').map(s => s.trim().toLowerCase());
          }
        }

        const allPerms = this.permissionsService.availablePermissions();
        disabledVirtuals.forEach(code => {
          const match = allPerms.find(p => p.codigo.toLowerCase() === code);
          if (match) {
            incomingSet.delete(match.permiso_id);
          }
        });

        // Verificar si los conjuntos de permisos difieren
        let isDifferent = currentSet.size !== incomingSet.size;
        if (!isDifferent) {
          for (const item of incomingSet) {
            if (!currentSet.has(item)) {
              isDifferent = true;
              break;
            }
          }
        }

        if (isDifferent) {
          this.rolePermissionsEditing.set(incomingSet);
          this.selectedRoleForEdit.set(updatedRole);
        }
      }
    }, { allowSignalWrites: true });

    // Sincronizar pestaña activa en base a los permisos del usuario en tiempo real
    effect(() => {
      const hasUsersRead = this.permissionsService.hasPermission('Usuarios', 'ver');
      const hasRolesRead = this.permissionsService.hasPermission('Roles', 'ver');
      
      const currentTab = this.activeTab();
      if (currentTab === 'usuarios' && !hasUsersRead && hasRolesRead) {
        this.activeTab.set('roles');
      } else if (currentTab === 'roles' && !hasRolesRead && hasUsersRead) {
        this.activeTab.set('usuarios');
      }
    }, { allowSignalWrites: true });

    this.searchControl.valueChanges.pipe(
      debounceTime(300)
    ).subscribe(val => {
      this.searchQuery.set(val || '');
    });
  }

  toggleSidebar(): void {
    this.sidebarService.toggleSidebar();
  }

  toggleFiltersVisibility(event?: Event): void {
    if (event) {
      event.stopPropagation();
    }
    if (!this.showFilters()) {
      this.tempSelectedRoleFilter.set(this.appliedRoleFilter());
    }
    this.showFilters.update(v => !v);
  }

  toggleDropdown(dropdownName: string, event: Event): void {
    event.stopPropagation();
    if (this.activeDropdown() === dropdownName) {
      this.activeDropdown.set(null);
    } else {
      this.activeDropdown.set(dropdownName);
    }
  }

  private backdropMouseDownTarget: EventTarget | null = null;

  onBackdropMouseDown(event: MouseEvent): void {
    if (event.button === 0) {
      this.backdropMouseDownTarget = event.target;
    }
  }

  onBackdropMouseUp(event: MouseEvent, modalType: 'edit' | 'password' | 'register' | 'role'): void {
    if (
      event.button === 0 &&
      this.backdropMouseDownTarget === event.currentTarget &&
      event.target === event.currentTarget
    ) {
      if (modalType === 'edit') this.closeEditModal();
      else if (modalType === 'password') this.closePasswordModal();
      else if (modalType === 'register') this.closeRegisterModal();
      else if (modalType === 'role') this.closeCreateRoleModal();
    }
    this.backdropMouseDownTarget = null;
  }

  @HostListener('document:click')
  closeDropdowns(): void {
    this.activeDropdown.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscapeKeyDown(): void {
    this.activeDropdown.set(null);
  }

  selectRoleFilter(role: string | null, event?: Event): void {
    if (event) event.stopPropagation();
    const nextVal = this.appliedRoleFilter() === role ? null : role;
    this.tempSelectedRoleFilter.set(nextVal);
    this.appliedRoleFilter.set(nextVal);
    this.activeDropdown.set(null);
  }

  setRoleFilter(role: string | null): void {
    const val = role === 'TODOS' ? null : role;
    this.tempSelectedRoleFilter.set(val);
    this.appliedRoleFilter.set(val);
    this.activeDropdown.set(null);
  }

  onApplyFilters(): void {
    this.appliedRoleFilter.set(this.tempSelectedRoleFilter());
  }

  onResetFilters(): void {
    this.searchControl.setValue('', { emitEvent: true });
    this.searchQuery.set('');
    this.tempSelectedRoleFilter.set(null);
    this.appliedRoleFilter.set(null);
    this.activeDropdown.set(null);
  }

  getRoleCount(role: string): number {
    return this.enrichedUsers().filter(u => (u.role || '').toUpperCase() === role.toUpperCase()).length;
  }

  getRoleDotColor(role: string | null): string {
    if (!role) return '#94a3b8';
    return this.getRoleStyle(role)['--role-color'] || '#94a3b8';
  }

  setTab(tab: 'usuarios' | 'roles'): void {
    this.activeTab.set(tab);
    if (tab === 'roles' && this.availableRoles().length === 0) {
      this.permissionsService.loadAllRoles().subscribe();
    }
    if (tab === 'roles' && this.permissionsService.availablePermissions().length === 0) {
      this.permissionsService.loadAllPermissions().subscribe();
    }
  }

  readonly enrichedUsers = computed(() => {
    const roles = this.availableRoles();
    return this.users().map(u => {
      const matchingRol = roles.find(r => r.rol_id === u.roleId);
      return {
        ...u,
        role: matchingRol ? matchingRol.nombre.toUpperCase() : ''
      };
    });
  });

  readonly activeUserRoles = computed<string[]>(() => {
    const rolesMap = new Map<string, string>();
    const roles = this.availableRoles();
    this.users().forEach(u => {
      const matchingRol = roles.find(r => r.rol_id === u.roleId);
      const roleName = matchingRol ? matchingRol.nombre : (u.role || '');
      if (roleName) {
        rolesMap.set(roleName.toUpperCase(), roleName);
      }
    });
    return Array.from(rolesMap.values()).sort((a, b) => a.localeCompare(b));
  });

  readonly filteredUsers = computed(() => {
    const query = this.searchQuery().toLowerCase().trim();
    const role = this.appliedRoleFilter();
    const filtered = this.enrichedUsers().filter(u => {
      const matchesQuery = !query ||
        (u.name || '').toLowerCase().includes(query) ||
        (u.firstName || '').toLowerCase().includes(query) ||
        (u.lastName || '').toLowerCase().includes(query) ||
        (u.email || '').toLowerCase().includes(query);
      const matchesRole = !role || role.toUpperCase() === 'TODOS' || (u.role || '').toUpperCase() === role.toUpperCase();
      return matchesQuery && matchesRole;
    });
    return [...filtered].sort((a, b) => {
      const roleCompare = (a.role || '').localeCompare(b.role || '');
      if (roleCompare !== 0) return roleCompare;
      return (a.name || '').localeCompare(b.name || '');
    });
  });

  getRoleStyle(role: string): Record<string, string> {
    const upper = (role || '').toUpperCase().trim();
    if (!upper) {
      return {
        '--role-color': '#64748b',
        '--role-bg': 'rgba(100, 116, 139, 0.12)',
        '--role-border': 'rgba(100, 116, 139, 0.2)'
      };
    }

    let hue = 210;
    let saturation = 65;
    let lightness = 50;

    if (upper === 'ADMIN') {
      hue = 211;
      saturation = 100;
      lightness = 50;
    } else if (upper === 'SUPERVISOR') {
      hue = 258;
      saturation = 90;
      lightness = 66;
    } else if (upper === 'OPERADOR') {
      hue = 158;
      saturation = 82;
      lightness = 47;
    } else {
      // Generación determinista para roles personalizados
      let hash = 0;
      for (let i = 0; i < upper.length; i++) {
        hash = upper.charCodeAt(i) + ((hash << 5) - hash);
      }
      hue = Math.abs(hash) % 360;
    }

    return {
      '--role-color': `hsl(${hue}, ${saturation}%, ${lightness}%)`,
      '--role-bg': `hsla(${hue}, ${saturation}%, ${lightness}%, 0.12)`,
      '--role-border': `hsla(${hue}, ${saturation}%, ${lightness}%, 0.2)`
    };
  }

  // Modal States
  readonly showRegisterModal = signal<boolean>(false);
  readonly showEditModal = signal<boolean>(false);
  readonly showPasswordModal = signal<boolean>(false);
  readonly showDeleteModal = signal<boolean>(false);
  readonly showCreateRoleModal = signal<boolean>(false);
  readonly selectedUser = signal<User | null>(null);
  readonly isEditingCurrentUser = computed<boolean>(() =>
    this.isOwnUser(this.selectedUser())
  );
  readonly isSaving = signal<boolean>(false);
  readonly showDeleteRoleModal = signal<boolean>(false);
  readonly roleToDelete = signal<BackendRol | null>(null);
  readonly isDeletingRole = signal<boolean>(false);

  // Password Visibility States
  readonly showOldPassword = signal<boolean>(false);
  readonly showNewPassword = signal<boolean>(false);
  readonly showConfirmPassword = signal<boolean>(false);
  readonly showRegisterPassword = signal<boolean>(false);

  toggleOldPasswordVisibility(): void {
    this.showOldPassword.update(show => !show);
  }

  toggleNewPasswordVisibility(): void {
    this.showNewPassword.update(show => !show);
  }

  toggleConfirmPasswordVisibility(): void {
    this.showConfirmPassword.update(show => !show);
  }

  toggleRegisterPasswordVisibility(): void {
    this.showRegisterPassword.update(show => !show);
  }

  // Forms
  registerForm!: FormGroup;
  editForm!: FormGroup;
  passwordForm!: FormGroup;
  createRoleForm!: FormGroup;

  ngOnInit(): void {
    this.userService.isViewActive.set(true);
    this.permissionsService.isViewActive.set(true);
    this.initForms();
    this.loadUsers();
    // Cargar roles y permisos para la UI dinámica
    if (this.availableRoles().length === 0) {
      this.permissionsService.loadAllRoles().subscribe();
    }
    if (this.permissionsService.availablePermissions().length === 0) {
      this.permissionsService.loadAllPermissions().subscribe();
    }
  }

  ngOnDestroy(): void {
    this.userService.isViewActive.set(false);
    this.permissionsService.isViewActive.set(false);
  }

  private initForms(): void {
    this.registerForm = this.fb.group({
      email: ['', [Validators.required, Validators.email]],
      nombres: ['', [Validators.required, Validators.minLength(2)]],
      apellidos: ['', [Validators.required, Validators.minLength(2)]],
      password: ['', [Validators.required, Validators.minLength(6)]],
      rol_id: ['', [Validators.required]]
    });

    this.editForm = this.fb.group({
      email: ['', [Validators.required, Validators.email]],
      nombres: ['', [Validators.required, Validators.minLength(2)]],
      apellidos: ['', [Validators.required, Validators.minLength(2)]],
      rol_id: ['', [Validators.required]]
    });

    this.passwordForm = this.fb.group({
      oldPassword: ['', [Validators.required]],
      newPassword: ['', [Validators.required, Validators.minLength(6)]],
      confirmPassword: ['', [Validators.required]]
    }, { validators: this.passwordsMatchValidator });

    this.createRoleForm = this.fb.group({
      nombre: ['', [Validators.required, Validators.pattern(/^[A-Za-z0-9_]+$/)]],
      descripcion: ['', [Validators.required]]
    });
  }

  private passwordsMatchValidator(g: FormGroup) {
    const newPass = g.get('newPassword')?.value;
    const confirmPass = g.get('confirmPassword')?.value;
    return newPass === confirmPass ? null : { mismatch: true };
  }

  loadUsers(): void {
    this.isLoading.set(true);
    this.errorMessage.set(null);
    this.userService.loadUsers().subscribe({
      next: () => {
        this.isLoading.set(false);
      },
      error: (err) => {
        this.logger.error('Error loading users:', err);
        this.errorMessage.set(formatUserAccessError('load_users', err));
        this.isLoading.set(false);
      }
    });
  }

  // Register User Operations
  openRegisterModal(): void {
    this.modalFormError.set(null);
    this.showRegisterPassword.set(false);
    // Default: último rol de la lista (típicamente el de menor privilegio)
    const defaultRolId = this.availableRoles().length > 0
      ? this.availableRoles()[this.availableRoles().length - 1].rol_id
      : '';
    this.registerForm.reset({ rol_id: defaultRolId });
    this.showRegisterModal.set(true);
  }

  closeRegisterModal(): void {
    this.modalFormError.set(null);
    this.showRegisterPassword.set(false);
    this.showRegisterModal.set(false);
  }

  registerUser(): void {
    if (this.registerForm.invalid) {
      this.registerForm.markAllAsTouched();
      return;
    }

    const formVal = this.registerForm.value;
    const rolId = String(formVal.rol_id || '').trim();
    if (!rolId) {
      this.modalFormError.set('El rol seleccionado no tiene un identificador válido. Recarga la vista e inténtalo nuevamente.');
      return;
    }

    this.modalFormError.set(null);
    this.isSaving.set(true);

    // El use case espera un User con roleId (UUID del rol seleccionado)
    const newUser = {
      email: formVal.email,
      firstName: formVal.nombres,
      lastName: formVal.apellidos,
      name: `${formVal.nombres} ${formVal.apellidos}`.trim(),
      role: '', // El backend resolverá el nombre del rol
      roleId: rolId,
      password: formVal.password,
      createdAt: new Date()
    };

    this.createUserUseCase.execute(newUser).subscribe({
      next: () => {
        this.closeRegisterModal();
        this.isSaving.set(false);
        this.loadUsers();
      },
      error: (err) => {
        this.logger.error('Error registering user:', err);
        this.modalFormError.set(formatUserAccessError('register_user', err));
        this.isSaving.set(false);
      }
    });
  }

  // Edit User Operations
  openEditModal(user: User): void {
    this.modalFormError.set(null);
    this.selectedUser.set(user);
    this.editForm.reset({
      email: user.email,
      nombres: user.firstName || '',
      apellidos: user.lastName || '',
      rol_id: user.roleId || ''
    });
    const rolControl = this.editForm.get('rol_id');
    if (this.isOwnUser(user)) {
      rolControl?.disable({ emitEvent: false });
    } else {
      rolControl?.enable({ emitEvent: false });
    }
    this.showEditModal.set(true);
  }

  closeEditModal(): void {
    this.modalFormError.set(null);
    this.editForm.get('rol_id')?.enable({ emitEvent: false });
    this.showEditModal.set(false);
    this.selectedUser.set(null);
  }

  isOwnUser(user: User | null): boolean {
    return this.isCurrentSessionUser(user, this.session.user());
  }

  isOwnRole(rol: BackendRol | null): boolean {
    const currentUser = this.session.user();
    if (!rol || !currentUser) return false;
    if (rol.rol_id && currentUser.roleId) {
      return rol.rol_id === currentUser.roleId;
    }
    const roleName = (rol.nombre || '').trim().toUpperCase();
    const currentRoleName = (currentUser.role || '').trim().toUpperCase();
    return !!roleName && !!currentRoleName && roleName === currentRoleName;
  }

  canEditRolePermissions(rol: BackendRol | null): boolean {
    return !!rol
      && !this.isSystemRole(rol.nombre)
      && !this.isOwnRole(rol)
      && this.permissionsService.hasPermission('Roles', 'editar');
  }

  private isCurrentSessionUser(targetUser: User | null, currentSessionUser: User | null): boolean {
    if (!targetUser || !currentSessionUser) return false;
    if (targetUser.id && currentSessionUser.id && targetUser.id === currentSessionUser.id) {
      return true;
    }
    const targetEmail = (targetUser.email || '').trim().toLowerCase();
    const currentEmail = (currentSessionUser.email || '').trim().toLowerCase();
    return !!targetEmail && !!currentEmail && targetEmail === currentEmail;
  }

  saveUser(): void {
    const targetUser = this.selectedUser();
    if (!targetUser) return;
    if (this.editForm.invalid) {
      this.editForm.markAllAsTouched();
      return;
    }

    const formVal = this.editForm.getRawValue();
    const isSelfEdit = this.isOwnUser(targetUser);
    // El backend prohíbe modificar el propio rol; conservamos siempre el rol actual al editar la propia cuenta.
    const rolId = isSelfEdit
      ? String(targetUser.roleId || formVal.rol_id || '').trim()
      : String(formVal.rol_id || '').trim();
    if (!rolId) {
      this.modalFormError.set('El rol seleccionado no tiene un identificador válido. Recarga la lista de roles e inténtalo nuevamente.');
      return;
    }

    this.modalFormError.set(null);
    this.isSaving.set(true);
    const updatedFields: Partial<User> = {
      email: formVal.email,
      firstName: formVal.nombres,
      lastName: formVal.apellidos,
      name: `${formVal.nombres} ${formVal.apellidos}`.trim(),
      roleId: rolId,
      role: '' // El backend resolverá el nombre del rol
    };

    const userId = targetUser.id;
    this.updateUserUseCase.execute(userId, updatedFields).subscribe({
      next: (savedUser) => {
        if (isSelfEdit) {
          const nextRoleId = (savedUser?.roleId || rolId).trim();
          const matchedRole = this.availableRoles().find(r => r.rol_id === nextRoleId);
          this.session.patchUser({
            id: savedUser?.id || userId,
            email: savedUser?.email || formVal.email,
            firstName: savedUser?.firstName ?? formVal.nombres,
            lastName: savedUser?.lastName ?? formVal.apellidos,
            name: savedUser?.name || `${formVal.nombres} ${formVal.apellidos}`.trim(),
            roleId: nextRoleId,
            ...(matchedRole ? { role: matchedRole.nombre.toUpperCase() } : {})
          });
          this.permissionsService.loadUserPermissions?.(nextRoleId).subscribe();
        }
        this.closeEditModal();
        this.isSaving.set(false);
        this.loadUsers();
      },
      error: (err) => {
        this.logger.error('Error updating user:', err);
        this.modalFormError.set(formatUserAccessError('update_user', err));
        this.isSaving.set(false);
      }
    });
  }

  // Password Operations
  openPasswordModal(user: User): void {
    this.modalFormError.set(null);
    this.showOldPassword.set(false);
    this.showNewPassword.set(false);
    this.showConfirmPassword.set(false);
    this.selectedUser.set(user);
    this.passwordForm.reset();
    this.showPasswordModal.set(true);
  }

  closePasswordModal(): void {
    this.modalFormError.set(null);
    this.showOldPassword.set(false);
    this.showNewPassword.set(false);
    this.showConfirmPassword.set(false);
    this.showPasswordModal.set(false);
    this.selectedUser.set(null);
  }

  changePassword(): void {
    if (this.passwordForm.invalid || !this.selectedUser()) return;

    this.modalFormError.set(null);
    this.isSaving.set(true);
    const formVal = this.passwordForm.value;
    const userId = this.selectedUser()!.id;

    this.updateUserPasswordUseCase.execute(userId, formVal.oldPassword, formVal.newPassword).subscribe({
      next: () => {
        this.closePasswordModal();
        this.isSaving.set(false);
      },
      error: (err) => {
        this.logger.error('Error changing password:', err);
        this.modalFormError.set(formatUserAccessError('change_password', err));
        this.isSaving.set(false);
      }
    });
  }

  // Delete User Operations
  openDeleteModal(user: User, event?: Event): void {
    if (event) {
      event.stopPropagation();
    }
    if (this.isOwnUser(user)) {
      this.actionError.set('No puedes eliminar tu propia cuenta activa.');
      return;
    }
    this.selectedUser.set(user);
    this.showDeleteModal.set(true);
  }

  closeDeleteModal(): void {
    this.showDeleteModal.set(false);
    this.selectedUser.set(null);
  }

  onUserCardMouseEnter(event: MouseEvent): void {
    const target = event.currentTarget as HTMLElement | null;
    if (!target) return;

    const headerBlock = target.classList.contains('user-header-block')
      ? target
      : target.querySelector('.user-header-block') as HTMLElement | null;
    if (!headerBlock) return;

    const nameEl = headerBlock.querySelector('.user-name-marquee-text') as HTMLElement | null;
    const emailEl = headerBlock.querySelector('.user-email-marquee-text') as HTMLElement | null;
    const avatarEl = headerBlock.querySelector('.avatar-initials-wrap') as HTMLElement | null;
    const deleteBtn = headerBlock.querySelector('.btn-card-delete') as HTMLElement | null;

    if (!nameEl && !emailEl) return;

    // Al hacer hover en la tarjeta, revelamos el botón eliminar y colapsamos el role badge
    headerBlock.classList.add('user-title-expand-space');

    const avatarWidth = avatarEl ? avatarEl.offsetWidth : 48;
    const deleteBtnWidth = deleteBtn ? 32 : 0;
    // Ancho útil disponible desde el avatar hasta el botón de eliminar (con gaps y padding)
    const availableFullWidth = headerBlock.clientWidth - avatarWidth - deleteBtnWidth - 24;

    let needsMarquee = false;
    const fadeOffset = 24;

    if (nameEl && nameEl.scrollWidth > availableFullWidth) {
      const shift = Math.ceil(nameEl.scrollWidth - availableFullWidth) + fadeOffset;
      nameEl.style.setProperty('--marquee-shift', `-${shift}px`);
      nameEl.classList.add('animate-marquee');
      needsMarquee = true;
    } else if (nameEl) {
      nameEl.style.removeProperty('--marquee-shift');
      nameEl.classList.remove('animate-marquee');
    }

    if (emailEl && emailEl.scrollWidth > availableFullWidth) {
      const shift = Math.ceil(emailEl.scrollWidth - availableFullWidth) + fadeOffset;
      emailEl.style.setProperty('--marquee-shift', `-${shift}px`);
      emailEl.classList.add('animate-marquee');
      needsMarquee = true;
    } else if (emailEl) {
      emailEl.style.removeProperty('--marquee-shift');
      emailEl.classList.remove('animate-marquee');
    }

    if (needsMarquee) {
      headerBlock.classList.add('user-title-needs-marquee');
    } else {
      headerBlock.classList.remove('user-title-needs-marquee');
    }
  }

  onUserCardMouseLeave(event: MouseEvent): void {
    const target = event.currentTarget as HTMLElement | null;
    if (!target) return;

    const headerBlock = target.classList.contains('user-header-block')
      ? target
      : target.querySelector('.user-header-block') as HTMLElement | null;
    if (headerBlock) {
      headerBlock.classList.remove('user-title-expand-space', 'user-title-needs-marquee');
      const nameEl = headerBlock.querySelector('.user-name-marquee-text') as HTMLElement | null;
      const emailEl = headerBlock.querySelector('.user-email-marquee-text') as HTMLElement | null;
      if (nameEl) {
        nameEl.style.removeProperty('--marquee-shift');
        nameEl.classList.remove('animate-marquee');
      }
      if (emailEl) {
        emailEl.style.removeProperty('--marquee-shift');
        emailEl.classList.remove('animate-marquee');
      }
    }
  }

  deleteUser(): void {
    const userToDelete = this.selectedUser();
    if (!userToDelete) return;
    if (this.isOwnUser(userToDelete)) {
      this.closeDeleteModal();
      this.actionError.set('No puedes eliminar tu propia cuenta activa.');
      return;
    }

    this.actionError.set(null);
    this.isSaving.set(true);
    this.deleteUserUseCase.execute(userToDelete.id).subscribe({
      next: () => {
        this.closeDeleteModal();
        this.isSaving.set(false);
        this.loadUsers();
      },
      error: (err) => {
        this.logger.error('Error deleting user:', err);
        this.closeDeleteModal();
        this.actionError.set(formatUserAccessError('delete_user', err));
        this.isSaving.set(false);
      }
    });
  }

  // Delete Role Operations
  openDeleteRoleModal(rol: BackendRol, event: Event): void {
    event.stopPropagation();
    if (this.isSystemRole(rol.nombre) || this.isOwnRole(rol)) {
      this.actionError.set('No puedes eliminar tu rol actual ni un rol del sistema.');
      return;
    }
    this.roleToDelete.set(rol);
    this.showDeleteRoleModal.set(true);
  }

  closeDeleteRoleModal(): void {
    this.showDeleteRoleModal.set(false);
    this.roleToDelete.set(null);
  }

  deleteRoleSubmit(): void {
    const rol = this.roleToDelete();
    if (!rol) return;
    if (this.isSystemRole(rol.nombre) || this.isOwnRole(rol)) {
      this.closeDeleteRoleModal();
      this.actionError.set('No puedes eliminar tu rol actual ni un rol del sistema.');
      return;
    }

    this.actionError.set(null);
    this.isDeletingRole.set(true);
    this.permissionsService.deleteRole(rol.rol_id).subscribe({
      next: () => {
        this.closeDeleteRoleModal();
        this.isDeletingRole.set(false);
        // Limpiar selección si el rol eliminado era el seleccionado para editar
        if (this.selectedRoleForEdit()?.rol_id === rol.rol_id) {
          this.clearRoleSelection();
        }
      },
      error: (err) => {
        this.logger.error('Error deleting role:', err);
        this.closeDeleteRoleModal();
        this.actionError.set(formatUserAccessError('delete_role', err));
        this.isDeletingRole.set(false);
      }
    });
  }

  // ============================================================
  // Gestión de permisos de roles (tab Roles)
  // ============================================================

  selectRoleForEdit(rol: BackendRol): void {
    this.selectedRoleForEdit.set(rol);
    
    const currentSet = new Set(rol.id_permisos);
    let disabledVirtuals: string[] = [];
    if (rol.descripcion && rol.descripcion.includes(' || disabled:')) {
      const parts = rol.descripcion.split(' || disabled:');
      if (parts[1]) {
        disabledVirtuals = parts[1].split(',').map(s => s.trim().toLowerCase());
      }
    }

    const allPerms = this.permissionsService.availablePermissions();
    disabledVirtuals.forEach(code => {
      const match = allPerms.find(p => p.codigo.toLowerCase() === code);
      if (match) {
        currentSet.delete(match.permiso_id);
      }
    });

    this.rolePermissionsEditing.set(currentSet);
  }

  isSystemRole(roleName: string): boolean {
    if (!roleName) return false;
    return ['ADMIN', 'SUPERVISOR', 'OPERADOR'].includes(roleName.trim().toUpperCase());
  }
 
  getActivePermissionsCount(rol: BackendRol): number {
    const rawPerms = rol.id_permisos;
    if (!rawPerms || rawPerms.length === 0) return 0;
 
    let disabledVirtuals: string[] = [];
    if (rol.descripcion && rol.descripcion.includes(' || disabled:')) {
      const parts = rol.descripcion.split(' || disabled:');
      if (parts[1]) {
        disabledVirtuals = parts[1].split(',').map(s => s.trim().toLowerCase());
      }
    }
 
    const allPerms = this.permissionsService.availablePermissions();
    let count = 0;
    rawPerms.forEach(pId => {
      const match = allPerms.find(p => p.permiso_id === pId);
      if (match && match.codigo) {
        if (!disabledVirtuals.includes(match.codigo.toLowerCase())) {
          count++;
        }
      }
    });
    return count;
  }

  clearRoleSelection(): void {
    this.selectedRoleForEdit.set(null);
    this.rolePermissionsEditing.set(new Set());
    this.expandedGroups.set(new Set());
  }

  isGroupExpanded(resource: string): boolean {
    return this.expandedGroups().has(resource);
  }

  toggleGroupExpansion(resource: string): void {
    this.expandedGroups.update(s => {
      const next = new Set(s);
      if (next.has(resource)) {
        next.delete(resource);
      } else {
        next.add(resource);
      }
      return next;
    });
  }

  isPermissionSelected(permisoId: string): boolean {
    return this.rolePermissionsEditing().has(permisoId);
  }

  isListsReadActive(): boolean {
    const listsReadPerm = this.permissionsService.availablePermissions().find(p => p.codigo === 'lists.read');
    return listsReadPerm ? this.rolePermissionsEditing().has(listsReadPerm.permiso_id) : false;
  }
 
  isCamerasReadActive(): boolean {
    const camerasReadPerm = this.permissionsService.availablePermissions().find(p => p.codigo === 'cameras.read');
    return camerasReadPerm ? this.rolePermissionsEditing().has(camerasReadPerm.permiso_id) : false;
  }

  togglePermissionForRole(permisoId: string, isReadPermission: boolean = false, resourcePrefix?: string): void {
    const rol = this.selectedRoleForEdit();
    if (!rol || this.isSystemRole(rol.nombre) || this.isOwnRole(rol)) return;

    // Calcular el nuevo conjunto de permisos
    const currentPermisos = new Set(this.rolePermissionsEditing());
    const isAdding = !currentPermisos.has(permisoId);

    if (isAdding) {
      currentPermisos.add(permisoId);
      // Si activamos el permiso de lectura, expandir automáticamente el grupo
      if (isReadPermission && resourcePrefix) {
        this.expandedGroups.update(s => {
          const next = new Set(s);
          next.add(resourcePrefix);
          return next;
        });
      }
    } else {
      currentPermisos.delete(permisoId);

      // Si se desactiva el permiso de consulta (read), se desactivan en cascada todos los demás
      if (isReadPermission && resourcePrefix) {
        const rawPermissions = this.permissionsService.availablePermissions();
        rawPermissions.forEach(p => {
          if (p.codigo.startsWith(resourcePrefix + '.')) {
            currentPermisos.delete(p.permiso_id);
          }
        });

        // Regla de negocio especial: si se desactiva listas.read, también se desactiva list_details en cascada
        if (resourcePrefix === 'lists') {
          rawPermissions.forEach(p => {
            if (p.codigo.startsWith('list_details.')) {
              currentPermisos.delete(p.permiso_id);
            }
          });
          // También colapsar list_details en la UI
          this.expandedGroups.update(s => {
            const next = new Set(s);
            next.delete('list_details');
            return next;
          });
        }
 
        // Regla de negocio especial: si se desactiva cameras.read, también se desactiva analytics en cascada
        if (resourcePrefix === 'cameras') {
          rawPermissions.forEach(p => {
            if (p.codigo.startsWith('analytics.')) {
              currentPermisos.delete(p.permiso_id);
            }
          });
          // También colapsar analytics en la UI
          this.expandedGroups.update(s => {
            const next = new Set(s);
            next.delete('analytics');
            return next;
          });
        }

        // Colapsar el panel en la UI
        this.expandedGroups.update(s => {
          const next = new Set(s);
          next.delete(resourcePrefix);
          return next;
        });
      }
    }
    // Actualizar el estado local de forma optimista
    this.rolePermissionsEditing.set(currentPermisos);

    // Obtener la descripción limpia (sin metadata de virtuals)
    let cleanDesc = rol.descripcion || '';
    if (cleanDesc.includes(' || disabled:')) {
      cleanDesc = cleanDesc.split(' || disabled:')[0];
    }

    const allPerms = this.permissionsService.availablePermissions();
    const usersReadPerm = allPerms.find(p => p.codigo.toLowerCase() === 'users.read');
    const rolesReadPerm = allPerms.find(p => p.codigo.toLowerCase() === 'roles.read');

    const disabledVirtuals: string[] = [];
    const physicalPermisos = new Set(currentPermisos);

    if (usersReadPerm) {
      if (!currentPermisos.has(usersReadPerm.permiso_id)) {
        disabledVirtuals.push('users.read');
      }
      physicalPermisos.add(usersReadPerm.permiso_id);
    }
    if (rolesReadPerm) {
      if (!currentPermisos.has(rolesReadPerm.permiso_id)) {
        disabledVirtuals.push('roles.read');
      }
      physicalPermisos.add(rolesReadPerm.permiso_id);
    }

    const finalDesc = disabledVirtuals.length > 0
      ? `${cleanDesc} || disabled:${disabledVirtuals.join(',')}`
      : cleanDesc;

    // Garantizar que files.read siempre se envíe como activo (no visible en la UI)
    const filesReadPerm = this.permissionsService.availablePermissions().find(p => p.codigo.toLowerCase() === 'files.read');
    if (filesReadPerm) {
      physicalPermisos.add(filesReadPerm.permiso_id);
    }

    const physicalPermisosList = Array.from(physicalPermisos);

    // Guardar en el backend inmediatamente en tiempo real
    this.permissionsService.updateRolePermissions(
      rol.rol_id,
      rol.nombre,
      finalDesc,
      physicalPermisosList
    ).subscribe({
      next: () => {
        this.isSavingRole.set(false);
      },
      error: (err) => {
        this.logger.error('Error updating role permission in real-time:', err);
        this.isSavingRole.set(false);
        this.actionError.set(formatUserAccessError('update_role_permissions', err));
        // Revertir el estado local en caso de error
        this.selectRoleForEdit(rol);
      }
    });
  }

  onHeaderClick(group: any): void {
    const rol = this.selectedRoleForEdit();
    if (!rol) return;
    if (group.resource === 'list_details' && !this.isListsReadActive()) return;
    if (group.resource === 'analytics' && !this.isCamerasReadActive()) return;
    this.toggleGroupExpansion(group.resource);
  }

  getResourceIcon(resource: string): string {
    const icons: Record<string, string> = {
      'dashboard': 'icon-dashboard',
      'users': 'icon-usuarios',
      'roles': 'icon-usuarios',
      'hosts': 'icon-nodos',
      'cameras': 'icon-camara',
      'analytics': 'icon-camara',
      'schedules': 'icon-horarios',
      'lists': 'icon-listas',
      'list_details': 'icon-listas',
      'system_parameters': 'icon-settings'
    };
    return icons[resource] || 'icon-usuarios';
  }

  getResourceColor(resource: string): string {
    const colors: Record<string, string> = {
      'dashboard': '#0ea5e9',
      'users': '#3b82f6',
      'roles': '#4f46e5',
      'hosts': '#10b981',
      'cameras': '#8b5cf6',
      'analytics': '#d946ef',
      'schedules': '#f59e0b',
      'lists': '#ec4899',
      'list_details': '#f43f5e',
      'system_parameters': '#6366f1'
    };
    return colors[resource] || '#64748b';
  }

  openCreateRoleModal(): void {
    this.modalFormError.set(null);
    this.createRoleForm.reset({
      nombre: '',
      descripcion: ''
    });
    this.showCreateRoleModal.set(true);
  }

  closeCreateRoleModal(): void {
    this.modalFormError.set(null);
    this.showCreateRoleModal.set(false);
  }

  createRoleSubmit(): void {
    if (this.createRoleForm.invalid) {
      this.createRoleForm.markAllAsTouched();
      return;
    }

    this.modalFormError.set(null);
    this.isSaving.set(true);
    const { nombre, descripcion } = this.createRoleForm.value;

    const ensurePerms$ =
      this.permissionsService.availablePermissions().length > 0
        ? of(undefined)
        : this.permissionsService.loadAllPermissions();

    ensurePerms$
      .pipe(
        switchMap(() => {
          const permissions: string[] = [];
          // Agregar físicamente los permisos requeridos para inicializar sin bloqueos 403
          const allPerms = this.permissionsService.availablePermissions();
          const usersReadPerm = allPerms.find(p => p.codigo.toLowerCase() === 'users.read');
          const rolesReadPerm = allPerms.find(p => p.codigo.toLowerCase() === 'roles.read');
          if (usersReadPerm) permissions.push(usersReadPerm.permiso_id);
          if (rolesReadPerm) permissions.push(rolesReadPerm.permiso_id);

          // Garantizar que files.read siempre se envíe como activo (no visible en la UI)
          const filesReadPerm = allPerms.find(p => p.codigo.toLowerCase() === 'files.read');
          if (filesReadPerm) permissions.push(filesReadPerm.permiso_id);

          return this.permissionsService.createRole(nombre, descripcion, permissions);
        })
      )
      .subscribe({
        next: () => {
          this.closeCreateRoleModal();
          this.isSaving.set(false);
        },
        error: (err) => {
          this.logger.error('Error creating role:', err);
          this.modalFormError.set(formatUserAccessError('create_role', err));
          this.isSaving.set(false);
        }
      });
  }

  // Helpers
  onSearchChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.searchQuery.set(input.value);
  }

  resetSearchAndFilter(): void {
    this.onResetFilters();
  }
}
