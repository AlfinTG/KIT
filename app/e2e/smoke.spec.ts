import { expect, test } from '@playwright/test';

const TABS = ['Today', 'Calendar', 'Tasks', 'Money', 'Kit Activity', 'Settings'];

/** Signs in with the seeded demo user and lands on the tab shell. */
async function signIn(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.waitForLoadState('networkidle');

  // Whatever the entry redirect decides, the sign-in form is the gate.
  const email = page.locator('input').first();
  await email.waitFor({ state: 'visible', timeout: 30_000 });
  await email.fill('demo@kit.app');

  const password = page.locator('input').nth(1);
  await password.fill('password123');
  await password.press('Enter');
}

test('signs in, shows six tabs, Money balance and Kit Activity', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('console', (msg) => console.log(`[console:${msg.type()}] ${msg.text()}`));
  page.on('pageerror', (err) => {
    console.log(`[pageerror] ${err.message}`);
    pageErrors.push(err.message);
  });

  try {
    await signIn(page);

    for (const label of TABS) {
      await expect(page.getByText(label, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    }

    await page.getByText('Money', { exact: true }).first().click();
    await expect(page.getByText('Total balance')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('total-balance')).toBeVisible();
    await page.screenshot({ path: 'e2e-artifacts/money-tab.png', fullPage: true });

    await page.getByText('Kit Activity', { exact: true }).first().click();
    await expect(page.getByText('Kit Activity', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Could not load activity/)).toHaveCount(0);
    await page.screenshot({ path: 'e2e-artifacts/kit-activity.png', fullPage: true });
  } catch (err) {
    const html = await page.content();
    console.log(`[page-content] length=${html.length}`);
    console.log(`[page-content] ${html.slice(0, 4000)}`);
    await page.screenshot({ path: 'e2e-artifacts/failure.png', fullPage: true });
    throw err;
  }

  expect(pageErrors, `page errors: ${pageErrors.join(' | ')}`).toEqual([]);
});
