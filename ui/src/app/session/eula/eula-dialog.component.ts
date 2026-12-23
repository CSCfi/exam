// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule } from '@ngx-translate/core';

@Component({
    imports: [TranslateModule],
    template: `
        <div class="modal-header">
            <h1 class="xm-modal-title">{{ 'i18n_accept_useragreement' | translate }}</h1>
        </div>
        <div class="modal-body">
            <div [innerHtml]="settings().eula.value"></div>
        </div>
        <div class="xm-dialog-actions">
            <button class="xm-btn xm-btn-secondary" (click)="activeModal.dismiss()">
                {{ 'i18n_button_decline' | translate }}
            </button>
            <button class="xm-btn xm-btn-primary" (click)="activeModal.close()" autofocus>
                {{ 'i18n_button_accept' | translate }}
            </button>
        </div>
    `,
})
export class EulaDialogComponent {
    readonly settings = signal<{ eula: { value: string } }>({ eula: { value: '' } });

    protected readonly activeModal = inject(NgbActiveModal);
    private readonly http = inject(HttpClient);

    constructor() {
        this.http
            .get<{ value: string }>('/app/settings/agreement')
            .subscribe((resp) => this.settings.set({ eula: { value: resp.value } }));
    }
}
