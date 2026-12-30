import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnDestroy, inject } from '@angular/core';
import { Router } from '@angular/router';
import { getSceneRuleTitle, isSceneRuleAnalytic } from '../../../core/domain/entities/analytic.models';
import { EventRecord } from '../../../core/domain/entities/event.models';
import { CameraDetailDrawerService } from '../../../core/services/camera-detail-drawer.service';
import { EVENT_POPUP_MS, EventService } from '../../../core/services/event.service';
import { ReliabilityAlertService } from '../../../core/services/reliability-alert.service';
import { getAnalyticEventLabel } from '../../../core/utils/analytic-display.util';
import { displayPeruvianPlate } from '../../../core/utils/peru-plate.util';

/**
 * Avisos de las analíticas con la acción «Ventana emergente», apilados abajo a la derecha sobre toda la interfaz: el
 * más reciente abajo, empujando a los demás hacia arriba. Al hacer clic se abre el detalle del evento en su vista.
 */
@Component({
  selector: 'app-event-popup-stack',
  standalone: true,
  imports: [DatePipe],
  templateUrl: './event-popup-stack.component.html',
  styleUrl: './event-popup-stack.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class EventPopupStackComponent implements OnDestroy {
  private readonly eventService = inject(EventService);
  private readonly alertService = inject(ReliabilityAlertService);
  private readonly router = inject(Router);

  readonly popups = this.eventService.popupEvents;
  /**
   * Con el panel de cámara abierto los avisos solo informan: aparecen sobre sus formularios y un clic accidental
   * sacaría al usuario de una configuración sin guardar.
   */
  readonly isInformative = inject(CameraDetailDrawerService).isOpen;
  readonly lifetime = `${EVENT_POPUP_MS}ms`;

  /**
   * Dato principal del aviso: la persona o la placa identificada en los reconocimientos y, en lo demás (o si no se
   * identificó a nadie), la analítica. De una regla de escena, solo el nombre que le puso el usuario.
   */
  headline({ analitica, sujeto }: EventRecord): { icon: string; text: string } {
    if (isSceneRuleAnalytic(analitica)) {
      const ruleTitle = getSceneRuleTitle({ type: analitica, parameters: {} });
      return { icon: 'icon-activity', text: ruleTitle || getAnalyticEventLabel(analitica) };
    }
    if (sujeto && /facial|rostro|face/i.test(analitica)) {
      return { icon: 'icon-user', text: sujeto };
    }
    if (sujeto && /placa|plate|lpr/i.test(analitica)) {
      return { icon: 'icon-car', text: displayPeruvianPlate(sujeto) };
    }
    return { icon: 'icon-activity', text: getAnalyticEventLabel(analitica) };
  }

  open(event: EventRecord): void {
    this.dismiss(event);
    this.alertService.closeModal();
    this.eventService.eventToOpen.set(event);
    this.router.navigate(['/dashboard/eventos']);
  }

  dismiss(event: EventRecord): void {
    this.eventService.dismissPopup(event.id);
  }

  ngOnDestroy(): void {
    this.popups.set([]);
  }
}
