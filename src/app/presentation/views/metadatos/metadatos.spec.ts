import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { vi, describe, it, expect, beforeEach } from 'vitest';

import { Metadatos } from './metadatos';
import { IStorageRepository } from '../../../core/domain/repositories/storage.repository';
import { IMetadataRepository } from '../../../core/domain/repositories/metadata.repository';
import { provideMetadataPorts } from '../../../data/repositories/opensearch.repository';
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
    search: vi.fn(() => of({ records: [], total: 0, totalIsLowerBound: false, nextCursor: null })),
    skipCursor: vi.fn(() => of(null)),
    getFilterOptions: vi.fn(() => of({ camaras: [], tipoObjeto: [], edades: [], generos: [], reconocimientos: [], colores: [], posturas: [], confiabilidadStats: { min: 0, max: 1 } })),
    getOldestTimestamp: vi.fn(() => of(null)),
    searchByImage: vi.fn(() => of([])),
    findEmbedding: vi.fn(() => of([0.1, 0.9])),
    searchByEmbedding: vi.fn(() => of([])),
    getById: vi.fn(() => of(null))
  };

  const mockMediaFileService = {
    getFileUrl: (name: string) => of(name ? `https://minio.local/${name}` : '')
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
        ...provideMetadataPorts(),
        { provide: IListRepository, useValue: mockListRepository },
        { provide: ICameraRepository, useValue: mockCameraRepository },
        { provide: ISceneRuleRepository, useClass: SceneRuleHttpRepository },
        { provide: IAuthRepository, useValue: { login: () => of() } },
        { provide: MediaFileService, useValue: mockMediaFileService }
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

    // "Similares" desde una tarjeta: compara el vector guardado del registro directo en OpenSearch
    mockMetadataRepository.searchByImage.mockClear();
    mockMetadataRepository.searchByEmbedding.mockClear();

    component.filtrarPorCoincidencia({
      id: 'face-os-99',
      camara: 'Cam 2',
      imgMinioObjectName: 'faces/face-os-99.jpg',
      urlImg: 'faces/face-os-99.jpg'
    });
    await fixture.whenStable();

    expect(mockMetadataRepository.findEmbedding).toHaveBeenCalledWith('rostros', 'face-os-99');
    expect(mockMetadataRepository.searchByEmbedding).toHaveBeenCalledWith('rostros', [0.1, 0.9], 100);
    expect(mockMetadataRepository.searchByImage).not.toHaveBeenCalled();
    expect(component.activeDatePreset()).toBeNull();
    expect(component.searchControl.value).toBe('');
    expect(metadataService.filters()).toEqual({
      ...component['getInitialFilters'](),
      similarToRecordId: 'face-os-99',
      imageSearchUrl: 'faces/face-os-99.jpg'
    });
  });

  it.each(['rostros', 'personas', 'vehiculos'])('should show the similarity on image-search cards and the detection confidence otherwise (%s)', index => {
    const metadataService = (component as any).metadataService;
    const base = { camara: 'Cam', timestamp: new Date('2026-12-30T12:00:00Z'), confiabilidad: 0.91, colores: [], posturas: [] };
    metadataService.activeIndex.set(index);
    metadataService.records.set([{ ...base, id: 'similar', confidence: 0.82 }, { ...base, id: 'identical', confidence: 1 }, { ...base, id: 'listed' }]);
    fixture.detectChanges();

    const badges = [...fixture.nativeElement.querySelectorAll('.reliability-badge-overlay')] as HTMLElement[];
    expect(badges.map(b => b.title)).toEqual(['Similitud: 82%', 'Similitud: 100%', 'Confiabilidad: 91%']);
    expect(badges.map(b => b.textContent?.trim())).toEqual(['82%', '100%', '91%']);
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

  it('debe renderizar el input de placa directamente en la píldora, formatear placas de Perú en tiempo real y preservar el cursor al editar o borrar', () => {
    vi.useFakeTimers();
    try {
      const metadataService = (component as any).metadataService;
      const updateFiltersSpy = vi.spyOn(metadataService, 'updateFilters');
      metadataService.activeIndex.set('vehiculos');
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('.dropdown-placa')).toBeNull();
      const pill = fixture.nativeElement.querySelector('.plate-filter-pill') as HTMLElement | null;
      const input = fixture.nativeElement.querySelector('.plate-filter-pill input.plate-filter-input') as HTMLInputElement | null;
      expect(pill).not.toBeNull();
      expect(input).not.toBeNull();
      const plateInput = input!;
      plateInput.focus();

      // 0. Reglas de formato de Perú: <=2 sin guion, luego XXX-XXX(X); las motos, 1234-5A
      const typeVal = (val: string, caret = val.length) => {
        plateInput.value = val;
        plateInput.setSelectionRange(caret, caret);
        plateInput.dispatchEvent(new Event('input'));
      };

      typeVal('ab');
      expect(plateInput.value).toBe('AB');
      expect(component.isPlateValid()).toBe(false);

      typeVal('abc');
      expect(plateInput.value).toBe('ABC-');
      expect(plateInput.selectionStart).toBe(4);

      typeVal('ab1');
      expect(plateInput.value).toBe('AB1-');

      typeVal('c60667');
      expect(plateInput.value).toBe('C60-667');
      expect(component.isPlateValid()).toBe(true);

      typeVal('ab12345 xyz');
      expect(plateInput.value).toBe('AB1-2345');
      expect(plateInput.selectionStart).toBe(8);
      expect(component.isPlateValid()).toBe(true);

      // 1. Tipeo en medio (A|BC-12 + X -> AXB-C12, cursor en 2)
      typeVal('AxBC-12', 2);
      expect(plateInput.value).toBe('AXB-C12');
      expect(plateInput.selectionStart).toBe(2);
      expect(component.tempFilters().reconocimiento).toEqual(['AXB-C12']);
      expect(component.isPlateValid()).toBe(false);

      // Moto: el guion va después del 4.º número
      typeVal('12345a');
      expect(plateInput.value).toBe('1234-5A');
      expect(component.isPlateValid()).toBe(true);

      // 2. Supr (Delete) justo delante del guion ('-') debe borrar el carácter siguiente, no quedarse atascado
      plateInput.value = 'ABC-123';
      plateInput.setSelectionRange(3, 3);
      plateInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', cancelable: true }));
      expect(plateInput.value).toBe('ABC-23');
      expect(plateInput.selectionStart).toBe(3);

      plateInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', cancelable: true }));
      expect(plateInput.value).toBe('ABC-3');
      expect(plateInput.selectionStart).toBe(3);
      plateInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', cancelable: true }));
      expect(plateInput.value).toBe('ABC-');
      expect(plateInput.selectionStart).toBe(3);

      // 3. Backspace al final de 'ABC-|' borra 'C' sin quedarse bloqueado en el guion
      plateInput.setSelectionRange(4, 4);
      plateInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', cancelable: true }));
      expect(plateInput.value).toBe('AB');
      expect(plateInput.selectionStart).toBe(2);

      // 4. Edición en medio (A|CD-12 -> ACD-12, cursor en 1)
      typeVal('ACD-12', 1);
      expect(plateInput.value).toBe('ACD-12');
      expect(plateInput.selectionStart).toBe(1);

      // 5. Backspace justo después del guion ('ABC-|123' -> 'AB1-23', cursor en 2)
      plateInput.value = 'ABC-123';
      plateInput.setSelectionRange(4, 4);
      plateInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', cancelable: true }));
      expect(plateInput.value).toBe('AB1-23');
      expect(plateInput.selectionStart).toBe(2);

      // 6. Debounce despacha una sola actualización con el último valor
      expect(updateFiltersSpy).not.toHaveBeenCalled();
      vi.advanceTimersByTime(260);
      expect(updateFiltersSpy).toHaveBeenCalledTimes(1);
      expect(updateFiltersSpy).toHaveBeenCalledWith({ reconocimiento: ['AB1-23'] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('muestra la placa con guion en las tarjetas de vehículos y no altera los nombres de rostros', () => {
    const metadataService = (component as any).metadataService;
    const badgesFor = (index: string, values: string[], tipoObjeto = '') => {
      metadataService.activeIndex.set(index);
      metadataService.records.set(values.map((reconocimiento, i) => ({
        id: `${index}-${i}`, camara: 'Cam', timestamp: new Date('2026-12-30T12:00:00Z'), confiabilidad: 0.9,
        imgMinioObjectName: '', urlImg: '', tipoObjeto, reconocimiento, colores: []
      })));
      fixture.detectChanges();
      return [...fixture.nativeElement.querySelectorAll('.metadata-card .event-meta-badge--sujeto')]
        .map((e: any) => e.textContent.trim());
    };

    expect(badgesFor('vehiculos', ['12345A', 'ABC123', 'ABC1234', 'desconocido'])).toEqual([
      '1234-5A', 'ABC-123', 'ABC-1234', 'desconocido'
    ]);
    expect(badgesFor('vehiculos', ['C60667', 'AB1234'], 'auto')).toEqual(['C60-667', 'AB1-234']);
    expect(badgesFor('vehiculos', ['AB1234', '12345A'], 'moto')).toEqual(['AB-1234', '1234-5A']);
    expect(badgesFor('rostros', ['ANA123'])).toEqual(['ANA123']);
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

  it('should allow canSearchSimilar for indexed records and search with their stored vector for personas and vehiculos', async () => {
    const metadataService = (component as any).metadataService;

    for (const index of ['personas', 'vehiculos'] as const) {
      mockMetadataRepository.searchByImage.mockClear();
      mockMetadataRepository.searchByEmbedding.mockClear();
      metadataService.activeIndex.set(index);

      expect(component.canSearchSimilar({ id: `${index}-real-1` })).toBe(true);
      expect(component.canSearchSimilar({ id: `img-search-${index}-0-123`, imgMinioObjectName: `${index}/0.jpg` })).toBe(false);
      expect(component.canSearchSimilar({ id: '' })).toBe(false);

      component.filtrarPorCoincidencia({
        id: `${index}-real-1`,
        camara: 'Cam 1',
        imgMinioObjectName: `${index}/1.jpg`,
        urlImg: `${index}/1.jpg`
      });
      await fixture.whenStable();

      expect(mockMetadataRepository.findEmbedding).toHaveBeenCalledWith(index, `${index}-real-1`);
      expect(mockMetadataRepository.searchByEmbedding).toHaveBeenCalledWith(index, [0.1, 0.9], 100);
      expect(mockMetadataRepository.searchByImage).not.toHaveBeenCalled();
      expect(metadataService.filters().similarToRecordId).toBe(`${index}-real-1`);
    }

    metadataService.activeIndex.set('otros');
    expect(component.canSearchSimilar({ id: 'otros-1', imgMinioObjectName: 'otros/1.jpg' })).toBe(false);
  });

  it('should show the search error instead of the empty state when OpenSearch fails', async () => {
    const metadataService = (component as any).metadataService;
    metadataService.records.set([]);
    metadataService.isLoading.set(false);
    metadataService.searchError.set('No se pudo consultar OpenSearch.');
    fixture.detectChanges();
    await fixture.whenStable();

    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('.app-alert[role="alert"]')?.textContent).toContain('No se pudo consultar OpenSearch.');
    expect(host.querySelector('app-empty-state')).toBeNull();
  });

  describe('limpiar y restablecer filtros', () => {
    const settle = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
    const svc = () => (component as any).metadataService;
    const host = () => fixture.nativeElement as HTMLElement;
    const buttonWith = (text: string) => Array.from(host().querySelectorAll('button'))
      .find(b => (b.textContent || '').trim() === text) as HTMLButtonElement | undefined;
    const lastQueryFilters = () => (mockMetadataRepository.search as any).mock.calls.at(-1)?.[1];

    beforeEach(async () => {
      svc().activeIndex.set('personas');
      svc().filterOptions.update((o: any) => ({ ...o, colores: ['rojo', 'azul'] }));
      await settle();
    });

    it('applies a color from the menu and clears it with "Limpiar Filtros"', async () => {
      (Array.from(host().querySelectorAll('button.btn-filter-dropdown')).find(b => (b.textContent || '').includes('Colores')) as HTMLButtonElement).click();
      await settle();
      buttonWith('rojo')!.click();
      await settle();
      (Array.from(host().querySelectorAll('button')).find(b => (b.textContent || '').includes('Aplicar Filtros')) as HTMLButtonElement).click();
      await settle();
      expect(svc().filters().colores).toEqual(['rojo']);

      (Array.from(host().querySelectorAll('button')).find(b => (b.textContent || '').includes('Limpiar Filtros')) as HTMLButtonElement).click();
      await settle();
      expect(svc().filters().colores).toEqual([]);
      expect(component.tempFilters().colores).toEqual([]);
      expect(lastQueryFilters().colores).toEqual([]);
      expect(component.hasActiveFilters()).toBe(false);
      expect(component.hasPendingFilterChanges()).toBe(false);
    });

    it('clears unapplied choices, text and confidence with "Limpiar Filtros"', async () => {
      component.selectConfiabilidadPreset('high');
      component.onApplyFilters();
      component.searchControl.setValue('abc');
      await new Promise(r => setTimeout(r, 350));
      component.toggleMultiSelectFilter('colores', 'azul');
      await settle();

      component.onResetFilters();
      await settle();
      expect(svc().filters()).toMatchObject({ search: '', confiabilidadMin: 0, colores: [] });
      expect(component.tempFilters()).toMatchObject({ search: '', confiabilidadMin: 0, colores: [] });
      expect(component.searchControl.value).toBe('');
      expect(component.hasPendingFilterChanges()).toBe(false);
    });

    it('applies an unselected value as removed', async () => {
      component.toggleMultiSelectFilter('colores', 'rojo');
      component.onApplyFilters();
      await settle();
      component.toggleMultiSelectFilter('colores', 'rojo');
      expect(component.hasPendingFilterChanges()).toBe(true);
      component.onApplyFilters();
      await settle();
      expect(svc().filters().colores).toEqual([]);
    });

    it('opens without a date range and treats "24h" as a shortcut filter', async () => {
      expect(svc().filters().timestampDesde).toBeNull();
      expect(component.isDateFilterActive()).toBe(false);

      component.setDatePreset('24h');
      expect(component.activeDatePreset()).toBe('24h');
      expect(component.isDateFilterActive()).toBe(true);
      component.onApplyFilters();
      await settle();
      const ageMs = Date.now() - new Date(svc().filters().timestampDesde).getTime();
      expect(ageMs).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000 - 1000);
      expect(ageMs).toBeLessThan(24 * 60 * 60 * 1000 + 5000);
      expect(component.hasActiveFilters()).toBe(true);

      component.onResetFilters();
      await settle();
      expect(svc().filters().timestampDesde).toBeNull();
      expect(component.isDateFilterActive()).toBe(false);
      expect(component.activeDatePreset()).toBeNull();
    });

    it('removes an applied date range at once with the date "Limpiar" (B3)', async () => {
      component.setDatePreset('7d');
      component.toggleMultiSelectFilter('colores', 'rojo');
      component.onApplyFilters();
      await settle();
      component.toggleMultiSelectFilter('colores', 'azul'); // sin aplicar

      component.setDatePreset('clear');
      await settle();
      expect(svc().filters().timestampDesde).toBeNull();
      expect(lastQueryFilters().timestampDesde).toBeNull();
      expect(svc().filters().colores).toEqual(['rojo']);
      expect(component.tempFilters().colores).toEqual(['rojo', 'azul']);
      expect(component.isDateFilterActive()).toBe(false);
    });

    it('drops an unapplied date choice with the date "Limpiar" without querying again', async () => {
      const calls = (mockMetadataRepository.search as any).mock.calls.length;
      component.setDatePreset('7d');
      component.setDatePreset('clear');
      await settle();
      expect(component.tempFilters().timestampDesde).toBeNull();
      expect(component.hasPendingFilterChanges()).toBe(false);
      expect((mockMetadataRepository.search as any).mock.calls.length).toBe(calls);
    });

    it('does not offer a useless reset when nothing is filtered and the family is empty', async () => {
      svc().records.set([]);
      svc().isLoading.set(false);
      svc().searchError.set(null);
      await settle();
      expect(host().textContent).toContain('Sin metadatos registrados');
      expect(host().textContent).not.toContain('Restablecer Filtros');
    });

    it('marks the page count as a minimum ("de N+") only when the total is a lower bound', async () => {
      svc().records.set(Array.from({ length: 3 }, (_, i) => ({ id: `r${i}`, camara: 'c', timestamp: '2026-12-17T10:00:00Z', colores: [] })));
      svc().isLoading.set(false);
      svc().totalRecords.set(10000);
      svc().totalIsLowerBound.set(true);
      svc().hasMoreResults.set(true);
      await settle();
      const label = () => Array.from(host().querySelectorAll('.jump-to-page-container span')).map(e => e.textContent!.trim()).join(' ');
      expect(label()).toMatch(/de [\d.]+\+/);

      svc().totalRecords.set(22_700_000);
      svc().totalIsLowerBound.set(false);
      await settle();
      expect(label()).not.toContain('+');
    });

    it('keeps "Restablecer Filtros" in the empty state when the user filtered', async () => {
      component.toggleMultiSelectFilter('colores', 'rojo');
      component.onApplyFilters();
      svc().records.set([]);
      svc().isLoading.set(false);
      svc().searchError.set(null);
      await settle();
      expect(host().textContent).toContain('Restablecer Filtros');
    });

    it('lets the same image be chosen again and closes menus after a reset (B4, B5)', async () => {
      const input = { value: 'C:\\fakepath\\x.jpg' } as HTMLInputElement;
      (component as any).imageInput = { nativeElement: input };
      component.activeDropdown.set('colores');
      component.cameraSearch.set('pat');

      component.onResetFilters();
      expect(input.value).toBe('');
      expect(component.activeDropdown()).toBeNull();
      expect(component.cameraSearch()).toBe('');
    });
  });

  it('should offer "Reintentar" on a search error and repeat the last search', async () => {
    const metadataService = (component as any).metadataService;
    const retry = vi.spyOn(metadataService, 'retryLastSearch').mockImplementation(() => {});
    metadataService.isLoading.set(false);
    metadataService.searchError.set('No se pudo consultar OpenSearch.');
    fixture.detectChanges();
    await fixture.whenStable();

    const button = fixture.nativeElement.querySelector('[data-testid="retry-search"]') as HTMLButtonElement;
    expect(button?.textContent).toContain('Reintentar');
    button.click();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('should explain an empty image search instead of blaming the filters', async () => {
    const metadataService = (component as any).metadataService;
    metadataService.activeIndex.set('vehiculos');
    metadataService.filters.update((f: any) => ({ ...f, imageSearchUrl: 'blob:x' }));
    metadataService.records.set([]);
    metadataService.isLoading.set(false);
    metadataService.searchError.set(null);
    fixture.detectChanges();
    await fixture.whenStable();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Sin coincidencias para esta imagen');
    expect(text).toContain('embedding ReID');
    expect(text).not.toContain('Restablecer Filtros');
  });

  it('should keep unapplied panel choices when the text search is applied', async () => {
    const metadataService = (component as any).metadataService;
    fixture.detectChanges();
    await fixture.whenStable();
    component.toggleMultiSelectFilter('colores', 'rojo');

    metadataService.updateFilters({ search: 'ABC' });
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component.tempFilters().colores).toEqual(['rojo']);
    expect(component.tempFilters().search).toBe('ABC');
    expect(metadataService.filters().colores).toEqual([]);
  });

  it('should search plates with wildcards and keep "***" in the input without filtering by it', async () => {
    const metadataService = (component as any).metadataService;
    metadataService.activeIndex.set('vehiculos');
    fixture.detectChanges();
    await fixture.whenStable();
    const input = fixture.nativeElement.querySelector('.plate-filter-input') as HTMLInputElement;
    const search = async (text: string) => {
      input.value = text;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    };

    for (const previous of ['ab*', '']) {
      await search(previous);
      await search('***');
      expect(input.value).toBe('***');
      expect(metadataService.filters().reconocimiento).toEqual([]);
      expect(component.hasPendingFilterChanges()).toBe(false);
    }

    await search('***173');
    expect(input.value).toBe('***-173');
    expect(metadataService.filters().reconocimiento).toEqual(['***-173']);
    expect(component.isPlateValid()).toBe(true);
  });

  it('should clear only the plate filter, leaving other unapplied choices in the panel', async () => {
    const metadataService = (component as any).metadataService;
    const update = vi.spyOn(metadataService, 'updateFilters');
    fixture.detectChanges();
    await fixture.whenStable();
    component.toggleMultiSelectFilter('colores', 'rojo');

    component.clearPlateFilter();

    expect(update).toHaveBeenCalledWith({ reconocimiento: [] });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(component.tempFilters().colores).toEqual(['rojo']);
  });

  it('should leave "hasta" open in the 24 h and 7 day shortcuts so live records keep arriving', () => {
    component.setDatePreset('24h');
    expect(component.tempFilters().timestampHasta).toBeNull();
    const ageMs = Date.now() - component.tempFilters().timestampDesde!.getTime();
    expect(ageMs).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000 - 1000);
    expect(ageMs).toBeLessThan(24 * 60 * 60 * 1000 + 5000);

    component.setDatePreset('7d');
    expect(component.tempFilters().timestampHasta).toBeNull();
    expect(component.tempFilters().timestampDesde).not.toBeNull();
  });

  it('should show brand and model menus only on vehicles with catalog values', async () => {
    const metadataService = (component as any).metadataService;
    metadataService.activeIndex.set('vehiculos');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain('Marca (');

    metadataService.filterOptions.update((o: any) => ({ ...o, marcas: ['Mazda'], modelosVehiculo: ['CX-5'] }));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Marca (Todos)');
    expect(fixture.nativeElement.textContent).toContain('Modelo (Todos)');

    metadataService.activeIndex.set('personas');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain('Marca (');
  });

  it('should tell the user the history is still loading while recent results are shown', async () => {
    const metadataService = (component as any).metadataService;
    metadataService.isLoading.set(false);
    metadataService.isLoadingHistory.set(true);
    fixture.detectChanges();
    await fixture.whenStable();

    const host: HTMLElement = fixture.nativeElement;
    expect(host.textContent).toContain('Buscando en el histórico');

    metadataService.isLoadingHistory.set(false);
    fixture.detectChanges();
    expect(host.textContent).not.toContain('Buscando en el histórico');
  });

  it('should cancel a pending search when leaving the view', () => {
    const metadataService = (component as any).metadataService;
    const cancel = vi.spyOn(metadataService, 'cancelPendingSearch');
    fixture.destroy();
    expect(cancel).toHaveBeenCalled();
  });

  it('should show "más de" when the total is a lower bound and allow moving past the counted pages', () => {
    const metadataService = (component as any).metadataService;
    metadataService.pageSize.set(60);
    metadataService.totalRecords.set(10000);
    metadataService.totalIsLowerBound.set(true);
    metadataService.hasMoreResults.set(true);
    metadataService.currentPage.set(167);

    expect(component.formatTotalRecords(10000)).toBe(`más de ${(10000).toLocaleString('es-ES')}`);
    expect(component.totalPages()).toBe(168);
  });

  it('should disable calendar days before the retention window and after today', () => {
    const metadataService = (component as any).metadataService;
    metadataService.retentionStart.set(new Date(2026, 10, 5, 8, 0, 0));
    component.calendarViewYear.set(2026);
    component.calendarViewMonth.set(10);

    expect(component.isCalendarDayDisabled(4)).toBe(true);
    expect(component.isCalendarDayDisabled(5)).toBe(false);
    expect(component.isCalendarDayDisabled(6)).toBe(false);

    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    component.calendarViewYear.set(tomorrow.getFullYear());
    component.calendarViewMonth.set(tomorrow.getMonth());
    expect(component.isCalendarDayDisabled(tomorrow.getDate())).toBe(true);
  });

  it('should apply filters with a single search (one progressive pass: -recientes, then -historico)', () => {
    const metadataService = (component as any).metadataService;
    metadataService.activeIndex.set('personas');
    mockMetadataRepository.search.mockClear();

    component.tempFilters.update(f => ({ ...f, camaras: ['Cam 1'] }));
    component.onApplyFilters();

    expect(mockMetadataRepository.search.mock.calls.map((c: any[]) => c[4]?.scope)).toEqual(['recientes', 'historico']);
  });
});


