// SPDX-FileCopyrightText: 2026 The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { CommonModule, DatePipe } from '@angular/common';
import { Component, computed, ElementRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { NgbDropdownModule, NgbTypeaheadModule, NgbTypeaheadSelectItemEvent } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DateTime } from 'luxon';
import { combineLatest, forkJoin, merge, Observable, of, Subject } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import { CoursePickerService } from 'src/app/exam/editor/common/course-picker.service';
import {
    type CollaborativeExam,
    type Course,
    type Exam,
    type ExamExecutionType,
    type Implementation,
} from 'src/app/exam/exam.model';
import { ExamService } from 'src/app/exam/exam.service';
import { ReservationService, Selection } from 'src/app/reservation/reservation.service';
import type { User } from 'src/app/session/session.model';
import { PageContentComponent } from 'src/app/shared/components/page-content.component';
import { PageHeaderComponent } from 'src/app/shared/components/page-header.component';
import { DatePickerComponent } from 'src/app/shared/date/date-picker.component';
import { FileService } from 'src/app/shared/file/file.service';
import { CommonExamService } from 'src/app/shared/miscellaneous/common-exam.service';
import { DropdownSelectComponent } from 'src/app/shared/select/dropdown-select.component';
import { Option } from 'src/app/shared/select/select.model';

interface ReportRow {
    firstName: string;
    lastName: string;
    studentEmail: string;
    eppn: string;
    studentNumber: string;
    courseCode: string;
    courseName: string;
    examName: string;
    teachers: string;
    reservationStart: string;
    reservationEnd: string;
    participationStart: string;
    participationEnd: string;
    participationDuration: string;
    assessmentStatus: string;
    gradeScale: string;
    grade: string;
    assessmentDate: string;
    assessmentDateLocked: string;
    additionalInfo: string;
    examId: string;
    score: string;
    language: string;
    organisation: string;
    examType: string;
    examMethod: string;
}

@Component({
    selector: 'xm-reports-v2',
    standalone: true,
    imports: [
        CommonModule,
        TranslateModule,
        NgbTypeaheadModule,
        NgbDropdownModule,
        DatePickerComponent,
        DropdownSelectComponent,
        PageHeaderComponent,
        PageContentComponent,
    ],
    providers: [DatePipe],
    templateUrl: './reports-v2.component.html',
    styleUrl: './reports-v2.component.scss',
})
export class ReportsV2Component {
    readonly dateTodayAsString = new Date().toISOString();
    readonly studentInput = viewChild.required<ElementRef>('studentInput');
    readonly examInput = viewChild.required<ElementRef>('examInput');
    readonly teacherInput = viewChild.required<ElementRef>('teacherInput');
    readonly courseInput = viewChild.required<ElementRef>('courseInput');

    readonly student = signal<User | undefined>(undefined);
    readonly exam = signal<Exam | CollaborativeExam | undefined>(undefined);
    readonly teacher = signal<User | undefined>(undefined);
    readonly course = signal<Course | undefined>(undefined);
    readonly startDate = signal<Date | null>(null);
    readonly endDate = signal<Date | null>(null);
    readonly status = signal('');
    readonly examType = signal('');
    readonly examMethod = signal('');
    readonly eppn = signal('');
    readonly studentNumber = signal('');
    readonly email = signal('');
    readonly visibleColumns = signal<string[]>([]);
    readonly columnSearchTerms = signal<Record<string, string>>({});
    readonly sortColumn = signal<keyof ReportRow | undefined>(undefined);
    readonly sortDirection = signal<'asc' | 'desc'>('asc');

    readonly statusOptions = signal<Option<string, string>[]>([]);
    readonly examTypeOptions = signal<Option<string, string>[]>([]);
    readonly examMethodOptions = signal<Option<string, string>[]>([]);
    readonly columnOptions = signal<Option<string, string>[]>([]);
    readonly reportData = signal<ReportRow[]>([]);

    readonly sortedReportData = computed(() => {
        const data = this.reportData();
        const searchTerms = this.normalizedColumnSearchTerms();
        const filteredData = data.filter((row) =>
            searchTerms.every(([column, term]) => this.displayValue(row, column).toLowerCase().includes(term)),
        );
        const column = this.sortColumn();
        const direction = this.sortDirection();

        if (!column) {
            return filteredData;
        }

        return [...filteredData].sort((a, b) => {
            const valA = a[column] ?? '';
            const valB = b[column] ?? '';

            if (valA < valB) {
                return direction === 'asc' ? -1 : 1;
            }
            if (valA > valB) {
                return direction === 'asc' ? 1 : -1;
            }
            return 0;
        });
    });

