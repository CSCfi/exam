// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule } from '@ngx-translate/core';
import { Duration } from 'luxon';

@Component({
    styles: `
        /* Hours and minutes side by side */
        .duration-fields {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: var(--xm-space-3);
        }
    `,
    imports: [TranslateModule],
    template: `
        <div class="modal-header">
            <div class="xm-modal-title">
                {{ 'i18n_custom' | translate }} {{ ('i18n_exam_time' | translate).toLowerCase() }}
            </div>
        </div>
        <div class="modal-body xm-stack xm-gap-2">
            <p>({{ 'i18n_between' | translate }}: {{ format(minDuration()) }} - {{ format(maxDuration()) }})</p>
            <div class="duration-fields">
                <div>
                    <label class="form-label" for="hourValue">{{ 'i18n_hours' | translate }}</label>
                    <input
                        id="hourValue"
                        class="form-control xm-numeric-input"
                        type="number"
                        [value]="hours()"
                        (input)="onHoursInput($event)"
                        [max]="maxHour()"
                        [min]="0"
                    />
                </div>
                <div>
                    <label class="form-label" for="minuteValue">{{ 'i18n_minutes' | translate }}</label>
                    <input
                        id="minuteValue"
                        class="form-control xm-numeric-input"
                        type="number"
                        [value]="minutes()"
                        (input)="onMinutesInput($event)"
                        [max]="59"
                        [min]="0"
                    />
                </div>
            </div>
        </div>
        <div class="modal-footer">
            <button class="xm-btn xm-btn-secondary" (click)="activeModal.dismiss()">
                {{ 'i18n_button_cancel' | translate }}
            </button>
            <button
                class="xm-btn xm-btn-primary"
                (click)="activeModal.close({ hours: hours(), minutes: minutes() })"
                [disabled]="!allowSaving()"
                autofocus
            >
                {{ 'i18n_button_ok' | translate }}
            </button>
        </div>
    `,
})
export class CustomDurationPickerDialogComponent {
    readonly hours = signal(0);
    readonly minutes = signal(0);
    readonly minDuration = signal(1);
    readonly maxDuration = signal(300);
    readonly maxHour = computed(() => this.maxDuration() / 60);
    readonly allowSaving = computed(() => {
        const duration = this.hours() * 60 + this.minutes();
        return duration <= this.maxDuration() && duration >= this.minDuration();
    });

    protected readonly activeModal = inject(NgbActiveModal);
    private readonly http = inject(HttpClient);

    constructor() {
        this.http
            .get<{ maxDuration: number }>('/app/settings/maxDuration')
            .subscribe((data) => this.maxDuration.set(data.maxDuration));
        this.http
            .get<{ minDuration: number }>('/app/settings/minDuration')
            .subscribe((data) => this.minDuration.set(data.minDuration));
    }

    onHoursInput = (event: Event) => this.hours.set(+(event.target as HTMLInputElement).value);
    onMinutesInput = (event: Event) => this.minutes.set(+(event.target as HTMLInputElement).value);

    format(minutes: number): string {
        return Duration.fromObject({ minutes: minutes }).toFormat('hh:mm');
    }
}
