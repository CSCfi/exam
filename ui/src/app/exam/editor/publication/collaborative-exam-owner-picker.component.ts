// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { HttpClient } from '@angular/common/http';
import { Component, inject, input, signal } from '@angular/core';
import { email, form, FormField } from '@angular/forms/signals';
import { NgbPopover } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule } from '@ngx-translate/core';
import { ExamTabService } from 'src/app/exam/editor/exam-tabs.service';
import type { Exam } from 'src/app/exam/exam.model';
import type { User } from 'src/app/session/session.model';
import { SessionService } from 'src/app/session/session.service';
import { ToastService } from 'src/app/shared/toast/toast.service';

@Component({
    selector: 'xm-collaborative-exam-owner-selector',
    template: `
        <div class="xm-form-row">
            <span>
                {{ 'i18n_exam_owners' | translate }}
                <sup
                    ngbPopover="{{ 'i18n_exam_owner_description' | translate }}"
                    popoverTitle="{{ 'i18n_instructions' | translate }}"
                    triggers="mouseenter:mouseleave"
                    ><img src="/assets/images/icon_tooltip.svg" alt=""
                /></sup>
            </span>
            <div class="input-group editor-field">
                <input
                    type="email"
                    placeholder="{{ 'i18n_write_exam_owner_email' | translate }}"
                    class="form-control"
                    [formField]="ownerForm.email"
                />
                <button
                    type="button"
                    [disabled]="!ownerForm.email().value() || ownerForm.email().invalid() || !user.isAdmin"
                    (click)="addOwner()"
                    class="input-group-text xm-btn xm-btn-primary"
                >
                    {{ 'i18n_add' | translate }}
                </button>
            </div>
            <div class="xm-stack xm-gap-2">
                @for (owner of exam().examOwners; track owner) {
                    <div class="person-row">
                        <small>{{ owner.email }}</small>
                        <button
                            type="button"
                            class="xm-btn xm-btn-danger xm-btn-outline xm-btn-sm"
                            (click)="removeOwner(owner.id)"
                            [hidden]="!user.isAdmin"
                            [ariaLabel]="owner.email"
                        >
                            {{ 'i18n_remove' | translate }}
                        </button>
                    </div>
                }
            </div>
        </div>
    `,
    imports: [NgbPopover, FormField, TranslateModule],
    styleUrls: ['../../exam.shared.scss'],
})
export class CollaborativeExamOwnerSelectorComponent {
    readonly exam = input.required<Exam>();

    readonly ownerForm = form(signal({ email: '' }), (path) => {
        email(path.email);
    });
    readonly user: User;

    private readonly http = inject(HttpClient);
    private readonly toast = inject(ToastService);
    private readonly Session = inject(SessionService);
    private readonly ExamTabs = inject(ExamTabService);

    constructor() {
        this.user = this.Session.getUser();
    }

    addOwner = () => {
        const currentExam = this.exam();
        const owners = currentExam.examOwners ?? [];
        const emailValue = this.ownerForm.email().value();
        const exists = owners.some((o) => o.email === emailValue);
        if (!exists) {
            this.http.post<User>(`/app/iop/exams/${currentExam.id}/owners`, { email: emailValue }).subscribe({
                next: (user) => {
                    this.ExamTabs.setExam({ ...currentExam, examOwners: [...owners, user] });
                    this.ownerForm.email().value.set('');
                },
                error: (err) => this.toast.error(err),
            });
        }
    };

    removeOwner = (id: number) => {
        const currentExam = this.exam();
        const owners = currentExam.examOwners ?? [];
        this.http.delete(`/app/iop/exams/${currentExam.id}/owners/${id}`).subscribe({
            next: () => {
                this.ExamTabs.setExam({
                    ...currentExam,
                    examOwners: owners.filter((o) => o.id !== id),
                });
            },
            error: (err) => this.toast.error(err),
        });
    };
}
