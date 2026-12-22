// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { UpperCasePipe } from '@angular/common';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { Examination, ExaminationQuestion } from 'src/app/examination/examination.model';
import { ExaminationService } from 'src/app/examination/examination.service';
import { EssayAnswer } from 'src/app/question/question.model';
import { AttachmentService } from 'src/app/shared/attachment/attachment.service';
import { RichTextDirective } from 'src/app/shared/rich-text/rich-text.directive';
import { clozePreview } from './cloze-preview';
import { DynamicClozeTestComponent } from './dynamic-cloze-test.component';
import { ExaminationClozeTestComponent } from './examination-cloze-test.component';
import { ExaminationEssayQuestionComponent } from './examination-essay-question.component';
import { ExaminationLtiComponent } from './examination-lti-question.component';
import { ExaminationMultiChoiceComponent } from './examination-multi-choice-question.component';
import { ExaminationWeightedMultiChoiceComponent } from './examination-weighted-multi-choice-question.component';

@Component({
    selector: 'xm-examination-question',
    templateUrl: './examination-question.component.html',
    imports: [
        RichTextDirective,
        DynamicClozeTestComponent,
        ExaminationEssayQuestionComponent,
        ExaminationClozeTestComponent,
        ExaminationMultiChoiceComponent,
        ExaminationWeightedMultiChoiceComponent,
        UpperCasePipe,
        TranslateModule,
        ExaminationLtiComponent,
    ],
    styleUrls: ['../examination.shared.scss', './question.shared.scss', './examination-question.component.scss'],
})
export class ExaminationQuestionComponent {
    readonly exam = input<Examination | undefined>(undefined);
    readonly question = input.required<ExaminationQuestion>();
    readonly isPreview = input(false);
    readonly isCollaborative = input(false);

    readonly clozeAnswer = linkedSignal<{ [key: string]: string }>(() => {
        const sq = this.sq();
        if (sq.question.type === 'ClozeTestQuestion' && sq.clozeTestAnswer?.answer) {
            return JSON.parse(sq.clozeTestAnswer.answer);
        }
        return {};
    });
    readonly expanded = signal(true);
    readonly isCloze = computed(() => this.sq().question.type === 'ClozeTestQuestion');
    // Collapsed cloze card: the question with its blanks shown as the answers given so far
    readonly clozePreviewHtml = computed(() =>
        clozePreview(this.sq().clozeTestAnswer?.question ?? '', this.clozeAnswer()),
    );

    readonly sq = computed(() => {
        // Return the original object directly – no spread – so child-component mutations
        // (e.g. answerChanged, Object.assign for null essayAnswer) are visible to the
        // save-all methods that iterate exam.examSections[].sectionQuestions.
        return this.question() as Omit<ExaminationQuestion, 'essayAnswer'> & { essayAnswer: EssayAnswer };
    });

    readonly questionTitle = computed(() => {
        // Extract plain text from HTML for aria-label (screen readers need plain text, not HTML).
        // A cloze question's text comes with the answer (blanks as inputs); question.question is null.
        const sq = this.sq();
        const html = sq.question.type === 'ClozeTestQuestion' ? sq.clozeTestAnswer?.question : sq.question.question;
        if (!html) return '';
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        return doc.documentElement.innerText;
    });

    private readonly Examination = inject(ExaminationService);
    private readonly Attachment = inject(AttachmentService);
    private readonly translate = inject(TranslateService);

    parseAriaLabel(expanded: string): string {
        return `${this.translate.instant(expanded)} ${this.translate.instant('i18n_question')} ${this.questionTitle()}`;
    }

    toggleExpanded() {
        this.expanded.update((v) => !v);
    }

    answered(answer: { id: string; value: string }) {
        const { id, value } = answer;
        const currentSq = this.sq();
        if (currentSq.clozeTestAnswer) {
            this.clozeAnswer.update((current) => ({
                ...current,
                [id]: value,
            }));
            currentSq.clozeTestAnswer.answer = JSON.stringify(this.clozeAnswer());
            this.Examination.setAnswerStatus(currentSq);
        }
    }

    downloadQuestionAttachment() {
        const currentExam = this.exam();
        const currentSq = this.sq();
        if (currentExam) {
            if (currentExam.external) {
                this.Attachment.downloadExternalQuestionAttachment(currentExam, currentSq);
            } else if (this.isCollaborative()) {
                this.Attachment.downloadCollaborativeQuestionAttachment(currentExam.id, currentSq);
            } else {
                this.Attachment.downloadQuestionAttachment(currentSq.question);
            }
        } else {
            console.error('Cannot retrieve attachment without exam.');
        }
    }

    isAnswered() {
        return this.Examination.isAnswered(this.sq());
    }
}