    private readonly normalizedColumnSearchTerms = computed(() =>
        Object.entries(this.columnSearchTerms()).flatMap(([column, term]) => {
            const normalizedTerm = term.trim().toLowerCase();
            return normalizedTerm ? [[column, normalizedTerm] as const] : [];
        }),
    );

    private readonly columnSearchFocus = new Map<string, Subject<string>>();
    private readonly columnSearchTypeaheads = new Map<string, (text$: Observable<string>) => Observable<string[]>>();
    private readonly Reservation = inject(ReservationService);
    private readonly CommonExam = inject(CommonExamService);
    private readonly Exam = inject(ExamService);
    private readonly CoursePicker = inject(CoursePickerService);
    private readonly Files = inject(FileService);
    private readonly translate = inject(TranslateService);

    constructor() {
        const statuses = [
            'REVIEW',
            'REVIEW_STARTED',
            'GRADED',
            'GRADED_LOGGED',
            'REJECTED',
            'ARCHIVED',
            'STUDENT_STARTED',
            'PUBLISHED',
            'ABORTED',
            'NO_SHOW',
        ];

        this.statusOptions.set(
            statuses.map((s) => ({
                id: s,
                value: s,
                label: `i18n_exam_status_${s.toLowerCase()}`,
            })),
        );

        const examTypes = ['PUBLIC', 'PRIVATE', 'MATURITY', 'PRINTOUT'];

        this.examTypeOptions.set(
            examTypes.map((t) => ({
                id: t,
                value: t,
                label: this.Exam.getExecutionTypeTranslation({ type: t } as ExamExecutionType),
            })),
        );

        const examMethods: Implementation[] = ['AQUARIUM', 'CLIENT_AUTH', 'WHATEVER'];

        this.examMethodOptions.set(
            examMethods.map((m) => ({
                id: m,
                value: m,
                label: this.CommonExam.getExamImplementationTranslation(m),
            })),
        );

        const columns = [
            { id: 'firstName', label: 'i18n_firstname' },
            { id: 'lastName', label: 'i18n_lastname' },
            { id: 'studentEmail', label: 'i18n_email' },
            { id: 'eppn', label: 'i18n_eppn' },
            { id: 'studentNumber', label: 'i18n_student_number' },
            { id: 'courseCode', label: 'i18n_course_code' },
            { id: 'courseName', label: 'i18n_course_name' },
            { id: 'examName', label: 'i18n_exam_name' },
            { id: 'teachers', label: 'i18n_exam_owners' },
            { id: 'reservationStart', label: 'i18n_reservation_start' },
            { id: 'reservationEnd', label: 'i18n_reservation_end' },
            { id: 'participationStart', label: 'i18n_participation_start' },
            { id: 'participationEnd', label: 'i18n_participation_end' },
            { id: 'participationDuration', label: 'i18n_participation_duration' },
            { id: 'assessmentStatus', label: 'i18n_exam_state' },
            { id: 'gradeScale', label: 'i18n_grade_scale' },
            { id: 'grade', label: 'i18n_grade' },
            { id: 'assessmentDate', label: 'i18n_assessment_date' },
            { id: 'assessmentDateLocked', label: 'i18n_assessment_date_locked' },
            { id: 'examId', label: 'i18n_exam_id' },
            { id: 'score', label: 'i18n_total_score' },
            { id: 'language', label: 'i18n_language' },
            { id: 'organisation', label: 'i18n_faculty_name' },
            { id: 'additionalInfo', label: 'i18n_locked_assessment_additional_info' },
            { id: 'examType', label: 'i18n_exam_type' },
            { id: 'examMethod', label: 'i18n_exam_method' },
        ];

        this.columnOptions.set(columns);
        this.visibleColumns.set(columns.map((c) => c.id));

        combineLatest([
            toObservable(this.student),
            toObservable(this.exam),
            toObservable(this.teacher),
            toObservable(this.course),
            toObservable(this.startDate),
            toObservable(this.endDate),
            toObservable(this.status),
            toObservable(this.examType),
            toObservable(this.examMethod),
            toObservable(this.eppn),
            toObservable(this.studentNumber),
            toObservable(this.email),
        ])
            .pipe(
                debounceTime(300),
                switchMap(() => {
                    if (!this.isAnyFilterActive()) {
                        this.reportData.set([]);
                        return of([]);
                    }

                    const currentStudent = this.student();
                    const currentExam = this.exam();
                    const currentTeacher = this.teacher();
                    const currentCourse = this.course();
                    const currentStartDate = this.startDate();
                    const currentEndDate = this.endDate();
                    const currentStatus = this.status();
                    const currentEppn = this.eppn().toLowerCase();
                    const currentStudentNumber = this.studentNumber().toLowerCase();
                    const currentEmail = this.email().toLowerCase();

                    const params: Selection = {
                        ...(currentStudent?.id && { studentId: currentStudent.id.toString() }),
                        ...(currentTeacher?.id && { ownerId: currentTeacher.id.toString() }),
                        ...(currentExam?.id && { examId: currentExam.id.toString() }),
                        ...(currentStatus && { state: currentStatus }),
                    };

                    if (currentStartDate) {
                        params.start = DateTime.fromJSDate(currentStartDate).startOf('day').toISO() || '';
                    }
                    if (currentEndDate) {
                        params.end = DateTime.fromJSDate(currentEndDate).endOf('day').toISO() || '';
                    }

                    return this.Reservation.listReservations$(params).pipe(
                        map((reservations) => {
                            const examTypeFilter = this.examType();
                            const examMethodFilter = this.examMethod();

                            return reservations
                                .filter((r) => {
                                    const exam = (r.enrolment?.exam.parent || r.enrolment?.exam) as Exam;
                                    if (!exam) return false;
                                    const status = this.Reservation.printExamState(r);
                                    if (
                                        status === 'DELETED' ||
                                        exam.state === 'DELETED' ||
                                        r.enrolment?.exam?.state === 'DELETED' ||
                                        r.enrolment?.exam?.parent?.state === 'DELETED'
                                    ) {
                                        return false;
                                    }

                                    const matchCourse = !currentCourse || exam.course?.id === currentCourse.id;
                                    const executionType = exam?.executionType;
                                    const implementation = exam?.implementation;
                                    const matchExamType = !examTypeFilter || executionType?.type === examTypeFilter;
                                    const matchExamMethod = !examMethodFilter || implementation === examMethodFilter;

                                    const matchEppn = !currentEppn || r.user?.eppn?.toLowerCase().includes(currentEppn);
                                    const matchStudentNumber =
                                        !currentStudentNumber ||
                                        r.user?.userIdentifier?.toLowerCase().includes(currentStudentNumber);
                                    const matchEmail =
                                        !currentEmail || r.user?.email?.toLowerCase().includes(currentEmail);

                                    return (
                                        matchCourse &&
                                        matchExamType &&
                                        matchExamMethod &&
                                        matchEppn &&
                                        matchStudentNumber &&
                                        matchEmail
                                    );
                                })
                                .map((r) => {
                                    const enrolment = r.enrolment;
                                    const exam = (enrolment?.exam.parent || enrolment?.exam) as Exam;
                                    const participation = r.participation;
                                    const executionType = exam?.executionType;
                                    const implementation = exam?.implementation;

                                    return {
                                        firstName: r.user?.firstName ?? r.externalUserRef ?? '',
                                        lastName: r.user?.lastName ?? '',
                                        studentEmail: r.user?.email ?? '',
                                        eppn: r.user?.eppn ?? '',
                                        studentNumber: r.user?.userIdentifier ?? '',
                                        courseCode: exam?.course?.code ?? '',
                                        courseName: exam?.course?.name ?? '',
                                        examName: exam?.name ?? '',
                                        teachers:
                                            (exam?.examOwners?.length ? exam.examOwners : exam?.parent?.examOwners)
                                                ?.map((o) => `${o.firstName} ${o.lastName} (${o.email})`)
                                                .join(', ') ?? '',
                                        reservationStart: r.startAt
                                            ? DateTime.fromISO(r.startAt).toFormat('yyyy-MM-dd HH:mm')
                                            : '',
                                        reservationEnd: r.endAt
                                            ? DateTime.fromISO(r.endAt).toFormat('yyyy-MM-dd HH:mm')
                                            : '',
                                        participationStart: participation?.started
                                            ? DateTime.fromISO(participation.started).toFormat('yyyy-MM-dd HH:mm')
                                            : '',
                                        participationEnd: participation?.ended
                                            ? DateTime.fromISO(participation.ended).toFormat('yyyy-MM-dd HH:mm')
                                            : '',
                                        participationDuration: participation?.duration
                                            ? DateTime.fromISO(participation.duration).toUTC().toFormat('HH:mm:ss')
                                            : '',
                                        assessmentStatus: this.Reservation.printExamState(r),
                                        gradeScale: this.CommonExam.getScaleDisplayName(exam?.gradeScale),
                                        grade: exam?.grade?.name
                                            ? this.CommonExam.getExamGradeDisplayName(exam.grade.name)
                                            : '',
                                        assessmentDate: exam?.gradedTime
                                            ? DateTime.fromISO(exam.gradedTime as unknown as string).toFormat(
                                                  'yyyy-MM-dd HH:mm',
                                              )
                                            : '',
                                        assessmentDateLocked: exam?.examRecord?.timeStamp
                                            ? DateTime.fromISO(exam.examRecord.timeStamp).toFormat('yyyy-MM-dd HH:mm')
                                            : '',
                                        examId: exam?.id?.toString() ?? '',
                                        score: exam?.examRecord?.examScore?.examScore ?? '',
                                        language: exam?.examLanguages?.map((l) => l.name).join(', ') ?? '',
                                        organisation: exam?.organisations ?? '',
                                        additionalInfo: exam?.assessmentInfo ?? '',
                                        examType: executionType
                                            ? this.translate.instant(
                                                  this.Exam.getExecutionTypeTranslation(executionType),
                                              )
                                            : '',
                                        examMethod: implementation
                                            ? this.translate.instant(
                                                  this.CommonExam.getExamImplementationTranslation(implementation),
                                              )
                                            : '',
                                    };
                                });
                        }),
                        catchError((err) => {
                            console.error('[DEBUG_LOG] Error fetching report data:', err);
                            return of([]);
                        }),
                    );
                }),
                takeUntilDestroyed(),
            )
            .subscribe((rows) => {
                this.reportData.set(rows);
            });
    }

