// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { Component, inject, input, signal } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { FileService } from 'src/app/shared/file/file.service';
import { DropdownSelectComponent } from 'src/app/shared/select/dropdown-select.component';
import { Option } from 'src/app/shared/select/select.model';
import { ToastService } from 'src/app/shared/toast/toast.service';

@Component({
    template: `
        <section class="xm-stack xm-gap-2">
            <h2 class="report-title">
                {{ 'i18n_get_all_info_from_exam' | translate }} {{ 'i18n_excel_file' | translate }}
            </h2>
            <div class="xm-fields">
                <div>
                    <label for="exam">{{ 'i18n_select_exam' | translate }}</label>
                    @if (examNames()) {
                        <xm-dropdown-select
                            triggerId="exam"
                            [options]="examNames()"
                            (optionSelected)="examSelected($event)"
                            placeholder="{{ 'i18n_select' | translate }}"
                        ></xm-dropdown-select>
                    }
                </div>
                <button class="xm-btn xm-btn-primary xm-btn-sm xm-fields-action" (click)="getExams()">
                    <i class="bi-file-earmark-excel xm-text-inverse pe-2"></i>{{ 'i18n_download' | translate }}
                </button>
            </div>
        </section>
    `,
    selector: 'xm-exams-report',
    styleUrl: './report-category.scss',
    imports: [DropdownSelectComponent, TranslateModule],
})
export class ExamsReportComponent {
    readonly examNames = input<Option<string, number>[]>([]);
    readonly exam = signal<number | undefined>(undefined);

    private readonly translate = inject(TranslateService);
    private readonly toast = inject(ToastService);
    private readonly files = inject(FileService);

    examSelected(event?: Option<string, number>) {
        this.exam.set(event?.id);
    }

    getExams() {
        const currentExam = this.exam();
        if (currentExam) {
            const url = `/app/reports/examnames/${currentExam}/xlsx`;
            const fileName = 'exams.xlsx';
            this.files.download(url, fileName);
        } else {
            this.toast.error(this.translate.instant('i18n_choose_exam'));
        }
    }
}
