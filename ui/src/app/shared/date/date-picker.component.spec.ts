// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgbDate } from '@ng-bootstrap/ng-bootstrap';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Mock, vi } from 'vitest';
import { DatePickerComponent } from './date-picker.component';

describe('DatePickerComponent', () => {
    let component: DatePickerComponent;
    let fixture: ComponentFixture<DatePickerComponent>;
    let emitted: Mock<(value: { date: Date | null }) => void>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DatePickerComponent, TranslateModule.forRoot()],
            providers: [provideZonelessChangeDetection()],
        }).compileComponents();

        fixture = TestBed.createComponent(DatePickerComponent);
        component = fixture.componentInstance;
        emitted = vi.fn<(value: { date: Date | null }) => void>();
        component.updated.subscribe(emitted);
        fixture.detectChanges();
    });

    // Typing into the input sets the form value directly, then blur calls dateChange()
    const type = (date: NgbDate) => {
        component.dateForm.date().value.set(date);
        component.dateChange();
    };

    it('should emit a typed date within the range', () => {
        const year = new Date().getFullYear();
        type(new NgbDate(year + 1, 2, 9));
        expect(emitted).toHaveBeenCalledWith({ date: new Date(year + 1, 1, 9) });
    });

    it('should not emit a typed date with a five-digit year', () => {
        type(new NgbDate(10000, 2, 9));
        expect(emitted).not.toHaveBeenCalled();
    });

    it('should not emit a typed date before the minimum date', () => {
        // Callers pass a timestamp, read as a local date
        fixture.componentRef.setInput('minDate', new Date(2026, 0, 1).toISOString());
        fixture.detectChanges();
        type(new NgbDate(2025, 12, 31));
        expect(emitted).not.toHaveBeenCalled();
    });

    it('should emit a date set from the calendar', () => {
        const year = new Date().getFullYear();
        component.setDate(new NgbDate(year, 6, 15));
        expect(emitted).toHaveBeenCalledWith({ date: new Date(year, 5, 15) });
    });

    // The input and the calendar give plain { year, month, day } objects, not NgbDates
    describe('through the page', () => {
        const typeText = (text: string) => {
            const field = (fixture.nativeElement as HTMLElement).querySelector('input') as HTMLInputElement;
            field.value = text;
            field.dispatchEvent(new Event('input'));
            field.dispatchEvent(new Event('change'));
            field.dispatchEvent(new Event('blur'));
        };

        it('should emit a date typed into the input', () => {
            const year = new Date().getFullYear();
            typeText(`9.2.${year + 1}`);
            expect(emitted).toHaveBeenLastCalledWith({ date: new Date(year + 1, 1, 9) });
        });

        it('should not emit a typed date out of range or text that is not a date', () => {
            typeText('9.2.10000');
            typeText('abc');
            expect(emitted).not.toHaveBeenCalled();
        });

        it('should emit a day chosen from the calendar', () => {
            TestBed.inject(TranslateService).use('en'); // names of the days and months
            const root = fixture.nativeElement as HTMLElement;
            root.querySelector('button')?.click();
            fixture.detectChanges();
            const day = Array.from(document.querySelectorAll<HTMLElement>('.ngb-dp-day')).find(
                (d) => d.textContent?.trim() === '15',
            );
            day?.click();
            const now = new Date();
            expect(emitted).toHaveBeenLastCalledWith({ date: new Date(now.getFullYear(), now.getMonth(), 15) });
        });
    });

    it('should emit null when the date is cleared', () => {
        component.dateCleared();
        expect(emitted).toHaveBeenCalledWith({ date: null });
    });
});
