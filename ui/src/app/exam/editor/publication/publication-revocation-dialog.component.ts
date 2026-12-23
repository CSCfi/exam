// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { Component, inject } from '@angular/core';
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule } from '@ngx-translate/core';

@Component({
    selector: 'xm-publication-revoke-dialog',
    imports: [TranslateModule],
    template: `
        <div class="modal-header">
            <div class="xm-modal-title">{{ 'i18n_unpublish_exam_confirm_dialog_title' | translate }}</div>
        </div>
        <div class="modal-body">
            <p>
                {{ 'i18n_unpublish_exam_confirm' | translate }}
            </p>
        </div>
        <div class="modal-footer">
            <button class="xm-btn xm-btn-secondary" (click)="activeModal.dismiss()">
                {{ 'i18n_close' | translate }}
            </button>
            <button class="xm-btn xm-btn-primary" (click)="activeModal.close()" autofocus>
                {{ 'i18n_unpublish_exam' | translate }}
            </button>
        </div>
    `,
})
export class PublicationRevocationDialogComponent {
    protected readonly activeModal = inject(NgbActiveModal);
}
