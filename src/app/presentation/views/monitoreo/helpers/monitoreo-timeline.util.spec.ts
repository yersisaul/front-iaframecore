import { describe, it, expect } from 'vitest';
import { EventRecord } from '../../../../core/domain/entities/event.models';
import { filterMonitoringEvents, findPlaybackSnapshotForCamera } from './monitoreo-timeline.util';

function makeEvent(id: string, analitica: string, tsMs = 1_700_000_000_000): EventRecord {
  return {
    id,
    timestamp: new Date(tsMs),
    timestampMs: tsMs,
    hora: 10,
    diaSemana: 'Lunes',
    diaMes: 30,
    mes: 'Noviembre',
    nombreCamara: 'Cam 1',
    idCamara: 'cam-1',
    analitica,
    location: null,
    objeto: 'Auto',
    detalleEvento: 'Detalle',
    conteoAforo: null,
    tiempoPermanencia: null,
    objetosEnArea: null,
    espaciosLibres: null,
    direccion: null,
    idReportType: null
  };
}

describe('monitoreo-timeline.util', () => {
  it('excludes traffic analysis and object permanence records from filterMonitoringEvents', () => {
    const events = [
      makeEvent('1', 'Objeto en área'),
      makeEvent('2', 'Análisis de Tráfico'),
      makeEvent('3', 'Analisis de trafico'),
      makeEvent('4', 'traffic_analysis'),
      makeEvent('5', 'Permanencia de objeto'),
      makeEvent('6', 'Cruce de Línea')
    ];

    const filtered = filterMonitoringEvents({
      events,
      selectedCameraNames: new Set(),
      search: '',
      analytic: 'all',
      desde: null,
      hasta: null,
      playbackMode: 'live',
      pointerMs: Date.now(),
      gridSlots: []
    });

    expect(filtered.map(e => e.id)).toEqual(['1', '6']);
  });

  it('never returns excluded analytics from findPlaybackSnapshotForCamera', () => {
    const events = [
      makeEvent('1', 'Objeto en área', 1_700_000_000_000),
      makeEvent('2', 'Análisis de Tráfico', 1_700_000_010_000)
    ];

    const snap = findPlaybackSnapshotForCamera(events, 'Cam 1', 1_700_000_020_000, events[1]);
    expect(snap?.id).toBe('1');

    const onlyExcluded = findPlaybackSnapshotForCamera([events[1]], 'Cam 1', 1_700_000_020_000, events[1]);
    expect(onlyExcluded).toBeNull();
  });
});

