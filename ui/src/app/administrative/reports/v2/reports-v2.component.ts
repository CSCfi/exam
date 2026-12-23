// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { CommonModule, DatePipe } from '@angular/common';
import { Component, computed, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { NgbDropdownModule, NgbTypeaheadModule, NgbTypeaheadSelectItemEvent } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DateTime } from 'luxon';
import { combineLatest, EMPTY, forkJoin, merge, Observable, of, Subject } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, filter, map, switchMap } from 'rxjs/operators';
import { CoursePickerService } from 'src/app/exam/editor/common/course-picker.service';
import {
    type CollaborativeExam,
    type Course,
    type Exam,
    type ExamExecutionType,
    type Implementation,
} from 'src/app/exam/exam.model';
import { ExamService } from 'src/app/exam/exam.service';
import type { AnyReservation } from 'src/app/reservation/reservation.model';
import { ReservationService, Selection } from 'src/app/reservation/reservation.service';
import { reservationZone } from 'src/app/reservation/room-time.pipe';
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
    registrationTime: string;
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

interface ReportFilterSnapshot {
    params: Selection;
    queryKey: string;
    hasAnyFilter: boolean;
    course?: Course;
    examType: string;
    examMethod: string;
    eppn: string;
    studentNumber: string;
    email: string;
}

const COLUMN_RESIZE_HANDLE_WIDTH = 8;
const MIN_COLUMN_WIDTH = 80;
const DEFAULT_COLUMN_WIDTH = 150;

