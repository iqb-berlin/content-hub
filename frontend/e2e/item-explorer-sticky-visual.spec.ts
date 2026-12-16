import { expect, Page, test } from '@playwright/test';
import { installOidcSession } from './oidc-test-session';
import { captureView } from './diagnostics';

const AP_ID = '10000000-0000-4000-8000-000000000201';
const MANAGER_ID = '10000000-0000-4000-8000-000000000002';
const MANAGER_USERNAME = 'e2e-manager';

async function openExplorer(page: Page): Promise<void> {
  await installOidcSession(page, MANAGER_ID, MANAGER_USERNAME);
  await page.goto(`/view/${AP_ID}/item-explorer`);
  await expect(page.getByRole('heading', { name: 'Item-Explorer' })).toBeVisible();
  await expect(page.locator('tbody tr')).toHaveCount(2);
}

// Resolve computed colors (including color-mix) in the browser's own color space.
function rowBackground(row: Element) {
  const colors = new Set(
    Array.from(row.querySelectorAll('td'), (cell) => getComputedStyle(cell).backgroundColor),
  );
  const [background] = colors;
  const scroller = row.closest('.table-scroll');
  if (!background || !scroller) throw new Error('Missing row cells or table surface');

  const rgba = (color: string) => {
    const canvas = document.createElement('canvas').getContext('2d')!;
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    return Array.from(canvas.getImageData(0, 0, 1, 1).data);
  };
  return {
    uniform: colors.size === 1,
    rgba: rgba(background),
    surface: rgba(getComputedStyle(scroller).backgroundColor),
  };
}

test('keeps sticky cells opaque and paints complete row states while scrolling', async ({
  page,
}, testInfo) => {
  await openExplorer(page);

  const manageColumns = page.getByRole('button', { name: /Spalten verwalten/ });
  const columnDialog = page.getByRole('dialog', { name: 'Spalten verwalten' });
  await manageColumns.press('Enter');
  const closeColumns = columnDialog.getByRole('button', { name: 'Spaltenverwaltung schließen' });
  await expect(closeColumns).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(columnDialog.locator(':focus')).toHaveCount(1);
  const referenceColumn = columnDialog.getByRole('checkbox', { name: 'Referenz-Nr.' });
  const initiallyChecked = await referenceColumn.isChecked();
  await referenceColumn.press('Space');
  await expect(referenceColumn).toBeChecked({ checked: !initiallyChecked });
  await page.keyboard.press('Escape');
  await expect(columnDialog).toHaveCount(0);
  await expect(manageColumns).toBeFocused();
  await page.getByRole('button', { name: 'Vollbild', exact: true }).first().focus();
  await manageColumns.click();
  await expect(closeColumns).toBeFocused();
  await expect(referenceColumn).toBeChecked({ checked: initiallyChecked });
  const resetButton = columnDialog.getByRole('button', { name: /Standard/ });
  if (await resetButton.isEnabled()) {
    await resetButton.click();
  }
  await columnDialog.getByRole('button', { name: /Speichern/ }).click();
  await expect(columnDialog).toHaveCount(0);
  await expect(manageColumns).toBeFocused();
  await expect(page.locator('.status-pill')).not.toHaveText('Speichern läuft');

  const firstRow = page.locator('tbody tr').first();
  const scroller = page.locator('.table-scroll');
  await scroller.focus();
  await scroller.press('ArrowDown');
  await expect(firstRow).toHaveAttribute('aria-selected', 'true');
  await firstRow.scrollIntoViewIfNeeded();

  await scroller.evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
  });
  const readVisualEvidence = () =>
    firstRow.evaluate((row) => {
      const selection = row.querySelector<HTMLElement>('td.collection-select-col');
      const position = row.querySelector<HTMLElement>('td.number-col');
      const sticky = row.querySelector<HTMLElement>(
        'td.sticky-col:not(.number-col):not(.reference-number-col)',
      );
      if (!selection || !position || !sticky) throw new Error('Sticky leading columns are missing');
      const header = row.closest('table')?.querySelector('thead th.collection-select-col');
      if (!header) throw new Error('Selection header is missing');
      const headerBounds = header.getBoundingClientRect();
      const scroller = row.closest<HTMLElement>('.table-scroll');
      const selectionBounds = selection.getBoundingClientRect();
      const positionBounds = position.getBoundingClientRect();
      const bounds = sticky.getBoundingClientRect();
      const hit = Array.from({ length: Math.max(0, Math.floor(bounds.height)) }, (_, offset) =>
        document.elementFromPoint(bounds.left + bounds.width / 2, bounds.bottom - offset - 1),
      ).find((candidate) => candidate?.closest('td.sticky-col') === sticky);
      return {
        selectionHeaderHit:
          document
            .elementFromPoint(
              selectionBounds.left + selectionBounds.width / 2,
              headerBounds.top + headerBounds.height / 2,
            )
            ?.closest('th') === header,
        stickyHit: Boolean(hit?.closest('td.sticky-col')),
        selectionPosition: getComputedStyle(selection).position,
        selectionLeft: selectionBounds.left,
        selectionRight: selectionBounds.right,
        positionLeft: positionBounds.left,
        positionRight: positionBounds.right,
        itemIdLeft: bounds.left,
        scrollerLeft: scroller?.getBoundingClientRect().left || 0,
        scrollLeft: scroller?.scrollLeft || 0,
      };
    });

  let visualEvidence = await readVisualEvidence();
  await expect
    .poll(async () => {
      visualEvidence = await readVisualEvidence();
      return visualEvidence.stickyHit;
    })
    .toBe(true);

  expect(visualEvidence.scrollLeft).toBeGreaterThan(0);
  expect(visualEvidence.stickyHit).toBe(true);
  expect(visualEvidence.selectionPosition).toBe('sticky');
  expect(Math.abs(visualEvidence.selectionLeft - visualEvidence.scrollerLeft)).toBeLessThanOrEqual(
    1,
  );
  expect(visualEvidence.selectionRight).toBeLessThanOrEqual(visualEvidence.positionLeft + 1);
  expect(visualEvidence.positionRight).toBeLessThanOrEqual(visualEvidence.itemIdLeft + 1);
  expect(visualEvidence.selectionHeaderHit).toBe(true);
  await expect(firstRow.locator('td.tags-cell')).toHaveCSS('display', 'table-cell');

  const selected = await firstRow.evaluate(rowBackground);
  const noPreview = await page.locator('tbody tr.no-preview:not(.active)').evaluate(rowBackground);
  for (const background of [selected, noPreview]) {
    expect(background.uniform).toBe(true);
    expect(background.rgba[3]).toBe(255);
    expect(background.rgba).not.toEqual(background.surface);
  }
  expect(selected.rgba).not.toEqual(noPreview.rgba);

  await captureView(page, `sticky-selected-row-${testInfo.project.name}`);
});

