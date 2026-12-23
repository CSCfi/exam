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

    const query = { filter: { email: 'uni.fi' }, columnSearch: { lastName: 'vir' }, texts: {} };

    it('should ask for a page of rows', () => {
        const received = vi.fn();
        service.page$(query, { page: 2, pageSize: 30, counted: true }).subscribe(received);

        const call = TestBed.inject(HttpTestingController).expectOne('/app/reports/generic');
        expect(call.request.method).toBe('POST');
        expect(call.request.body).toEqual({ ...query, page: 2, pageSize: 30, counted: true });
        call.flush({ total: 0, rows: [] });
        expect(received).toHaveBeenCalledWith({ total: 0, rows: [] });
    });

    it('should ask for the texts of a column', () => {
        const received = vi.fn();
        service.suggestions$(query, 'lastName').subscribe(received);

        const call = TestBed.inject(HttpTestingController).expectOne('/app/reports/generic/suggestions');
        expect(call.request.body).toEqual({ ...query, column: 'lastName' });
        call.flush(['Virtanen']);
        expect(received).toHaveBeenCalledWith(['Virtanen']);
    });

    it('should download the spreadsheet of a report', () => {
        const columns = [{ id: 'lastName', label: 'Sukunimi' }];
        service.downloadSpreadsheet(query, columns, 'report.xlsx');
        expect(download).toHaveBeenCalledWith('/app/reports/generic/xlsx', 'report.xlsx', {
            method: 'POST',
            body: { ...query, columns },
        });
    });
});
