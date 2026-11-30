// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { Component, inject, output, signal } from '@angular/core';
import { FormField, form } from '@angular/forms/signals';
import { TranslateModule } from '@ngx-translate/core';
import type { User } from 'src/app/session/session.model';
import { SessionService } from 'src/app/session/session.service';
import { PageContentComponent } from 'src/app/shared/components/page-content.component';
import { PageHeaderComponent } from 'src/app/shared/components/page-header.component';

@Component({
    selector: 'xm-dev-login',
    template: `
        <xm-page-header text="i18n_login" />
        <xm-page-content [content]="content" />
        <ng-template #content>
            <form class="xm-stack" (submit)="login($event, false)">
                <div>
                    <label class="form-label" for="uname">{{ 'i18n_username' | translate }}</label>
                    <input
                        id="uname"
                        class="form-control login-field"
                        type="text"
                        placeholder="{{ 'i18n_username' | translate }}"
                        [formField]="loginForm.username"
                        (keydown.enter)="login($event, true)"
                    />
                </div>
                <div>
                    <label class="form-label" for="pwd">{{ 'i18n_password' | translate }}</label>
                    <input
                        id="pwd"
                        class="form-control login-field"
                        type="password"
                        placeholder="{{ 'i18n_password' | translate }}"
                        [formField]="loginForm.password"
                        (keydown.enter)="login($event, true)"
                    />
                </div>
                <button type="submit" class="xm-btn xm-btn-primary login-button" id="submit">
                    {{ 'i18n_login' | translate }}
                </button>
            </form>
        </ng-template>
    `,
    styles: `
        // About as wide as the former quarter of a wide screen, the full width on phones
        .login-field {
            max-width: 20.5rem;
        }
        .login-button {
            align-self: start;
        }
    `,
    imports: [FormField, TranslateModule, PageHeaderComponent, PageContentComponent],
})
export class DevLoginComponent {
    readonly loggedIn = output<User>();

    readonly loginForm = form(signal({ username: '', password: '' }));

    private readonly Session = inject(SessionService);

    login(event: Event, blur: boolean) {
        if (blur) (event.target as HTMLElement).blur();
        this.Session.login$(this.loginForm.username().value(), this.loginForm.password().value()).subscribe({
            next: (user) => this.loggedIn.emit(user),
            error: (err) => console.error(JSON.stringify(err)),
        });
    }
}
