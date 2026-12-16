import { test, type Locator, type Page } from '@playwright/test';

// Playwright already captures failures. Opt in to intermediate views for manual inspection.
export async function captureView(target: Page | Locator, name: string) {
  if (process.env['BROWSER_E2E_SCREENSHOTS'] !== 'true') return;
  const body =
    'viewportSize' in target
      ? await target.screenshot({ fullPage: true })
      : await target.screenshot();
  await test.info().attach(name, { body, contentType: 'image/png' });
}
