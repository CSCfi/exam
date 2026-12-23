// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { FileService } from 'src/app/shared/file/file.service';

interface ExamName {
    id: number;
    name: string;
    course: {
        id: number;
        name: string;
        code: string;
    };
}

export interface ReportRow {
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
    /** The code of the state, whatever the language */
    statusCode: string;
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

export interface ReportFilter {
    studentId?: number;
    ownerId?: number;
    examId?: number;
    courseId?: number;
    state?: string;
    examType?: string;
    examMethod?: string;
    eppn?: string;
    studentNumber?: string;
    email?: string;
    start?: string;
    end?: string;
}

export interface ReportQuery {
    filter: ReportFilter;
    /** Text to find by column, as shown in the table */
    columnSearch: Record<string, string>;
    /** Translations of the keys that rows may have as their values */
    texts: Record<string, string>;
    /** In time order if not given */
    sort?: { column: string; descending: boolean };
}

export interface ReportPage {
    page: number;
    pageSize: number;
    /** Whether to count all rows, which takes time in a large report */
    counted: boolean;
}

@Injectable({ providedIn: 'root' })
export class ReportsService {
    private readonly http = inject(HttpClient);
    private readonly Files = inject(FileService);

    /** The rows of a page, and how many there are on all pages if that was asked for */
    page$ = (query: ReportQuery, page: ReportPage) =>
        this.http.post<{ total?: number; rows: ReportRow[] }>('/app/reports/generic', { ...query, ...page });

    /** Texts that a column has in the report */
    suggestions$ = (query: ReportQuery, column: string) =>
        this.http.post<string[]>('/app/reports/generic/suggestions', { ...query, column });

    downloadSpreadsheet = (query: ReportQuery, columns: { id: string; label: string }[], filename: string) =>
        this.Files.download('/app/reports/generic/xlsx', filename, { method: 'POST', body: { ...query, columns } });

    examNames = () => this.http.get<ExamName[]>('/app/reports/examnames');
}