    studentSelected(event: NgbTypeaheadSelectItemEvent<User & { name: string }>) {
        this.student.set(event.item);
    }

    clearStudent() {
        this.student.set(undefined);
        this.studentInput().nativeElement.value = '';
    }

    examSelected(event: NgbTypeaheadSelectItemEvent<Exam | CollaborativeExam>) {
        this.exam.set(event.item);
    }

    clearExam() {
        this.exam.set(undefined);
        this.examInput().nativeElement.value = '';
    }

    teacherSelected(event: NgbTypeaheadSelectItemEvent<User & { name: string }>) {
        this.teacher.set(event.item);
    }

    clearTeacher() {
        this.teacher.set(undefined);
        this.teacherInput().nativeElement.value = '';
    }

    courseSelected(event: NgbTypeaheadSelectItemEvent<Course>) {
        this.course.set(event.item);
    }

    clearCourse() {
        this.course.set(undefined);
        this.courseInput().nativeElement.value = '';
    }

    startDateChanged(event: { date: Date | null }) {
        this.startDate.set(event.date);
    }

    toggleColumn(columnId: string | undefined) {
        if (!columnId) return;
        const current = this.visibleColumns();
        if (current.includes(columnId)) {
            this.visibleColumns.set(current.filter((c) => c !== columnId));
            this.columnSearchTerms.update((terms) => {
                const updated = { ...terms };
                delete updated[columnId];
                return updated;
            });
        } else {
            this.visibleColumns.set([...current, columnId]);
        }
    }

