import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { beforeEach, describe, expect, it } from 'vitest';

import { MetricInputComponent } from './metric-input.component';

@Component({
  standalone: true,
  imports: [MetricInputComponent],
  template: `
    <app-metric-input
      unit="seg"
      inputId="m-test"
      [min]="1"
      [max]="3600"
      [step]="1"
      placeholder="1"
      [invalid]="invalid()"
      [disabled]="disabled()"
      [value]="value()"
      (valueChange)="changes.push($event)">
    </app-metric-input>
  `
})
class HostComponent {
  value = signal<number | null>(30);
  invalid = signal(false);
  disabled = signal(false);
  changes: any[] = [];
}

describe('MetricInputComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  let el: HTMLElement;

  const input = () => el.querySelector('#m-test') as HTMLInputElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    el = fixture.nativeElement;
    fixture.detectChanges();
  });

  it('renders a number input with its limits and the unit as a badge', () => {
    expect(input().type).toBe('number');
    expect(input().getAttribute('min')).toBe('1');
    expect(input().getAttribute('max')).toBe('3600');
    expect(input().getAttribute('step')).toBe('1');
    expect(input().getAttribute('placeholder')).toBe('1');
    expect(el.querySelector('.metric-input-unit')?.textContent?.trim()).toBe('seg');
  });

  it('shows the bound value and emits the typed number', async () => {
    await fixture.whenStable();
    expect(input().value).toBe('30');

    input().value = '45';
    input().dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(host.changes).toEqual([45]);
  });

  it('flags the invalid state and exposes it to assistive tech', () => {
    host.invalid.set(true);
    fixture.detectChanges();

    expect(el.querySelector('.metric-input')?.classList.contains('is-invalid')).toBe(true);
    expect(input().getAttribute('aria-invalid')).toBe('true');
  });

  it('can be disabled', async () => {
    host.disabled.set(true);
    fixture.detectChanges();
    await fixture.whenStable(); // NgModel aplica `disabled` de forma asíncrona

    expect(input().disabled).toBe(true);
    expect(el.querySelector('.metric-input')?.classList.contains('is-disabled')).toBe(true);
  });

  it('focuses the input when the badge area is clicked', () => {
    (el.querySelector('.metric-input-unit') as HTMLElement).click();
    expect(document.activeElement).toBe(input());
  });
});

@Component({
  standalone: true,
  imports: [MetricInputComponent, ReactiveFormsModule],
  template: `<app-metric-input unit="FPS" [min]="1" [max]="30" inputId="fps" [formControl]="control"></app-metric-input>`
})
class ReactiveHostComponent {
  control = new FormControl<number | null>(15, [Validators.min(1), Validators.max(30)]);
}

describe('MetricInputComponent with reactive forms', () => {
  let fixture: ComponentFixture<ReactiveHostComponent>;
  let host: ReactiveHostComponent;
  let el: HTMLElement;

  const input = () => el.querySelector('#fps') as HTMLInputElement;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [ReactiveHostComponent] }).compileComponents();
    fixture = TestBed.createComponent(ReactiveHostComponent);
    host = fixture.componentInstance;
    el = fixture.nativeElement;
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('writes the control value into the field and updates the control when typing', () => {
    expect(input().value).toBe('15');

    input().value = '25';
    input().dispatchEvent(new Event('input'));
    expect(host.control.value).toBe(25);

    input().value = '99';
    input().dispatchEvent(new Event('input'));
    expect(host.control.hasError('max')).toBe(true);
  });

  it('reflects programmatic changes, marks the control as touched on blur and follows disable()', async () => {
    host.control.setValue(8);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(input().value).toBe('8');

    expect(host.control.touched).toBe(false);
    input().dispatchEvent(new Event('blur'));
    expect(host.control.touched).toBe(true);

    host.control.disable();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(input().disabled).toBe(true);
  });
});
