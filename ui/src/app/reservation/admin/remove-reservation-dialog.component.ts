// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { HttpClient } from '@angular/common/http';
import { Component, inject, model, signal } from '@angular/core';
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule } from '@ngx-translate/core';
import type { Reservation } from 'src/app/reservation/reservation.model';
import { ToastService } from 'src/app/shared/toast/toast.service';

@Component({
    selector: 'xm-remove-reservation-dialog',
    imports: [TranslateModule],
    template: `
        <div class="modal-header">
            <h4 class="xm-modal-title">
                <i class="bi-trash"></i>&nbsp;&nbsp;{{ 'i18n_remove_reservation' | translate }}
            </h4>
        </div>
        <div class="modal-body">
            <label for="removal-message" class="xm-text-bold">{{ 'i18n_message' | translate }}</label>
            <textarea
                id="removal-message"
                class="form-control"
                [value]="message().text"
                (input)="onMessageTextInput($event)"
                rows="3"
                autofocus
            >
            </textarea>
        </div>
        <div class="xm-dialog-actions">
            <button class="xm-btn xm-btn-secondary" (click)="cancel()">
                {{ 'i18n_button_cancel' | translate }}
            </button>
            <button class="xm-btn xm-btn-primary" (click)="ok()">{{ 'i18n_send' | translate }}</button>
        </div>
    `,
})
export class RemoveReservationDialogComponent {
    readonly reservation = model<Reservation | undefined>(undefined);
    readonly message = signal<{ text: string }>({ text: '' });

    private readonly activeModal = inject(NgbActiveModal);
    private readonly http = inject(HttpClient);
    private readonly toast = inject(ToastService);

    ok() {
        const currentReservation = this.reservation();
        if (!currentReservation) return;
        const msg = this.message().text;
        const isInboundExternal = !!currentReservation.externalUserRef && !currentReservation.enrolment;
        const request$ = isInboundExternal
            ? this.http.delete(`/app/iop/reservations/external/${currentReservation.externalRef}/force`, {
                  body: { msg },
              })
            : this.http.delete(`/app/reservations/${currentReservation.id}`, {
                  params: { msg },
              });
        request$.subscribe({
            next: () => this.activeModal.close(),
            error: (err) => this.toast.error(err),
        });
    }

    cancel() {
        this.activeModal.dismiss();
    }

    onMessageTextInput = (event: Event) => this.setMessageText((event.target as HTMLTextAreaElement).value);

    setMessageText(text: string) {
        this.message.update((m) => ({ ...m, text }));
    }
}
