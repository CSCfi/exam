// SPDX-FileCopyrightText: The members of the EXAM Consortium
//
// SPDX-License-Identifier: EUPL-1.2

import { expect, Locator, test } from '@playwright/test';
import { login } from '../support/session';

// The date and time picker and the date picker inside it, which every date field in EXAM uses. An
// exception in a room's opening hours has both a begin and an end, so one is chosen from the calendar
// and the other typed. Unit tests once passed while neither worked: they gave the picker a date object
// of another kind than the real calendar and input do. The date still showed in the field, so what
// counts is what was saved.

async function setTime(picker: Locator, hour: string, minute: string): Promise<void> {
    await picker.getByLabel('Hours').fill(hour);
    await picker.getByLabel('Minutes').fill(minute);
    // The time is taken when the field is left
    await picker.getByLabel('Minutes').press('Tab');
}

test('an opening hours exception is saved with the chosen and typed dates and times', async ({ page }) => {
    // Next month, so that neither date is the one the dialog opens with
    const today = new Date();
    const month = new Date(today.getFullYear(), today.getMonth() + 1, 1);
    const monthAndYear = `${String(month.getMonth() + 1).padStart(2, '0')}.${month.getFullYear()}`;

    await login(page, 'e2e-admin');
    await expect(page).toHaveURL(/\/staff/);
    // The seeded reservations in this room are today's, so next month is free. The room is not shared
    // with other organisations, so saving does not involve XM.
    const room = page.locator('xm-room').filter({ hasText: 'E2E Aquarium' });
    const openHours = () =>
        room
            .locator('.panel-heading', { hasText: 'Opening hours and exceptions' })
            .locator('.bi-chevron-right')
            .click();
    await page.goto('/staff/rooms');
    await openHours();
    await room.getByRole('button', { name: 'Add new out of service time' }).click();
    const dialog = page.getByRole('dialog');

    const begin = dialog.locator('#startDate');
    await begin.getByRole('button', { name: 'Datepicker' }).click();
    await page.getByRole('button', { name: 'Next month' }).click();
    await page.locator('.ngb-dp-day').getByText('15', { exact: true }).click();
    await setTime(begin, '08', '15');

    const end = dialog.locator('#endDate');
    const endDate = end.locator('xm-date-picker input');
    await endDate.fill(`16.${month.getMonth() + 1}.${month.getFullYear()}`);
    await endDate.press('Tab');
    await setTime(end, '16', '45');

    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('The opening hours exception has been added')).toBeVisible();

    // Read back from the server
    await page.reload();
    await openHours();
    const exception = room.locator('.exception');
    await expect(exception).toHaveCount(1);
    await expect(exception).toContainText(`15.${monthAndYear} 08:15 - 16.${monthAndYear} 16:45`);
});
