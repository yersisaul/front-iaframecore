import { ComponentFixture, TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach } from 'vitest';
import { HeaderStatsSubtitleComponent } from './header-stats-subtitle.component';

describe('HeaderStatsSubtitleComponent', () => {
  let component: HeaderStatsSubtitleComponent;
  let fixture: ComponentFixture<HeaderStatsSubtitleComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HeaderStatsSubtitleComponent]
    }).compileComponents();

    fixture = TestBed.createComponent(HeaderStatsSubtitleComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('cameras', [
      {
        id: 'cam-1',
        name: 'Camara 1',
        hostFingerprint: 'fp-1',
        streamType: 'rtsp',
        status: 'online',
        decoder: 'opencv',
        location: { lat: 0, lon: 0 },
        createdAt: null
      }
    ]);
    fixture.componentRef.setInput('analytics', [
      {
        id: 'ana-1',
        hostFingerprint: 'fp-1',
        type: 'object_detection',
        status: 'active',
        targetCameraIds: ['cam-1'],
        targetCameraNames: ['Camara 1'],
        detectionClasses: []
      }
    ]);
    fixture.detectChanges();
  });

  it('should toggle popovers on click and keyboard Enter/Space and close on Escape', () => {
    const triggers = fixture.nativeElement.querySelectorAll('.stat-highlight') as NodeListOf<HTMLElement>;
    expect(triggers.length).toBe(2);

    // Click opens cameras popover
    triggers[0].click();
    fixture.detectChanges();
    expect(component.activePopover()).toBe('cameras');
    expect(fixture.nativeElement.querySelector('.stat-popover-menu')).toBeTruthy();

    // Escape closes active popover
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(component.activePopover()).toBeNull();

    // Enter key toggles analytics popover
    triggers[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    expect(component.activePopover()).toBe('analytics');
    expect(fixture.nativeElement.querySelector('.analytics-popover-menu')).toBeTruthy();

    // Space key closes analytics popover
    triggers[1].dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    fixture.detectChanges();
    expect(component.activePopover()).toBeNull();
  });
});

