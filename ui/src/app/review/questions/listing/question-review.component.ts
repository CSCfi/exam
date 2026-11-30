// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { LowerCasePipe } from '@angular/common';
import { Component, inject, input, output } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { QuestionReviewService } from 'src/app/review/questions/question-review.service';
import type { QuestionReview } from 'src/app/review/review.model';
import { SessionService } from 'src/app/session/session.service';
import { RichTextDirective } from 'src/app/shared/rich-text/rich-text.directive';

@Component({
    selector: 'xm-question-review',
    template: `<div class="xm-study-item-container">
        <div class="review-points-exam review-header">
            @if (getAssessedAnswerCount() === review().answers.length) {
                <img src="/assets/images/icon_question_type_ready.png" alt="" />
            }
            @if (getAssessedAnswerCount() !== review().answers.length) {
                <img src="/assets/images/icon_question_type_ready_grey.png" alt="" />
            }

            <span class="ms-2">
                {{ getAssessedAnswerCount() }} / {{ review().answers.length }}
                {{ 'i18n_graded' | translate | lowercase }}
            </span>

            <span>
                <input
                    type="checkbox"
                    class="questionToUpdate"
                    [checked]="review().selected"
                    (change)="onReviewSelectedChange($event)"
                />
            </span>
        </div>
        <div class="review-points-exam">
            <strong>#{{ review().question.id }}</strong>
        </div>
        <!-- question points -->
        @if (review().question.defaultEvaluationType === 'Points') {
            <div class="review-points-exam">
                {{ review().question.defaultMaxScore }} {{ 'i18n_unit_points' | translate }}
            </div>
        }
        @if (review().question.defaultEvaluationType === 'Selection') {
            <div class="review-points-exam">
                {{ 'i18n_evaluation_select' | translate }}
            </div>
        }

        <!-- Question -->
        <div class="review-question-text">
            <div [xmRichText]="review().question.question"></div>
            @if (review().question.defaultAnswerInstructions) {
                <button
                    type="button"
                    class="xm-btn xm-btn-link p-0"
                    (click)="toggleExpanded()"
                    [ariaExpanded]="!!review().expanded"
                    [ariaLabel]="'i18n_instructions' | translate"
                >
                    @if (!review().expanded) {
                        <img src="/assets/images/icon_list_show_right.svg" alt="" />
                    }
                    @if (review().expanded) {
                        <img src="/assets/images/icon_list_show_down.svg" alt="" />
                    }
                </button>
            }
        </div>

        @if (review().expanded) {
            @if (
                review().question.defaultAnswerInstructions &&
                (review().question.defaultAnswerInstructions?.length ?? 0) > 0
            ) {
                <img src="/assets/images/icon_info.png" alt="" />
                <span class="ps-2"> {{ review().question.defaultAnswerInstructions }}</span>
            }
        }
    </div>`,
    styleUrls: ['./question-review.component.scss'],
    imports: [RichTextDirective, LowerCasePipe, TranslateModule],
})
export class QuestionReviewComponent {
    readonly review = input.required<QuestionReview>();
    readonly selected = output<{ id: number; selected: boolean }>();

    private readonly QuestionReview = inject(QuestionReviewService);
    private readonly Session = inject(SessionService);

    onReviewSelectedChange = (event: Event) => {
        this.review().selected = (event.target as HTMLInputElement).checked;
        this.reviewSelected();
    };

    getAssessedAnswerCount() {
        return this.QuestionReview.getProcessedAnswerCount(this.review(), this.Session.getUser());
    }

    reviewSelected() {
        const currentReview = this.review();
        this.selected.emit({ id: currentReview.question.id, selected: currentReview.selected });
    }

    toggleExpanded() {
        const currentReview = this.review();
        currentReview.expanded = !currentReview.expanded;
    }
}
