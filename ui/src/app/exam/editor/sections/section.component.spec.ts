// SPDX-FileCopyrightText: 2024 The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import type { ExamSection } from 'src/app/exam/exam.model';
import { ExamService } from 'src/app/exam/exam.service';
import { QuestionScoringService } from 'src/app/question/question-scoring.service';
import type { ExamSectionQuestion } from 'src/app/question/question.model';
import { ConfirmationDialogService } from 'src/app/shared/dialogs/confirmation-dialog.service';
import { ModalService } from 'src/app/shared/dialogs/modal.service';
import { FileService } from 'src/app/shared/file/file.service';
import { vi } from 'vitest';
import { SectionComponent } from './section.component';

describe('SectionComponent lottery', () => {
    let http: HttpTestingController;
    let emitted: ExamSection[];

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [SectionComponent, TranslateModule.forRoot()],
            providers: [
                provideZonelessChangeDetection(),
                provideHttpClient(),
                provideHttpClientTesting(),
                { provide: ToastrService, useValue: { info: vi.fn(), error: vi.fn() } },
                { provide: ConfirmationDialogService, useValue: {} },
                { provide: ModalService, useValue: {} },
                { provide: FileService, useValue: {} },
                { provide: ExamService, useValue: {} },
                { provide: QuestionScoringService, useValue: { calculateMaxScore: (q: { max: number }) => q.max } },
            ],
        });
        TestBed.overrideComponent(SectionComponent, { set: { imports: [], template: '' } });
        http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    const create = (lotteryOn: boolean, points: number[]) => {
        const fixture = TestBed.createComponent(SectionComponent);
        fixture.componentRef.setInput('section', {
            id: 2,
            name: 'Basics',
            lotteryOn,
            lotteryItemCount: 1,
            sectionQuestions: points.map((max, i) => ({ id: i + 1, max }) as unknown as ExamSectionQuestion),
        } as ExamSection);
        fixture.componentRef.setInput('examId', 7);
        emitted = [];
        fixture.componentInstance.updated.subscribe((s) => emitted.push(s));
        fixture.detectChanges();
        return fixture;
    };

    it('should switch off even when the question points do not match', () => {
        const fixture = create(true, [2, 3]);
        const component = fixture.componentInstance;
        expect(component.sectionForm.lotteryOn().disabled()).toBe(false);
        component.sectionForm.lotteryOn().value.set(false);

        component.toggleLottery();
        const req = http.expectOne('/app/exams/7/sections/2');
        expect(req.request.body).toMatchObject({ lotteryOn: false });
        req.flush({});

        fixture.componentRef.setInput('section', emitted.at(-1));
        expect(component.sectionForm.lotteryOn().disabled()).toBe(true);
    });

    it('should not switch on when the question points do not match', () => {
        const component = create(false, [2, 3]).componentInstance;
        expect(component.sectionForm.lotteryOn().disabled()).toBe(true);
        component.sectionForm.lotteryOn().value.set(true);

        component.toggleLottery();

        expect(component.sectionForm.lotteryOn().value()).toBe(false);
        expect(emitted.at(-1)?.lotteryOn).toBe(false);
    });
});