test('keeps the reference-number column pinned before Item-ID while scrolling', async ({
  page,
}) => {
  await openExplorer(page);

  await page.getByRole('button', { name: /Spalten verwalten/ }).click();
  const columnDialog = page
    .getByRole('heading', { name: 'Spalten verwalten' })
    .locator('xpath=ancestor::div[contains(@class, "column-manager-dialog")]');
  const resetButton = columnDialog.getByRole('button', { name: /Standard/ });
  if (await resetButton.isEnabled()) await resetButton.click();
  await columnDialog.getByRole('checkbox', { name: 'Referenz-Nr.' }).check();
  const referenceTile = columnDialog.locator('.column-tile', { hasText: 'ID: referenceNumber' });
  await expect(referenceTile.getByTitle('Nach unten')).toBeDisabled();
  await columnDialog.getByRole('button', { name: /Speichern/ }).click();
  await expect(columnDialog).toHaveCount(0);

  const itemHeader = page.getByRole('columnheader', { name: /^Item-ID(?:\s|$)/ });
  const referenceHeader = page.getByRole('columnheader', { name: /^Referenz-Nr\.(?:\s|$)/ });
  expect(
    await referenceHeader.evaluate((header) => (header as HTMLTableCellElement).cellIndex),
  ).toBeLessThan(await itemHeader.evaluate((header) => (header as HTMLTableCellElement).cellIndex));
  const scroller = page.locator('.table-scroll');
  await scroller.evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
  });

  const alignment = await page.locator('table.explorer-table').evaluate((table) => {
    const header = table.querySelector<HTMLElement>('thead th.reference-number-col');
    const cell = table.querySelector<HTMLElement>('tbody td.reference-number-col');
    if (!header || !cell) throw new Error('Reference-number cells are missing');
    return {
      headerX: header.getBoundingClientRect().x,
      cellX: cell.getBoundingClientRect().x,
      headerPosition: getComputedStyle(header).position,
    };
  });
  expect(alignment.headerPosition).toBe('sticky');
  expect(Math.abs(alignment.headerX - alignment.cellX)).toBeLessThanOrEqual(1);
});
