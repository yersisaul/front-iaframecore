import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { vi, describe, it, expect, beforeEach } from 'vitest';

import { Sidebar } from './sidebar';

import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { MetadataService } from '../../../core/services/metadata.service';
import { EventService } from '../../../core/services/event.service';
import { MonitoringStateService } from '../../../core/services/monitoring-state.service';
import { IAuthRepository } from '../../../core/domain/repositories/auth.repository';
import { AuthHttpRepository } from '../../../data/repositories/auth-http.repository';
import { IMetadataRepository } from '../../../core/domain/repositories/metadata.repository';
import { OpenSearchRepository, provideMetadataPorts } from '../../../data/repositories/opensearch.repository';
import { IEventRepository } from '../../../core/domain/repositories/event.repository';
import { EventHttpRepository } from '../../../data/repositories/event-http.repository';
import { ICameraRepository } from '../../../core/domain/repositories/camera.repository';
import { ISceneRuleRepository } from '../../../core/domain/repositories/scene-rule.repository';
import { SceneRuleHttpRepository } from '../../../data/repositories/scene-rule-http.repository';
import { CameraHttpRepository } from '../../../data/repositories/camera-http.repository';
import { WebsocketService } from '../../../core/services/websocket.service';

describe('Sidebar', () => {
  let component: Sidebar;
  let fixture: ComponentFixture<Sidebar>;

  const mockWebsocketService = {
    isWebRtcActive: vi.fn().mockReturnValue(false),
    sendWebRtcStart: vi.fn(),
    sendWebRtcStop: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    isConnected: signal(false)
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Sidebar],
      providers: [
        provideHttpClient(),
        // Ninguna petición sale del proceso (antes llegaban al servidor que hubiera en el puerto 3000 y hacían timeout)
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: IAuthRepository, useClass: AuthHttpRepository },
        { provide: IMetadataRepository, useClass: OpenSearchRepository },
        ...provideMetadataPorts(),
        { provide: IEventRepository, useClass: EventHttpRepository },
        { provide: ICameraRepository, useClass: CameraHttpRepository },
        { provide: ISceneRuleRepository, useClass: SceneRuleHttpRepository },
        { provide: WebsocketService, useValue: mockWebsocketService }
      ]
    }).compileComponents();

    // Cargas iniciales de ngOnInit: sin red en el test
    vi.spyOn(TestBed.inject(MetadataService), 'loadAvailableIndices').mockReturnValue(of([]));

    fixture = TestBed.createComponent(Sidebar);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('eventos sin ver', () => {
    const link = (view: string) => fixture.nativeElement.querySelector(`a[href="/dashboard/${view}"]`) as HTMLElement;
    const badge = (view: string) => link(view).querySelector('.sidebar-badge')?.textContent?.trim() ?? null;
    const bell = () => link('eventos').querySelector('.icon-eventos') as HTMLElement;
    const receive = (analitica = 'Cruce de Linea') =>
      (TestBed.inject(MonitoringStateService) as any).handleIncomingCameraEvent({ id: 'e', analitica, nombreCamara: 'Cam fuera del lienzo' });

    it('cuenta en Eventos los de cualquier cámara, aunque Monitoreo no la tenga en el lienzo', async () => {
      expect(badge('eventos')).toBeNull();
      receive();
      receive();
      await fixture.whenStable();
      expect(badge('eventos')).toBe('2');
      expect(badge('monitoreo')).toBeNull();
    });

    it('sigue contando con Monitoreo abierto e ignora las analíticas que Eventos no muestra', async () => {
      TestBed.inject(EventService).isViewActive.set(true); // Monitoreo también activa esta señal
      receive();
      receive('Conteo de tráfico');
      await fixture.whenStable();
      expect(badge('eventos')).toBe('1');
    });

    it('se vacía al entrar a Eventos, no cuenta mientras está abierta y arranca de cero al salir', async () => {
      const events = TestBed.inject(EventService);
      receive();
      events.setEventsViewOpen(true);
      receive();
      await fixture.whenStable();
      expect(badge('eventos')).toBeNull();
      events.setEventsViewOpen(false);
      receive();
      await fixture.whenStable();
      expect(badge('eventos')).toBe('1');
    });

    it('muestra 99+ a partir de cien, en ambos contadores', async () => {
      TestBed.inject(EventService).unseenEventsCount.set(100);
      TestBed.inject(MonitoringStateService).unseenEventsCount.set(99);
      await fixture.whenStable();
      expect(badge('eventos')).toBe('99+');
      expect(badge('monitoreo')).toBe('99');
    });

    it('la campana suena con cada aviso y se detiene al terminar la animación', async () => {
      expect(bell().classList).not.toContain('is-ringing');
      receive();
      await fixture.whenStable();
      expect(bell().classList).toContain('is-ringing');
      bell().dispatchEvent(new Event('animationend'));
      await fixture.whenStable();
      expect(bell().classList).not.toContain('is-ringing');
      TestBed.inject(EventService).setEventsViewOpen(true); // bajar a cero no la hace sonar
      await fixture.whenStable();
      expect(bell().classList).not.toContain('is-ringing');
    });

    it('toca la campana una vez por ráfaga y descarta los avisos que el navegador tenía bloqueados', async () => {
      const oscillators: unknown[] = [];
      let unlock: Promise<void> = Promise.resolve();
      const node = () => ({ frequency: {}, gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: (next: unknown) => next, start: vi.fn(), stop: vi.fn() });
      vi.stubGlobal('AudioContext', class {
        currentTime = 0;
        resume = () => unlock;
        createGain = node;
        createOscillator = () => { const o = node(); oscillators.push(o); return o; };
      });
      const clock = vi.spyOn(performance, 'now').mockReturnValue(100_000);
      const ring = async (at: number) => { clock.mockReturnValue(at); receive(); await fixture.whenStable(); };
      try {
        await ring(100_000);
        const perChime = oscillators.length;
        expect(perChime).toBeGreaterThan(0);
        await ring(100_500);
        expect(oscillators.length).toBe(perChime);
        await ring(102_500);
        expect(oscillators.length).toBe(perChime * 2);

        // Audio bloqueado hasta un clic que llega 5 s después: ese aviso ya no suena
        let release = () => {};
        unlock = new Promise<void>(resolve => { release = resolve; });
        await ring(110_000);
        clock.mockReturnValue(115_000);
        release();
        await unlock;
        await Promise.resolve();
        expect(oscillators.length).toBe(perChime * 2);
      } finally {
        clock.mockRestore();
        vi.unstubAllGlobals();
      }
    });

    it('no deja pendientes para la siguiente sesión', () => {
      receive();
      fixture.destroy();
      expect(TestBed.inject(EventService).unseenEventsCount()).toBe(0);
    });
  });
});
