import { expect, test } from '@playwright/test';
import { noHorizontalScroll, open, rows } from './helpers';

test.describe('instructor', () => {
  test('home lists today’s classes and the page is right-to-left', async ({ page }) => {
    await open(page, '/');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('שלום');
    await expect(page.locator('.ccard, .tcard').first()).toBeVisible();
    await noHorizontalScroll(page);
  });

  test('marks attendance and undoes "mark the rest"', async ({ page }) => {
    await open(page, '/course/c03');
    const first = rows(page).first();
    const arrived = first.getByRole('button', { name: 'הגיע/ה', exact: true });
    await arrived.click();
    await expect(arrived).toHaveAttribute('aria-pressed', 'true');
    await arrived.click();
    await expect(arrived).toHaveAttribute('aria-pressed', 'false');

    await first.getByRole('button', { name: 'לא הגיע/ה', exact: true }).click();
    const unmarked = page.locator('.stu:not(.v):not(.x)');
    const arrivedBefore = await page.locator('.stu.v').count();
    const left = await unmarked.count();
    await page
      .getByRole('button', { name: /^סימון.*הנותרים/ })
      .filter({ visible: true })
      .first()
      .click();
    await expect(unmarked).toHaveCount(0);
    await expect(page.locator('.stu.v')).toHaveCount(arrivedBefore + left);
    await page.locator('.toast').getByRole('button', { name: 'ביטול' }).click();
    await expect(unmarked).toHaveCount(left);
    await expect(first).toHaveClass(/\bx\b/);
    await noHorizontalScroll(page);
  });

  test('saves a note automatically and keeps it after reload', async ({ page }) => {
    await open(page, '/course/c03');
    const row = rows(page).nth(1);
    await row.getByRole('button', { name: '+ הערה' }).click();
    await row.getByPlaceholder(/הערה למפגש/).fill('הגיעה עם אחותה');
    await page.waitForTimeout(1200);
    await page.reload();
    await expect(
      rows(page)
        .nth(1)
        .getByPlaceholder(/הערה למפגש/),
    ).toHaveValue('הגיעה עם אחותה');
  });

  test('adds a walk-in student who is marked as arrived', async ({ page }) => {
    await open(page, '/course/c06');
    await expect(rows(page).first()).toBeVisible(); // count() doesn't wait for the page
    const before = await rows(page).count();
    await page.getByRole('button', { name: '+ הוספת תלמיד/ה שלא ברשימה' }).click();
    await page.getByLabel('שם התלמיד/ה *').fill('תלמידה חדשה');
    await page.getByLabel('טלפון ליצירת קשר').fill('050-1234567');
    await page.getByRole('button', { name: 'הוספה וסימון כהגיע/ה' }).click();
    await expect(rows(page)).toHaveCount(before + 1);
    const added = rows(page).filter({ hasText: 'תלמידה חדשה' });
    await expect(added.getByRole('button', { name: 'הגיע/ה', exact: true })).toHaveAttribute('aria-pressed', 'true');
  });

  test('moves between dates', async ({ page }) => {
    await open(page, '/course/c01');
    // On phones the full date controls are folded behind a chip at the end of the recent dates.
    const more = page.getByRole('button', { name: 'תאריך אחר' });
    if (await more.isVisible()) await more.click();
    const date = page.getByLabel('תאריך המפגש');
    const start = await date.inputValue();
    await page.getByRole('button', { name: 'שבוע קודם' }).click();
    const prev = await date.inputValue();
    expect(new Date(start).getTime() - new Date(prev).getTime()).toBe(7 * 864e5);
    await page.getByRole('button', { name: 'יום הבא' }).click();
    expect(new Date(await date.inputValue()).getTime() - new Date(prev).getTime()).toBe(864e5);
  });

  test('fits a student on one line on phones', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone layout only');
    await open(page, '/course/c01');
    // A row with a saved note also shows the note field, so measure one without.
    const plain = rows(page)
      .filter({ hasNot: page.getByRole('textbox') })
      .first();
    const box = await plain.boundingBox();
    expect(box!.height).toBeLessThan(90);
    await expect(page.getByLabel('תאריך המפגש')).toBeHidden();
  });

  test('sees the parents of the class: call, WhatsApp, and the whole list', async ({ page }) => {
    await open(page, '/course/c01');
    const first = rows(page).first();
    await first.getByRole('button', { name: /^טלפון ההורים של/ }).click();
    const card = page.getByRole('dialog');
    await expect(card.getByTestId('parent-contact')).toBeVisible();
    await expect(card.getByRole('link', { name: /התקשרות/ })).toHaveAttribute('href', /^tel:05\d{8}$/);
    await expect(card.getByRole('link', { name: 'וואטסאפ' })).toHaveAttribute(
      'href',
      /^https:\/\/wa\.me\/9725\d{8}\?text=/,
    );
    await card.getByRole('button', { name: 'סגירה' }).click();
    await expect(card).toBeHidden();

    await page.getByRole('button', { name: 'טלפונים של ההורים' }).click();
    const list = page.getByTestId('parents-list');
    await expect(list.locator('li')).toHaveCount(
      await rows(page)
        .filter({ hasNot: page.locator('.tag.red') })
        .count(),
    );
    await expect(list.locator('a.tel').first()).toHaveAttribute('href', /^tel:/);
    await noHorizontalScroll(page);
  });

  test("doesn't see parents' phones in another instructor's class; an admin does", async ({ page }) => {
    // The demo instructor is linked to שרית, who teaches c01 and c05 but not c02.
    await open(page, '/course/c02');
    await expect(rows(page).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^טלפון ההורים של/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'טלפונים של ההורים' })).toHaveCount(0);

    await page.evaluate(() => localStorage.setItem('demo-role', 'admin'));
    await page.goto('/admin/session/c02/20261227');
    await expect(
      rows(page)
        .first()
        .getByRole('button', { name: /^טלפון ההורים של/ }),
    ).toBeVisible();
  });

  test('an email on the instructor profile links the account to its classes', async ({ page }) => {
    // מיכל teaches c02; giving her profile this account's email makes c02 the account's class too.
    await open(page, '/course/c02');
    await expect(rows(page).first()).toBeVisible();
    const phones = page.getByRole('button', { name: /^טלפון ההורים של/ });
    await expect(phones).toHaveCount(0);
    await page.evaluate(() => localStorage.setItem('demo-role', 'admin'));
    await page.goto('/admin/instructors');
    await page.getByRole('button', { name: 'עריכת הפרטים של מיכל' }).click();
    await page.getByRole('dialog').getByLabel('מייל').fill('instructor@demo.local');
    await page.getByRole('dialog').getByRole('button', { name: 'שמירה' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.evaluate(() => localStorage.setItem('demo-role', 'instructor'));
    await page.goto('/course/c02');
    await expect(phones.first()).toBeVisible();
  });

  test('a note typed just before leaving the page is saved', async ({ page }) => {
    await open(page, '/course/c03');
    const row = rows(page)
      .filter({ hasNot: page.getByRole('textbox') })
      .first();
    const name = (await row.locator('.nm').innerText()).trim();
    await row.getByRole('button', { name: '+ הערה' }).click();
    await rows(page).filter({ hasText: name }).getByRole('textbox').fill('יצאתי מהר');
    // Straight away, without leaving the field first (as with the phone's back button).
    await page.evaluate(() => (document.querySelector('a[href="/"]') as HTMLElement).click());
    await expect(rows(page)).toHaveCount(0);
    await page.goto('/course/c03');
    await expect(rows(page).filter({ hasText: name }).getByRole('textbox')).toHaveValue('יצאתי מהר');
  });

  test('a dialog keeps the focus where it is when new data arrives behind it', async ({ page }) => {
    await open(page, '/course/c03');
    const row = rows(page)
      .filter({ hasNot: page.getByRole('textbox') })
      .first();
    const name = (await row.locator('.nm').innerText()).trim();
    await row.getByRole('button', { name: '+ הערה' }).click();
    await rows(page).filter({ hasText: name }).getByRole('textbox').fill('הערה שנשמרת ברקע');
    await page.getByRole('button', { name: /הערה למפגש כולו|עריכת הערת המפגש/ }).click();
    const cancel = page.getByRole('dialog').getByRole('button', { name: 'ביטול' });
    await expect(page.getByRole('dialog').getByRole('textbox')).toBeFocused();
    await cancel.focus();
    // The note behind the dialog saves itself, which redraws the page.
    await page.waitForFunction(() => (localStorage.getItem('demo-db-v1') || '').includes('הערה שנשמרת ברקע'));
    await page.waitForTimeout(300);
    await expect(cancel).toBeFocused();
  });

  test('old hash links still work', async ({ page }) => {
    await open(page, '/#course-c02');
    await expect(page).toHaveURL(/\/course\/c02$/);
    await expect(page.getByRole('heading', { name: 'תאטרון' })).toBeVisible();
  });
});
