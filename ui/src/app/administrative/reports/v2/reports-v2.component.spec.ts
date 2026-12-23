// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NgbDate } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DateTime } from 'luxon';
import { of, Subject, throwError } from 'rxjs';
import { ReportsService, type ReportFilter, type ReportRow } from 'src/app/administrative/reports/reports.service';
import { CoursePickerService } from 'src/app/exam/editor/common/course-picker.service';
import type { Course, Exam, ExamExecutionType, Implementation } from 'src/app/exam/exam.model';
import { ExamService } from 'src/app/exam/exam.service';
import { ReservationService } from 'src/app/reservation/reservation.service';
import type { User } from 'src/app/session/session.model';
import { DatePickerComponent } from 'src/app/shared/date/date-picker.component';
import { CommonExamService } from 'src/app/shared/miscellaneous/common-exam.service';
import { vi } from 'vitest';
import { ReportsV2Component } from './reports-v2.component';

const emptyRow: ReportRow = {
    firstName: '',
    lastName: '',
    studentEmail: '',
    eppn: '',
    studentNumber: '',
    courseCode: '',
    courseName: '',
    examName: '',
    teachers: '',
    registrationTime: '',
    reservationStart: '',
    reservationEnd: '',
    participationStart: '',
    participationEnd: '',
    participationDuration: '',
    assessmentStatus: 'PUBLISHED',
    gradeScale: '',
    grade: '',
    assessmentDate: '',
    assessmentDateLocked: '',
    additionalInfo: '',
    examId: '',
    score: '',
    language: '',
    organisation: '',
    examType: '',
    examMethod: '',
};