    showAllColumns() {
        this.visibleColumns.set(this.columnOptions().map((c) => c.id || ''));
    }

    hideAllColumns() {
        this.visibleColumns.set([]);
        this.columnSearchTerms.set({});
    }

    setColumnSearch(columnId: string | undefined, term: string) {
        if (!columnId) return;
        this.columnSearchTerms.update((terms) => ({ ...terms, [columnId]: term }));
    }

    columnSearchTypeahead(columnId: string) {
        let typeahead = this.columnSearchTypeaheads.get(columnId);
        if (!typeahead) {
            const focus$ = new Subject<string>();
            this.columnSearchFocus.set(columnId, focus$);
            typeahead = (text$) =>
                merge(text$, focus$).pipe(map((term) => this.columnSearchSuggestions(columnId, term)));
            this.columnSearchTypeaheads.set(columnId, typeahead);
        }
        return typeahead;
    }

    showColumnSearchSuggestions(columnId: string, value: string) {
        this.columnSearchFocus.get(columnId)?.next(value);
    }

    selectColumnSearch(columnId: string, event: NgbTypeaheadSelectItemEvent<string>) {
        this.setColumnSearch(columnId, event.item);
    }

    sort(columnId: string) {
        const col = columnId as keyof ReportRow;
        if (this.sortColumn() === col) {
            this.sortDirection.update((d) => (d === 'asc' ? 'desc' : 'asc'));
        } else {
            this.sortColumn.set(col);
            this.sortDirection.set('asc');
        }
    }