// Colours of the exam states in the table; the others stay grey
const STATE_CLASSES: Record<string, string> = {
    PUBLISHED: 'state-info',
    STUDENT_STARTED: 'state-info',
    REVIEW: 'state-warning',
    REVIEW_STARTED: 'state-warning',
    GRADED: 'state-success',
    GRADED_LOGGED: 'state-success',
    REJECTED: 'state-danger',
    ABORTED: 'state-danger',
    NO_SHOW: 'state-danger',
};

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
    readonly startPicker = viewChild.required<DatePickerComponent>('startPicker');
    readonly endPicker = viewChild.required<DatePickerComponent>('endPicker');
    readonly stageSelect = viewChild.required<DropdownSelectComponent<string, string>>('stageSelect');
    readonly examTypeSelect = viewChild.required<DropdownSelectComponent<string, string>>('examTypeSelect');
    readonly examMethodSelect = viewChild.required<DropdownSelectComponent<string, string>>('examMethodSelect');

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
    readonly columnWidths = signal<Record<string, number>>({});
    readonly resizingColumn = signal(false);
    readonly loadFailed = signal(false);
    readonly loading = signal(false);
    // At least one filter was set when the report was last brought up to date
    readonly searched = signal(false);
    readonly emptyMessage = computed(() => {
        if (this.loading()) return 'i18n_loading';
        if (this.loadFailed()) return 'i18n_reports_load_failed';
        return this.searched() ? 'i18n_reports_no_data' : 'i18n_reports_select_filter';
    });
    readonly columnSearchTerms = signal<Record<string, string>>({});
    readonly sortColumn = signal<keyof ReportRow | undefined>(undefined);
    readonly sortDirection = signal<'asc' | 'desc'>('asc');

    readonly statusOptions = signal<Option<string, string>[]>([]);
    readonly examTypeOptions = signal<Option<string, string>[]>([]);
    readonly examMethodOptions = signal<Option<string, string>[]>([]);
    readonly columnOptions = signal<Option<string, string>[]>([]);
    readonly reportData = signal<ReportRow[]>([]);
    readonly currentPage = signal(1);
    readonly pageSize = signal(30);
    readonly pageSizes: number[] = [30, 50, 100, 250];
    readonly displayedColumns = computed(() => {
        const visibleColumns = new Set(this.visibleColumns());
        return this.columnOptions().flatMap(({ id }) => (id && visibleColumns.has(id) ? [id] : []));
    });
    readonly resizedTableWidth = computed(() => {
        const widths = this.columnWidths();
        const displayedColumns = this.displayedColumns();
        if (Object.keys(widths).length === 0 || displayedColumns.length === 0) return null;
        return displayedColumns.reduce((total, columnId) => total + (widths[columnId] ?? DEFAULT_COLUMN_WIDTH), 0);
    });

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

    readonly totalPages = computed(() => Math.max(1, Math.ceil(this.sortedReportData().length / this.pageSize())));

    readonly paginatedReportData = computed(() => {
        const start = (this.currentPage() - 1) * this.pageSize();
        return this.sortedReportData().slice(start, start + this.pageSize());
    });

    private readonly normalizedColumnSearchTerms = computed(() =>
        Object.entries(this.columnSearchTerms()).flatMap(([column, term]) => {
            const normalizedTerm = term.trim().toLowerCase();
            return normalizedTerm ? [[column, normalizedTerm] as const] : [];
        }),
    );

    private readonly columnSearchFocus = new Map<string, Subject<string>>();
    private readonly columnSearchTypeaheads = new Map<string, (text$: Observable<string>) => Observable<string[]>>();
    private readonly reservationRequests = new Subject<ReportFilterSnapshot | null>();
    private activeQueryKey: string | undefined;
    private cachedReservations: AnyReservation[] | undefined;
    private latestFilterSnapshot: ReportFilterSnapshot | undefined;
    private activeColumnResize: { id: string; startX: number; startWidth: number; pointerId: number } | undefined;
    private ignoreNextHeaderClick = false;
    private focusedColumnSearch: string | undefined;
    private readonly Reservation = inject(ReservationService);
    private readonly CommonExam = inject(CommonExamService);
    private readonly Exam = inject(ExamService);
    private readonly CoursePicker = inject(CoursePickerService);
    private readonly Files = inject(FileService);
    private readonly translate = inject(TranslateService);
    private readonly activeLanguage = toSignal(this.translate.onLangChange.pipe(map(({ lang }) => lang)), {
        initialValue: this.translate.getCurrentLang(),
    });
    private readonly translatedStatusValues = new Map<string, string>();
    private translatedStatusLanguage: string | undefined;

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
            { id: 'registrationTime', label: 'i18n_registration_time' },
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

        const filterChanges$ = combineLatest([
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
        ]).pipe(
            debounceTime(300),
            map(() => this.createFilterSnapshot()),
        );

        filterChanges$.pipe(takeUntilDestroyed()).subscribe((snapshot) => this.applyFilterSnapshot(snapshot));

        this.reservationRequests
            .pipe(
                switchMap((snapshot) =>
                    snapshot
                        ? this.Reservation.listReservations$(snapshot.params).pipe(
                              map((reservations) => ({ snapshot, reservations })),
                              catchError((err) => {
                                  console.error('Error fetching report data:', err);
                                  this.loadFailed.set(true);
                                  this.loading.set(false);
                                  return EMPTY;
                              }),
                          )
                        : EMPTY,
                ),
                takeUntilDestroyed(),
            )
            .subscribe(({ snapshot, reservations }) => {
                if (this.activeQueryKey !== snapshot.queryKey) return;

                this.loading.set(false);
                this.cachedReservations = reservations;
                const latestSnapshot = this.latestFilterSnapshot;
                if (latestSnapshot?.hasAnyFilter && latestSnapshot.queryKey === snapshot.queryKey) {
                    this.setReportData(this.toReportRows(reservations, latestSnapshot));
                }
            });
    }

    @HostListener('document:pointermove', ['$event'])
    moveColumnResize(event: PointerEvent) {
        const activeResize = this.activeColumnResize;
        if (!activeResize || event.pointerId !== activeResize.pointerId) return;

        event.preventDefault();
        const width = Math.max(MIN_COLUMN_WIDTH, activeResize.startWidth + event.clientX - activeResize.startX);
        this.columnWidths.update((widths) => ({ ...widths, [activeResize.id]: width }));
    }

    @HostListener('document:pointerup', ['$event'])
    @HostListener('document:pointercancel', ['$event'])
    endColumnResize(event: PointerEvent) {
        if (!this.activeColumnResize || event.pointerId !== this.activeColumnResize.pointerId) return;

        this.activeColumnResize = undefined;
        this.resizingColumn.set(false);
        // The browser may send a click to the header the pointer was released on
        this.ignoreNextHeaderClick = true;
    }

    refreshReport() {
        const snapshot = this.createFilterSnapshot();
        if (!snapshot.hasAnyFilter) return;

        this.latestFilterSnapshot = snapshot;
        this.searched.set(true);
        if (this.activeQueryKey !== snapshot.queryKey) {
            this.activeQueryKey = snapshot.queryKey;
            this.cachedReservations = undefined;
            this.setReportData([]);
        }
        this.requestReservations(snapshot);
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

    clearFilters() {
        this.startPicker().dateCleared();
        this.endPicker().dateCleared();
        this.clearStudent();
        this.studentNumber.set('');
        this.eppn.set('');
        this.email.set('');
        this.clearExam();
        this.clearCourse();
        this.clearTeacher();
        this.stageSelect().clearSelection();
        this.examTypeSelect().clearSelection();
        this.examMethodSelect().clearSelection();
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
            this.currentPage.set(1);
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
        this.currentPage.set(1);
    }

    setColumnSearch(columnId: string | undefined, term: string) {
        if (!columnId) return;
        this.columnSearchTerms.update((terms) => ({ ...terms, [columnId]: term }));
        this.currentPage.set(1);
    }

    columnSearchTypeahead(columnId: string) {
        let typeahead = this.columnSearchTypeaheads.get(columnId);
        if (!typeahead) {
            const focus$ = new Subject<string>();
            let lastTerm = '';
            const languageChange$ = this.translate.onLangChange.pipe(
                filter(() => this.focusedColumnSearch === columnId),
                map(() => lastTerm),
            );
            this.columnSearchFocus.set(columnId, focus$);
            typeahead = (text$) =>
                merge(text$.pipe(debounceTime(75)), focus$, languageChange$).pipe(
                    map((term) => {
                        lastTerm = term;
                        return this.columnSearchSuggestions(columnId, term);
                    }),
                );
            this.columnSearchTypeaheads.set(columnId, typeahead);
        }
        return typeahead;
    }

    showColumnSearchSuggestions(columnId: string, value: string) {
        this.focusedColumnSearch = columnId;
        this.columnSearchFocus.get(columnId)?.next(value);
    }

    columnSearchBlurred() {
        this.focusedColumnSearch = undefined;
    }

    selectColumnSearch(columnId: string, event: NgbTypeaheadSelectItemEvent<string>) {
        this.setColumnSearch(columnId, event.item);
    }

    sort(columnId: string) {
        const col = columnId as keyof ReportRow;
        this.currentPage.set(1);
        if (this.sortColumn() === col) {
            this.sortDirection.update((d) => (d === 'asc' ? 'desc' : 'asc'));
        } else {
            this.sortColumn.set(col);
            this.sortDirection.set('asc');
        }
    }

    sortHeader(event: MouseEvent) {
        if (this.ignoreNextHeaderClick) {
            this.ignoreNextHeaderClick = false;
            return;
        }
        const column = this.columnFromHeader(event.target);
        if (!column) return;
        if (
            event.detail > 0 &&
            event.clientX >= column.header.getBoundingClientRect().right - COLUMN_RESIZE_HANDLE_WIDTH
        )
            return;
        this.sort(column.id);
    }

    startColumnResize(event: PointerEvent) {
        this.ignoreNextHeaderClick = false;
        const column = this.columnFromHeader(event.target);
        if (!column || event.button !== 0) return;

        const headerBounds = column.header.getBoundingClientRect();
        if (event.clientX < headerBounds.right - COLUMN_RESIZE_HANDLE_WIDTH) return;

        event.preventDefault();
        event.stopPropagation();
        this.initializeColumnWidths(column.header.parentElement!);
        this.activeColumnResize = {
            id: column.id,
            startX: event.clientX,
            startWidth: this.columnWidths()[column.id] ?? DEFAULT_COLUMN_WIDTH,
            pointerId: event.pointerId,
        };
        this.resizingColumn.set(true);
    }

    previousPage() {
        this.currentPage.update((page) => Math.max(1, page - 1));
    }

    nextPage() {
        this.currentPage.update((page) => Math.min(this.totalPages(), page + 1));
    }

    pageSizeChanged(event: Event) {
        const selectedPageSize = Number((event.target as HTMLSelectElement).value);
        if (this.pageSizes.includes(selectedPageSize)) {
            this.pageSize.set(selectedPageSize);
            this.currentPage.set(1);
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

    protected stateClass(state: string) {
        return STATE_CLASSES[state] ?? '';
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

        const selectedColumnIds = new Set(this.visibleColumns());
        const visibleColumns = this.columnOptions().filter((opt) => opt.id && selectedColumnIds.has(opt.id));

        const headers = visibleColumns.map((opt) => this.translate.instant(opt.label || ''));

        const rows = data.map((row) => visibleColumns.map((opt) => (row[opt.id as keyof ReportRow] || '').toString()));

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

    private columnFromHeader(target: EventTarget | null): { header: HTMLTableCellElement; id: string } | undefined {
        if (!(target instanceof Element)) return undefined;

        const header = target.closest('th');
        if (!header?.parentElement) return undefined;

        const index = Array.from(header.parentElement.children).indexOf(header);
        const id = this.displayedColumns()[index];
        return id ? { header, id } : undefined;
    }

    private initializeColumnWidths(headerRow: HTMLElement) {
        const headers = Array.from(headerRow.querySelectorAll<HTMLTableCellElement>('th'));
        this.columnWidths.update((widths) => {
            const measuredWidths = { ...widths };
            this.displayedColumns().forEach((columnId, index) => {
                if (measuredWidths[columnId] === undefined && headers[index]) {
                    measuredWidths[columnId] = Math.max(MIN_COLUMN_WIDTH, headers[index].getBoundingClientRect().width);
                }
            });
            return measuredWidths;
        });
    }

    private createFilterSnapshot(): ReportFilterSnapshot {
        const student = this.student();
        const exam = this.exam();
        const teacher = this.teacher();
        const startDate = this.startDate();
        const endDate = this.endDate();
        const status = this.status();
        const course = this.course();

        const params: Selection = {
            ...(student?.id && { studentId: student.id.toString() }),
            ...(teacher?.id && { ownerId: teacher.id.toString() }),
            ...(exam?.id && { examId: exam.id.toString() }),
            ...(status && { state: status }),
        };

        if (startDate) {
            params.start = DateTime.fromJSDate(startDate).startOf('day').toISO() || '';
        }
        if (endDate) {
            params.end = DateTime.fromJSDate(endDate).endOf('day').toISO() || '';
        }

        return {
            params,
            queryKey: JSON.stringify(params),
            hasAnyFilter: this.isAnyFilterActive(),
            course,
            examType: this.examType(),
            examMethod: this.examMethod(),
            eppn: this.eppn().toLowerCase(),
            studentNumber: this.studentNumber().toLowerCase(),
            email: this.email().toLowerCase(),
        };
    }

    private applyFilterSnapshot(snapshot: ReportFilterSnapshot) {
        this.latestFilterSnapshot = snapshot;
        this.searched.set(snapshot.hasAnyFilter);
        if (!snapshot.hasAnyFilter) {
            this.loadFailed.set(false);
            this.loading.set(false);
            this.activeQueryKey = undefined;
            this.cachedReservations = undefined;
            this.setReportData([]);
            this.reservationRequests.next(null);
            return;
        }

        if (this.activeQueryKey !== snapshot.queryKey) {
            this.activeQueryKey = snapshot.queryKey;
            this.cachedReservations = undefined;
            this.setReportData([]);
            this.requestReservations(snapshot);
            return;
        }

        if (this.cachedReservations) {
            this.setReportData(this.toReportRows(this.cachedReservations, snapshot));
        }
    }

    private requestReservations(snapshot: ReportFilterSnapshot) {
        this.loadFailed.set(false);
        this.loading.set(true);
        this.reservationRequests.next(snapshot);
    }

    private setReportData(rows: ReportRow[]) {
        this.currentPage.set(1);
        this.reportData.set(rows);
    }

    private toReportRows(reservations: AnyReservation[], filters: ReportFilterSnapshot): ReportRow[] {
        return reservations
            .filter((r) => {
                const exam = r.enrolment?.exam as Exam | undefined;
                if (!exam) return false;
                const status = this.Reservation.printExamState(r);
                if (status === 'DELETED' || exam.state === 'DELETED' || exam.parent?.state === 'DELETED') {
                    return false;
                }

                const matchCourse = !filters.course || exam.course?.id === filters.course.id;
                const executionType = exam?.executionType;
                const implementation = exam?.implementation;
                const matchExamType = !filters.examType || executionType?.type === filters.examType;
                const matchExamMethod = !filters.examMethod || implementation === filters.examMethod;

                const matchEppn = !filters.eppn || r.user?.eppn?.toLowerCase().includes(filters.eppn);
                const matchStudentNumber =
                    !filters.studentNumber || r.user?.userIdentifier?.toLowerCase().includes(filters.studentNumber);
                const matchEmail = !filters.email || r.user?.email?.toLowerCase().includes(filters.email);

                return matchCourse && matchExamType && matchExamMethod && matchEppn && matchStudentNumber && matchEmail;
            })
            .map((r) => {
                const enrolment = r.enrolment;
                // The student's own copy; its parent comes with only the owners and the grade scale
                const exam = enrolment?.exam as Exam | undefined;
                const participation = r.participation;
                const executionType = exam?.executionType;
                const implementation = exam?.implementation;
                // Taken in the reservation's room, so on its clock
                const roomTime = (iso: string) =>
                    DateTime.fromISO(iso, { zone: reservationZone(r) }).toFormat('yyyy-MM-dd HH:mm');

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
                            ?.map((o) => `${o.firstName} ${o.lastName}` + (o.email ? ` (${o.email})` : ''))
                            .join(', ') ?? '',
                    registrationTime: enrolment?.enrolledOn
                        ? DateTime.fromISO(enrolment.enrolledOn as string).toFormat('yyyy-MM-dd HH:mm')
                        : '',
                    reservationStart: r.startAt ? roomTime(r.startAt) : '',
                    reservationEnd: r.endAt ? roomTime(r.endAt) : '',
                    participationStart: participation?.started ? roomTime(participation.started) : '',
                    participationEnd: participation?.ended ? roomTime(participation.ended) : '',
                    participationDuration: participation?.duration
                        ? DateTime.fromISO(participation.duration).toUTC().toFormat('HH:mm:ss')
                        : '',
                    assessmentStatus: this.Reservation.printExamState(r),
                    gradeScale: this.CommonExam.getScaleDisplayName(this.CommonExam.resolveGradeScale(exam)),
                    grade: exam?.grade?.name
                        ? this.CommonExam.getExamGradeDisplayName(
                              exam.grade.name,
                              this.CommonExam.resolveGradeScale(exam),
                          )
                        : '',
                    assessmentDate: exam?.gradedTime
                        ? DateTime.fromISO(exam.gradedTime as unknown as string).toFormat('yyyy-MM-dd HH:mm')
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
                        ? this.translate.instant(this.Exam.getExecutionTypeTranslation(executionType))
                        : '',
                    examMethod: implementation
                        ? this.translate.instant(this.CommonExam.getExamImplementationTranslation(implementation))
                        : '',
                };
            });
    }

    private displayValue(row: ReportRow, columnId: string): string {
        const value = row[columnId as keyof ReportRow] ?? '';
        if (columnId !== 'assessmentStatus') return value;

        const language = this.activeLanguage();
        if (this.translatedStatusLanguage !== language) {
            this.translatedStatusValues.clear();
            this.translatedStatusLanguage = language;
        }

        const cachedValue = this.translatedStatusValues.get(value);
        if (cachedValue !== undefined) return cachedValue;

        const translatedValue = this.translate.instant(`i18n_exam_status_${value.toLowerCase()}`);
        this.translatedStatusValues.set(value, translatedValue);
        return translatedValue;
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
