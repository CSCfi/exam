// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { CommonModule, DatePipe } from '@angular/common';
import { Component, computed, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { NgbDropdownModule, NgbTypeaheadModule, NgbTypeaheadSelectItemEvent } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DateTime } from 'luxon';
import { combineLatest, EMPTY, forkJoin, merge, Observable, of, Subject } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, filter, map, switchMap } from 'rxjs/operators';
import {
    ReportsService,
    type ReportFilter,
    type ReportPage,
    type ReportQuery,
    type ReportRow,
} from 'src/app/administrative/reports/reports.service';
import { CoursePickerService } from 'src/app/exam/editor/common/course-picker.service';
import {
    type CollaborativeExam,
    type Course,
    type Exam,
    type ExamExecutionType,
    type Implementation,
} from 'src/app/exam/exam.model';
import { ExamService } from 'src/app/exam/exam.service';
import { ReservationService } from 'src/app/reservation/reservation.service';
import type { User } from 'src/app/session/session.model';
import { PageContentComponent } from 'src/app/shared/components/page-content.component';
import { PageHeaderComponent } from 'src/app/shared/components/page-header.component';
import { DatePickerComponent } from 'src/app/shared/date/date-picker.component';
import { CommonExamService } from 'src/app/shared/miscellaneous/common-exam.service';
import { PaginatorComponent } from 'src/app/shared/paginator/paginator.component';
import { DropdownSelectComponent } from 'src/app/shared/select/dropdown-select.component';
import { Option } from 'src/app/shared/select/select.model';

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

// Texts that rows have as translation keys, besides the states and the options of the filters
const ROW_TEXTS = [
    'i18n_exam_status_initialized',
    'i18n_evaluation_select',
    'i18n_point_graded',
    'i18n_no_grading',
    'i18n_rejected',
    'i18n_approved',
];

interface PageRequest {
    query: ReportQuery;
    page: ReportPage;
    countKey: string;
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
        PaginatorComponent,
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
    // On all pages, of which reportData has the current one
    readonly totalRows = signal(0);
    readonly currentPage = signal(0);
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

    private readonly normalizedColumnSearchTerms = computed(() =>
        Object.entries(this.columnSearchTerms()).flatMap(([column, term]) => {
            const normalizedTerm = term.trim().toLowerCase();
            return normalizedTerm ? [[column, normalizedTerm] as const] : [];
        }),
    );

