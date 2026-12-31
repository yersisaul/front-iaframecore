import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { vi, describe, it, expect, beforeEach } from 'vitest';

import { signal } from '@angular/core';
import { Eventos } from './eventos';
import { IEventRepository } from '../../../core/domain/repositories/event.repository';
import { PermissionsService } from '../../../core/services/permissions.service';
import { CameraService } from '../../../core/services/camera.service';

import { ListService } from '../../../core/services/list.service';
import { EventService } from '../../../core/services/event.service';
import { EventRecord, defaultEventFilters } from '../../../core/domain/entities/event.models';

describe('Eventos', () => {
  let component: Eventos;
  let fixture: ComponentFixture<Eventos>;

  const mockEventRepository = {
    search: () => of({
      records: [],
      total: 0,
      filterOptions: {
        camaras: [],
        analiticas: [],
        objetos: []
      }
    }),
    getAvailableSubjects: () => of([])
  };

  const mockPermissionsService = {
    hasPermission: () => true
  };

  const mockCameraService = {
    cameras: signal([]),
    getAllCameras: () => of([])
  };

  const mockListService = {
    lists: signal([]),
    loadLists: () => of([]),
    isViewActive: signal(false)
  };

  beforeEach(async () => {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [Eventos],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: IEventRepository, useValue: mockEventRepository },
        { provide: PermissionsService, useValue: mockPermissionsService },
        { provide: CameraService, useValue: mockCameraService },
        { provide: ListService, useValue: mockListService }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Eventos);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('marca los eventos como vistos al entrar y vuelve a contar al salir', () => {
    const events = TestBed.inject(EventService);
    events.registerUnseenEvent();
    expect(events.unseenEventsCount()).toBe(0);
    fixture.destroy();
    events.registerUnseenEvent();
    expect(events.unseenEventsCount()).toBe(1);
  });

  it('empieza sin filtros y en la primera página al salir y volver a entrar', async () => {
    const events = TestBed.inject(EventService);
    events.updateFilters({ camaras: ['Patio'], search: 'patio', timestampDesde: new Date(2026, 10, 1) });
    events.setPage(3);
    await fixture.whenStable();
    expect(component.searchControl.value).toBe('patio');

    fixture.destroy();
    fixture = TestBed.createComponent(Eventos);
    component = fixture.componentInstance;
    await fixture.whenStable();

    expect(events.filters()).toEqual(defaultEventFilters());
    expect(component.tempFilters()).toEqual(defaultEventFilters());
    expect(component.searchControl.value).toBe('');
    expect(events.currentPage()).toBe(1);
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('abre el detalle del evento de una ventana emergente y lo consume', () => {
    const eventService = TestBed.inject(EventService);
    const event = { id: 'e-1', analitica: 'Cruce de Linea', nombreCamara: 'Entrada' } as EventRecord;
    eventService.eventToOpen.set(event);
    TestBed.tick();
    expect(component.selectedEventForModal()).toBe(event);
    expect(eventService.eventToOpen()).toBeNull();
  });

  it('should compute limitOptions and adjust pageSize on layout changes', () => {
    component.columns.set(5);

    // cols = 5 -> limitOptions = [50, 100, 150]
    expect(component.limitOptions()).toEqual([50, 100, 150]);

    const spySetPageSize = vi.spyOn((component as any).eventService, 'setPageSize');
    const spySetPage = vi.spyOn((component as any).eventService, 'setPage');

    // Trigger grid columns adjustment to 4 cols (4 * 359 - 24 = 1412)
    component['adjustColumnsAndLimit'](1412);

    expect(component.columns()).toBe(4);
    expect(spySetPageSize).toHaveBeenCalledWith(40);
    expect(spySetPage).toHaveBeenCalledWith(1);
  });

  it('should toggle multi-select filters and mark pending changes', () => {
    component.toggleMultiSelectFilter('camaras', 'Camara-01');
    expect(component.tempFilters().camaras).toContain('Camara-01');
    expect(component.hasPendingFilterChanges()).toBe(true);

    component.toggleMultiSelectFilter('camaras', 'Camara-01');
    expect(component.tempFilters().camaras).not.toContain('Camara-01');
  });

  it('should reset filters to defaults when onResetFilters is called', () => {
    const spyResetFilters = vi.spyOn((component as any).eventService, 'resetFilters');
    component.onResetFilters();
    expect(spyResetFilters).toHaveBeenCalled();
  });

  it('no vuelve a aplicar al restablecer el texto recién escrito', async () => {
    const events = TestBed.inject(EventService);
    component.searchControl.setValue('patio');
    component.onResetFilters();
    await new Promise(resolve => setTimeout(resolve, 450));
    expect(events.filters()).toEqual(defaultEventFilters());

    component.searchControl.setValue('entrada');
    await new Promise(resolve => setTimeout(resolve, 450));
    expect(events.filters().search).toBe('entrada');
  });

  it('should toggle sidebar when toggleSidebar is called', () => {
    const spyToggleSidebar = vi.spyOn((component as any).sidebarService, 'toggleSidebar');
    component.toggleSidebar();
    expect(spyToggleSidebar).toHaveBeenCalled();
  });

  it('should exclude traffic analysis events from filteredAnaliticasOptions', () => {
    component.filterOptions.set({
      camaras: [],
      analiticas: ['Cruce de Linea', 'Analisis de Trafico', 'Análisis de Tráfico', 'Aglomeracion', 'traffic_analysis'],
      objetos: [],
      listas: [],
      sujetos: [],
      direcciones: []
    });

    const options = component.filteredAnaliticasOptions();
    expect(options).toContain('Aglomeracion');
    expect(options).toContain('Cruce de Linea');
    expect(options).not.toContain('Analisis de Trafico');
    expect(options).not.toContain('Análisis de Tráfico');
    expect(options).not.toContain('traffic_analysis');
  });

  describe('Nx Witness integration', () => {
    it('should determine canOpenInNx accurately based on environment and record fields', () => {
      // Por defecto no estamos en cliente Nx Witness
      const isInNxSpy = vi.spyOn((component as any).nxWitnessService, 'isInNxBrowser').mockReturnValue(false);

      const record: any = {
        id: 'ev-1',
        nombreCamara: 'Acceso Norte',
        idCamara: 'cam-01',
        camaraIdNx: 'nx-uuid-1234',
        timestampReal: 1729353012000
      };

      // Si no está en Nx browser, debe ser falso
      expect(component.canOpenInNx(record)).toBe(false);

      // Ahora simulamos estar dentro del cliente Nx Witness
      isInNxSpy.mockReturnValue(true);

      // Con camaraIdNx y timestampReal válidos -> true
      expect(component.canOpenInNx(record)).toBe(true);

      // Sin timestampReal (aunque tenga timestamp Date válido, NO hay fallback) -> false
      expect(component.canOpenInNx({ ...record, timestampReal: undefined, timestamp: new Date(1729353012000) })).toBe(false);

      // Sin timestampReal ni timestamp válido -> false
      expect(component.canOpenInNx({ ...record, timestampReal: undefined, timestamp: undefined })).toBe(false);

      // Sin camaraIdNx directo pero con cámara resoluble en CameraService -> true
      (mockCameraService.cameras as any).set([{ id: 'cam-01', nxId: 'nx-from-service' }]);
      const recordWithoutDirectNx: any = {
        id: 'ev-2',
        nombreCamara: 'Acceso Norte',
        idCamara: 'cam-01',
        timestampReal: 1729353012000
      };
      expect(component.canOpenInNx(recordWithoutDirectNx)).toBe(true);

      // Con idCamara no registrada en sistema y sin camaraIdNx -> false
      expect(component.canOpenInNx({ ...recordWithoutDirectNx, idCamara: 'cam-desconocida' })).toBe(false);
    });

    it('should call openCamera on nxWitnessService when openInNx is executed', async () => {
      const openCameraSpy = vi.spyOn((component as any).nxWitnessService, 'openCamera').mockResolvedValue({ ok: true });
      const stopPropSpy = vi.fn();
      const mockEvent = { stopPropagation: stopPropSpy } as unknown as Event;

      const record: any = {
        id: 'ev-1',
        nombreCamara: 'Camara Principal',
        camaraIdNx: 'nx-uuid-999',
        timestampReal: 1729353012000
      };

      await component.openInNx(record, mockEvent);

      expect(stopPropSpy).toHaveBeenCalled();
      expect(openCameraSpy).toHaveBeenCalledWith('nx-uuid-999', 'Camara Principal', 1729353012000);
    });
  });

  describe('Card image detail trigger & hover indicator', () => {
    it('should omit Detalle button, preserve analytic badge, handle hover indicator around Ver en NX, and open modal on card-img-wrapper click', () => {
      const isInNxSpy = vi.spyOn((component as any).nxWitnessService, 'isInNxBrowser').mockReturnValue(true);
      const openCameraSpy = vi.spyOn((component as any).nxWitnessService, 'openCamera').mockResolvedValue({ ok: true });
      const eventService = (component as any).eventService;

      eventService.records.set([
        {
          id: 'ev-card-1',
          nombreCamara: 'Acceso Norte',
          idCamara: 'cam-01',
          camaraIdNx: 'nx-uuid-1234',
          analitica: 'Reconocimiento Facial',
          detalleEvento: 'Coincidencia detectada',
          timestamp: new Date('2026-11-17T12:00:00Z'),
          timestampReal: 1729353012000,
          confiabilidad: 0.95,
          imgMinioObjectName: 'events/ev-card-1.jpg',
          urlImg: 'events/ev-card-1.jpg'
        },
        {
          id: 'ev-card-2',
          nombreCamara: 'Acceso Sur',
          idCamara: 'cam-02',
          analitica: 'Cruce de Linea',
          detalleEvento: 'Cruce detectado',
          timestamp: new Date('2026-11-17T12:01:00Z'),
          confiabilidad: 0.85,
          imgMinioObjectName: '',
          urlImg: ''
        }
      ]);
      fixture.detectChanges();

      const cards = fixture.nativeElement.querySelectorAll('.event-card') as NodeListOf<HTMLElement>;
      expect(cards.length).toBe(2);

      // Conserva el badge de analítica en la esquina superior derecha y elimina el botón Detalle
      expect(cards[0].querySelector('.index-badge-overlay')?.textContent?.trim()).toBe('Reconocimiento Facial');
      expect(cards[0].querySelector('#btn-fullscreen-ev-card-1')).toBeNull();
      expect(cards[1].querySelector('#btn-fullscreen-ev-card-2')).toBeNull();

      const imgWrapper1 = cards[0].querySelector('.card-img-wrapper') as HTMLElement;
      expect(imgWrapper1.classList.contains('is-clickable')).toBe(true);
      expect(imgWrapper1.querySelector('.card-expand-indicator .icon-fullscreen')).toBeTruthy();

      // Mouseenter en el área superior activa el indicador; entrar a Ver en NX lo oculta; regresar lo restaura
      imgWrapper1.dispatchEvent(new MouseEvent('mouseenter'));
      fixture.detectChanges();
      expect(imgWrapper1.classList.contains('is-expand-hovered')).toBe(true);

      const nxBtn = cards[0].querySelector('#btn-nx-open-ev-card-1') as HTMLButtonElement;
      expect(nxBtn).toBeTruthy();
      nxBtn.dispatchEvent(new MouseEvent('mouseenter'));
      fixture.detectChanges();
      expect(imgWrapper1.classList.contains('is-expand-hovered')).toBe(false);

      nxBtn.dispatchEvent(new MouseEvent('mouseleave', { relatedTarget: imgWrapper1 }));
      fixture.detectChanges();
      expect(imgWrapper1.classList.contains('is-expand-hovered')).toBe(true);

      // Clic en Ver en NX no abre el modal de detalle
      nxBtn.click();
      fixture.detectChanges();
      expect(openCameraSpy).toHaveBeenCalled();
      expect(component.selectedEventForModal()).toBeNull();

      // Cuando canOpenInNx es false, ni siquiera renderiza .ed-img-overlay
      isInNxSpy.mockReturnValue(false);
      expect(cards[1].querySelector('.ed-img-overlay')).toBeNull();

      // Clic en cualquier parte de card-img-wrapper abre el modal de detalle (con o sin imagen)
      imgWrapper1.click();
      fixture.detectChanges();
      expect(component.selectedEventForModal()?.id).toBe('ev-card-1');

      component.closeImageDetailsModal();
      const imgWrapper2 = cards[1].querySelector('.card-img-wrapper') as HTMLElement;
      imgWrapper2.click();
      fixture.detectChanges();
      expect(component.selectedEventForModal()?.id).toBe('ev-card-2');
    });

    it('should display timestampReal on event cards and fallback to timestamp when timestampReal is missing', () => {
      const eventService = (component as any).eventService;
      const baseTimestamp = new Date('2026-10-01T10:00:00Z');
      const realMs = Date.parse('2026-11-17T14:30:15Z');

      eventService.records.set([
        {
          id: 'ev-ts-real',
          nombreCamara: 'Cam 1',
          idCamara: 'c1',
          analitica: 'Cruce de Linea',
          detalleEvento: 'Detección',
          timestamp: baseTimestamp,
          timestampReal: realMs,
          confiabilidad: 0.9
        },
        {
          id: 'ev-ts-fallback',
          nombreCamara: 'Cam 2',
          idCamara: 'c2',
          analitica: 'Aforo',
          detalleEvento: 'Detección',
          timestamp: baseTimestamp,
          confiabilidad: 0.85
        }
      ]);
      fixture.detectChanges();

      const rows = fixture.nativeElement.querySelectorAll('.event-card .timestamp-row') as NodeListOf<HTMLElement>;
      expect(rows.length).toBe(2);
      expect(rows[0].textContent?.trim()).toBe(component.formatDate(realMs));
      expect(rows[0].textContent?.trim()).not.toBe(component.formatDate(baseTimestamp));
      expect(rows[1].textContent?.trim()).toBe(component.formatDate(baseTimestamp));
    });

    it('muestra la placa o el nombre tal como los guarda el backend, en la tarjeta y en el detalle', () => {
      const buildEvent = (id: string, analitica: string, sujeto: string) => ({
        id, nombreCamara: 'Cam', idCamara: 'c1', analitica, sujeto, objeto: '', detalleEvento: 'Detección',
        timestamp: new Date('2026-12-30T10:00:00Z'), confiabilidad: 0.9
      });
      const eventService = (component as any).eventService;
      eventService.records.set([
        buildEvent('moto', 'Reconocimiento de Placas', '12345A'),
        buildEvent('auto', 'Reconocimiento de Placas', 'ABC123'),
        buildEvent('persona', 'Reconocimiento Facial', 'ANA123')
      ]);
      fixture.detectChanges();

      const badges = [...fixture.nativeElement.querySelectorAll('.event-card .event-meta-badge--sujeto')] as HTMLElement[];
      expect(badges.map(b => b.textContent?.trim())).toEqual(['12345A', 'ABC123', 'ANA123']);
      expect(component.filteredSujetosOptions()).toContain('12345A');

      const detailName = (index: number) => {
        component.openImageDetailsModal(eventService.records()[index]);
        fixture.detectChanges();
        return fixture.nativeElement.querySelector('.identity-card-name')?.textContent.trim();
      };
      expect(detailName(0)).toBe('12345A');
      expect(detailName(2)).toBe('ANA123');
    });

    it('busca placas y nombres por contenido en el filtro Sujeto', () => {
      component.registeredSubjects.set([
        { name: 'C60667' }, { name: '12345A' }, { name: 'Carlos Ruiz (ABC123)' }, { name: 'Ana Torres' }
      ]);
      component.toggleDropdown('sujetos', new MouseEvent('click'));
      fixture.detectChanges();

      const options = () => [...fixture.nativeElement.querySelectorAll('.dropdown-sujetos .dropdown-item')] as HTMLElement[];
      const labels = () => options().map(o => o.textContent?.trim());
      expect(labels()).toEqual(['12345A', 'Ana Torres', 'C60667', 'Carlos Ruiz (ABC123)']);

      for (const search of ['c606', '0667']) {
        component.sujetoSearch.set(search);
        fixture.detectChanges();
        expect(labels()).toEqual(['C60667']);
      }
      options()[0].click();
      expect(component.tempFilters().sujetos).toEqual(['C60667']);
    });
  });
});
