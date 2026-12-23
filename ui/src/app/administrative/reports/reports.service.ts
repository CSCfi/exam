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

export interface ReportExport {
    filter: ReportFilter;
    columns: { id: string; label: string }[];
    /** Text to find by column, as shown in the table */
    columnSearch: Record<string, string>;
    /** Translations of the keys that rows may have as their values */
    texts: Record<string, string>;
}

@Injectable({ providedIn: 'root' })
export class ReportsService {
    private readonly http = inject(HttpClient);
    private readonly Files = inject(FileService);

    /** The first rows of the report, and how many there are in all */
    rows$ = (filter: ReportFilter) =>
        this.http.post<{ total: number; rows: ReportRow[] }>('/app/reports/generic', filter);

    downloadSpreadsheet = (report: ReportExport, filename: string) =>
        this.Files.download('/app/reports/generic/xlsx', filename, { method: 'POST', body: report });

    examNames = () => this.http.get<ExamName[]>('/app/reports/examnames');
}
