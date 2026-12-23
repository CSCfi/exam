// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { vi } from 'vitest';
import { ReservationDetailsComponent } from './reservation-details.component';
import type { AnyReservation } from './reservation.model';
import { ReservationService } from './reservation.service';

describe('ReservationDetailsComponent', () => {
    let component: ReservationDetailsComponent;

    // The component types these as full reservations, tests only fill in what the predicates read
    const reservation = (
        state: string,
        endAt: string,
        extras: Record<string, unknown> = {},
    ): Parameters<ReservationDetailsComponent['canChangeMachine']>[0] =>
        ({
            id: 1,
            endAt,
            enrolment: { noShow: false, exam: { state, implementation: 'AQUARIUM' } },
            ...extras,
        }) as unknown as Parameters<ReservationDetailsComponent['canChangeMachine']>[0];

    const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const past = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withXhr()),
                provideHttpClientTesting(),
                { provide: ReservationService, useValue: { printExamState: vi.fn() } },
                { provide: TranslateService, useValue: { instant: (k: string) => k } },
                { provide: ToastService, useValue: { info: vi.fn(), error: vi.fn() } },
            ],
        });
        component = TestBed.runInInjectionContext(() => new ReservationDetailsComponent());
    });

    afterEach(() => TestBed.resetTestingModule());

    describe('canChangeMachine', () => {
        it('should allow changing machine for an upcoming aquarium reservation', () => {
            expect(component.canChangeMachine(reservation('PUBLISHED', future))).toBe(true);
        });

        it('should not allow changing machine for a past reservation', () => {
            expect(component.canChangeMachine(reservation('PUBLISHED', past))).toBe(false);
        });

        it('should not allow changing machine for a no-show', () => {
            const r = reservation('PUBLISHED', future, {
                enrolment: { noShow: true, exam: { state: 'PUBLISHED', implementation: 'AQUARIUM' } },
            });
            expect(component.canChangeMachine(r)).toBe(false);
        });

        it('should never allow changing machine of a visiting student reservation', () => {
            const inbound = reservation('EXTERNAL_UNFINISHED', future, { externalUserRef: 'student@other.org' });
            expect(component.canChangeMachine(inbound)).toBe(false);
            expect(component.canChangeMachine(reservation('EXTERNAL_UNFINISHED', past))).toBe(false);
        });

        it('should never allow changing machine of a reservation held in another institution', () => {
            const outbound = reservation('PUBLISHED', future, { externalReservation: { roomName: 'Room X' } });
            expect(component.canChangeMachine(outbound)).toBe(false);
        });
    });

    describe('canRemoveReservation', () => {
        it('should allow removing an upcoming visiting student reservation', () => {
            expect(component.canRemoveReservation(reservation('EXTERNAL_UNFINISHED', future))).toBe(true);
        });

        it('should not allow removing a past reservation', () => {
            expect(component.canRemoveReservation(reservation('EXTERNAL_UNFINISHED', past))).toBe(false);
        });
    });

    describe('hasAvailableActions', () => {
        it('should offer no actions at all for a past unused visiting student reservation', () => {
            const r = reservation('EXTERNAL_UNFINISHED', past, { externalUserRef: 'student@other.org' });
            expect(component.hasAvailableActions(r)).toBe(false);
        });

        it('should offer cancellation only for an upcoming visiting student reservation', () => {
            const r = reservation('EXTERNAL_UNFINISHED', future, { externalUserRef: 'student@other.org' });
            expect(component.canRemoveReservation(r)).toBe(true);
            expect(component.canChangeMachine(r)).toBe(false);
        });
    });
});

describe('ReservationDetailsComponent paging', () => {
    const cancelReservation = vi.fn(() => of({}));
    const rows = (count: number) =>
        Array.from({ length: count }, (_, i) => ({
            id: i + 1,
            startAt: '2026-05-01T09:00:00Z',
            endAt: '2026-05-01T10:00:00Z',
            startOrd: count - i,
            userAggregate: `Student ${String(i).padStart(3, '0')}`,
            enrolment: {
                exam: { name: 'Exam', state: 'PUBLISHED', implementation: 'AQUARIUM', examOwners: [], course: null },
            },
        })) as unknown as AnyReservation[];

    const setup = (count: number) => {
        TestBed.configureTestingModule({
            imports: [ReservationDetailsComponent, TranslateModule.forRoot()],
            providers: [
                provideHttpClient(withXhr()),
                provideHttpClientTesting(),
                provideRouter([]),
                {
                    provide: ReservationService,
                    useValue: { printExamState: () => 'PUBLISHED', cancelReservation$: cancelReservation },
                },
                { provide: ToastService, useValue: { info: vi.fn(), error: vi.fn() } },
            ],
        });
        const fixture = TestBed.createComponent(ReservationDetailsComponent);
        fixture.componentRef.setInput('reservations', rows(count));
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;
        const names = () =>
            Array.from(element.querySelectorAll('tbody tr td:first-child span:first-child'), (td) =>
                td.textContent?.trim(),
            );
        const press = (label: string) => {
            element.querySelector<HTMLButtonElement>(`xm-paginator button[aria-label="${label}"]`)?.click();
            fixture.detectChanges();
        };
        return { fixture, component: fixture.componentInstance, element, names, press };
    };

    afterEach(() => TestBed.resetTestingModule());

    it('should sort all reservations and show them a page at a time', () => {
        const { fixture, component, names, press } = setup(61);
        // Earliest first
        expect(names()).toHaveLength(30);
        expect(names()[0]).toBe('Student 060');

        press('i18n_next_page');
        press('i18n_next_page');
        expect(names()).toEqual(['Student 000']);

        component.setPredicate('userAggregate');
        fixture.detectChanges();
        expect(component.currentPage()).toBe(0);
        expect(names()[0]).toBe('Student 000');
    });

    it('should have no pages when everything fits on one', () => {
        const { element, names } = setup(30);
        expect(names()).toHaveLength(30);
        expect(element.querySelector('xm-paginator')).toBeNull();
    });

    it('should let more reservations be shown at a time', () => {
        const { fixture, element, names, press } = setup(61);
        press('i18n_next_page');
        const select = element.querySelector('#reservations-page-size') as HTMLSelectElement;
        select.value = '100';
        select.dispatchEvent(new Event('change'));
        fixture.detectChanges();
        expect(names()).toHaveLength(61);
        expect(element.querySelector('xm-paginator')).toBeNull();
    });

    it('should stay on the page after a removal unless the page goes away', () => {
        const { fixture, component, names, press } = setup(62);
        press('i18n_next_page');
        press('i18n_next_page');
        expect(names()).toHaveLength(2);

        component.removeReservation(component.pagedReservations()[0]);
        fixture.detectChanges();
        expect(component.currentPage()).toBe(2);
        expect(names()).toHaveLength(1);

        component.removeReservation(component.pagedReservations()[0]);
        fixture.detectChanges();
        expect(component.currentPage()).toBe(1);
        expect(names()).toHaveLength(30);
    });

    it('should start another search from the first page', () => {
        const { fixture, component, press } = setup(61);
        press('i18n_next_page');
        expect(component.currentPage()).toBe(1);
        fixture.componentRef.setInput('reservations', rows(90));
        fixture.detectChanges();
        expect(component.currentPage()).toBe(0);
    });
});
