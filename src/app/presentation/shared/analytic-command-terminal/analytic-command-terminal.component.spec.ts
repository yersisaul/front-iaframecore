import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AnalyticCommandTerminalComponent } from './analytic-command-terminal.component';
import { IReliabilityCommandRepository } from '../../../core/domain/repositories/reliability-command.repository';
import {
  ReliabilityCommand,
  ReliabilityCommandDTO,
  ReliabilityCommandMapper
} from '../../../core/domain/entities/reliability-command.models';

function command(id: string, status: string, extra: Partial<ReliabilityCommandDTO> = {}): ReliabilityCommand {
  return ReliabilityCommandMapper.toDomain({
    command_id: id,
    correlation_id: `corr-${id}`,
    command_type: 'ANALYTIC_STATE',
    action: 'set_state',
    schedule_id: null,
    analytic_id: 'an-1',
    fingerprint_host: 'HOST-1',
    desired_state: 'active',
    status,
    attempt: 2,
    max_attempts: 5,
    ack_count: 0,
    late_ack: false,
    sent_by: 'admin@ia.local',
    last_error: null,
    leader_epoch: null,
    created_at: '2026-11-27T15:00:00Z',
    last_dispatched_at: null,
    sent_at: null,
    acked_at: null,
    applied_at: null,
    verified_at: null,
    failed_at: null,
    next_attempt_at: null,
    updated_at: null,
    ...extra
  });
}

describe('AnalyticCommandTerminalComponent', () => {
  let fixture: ComponentFixture<AnalyticCommandTerminalComponent>;
  let el: HTMLElement;
  let repoMock: { getCommands: ReturnType<typeof vi.fn> };

  const toggle = () => el.querySelector('.cmd-toggle') as HTMLButtonElement;
  const open = () => {
    toggle().click();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    repoMock = {
      getCommands: vi.fn().mockReturnValue(
        of([
          command('c1', 'FAILED', { last_error: 'host timeout' }),
          command('c2', 'VERIFIED'),
          command('c3', 'PENDING')
        ])
      )
    };
    await TestBed.configureTestingModule({
      imports: [AnalyticCommandTerminalComponent],
      providers: [{ provide: IReliabilityCommandRepository, useValue: repoMock }]
    }).compileComponents();
    fixture = TestBed.createComponent(AnalyticCommandTerminalComponent);
    fixture.componentRef.setInput('analyticId', 'an-1');
    fixture.componentRef.setInput('hostFingerprint', 'HOST-1');
    el = fixture.nativeElement;
    fixture.detectChanges();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('starts collapsed with a summary of the commands and the error count', () => {
    expect(repoMock.getCommands).toHaveBeenCalledWith({ limit: 50, analytic_id: 'an-1', fingerprint_host: 'HOST-1' });
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('.cmd-title')?.textContent?.trim()).toBe('Logs de comandos');
    expect(el.querySelector('.cmd-caption')?.textContent).toContain('3 comandos');
    expect(el.querySelector('.cmd-pill.is-failed')?.textContent?.trim()).toBe('1 error');
    expect(el.querySelector('.cmd-panel')).toBeNull();
  });

  it('lists the commands with their state tone and error once expanded', () => {
    open();
    const items = Array.from(el.querySelectorAll('.cmd-item')) as HTMLElement[];
    expect(items.length).toBe(3);
    expect(items[0].classList.contains('badge-cmd-failed')).toBe(true);
    expect(items[1].classList.contains('badge-cmd-success')).toBe(true);
    expect(items[2].classList.contains('badge-cmd-warning')).toBe(true);
    expect(items[0].querySelector('.cmd-error')?.textContent?.trim()).toBe('host timeout');
    expect(items[0].querySelector('.cmd-meta')?.textContent).toContain('intento 2/5');
    expect(items[0].querySelector('.cmd-status')?.textContent?.trim()).toBe('FAILED');
  });

  it('filters by state with chips that show their counts', () => {
    open();
    const chips = Array.from(el.querySelectorAll('.cmd-filter')) as HTMLButtonElement[];
    expect(chips.map(c => c.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Todos 3',
      'Fallidos 1',
      'OK 1',
      'Pendientes 1'
    ]);
    chips[1].click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.cmd-item').length).toBe(1);
    expect(chips[1].classList.contains('active')).toBe(true);
    chips[0].click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.cmd-item').length).toBe(3);
  });

  it('expands a command to show its facts and the payload in the shared JSON panel', () => {
    open();
    (el.querySelector('.cmd-row') as HTMLButtonElement).click();
    fixture.detectChanges();

    const detail = el.querySelector('.cmd-detail') as HTMLElement;
    expect(detail).not.toBeNull();
    expect(detail.textContent).toContain('corr-c1');
    expect(detail.textContent).toContain('admin@ia.local');
    // ID y «Copiar ID» comparten fila (mismo contenedor flex) y el hecho ocupa toda la fila
    const corr = detail.querySelector('.cmd-fact-wide .cmd-corr') as HTMLElement;
    expect(Array.from(corr.children).map(c => c.tagName)).toEqual(['CODE', 'BUTTON']);
    const code = detail.querySelector('app-json-code pre.json-code-body') as HTMLElement;
    expect(code).not.toBeNull();
    expect(JSON.parse(code.textContent!).command_id).toBe('c1');
    // el payload se muestra como en «Ver detalle técnico»: sin textarea y con su botón Copiar
    expect(detail.querySelector('textarea')).toBeNull();
    expect(detail.querySelector('.json-code-copy')?.textContent?.trim()).toBe('Copiar');

    (el.querySelector('.cmd-row') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.cmd-detail')).toBeNull();
  });

  it('copies the correlation id and confirms it briefly', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    open();
    (el.querySelector('.cmd-row') as HTMLButtonElement).click();
    fixture.detectChanges();

    (el.querySelector('.cmd-corr .cmd-mini') as HTMLButtonElement).click();
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
    expect(writeText).toHaveBeenCalledWith('corr-c1');
    expect(el.querySelector('.cmd-corr .cmd-mini')?.textContent?.trim()).toBe('Copiado ✓');
    expect(el.querySelector('.cmd-corr .cmd-mini')?.classList.contains('is-copied')).toBe(true);
    vi.advanceTimersByTime(2000);
    fixture.detectChanges();
    expect(el.querySelector('.cmd-corr .cmd-mini')?.textContent?.trim()).toBe('Copiar ID');
    expect(el.querySelector('.cmd-corr .cmd-mini')?.classList.contains('is-copied')).toBe(false);
  });

  it('shows empty and error states, and retries from the error', () => {
    repoMock.getCommands.mockReturnValueOnce(of([]));
    fixture.componentInstance.loadCommands();
    open();
    expect(el.querySelector('.cmd-caption')?.textContent).toContain('Sin comandos registrados');
    expect(el.querySelector('.cmd-state')?.textContent).toContain('Sin comandos de sincronización');

    vi.spyOn(console, 'error').mockImplementation(() => {});
    repoMock.getCommands.mockReturnValueOnce(throwError(() => new Error('boom')));
    fixture.componentInstance.loadCommands();
    fixture.detectChanges();
    expect(el.querySelector('.cmd-state.is-error')?.textContent).toContain('No se pudieron cargar');

    repoMock.getCommands.mockReturnValueOnce(of([command('c9', 'ACKED')]));
    (el.querySelector('.cmd-state.is-error .cmd-mini') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.cmd-item').length).toBe(1);
  });
});
