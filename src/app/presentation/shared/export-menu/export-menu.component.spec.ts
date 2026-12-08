import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ExportMenuComponent } from './export-menu.component';

describe('ExportMenuComponent', () => {
  let component: ExportMenuComponent;
  let fixture: ComponentFixture<ExportMenuComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ExportMenuComponent]
    }).compileComponents();

    fixture = TestBed.createComponent(ExportMenuComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should toggle menu on button click and close on Escape or outside click', () => {
    const trigger = fixture.nativeElement.querySelector('button.btn-export-dark-green') as HTMLButtonElement;
    expect(trigger).toBeTruthy();
    expect(fixture.nativeElement.querySelector('.export-dropdown-menu')).toBeNull();

    trigger.click();
    fixture.detectChanges();
    expect(component.isOpen()).toBe(true);
    expect(fixture.nativeElement.querySelector('.export-dropdown-menu')).toBeTruthy();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(component.isOpen()).toBe(false);

    trigger.click();
    fixture.detectChanges();
    expect(component.isOpen()).toBe(true);

    document.body.click();
    fixture.detectChanges();
    expect(component.isOpen()).toBe(false);
  });

  it('should emit exportXlsx and exportCsv and close menu', () => {
    const xlsxSpy = vi.fn();
    const csvSpy = vi.fn();
    component.exportXlsx.subscribe(xlsxSpy);
    component.exportCsv.subscribe(csvSpy);

    const trigger = fixture.nativeElement.querySelector('button.btn-export-dark-green') as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();

    const items = fixture.nativeElement.querySelectorAll('.export-dropdown-menu .dropdown-item') as NodeListOf<HTMLButtonElement>;
    expect(items.length).toBe(2);

    items[0].click();
    fixture.detectChanges();
    expect(xlsxSpy).toHaveBeenCalledTimes(1);
    expect(component.isOpen()).toBe(false);

    trigger.click();
    fixture.detectChanges();
    const itemsAfterReopen = fixture.nativeElement.querySelectorAll('.export-dropdown-menu .dropdown-item') as NodeListOf<HTMLButtonElement>;
    itemsAfterReopen[1].click();
    fixture.detectChanges();
    expect(csvSpy).toHaveBeenCalledTimes(1);
    expect(component.isOpen()).toBe(false);
  });

  it('should not open when disabled is true', () => {
    fixture.componentRef.setInput('disabled', true);
    fixture.detectChanges();

    const trigger = fixture.nativeElement.querySelector('button.btn-export-dark-green') as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    trigger.click();
    fixture.detectChanges();
    expect(component.isOpen()).toBe(false);
  });
});

