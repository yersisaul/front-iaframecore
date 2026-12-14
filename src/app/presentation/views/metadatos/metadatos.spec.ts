import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { vi, describe, it, expect, beforeEach } from 'vitest';

import { Metadatos } from './metadatos';
import { IStorageRepository } from '../../../core/domain/repositories/storage.repository';
import { IMetadataRepository } from '../../../core/domain/repositories/metadata.repository';
import { IListRepository } from '../../../core/domain/repositories/list.repository';
import { ICameraRepository } from '../../../core/domain/repositories/camera.repository';
import { ISceneRuleRepository } from '../../../core/domain/repositories/scene-rule.repository';
import { SceneRuleHttpRepository } from '../../../data/repositories/scene-rule-http.repository';
import { IAuthRepository } from '../../../core/domain/repositories/auth.repository';
import { MediaFileService } from '../../../core/services/media-file.service';

describe('Metadatos', () => {
  let component: Metadatos;
  let fixture: ComponentFixture<Metadatos>;

  const mockStorageRepository = {
    uploadImage: () => of({ url: 'http://test.url', embedding: [] })
  };

  const mockMetadataRepository = {
    getAvailableIndices: vi.fn(() => of([])),
    search: vi.fn(() => of({ records: [], total: 0, filterOptions: { camaras: [], tipoObjeto: [], edades: [], generos: [], reconocimientos: [], colores: [], posturas: [], confiabilidadStats: { min: 0, max: 1 } } })),
    searchByImage: vi.fn(() => of([])),
    getById: vi.fn(() => of(null))
  };

  const mockListRepository = {
    getLists: () => of([]),
    registerList: () => of({}),
    deleteList: () => of(),
    getListDetails: () => of([]),
    registerListDetail: () => of({}),
    deleteListDetail: () => of(),
    updateList: () => of({})
  };

  const mockCameraRepository = {
    getByHost: () => of([]),
    getAll: () => of([]),
    create: () => of({}),
    update: () => of({}),
    updateStatus: () => of({}),
    delete: () => of(undefined)
  };

  beforeEach(async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [Metadatos],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: IStorageRepository, useValue: mockStorageRepository },
        { provide: IMetadataRepository, useValue: mockMetadataRepository },
        { provide: IListRepository, useValue: mockListRepository },
        { provide: ICameraRepository, useValue: mockCameraRepository },
        { provide: ISceneRuleRepository, useClass: SceneRuleHttpRepository },
        { provide: IAuthRepository, useValue: { login: () => of() } },
        { provide: MediaFileService, useValue: { getFileUrl: (name: string) => of(name ? `https://minio.local/${name}` : '') } }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Metadatos);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should compute limitOptions and adjust pageSize on layout changes', () => {
    component.columns.set(5);

    // base = 5. limitOptions should be: [50, 100, 150]
    expect(component.limitOptions()).toEqual([50, 100, 150]);

    const spySetPageSize = vi.spyOn((component as any).metadataService, 'setPageSize');

    // Trigger adjustment. We call it with a width that fits 4 columns (base cols = 4)
    // 4 * (335 + 24) - 24 = 1412px
    component['adjustColumnsAndLimit'](1412);

    expect(component.columns()).toBe(4);
    expect(spySetPageSize).toHaveBeenCalledWith(40);
  });

  it('should correctly evaluate canAddToList for faces and vehicles based on embedding and recognition', () => {
    // Simular permisos de creación de detalles de listas
    vi.spyOn(component.permissionsService, 'hasPermission').mockReturnValue(true);

    // 1. Rostros con embedding
    component.activeIndex.set('rostros');
    expect(component.canAddToList({ embedding: [0.12, 0.34] })).toBe(true);

    // 2. Rostros sin embedding
    expect(component.canAddToList({ embedding: [] })).toBe(false);
    expect(component.canAddToList({ embedding: null })).toBe(false);
    expect(component.canAddToList({})).toBe(false);

    // 3. Vehículos con reconocimiento (placa)
    component.activeIndex.set('vehiculos');
    expect(component.canAddToList({ reconocimiento: 'ABC-123' })).toBe(true);
    expect(component.canAddToList({ reconocimiento: '' })).toBe(false);
    expect(component.canAddToList({})).toBe(false);
  });

  it('should evaluate canOpenInNx as false when not running inside Nx Witness', () => {
    (component as any).nxWitnessService.isInNxBrowser.set(false);
    expect(component.canOpenInNx({ camaraIdNx: 'cam-1', timestampReal: 1729353012000 })).toBe(false);
  });

  it('should evaluate canOpenInNx as true only when in Nx browser and has camaraIdNx and timestampReal', () => {
    // Simular que estamos en Nx Witness
    (component as any).nxWitnessService.isInNxBrowser.set(true);

    // Con datos completos
    expect(component.canOpenInNx({ camaraIdNx: 'cam-1', timestampReal: 1729353012000 })).toBe(true);

    // Sin timestampReal ni timestamp -> false
    expect(component.canOpenInNx({ camaraIdNx: 'cam-1', timestampReal: undefined, timestamp: undefined })).toBe(false);

    // Sin timestampReal (aunque tenga Date timestamp, NO hay fallback) -> false
    expect(component.canOpenInNx({ camaraIdNx: 'cam-1', timestampReal: undefined, timestamp: new Date(1729353012000) })).toBe(false);

    // Sin camaraIdNx ni cámara en sistema
    expect(component.canOpenInNx({ camaraIdNx: '', timestampReal: 1729353012000 })).toBe(false);
    expect(component.canOpenInNx({ camara_id: 'no-nx-cam', timestampReal: 1729353012000 })).toBe(false);
  });

  it('should call openCamera on nxWitnessService when openInNx is invoked', async () => {
    const openCameraSpy = vi.spyOn((component as any).nxWitnessService, 'openCamera').mockResolvedValue({ ok: true });
    const record = {
      id: 'rec-1',
      camara: 'Entrada',
      camaraIdNx: 'nx-cam-uuid',
      timestampReal: 1729353012000
    };

    await component.openInNx(record);

    expect(openCameraSpy).toHaveBeenCalledWith('nx-cam-uuid', 'Entrada', 1729353012000);
  });

  it('should render En espera / En vivo compact switch at the end of filters-row without badge and sync with buffer banner', () => {
    const metadataService = (component as any).metadataService;
    fixture.detectChanges();

    const toggleBtn = fixture.nativeElement.querySelector('.filters-row #btn-toggle-live-metadata') as HTMLButtonElement | null;
    expect(toggleBtn).toBeTruthy();
    expect(component.isLivePaused()).toBe(true);
    expect(toggleBtn!.getAttribute('role')).toBe('switch');
    expect(toggleBtn!.getAttribute('aria-checked')).toBe('false');
    expect(toggleBtn!.classList.contains('is-live')).toBe(false);
    expect(toggleBtn!.textContent).toContain('En espera');
    expect(toggleBtn!.querySelector('.live-switch-thumb-icon.icon-pause-simple')).toBeTruthy();
    expect(toggleBtn!.querySelector('.live-switch-badge')).toBeNull();

    // Simular llegada de un metadato en espera mientras el switch está en "En espera"
    metadataService.addNewRecord({
      id: 'meta-buf-1',
      camara: 'Cam 1',
      timestamp: '2026-11-12T12:00:00Z',
      confiabilidad: 0.9,
      colores: []
    });
    fixture.detectChanges();

    // No debe renderizar live-switch-badge en el switch; el conteo vive en el banner inferior
    expect(toggleBtn!.querySelector('.live-switch-badge')).toBeNull();
    const bannerBtn = Array.from(fixture.nativeElement.querySelectorAll('button'))
      .find((b: any) => b.textContent?.includes('Ver nuevos metadatos')) as HTMLButtonElement | undefined;
    expect(bannerBtn).toBeTruthy();

    // Pulsar "Ver nuevos metadatos" debe traer el buffer y cambiar el switch a "En vivo"
    bannerBtn!.click();
    fixture.detectChanges();

    expect(component.isLivePaused()).toBe(false);
    expect(component.bufferedEvents().length).toBe(0);
    expect(toggleBtn!.getAttribute('aria-checked')).toBe('true');
    expect(toggleBtn!.classList.contains('is-live')).toBe(true);
    expect(toggleBtn!.textContent).toContain('En vivo');
    expect(toggleBtn!.querySelector('.live-switch-thumb-icon.icon-play-simple')).toBeTruthy();

    // Pulsar el switch vuelve a "En espera"
    toggleBtn!.click();
    fixture.detectChanges();

    expect(component.isLivePaused()).toBe(true);
    expect(toggleBtn!.getAttribute('aria-checked')).toBe('false');
    expect(toggleBtn!.classList.contains('is-live')).toBe(false);
    expect(toggleBtn!.textContent).toContain('En espera');
    expect(toggleBtn!.querySelector('.live-switch-thumb-icon.icon-pause-simple')).toBeTruthy();
  });

  it('should navigate back to page 1 and flush buffer when clicking live switch from page > 1', () => {
    const metadataService = (component as any).metadataService;
    fixture.detectChanges();

    metadataService.currentPage.set(2);
    metadataService.addNewRecord({
      id: 'meta-p2-buf',
      camara: 'Cam 1',
      timestamp: '2026-11-12T12:10:00Z',
      confiabilidad: 0.92,
      colores: []
    });
    fixture.detectChanges();

    const toggleBtn = fixture.nativeElement.querySelector('#btn-toggle-live-metadata') as HTMLButtonElement;
    expect(component.currentPage()).toBe(2);
    expect(component.bufferedEvents().length).toBe(1);

    toggleBtn.click();
    fixture.detectChanges();

    expect(component.isLivePaused()).toBe(false);
    expect(component.currentPage()).toBe(1);
    expect(component.bufferedEvents().length).toBe(0);
    expect(toggleBtn.getAttribute('aria-checked')).toBe('true');
    expect(toggleBtn.textContent).toContain('En vivo');
  });

  it('should display vehicle crop by default and allow switching to plate crop in card and lightbox when img_plate_crop_minio_object_name exists', () => {
    vi.spyOn(component.permissionsService, 'hasPermission').mockReturnValue(true);
    const metadataService = (component as any).metadataService;
    metadataService.activeIndex.set('vehiculos');
    metadataService.records.set([
      {
        id: 'veh-with-plate',
        camara: 'Cam Acceso',
        timestamp: new Date('2026-11-17T12:00:00Z'),
        confiabilidad: 0.94,
        imgMinioObjectName: 'vehicles/veh-with-plate.jpg',
        imgPlateCropMinioObjectName: 'plates/plate-with-plate.jpg',
        urlImg: 'vehicles/veh-with-plate.jpg',
        tipoObjeto: 'automovil',
        reconocimiento: 'XYZ987',
        colores: []
      },
      {
        id: 'veh-legacy',
        camara: 'Cam Salida',
        timestamp: new Date('2026-11-17T12:01:00Z'),
        confiabilidad: 0.88,
        imgMinioObjectName: 'vehicles/veh-legacy.jpg',
        imgPlateCropMinioObjectName: '',
        urlImg: 'vehicles/veh-legacy.jpg',
        tipoObjeto: 'camioneta',
        reconocimiento: 'LMN456',
        colores: []
      }
    ]);
    fixture.detectChanges();

    const cards = fixture.nativeElement.querySelectorAll('.metadata-card') as NodeListOf<HTMLElement>;
    expect(cards.length).toBe(2);

    // Tarjeta 1 (con crop de placa): por defecto muestra img_minio_object_name (Vehículo) y switcher sigue hover is-hovered
    const firstCardImgWrapper = cards[0].querySelector('.card-img-wrapper') as HTMLElement;
    expect(firstCardImgWrapper.getAttribute('data-minio-object')).toBe('vehicles/veh-with-plate.jpg');
    expect(cards[0].querySelector('.index-badge-overlay')).toBeNull();
    expect(cards[0].classList.contains('is-hovered')).toBe(false);
    cards[0].dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(cards[0].classList.contains('is-hovered')).toBe(true);
    const switcherButtons = cards[0].querySelectorAll('.vehicle-crop-switcher .vehicle-crop-btn') as NodeListOf<HTMLButtonElement>;
    expect(switcherButtons.length).toBe(2);
    expect(switcherButtons[0].classList.contains('active')).toBe(true);
    expect(switcherButtons[1].classList.contains('active')).toBe(false);

    // Tarjeta 2 (sin crop de placa): no muestra switcher
    expect(cards[1].querySelector('.vehicle-crop-switcher')).toBeNull();
    expect(cards[1].querySelector('.card-img-wrapper')?.getAttribute('data-minio-object')).toBe('vehicles/veh-legacy.jpg');

    // Simular estado de error previo en la imagen del vehículo y validar que al cambiar a Placa se limpia
    const cardImgBeforeSwitch = firstCardImgWrapper.querySelector('img') as HTMLImageElement;
    cardImgBeforeSwitch.style.display = 'none';
    cardImgBeforeSwitch.setAttribute('data-retry-count', '2');

    // Cambiar tarjeta 1 a "Placa" no debe abrir el Lightbox y debe limpiar estado de error
    switcherButtons[1].click();
    fixture.detectChanges();
    expect(component.previewImageRecord()).toBeNull();
    expect(firstCardImgWrapper.getAttribute('data-minio-object')).toBe('plates/plate-with-plate.jpg');
    expect(switcherButtons[1].classList.contains('active')).toBe(true);
    expect(cardImgBeforeSwitch.style.display).toBe('');
    expect(cardImgBeforeSwitch.getAttribute('data-retry-count')).toBeNull();

    // No debe existir el botón Extender en la barra inferior; debe existir el indicador SVG de extensión en card-img-wrapper
    expect(cards[0].querySelector('#btn-fullscreen-veh-with-plate')).toBeNull();
    expect(firstCardImgWrapper.classList.contains('is-clickable')).toBe(true);
    expect(firstCardImgWrapper.querySelector('.card-expand-indicator .icon-fullscreen')).toBeTruthy();

    // Hover sobre el área de imagen activa is-expand-hovered; entrar al toggle o botón interno lo oculta y salir hacia la imagen lo restaura
    firstCardImgWrapper.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(firstCardImgWrapper.classList.contains('is-expand-hovered')).toBe(true);

    const switcher = cards[0].querySelector('.vehicle-crop-switcher') as HTMLElement;
    switcher.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(firstCardImgWrapper.classList.contains('is-expand-hovered')).toBe(false);

    switcher.dispatchEvent(new MouseEvent('mouseleave', { relatedTarget: firstCardImgWrapper }));
    fixture.detectChanges();
    expect(firstCardImgWrapper.classList.contains('is-expand-hovered')).toBe(true);

    // También debe ocultarse al entrar a un botón de .ed-img-overlay
    const watchlistBtn = cards[0].querySelector('.ed-img-overlay .btn-watchlist') as HTMLElement;
    expect(watchlistBtn).toBeTruthy();
    watchlistBtn.dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(firstCardImgWrapper.classList.contains('is-expand-hovered')).toBe(false);

    watchlistBtn.dispatchEvent(new MouseEvent('mouseleave', { relatedTarget: firstCardImgWrapper }));
    fixture.detectChanges();
    expect(firstCardImgWrapper.classList.contains('is-expand-hovered')).toBe(true);

    // Pulsar cualquier parte del card superior (card-img-wrapper) abre el Lightbox mostrando únicamente la imagen del vehículo
    firstCardImgWrapper.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.meta-lightbox-dual')).toBeNull();
    expect(fixture.nativeElement.querySelector('.meta-lightbox-switcher')).toBeNull();
    const lightboxImg = fixture.nativeElement.querySelector('.meta-lightbox-img') as HTMLImageElement;
    expect(lightboxImg).toBeTruthy();
    expect(lightboxImg.getAttribute('src')).toBe('https://minio.local/vehicles/veh-with-plate.jpg');
  });

  it('should display timestampReal on metadata cards and fallback to timestamp when timestampReal is missing', () => {
    const metadataService = (component as any).metadataService;
    const baseTimestamp = new Date('2026-10-01T10:00:00Z');
    const realMs = Date.parse('2026-11-17T14:30:15Z');

    metadataService.activeIndex.set('personas');
    metadataService.records.set([
      {
        id: 'meta-ts-real',
        camara: 'Cam 1',
        timestamp: baseTimestamp,
        timestampReal: realMs,
        confiabilidad: 0.9,
        colores: []
      },
      {
        id: 'meta-ts-fallback',
        camara: 'Cam 2',
        timestamp: baseTimestamp,
        confiabilidad: 0.85,
        colores: []
      }
    ]);
    fixture.detectChanges();

    const rows = fixture.nativeElement.querySelectorAll('.metadata-card .timestamp-row') as NodeListOf<HTMLElement>;
    expect(rows.length).toBe(2);
    expect(rows[0].textContent?.trim()).toBe(component.formatDate(realMs));
    expect(rows[0].textContent?.trim()).not.toBe(component.formatDate(baseTimestamp));
    expect(rows[1].textContent?.trim()).toBe(component.formatDate(baseTimestamp));
  });

  it('should reset all other filters when selecting an image or clicking Similares', async () => {
    const metadataService = (component as any).metadataService;
    metadataService.activeIndex.set('rostros');
    metadataService.filters.set({
      ...component['getInitialFilters'](),
      camaras: ['Cam 1'],
      edad: ['adulto'],
      genero: ['masculino'],
      colores: ['Claro'],
      search: 'busqueda previa',
      coincidenciaFiltro: 'coincidencia'
    });
    component.activeDatePreset.set('24h');
    component.searchControl.setValue('busqueda previa', { emitEvent: false });

    const createObjUrlSpy = typeof URL.createObjectURL === 'function'
      ? vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:uploaded-face')
      : null;

    const file = new File(['face'], 'rostro.jpg', { type: 'image/jpeg' });
    const fakeInput = document.createElement('input');
    Object.defineProperty(fakeInput, 'files', { value: [file] });

    component.onImageSelected({ target: fakeInput } as unknown as Event);

    expect(component.activeDatePreset()).toBeNull();
    expect(component.searchControl.value).toBe('');
    expect(metadataService.filters()).toEqual({
      ...component['getInitialFilters'](),
      imageFile: file,
      imageSearchUrl: 'blob:uploaded-face'
    });
    expect(component.tempFilters()).toEqual({
      ...component['getInitialFilters'](),
      imageFile: file,
      imageSearchUrl: 'blob:uploaded-face'
    });

    createObjUrlSpy?.mockRestore();

    // Aplicar otros filtros encima de la muestra actual y luego filtrar por "Similares" desde una tarjeta
    metadataService.filters.update((f: any) => ({
      ...f,
      camaras: ['Cam 2'],
      genero: ['femenino'],
      search: 'encima'
    }));
    component.activeDatePreset.set('today');
    component.searchControl.setValue('encima', { emitEvent: false });

    // Tarjeta proveniente de searchByImage (sin embedding, pero con id real de OpenSearch)
    mockMetadataRepository.getById.mockReturnValue(of({
      id: 'face-os-99',
      camara: 'Cam 2',
      timestamp: new Date('2026-11-30T11:00:00Z'),
      confiabilidad: 0.91,
      imgMinioObjectName: 'faces/face-os-99.jpg',
      urlImg: 'faces/face-os-99.jpg',
      colores: [],
      embedding: [0.55, 0.66]
    } as any));

    component.filtrarPorCoincidencia({
      id: 'face-os-99',
      camara: 'Cam 2',
      imgMinioObjectName: 'faces/face-os-99.jpg',
      urlImg: 'faces/face-os-99.jpg'
    });
    await fixture.whenStable();

    expect(mockMetadataRepository.getById).toHaveBeenCalledWith('rostros', 'face-os-99');
    expect(component.activeDatePreset()).toBeNull();
    expect(component.searchControl.value).toBe('');
    expect(metadataService.filters()).toEqual({
      ...component['getInitialFilters'](),
      imageEmbedding: [0.55, 0.66],
      imageSearchUrl: 'faces/face-os-99.jpg',
      imageFile: null
    });
  });

  it('should keep Similares and Añadir a lista buttons and hide empty color badges on image-search face cards', () => {
    vi.spyOn(component.permissionsService, 'hasPermission').mockReturnValue(true);
    const metadataService = (component as any).metadataService;
    metadataService.activeIndex.set('rostros');
    metadataService.records.set([
      {
        id: 'face-search-no-color',
        camara: 'Cam Entrada',
        timestamp: new Date('2026-11-30T12:00:00Z'),
        confiabilidad: 0.89,
        imgMinioObjectName: 'faces/face-1.jpg',
        urlImg: 'faces/face-1.jpg',
        edad: '',
        genero: '',
        reconocimiento: '',
        colores: [{ colorText: '', r: 0, g: 0, b: 0, porcentaje: 0 }]
      },
      {
        id: 'face-search-with-color',
        camara: 'Cam Hall',
        timestamp: new Date('2026-11-30T12:01:00Z'),
        confiabilidad: 0.93,
        imgMinioObjectName: 'faces/face-2.jpg',
        urlImg: 'faces/face-2.jpg',
        edad: 'adulto',
        genero: 'femenino',
        reconocimiento: 'Ana',
        colores: [{ colorText: 'Claro', r: 220, g: 200, b: 180, porcentaje: 0.8 }]
      }
    ]);
    fixture.detectChanges();

    const cards = fixture.nativeElement.querySelectorAll('.metadata-card') as NodeListOf<HTMLElement>;
    expect(cards.length).toBe(2);

    // Ambas tarjetas conservan los botones "Similares" y "Añadir a lista" aunque no traigan embedding todavía
    expect(cards[0].querySelector('.btn-coincidence')).toBeTruthy();
    expect(cards[0].querySelector('.btn-watchlist')).toBeTruthy();
    expect(cards[1].querySelector('.btn-coincidence')).toBeTruthy();
    expect(cards[1].querySelector('.btn-watchlist')).toBeTruthy();

    // Tarjeta 1 sin colores válidos ni otros badges: no muestra píldoras ni barra vacía de badges
    expect(cards[0].querySelectorAll('.color-pill-v2').length).toBe(0);
    expect(cards[0].querySelector('.card-body .d-flex.flex-wrap')).toBeNull();

    // Tarjeta 2 con color válido: muestra su badge de color
    const colorPillsCard2 = cards[1].querySelectorAll('.color-pill-v2');
    expect(colorPillsCard2.length).toBe(1);
    expect(colorPillsCard2[0].textContent?.trim()).toBe('Claro');
  });

  it('debe preservar el cursor al tipear en medio y borrar correctamente con Supr (Delete) y Backspace alrededor del guion en el filtro de placa', () => {
    vi.useFakeTimers();
    try {
      const metadataService = (component as any).metadataService;
      const updateFiltersSpy = vi.spyOn(metadataService, 'updateFilters');
      metadataService.activeIndex.set('vehiculos');
      component.activeDropdown.set('placa');
      fixture.detectChanges();

      const input = fixture.nativeElement.querySelector('.dropdown-placa input') as HTMLInputElement | null;
      expect(input).not.toBeNull();
      const plateInput = input!;
      plateInput.focus();

      // 1. Tipeo en medio (A|BC-12 + X -> AXB-C12, cursor en 2)
      plateInput.value = 'AxBC-12';
      plateInput.setSelectionRange(2, 2);
      plateInput.dispatchEvent(new Event('input'));
      expect(plateInput.value).toBe('AXB-C12');
      expect(plateInput.selectionStart).toBe(2);
      expect(component.tempFilters().reconocimiento).toEqual(['AXB-C12']);

      // 2. Supr (Delete) justo delante del guion ('-') debe borrar el carácter siguiente ('C'), no quedarse atascado
      plateInput.value = 'ABC-123';
      plateInput.setSelectionRange(3, 3);
      plateInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', cancelable: true }));
      expect(plateInput.value).toBe('ABC-23');
      expect(plateInput.selectionStart).toBe(3);

      // Otra pulsación de Delete en 3 borra '2' y luego '3', quitando el guion al quedar <= 3 chars
      plateInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', cancelable: true }));
      expect(plateInput.value).toBe('ABC-3');
      expect(plateInput.selectionStart).toBe(3);
      plateInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', cancelable: true }));
      expect(plateInput.value).toBe('ABC');
      expect(plateInput.selectionStart).toBe(3);

      // 3. Supr (Delete) en medio (A|BC-123 -> AC1-23) debe mantener cursor en 1
      plateInput.value = 'AC-123';
      plateInput.setSelectionRange(1, 1);
      plateInput.dispatchEvent(new Event('input'));
      expect(plateInput.value).toBe('AC1-23');
      expect(plateInput.selectionStart).toBe(1);

      // 4. Backspace justo después del guion ('ABC-|123') debe borrar 'C' y reacomodar cursor en 2
      plateInput.value = 'ABC-123';
      plateInput.setSelectionRange(4, 4);
      plateInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', cancelable: true }));
      expect(plateInput.value).toBe('AB1-23');
      expect(plateInput.selectionStart).toBe(2);

      // 5. Debounce despacha una sola actualización con el último valor
      expect(updateFiltersSpy).not.toHaveBeenCalled();
      vi.advanceTimersByTime(260);
      expect(updateFiltersSpy).toHaveBeenCalledTimes(1);
      expect(updateFiltersSpy).toHaveBeenCalledWith({ reconocimiento: ['AB1-23'] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('should show image upload button for rostros, personas, and vehiculos, and hide it for otros', () => {
    const metadataService = (component as any).metadataService;

    for (const index of ['rostros', 'personas', 'vehiculos'] as const) {
      metadataService.activeIndex.set(index);
      fixture.detectChanges();
      expect(component.supportsImageSearch()).toBe(true);
      expect(fixture.nativeElement.querySelector('.image-search-btn')).not.toBeNull();
    }

    metadataService.activeIndex.set('otros');
    fixture.detectChanges();
    expect(component.supportsImageSearch()).toBe(false);
    expect(fixture.nativeElement.querySelector('.image-search-btn')).toBeNull();
  });

  it('should trigger searchByImage for personas and vehiculos when an image is selected', () => {
    const metadataService = (component as any).metadataService;
    const createObjUrlSpy = typeof URL.createObjectURL === 'function'
      ? vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:uploaded-img')
      : null;

    try {
      for (const index of ['personas', 'vehiculos'] as const) {
        mockMetadataRepository.searchByImage.mockClear();
        metadataService.activeIndex.set(index);

        const file = new File(['img'], `${index}.jpg`, { type: 'image/jpeg' });
        const fakeInput = document.createElement('input');
        Object.defineProperty(fakeInput, 'files', { value: [file] });

        component.onImageSelected({ target: fakeInput } as unknown as Event);

        expect(mockMetadataRepository.searchByImage).toHaveBeenCalledWith(index, file, 100);
        expect(metadataService.filters().imageFile).toBe(file);
        expect(component.tempFilters().imageFile).toBe(file);
      }
    } finally {
      createObjUrlSpy?.mockRestore();
    }
  });

  it('should allow canSearchSimilar and resolve embedding via getById for personas and vehiculos, and reject synthetic IDs', async () => {
    const metadataService = (component as any).metadataService;

    for (const index of ['personas', 'vehiculos'] as const) {
      mockMetadataRepository.getById.mockClear();
      metadataService.activeIndex.set(index);

      expect(component.canSearchSimilar({ id: `img-search-${index}-0-123` })).toBe(false);
      expect(component.canSearchSimilar({ id: `${index}-real-1` })).toBe(true);

      mockMetadataRepository.getById.mockReturnValue(of({
        id: `${index}-real-1`,
        camara: 'Cam 1',
        timestamp: new Date('2026-12-01T10:00:00Z'),
        confiabilidad: 0.9,
        imgMinioObjectName: `${index}/1.jpg`,
        urlImg: `${index}/1.jpg`,
        colores: [],
        embedding: [0.11, 0.22]
      } as any));

      component.filtrarPorCoincidencia({
        id: `${index}-real-1`,
        camara: 'Cam 1',
        imgMinioObjectName: `${index}/1.jpg`,
        urlImg: `${index}/1.jpg`
      });
      await fixture.whenStable();

      expect(mockMetadataRepository.getById).toHaveBeenCalledWith(index, `${index}-real-1`);
      expect(metadataService.filters().imageEmbedding).toEqual([0.11, 0.22]);
      expect(metadataService.filters().imageSearchUrl).toBe(`${index}/1.jpg`);
      expect(metadataService.filters().imageFile).toBeNull();
    }
  });
});