    private readonly columnSearchFocus = new Map<string, Subject<string>>();
    private readonly columnSearchTypeaheads = new Map<string, (text$: Observable<string>) => Observable<string[]>>();
    private readonly pageRequests = new Subject<PageRequest | null>();
    // The last request made. Refreshing the report makes it again, also if it failed.
    private requestKey: string | undefined;
    // What the total is of. Changing the page or the order doesn't change it.
    private countedKey: string | undefined;
    private activeColumnResize: { id: string; startX: number; startWidth: number; pointerId: number } | undefined;
    private ignoreNextHeaderClick = false;
    private focusedColumnSearch: string | undefined;
    private readonly Reservation = inject(ReservationService);
    private readonly CommonExam = inject(CommonExamService);
    private readonly Exam = inject(ExamService);
    private readonly CoursePicker = inject(CoursePickerService);
    private readonly Reports = inject(ReportsService);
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
            map(() => JSON.stringify(this.createFilter())),
            distinctUntilChanged(),
        );
        filterChanges$.pipe(takeUntilDestroyed()).subscribe(() => {
            this.setReportData([], 0);
            this.loadPage();
        });

        const searchChanges$ = toObservable(this.normalizedColumnSearchTerms).pipe(debounceTime(300));
        // Rows come in the user's language
        merge(searchChanges$, this.translate.onLangChange)
            .pipe(takeUntilDestroyed())
            .subscribe(() => this.loadPage());

        this.pageRequests
            .pipe(
                switchMap((request) =>
                    request
                        ? this.Reports.page$(request.query, request.page).pipe(
                              map((page) => ({ ...page, countKey: request.countKey })),
                              catchError((err) => {
                                  console.error('Error fetching report data:', err);
                                  this.setReportData([], 0);
                                  this.loadFailed.set(true);
                                  this.loading.set(false);
                                  return EMPTY;
                              }),
                          )
                        : EMPTY,
                ),
                takeUntilDestroyed(),
            )
            .subscribe(({ rows, total, countKey }) => {
                this.loading.set(false);
                this.reportData.set(rows);
                if (total !== undefined) {
                    this.totalRows.set(total);
                    this.countedKey = countKey;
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
        this.requestKey = undefined;
        this.countedKey = undefined;
        this.loadPage();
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
            this.currentPage.set(0);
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
        this.currentPage.set(0);
    }

    setColumnSearch(columnId: string | undefined, term: string) {
        if (!columnId) return;
        this.columnSearchTerms.update((terms) => ({ ...terms, [columnId]: term }));
        this.currentPage.set(0);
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
                merge(text$.pipe(debounceTime(200)), focus$, languageChange$).pipe(
                    switchMap((term) => {
                        lastTerm = term;
                        return this.columnSearchSuggestions$(columnId, term);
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
        this.currentPage.set(0);
        if (this.sortColumn() === col) {
            this.sortDirection.update((d) => (d === 'asc' ? 'desc' : 'asc'));
        } else {
            this.sortColumn.set(col);
            this.sortDirection.set('asc');
        }
        this.loadPage();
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

    pageSelected(event: { page: number }) {
        this.currentPage.set(event.page);
        this.loadPage();
    }

    pageSizeChanged(event: Event) {
        const selectedPageSize = Number((event.target as HTMLSelectElement).value);
        if (this.pageSizes.includes(selectedPageSize)) {
            this.pageSize.set(selectedPageSize);
            this.currentPage.set(0);
            this.loadPage();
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
        if (this.totalRows() === 0) return;

        const selectedColumnIds = new Set(this.visibleColumns());
        this.Reports.downloadSpreadsheet(
            this.createQuery(),
            this.columnOptions().flatMap(({ id, label }) =>
                id && selectedColumnIds.has(id) ? [{ id, label: this.translate.instant(label || '') }] : [],
            ),
            `report_${DateTime.now().toFormat('yyyy-MM-dd')}.xlsx`,
        );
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

    private createFilter(): ReportFilter {
        const startDate = this.startDate();
        const endDate = this.endDate();
        const start = startDate && DateTime.fromJSDate(startDate).startOf('day').toISO();
        const end = endDate && DateTime.fromJSDate(endDate).endOf('day').toISO();
        return {
            studentId: this.student()?.id,
            ownerId: this.teacher()?.id,
            examId: this.exam()?.id,
            courseId: this.course()?.id,
            state: this.status() || undefined,
            examType: this.examType() || undefined,
            examMethod: this.examMethod() || undefined,
            eppn: this.eppn() || undefined,
            studentNumber: this.studentNumber() || undefined,
            email: this.email() || undefined,
            start: start || undefined,
            end: end || undefined,
        };
    }

    private createQuery(): ReportQuery {
        const keys = [
            ...ROW_TEXTS,
            ...[this.statusOptions(), this.examTypeOptions(), this.examMethodOptions()]
                .flat()
                .map(({ label }) => label ?? ''),
        ];
        const column = this.sortColumn();
        return {
            filter: this.createFilter(),
            columnSearch: Object.fromEntries(this.normalizedColumnSearchTerms()),
            texts: Object.fromEntries(keys.map((key) => [key, this.translate.instant(key)])),
            sort: column && { column, descending: this.sortDirection() === 'desc' },
        };
    }

    /** Loads the current page, unless it was the last one asked for */
    private loadPage() {
        if (!this.isAnyFilterActive()) {
            this.searched.set(false);
            this.loadFailed.set(false);
            this.loading.set(false);
            this.requestKey = undefined;
            this.countedKey = undefined;
            this.setReportData([], 0);
            this.pageRequests.next(null);
            return;
        }

        const query = this.createQuery();
        const countKey = JSON.stringify({ ...query, sort: undefined });
        const requestKey = JSON.stringify([query, this.currentPage(), this.pageSize()]);
        if (this.requestKey === requestKey) return;

        this.requestKey = requestKey;
        this.searched.set(true);
        this.loadFailed.set(false);
        this.loading.set(true);
        const page = {
            page: this.currentPage(),
            pageSize: this.pageSize(),
            counted: this.countedKey !== countKey,
        };
        this.pageRequests.next({ query, page, countKey });
    }

    private setReportData(rows: ReportRow[], total: number) {
        this.currentPage.set(0);
        this.reportData.set(rows);
        this.totalRows.set(total);
    }

    private columnSearchSuggestions$(columnId: string, term: string): Observable<string[]> {
        if (!this.isAnyFilterActive()) return of([]);

        const query = this.createQuery();
        const columnSearch = { ...query.columnSearch, [columnId]: term.trim().toLowerCase() };
        return this.Reports.suggestions$({ ...query, columnSearch, sort: undefined }, columnId).pipe(
            catchError(() => of([])),
        );
    }
}
