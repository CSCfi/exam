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
import { CoursePickerService } from 'src/app/exam/editor/common/course-picker.service';
import type { Course, Exam, ExamExecutionType, Implementation } from 'src/app/exam/exam.model';
import { ExamService } from 'src/app/exam/exam.service';
import { ReservationService } from 'src/app/reservation/reservation.service';
import type { User } from 'src/app/session/session.model';
import { DatePickerComponent } from 'src/app/shared/date/date-picker.component';
import { FileService } from 'src/app/shared/file/file.service';
import { CommonExamService } from 'src/app/shared/miscellaneous/common-exam.service';
import { vi } from 'vitest';
import { ReportsV2Component } from './reports-v2.component';

type ReportDataRow = ReturnType<ReportsV2Component['reportData']>[number];

describe('ReportsV2Component', () => {
    let component: ReportsV2Component;
    let fixture: ComponentFixture<ReportsV2Component>;
    let listReservationsMock: ReturnType<typeof vi.fn>;
    let downloadMock: ReturnType<typeof vi.fn>;

    const mockReservations = [
        {
            id: 1,
            user: {
                firstName: 'Alice',
                lastName: 'Smith',
                email: 'alice@example.com',
                eppn: 'alice@uni.fi',
                userIdentifier: '123',
            },
            enrolment: {
                exam: {
                    id: 101,
                    name: 'Public Exam 1',
                    course: { id: 1, code: 'CS101', name: 'Intro CS' },
                    executionType: { type: 'PUBLIC' } as ExamExecutionType,
                    implementation: 'AQUARIUM' as Implementation,
                    assessmentInfo: 'Locked review feedback details',
                    examRecord: {
                        timeStamp: '2026-03-01T10:00:00Z',
                        examScore: { examScore: '28.5' },
                    },
                },
            },
        },
        {
            id: 2,
            user: {
                firstName: 'Bob',
                lastName: 'Jones',
                email: 'bob@example.com',
                eppn: 'bob@uni.fi',
                userIdentifier: '456',
            },
            enrolment: {
                exam: {
                    id: 102,
                    name: 'Private Exam 1',
                    course: { id: 2, code: 'MATH101', name: 'Calculus' },
                    executionType: { type: 'PRIVATE' } as ExamExecutionType,
                    implementation: 'CLIENT_AUTH' as Implementation,
                    totalScore: 50,
                },
            },
        },
        {
            id: 3,
            user: {
                firstName: 'Charlie',
                lastName: 'Brown',
                email: 'charlie@example.com',
                eppn: 'charlie@uni.fi',
                userIdentifier: '789',
            },
            enrolment: {
                exam: {
                    id: 103,
                    name: 'Maturity Exam 1',
                    course: { id: 3, code: 'FIN101', name: 'Finnish' },
                    executionType: { type: 'MATURITY' } as ExamExecutionType,
                    implementation: 'WHATEVER' as Implementation,
                },
            },
        },
        {
            id: 4,
            user: {
                firstName: 'David',
                lastName: 'Deleted',
                email: 'david@example.com',
                eppn: 'david@uni.fi',
                userIdentifier: '999',
            },
            enrolment: {
                exam: {
                    id: 104,
                    name: 'Deleted Exam',
                    course: { id: 4, code: 'DEL101', name: 'Deleted' },
                    executionType: { type: 'PUBLIC' } as ExamExecutionType,
                    implementation: 'AQUARIUM' as Implementation,
                    state: 'DELETED',
                },
            },
        },
    ];

    const createLargeResult = (count: number) =>
        Array.from({ length: count }, (_, index) => {
            const source = mockReservations[index % mockReservations.length];
            return {
                ...source,
                id: index + 1,
                externalUserRef: index % 2 === 0 ? `external-${index}` : undefined,
                participation: index % 3 === 0 ? { started: '2026-03-01T10:00:00Z' } : undefined,
                user: {
                    ...source.user,
                    firstName: `Student${index}`,
                    email: `student${index}@example.com`,
                    eppn: `student${index}@uni.fi`,
                    userIdentifier: `${index}`,
                },
                enrolment: {
                    ...source.enrolment,
                    exam: { ...source.enrolment.exam, id: index + 101 },
                },
            };
        });

    beforeEach(async () => {
        vi.useFakeTimers();
        listReservationsMock = vi.fn().mockReturnValue(of(mockReservations));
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
                        listReservations$: listReservationsMock,
                        printExamState: vi.fn().mockReturnValue('Published'),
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
                {
                    provide: FileService,
                    useValue: {
                        download: downloadMock,
                    },
                },
            ],
        }).compileComponents();

        const translate = TestBed.inject(TranslateService);
        translate.setTranslation(
            'fi',
            {
                i18n_reports_page_indicator: 'Sivu {{current}} / {{total}}',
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
        expect(compiled.querySelector('nav[aria-label="i18n_reports_pagination"]')).toBeNull();
        expect(listReservationsMock).not.toHaveBeenCalled();
    });

    it('should reuse the large reservation and event result when local filters change', () => {
        const largeResult = createLargeResult(1000);
        listReservationsMock.mockReturnValue(of(largeResult));

        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(listReservationsMock).toHaveBeenCalledTimes(1);
        expect(component.reportData()).toHaveLength(750);

        component.email.set('student1@example.com');
        component.studentNumber.set('1');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        expect(component.reportData().map((row) => row.firstName)).toEqual(['Student1']);
        expect(listReservationsMock).toHaveBeenCalledTimes(1);
    });

    it('should render 30 globally sorted rows per page and reset pagination after changes', () => {
        listReservationsMock.mockReturnValueOnce(of(createLargeResult(1003)));
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        component.sort('firstName');
        const sortedRows = component.sortedReportData();
        expect(sortedRows).toHaveLength(753);
        expect(component.totalPages()).toBe(26);
        expect(component.paginatedReportData()).toEqual(sortedRows.slice(0, 30));

        fixture.detectChanges();
        const compiled = fixture.nativeElement as HTMLElement;
        expect(compiled.querySelector('.reports-empty-message')).toBeNull();
        const resultCount = compiled.querySelector('.reports-result-count');
        expect(resultCount?.textContent).toContain('Hakutuloksia: 753 (näytetään 30)');
        const pageSizeSelect = compiled.querySelector('#reports-page-size') as HTMLSelectElement;
        expect(Array.from(pageSizeSelect.options, (option) => option.value)).toEqual(['30', '50', '100', '250']);
        const pagination = compiled.querySelector('nav[aria-label="i18n_reports_pagination"]');
        expect(pagination).toBeTruthy();
        const previousButton = Array.from(pagination?.querySelectorAll('button') ?? []).find((button) =>
            button.textContent?.includes('i18n_reports_previous_page'),
        );
        const nextButton = Array.from(pagination?.querySelectorAll('button') ?? []).find((button) =>
            button.textContent?.includes('i18n_reports_next_page'),
        );
        expect(previousButton?.disabled).toBe(true);
        expect(nextButton?.disabled).toBe(false);
        expect(pagination?.textContent).toContain('Sivu 1 / 26');
        expect(pagination?.querySelector('.xm-badge')).toBeTruthy();
        expect(compiled.querySelectorAll('tbody tr')).toHaveLength(30);

        component.nextPage();
        expect(component.currentPage()).toBe(2);
        expect(component.paginatedReportData()).toEqual(sortedRows.slice(30, 60));
        fixture.detectChanges();
        expect(previousButton?.disabled).toBe(false);
        expect(pagination?.textContent).toContain('Sivu 2 / 26');
        expect(resultCount?.textContent).toContain('Hakutuloksia: 753 (näytetään 30)');
        expect(compiled.querySelectorAll('tbody tr')).toHaveLength(30);

        pageSizeSelect.value = '50';
        pageSizeSelect.dispatchEvent(new Event('change'));
        fixture.detectChanges();
        expect(component.pageSize()).toBe(50);
        expect(component.currentPage()).toBe(1);
        expect(component.totalPages()).toBe(16);
        expect(component.paginatedReportData()).toEqual(sortedRows.slice(0, 50));
        expect(resultCount?.textContent).toContain('Hakutuloksia: 753 (näytetään 50)');
        expect(compiled.querySelectorAll('tbody tr')).toHaveLength(50);

        component.currentPage.set(component.totalPages());
        fixture.detectChanges();
        expect(component.paginatedReportData()).toEqual(sortedRows.slice(750));
        expect(resultCount?.textContent).toContain('Hakutuloksia: 753 (näytetään 3)');
        expect(compiled.querySelectorAll('tbody tr')).toHaveLength(3);

        pageSizeSelect.value = '30';
        pageSizeSelect.dispatchEvent(new Event('change'));
        fixture.detectChanges();
        expect(component.currentPage()).toBe(1);

        component.previousPage();
        expect(component.currentPage()).toBe(1);

        component.currentPage.set(component.totalPages());
        expect(component.paginatedReportData()).toEqual(sortedRows.slice(750));
        fixture.detectChanges();
        expect(nextButton?.disabled).toBe(true);
        expect(compiled.querySelectorAll('tbody tr')).toHaveLength(3);

        component.setColumnSearch('firstName', 'Student100');
        expect(component.currentPage()).toBe(1);
        expect(component.sortedReportData().map((row) => row.firstName)).toEqual([
            'Student100',
            'Student1000',
            'Student1001',
            'Student1002',
        ]);
        expect(component.paginatedReportData()).toHaveLength(4);
        fixture.detectChanges();
        expect(resultCount?.textContent).toContain('Hakutuloksia: 4 (näytetään 4)');

        component.setColumnSearch('firstName', 'no matching student');
        fixture.detectChanges();
        expect(resultCount?.textContent).toContain('Hakutuloksia: 0 (näytetään 0)');
        expect(compiled.querySelector('.reports-empty-message')?.textContent).toContain(
            'Valituilla hakuehdoilla ei löytynyt tietoja.',
        );
        expect(compiled.querySelector('nav[aria-label="i18n_reports_pagination"]')).toBeNull();

        component.setColumnSearch('firstName', '');
        component.nextPage();
        component.sort('lastName');
        expect(component.currentPage()).toBe(1);

        component.nextPage();
        component.status.set('PUBLISHED');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData()).toHaveLength(3);
        expect(component.currentPage()).toBe(1);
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

    it('should report large-fixture processing metrics without timing thresholds', () => {
        listReservationsMock.mockReturnValueOnce(of(createLargeResult(1003)));
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        vi.useRealTimers();

        const filterStart = performance.now();
        component.setColumnSearch('firstName', 'Student');
        component.sort('firstName');
        const filteredRows = component.sortedReportData();
        const filterAndSortMs = performance.now() - filterStart;

        const suggestionComponent = component as unknown as {
            columnSearchSuggestions: (columnId: string, term: string) => string[];
        };
        const suggestionStart = performance.now();
        for (let scan = 0; scan < 5; scan++) {
            suggestionComponent.columnSearchSuggestions('assessmentStatus', 'published');
        }
        const fiveSuggestionScansMs = performance.now() - suggestionStart;

        fixture.detectChanges();
        const renderedRowCount = (fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr').length;
        const exportButton = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(
            (button) => button.textContent?.includes('i18n_export_excel'),
        );
        const exportStart = performance.now();
        exportButton?.click();
        const exportPreparationMs = performance.now() - exportStart;
        const exportedRows = downloadMock.mock.calls[0][2].body.rows as string[][];

        console.info(
            'reports-v2 large-fixture metrics',
            JSON.stringify({
                fixtureRows: 1003,
                matchingRows: filteredRows.length,
                endpointCalls: listReservationsMock.mock.calls.length,
                renderedRows: renderedRowCount,
                filterAndSortMs,
                fiveSuggestionScansMs,
                exportPreparationMs,
                exportedRows: exportedRows.length,
            }),
        );
        expect(filteredRows).toHaveLength(753);
        expect(listReservationsMock).toHaveBeenCalledTimes(1);
        expect(renderedRowCount).toBe(30);
        expect(exportedRows).toHaveLength(753);
    });

    it('should refetch when server filters change and when the report is refreshed', () => {
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(listReservationsMock).toHaveBeenCalledTimes(1);

        component.status.set('PUBLISHED');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(listReservationsMock).toHaveBeenCalledTimes(2);
        expect(listReservationsMock).toHaveBeenLastCalledWith({ state: 'PUBLISHED' });

        component.refreshReport();
        expect(listReservationsMock).toHaveBeenCalledTimes(3);
        expect(listReservationsMock).toHaveBeenLastCalledWith({ state: 'PUBLISHED' });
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

        expect(listReservationsMock).toHaveBeenCalledTimes(1);
        expect(listReservationsMock).toHaveBeenLastCalledWith({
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

        expect(listReservationsMock).toHaveBeenCalledTimes(1);
        expect(component.reportData()).toHaveLength(3);

        datePickers[0].updated.emit({ date: null });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();

        expect(component.startDate()).toBeNull();
        expect(component.reportData()).toEqual([]);
        expect(compiled.querySelector('.reports-empty-message')?.textContent).toContain('i18n_reports_select_filter');
        expect(listReservationsMock).toHaveBeenCalledTimes(1);

        datePickers[1].updated.emit({ date: endDate });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();

        expect(listReservationsMock).toHaveBeenCalledTimes(2);
        expect(listReservationsMock).toHaveBeenLastCalledWith({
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
        expect(compiled.querySelector('nav[aria-label="i18n_reports_pagination"]')).toBeNull();
        expect(listReservationsMock).toHaveBeenCalledTimes(2);
    });

    it('should keep the table visible when a selected date returns no reports', () => {
        listReservationsMock.mockReturnValueOnce(of([]));
        const datePicker = fixture.debugElement.query(By.directive(DatePickerComponent))
            .componentInstance as DatePickerComponent;

        datePicker.updated.emit({ date: new Date(2026, 2, 1) });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();

        const compiled = fixture.nativeElement as HTMLElement;
        expect(listReservationsMock).toHaveBeenCalledTimes(1);
        expect(compiled.querySelector('table')).toBeTruthy();
        expect(compiled.querySelectorAll('thead th').length).toBeGreaterThan(0);
        expect(compiled.querySelector('.reports-empty-message')?.textContent).toContain(
            'Valituilla hakuehdoilla ei löytynyt tietoja.',
        );
        expect(compiled.querySelector('nav[aria-label="i18n_reports_pagination"]')).toBeNull();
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
        expect(listReservationsMock).toHaveBeenCalledTimes(1);

        component.studentNumber.set('123');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData().map((row) => row.firstName)).toEqual(['Alice']);
        expect(listReservationsMock).toHaveBeenCalledTimes(2);
    });

    it('should not cache a failed result and should allow refresh to retry it', () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        listReservationsMock
            .mockReturnValueOnce(throwError(() => new Error('request failed')))
            .mockReturnValueOnce(of(mockReservations));

        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(listReservationsMock).toHaveBeenCalledTimes(1);

        component.email.set('alice@example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(component.reportData()).toEqual([]);
        expect(listReservationsMock).toHaveBeenCalledTimes(1);

        component.refreshReport();
        expect(component.reportData().map((row) => row.firstName)).toEqual(['Alice']);
        expect(listReservationsMock).toHaveBeenCalledTimes(2);
        consoleError.mockRestore();
    });

    it('should ignore a superseded request when a server filter changes', () => {
        const staleResponse = new Subject<typeof mockReservations>();
        const currentResponse = new Subject<typeof mockReservations>();
        listReservationsMock.mockReturnValueOnce(staleResponse).mockReturnValueOnce(currentResponse);

        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(listReservationsMock).toHaveBeenCalledTimes(1);

        component.status.set('PUBLISHED');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        expect(listReservationsMock).toHaveBeenCalledTimes(2);

        currentResponse.next([mockReservations[0]]);
        staleResponse.next([mockReservations[1]]);
        expect(component.reportData().map((row) => row.firstName)).toEqual(['Alice']);
    });

    it('should filter reservations by selected exam execution type', () => {
        component.examTypeChanged({ id: 'PUBLIC', value: 'PUBLIC', label: 'i18n_public_exam' });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        const data = component.reportData();
        expect(data.length).toBe(1);
        expect(data[0].firstName).toBe('Alice');
        expect(data[0].examType).toBe('i18n_public_exam');
    });

    it('should filter reservations by PRIVATE exam execution type', () => {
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

    it('should filter reservations by selected exam method (implementation)', () => {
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

    it('should filter reservations by CLIENT_AUTH exam method', () => {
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
        const requestCount = listReservationsMock.mock.calls.length;

        const columns = component.columnOptions();
        const firstRow = Object.fromEntries(columns.map(({ id }) => [id, `first-${id}`])) as unknown as ReportDataRow;
        const secondRow = Object.fromEntries(columns.map(({ id }) => [id, `second-${id}`])) as unknown as ReportDataRow;
        component.reportData.set([firstRow, secondRow]);

        for (const { id } of columns) {
            component.setColumnSearch(id, `FIRST-${id}`);
            expect(component.sortedReportData()).toEqual([firstRow]);
            component.setColumnSearch(id, '');
        }

        expect(component.sortedReportData()).toEqual([firstRow, secondRow]);
        expect(listReservationsMock).toHaveBeenCalledTimes(requestCount);
    });

    it('should combine column searches and restore rows when a search is cleared', () => {
        const columns = component.columnOptions();
        const firstRow = Object.fromEntries(columns.map(({ id }) => [id, `first-${id}`])) as unknown as ReportDataRow;
        const secondRow = Object.fromEntries(columns.map(({ id }) => [id, `second-${id}`])) as unknown as ReportDataRow;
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
            Object.fromEntries(component.columnOptions().map(({ id }) => [id, ''])) as unknown as ReportDataRow;
        const missingValueRow = { ...makeRow(), firstName: undefined } as unknown as ReportDataRow;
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
            ) as unknown as ReportDataRow;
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
                    ) as unknown as ReportDataRow,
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
                    ) as unknown as ReportDataRow,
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
                    ) as unknown as ReportDataRow,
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
                    ) as unknown as ReportDataRow,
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
            ) as unknown as ReportDataRow;
        const requestCount = listReservationsMock.mock.calls.length;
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
        expect(listReservationsMock).toHaveBeenCalledTimes(requestCount);
    });

    it('should render a body-attached column typeahead and open suggestions on focus', () => {
        const columns = component.columnOptions();
        const row = Object.fromEntries(
            columns.map(({ id }) => [id, id === 'firstName' ? 'Alice' : '']),
        ) as unknown as ReportDataRow;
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
        const row = Object.fromEntries(columns.map(({ id }) => [id, `value-${id}`])) as unknown as ReportDataRow;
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
        const row = Object.fromEntries(columns.map(({ id }) => [id, `value-${id}`])) as unknown as ReportDataRow;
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

    it('should sort and export only the filtered report rows', () => {
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        component.setColumnSearch('firstName', 'a');
        component.sort('firstName');
        component.sort('firstName');
        expect(component.sortedReportData().map((row) => row.firstName)).toEqual(['Charlie', 'Alice']);

        fixture.detectChanges();
        const exportButton = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(
            (button) => button.textContent?.includes('i18n_export_excel'),
        );
        exportButton?.click();

        const exportedRows = downloadMock.mock.calls[0][2].body.rows as string[][];
        expect(exportedRows.map((row) => row[0])).toEqual(['Charlie', 'Alice']);
    });

    it('should export all globally sorted matches from every page with selected columns', () => {
        listReservationsMock.mockReturnValueOnce(of(createLargeResult(1003)));
        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        component.sort('firstName');
        component.visibleColumns.set(['firstName', 'examId']);
        component.currentPage.set(component.totalPages());
        expect(component.paginatedReportData()).toHaveLength(3);

        fixture.detectChanges();
        const exportButton = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(
            (button) => button.textContent?.includes('i18n_export_excel'),
        );
        exportButton?.click();

        const { headers, rows } = downloadMock.mock.calls[0][2].body as { headers: string[]; rows: string[][] };
        expect(headers).toEqual(['i18n_firstname', 'i18n_exam_id']);
        expect(rows).toHaveLength(753);
        expect(rows.every((row) => row.length === 2)).toBe(true);
        expect(rows[0][0]).toBe('Student0');
        expect(rows.at(-1)?.[0]).toBe('Student998');
        expect(component.currentPage()).toBe(component.totalPages());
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

    it('should populate score from examScore when evaluation is locked', () => {
        component.email.set('alice@example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        const data = component.reportData();
        expect(data.length).toBe(1);
        expect(data[0].score).toBe('28.5');
    });

    it('should not populate score when evaluation is not locked', () => {
        component.email.set('bob@example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        const data = component.reportData();
        expect(data.length).toBe(1);
        expect(data[0].score).toBe('');
    });

    it('should use the enrolled exam assessment dates in the table and Excel export', () => {
        const gradedTime = '2026-03-02T03:04:05Z';
        const lockedTime = '2026-03-03T04:05:06Z';
        const directGradedTime = '2026-03-04T05:06:07Z';
        const directLockedTime = '2026-03-05T06:07:08Z';
        const parentGradedTime = '2026-01-01T10:00:00Z';
        const parentLockedTime = '2026-01-02T11:00:00Z';
        const parentExam = {
            ...mockReservations[0].enrolment.exam,
            gradedTime: parentGradedTime,
            examRecord: { timeStamp: parentLockedTime },
        };
        const completedAttempt = {
            ...parentExam,
            id: 201,
            gradedTime,
            examRecord: { timeStamp: lockedTime },
            parent: parentExam,
        };
        const directExam = {
            ...mockReservations[1].enrolment.exam,
            gradedTime: directGradedTime,
            examRecord: { timeStamp: directLockedTime },
        };
        const ungradedAttempt = {
            ...parentExam,
            id: 203,
            gradedTime: undefined,
            examRecord: undefined,
            parent: parentExam,
        };
        listReservationsMock.mockReturnValueOnce(
            of([
                {
                    ...mockReservations[0],
                    enrolment: { ...mockReservations[0].enrolment, exam: completedAttempt },
                },
                {
                    ...mockReservations[1],
                    enrolment: { ...mockReservations[1].enrolment, exam: directExam },
                },
                {
                    ...mockReservations[2],
                    enrolment: { ...mockReservations[2].enrolment, exam: ungradedAttempt },
                },
            ]),
        );

        component.email.set('example.com');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        const formatted = (value: string) => DateTime.fromISO(value).toFormat('yyyy-MM-dd HH:mm');
        const expectedDates = [
            [formatted(gradedTime), formatted(lockedTime)],
            [formatted(directGradedTime), formatted(directLockedTime)],
            ['', ''],
        ];
        expect(component.reportData().map((row) => [row.assessmentDate, row.assessmentDateLocked])).toEqual(
            expectedDates,
        );
        expect(component.reportData()[0].examName).toBe(parentExam.name);

        fixture.detectChanges();
        const dateColumnIndexes = ['assessmentDate', 'assessmentDateLocked'].map((column) =>
            component.visibleColumns().indexOf(column),
        );
        const tableDates = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr')).map(
            (row) => {
                const cells = Array.from(row.querySelectorAll('td'));
                return dateColumnIndexes.map((index) => cells[index].textContent?.trim() ?? '');
            },
        );
        expect(tableDates).toEqual(expectedDates);

        component.visibleColumns.set(['assessmentDate', 'assessmentDateLocked']);
        fixture.detectChanges();
        const exportButton = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find(
            (button) => button.textContent?.includes('i18n_export_excel'),
        );
        exportButton?.click();
        const exportedRows = downloadMock.mock.calls[0][2].body.rows as string[][];
        expect(exportedRows).toEqual(expectedDates);
    });

    it('should not display exams with DELETED state in reports', () => {
        component.examTypeChanged({ id: 'PUBLIC', value: 'PUBLIC', label: 'i18n_public_exam' });
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);

        const data = component.reportData();
        // Alice (PUBLIC) is returned, but David (PUBLIC but DELETED) should be excluded
        expect(data.length).toBe(1);
        expect(data[0].firstName).toBe('Alice');
        expect(data.some((row) => row.firstName === 'David')).toBe(false);
    });

    it('should offer every filter and send the server ones with the query', () => {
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
        expect(listReservationsMock).toHaveBeenCalledTimes(1);
        expect(root.querySelector('.reports-empty-message')?.textContent).toContain('i18n_reports_select_filter');
    });

    it('should tell that a report is loading, also when it is refreshed or its filters are cleared', () => {
        const root = fixture.nativeElement as HTMLElement;
        const responses = [new Subject(), new Subject(), new Subject()];
        responses.forEach((response) => listReservationsMock.mockReturnValueOnce(response));
        const message = () => root.querySelector('.reports-empty-message')?.textContent;

        component.status.set('GRADED');
        TestBed.flushEffects();
        vi.advanceTimersByTime(350);
        fixture.detectChanges();
        expect(component.loading()).toBe(true);
        expect(message()).toContain('i18n_loading');
        expect(root.querySelector('.reports-result-count .spinner-border')).toBeTruthy();

        responses[0].next([]);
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
        listReservationsMock.mockReturnValueOnce(throwError(() => new Error('request failed')));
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
        ) as unknown as ReportDataRow;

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
});

const enrolledOn = new Date(2026, 5, 1, 9, 30);

/** A reservation as the backend lists it for the report */
const reservation = (overrides: Record<string, unknown> = {}, exam: Record<string, unknown> = {}) => ({
    startAt: '2026-06-12T07:00:00Z',
    endAt: '2026-06-12T09:00:00Z',
    machine: { room: { localTimezone: 'Europe/Helsinki' } },
    user: {
        firstName: 'Sauli',
        lastName: 'Student',
        email: 'sauli@uni.fi',
        eppn: 'sauli@uni.fi',
        userIdentifier: 'S1',
    },
    participation: { started: '2026-06-12T07:05:00Z', ended: '2026-06-12T08:35:00Z', duration: '1970-01-01T01:30:00Z' },
    enrolment: {
        noShow: false,
        enrolledOn: enrolledOn.toISOString(),
        exam: {
            id: 7,
            name: 'Algebra',
            implementation: 'AQUARIUM',
            examType: { type: 'FINAL' },
            executionType: { type: 'PUBLIC' },
            course: { code: 'MAT1', name: 'Mathematics' },
            examOwners: [{ firstName: 'Olli', lastName: 'Opettaja', email: 'olli@uni.fi' }],
            grade: { name: '5' },
            examRecord: { timeStamp: '2026-06-20T07:00:00Z', examScore: { examScore: '18' } },
            examLanguages: [{ name: 'suomi' }, { name: 'English' }],
            ...exam,
        },
    },
    ...overrides,
});

describe('ReportsV2Component rows and export', () => {
    const reservations = { listReservations$: vi.fn(), printExamState: vi.fn(() => 'GRADED') };
    const files = { download: vi.fn() };
    let c: ReportsV2Component;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.clearAllMocks();
        reservations.listReservations$.mockReturnValue(of([]));
        TestBed.configureTestingModule({
            imports: [TranslateModule.forRoot()],
            providers: [
                { provide: ReservationService, useValue: reservations },
                { provide: FileService, useValue: files },
                { provide: CoursePickerService, useValue: { getCourses$: vi.fn(() => of([])) } },
                { provide: ExamService, useValue: { getExecutionTypeTranslation: () => 'i18n_public' } },
                {
                    provide: CommonExamService,
                    useValue: {
                        getScaleDisplayName: () => '0-5',
                        getExamGradeDisplayName: (g: string) => `grade ${g}`,
                        resolveGradeScale: (e?: Partial<Exam> | null) =>
                            e?.gradeScale ?? e?.parent?.gradeScale ?? e?.course?.gradeScale,
                        getExamImplementationTranslation: () => 'i18n_aquarium',
                    },
                },
            ],
        });
        c = TestBed.runInInjectionContext(() => new ReportsV2Component());
    });

    afterEach(() => vi.useRealTimers());

    /** Lets the filters settle and the report load */
    const settle = () => {
        TestBed.tick();
        vi.advanceTimersByTime(300);
    };

    describe('loading', () => {
        it('should not ask for anything until a filter is set', () => {
            settle();
            expect(reservations.listReservations$).not.toHaveBeenCalled();
            expect(c.reportData()).toEqual([]);
        });

        it('should ask for the chosen student, teacher, exam, state and whole days', () => {
            c.student.set({ id: 3 } as User);
            c.teacher.set({ id: 2 } as User);
            c.exam.set({ id: 7 } as Exam);
            c.status.set('GRADED');
            c.startDate.set(new Date(2026, 5, 1, 0, 0));
            c.endDate.set(new Date(2026, 5, 30, 0, 0));
            settle();

            const params = reservations.listReservations$.mock.calls.at(-1)![0];
            expect(params).toMatchObject({ studentId: '3', ownerId: '2', examId: '7', state: 'GRADED' });
            expect(new Date(params.start)).toEqual(new Date(2026, 5, 1, 0, 0));
            // The end date counts as a whole day
            expect(new Date(params.end)).toEqual(new Date(2026, 5, 30, 23, 59, 59, 999));
        });

        it('should turn each reservation into a row, with times on the room clock', () => {
            reservations.listReservations$.mockReturnValue(of([reservation()]));
            c.status.set('GRADED');
            settle();

            expect(c.reportData()).toHaveLength(1);
            expect(c.reportData()[0]).toMatchObject({
                firstName: 'Sauli',
                studentNumber: 'S1',
                courseCode: 'MAT1',
                examName: 'Algebra',
                teachers: 'Olli Opettaja (olli@uni.fi)',
                // 07:00 UTC is 10:00 in Helsinki in June
                registrationTime: '2026-06-01 09:30',
                reservationStart: '2026-06-12 10:00',
                reservationEnd: '2026-06-12 12:00',
                participationStart: '2026-06-12 10:05',
                participationDuration: '01:30:00',
                assessmentStatus: 'GRADED',
                grade: 'grade 5',
                score: '18',
                language: 'suomi, English',
            });
        });

        it("should name the parent's owners for a student's attempt, and a visitor by reference", () => {
            const attempt = reservation(
                { user: undefined, externalUserRef: 'visitor@other.fi' },
                {
                    examOwners: [],
                    parent: { examOwners: [{ firstName: 'Arvo', lastName: 'P', email: 'arvo@uni.fi' }] },
                },
            );
            reservations.listReservations$.mockReturnValue(of([attempt]));
            c.status.set('GRADED');
            settle();
            expect(c.reportData()[0].teachers).toBe('Arvo P (arvo@uni.fi)');
            expect(c.reportData()[0].firstName).toBe('visitor@other.fi');
        });

        it('should name an owner without an email', () => {
            const owner = { firstName: 'Olli', lastName: 'Opettaja' };
            reservations.listReservations$.mockReturnValue(of([reservation({}, { examOwners: [owner] })]));
            c.status.set('GRADED');
            settle();
            expect(c.reportData()[0].teachers).toBe('Olli Opettaja');
        });

        it("should read a student's attempt from the student's own copy", () => {
            // The backend sends only this much of the parent
            const parent = { id: 1, gradeScale: { description: 'ZERO_TO_FIVE' }, examOwners: [] };
            reservations.listReservations$.mockReturnValue(
                of([reservation({}, { parent, assessmentInfo: 'Locked info' })]),
            );
            c.status.set('GRADED');
            c.examType.set('PUBLIC');
            c.examMethod.set('AQUARIUM');
            settle();
            expect(c.reportData()).toHaveLength(1);
            expect(c.reportData()[0]).toMatchObject({
                examId: '7',
                examName: 'Algebra',
                courseCode: 'MAT1',
                grade: 'grade 5',
                score: '18',
                language: 'suomi, English',
                additionalInfo: 'Locked info',
                examType: 'i18n_public',
                examMethod: 'i18n_aquarium',
            });
        });

        it('should narrow the rows by exam method, type and student details', () => {
            reservations.listReservations$.mockReturnValue(
                of([
                    reservation(),
                    reservation({ user: { eppn: 'other@uni.fi', email: 'other@uni.fi', userIdentifier: 'S2' } }),
                    reservation({}, { implementation: 'CLIENT_AUTH', examType: { type: 'PARTIAL' } }),
                ]),
            );
            const rows = () => c.reportData().length;

            c.examMethod.set('AQUARIUM');
            settle();
            expect(rows()).toBe(2);
            c.examType.set('PUBLIC');
            settle();
            expect(rows()).toBe(2);
            c.eppn.set('SAULI');
            settle();
            expect(rows()).toBe(1);
            c.eppn.set('');
            c.studentNumber.set('s2');
            settle();
            expect(rows()).toBe(1);
            c.studentNumber.set('');
            c.email.set('nobody');
            settle();
            expect(rows()).toBe(0);
        });

        it('should show an empty report when loading fails', () => {
            vi.spyOn(console, 'error').mockImplementation(() => undefined);
            reservations.listReservations$.mockReturnValue(throwError(() => new Error('down')));
            c.status.set('GRADED');
            settle();
            expect(c.reportData()).toEqual([]);
        });
    });

    describe('sorting', () => {
        beforeEach(() => {
            reservations.listReservations$.mockReturnValue(
                of(['Bert', 'Anna', 'Cecilia'].map((n) => reservation({ user: { firstName: n } }))),
            );
            c.status.set('GRADED');
            settle();
        });

        const names = () => c.sortedReportData().map((r) => r.firstName);

        it('should keep the loaded order until a column is chosen', () => {
            expect(names()).toEqual(['Bert', 'Anna', 'Cecilia']);
        });

        it('should sort by a column, and the other way on a second click', () => {
            c.sort('firstName');
            expect(names()).toEqual(['Anna', 'Bert', 'Cecilia']);
            c.sort('firstName');
            expect(names()).toEqual(['Cecilia', 'Bert', 'Anna']);
            c.sort('lastName');
            expect(c.sortDirection()).toBe('asc');
        });
    });

    describe('exporting', () => {
        const exported = () => files.download.mock.calls.at(-1);

        it('should send only the visible columns, in their order', () => {
            reservations.listReservations$.mockReturnValue(of([reservation()]));
            c.status.set('GRADED');
            settle();
            c.hideAllColumns();
            c.toggleColumn('examName');
            c.toggleColumn('firstName');

            c['generateReportXlsx']();

            const [url, , options] = exported()!;
            expect(url).toBe('/app/reports/generic/xlsx');
            expect(options).toMatchObject({
                method: 'POST',
                body: { headers: ['i18n_firstname', 'i18n_exam_name'], rows: [['Sauli', 'Algebra']] },
            });
        });

        it('should toggle a column off and all of them back', () => {
            const all = c.visibleColumns().length;
            c.toggleColumn('studentEmail');
            c.toggleColumn('firstName');
            expect(c.visibleColumns()).not.toContain('firstName');
            c.showAllColumns();
            expect(c.visibleColumns()).toHaveLength(all);
        });

        it('should export nothing for an empty report', () => {
            c['generateReportXlsx']();
            expect(files.download).not.toHaveBeenCalled();
        });
    });
});
