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
  const cells = dialog.frameLocator('iframe').locator('button');
  await cells.getByText('H', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(player.locator('.element-square')).toHaveText('H');
  await expect(opener).toBeFocused();
  await opener.press('Enter');
  await cells.getByText('O', { exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(player.locator('.element-square')).toHaveText('H');
});

test('ASPECT 3.0.1 cannot silently keep a cleared selection', async ({ page }) => {
  const player = page.frameLocator('.player-iframe');
  const opener = player.locator('aspect-widget-periodic-table button');
  const dialog = page.getByRole('dialog', { name: 'Periodensystem' });
  const table = dialog.frameLocator('iframe');
  const confirm = dialog.getByRole('button', { name: 'Übernehmen' });
  const hydrogen = table.locator('button').getByText('H', { exact: true });
  await opener.click();
  await hydrogen.click();
  await confirm.click();
  await expect(player.locator('.element-square')).toHaveText('H');
  await opener.click();
  // The selected symbol has a disabled button, but its surrounding tile
  // still handles pointer clicks to deselect it.
  await expect(hydrogen).toBeDisabled();
  const bounds = (await hydrogen.boundingBox())!;
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await expect(dialog.getByRole('alert')).toContainText('letzte Auswahl nicht löschen');
  await expect(confirm).toBeDisabled();
  await table.locator('button').getByText('O', { exact: true }).click();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(player.locator('.element-square')).toHaveText('O');
});

test('a failed widget load can be retried without losing the player call', async ({ page }) => {
  const player = page.frameLocator('.player-iframe');
  await page.route(
    '**/api/shared-assets/widgets/periodic-table.html',
    (route) => route.fulfill({ status: 404, json: { message: 'Not Found' } }),
    { times: 1 },
  );
  await player.locator('aspect-widget-periodic-table button').click();
  const dialog = page.getByRole('dialog', { name: 'Periodensystem' });
  await expect(dialog.getByRole('alert')).toContainText('nicht geladen');
  await dialog.getByRole('button', { name: 'Erneut versuchen' }).click();
  // The pointer over the retry button also triggers the non-interactive H preview.
  await dialog.frameLocator('iframe').locator('button').getByText('H', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(player.locator('.element-square')).toHaveText('H');
});

test('Escape dismisses the inner element picker before closing the editor', async ({ page }) => {
  const opener = page
    .frameLocator('.player-iframe')
    .locator('aspect-widget-molecule-editor button');
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Molekül-Editor' });
  const editor = dialog.frameLocator('iframe');
  await editor.locator('[mattooltip="Element aus dem Periodensystem wählen"]').click();
  const drawer = editor.locator('mat-drawer.mat-drawer-opened');
  await expect(drawer.getByRole('button', { name: 'Schließen' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await editor.getByText('C', { exact: true }).first().click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('a molecule drawn on the right stays visible when reopened on a narrow screen', async ({
  page,
}) => {
  const opener = page
    .frameLocator('.player-iframe')
    .locator('aspect-widget-molecule-editor button');
  const dialog = page.getByRole('dialog', { name: 'Molekül-Editor' });
  const editor = dialog.frameLocator('iframe');
  const drawing = editor.locator('app-editor-canvas > svg');
  const save = editor.getByRole('button', { name: /Speichern/ });
  await opener.click();
  await editor.getByText('C', { exact: true }).first().click();
  await drawing.click({ position: { x: 803, y: 270 } });
  await save.click();
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 800 });
  await opener.click();
  const carbon = drawing.getByText('C', { exact: true });
  await expect(carbon).toBeInViewport({ ratio: 1 });
  // The text can be visible even when the editor's tools cover the hit target.
  await drawing.locator('circle.atom-handle').click({ trial: true });
  await editor.getByText('O', { exact: true }).first().click();
  await drawing.click();
  await expect(drawing.getByText('O', { exact: true })).toBeInViewport({ ratio: 1 });
  await save.click();
  await expect(dialog).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await opener.click();
  await expect(carbon).toBeInViewport({ ratio: 1 });
  await expect(drawing.getByText('O', { exact: true })).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(carbon).toBeInViewport({ ratio: 1 });
  await expect(drawing.getByText('O', { exact: true })).toBeInViewport({ ratio: 1 });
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
