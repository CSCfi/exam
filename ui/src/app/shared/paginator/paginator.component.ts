// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { Component, computed, input, output } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { range } from 'src/app/shared/miscellaneous/helpers';

type PaginatorItem = number | 'gap-start' | 'gap-end';

// Pages shown on both sides of the current page
const NEIGHBOURS = 2;
// Pages shown in a row when the current page is near the start or the end
const EDGE_PAGES = 7;
// Up to this many pages are all shown. A shortened list has as many items, so the buttons stay in place.
const MAX_ITEMS = 9;

/**
 * The pages to offer, counted from zero. A long list is shortened to the first and the last page
 * and the ones around the current page.
 */
export const visiblePages = (current: number, last: number): PaginatorItem[] => {
    if (last < MAX_ITEMS) {
        return range(0, last);
    }
    if (current + NEIGHBOURS < EDGE_PAGES) {
        return [...range(0, EDGE_PAGES - 1), 'gap-end', last];
    }
    if (current - NEIGHBOURS > last - EDGE_PAGES) {
        return [0, 'gap-start', ...range(last - EDGE_PAGES + 1, last)];
    }
    return [0, 'gap-start', ...range(current - NEIGHBOURS, current + NEIGHBOURS), 'gap-end', last];
};

@Component({
    selector: 'xm-paginator',
    template: `
        <nav [attr.aria-label]="'i18n_pagination' | translate">
            <ul class="paginator">
                @if (!previousPageDisabled()) {
                    <li>
                        <button
                            type="button"
                            [attr.aria-label]="'i18n_previous_page' | translate"
                            (click)="previousPage()"
                        >
                            <span aria-hidden="true">&#60;</span>
                        </button>
                    </li>
                }
                @for (item of visibleItems(); track item) {
                    @if (item === 'gap-start' || item === 'gap-end') {
                        <li class="gap" aria-hidden="true">&hellip;</li>
                    } @else {
                        <li [class.active]="isCurrent(item)">
                            <button
                                type="button"
                                class="xm-text-md xm-badge"
                                [attr.aria-label]="'i18n_page_number' | translate: { number: item + 1 }"
                                [attr.aria-current]="isCurrent(item) ? 'page' : null"
                                (click)="setPage(item)"
                            >
                                {{ item + 1 }}
                            </button>
                        </li>
                    }
                }
                @if (!nextPageDisabled()) {
                    <li>
                        <button type="button" [attr.aria-label]="'i18n_next_page' | translate" (click)="nextPage()">
                            <span aria-hidden="true">&#62;</span>
                        </button>
                    </li>
                }
            </ul>
        </nav>
    `,
    styleUrls: ['./paginator.component.scss'],
    imports: [TranslateModule],
})
export class PaginatorComponent {
    readonly items = input<unknown[]>([]);
    /** The number of all items, for when only the ones on the current page have been loaded */
    readonly itemCount = input<number>();
    readonly pageSize = input(1);
    readonly currentPage = input(0);
    readonly pageSelected = output<{ page: number }>();

    // Index of the last page, as pages are counted from zero
    readonly lastPage = computed(() =>
        Math.max(0, Math.ceil((this.itemCount() ?? this.items().length) / this.pageSize()) - 1),
    );
    readonly visibleItems = computed(() => visiblePages(this.currentPage(), this.lastPage()));
    readonly previousPageDisabled = computed(() => this.currentPage() <= 0);
    readonly nextPageDisabled = computed(() => this.currentPage() >= this.lastPage());

    previousPage() {
        const current = this.currentPage();
        if (current > 0) {
            this.pageSelected.emit({ page: current - 1 });
        }
    }

    nextPage() {
        const current = this.currentPage();
        if (current < this.lastPage()) {
            this.pageSelected.emit({ page: current + 1 });
        }
    }

    setPage(n: number) {
        if (n !== this.currentPage()) {
            this.pageSelected.emit({ page: n });
        }
    }

    isCurrent(n: number) {
        return n === this.currentPage();
    }
}
