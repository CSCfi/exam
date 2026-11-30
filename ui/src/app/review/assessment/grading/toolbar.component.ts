// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { Component, inject, input } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgbPopover } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ExamParticipation } from 'src/app/enrolment/enrolment.model';
import { ExamService } from 'src/app/exam/exam.service';
import type { Examination } from 'src/app/examination/examination.model';
import { AssessmentService } from 'src/app/review/assessment/assessment.service';
import { CollaborativeAssesmentService } from 'src/app/review/assessment/collaborative-assessment.service';
import { ToastService } from 'src/app/shared/toast/toast.service';

@Component({
    selector: 'xm-r-toolbar',
    template: `<!-- Buttons, the main action last -->
        <div class="xm-cluster toolbar">
            <button
                class="xm-btn xm-btn-secondary"
                [routerLink]="getExitState().fragments"
                [queryParams]="getExitState().params"
                [hidden]="(!isReadOnly() && isOwnerOrAdmin()) || (!isReadOnly() && !isGraded())"
            >
                {{ 'i18n_close' | translate }}
            </button>
            @if (isMaturityRejection()) {
                <button
                    class="xm-btn xm-btn-danger xm-btn-outline"
                    [hidden]="isReadOnly()"
                    [disabled]="!isOwnerOrAdmin() || !valid()"
                    (click)="rejectMaturity()"
                >
                    {{ 'i18n_reject_maturity' | translate }}
                </button>
            }
            <button
                class="xm-btn xm-btn-primary"
                [hidden]="isReadOnly()"
                [disabled]="isReadOnly()"
                (click)="saveAssessment()"
                ngbPopover="{{ 'i18n_save_changes_popover_info' | translate }}"
                triggers="mouseenter:mouseleave"
                popoverTitle="{{ 'i18n_instructions' | translate }}"
            >
                {{ 'i18n_save_changes' | translate }}
            </button>
            @if (!isMaturityRejection()) {
                <span
                    class="disabled-button-popover-wrapper"
                    [hidden]="isReadOnly()"
                    ngbPopover="{{ 'i18n_send_result_to_registry_popover_info' | translate }}"
                    popoverTitle="{{ 'i18n_instructions' | translate }}"
                    triggers="mouseenter:mouseleave"
                >
                    <button
                        class="xm-btn xm-btn-primary"
                        [disabled]="!isOwnerOrAdmin() || !valid()"
                        (click)="createExamRecord()"
                    >
                        {{ 'i18n_send_result_to_registry' | translate }}
                    </button>
                </span>
            }
        </div>`,
    styles: `
        .toolbar {
            justify-content: flex-end;
            margin-top: calc(var(--xm-space-4) + var(--xm-space-2));
        }
    `,
    imports: [RouterLink, NgbPopover, TranslateModule],
})
export class ToolbarComponent {
    readonly valid = input(false);
    readonly participation = input.required<ExamParticipation>();
    readonly collaborative = input(false);
    readonly exam = input.required<Examination>();

    private readonly id: number;
    private readonly ref: string;

    private readonly router = inject(Router);
    private readonly route = inject(ActivatedRoute);
    private readonly translate = inject(TranslateService);
    private readonly toast = inject(ToastService);
    private readonly Assessment = inject(AssessmentService);
    private readonly CollaborativeAssessment = inject(CollaborativeAssesmentService);
    private readonly Exam = inject(ExamService);

    constructor() {
        this.id = this.route.snapshot.params.id;
        this.ref = this.route.snapshot.params.ref;
    }

    isOwnerOrAdmin = () => this.Exam.isOwnerOrAdmin(this.exam(), this.collaborative());
    isReadOnly = () => this.Assessment.isReadOnly(this.exam());
    isGraded = () => this.Assessment.isGraded(this.exam());
    isMaturityRejection = () => {
        const examValue = this.exam();
        return (
            examValue?.executionType.type === 'MATURITY' &&
            !examValue.subjectToLanguageInspection &&
            examValue.grade !== undefined &&
            examValue.grade?.marksRejection
        );
    };

    saveAssessment = () => {
        if (this.collaborative()) {
            this.CollaborativeAssessment.saveAssessment(this.participation(), this.isOwnerOrAdmin(), this.id, this.ref);
        } else {
            this.Assessment.saveAssessment(this.exam(), this.isOwnerOrAdmin());
        }
    };

    createExamRecord = () => {
        if (this.collaborative()) {
            this.CollaborativeAssessment.createExamRecord(this.participation(), this.id, this.ref);
        } else {
            const examValue = this.exam();
            this.Assessment.doesPreviouslyLockedAssessmentsExist$(examValue).subscribe((setting) => {
                this.Assessment.createExamRecord$(examValue, true, setting.status === 'everything').subscribe(() => {
                    this.toast.info(this.translate.instant('i18n_review_recorded'));
                    const state = this.getExitState();
                    this.router.navigate(state.fragments, { queryParams: state.params });
                });
            });
        }
    };

    rejectMaturity = () => {
        const examValue = this.exam();
        this.Assessment.rejectMaturity$(examValue).subscribe(() => {
            this.toast.info(this.translate.instant('i18n_maturity_rejected'));
            const state = this.getExitState();
            this.router.navigate(state.fragments, { queryParams: state.params });
        });
    };

    getExitState = () => this.Assessment.getExitState(this.exam(), this.collaborative());
}