    endDateChanged(event: { date: Date | null }) {
        this.endDate.set(event.date);
    }

    stageChanged(event: Option<string, string> | undefined) {
        this.status.set(event?.value ?? '');
    }

    examTypeChanged(event: Option<string, string> | undefined) {
        this.examType.set(event?.value ?? '');
    }

    examMethodChanged(event: Option<string, string> | undefined) {
        this.examMethod.set(event?.value ?? '');
    }

    protected nameFormatter(item: { name: string }) {
        return item.name;
    }

    protected courseFormatter = (item: Course) => (item ? `${item.name} (${item.code})` : '');

    protected isAnyFilterActive(): boolean {
        return (
            !!this.student() ||
            !!this.exam() ||
            !!this.teacher() ||
            !!this.course() ||
            !!this.status() ||
            !!this.examType() ||
            !!this.examMethod() ||
            !!this.startDate() ||
            !!this.endDate() ||
            !!this.eppn() ||
            !!this.studentNumber() ||
            !!this.email()
        );
    }

    protected generateReportXlsx(): void {
        const data = this.sortedReportData();
        if (data.length === 0) return;

        const visibleCols = this.visibleColumns();
        const colOptions = this.columnOptions();

        const headers = colOptions
            .filter((opt) => opt.id && visibleCols.includes(opt.id))
            .map((opt) => this.translate.instant(opt.label || ''));

        const rows = data.map((row) =>
            colOptions
                .filter((opt) => opt.id && visibleCols.includes(opt.id))
                .map((opt) => (row[opt.id as keyof ReportRow] || '').toString()),
        );

        this.Files.download('/app/reports/generic/xlsx', `report_${DateTime.now().toFormat('yyyy-MM-dd')}.xlsx`, {
            method: 'POST',
            body: { headers, rows },
        });
    }

    protected searchStudents$ = (text$: Observable<string>) => this.Reservation.searchStudents$(text$);

    protected searchExams$ = (text$: Observable<string>) => this.Reservation.searchExams$(text$, false);

    protected searchTeachers$ = (text$: Observable<string>) => this.Reservation.searchOwners$(text$);

    protected searchCourses$ = (text$: Observable<string>) =>
        text$.pipe(
            debounceTime(300),
            distinctUntilChanged(),
            switchMap((term) =>
                term.length < 2
                    ? of([])
                    : forkJoin([
                          this.CoursePicker.getCourses$('name', term).pipe(catchError(() => of([]))),
                          this.CoursePicker.getCourses$('code', term).pipe(catchError(() => of([]))),
                      ]).pipe(
                          map(([names, codes]) => {
                              const combined = [...names, ...codes];
                              return Array.from(new Map(combined.map((c) => [c.id, c])).values());
                          }),
                      ),
            ),
        );

    private displayValue(row: ReportRow, columnId: string): string {
        const value = row[columnId as keyof ReportRow] ?? '';
        return columnId === 'assessmentStatus'
            ? this.translate.instant(`i18n_exam_status_${value.toLowerCase()}`)
            : value;
    }

    private columnSearchSuggestions(columnId: string, term: string): string[] {
        const normalizedTerm = term.trim().toLowerCase();
        const otherSearchTerms = this.normalizedColumnSearchTerms().filter(([column]) => column !== columnId);
        const seen = new Set<string>();
        const suggestions: string[] = [];

        for (const row of this.reportData()) {
            const value = this.displayValue(row, columnId).trim();
            const normalizedValue = value.toLowerCase();
            if (
                !value ||
                seen.has(normalizedValue) ||
                !normalizedValue.includes(normalizedTerm) ||
                !otherSearchTerms.every(([column, searchTerm]) =>
                    this.displayValue(row, column).toLowerCase().includes(searchTerm),
                )
            ) {
                continue;
            }

            seen.add(normalizedValue);
            suggestions.push(value);
            if (suggestions.length === 10) break;
        }

        return suggestions;
    }
}
