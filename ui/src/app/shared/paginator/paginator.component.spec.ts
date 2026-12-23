// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { PaginatorComponent, visiblePages } from './paginator.component';

describe('visiblePages', () => {
    it('should show every page of a short list', () => {
        expect(visiblePages(0, 0)).toEqual([0]);
        expect(visiblePages(4, 8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('should shorten a long list around the current page', () => {
        const nearStart = [0, 1, 2, 3, 4, 5, 6, 'gap-end', 211];
        const nearEnd = [0, 'gap-start', 205, 206, 207, 208, 209, 210, 211];

        expect(visiblePages(0, 211)).toEqual(nearStart);
        expect(visiblePages(4, 211)).toEqual(nearStart);
        expect(visiblePages(5, 211)).toEqual([0, 'gap-start', 3, 4, 5, 6, 7, 'gap-end', 211]);
        expect(visiblePages(206, 211)).toEqual([0, 'gap-start', 204, 205, 206, 207, 208, 'gap-end', 211]);
        expect(visiblePages(207, 211)).toEqual(nearEnd);
        expect(visiblePages(211, 211)).toEqual(nearEnd);
    });

    it('should offer the neighbours of every page, without repeats and with a steady number of items', () => {
        for (const last of [9, 10, 11, 12, 50]) {
            for (let current = 0; current <= last; current++) {
                const items = visiblePages(current, last);
                const pages = items.filter((item) => typeof item === 'number');
                expect(items).toHaveLength(9);
                expect(pages).toEqual([...new Set(pages)].sort((a, b) => a - b));
                [current - 2, current - 1, current, current + 1, current + 2]
                    .filter((page) => page >= 0 && page <= last)
                    .forEach((page) => expect(pages).toContain(page));
            }
        }
    });
});

describe('PaginatorComponent', () => {
    let fixture: ComponentFixture<PaginatorComponent>;
    let selected: number[];

    const buttons = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'));
    const labels = () => buttons().map((button) => button.getAttribute('aria-label'));
    const click = (label: string) =>
        buttons()
            .find((button) => button.getAttribute('aria-label') === label)
            ?.click();
    const show = (itemCount: number, currentPage: number) => {
        fixture.componentRef.setInput('items', Array.from({ length: itemCount }));
        fixture.componentRef.setInput('pageSize', 30);
        fixture.componentRef.setInput('currentPage', currentPage);
        fixture.detectChanges();
    };

    beforeEach(() => {
        TestBed.configureTestingModule({ imports: [PaginatorComponent, TranslateModule.forRoot()] });
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            i18n_pagination: 'Pages',
            i18n_page_number: 'Page {{number}}',
            i18n_previous_page: 'Previous page',
            i18n_next_page: 'Next page',
        });
        translate.use('en');
        fixture = TestBed.createComponent(PaginatorComponent);
        selected = [];
        fixture.componentInstance.pageSelected.subscribe(({ page }) => selected.push(page));
    });

    it('should name its controls and mark the current page', () => {
        show(90, 1);

        expect(fixture.nativeElement.querySelector('nav').getAttribute('aria-label')).toBe('Pages');
        expect(labels()).toEqual(['Previous page', 'Page 1', 'Page 2', 'Page 3', 'Next page']);
        const current = buttons().filter((button) => button.getAttribute('aria-current') === 'page');
        expect(current.map((button) => button.textContent?.trim())).toEqual(['2']);
    });

    it('should offer only the arrows that lead somewhere', () => {
        show(61, 0);
        expect(labels()).toEqual(['Page 1', 'Page 2', 'Page 3', 'Next page']);

        show(61, 2);
        expect(labels()).toEqual(['Previous page', 'Page 1', 'Page 2', 'Page 3']);
    });

    it('should go by the number of items when only one page of them is loaded', () => {
        show(30, 0);
        expect(labels()).toEqual(['Page 1']);

        fixture.componentRef.setInput('itemCount', 61);
        fixture.detectChanges();
        expect(labels()).toEqual(['Page 1', 'Page 2', 'Page 3', 'Next page']);
    });

    it('should emit the chosen page', () => {
        show(90, 1);

        click('Previous page');
        click('Next page');
        click('Page 3');
        click('Page 2');

        expect(selected).toEqual([0, 2, 2]);
    });

    it('should shorten a long list', () => {
        show(10_000, 6);

        const pages = [1, 5, 6, 7, 8, 9, 334].map((page) => `Page ${page}`);
        expect(labels()).toEqual(['Previous page', ...pages, 'Next page']);
        expect(fixture.nativeElement.querySelectorAll('.gap')).toHaveLength(2);
    });
});
