// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { LowerCasePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgbDropdownModule } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ExamEnrolment } from 'src/app/enrolment/enrolment.model';
import { RoomTimePipe } from 'src/app/reservation/room-time.pipe';
import { CourseCodeComponent } from 'src/app/shared/miscellaneous/course-code.component';
import { PaginatorComponent } from 'src/app/shared/paginator/paginator.component';
import { OrderByPipe } from 'src/app/shared/sorting/order-by.pipe';
import { TableSortComponent } from 'src/app/shared/sorting/table-sort.component';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { TeacherListComponent } from 'src/app/shared/user/teacher-list.component';
import type { AnyReservation, Reservation } from './reservation.model';
import { ReservationService } from './reservation.service';

type ReservationDetail = Reservation & { org: { name: string; code: string }; userAggregate: string };

@Component({
    selector: 'xm-reservation-details',
    templateUrl: './reservation-details.component.html',
    imports: [
        TableSortComponent,
        RouterLink,
        CourseCodeComponent,
        TeacherListComponent,
        LowerCasePipe,
        RoomTimePipe,
        TranslateModule,
        NgbDropdownModule,
        PaginatorComponent,
    ],
    styles: `
        .wrap {
            white-space: wrap !important;
        }
        .reservation-paging {
            margin-block: var(--xm-space-4);
        }
    `,
})
export class ReservationDetailsComponent {
    readonly reservations = input<AnyReservation[]>([]);
    readonly isAdminView = input(false);
    readonly isSupportView = input(false);

    readonly predicate = signal('startOrd');
    // Earliest first, so the default day view reads as that day's schedule (as in 6.x)
    readonly reverse = signal(false);
    readonly fixedReservations = linkedSignal<ReservationDetail[]>(() => this.reservations() as ReservationDetail[]);

    readonly pageSizes = [30, 50, 100, 250];
    readonly pageSize = signal(this.pageSizes[0]);
    readonly sortedReservations = computed(() =>
        this.orderBy.transform(this.fixedReservations(), this.predicate(), this.reverse()),
    );
    // Another search starts from the first page, removing a reservation or changing its machine does not
    readonly selectedPage = linkedSignal({ source: this.reservations, computation: () => 0 });
    // The last page may go away along with its last reservation
    readonly currentPage = computed(() =>
        Math.min(this.selectedPage(), Math.max(0, Math.ceil(this.fixedReservations().length / this.pageSize()) - 1)),
    );
    readonly pagedReservations = computed(() => {
        const start = this.currentPage() * this.pageSize();
        return this.sortedReservations().slice(start, start + this.pageSize());
    });

    private readonly orderBy = new OrderByPipe();
    private readonly http = inject(HttpClient);
    private readonly translate = inject(TranslateService);
    private readonly toast = inject(ToastService);
    private readonly Reservation = inject(ReservationService);

    printExamState(reservation: Reservation) {
        return this.Reservation.printExamState(reservation);
    }

    getStateClass(reservation: Reservation) {
        const state = this.printExamState(reservation);
        if (state === 'NO_SHOW') {
            return 'xm-text-danger';
        }
        return state === 'REVIEW' ? 'xm-text-success' : '';
    }

    removeReservation(reservation: ReservationDetail) {
        this.Reservation.cancelReservation$(reservation).subscribe(() => {
            const currentReservations = this.fixedReservations();
            const updated = currentReservations.filter((r) => r.id !== reservation.id);
            this.fixedReservations.set(updated);
            this.toast.info(this.translate.instant('i18n_reservation_removed'));
        });
    }

    permitRetrial(enrolment: ExamEnrolment) {
        this.http.put(`/app/enrolments/${enrolment.id}/retrial`, {}).subscribe({
            next: () => {
                enrolment.retrialPermitted = true;
                this.toast.info(this.translate.instant('i18n_retrial_permitted'));
            },
            error: (err) => this.toast.error(err),
        });
    }

    reservationIsInPast(reservation: Reservation): boolean {
        return new Date(reservation.endAt) < new Date();
    }

    changeReservationMachine(reservation: Reservation) {
        // Update the reservation in the local array after the modal closes
        // The service updates the reservation object, but we need to trigger change detection
        // by updating the array reference
        this.Reservation.changeMachine$(reservation).subscribe((updatedReservation) => {
            if (updatedReservation) {
                const currentReservations = this.fixedReservations();
                const updatedReservations = currentReservations.map((r) =>
                    r.id === reservation.id ? { ...r, ...updatedReservation } : r,
                );
                this.fixedReservations.set(updatedReservations);
            }
        });
    }

    canRemoveReservation(r: ReservationDetail): boolean {
        const isExternalUnfinished = r.enrolment.exam.state === 'EXTERNAL_UNFINISHED';
        const isPublishedAquarium =
            r.enrolment.exam.state === 'PUBLISHED' && r.enrolment.exam.implementation === 'AQUARIUM';
        return (isPublishedAquarium || isExternalUnfinished) && !r.enrolment.noShow && !this.reservationIsInPast(r);
    }

    canPermitRetrial(r: ReservationDetail): boolean {
        return r.enrolment.exam.state === 'ABORTED' && r.enrolment.exam.executionType.type === 'PUBLIC';
    }

    // Machines of IOP reservations are not ours to reassign, no matter when they take place
    canChangeMachine(r: ReservationDetail): boolean {
        const isPublishedAquarium =
            r.enrolment.exam.state === 'PUBLISHED' && r.enrolment.exam.implementation === 'AQUARIUM';
        return (
            isPublishedAquarium &&
            !r.externalReservation &&
            !r.externalUserRef &&
            !r.enrolment.noShow &&
            !this.reservationIsInPast(r)
        );
    }

    hasAvailableActions(r: ReservationDetail): boolean {
        return this.canRemoveReservation(r) || this.canPermitRetrial(r) || this.canChangeMachine(r);
    }

    setPageSize(event: Event) {
        this.pageSize.set(Number((event.target as HTMLSelectElement).value));
        this.selectedPage.set(0);
    }

    setPredicate(predicate: string) {
        this.selectedPage.set(0);
        if (this.predicate() === predicate) {
            this.reverse.update((v) => !v);
        } else {
            // Another column starts over from ascending rather than inheriting this one's direction
            this.predicate.set(predicate);
            this.reverse.set(false);
        }
    }
}
