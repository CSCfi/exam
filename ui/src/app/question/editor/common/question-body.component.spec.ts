// SPDX-FileCopyrightText: 2024 The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, FormGroup, FormGroupDirective, ReactiveFormsModule } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import type { ReverseQuestion } from 'src/app/question/question.model';
import { QuestionService } from 'src/app/question/question.service';
import { QuestionBodyComponent } from './question-body.component';
import { EssayComponent } from './types/essay.component';

describe('QuestionBodyComponent max score', () => {
    let parent: FormGroup;

    beforeEach(() => {
        parent = new FormGroup({});
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                provideZonelessChangeDetection(),
                { provide: FormGroupDirective, useValue: { form: parent } },
                {
                    provide: QuestionService,
                    useValue: { areNewFeaturesEnabled$: () => of({ multichoiceFeaturesOn: true }) },
                },
            ],
        });
        // The essay editor also switches the max score control on and off
        TestBed.overrideComponent(QuestionBodyComponent, {
            set: {
                imports: [ReactiveFormsModule, EssayComponent],
                template: `<div [formGroup]="questionBodyForm">
                    @if (questionType() === 'EssayQuestion') {
                        <xm-essay [question]="question()" [lotteryOn]="lotteryOn()" />
                    }
                </div>`,
            },
        });
    });

    const maxScore = (type: string, lotteryOn: boolean) => {
        const fixture = TestBed.createComponent(QuestionBodyComponent);
        fixture.componentRef.setInput('question', {
            id: 1,
            type,
            defaultMaxScore: 3,
            defaultEvaluationType: 'Points',
            options: [],
            examSectionQuestions: [],
        } as unknown as ReverseQuestion);
        fixture.componentRef.setInput('lotteryOn', lotteryOn);
        // Stands in for the other parts of the form: a group with nothing enabled reports all its values
        fixture.componentInstance.questionBodyForm.addControl('baseInformation', new FormControl('text'));
        fixture.detectChanges();
        return fixture.componentInstance.questionBodyForm.get('defaultMaxScore')!;
    };

    for (const type of ['EssayQuestion', 'ClozeTestQuestion', 'MultipleChoiceQuestion', 'LtiQuestion']) {
        it(`should be locked while the lottery is on for ${type}`, () => {
            const control = maxScore(type, true);
            expect(control.disabled).toBe(true);
            expect(control.value).toBe(3);
            // Left out of the form value, so saving falls back to the stored score
            expect(parent.value.questionBody?.defaultMaxScore).toBeUndefined();
        });

        it(`should be editable without the lottery for ${type}`, () => {
            expect(maxScore(type, false).enabled).toBe(true);
        });
    }
});