describe('ReportsV2Component', () => {
    let component: ReportsV2Component;
    let fixture: ComponentFixture<ReportsV2Component>;
    let rowsMock: ReturnType<typeof vi.fn>;
    let downloadMock: ReturnType<typeof vi.fn>;

    const reportRow = (values: Partial<ReportRow>): ReportRow => ({ ...emptyRow, ...values });

    const mockRows = [
        reportRow({
            firstName: 'Alice',
            lastName: 'Smith',
            studentEmail: 'alice@example.com',
            eppn: 'alice@uni.fi',
            studentNumber: '123',
            examType: 'i18n_public_exam',
            examMethod: 'i18n_examination_type_aquarium',
            additionalInfo: 'Locked review feedback details',
        }),
        reportRow({
            firstName: 'Bob',
            lastName: 'Jones',
            studentEmail: 'bob@example.com',
            eppn: 'bob@uni.fi',
            studentNumber: '456',
            examType: 'i18n_private_exam',
            examMethod: 'i18n_examination_type_seb',
        }),
        reportRow({
            firstName: 'Charlie',
            lastName: 'Brown',
            studentEmail: 'charlie@example.com',
            eppn: 'charlie@uni.fi',
            studentNumber: '789',
            examType: 'i18n_maturity',
            examMethod: 'i18n_examination_type_home_exam',
        }),
    ];

    const result = (rows: ReportRow[], total = rows.length) => ({ rows, total });

    const manyRows = (count: number) =>
        Array.from({ length: count }, (_, index) => reportRow({ firstName: `Student${index}` }));

    const typeKeys: Record<string, string> = {
        PUBLIC: 'i18n_public_exam',
        PRIVATE: 'i18n_private_exam',
        MATURITY: 'i18n_maturity',
        AQUARIUM: 'i18n_examination_type_aquarium',
        CLIENT_AUTH: 'i18n_examination_type_seb',
    };

    // Filters the way the server does
    const respond = (filter: ReportFilter) =>
        of(
            result(
                mockRows.filter(
                    (row) =>
                        row.studentEmail.includes(filter.email ?? '') &&
                        row.eppn.includes(filter.eppn ?? '') &&
                        row.studentNumber.includes(filter.studentNumber ?? '') &&
                        (!filter.examType || row.examType === typeKeys[filter.examType]) &&
                        (!filter.examMethod || row.examMethod === typeKeys[filter.examMethod]),
                ),
            ),
        );

    beforeEach(async () => {
        vi.useFakeTimers();
        rowsMock = vi.fn(respond);
        downloadMock = vi.fn();

        await TestBed.configureTestingModule({
            imports: [ReportsV2Component, TranslateModule.forRoot()],
            providers: [
                provideZonelessChangeDetection(),
                provideHttpClient(withXhr()),
                provideHttpClientTesting(),
                {
                    provide: ReservationService,
                    useValue: {
                        searchStudents$: vi.fn().mockReturnValue(of([])),
                        searchExams$: vi.fn().mockReturnValue(of([])),
                        searchOwners$: vi.fn().mockReturnValue(of([])),
                    },
                },
                {
                    provide: ExamService,
                    useValue: {
                        getExecutionTypeTranslation: (et: ExamExecutionType) => {
                            switch (et.type) {
                                case 'PUBLIC':
                                    return 'i18n_public_exam';
                                case 'PRIVATE':
                                    return 'i18n_private_exam';
                                case 'MATURITY':
                                    return 'i18n_maturity';
                                case 'PRINTOUT':
                                    return 'i18n_printout_exam';
                                default:
                                    return '';
                            }
                        },
                    },
                },
                {
                    provide: CommonExamService,
                    useValue: {
                        getScaleDisplayName: vi.fn().mockReturnValue('0-5'),
                        getExamGradeDisplayName: vi.fn().mockReturnValue('5'),
                        resolveGradeScale: vi.fn(),
                        getExamImplementationTranslation: (impl: Implementation) => {
                            switch (impl) {
                                case 'AQUARIUM':
                                    return 'i18n_examination_type_aquarium';
                                case 'CLIENT_AUTH':
                                    return 'i18n_examination_type_seb';
                                case 'WHATEVER':
                                    return 'i18n_examination_type_home_exam';
                                default:
                                    return '';
                            }
                        },
                    },
                },
                {
                    provide: CoursePickerService,
                    useValue: {
                        getCourses$: vi.fn().mockReturnValue(of([])),
                    },
                },
                { provide: ReportsService, useValue: { rows$: rowsMock, downloadSpreadsheet: downloadMock } },
            ],
        }).compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation(
            'fi',
            {
                i18n_page_number: 'Sivu {{number}}',
                i18n_reports_page_size: 'Tuloksia sivulla',
                i18n_reports_result_count: 'Hakutuloksia: {{count}} (näytetään {{visible}})',
                i18n_reports_no_data: 'Valituilla hakuehdoilla ei löytynyt tietoja.',
            },
            true,
        );
        translate.use('fi');
        fixture = TestBed.createComponent(ReportsV2Component);
        component = fixture.componentInstance;
        TestBed.flushEffects();
        fixture.detectChanges();
    });

    afterEach(() => {
        vi.useRealTimers();
        TestBed.resetTestingModule();
    });

    it('should initialize examTypeOptions with execution types', () => {
        const options = component.examTypeOptions();
        expect(options).toEqual([
            { id: 'PUBLIC', value: 'PUBLIC', label: 'i18n_public_exam' },
            { id: 'PRIVATE', value: 'PRIVATE', label: 'i18n_private_exam' },
            { id: 'MATURITY', value: 'MATURITY', label: 'i18n_maturity' },
            { id: 'PRINTOUT', value: 'PRINTOUT', label: 'i18n_printout_exam' },
        ]);
    });

    it('should show a zero search result count before a report is generated', () => {
        const compiled = fixture.nativeElement as HTMLElement;
        const resultCount = compiled.querySelector('.reports-result-count');

        expect(resultCount?.textContent).toContain('Hakutuloksia: 0 (näytetään 0)');
        expect((compiled.querySelector('#reports-page-size') as HTMLSelectElement).value).toBe('30');
        expect(compiled.querySelector('table')).toBeTruthy();
        expect(compiled.querySelectorAll('thead th').length).toBeGreaterThan(0);
        expect(compiled.querySelector('.reports-empty-message')?.textContent).toContain('i18n_reports_select_filter');
        expect(compiled.querySelector('xm-paginator')).toBeNull();
        expect(rowsMock).not.toHaveBeenCalled();
    });

    it('should render 30 globally sorted rows per page and reset pagination after changes', () => {
        rowsMock.mockReturnValueOnce(of(result(manyRows(753))));
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        component.sort('firstName');
        const sortedRows = component.sortedReportData();
        expect(sortedRows).toHaveLength(753);
        expect(component.paginatedReportData()).toEqual(sortedRows.slice(0, 30));

        fixture.detectChanges();
        const compiled = fixture.nativeElement as HTMLElement;
        expect(compiled.querySelector('.reports-empty-message')).toBeNull();
        const resultCount = compiled.querySelector('.reports-result-count');
        expect(resultCount?.textContent).toContain('Hakutuloksia: 753 (näytetään 30)');
        const pageSizeSelect = compiled.querySelector('#reports-page-size') as HTMLSelectElement;
        expect(Array.from(pageSizeSelect.options, (option) => option.value)).toEqual(['30', '50', '100', '250']);
        const pageButton = (label: string) =>
            compiled.querySelector<HTMLButtonElement>(`xm-paginator button[aria-label="${label}"]`);
        const currentPageLabel = () =>
            compiled.querySelector('xm-paginator [aria-current="page"]')?.getAttribute('aria-label');
        expect(currentPageLabel()).toBe('Sivu 1');
        expect(pageButton('Sivu 26')).toBeTruthy();
        expect(pageButton('i18n_previous_page')).toBeNull();
        expect(compiled.querySelectorAll('tbody tr')).toHaveLength(30);

        pageButton('i18n_next_page')?.click();
        expect(component.currentPage()).toBe(1);
        expect(component.paginatedReportData()).toEqual(sortedRows.slice(30, 60));
        fixture.detectChanges();
        expect(currentPageLabel()).toBe('Sivu 2');
        expect(resultCount?.textContent).toContain('Hakutuloksia: 753 (näytetään 30)');
        expect(compiled.querySelectorAll('tbody tr')).toHaveLength(30);

        pageSizeSelect.value = '50';
        pageSizeSelect.dispatchEvent(new Event('change'));
        fixture.detectChanges();
        expect(component.pageSize()).toBe(50);
        expect(component.currentPage()).toBe(0);
        expect(component.paginatedReportData()).toEqual(sortedRows.slice(0, 50));
        expect(resultCount?.textContent).toContain('Hakutuloksia: 753 (näytetään 50)');
        expect(compiled.querySelectorAll('tbody tr')).toHaveLength(50);

        pageButton('Sivu 16')?.click();
        fixture.detectChanges();
        expect(component.paginatedReportData()).toEqual(sortedRows.slice(750));
        expect(resultCount?.textContent).toContain('Hakutuloksia: 753 (näytetään 3)');
        expect(compiled.querySelectorAll('tbody tr')).toHaveLength(3);

        pageSizeSelect.value = '30';
        pageSizeSelect.dispatchEvent(new Event('change'));
        fixture.detectChanges();
        expect(component.currentPage()).toBe(0);

        pageButton('Sivu 26')?.click();
        expect(component.paginatedReportData()).toEqual(sortedRows.slice(750));
        fixture.detectChanges();
        expect(pageButton('i18n_next_page')).toBeNull();
        expect(compiled.querySelectorAll('tbody tr')).toHaveLength(3);

        component.setColumnSearch('firstName', 'Student75');
        expect(component.currentPage()).toBe(0);
        expect(component.sortedReportData().map((row) => row.firstName)).toEqual([
            'Student75',
            'Student750',
            'Student751',
            'Student752',
        ]);
        expect(component.paginatedReportData()).toHaveLength(4);
        fixture.detectChanges();
        expect(resultCount?.textContent).toContain('Hakutuloksia: 4 (näytetään 4)');
        expect(compiled.querySelector('xm-paginator')).toBeNull();

        component.setColumnSearch('firstName', 'no matching student');
        fixture.detectChanges();
        expect(resultCount?.textContent).toContain('Hakutuloksia: 0 (näytetään 0)');
        expect(compiled.querySelector('.reports-empty-message')?.textContent).toContain(
            'Valituilla hakuehdoilla ei löytynyt tietoja.',
        );
        expect(compiled.querySelector('xm-paginator')).toBeNull();

        component.setColumnSearch('firstName', '');
        component.pageSelected({ page: 1 });
        component.sort('lastName');
        expect(component.currentPage()).toBe(0);

        component.pageSelected({ page: 1 });
        component.status.set('PUBLISHED');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData()).toHaveLength(3);
        expect(component.currentPage()).toBe(0);
        expect(component.paginatedReportData()).toHaveLength(3);
    });

    it('should resize report columns without sorting and preserve widths across visibility changes', () => {
        fixture.detectChanges();
        const compiled = fixture.nativeElement as HTMLElement;
        const headerCells = Array.from(compiled.querySelectorAll<HTMLTableCellElement>('.column-header-row th'));
        headerCells.forEach((header, index) => {
            vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({
                width: 120,
                left: index * 120,
                right: (index + 1) * 120,
            } as DOMRect);
        });

        const pointerEvent = (type: string, clientX: number) =>
            Object.assign(new Event(type, { bubbles: true }), { clientX, pointerId: 1, button: 0 });
        const firstHeader = headerCells[0];
        firstHeader.dispatchEvent(pointerEvent('pointerdown', 120));
        document.dispatchEvent(pointerEvent('pointermove', 180));
        fixture.detectChanges();

        expect(component.columnWidths()['firstName']).toBe(180);
        expect(component.resizedTableWidth()).toBe(27 * 120 + 60);
        expect(compiled.querySelector('table')?.classList.contains('table-resizable')).toBe(true);

        document.dispatchEvent(pointerEvent('pointerup', 180));
        expect(component.resizingColumn()).toBe(false);
        firstHeader.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 120 }));
        expect(component.sortColumn()).toBeUndefined();
        firstHeader.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 60 }));
        expect(component.sortColumn()).toBe('firstName');

        firstHeader.dispatchEvent(pointerEvent('pointerdown', 180));
        document.dispatchEvent(pointerEvent('pointermove', 140));
        expect(component.columnWidths()['firstName']).toBe(140);
        document.dispatchEvent(pointerEvent('pointermove', -200));
        expect(component.columnWidths()['firstName']).toBe(80);
        document.dispatchEvent(pointerEvent('pointerup', -200));

        component.toggleColumn('firstName');
        fixture.detectChanges();
        expect(compiled.querySelector('.column-header-row th')).not.toBe(firstHeader);
        component.toggleColumn('firstName');
        fixture.detectChanges();
        expect(compiled.querySelector('.column-header-row th')?.textContent).toContain('i18n_firstname');
        expect((compiled.querySelector('colgroup col') as HTMLElement).style.width).toBe('80px');

        const restoredHeader = compiled.querySelector('.column-header-row th') as HTMLTableCellElement;
        restoredHeader.dispatchEvent(pointerEvent('pointerdown', 120));
        document.dispatchEvent(pointerEvent('pointermove', 160));
        expect(component.columnWidths()['firstName']).toBe(120);
        document.dispatchEvent(pointerEvent('pointercancel', 160));
        document.dispatchEvent(pointerEvent('pointermove', 200));
        expect(component.columnWidths()['firstName']).toBe(120);
        expect(component.resizingColumn()).toBe(false);

        component.hideAllColumns();
        fixture.detectChanges();
        expect(component.resizedTableWidth()).toBeNull();
        component.showAllColumns();
        fixture.detectChanges();
        expect((compiled.querySelector('colgroup col') as HTMLElement).style.width).toBe('120px');
    });

    it('should refetch when server filters change and when the report is refreshed', () => {
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(rowsMock).toHaveBeenCalledTimes(1);

        component.status.set('PUBLISHED');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(rowsMock).toHaveBeenCalledTimes(2);
        expect(rowsMock).toHaveBeenLastCalledWith({ email: 'example.com', state: 'PUBLISHED' });

        component.refreshReport();
        expect(rowsMock).toHaveBeenCalledTimes(3);
        expect(rowsMock).toHaveBeenLastCalledWith({ email: 'example.com', state: 'PUBLISHED' });
    });

    it('should apply the visible date controls to the report query and enable export', () => {
        const exportButton = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(
            (button) => button.textContent?.includes('i18n_export_excel'),
        );
        expect(exportButton?.disabled).toBe(true);

        const datePickers = fixture.debugElement
            .queryAll(By.directive(DatePickerComponent))
            .map((debugElement) => debugElement.componentInstance as DatePickerComponent);
        expect(datePickers).toHaveLength(2);

        const startDate = new Date(2026, 2, 1);
        const endDate = new Date(2026, 2, 31);
        datePickers[0].updated.emit({ date: startDate });
        datePickers[1].updated.emit({ date: endDate });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();

        expect(rowsMock).toHaveBeenCalledTimes(1);
        expect(rowsMock).toHaveBeenLastCalledWith({
            start: DateTime.fromJSDate(startDate).startOf('day').toISO(),
            end: DateTime.fromJSDate(endDate).endOf('day').toISO(),
        });
        expect(exportButton?.disabled).toBe(false);
    });

    it('should load reports from either date control and clear rows after the last date is cleared', () => {
        const datePickers = fixture.debugElement
            .queryAll(By.directive(DatePickerComponent))
            .map((debugElement) => debugElement.componentInstance as DatePickerComponent);
        const startDate = new Date(2026, 2, 1);
        const endDate = new Date(2026, 2, 31);
        const compiled = fixture.nativeElement as HTMLElement;

        datePickers[0].updated.emit({ date: startDate });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();

        expect(rowsMock).toHaveBeenCalledTimes(1);
        expect(component.reportData()).toHaveLength(3);

        datePickers[0].updated.emit({ date: null });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();

        expect(component.startDate()).toBeNull();
        expect(component.reportData()).toEqual([]);
        expect(compiled.querySelector('.reports-empty-message')?.textContent).toContain('i18n_reports_select_filter');
        expect(rowsMock).toHaveBeenCalledTimes(1);

        datePickers[1].updated.emit({ date: endDate });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();

        expect(rowsMock).toHaveBeenCalledTimes(2);
        expect(rowsMock).toHaveBeenLastCalledWith({
            end: DateTime.fromJSDate(endDate).endOf('day').toISO(),
        });
        expect(component.reportData()).toHaveLength(3);

        datePickers[1].updated.emit({ date: null });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();

        expect(component.endDate()).toBeNull();
        expect(component.reportData()).toEqual([]);
        expect(compiled.querySelector('.reports-empty-message')?.textContent).toContain('i18n_reports_select_filter');
        expect(compiled.querySelector('xm-paginator')).toBeNull();
        expect(rowsMock).toHaveBeenCalledTimes(2);
    });

    it('should keep the table visible when a selected date returns no reports', () => {
        rowsMock.mockReturnValueOnce(of(result([])));
        const datePicker = fixture.debugElement.query(By.directive(DatePickerComponent))
            .componentInstance as DatePickerComponent;

        datePicker.updated.emit({ date: new Date(2026, 2, 1) });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();

        const compiled = fixture.nativeElement as HTMLElement;
        expect(rowsMock).toHaveBeenCalledTimes(1);
        expect(compiled.querySelector('table')).toBeTruthy();
        expect(compiled.querySelectorAll('thead th').length).toBeGreaterThan(0);
        expect(compiled.querySelector('.reports-empty-message')?.textContent).toContain(
            'Valituilla hakuehdoilla ei löytynyt tietoja.',
        );
        expect(compiled.querySelector('xm-paginator')).toBeNull();
    });

    it('should discard cached results when every filter is cleared', () => {
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData()).toHaveLength(3);

        component.email.set('');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData()).toEqual([]);
        expect(rowsMock).toHaveBeenCalledTimes(1);

        component.studentNumber.set('123');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData().map((row) => row.firstName)).toEqual(['Alice']);
        expect(rowsMock).toHaveBeenCalledTimes(2);
    });

    it('should ignore a superseded request when a server filter changes', () => {
        const staleResponse = new Subject<{ total: number; rows: ReportRow[] }>();
        const currentResponse = new Subject<{ total: number; rows: ReportRow[] }>();
        rowsMock.mockReturnValueOnce(staleResponse).mockReturnValueOnce(currentResponse);

        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(rowsMock).toHaveBeenCalledTimes(1);

        component.status.set('PUBLISHED');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(rowsMock).toHaveBeenCalledTimes(2);

        currentResponse.next(result([mockRows[0]]));
        staleResponse.next(result([mockRows[1]]));
        expect(component.reportData().map((row) => row.firstName)).toEqual(['Alice']);
    });

    it('should ask for rows by selected exam execution type', () => {
        component.examTypeChanged({ id: 'PUBLIC', value: 'PUBLIC', label: 'i18n_public_exam' });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        const data = component.reportData();
        expect(data.length).toBe(1);
        expect(data[0].firstName).toBe('Alice');
        expect(data[0].examType).toBe('i18n_public_exam');
    });

    it('should ask for rows by PRIVATE exam execution type', () => {
        component.examTypeChanged({ id: 'PRIVATE', value: 'PRIVATE', label: 'i18n_private_exam' });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        const data = component.reportData();
        expect(data.length).toBe(1);
        expect(data[0].firstName).toBe('Bob');
        expect(data[0].examType).toBe('i18n_private_exam');
    });

    it('should clear exam type filter when undefined is selected', () => {
        component.examTypeChanged({ id: 'PUBLIC', value: 'PUBLIC', label: 'i18n_public_exam' });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData().length).toBe(1);

        component.examTypeChanged(undefined);
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData().length).toBe(0); // Because no filters are active now
    });

    it('should include all matching types when another filter is active and exam type is cleared', () => {
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData().length).toBe(3);

        component.examTypeChanged({ id: 'MATURITY', value: 'MATURITY', label: 'i18n_maturity' });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData().length).toBe(1);
        expect(component.reportData()[0].firstName).toBe('Charlie');

        component.examTypeChanged(undefined);
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData().length).toBe(3);
    });

    it('should initialize examMethodOptions with implementation types', () => {
        const options = component.examMethodOptions();
        expect(options).toEqual([
            { id: 'AQUARIUM', value: 'AQUARIUM', label: 'i18n_examination_type_aquarium' },
            { id: 'CLIENT_AUTH', value: 'CLIENT_AUTH', label: 'i18n_examination_type_seb' },
            { id: 'WHATEVER', value: 'WHATEVER', label: 'i18n_examination_type_home_exam' },
        ]);
    });

    it('should ask for rows by selected exam method (implementation)', () => {
        component.examMethodChanged({
            id: 'AQUARIUM',
            value: 'AQUARIUM',
            label: 'i18n_examination_type_aquarium',
        });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        const data = component.reportData();
        expect(data.length).toBe(1);
        expect(data[0].firstName).toBe('Alice');
        expect(data[0].examMethod).toBe('i18n_examination_type_aquarium');
    });

    it('should ask for rows by CLIENT_AUTH exam method', () => {
        component.examMethodChanged({
            id: 'CLIENT_AUTH',
            value: 'CLIENT_AUTH',
            label: 'i18n_examination_type_seb',
        });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        const data = component.reportData();
        expect(data.length).toBe(1);
        expect(data[0].firstName).toBe('Bob');
        expect(data[0].examMethod).toBe('i18n_examination_type_seb');
    });

    it('should clear exam method filter when undefined is selected', () => {
        component.examMethodChanged({
            id: 'AQUARIUM',
            value: 'AQUARIUM',
            label: 'i18n_examination_type_aquarium',
        });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData().length).toBe(1);

        component.examMethodChanged(undefined);
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData().length).toBe(0); // Because no filters are active now
    });

    it('should combine exam type and exam method filters', () => {
        component.examTypeChanged({ id: 'PUBLIC', value: 'PUBLIC', label: 'i18n_public_exam' });
        component.examMethodChanged({
            id: 'CLIENT_AUTH',
            value: 'CLIENT_AUTH',
            label: 'i18n_examination_type_seb',
        });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData().length).toBe(0); // No exam is both PUBLIC and CLIENT_AUTH in mock data

        component.examMethodChanged({
            id: 'AQUARIUM',
            value: 'AQUARIUM',
            label: 'i18n_examination_type_aquarium',
        });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData().length).toBe(1);
        expect(component.reportData()[0].firstName).toBe('Alice');
    });

    it('should configure additionalInfo column with i18n_locked_assessment_additional_info label', () => {
        const columns = component.columnOptions();
        const additionalInfoCol = columns.find((c) => c.id === 'additionalInfo');
        expect(additionalInfoCol).toBeDefined();
        expect(additionalInfoCol?.label).toBe('i18n_locked_assessment_additional_info');
    });

    it('should map additionalInfo from exam assessmentInfo', () => {
        component.email.set('alice@example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        const data = component.reportData();
        expect(data.length).toBe(1);
        expect(data[0].additionalInfo).toBe('Locked review feedback details');
    });

    it('should search every report column case-insensitively without another reservation request', () => {
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        const requestCount = rowsMock.mock.calls.length;

        const columns = component.columnOptions();
        const firstRow = Object.fromEntries(columns.map(({ id }) => [id, `first-${id}`])) as unknown as ReportRow;
        const secondRow = Object.fromEntries(columns.map(({ id }) => [id, `second-${id}`])) as unknown as ReportRow;
        component.reportData.set([firstRow, secondRow]);

        for (const { id } of columns) {
            component.setColumnSearch(id, `FIRST-${id}`);
            expect(component.sortedReportData()).toEqual([firstRow]);
            component.setColumnSearch(id, '');
        }

        expect(component.sortedReportData()).toEqual([firstRow, secondRow]);
        expect(rowsMock).toHaveBeenCalledTimes(requestCount);
    });

    it('should combine column searches and restore rows when a search is cleared', () => {
        const columns = component.columnOptions();
        const firstRow = Object.fromEntries(columns.map(({ id }) => [id, `first-${id}`])) as unknown as ReportRow;
        const secondRow = Object.fromEntries(columns.map(({ id }) => [id, `second-${id}`])) as unknown as ReportRow;
        component.reportData.set([firstRow, secondRow]);

        component.setColumnSearch('firstName', 'first-');
        component.setColumnSearch('courseCode', 'second-');
        expect(component.sortedReportData()).toEqual([]);

        component.setColumnSearch('courseCode', '');
        expect(component.sortedReportData()).toEqual([firstRow]);

        component.setColumnSearch('firstName', '');
        expect(component.sortedReportData()).toEqual([firstRow, secondRow]);
    });

    it('should suggest distinct nonempty values on focus and while typing', () => {
        const makeRow = () =>
            Object.fromEntries(component.columnOptions().map(({ id }) => [id, ''])) as unknown as ReportRow;
        const missingValueRow = { ...makeRow(), firstName: undefined } as unknown as ReportRow;
        const rows = [
            { ...makeRow(), firstName: 'Alice' },
            { ...makeRow(), firstName: 'alice' },
            { ...makeRow(), firstName: '' },
            missingValueRow,
            { ...makeRow(), firstName: 'Bob' },
            { ...makeRow(), firstName: 'Alina' },
        ];
        component.reportData.set(rows);

        const query = new Subject<string>();
        const suggestions: string[][] = [];
        component
            .columnSearchTypeahead('firstName')(query)
            .subscribe((items) => suggestions.push(items));

        component.showColumnSearchSuggestions('firstName', '');
        expect(suggestions.at(-1)).toEqual(['Alice', 'Bob', 'Alina']);

        query.next('AL');
        vi.advanceTimersByTime(75);
        expect(suggestions.at(-1)).toEqual(['Alice', 'Alina']);
    });

    it('should suggest values matching other column searches while ignoring its own search', () => {
        const columns = component.columnOptions();
        const makeRow = (firstName: string, courseCode: string) =>
            Object.fromEntries(
                columns.map(({ id }) => [id, id === 'firstName' ? firstName : id === 'courseCode' ? courseCode : '']),
            ) as unknown as ReportRow;
        component.reportData.set([makeRow('Alice', 'CS101'), makeRow('Bob', 'BIO201')]);
        component.setColumnSearch('firstName', 'no matching student');
        component.setColumnSearch('courseCode', 'bio');

        const query = new Subject<string>();
        const suggestions: string[][] = [];
        component
            .columnSearchTypeahead('firstName')(query)
            .subscribe((items) => suggestions.push(items));

        query.next('');
        vi.advanceTimersByTime(75);
        expect(component.sortedReportData()).toEqual([]);
        expect(suggestions.at(-1)).toEqual(['Bob']);

        component.setColumnSearch('courseCode', 'no matching course');
        query.next('');
        vi.advanceTimersByTime(75);
        expect(suggestions.at(-1)).toEqual([]);

        component.setColumnSearch('courseCode', '');
        query.next('');
        vi.advanceTimersByTime(75);
        expect(suggestions.at(-1)).toEqual(['Alice', 'Bob']);
    });

    it('should limit suggestions but search values beyond the initial results', () => {
        const columns = component.columnOptions();
        component.reportData.set(
            Array.from(
                { length: 12 },
                (_, index) =>
                    Object.fromEntries(
                        columns.map(({ id }) => [id, id === 'firstName' ? `Student ${index + 1}` : '']),
                    ) as unknown as ReportRow,
            ),
        );

        const query = new Subject<string>();
        const suggestions: string[][] = [];
        component
            .columnSearchTypeahead('firstName')(query)
            .subscribe((items) => suggestions.push(items));
        query.next('');
        vi.advanceTimersByTime(75);
        expect(suggestions.at(-1)).toHaveLength(10);

        query.next('Student 12');
        vi.advanceTimersByTime(75);
        expect(suggestions.at(-1)).toEqual(['Student 12']);
    });

    it('should coalesce rapid suggestion queries and scan using the latest term', () => {
        const columns = component.columnOptions();
        component.reportData.set(
            Array.from(
                { length: 20 },
                (_, index) =>
                    Object.fromEntries(
                        columns.map(({ id }) => [id, id === 'firstName' ? `Student ${index}` : '']),
                    ) as unknown as ReportRow,
            ),
        );

        const query = new Subject<string>();
        const suggestions: string[][] = [];
        const suggestionComponent = component as unknown as {
            columnSearchSuggestions: (columnId: string, term: string) => string[];
        };
        const suggestionScan = vi.spyOn(suggestionComponent, 'columnSearchSuggestions');
        component
            .columnSearchTypeahead('firstName')(query)
            .subscribe((items) => suggestions.push(items));

        query.next('S');
        vi.advanceTimersByTime(25);
        query.next('St');
        vi.advanceTimersByTime(25);
        query.next('Student 19');
        vi.advanceTimersByTime(74);
        expect(suggestionScan).not.toHaveBeenCalled();

        vi.advanceTimersByTime(1);
        expect(suggestionScan).toHaveBeenCalledTimes(1);
        expect(suggestions.at(-1)).toEqual(['Student 19']);
    });

    it('should use translated displayed values for assessment status suggestions', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fi', { i18n_exam_status_published: 'Published assessment' }, true);
        component.reportData.set([
            ...['PUBLISHED', 'PUBLISHED', ''].map(
                (assessmentStatus) =>
                    Object.fromEntries(
                        component
                            .columnOptions()
                            .map(({ id }) => [id, id === 'assessmentStatus' ? assessmentStatus : '']),
                    ) as unknown as ReportRow,
            ),
        ]);

        const query = new Subject<string>();
        const suggestions: string[][] = [];
        component
            .columnSearchTypeahead('assessmentStatus')(query)
            .subscribe((items) => suggestions.push(items));
        component.showColumnSearchSuggestions('assessmentStatus', 'PUBLISHED');

        expect(suggestions.at(-1)).toEqual(['Published assessment']);
    });

    it('should cache repeated status translations and refresh suggestions when language changes', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fi', { i18n_exam_status_published: 'Published assessment' }, true);
        translate.setTranslation('en', { i18n_exam_status_published: 'Published exam' }, true);
        translate.use('fi').subscribe();
        component.reportData.set(
            ['PUBLISHED', 'PUBLISHED', ''].map(
                (assessmentStatus) =>
                    Object.fromEntries(
                        component
                            .columnOptions()
                            .map(({ id }) => [id, id === 'assessmentStatus' ? assessmentStatus : '']),
                    ) as unknown as ReportRow,
            ),
        );

        const instant = vi.spyOn(translate, 'instant');
        const query = new Subject<string>();
        const suggestions: string[][] = [];
        component
            .columnSearchTypeahead('assessmentStatus')(query)
            .subscribe((items) => suggestions.push(items));
        component.showColumnSearchSuggestions('assessmentStatus', 'PUBLISHED');

        expect(suggestions.at(-1)).toEqual(['Published assessment']);
        expect(instant).toHaveBeenCalledTimes(2);

        query.next('PUBLISHED');
        vi.advanceTimersByTime(75);
        expect(instant).toHaveBeenCalledTimes(2);

        translate.use('en').subscribe();
        expect(suggestions.at(-1)).toEqual(['Published exam']);
        expect(instant).toHaveBeenCalledTimes(4);
    });

    it('should select a suggestion and refresh suggestions when report data changes without another request', () => {
        const columns = component.columnOptions();
        const makeRow = (firstName: string) =>
            Object.fromEntries(
                columns.map(({ id }) => [id, id === 'firstName' ? firstName : '']),
            ) as unknown as ReportRow;
        const requestCount = rowsMock.mock.calls.length;
        component.reportData.set([makeRow('Alice')]);

        const query = new Subject<string>();
        const suggestions: string[][] = [];
        component
            .columnSearchTypeahead('firstName')(query)
            .subscribe((items) => suggestions.push(items));
        query.next('');
        vi.advanceTimersByTime(75);
        expect(suggestions.at(-1)).toEqual(['Alice']);

        component.selectColumnSearch('firstName', { item: 'Alice' } as Parameters<
            ReportsV2Component['selectColumnSearch']
        >[1]);
        expect(component.columnSearchTerms()['firstName']).toBe('Alice');
        expect(component.sortedReportData()).toEqual([makeRow('Alice')]);

        component.reportData.set([makeRow('Bob')]);
        query.next('B');
        vi.advanceTimersByTime(75);
        expect(suggestions.at(-1)).toEqual(['Bob']);
        expect(rowsMock).toHaveBeenCalledTimes(requestCount);
    });

    it('should render a body-attached column typeahead and open suggestions on focus', () => {
        const columns = component.columnOptions();
        const row = Object.fromEntries(
            columns.map(({ id }) => [id, id === 'firstName' ? 'Alice' : '']),
        ) as unknown as ReportRow;
        component.reportData.set([row]);
        fixture.detectChanges();

        const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
            '#column-search-firstName',
        );
        expect(input?.getAttribute('type')).toBe('search');
        expect(input?.getAttribute('container')).toBe('body');
        input?.dispatchEvent(new FocusEvent('focus'));
        fixture.detectChanges();

        expect(document.body.querySelector('ngb-typeahead-window')?.textContent).toContain('Alice');
    });

    it('should search translated assessment status text', () => {
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('fi', { i18n_exam_status_published: 'Published assessment' }, true);
        component.email.set('alice@example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        component.setColumnSearch('assessmentStatus', 'PUBLISHED ASSESSMENT');

        expect(component.sortedReportData().map((row) => row.firstName)).toEqual(['Alice']);
    });

    it('should keep column search controls available when no rows match', () => {
        const columns = component.columnOptions();
        const row = Object.fromEntries(columns.map(({ id }) => [id, `value-${id}`])) as unknown as ReportRow;
        component.searched.set(true);
        component.reportData.set([row]);
        component.setColumnSearch('firstName', 'no match');
        fixture.detectChanges();

        const compiled = fixture.nativeElement as HTMLElement;
        expect(compiled.querySelector('table')).toBeTruthy();
        expect(compiled.querySelector('#column-search-firstName')).toBeTruthy();
        expect(compiled.querySelector('.reports-empty-message')?.textContent).toContain(
            'Valituilla hakuehdoilla ei löytynyt tietoja.',
        );
    });

    it('should clear a column search when that column is hidden', () => {
        const columns = component.columnOptions();
        const row = Object.fromEntries(columns.map(({ id }) => [id, `value-${id}`])) as unknown as ReportRow;
        component.reportData.set([row]);
        component.setColumnSearch('firstName', 'value-firstName');

        component.toggleColumn('firstName');
        fixture.detectChanges();

        expect(component.sortedReportData()).toEqual([row]);
        expect((fixture.nativeElement as HTMLElement).querySelector('#column-search-firstName')).toBeFalsy();

        component.toggleColumn('firstName');
        fixture.detectChanges();
        expect(
            (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('#column-search-firstName')?.value,
        ).toBe('');
    });

    it('should render sortable icon when column is unsorted and caret icons when sorted', () => {
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();

        const compiled = fixture.nativeElement as HTMLElement;
        const thElements = Array.from(compiled.querySelectorAll('th.sortable'));
        expect(thElements.length).toBeGreaterThan(0);

        // When unsorted, firstName column should display bi-arrow-down-up
        const firstNameTh = thElements.find((th) => th.textContent?.includes('i18n_firstname'));
        expect(firstNameTh).toBeDefined();
        expect(firstNameTh?.querySelector('i.bi-arrow-down-up')).toBeTruthy();

        // Sort ascending by firstName
        component.sort('firstName');
        fixture.detectChanges();
        expect(component.sortColumn()).toBe('firstName');
        expect(component.sortDirection()).toBe('asc');
        expect(firstNameTh?.querySelector('i.bi-caret-up-fill')).toBeTruthy();
        expect(firstNameTh?.querySelector('i.bi-arrow-down-up')).toBeFalsy();

        // Sort descending by firstName
        component.sort('firstName');
        fixture.detectChanges();
        expect(component.sortDirection()).toBe('desc');
        expect(firstNameTh?.querySelector('i.bi-caret-down-fill')).toBeTruthy();
        expect(firstNameTh?.querySelector('i.bi-arrow-down-up')).toBeFalsy();
    });

    it('should offer every filter and send them with the query', () => {
        const root = fixture.nativeElement as HTMLElement;
        for (const id of [
            'student-search',
            'exam-search',
            'student-number',
            'eppn',
            'email',
            'course-search',
            'stage-search',
            'teacher-search',
            'exam-type-search',
            'exam-method-search',
        ]) {
            expect(root.querySelector(`#${id}`), id).toBeTruthy();
            expect(root.querySelector(`label[for="${id}"]`), id).toBeTruthy();
        }
        const email = root.querySelector('#email') as HTMLInputElement;
        email.value = 'alice@example.com';
        email.dispatchEvent(new Event('input'));
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData().map((row) => row.firstName)).toEqual(['Alice']);
        component.student.set({ id: 3 } as User);
        component.clearStudent();
        expect(component.student()).toBeUndefined();
    });

    it('should clear every filter and the report with one button', () => {
        const root = fixture.nativeElement as HTMLElement;
        component.startPicker().setDate(new NgbDate(2026, 3, 1));
        component.endPicker().setDate(new NgbDate(2026, 3, 2));
        component.stageSelect().selectOption(component.statusOptions()[0]);
        component.examTypeSelect().selectOption(component.examTypeOptions()[0]);
        component.examMethodSelect().selectOption(component.examMethodOptions()[0]);
        component.student.set({ id: 1 } as User);
        component.exam.set({ id: 2 } as Exam);
        component.teacher.set({ id: 3 } as User);
        component.course.set({ id: 1 } as Course);
        component.studentNumber.set('123');
        component.eppn.set('alice');
        component.email.set('alice');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData()).toHaveLength(1);
        // Typed but not chosen from the list
        const teacherInput = root.querySelector('#teacher-search') as HTMLInputElement;
        teacherInput.value = 'Olli';

        Array.from(root.querySelectorAll('button'))
            .find((button) => button.textContent?.includes('i18n_reports_clear_filters'))
            ?.click();
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();

        expect(component.startDate()).toBeNull();
        expect(component.endDate()).toBeNull();
        for (const value of [component.student(), component.exam(), component.teacher(), component.course()]) {
            expect(value).toBeUndefined();
        }
        for (const select of [component.stageSelect(), component.examTypeSelect(), component.examMethodSelect()]) {
            expect(select.selected()).toBeUndefined();
        }
        expect(component['isAnyFilterActive']()).toBe(false);
        expect(teacherInput.value).toBe('');
        expect(component.reportData()).toEqual([]);
        expect(rowsMock).toHaveBeenCalledTimes(1);
        expect(root.querySelector('.reports-empty-message')?.textContent).toContain('i18n_reports_select_filter');
    });

    it('should tell that a report is loading, also when it is refreshed or its filters are cleared', () => {
        const root = fixture.nativeElement as HTMLElement;
        const responses = [new Subject(), new Subject(), new Subject()];
        responses.forEach((response) => rowsMock.mockReturnValueOnce(response));
        const message = () => root.querySelector('.reports-empty-message')?.textContent;

        component.status.set('GRADED');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();
        expect(component.loading()).toBe(true);
        expect(message()).toContain('i18n_loading');
        expect(root.querySelector('.reports-result-count .spinner-border')).toBeTruthy();

        responses[0].next(result([]));
        fixture.detectChanges();
        expect(component.loading()).toBe(false);
        expect(message()).toContain('Valituilla hakuehdoilla ei löytynyt tietoja.');

        component.refreshReport();
        expect(component.loading()).toBe(true);
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        responses[1].error(new Error('request failed'));
        expect(component.loading()).toBe(false);
        consoleError.mockRestore();

        component.refreshReport();
        expect(component.loading()).toBe(true);
        component.clearFilters();
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();
        expect(component.loading()).toBe(false);
        expect(message()).toContain('i18n_reports_select_filter');
    });

    it('should colour the exam states', () => {
        expect(component['stateClass']('GRADED_LOGGED')).toBe('state-success');
        expect(component['stateClass']('NO_SHOW')).toBe('state-danger');
        expect(component['stateClass']('ARCHIVED')).toBe('');
    });

    it('should tell a failed load from an empty one and retry it with the refresh button', () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        rowsMock.mockReturnValueOnce(throwError(() => new Error('request failed')));
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();
        const root = fixture.nativeElement as HTMLElement;
        expect(root.querySelector('.reports-empty-message')?.textContent).toContain('i18n_reports_load_failed');

        Array.from(root.querySelectorAll('button'))
            .find((button) => button.textContent?.includes('i18n_refresh_report'))
            ?.click();
        fixture.detectChanges();
        expect(component.loadFailed()).toBe(false);
        expect(component.reportData()).toHaveLength(3);
        consoleError.mockRestore();
    });

    it('should not sort when a resize ends inside the header', () => {
        const header = (fixture.nativeElement as HTMLElement).querySelector('.column-header-row th') as HTMLElement;
        vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({ width: 150, left: 0, right: 150 } as DOMRect);
        const pointer = (type: string, clientX: number) =>
            Object.assign(new Event(type, { bubbles: true }), { clientX, pointerId: 1, button: 0 });
        const click = () => header.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: 50 }));

        header.dispatchEvent(pointer('pointerdown', 148));
        document.dispatchEvent(pointer('pointermove', 50));
        document.dispatchEvent(pointer('pointerup', 50));
        click();
        expect(component.sortColumn()).toBeUndefined();

        header.dispatchEvent(pointer('pointerdown', 50));
        click();
        expect(component.sortColumn()).toBe('firstName');
    });

    const rowNamed = (firstName: string) =>
        Object.fromEntries(
            component.columnOptions().map(({ id }) => [id, id === 'firstName' ? firstName : '']),
        ) as unknown as ReportRow;

    it('should keep what was typed in a column search on Enter', () => {
        component.reportData.set(['Smith', 'Smirnov'].map(rowNamed));
        fixture.detectChanges();
        const input = (fixture.nativeElement as HTMLElement).querySelector(
            '#column-search-firstName',
        ) as HTMLInputElement;
        input.dispatchEvent(new FocusEvent('focus'));
        input.value = 'smi';
        input.dispatchEvent(new Event('input'));
        vi.advanceTimersByTime(75);
        fixture.detectChanges();
        expect(document.body.querySelector('ngb-typeahead-window')).toBeTruthy();
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(component.columnSearchTerms()['firstName']).toBe('smi');
        expect(component.sortedReportData()).toHaveLength(2);
    });

    it('should not open suggestions on a language change unless the search has focus', () => {
        component.reportData.set([rowNamed('Alice')]);
        fixture.detectChanges();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {}, true);
        translate.use('en').subscribe();
        fixture.detectChanges();
        expect(document.body.querySelectorAll('ngb-typeahead-window')).toHaveLength(0);
    });

    it('should tell when the table has only the first rows of the report', () => {
        rowsMock.mockReturnValueOnce(of(result(manyRows(40), 85_714)));
        TestBed.inject(TranslateService).setTranslation('fi', { i18n_reports_partial: '{{shown}} / {{total}}' }, true);
        const notice = () => (fixture.nativeElement as HTMLElement).querySelector('.xm-alert')?.textContent?.trim();
        fixture.detectChanges();
        expect(notice()).toBeUndefined();

        component.status.set('GRADED');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();
        expect(notice()).toBe('40 / 85714');

        // The rows left out may match a column search that none of these do
        component.setColumnSearch('firstName', 'nobody');
        component['generateReportXlsx']();
        expect(downloadMock).toHaveBeenCalledTimes(1);

        component.clearFilters();
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();
        expect(notice()).toBeUndefined();
    });

    it('should ask for the spreadsheet with the filters, column searches and visible columns', () => {
        TestBed.inject(TranslateService).setTranslation(
            'fi',
            { i18n_firstname: 'Etunimi', i18n_exam_status_graded: 'Arvioitu', i18n_maturity: 'Kypsyysnäyte' },
            true,
        );
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        component.hideAllColumns();
        component.toggleColumn('examName');
        component.toggleColumn('firstName');
        component.setColumnSearch('firstName', ' A ');

        component['generateReportXlsx']();

        const [report, filename] = downloadMock.mock.calls[0];
        expect(report).toMatchObject({
            filter: { email: 'example.com' },
            // In the order of the table
            columns: [
                { id: 'firstName', label: 'Etunimi' },
                { id: 'examName', label: 'i18n_exam_name' },
            ],
            columnSearch: { firstName: 'a' },
            texts: {
                i18n_exam_status_graded: 'Arvioitu',
                i18n_maturity: 'Kypsyysnäyte',
                i18n_approved: 'i18n_approved',
            },
        });
        expect(filename).toMatch(/^report_.*\.xlsx$/);
    });

    it('should not ask for a spreadsheet of an empty report', () => {
        component['generateReportXlsx']();
        expect(downloadMock).not.toHaveBeenCalled();
    });

    it('should ask for everything chosen, with whole days', () => {
        component.student.set({ id: 3 } as User);
        component.teacher.set({ id: 2 } as User);
        component.exam.set({ id: 7 } as Exam);
        component.course.set({ id: 5 } as Course);
        component.status.set('GRADED');
        component.examType.set('PUBLIC');
        component.examMethod.set('AQUARIUM');
        component.eppn.set('sauli');
        component.studentNumber.set('S1');
        component.startDate.set(new Date(2026, 5, 1));
        component.endDate.set(new Date(2026, 5, 30));
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        const filter = rowsMock.mock.calls.at(-1)![0];
        expect(filter).toMatchObject({
            studentId: 3,
            ownerId: 2,
            examId: 7,
            courseId: 5,
            state: 'GRADED',
            examType: 'PUBLIC',
            examMethod: 'AQUARIUM',
            eppn: 'sauli',
            studentNumber: 'S1',
        });
        expect(new Date(filter.start)).toEqual(new Date(2026, 5, 1));
        // The end date counts as a whole day
        expect(new Date(filter.end)).toEqual(new Date(2026, 5, 30, 23, 59, 59, 999));
    });

    it('should show the translation keys of rows as text', () => {
        TestBed.inject(TranslateService).setTranslation(
            'fi',
            { i18n_public_exam: 'Yleinen tentti', i18n_approved: 'Hyväksytty' },
            true,
        );
        rowsMock.mockReturnValueOnce(
            of(result([reportRow({ examType: 'i18n_public_exam', grade: 'i18n_approved', gradeScale: '0-5' })])),
        );
        component.status.set('GRADED');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        expect(component.reportData()[0]).toMatchObject({
            examType: 'Yleinen tentti',
            grade: 'Hyväksytty',
            gradeScale: '0-5',
        });
    });
});
