import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { installOidcSession } from './oidc-test-session';

const apId = '10000000-0000-4000-8000-000000000201';

test.beforeEach(async ({ page }) => {
  await installOidcSession(page, '10000000-0000-4000-8000-000000000002', 'e2e-manager');
  // Use the regular release player and the widgets actually served by Nest.
  await page.route(
    (url) => url.hostname.startsWith('fonts.'),
    (route) => route.abort(),
  );
  await page.route(`**/api/view/ap/${apId}/units/review-u1`, (route) =>
    route.fulfill({
      json: {
        id: 'review-u1',
        name: 'Chemie',
        items: [],
        dependencies: [
          { type: 'PLAYER', downloadUrl: '/chemistry/player' },
          { type: 'UNIT_DEFINITION', downloadUrl: '/chemistry/definition' },
        ],
      },
    }),
  );
  await page.route('**/chemistry/player*', (route) =>
    route.fulfill({ path: join(__dirname, '../tmp/aspect-3.0.1.html') }),
  );
  const elements = ['widget-periodic-table', 'widget-molecule-editor'].map((type, index) => ({
    type,
    id: 'widget' + index,
    alias: 'Widget' + index,
    position: { gridColumn: 1, gridRow: index + 1 },
  }));
  await page.route('**/chemistry/definition*', (route) =>
    route.fulfill({
      json: { version: '4.10.0', pages: [{ sections: [{ dynamicPositioning: true, elements }] }] },
    }),
  );
  await page.goto(`/view/${apId}/unit/review-u1`);
});

test('a double activation commits to the latest ASPECT call and restores player focus', async ({
  page,
}) => {
  const player = page.frameLocator('.player-iframe');
  const opener = player.locator('aspect-widget-periodic-table button');
  const dialog = page.getByRole('dialog', { name: 'Periodensystem' });
  // Issue both calls before the modal makes the player inert.
  await opener.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await dialog.frameLocator('iframe').getByText('H', { exact: true }).first().click();
  await dialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(player.locator('.element-square')).toHaveText('H');
  await expect(opener).toBeFocused();
  await opener.press('Enter');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(player.locator('.element-square')).toHaveText('H');
});

test('the molecule editor keeps bond controls clickable on narrow screens', async ({ page }) => {
  const opener = page
    .frameLocator('.player-iframe')
    .locator('aspect-widget-molecule-editor button');
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Molekül-Editor' });
  const editor = dialog.frameLocator('iframe');
  for (const width of [320, 360, 660]) {
    await page.setViewportSize({ width, height: 800 });
    // The host applies the layout on iframe load, after Angular renders the buttons.
    await expect(editor.locator('.toolbar.top .divider').first()).toHaveCSS('height', '24px');
    for (const bond of ['Einfachbindung', 'Doppelbindung', 'Dreifachbindung']) {
      const button = editor.locator(`[mattooltip="${bond}"]`);
      await button.click();
      await expect(button).toHaveClass(/active-tool/);
    }
  }
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(opener).toBeFocused();
});
