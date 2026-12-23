// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { FileService } from 'src/app/shared/file/file.service';
import { vi } from 'vitest';
import { ReportsService } from './reports.service';

describe('ReportsService', () => {
    const download = vi.fn();
    let service: ReportsService;

    beforeEach(() => {
        download.mockClear();
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                { provide: FileService, useValue: { download } },
            ],
        });
        service = TestBed.inject(ReportsService);
    });

    it('should ask for the rows matching the filter', () => {
        const received = vi.fn();
        service.rows$({ email: 'uni.fi' }).subscribe(received);

        const call = TestBed.inject(HttpTestingController).expectOne('/app/reports/generic');
        expect(call.request.method).toBe('POST');
        expect(call.request.body).toEqual({ email: 'uni.fi' });
        call.flush({ total: 0, rows: [] });
        expect(received).toHaveBeenCalledWith({ total: 0, rows: [] });
    });

    it('should download the spreadsheet of a report', () => {
        const report = { filter: {}, columns: [], columnSearch: {}, texts: {} };
        service.downloadSpreadsheet(report, 'report.xlsx');
        expect(download).toHaveBeenCalledWith('/app/reports/generic/xlsx', 'report.xlsx', {
            method: 'POST',
            body: report,
        });
    });
});
