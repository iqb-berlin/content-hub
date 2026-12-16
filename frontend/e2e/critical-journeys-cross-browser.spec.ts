import { expect, Page, test } from '@playwright/test';
import { journeyUnitId, journeyUnitName } from '../../test-fixtures/browser-journey-package';
import { installOidcSession } from './oidc-test-session';
import { captureView } from './diagnostics';

test.use({ actionTimeout: 15_000 });

const credentialAp = '10000000-0000-4000-8000-000000000001';
const switchAp = '10000000-0000-4000-8000-000000000008';
const unitAp = '10000000-0000-4000-8000-000000000303';
const managerId = '10000000-0000-4000-8000-000000000002';
const explorerAps: Record<string, string> = {
  chromium: '10000000-0000-4000-8000-000000000304',
  firefox: '10000000-0000-4000-8000-000000000305',
  webkit: '10000000-0000-4000-8000-000000000306',
};

test('credential login survives reload and downloads comments while Review is disabled', async ({
  page,
}) => {
  await page.goto(`/credential-login/${credentialAp}`);
  const error = page.getByRole('alert');
  await expect(error).toBeEmpty();
  await page.getByLabel('Benutzername').fill('e2e-reviewer');
  const password = page.getByLabel('Kennwort');
  await password.fill('incorrect-password');
  await password.press('Enter');
  await expect(error).toHaveText('Benutzername oder Kennwort ist falsch.');
  await expect(password).toHaveAccessibleDescription('Benutzername oder Kennwort ist falsch.');
  await expect(password).toBeFocused();
  await expect(page).toHaveURL(`/credential-login/${credentialAp}`);

  await page.getByLabel('Kennwort').fill('Reviewer-E2E-123!');
  await page.getByRole('button', { name: 'Zugang öffnen' }).click();
  await expect(page).toHaveURL(`/view/${credentialAp}`);
  await expect(page.getByRole('link', { name: /Item-Explorer/ })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(`/view/${credentialAp}`);
  await expect(page.getByRole('link', { name: /Item-Explorer/ })).toBeVisible();

  const manifestRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === `/api/view/ap/${credentialAp}/review`)
      manifestRequests.push(request.url());
  });
  await page.getByRole('link', { name: 'Kommentare ansehen und herunterladen' }).click();
  await expect(page).toHaveURL(`/view/${credentialAp}/review/comments`);
  await expect(page.locator('.review-status')).toContainText('Inaktiv');
  await expect(page.getByRole('button', { name: 'Vorbereitung', exact: true })).toHaveCount(0);
  for (const [scope, format] of [
    ['personal', 'xlsx'],
    ['personal', 'csv'],
    ['visible', 'xlsx'],
  ]) {
    await page.getByRole('combobox', { name: 'Exportumfang' }).selectOption(scope);
    if (scope === 'personal')
      await page.getByRole('combobox', { name: 'Format' }).selectOption(format);
    const downloaded = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Exportieren', exact: true }).click();
    const download = await downloaded;
    expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${format}$`));
    expect(await download.failure()).toBeNull();
  }
  await page.reload();
  await expect(page).toHaveURL(`/view/${credentialAp}/review/comments`);
  await expect(page.getByRole('heading', { name: /^Kommentare \(/ })).toBeVisible();
  expect(manifestRequests).toEqual([]);
});

test('inline package login keeps focus on a rejected password and allows a retry', async ({
  page,
}) => {
  await page.goto('/');
  const card = page.locator('.ap-card').filter({
    has: page.getByRole('heading', { name: 'Browser E2E AP', exact: true }),
  });
  await card.getByRole('button', { name: /Anmelden/ }).press('Enter');
  const user = card.getByLabel('Benutzername');
  const password = card.getByLabel('Kennwort');
  await expect(user).toBeFocused();
  await user.fill('e2e-reviewer');
  await page.keyboard.press('Tab');
  await expect(password).toBeFocused();
  await password.fill('incorrect-password');
  await page.keyboard.press('Enter');

  const message = 'Benutzername oder Kennwort ist falsch.';
  await expect(card.getByRole('alert')).toHaveText(message);
  await expect(user).toHaveAccessibleDescription(message);
  await expect(password).toHaveAccessibleDescription(message);
  await expect(password).toBeFocused();
  await expect(password).toBeEditable();
  await password.fill('Reviewer-E2E-123!');
  await password.press('Enter');
  await expect(page).toHaveURL('/view/' + credentialAp);
});

test('review management offers a format choice only for own comments', async ({ page }) => {
  await installOidcSession(page, managerId, 'e2e-manager');
  await page.goto(`/view/${unitAp}/review/manage`);
  await page.getByRole('button', { name: /^Auswertung/ }).click();

  const scope = page.getByRole('combobox', { name: 'Exportumfang' });
  const format = page.getByRole('combobox', { name: 'Format' });
  const fixedFormat = page.getByText('Excel (XLSX)', { exact: true });

  await expect(scope.locator('option:checked')).toHaveText('Kommentare aller Personen');
  await expect(format).toHaveCount(0);
  await expect(fixedFormat).toBeVisible();

  await scope.selectOption({ label: 'Eigene Kommentare' });
  await expect(format).toHaveValue('xlsx');
  await format.selectOption({ label: 'CSV' });
  await expect(format).toHaveValue('csv');

  await scope.selectOption({ label: 'Kommentare aller Personen' });
  await expect(format).toHaveCount(0);
  await expect(fixedFormat).toBeVisible();
});

test('unit navigation renders real ASPECT content and applies display modes', async ({ page }) => {
  await installOidcSession(page, managerId, 'e2e-manager');
  await page.goto(`/view/${unitAp}/units`);
  await expect(page.getByRole('heading', { name: 'Aufgaben' })).toBeVisible();
  await page
    .locator('tbody tr')
    .filter({ hasText: journeyUnitName })
    .getByRole('link', { name: 'Ansehen' })
    .click();
  await expect(page).toHaveURL(`/view/${unitAp}/unit/${journeyUnitId}`);
  const player = page.frameLocator('iframe.player-iframe');
  await expect(player.getByText('Ein Ausflug zum See', { exact: true })).toBeVisible();
  await player.getByRole('radio', { name: 'zum See', exact: true }).check();
  await expect(player.getByRole('radio', { name: 'zum See', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'Nächste Seite →', exact: true }).click();
  await expect(player.getByText('Die Fahrt zum See', { exact: true })).toBeVisible();
  await player.getByRole('textbox').fill('Fahrrad');
  await expect(player.getByRole('textbox')).toHaveValue('Fahrrad');
  const mode = page.getByRole('combobox', { name: 'Seitendarstellung der Aufgabe' });
  await mode.selectOption('concat-scroll');
  await expect(player.getByText('Ein Ausflug zum See', { exact: true })).toBeVisible();
  await expect(player.getByText('Die Fahrt zum See', { exact: true })).toBeVisible();
  await expect(page.locator('.page-nav')).toHaveCount(0);
  await page.reload();
  // Display mode is session-local; a new page starts with button navigation.
  await expect(mode).toHaveValue('buttons');
  await expect(page.locator('.page-info')).toHaveText('Seite 1 / 2');
  await expect(player.getByText('Ein Ausflug zum See', { exact: true })).toBeVisible();
});

test('item preview omits player arrows and explorer navigation keeps selection and coding aligned', async ({
  page,
}) => {
  await installOidcSession(page, managerId, 'e2e-manager');
  await page.goto(`/view/${unitAp}/item-explorer`);
  const choiceRow = page.locator('#item-explorer-row-journey-choice');
  await choiceRow.click();
  const player = page.frameLocator('iframe.player-iframe');
  await expect(player.getByText('Ein Ausflug zum See', { exact: true })).toBeVisible();
  await expect(player.locator('aspect-page-nav-button')).toHaveCount(0);

  await page.getByText('Vorschau einstellen ▾', { exact: true }).click();
  const mode = page.getByRole('combobox', { name: 'Seitendarstellung der Player-Vorschau' });
  await expect(mode).toHaveValue('separate');
  await expect(mode.locator('option[value="buttons"]')).toHaveCount(0);
  for (const value of [
    'concat-scroll',
    'concat-scroll-snap',
    'view-all',
    'print-ids',
    'separate',
  ]) {
    const reloaded = page.waitForEvent('framenavigated', {
      predicate: (frame) => frame.parentFrame() === page.mainFrame(),
    });
    await mode.selectOption(value);
    await reloaded;
    await expect(player.getByText('Ein Ausflug zum See', { exact: true })).toBeVisible();
    await expect(player.locator('aspect-page-nav-button')).toHaveCount(0);
    await expect(choiceRow).toHaveAttribute('aria-selected', 'true');
  }

  await page.getByRole('button', { name: '← Vorheriges Item', exact: true }).click();
  await expect(page.locator('#item-explorer-row-journey-transport')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(choiceRow).toHaveAttribute('aria-selected', 'false');
  await expect(player.getByText('Die Fahrt zum See', { exact: true })).toBeVisible();
  await expect(player.getByText('Ein Ausflug zum See', { exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Kodierung', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Kodiervariable.*FAHRT/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Kodiervariable.*WAHL/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Schließen/ }).click();

  await page.getByRole('button', { name: 'Nächstes Item →', exact: true }).click();
  await expect(choiceRow).toHaveAttribute('aria-selected', 'true');
  await expect(player.getByText('Ein Ausflug zum See', { exact: true })).toBeVisible();
  await expect(player.getByText('Die Fahrt zum See', { exact: true })).toBeHidden();
  await page.getByRole('button', { name: 'Kodierung', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Kodiervariable.*WAHL/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Kodiervariable.*FAHRT/ })).toHaveCount(0);
  await captureView(page, 'item-preview-navigation.png');
});

test('regular multi-page flow retains answers and captures the selected item context', async ({
  page,
}) => {
  await installOidcSession(page, managerId, 'e2e-manager');
  await page.route(`**/api/view/ap/${unitAp}`, async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.featureConfig = { ...json.featureConfig, enableItemExplorerConditionalVisibility: true };
    await route.fulfill({ response, json });
  });
  await page.goto(`/view/${unitAp}/item-explorer`);
  const transportRow = page.locator('#item-explorer-row-journey-transport');
  await transportRow.click();
  const player = page.frameLocator('iframe.player-iframe');
  await expect(player.getByText('Die Fahrt zum See', { exact: true })).toBeVisible();
  await page.getByText('Vorschau einstellen ▾', { exact: true }).click();
  const mode = page.locator('#preview-context-mode');
  await mode.selectOption('flow');
  await expect(player.getByText('Ein Ausflug zum See', { exact: true })).toBeVisible();
  await expect(page.locator('#preview-paging-mode')).toHaveValue('separate');
  await expect(player.locator('aspect-page-nav-button')).toHaveCount(0);

  const previous = page.getByRole('button', { name: '← Vorherige Aufgabenseite', exact: true });
  const next = page.getByRole('button', { name: 'Nächste Aufgabenseite →', exact: true });
  const pageInfo = page.getByRole('navigation', {
    name: 'Seitennavigation im regulären Aufgabenablauf',
  });
  await expect(pageInfo).toContainText('Aufgabenseite 1 von 2');
  await page.getByText('Vorschau einstellen ▾', { exact: true }).click();
  await pageInfo.scrollIntoViewIfNeeded();
  await expect(previous).toBeInViewport();
  await expect(next).toBeInViewport();
  expect(await page.locator('.player-container').evaluate((element) => element.scrollTop)).toBe(0);
  await expect(previous).toBeDisabled();
  await expect(next).toBeEnabled();
  await player.getByRole('radio', { name: 'zum See', exact: true }).check();
  await next.click();
  await expect(player.getByText('Die Fahrt zum See', { exact: true })).toBeVisible();
  await expect(player.getByText('Ein Ausflug zum See', { exact: true })).toBeHidden();
  await expect(pageInfo).toContainText('Aufgabenseite 2 von 2');
  await expect(next).toBeDisabled();
  await expect(transportRow).toHaveAttribute('aria-selected', 'true');
  await player.getByRole('textbox').fill('Fahrrad');

  await previous.click();
  await expect(player.getByRole('radio', { name: 'zum See', exact: true })).toBeChecked();
  await next.click();
  await expect(player.getByRole('textbox')).toHaveValue('Fahrrad');
  await expect(mode).toHaveValue('flow');
  await expect(transportRow).toHaveAttribute('aria-selected', 'true');
  await expect(player.locator('aspect-page-nav-button')).toHaveCount(0);
  await page.getByRole('button', { name: 'Musterlösung anzeigen', exact: true }).click();
  await expect(previous).toBeDisabled();
  await expect(next).toBeDisabled();
  await page.getByRole('button', { name: 'Musterlösung ausblenden', exact: true }).click();
  await expect(previous).toBeEnabled();
  await expect(player.getByRole('textbox')).toHaveValue('Fahrrad');
  await captureView(page.locator('.player-container'), 'multi-page-flow.png');
  await page.getByRole('button', { name: 'Kodierung', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Kodiervariable.*FAHRT/ })).toBeVisible();
  await page.getByRole('button', { name: /Schließen/ }).click();

  const capture = page.getByRole('button', {
    name: 'Diese Itemansicht als Kontext übernehmen',
    exact: true,
  });
  await page.getByText('Vorschau einstellen ▾', { exact: true }).click();
  await expect(capture).toBeEnabled();
  await capture.click();
  await expect(mode).toHaveValue('reference');
  await expect(pageInfo).toHaveCount(0);
  await expect(player.getByRole('textbox')).toHaveValue('Fahrrad');
  await expect(page.getByText(/Übernommener Vorschaukontext\./)).toBeVisible();
  await expect(transportRow).toHaveAttribute('aria-selected', 'true');
  await expect(player.locator('aspect-page-nav-button')).toHaveCount(0);
  await captureView(page, 'multi-page-flow-context.png');
});

test('coding dialog keeps keyboard focus inside and returns it on Escape for a reader', async ({
  page,
}, testInfo) => {
  const apId = explorerAps[testInfo.project.name];
  await installOidcSession(page, '10000000-0000-4000-8000-000000000003', 'e2e-viewer');
  await page.goto(`/view/${apId}/item-explorer`);
  await page.locator('#item-explorer-row-journey-choice').click();

  const openCoding = page.getByRole('button', { name: 'Kodierung', exact: true });
  await openCoding.press('Enter');
  const coding = page.getByRole('dialog', { name: /^Kodierung/ });
  const closeCoding = coding.getByRole('button', { name: /Schließen/ });
  await expect(closeCoding).toBeFocused();
  await openCoding.evaluate((button) => button.focus());
  await expect(closeCoding).toBeFocused();
  await expect(coding.getByTestId('coding-variable-focus')).toContainText('Kodierung für Item');

  await page.keyboard.press('Escape');
  await expect(coding).toHaveCount(0);
  await expect(openCoding).toBeFocused();

  // WebKit does not normally focus buttons clicked with the mouse.
  await page.getByRole('button', { name: 'Vollbild', exact: true }).first().focus();
  await openCoding.click();
  await expect(closeCoding).toBeFocused();
  await page.setViewportSize({ width: 320, height: 256 });
  const content = coding.getByRole('region', { name: 'Kodierinformationen' });
  await page.keyboard.press('Tab');
  await expect(content).toBeFocused();
  await expect
    .poll(() => content.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeGreaterThan(0);
  await page.keyboard.press('PageDown');
  await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('End');
  await expect
    .poll(() => content.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  await expect(coding).toHaveCount(0);
  await expect(openCoding).toBeFocused();
  await expect(openCoding).toBeInViewport({ ratio: 0.99 });
});

test('coding draft, publish and reader perspective remain consistent', async ({
  page,
  browser,
}, testInfo) => {
  const apId = explorerAps[testInfo.project.name];
  expect(apId).toBeTruthy();
  await installOidcSession(page, managerId, 'e2e-manager');
  await page.goto(`/view/${apId}/item-explorer`);
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.locator('#item-explorer-row-journey-choice').click();
  await expect(page.locator('iframe.player-iframe')).toBeVisible();
  await expect(
    page.frameLocator('iframe.player-iframe').getByRole('radio', { name: 'zum See', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Kodierung', exact: true }).click();
  await expect(page.getByRole('heading', { name: /Kodiervariable.*WAHL/ })).toBeVisible();
  await expect(page.getByText('Bezeichnung: Ziel des Ausflugs', { exact: true })).toBeVisible();
  await expect(page.locator('.overlay-content')).toContainText(
    "Übereinstimmung (Zahl/Text) mit '2'",
  );
  await expect(page.getByTestId('coding-variable-focus')).toContainText('Kodierung für Item');
  await expect(page.getByTestId('coding-variable-focus')).not.toContainText('Interne Kodier-ID');
  await expect(page.getByTestId('coding-variable-focus')).not.toContainText('Player-/Anzeige-Ziel');
  await page.getByRole('button', { name: /Schließen/ }).click();

  await page.getByText('Vorschau einstellen ▾', { exact: true }).click();
  await page.getByText('Zuordnung korrigieren …', { exact: true }).click();
  await page.getByLabel('Manuelles Sprungziel').fill('FAHRT');
  await page.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page.getByText(/Manueller Override aktiv:/)).toContainText('FAHRT');
  await page.getByRole('button', { name: 'Leseansicht' }).click();
  await expect(page.getByText(/unveröffentlichter Explorer-Entwurf/)).toBeVisible();
  await page.getByRole('button', { name: 'Bearbeitungsansicht' }).click();
  await page.getByRole('button', { name: 'Änderungen prüfen …' }).click();
  await expect(
    page.getByRole('heading', { name: 'Änderungsübersicht vor Speichern' }),
  ).toBeVisible();
  // The independent reader must still receive the old target while the draft is pending.
  const readerContext = await browser.newContext();
  const reader = await readerContext.newPage();
  await installOidcSession(reader, '10000000-0000-4000-8000-000000000003', 'e2e-viewer');
  const readTarget = async (reload = false, published = false) => {
    const responsePromise = reload
      ? undefined
      : reader.waitForResponse(
          (response) =>
            response.url().includes(`/api/view/ap/${apId}/item-explorer/state`) && response.ok(),
        );
    if (reload) await reader.reload();
    else await reader.goto(`/view/${apId}/item-explorer`);
    const data = responsePromise ? await (await responsePromise).json() : undefined;
    await expect(reader.locator('tbody tr')).toHaveCount(2);
    await reader.locator('#item-explorer-row-journey-choice').click();
    const preview = reader.frameLocator('iframe.player-iframe');
    if (published) {
      await expect(preview.getByRole('textbox')).toBeVisible();
      await expect(preview.getByText('Die Fahrt zum See', { exact: true })).toBeVisible();
    } else {
      await expect(preview.getByRole('radio', { name: 'zum See', exact: true })).toBeVisible();
      await expect(preview.getByRole('textbox')).toHaveCount(0);
    }
    await expect(reader.getByRole('button', { name: 'Bearbeitungsansicht' })).toHaveCount(0);
    await expect(reader.getByRole('button', { name: /Itemparameter/ })).toHaveCount(0);
    return data?.activeState.itemProperties['journey-choice']?.previewTargetId;
  };
  try {
    expect(await readTarget()).toBeFalsy();
    await page.getByRole('button', { name: 'Veröffentlichen' }).click();
    await expect(page.locator('.status-pill')).toContainText(/Gespeichert|Unverändert/);
    await page.getByRole('button', { name: 'Leseansicht' }).click();
    await expect(page.getByText(/unveröffentlichter Explorer-Entwurf/)).toHaveCount(0);
    expect(await readTarget(false, true)).toBe('FAHRT');
    // Firefox may revalidate the response with 304. Check the rendered target after reload.
    await readTarget(true, true);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Leseansicht' })).toBeVisible();
    await page.locator('#item-explorer-row-journey-choice').click();
    await page.getByText('Vorschau einstellen ▾', { exact: true }).click();
    await expect(page.getByText(/Manueller Override aktiv:/)).toContainText('FAHRT');
  } finally {
    await readerContext.close();
  }
});

async function loginToFirstPackage(page: Page, username = 'e2e-reviewer') {
  const first = page
    .locator('.ap-card')
    .filter({ has: page.getByRole('heading', { name: 'Browser E2E AP', exact: true }) });
  await first.getByRole('button', { name: /Anmelden/ }).click();
  await first.getByLabel('Benutzername').fill(username);
  await first.getByLabel('Kennwort').fill('Reviewer-E2E-123!');
  await first.getByRole('button', { name: 'Zugang öffnen' }).click();
  await expect(page).toHaveURL('/view/' + credentialAp);
  return first;
}

async function openItemComment(page: Page) {
  await page.goto('/');
  await loginToFirstPackage(page);
  await page.getByRole('link', { name: /Item-Explorer/ }).click();
  await page.locator('tbody tr').first().click();
  await page.getByRole('button', { name: /Kommentare \(/ }).click();
  return page.getByPlaceholder('Kommentar zu diesem Item …');
}

test('package switch protects an unsent item explorer comment until discard is confirmed', async ({
  page,
}) => {
  const editor = await openItemComment(page);
  await editor.fill('Noch nicht abgeschickt');
  await expect(page.getByRole('button', { name: 'Kommentieren', exact: true })).toBeEnabled();

  const prompts: string[] = [];
  page.on('dialog', async (dialog) => {
    prompts.push(dialog.message());
    if (prompts.length === 1) await dialog.dismiss();
    else await dialog.accept();
  });
  const switchLink = page.getByRole('link', { name: 'Paket wechseln' });
  await switchLink.click();
  await expect(page).toHaveURL('/view/' + credentialAp + '/item-explorer');
  await expect(editor).toHaveValue('Noch nicht abgeschickt');
  expect(prompts).toEqual([expect.stringContaining('ungespeicherte Kommentare')]);
  await switchLink.click();
  await expect(page).toHaveURL('/#pakete');
  expect(prompts).toHaveLength(2);
});

test('an expired package login can be renewed directly from the overview', async ({ page }) => {
  await page.goto('/');
  const first = await loginToFirstPackage(page);
  // Advance only the browser clock past the default 24-hour session.
  await page.clock.setFixedTime(new Date(Date.now() + 25 * 60 * 60 * 1000));
  await page.goto('/');
  await expect(first.getByRole('button', { name: /Anmelden/ })).toBeVisible();
  await expect(first).not.toContainText('Hier angemeldet');
  await expect(page.getByRole('button', { name: 'Abmelden' })).toHaveCount(0);
  await page.clock.setFixedTime(new Date());
  await loginToFirstPackage(page);
  await expect(page.getByRole('heading', { name: 'Browser E2E AP', exact: true })).toBeVisible();
});

async function openSwitchDialog(page: Page) {
  await page
    .locator('.ap-card')
    .filter({ hasText: 'Browser Wechselpaket' })
    .getByRole('button', { name: 'Zu diesem Paket wechseln' })
    .click();
  return page.getByRole('dialog', { name: /Browser Wechselpaket/ });
}

async function submitPackageSwitch(page: Page) {
  await page.goto('/#pakete');
  const dialog = await openSwitchDialog(page);
  await dialog.getByLabel('Benutzername').fill('switch-reviewer');
  await dialog.getByLabel('Kennwort').fill('Reviewer-E2E-123!');
  const submit = dialog.getByRole('button', { name: 'Zugang öffnen' });
  await submit.click();
  return { dialog, submit };
}

test('package switch leaves no editable old package in other tabs', async ({ page, context }) => {
  await page.goto('/');
  await loginToFirstPackage(page);
  const task = await context.newPage();
  await task.goto(`/view/${credentialAp}/unit/u1`);
  await task.getByRole('button', { name: /Kommentare \(/ }).click();
  const editor = task.getByPlaceholder(/Kommentar zur Aufgabe/);
  await expect(editor).toBeEditable();
  const other = await context.newPage();
  await submitPackageSwitch(other);
  await expect(other).toHaveURL('/view/' + switchAp);
  for (const old of [task, page]) {
    await expect(old).toHaveURL('/#pakete');
    await expect(old.locator('.active-package')).toContainText('Browser Wechselpaket');
  }
  await expect(editor).toHaveCount(0);
});

test('package switch waits for edits in the open column manager until cancelled', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await loginToFirstPackage(page, 'e2e-explorer-editor');
  await page.getByRole('link', { name: /Item-Explorer/ }).click();
  await page.getByRole('button', { name: 'Spalten verwalten' }).click();
  const settings = page.locator('.column-manager-dialog');
  const width = settings.getByLabel('Breite für Aufgabe', { exact: true });
  const original = await width.inputValue();
  const changed = original === '330' ? '340' : '330';
  await width.fill(changed);
  const other = await context.newPage();
  const { dialog, submit } = await submitPackageSwitch(other);
  await expect(dialog.getByRole('alert')).toContainText('Item-Explorer');
  await page.bringToFront();
  await expect(width).toHaveValue(changed);
  await settings.getByRole('button', { name: 'Abbrechen' }).click();
  await other.bringToFront();
  await submit.click();
  await expect(other).toHaveURL('/view/' + switchAp);
  await expect(page).toHaveURL('/#pakete');
});

test('package switch waits for a failed personal note save in another tab', async ({
  page,
  context,
}, testInfo) => {
  await page.goto('/');
  await loginToFirstPackage(page);
  await page.getByRole('link', { name: /Item-Explorer/ }).click();
  const note = page.getByPlaceholder('Persönliche Notiz...').first();
  const text = 'Offene Notiz ' + testInfo.project.name;
  await page.route('**/items/preferences/row-data', (route) => route.fulfill({ status: 503 }), {
    times: 1,
  });
  await note.fill(text);
  const retry = page.getByRole('button', { name: 'Erneut speichern' });
  await expect(retry).toBeVisible();
  const other = await context.newPage();
  const { dialog, submit } = await submitPackageSwitch(other);
  await expect(dialog.getByRole('alert')).toContainText('persönliche Änderungen');
  await page.bringToFront();
  await expect(note).toHaveValue(text);
  await retry.click();
  await expect(page.getByText('Persönliche Änderungen gespeichert', { exact: true })).toBeVisible();
  await other.bringToFront();
  await submit.click();
  await expect(other).toHaveURL('/view/' + switchAp);
});

test('package switch waits for a shared Explorer draft in another tab after a failed save', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await loginToFirstPackage(page, 'e2e-explorer-editor');
  await page.getByRole('link', { name: /Item-Explorer/ }).click();
  const columns = page.getByRole('button', { name: 'Spalten verwalten' });
  await columns.click();
  const settings = page.locator('.column-manager-dialog');
  const width = settings.getByLabel('Breite für Aufgabe', { exact: true });
  const original = Number(await width.inputValue());
  const changed = String(original < 570 ? original + 10 : original - 10);
  await width.fill(changed);
  const draftUrl = `/api/ap/${credentialAp}/item-explorer/draft`;
  await page.route(draftUrl, (route) => route.fulfill({ status: 503 }), { times: 1 });
  await settings.getByRole('button', { name: /Speichern/ }).click();
  await expect(page.locator('.status-pill')).toHaveText('Fehler');

  const other = await context.newPage();
  const { dialog, submit } = await submitPackageSwitch(other);
  await expect(dialog.getByRole('alert')).toContainText('Item-Explorer');
  await page.bringToFront();
  await expect(page.locator('app-package-switch-link')).toContainText('Browser E2E AP');
  await columns.click();
  await expect(width).toHaveValue(changed);
  const retry = page.waitForResponse(draftUrl);
  await settings.getByRole('button', { name: /Speichern/ }).click();
  expect((await retry).ok()).toBe(true);
  await expect(page.locator('.status-pill')).toHaveText('Ungespeichert');
  await other.bringToFront();
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('Item-Explorer');

  // Discard the test change so the shared fixture keeps its original column widths.
  await page.bringToFront();
  await page.getByRole('link', { name: 'Paket wechseln' }).click();
  await page.getByRole('button', { name: 'Nicht speichern' }).click();
  await expect(page).toHaveURL('/#pakete');
  await other.bringToFront();
  await submit.click();
  await expect(other).toHaveURL('/view/' + switchAp);
});

test('package expiry keeps the draft through polling and renewal by the same reviewer', async ({
  page,
  context,
}, testInfo) => {
  const editor = await openItemComment(page);
  const text = 'Entwurf bei Sitzungsablauf ' + testInfo.project.name;
  await editor.fill(text);
  const send = page.getByRole('button', { name: 'Kommentieren', exact: true });
  await expect(send).toBeEnabled();
  const other = await context.newPage();
  await page.clock.setFixedTime(new Date(Date.now() + 25 * 60 * 60 * 1000));
  await other.goto('/#pakete');
  const target = other.locator('.ap-card').filter({ hasText: 'Browser Wechselpaket' });
  await expect(target.getByRole('button', { name: /Anmelden/ })).toBeVisible();
  await page.bringToFront();
  await expect(page.getByText('Paketanmeldung abgelaufen.')).toBeVisible();
  await page.waitForResponse(
    (response) => response.url().includes('/review/comments?') && response.status() === 401,
    { timeout: 15_000 },
  );
  await expect(editor).toHaveValue(text);
  await page.clock.setFixedTime(new Date());
  await other.bringToFront();
  await target.getByRole('button', { name: /Anmelden/ }).click();
  await target.getByLabel('Benutzername').fill('switch-reviewer');
  await target.getByLabel('Kennwort').fill('Reviewer-E2E-123!');
  await target.getByRole('button', { name: 'Zugang öffnen' }).click();
  await expect(target.getByRole('alert')).toContainText('anderen Tab');
  await other.close();
  await page.bringToFront();
  const renewalTab = context.waitForEvent('page');
  await page.getByRole('link', { name: 'Im neuen Tab erneut beim Paket anmelden' }).click();
  const renewal = await renewalTab;
  await expect(renewal).toHaveURL('/#pakete');
  await loginToFirstPackage(renewal);
  await page.bringToFront();
  await expect(page.locator('app-package-switch-link')).toContainText('Browser E2E AP');
  await expect(editor).toHaveValue(text);
  await expect(send).toBeEnabled({ timeout: 15_000 });
  await send.click();
  await expect(editor).toHaveValue('');
  await expect(page.getByText(text, { exact: true })).toBeVisible();
});

test('cancelling the last reply releases the package switch in another tab', async ({
  page,
  context,
}, testInfo) => {
  const editor = await openItemComment(page);
  const text = 'Antwort abbrechen ' + testInfo.project.name;
  await editor.fill(text);
  await page.getByRole('button', { name: 'Kommentieren', exact: true }).click();
  const thread = page.locator('article.comment-thread').filter({ hasText: text }).first();
  await thread.getByRole('button', { name: 'Antworten', exact: true }).click();
  const reply = thread.getByPlaceholder('Antwort schreiben …');
  await reply.fill('Diese Antwort verwerfen');
  const other = await context.newPage();
  const { dialog, submit } = await submitPackageSwitch(other);
  await expect(dialog.getByRole('alert')).toContainText('anderen Tab');
  await page.bringToFront();
  await thread.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(reply).toBeHidden();
  await other.bringToFront();
  await submit.click();
  await expect(other).toHaveURL('/view/' + switchAp);
});

test('package switch focuses the visible overview below the loaded introduction', async ({
  page,
}) => {
  await page.goto('/');
  await loginToFirstPackage(page);
  await page.route('**/api/view/settings', async (route) => {
    const response = await route.fetch();
    const settings = await response.json();
    settings.landingPageHtml = 'Hinweise zur Anmeldung\n\n'.repeat(65);
    await route.fulfill({ response, json: settings });
  });
  await page.getByRole('link', { name: 'Paket wechseln' }).click();
  await expect(page.locator('.custom-content')).toBeVisible();
  const heading = page.getByRole('heading', { name: 'Verfügbare Pakete' });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
});

test('package switch waits for an unsent unit comment in another tab', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await loginToFirstPackage(page);
  const task = `/view/${credentialAp}/unit/u1`;
  await page.goto(task);
  await page.getByRole('button', { name: /Kommentare \(/ }).click();
  const editor = page.getByPlaceholder(/Kommentar zur Aufgabe/);
  await editor.fill('Noch nicht abgeschickt');
  const other = await context.newPage();
  const { dialog, submit } = await submitPackageSwitch(other);
  await expect(dialog.getByRole('alert')).toContainText('anderen Tab');

  await page.bringToFront();
  const poll = await page.waitForResponse(
    (response) => response.url().includes(`/api/ap/${credentialAp}/review/comments?`),
    { timeout: 15_000 },
  );
  expect([200, 304]).toContain(poll.status());
  await expect(page).toHaveURL(task);
  await expect(editor).toHaveValue('Noch nicht abgeschickt');
  await expect(page.locator('app-package-switch-link')).toContainText('Browser E2E AP');
  await editor.clear();
  await other.bringToFront();
  await submit.click();
  await expect(other).toHaveURL('/view/' + switchAp);
});

test('logout in another tab closes the package switch dialog and forgets its inputs', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await loginToFirstPackage(page);
  const other = await context.newPage();
  await other.goto('/#pakete');
  const dialog = await openSwitchDialog(other);
  await dialog.getByLabel('Benutzername').fill('switch-reviewer');
  await dialog.getByLabel('Kennwort').fill('Reviewer-E2E-123!');
  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(other.locator('dialog[open]')).toHaveCount(0);
  const target = other.locator('.ap-card').filter({ hasText: 'Browser Wechselpaket' });
  await target.getByRole('button', { name: /Anmelden/ }).click();
  await expect(target.getByLabel('Benutzername')).toHaveValue('');
  await expect(target.getByLabel('Kennwort')).toHaveValue('');
});

test('package switch preserves the original login until the target accepts its own credentials', async ({
  page,
}) => {
  const token = () => page.evaluate(() => localStorage.getItem('ch_token'));
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Anmelden', exact: true })).toBeVisible();
  const first = await loginToFirstPackage(page);
  const old = await token();
  await page.getByRole('link', { name: 'Paket wechseln' }).click();
  await expect(first).toContainText('Hier angemeldet');
  const dialog = await openSwitchDialog(page);
  await dialog.getByLabel('Benutzername').fill('e2e-reviewer');
  await dialog.getByLabel('Kennwort').fill('Reviewer-E2E-123!');
  await dialog.getByRole('button', { name: 'Zugang öffnen' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Benutzername oder Kennwort ist falsch.');
  await expect(dialog.getByLabel('Kennwort')).toBeFocused();
  expect(await token()).toBe(old);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await token()).toBe(old);
  await openSwitchDialog(page);
  await expect(dialog.getByLabel('Kennwort')).toHaveValue('');
  await dialog.getByLabel('Benutzername').fill('switch-reviewer');
  await dialog.getByLabel('Kennwort').fill('Reviewer-E2E-123!');
  await dialog.getByRole('button', { name: 'Zugang öffnen' }).click();
  await expect(page).toHaveURL('/view/' + switchAp);
  await page.reload();
  await expect(page.locator('app-package-switch-link')).toContainText('Browser Wechselpaket');
  const current = await token();
  expect(current).not.toBe(old);
  const previous = await page.request.get('/api/view/ap/' + credentialAp, {
    headers: { Authorization: 'Bearer ' + current },
  });
  expect(previous.status()).toBe(403);
});
