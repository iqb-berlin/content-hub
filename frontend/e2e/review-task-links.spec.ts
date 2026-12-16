import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  journeyBookletId,
  journeyFiles,
  journeyUnitId,
  journeyUnitName,
} from '../../test-fixtures/browser-journey-package';
import { persistentMediaVisibilityDefinition } from './fixtures/conditional-visibility';
import { installOidcSession } from './oidc-test-session';
import { captureView } from './diagnostics';

const apId = '10000000-0000-4000-8000-000000000307';
const baseUrl = `/view/${apId}/sequence/${journeyBookletId}?kind=booklet`;

async function expectPosition(page: Page, position: number, total = 3) {
  await expect(page.locator('.nav-info strong')).toHaveText(`${position} von ${total}`);
  await expect(
    page.frameLocator('app-unit-view iframe').getByText(journeyUnitName, { exact: true }),
  ).toBeVisible();
}

function measurePlayer(iframe: Locator) {
  return iframe.evaluate((frame: HTMLIFrameElement) => {
    const { width, height } = frame.getBoundingClientRect();
    return {
      width,
      height,
      innerWidth: frame.contentWindow!.innerWidth,
      innerHeight: frame.contentWindow!.innerHeight,
    };
  });
}

async function installLongPrintTask(page: Page) {
  const definition = JSON.parse(
    journeyFiles.find((file) => file.name === `${journeyUnitId}.voud`)!.buffer.toString('utf8'),
  );
  definition.pages[1].sections[0].elements[0].text +=
    '<p style="margin-top: 2200px">Ende der Aufgabe</p>';
  const definitionUrl = '/review-test-long-task.voud';
  await page.route(`**/api/view/ap/${apId}/units/${journeyUnitId}`, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const dependency = data.dependencies.find(
      ({ type }: { type: string }) => type === 'UNIT_DEFINITION',
    );
    dependency.downloadUrl = definitionUrl;
    await route.fulfill({ response, json: data });
  });
  await page.route(`**${definitionUrl}*`, (route) => route.fulfill({ json: definition }));
}

async function scrollToTaskEnd(page: Page, taskEnd: Locator) {
  await page.locator('.player-preview-clip').hover();
  await expect(async () => {
    await page.mouse.wheel(0, 1000);
    await expect(taskEnd).toBeInViewport({ ratio: 0.99, timeout: 300 });
  }).toPass({ timeout: 10_000 });
}

test.beforeEach(async ({ context }) => {
  await installOidcSession(context, '10000000-0000-4000-8000-000000000002', 'e2e-manager');
});

test('keeps the comment placeholder readable against its surface', async ({ page }) => {
  await page.goto(baseUrl);
  await expectPosition(page, 1);
  const input = page.locator('.new-comment-form textarea');
  await expect(input).toBeVisible();
  const contrast = await input.evaluate((element) => {
    const luminance = (cssColor: string) => {
      // Canvas resolves browser-specific computed formats, including color(srgb ...).
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const context = canvas.getContext('2d')!;
      context.fillStyle = cssColor;
      context.fillRect(0, 0, 1, 1);
      const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
      if (alpha !== 255) throw new Error('Expected opaque placeholder and surface colors');
      const linear = [red, green, blue].map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    };
    const placeholder = getComputedStyle(element, '::placeholder');
    if (Number(placeholder.opacity) !== 1) throw new Error('Expected opaque placeholder text');
    const text = luminance(placeholder.color);
    const background = luminance(getComputedStyle(element).backgroundColor);
    return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
  });
  expect(contrast).toBeGreaterThanOrEqual(4.5);
});

test('uses the available booklet workspace and optionally fills the preview height', async ({
  page,
}) => {
  await page.goto(baseUrl);
  await expectPosition(page, 1);
  const frame = page.locator('app-unit-view iframe');
  const toggle = page.getByRole('button', { name: 'Höhe ausfüllen' });
  const answer = frame.contentFrame().getByRole('radio', { name: 'zum See', exact: true });
  await answer.check();
  for (const [width, height] of [
    [1280, 720],
    [2560, 1440],
  ]) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(async () => (await measurePlayer(frame)).innerWidth)
      .toBeGreaterThan(width - 100);
    const original = await measurePlayer(frame);
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    await expect
      .poll(async () => (await measurePlayer(frame)).height)
      .toBeGreaterThan(original.height);
    const card = (await page.locator('.player-container').boundingBox())!;
    expect(Math.abs(card.height - (await measurePlayer(frame)).height)).toBeLessThan(4);
    const panel = (await page.locator('.meta-panel.split').boundingBox())!;
    expect(panel.y + panel.height).toBeLessThanOrEqual(height + 1);
    await toggle.click();
    await expect
      .poll(async () => (await measurePlayer(frame)).innerHeight)
      .toBe(original.innerHeight);
    await expect(answer).toBeChecked();
  }
});

test('keeps the player viewport stable when a long title leaves little room for actions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1373, height: 920 });
  await page.route(`**/api/view/ap/${apId}/units/${journeyUnitId}`, async (route) => {
    const response = await route.fetch();
    const unit = await response.json();
    unit.name = 'Informationen aus mehreren unterschiedlichen Quellen entnehmen';
    await route.fulfill({ response, json: unit });
  });
  await page.goto(baseUrl);
  await expectPosition(page, 1);
  // The player can briefly drop its page navigation during startup, changing the iframe height.
  const frame = page.locator('app-unit-view:has(.page-nav) iframe');
  const hide = page.getByRole('button', { name: 'Reviewbereich ausblenden' });
  const show = page.getByRole('button', { name: 'Reviewbereich einblenden' });
  const header = page.locator('.unit-header');
  const initial = await measurePlayer(frame);
  const headerHeight = (await header.boundingBox())!.height;
  const toggleWidth = (await hide.boundingBox())!.width;
  await hide.click();
  await expect.poll(async () => (await measurePlayer(frame)).width).toBeGreaterThan(initial.width);
  expect((await header.boundingBox())!.height).toBe(headerHeight);
  expect((await show.boundingBox())!.width).toBe(toggleWidth);
  expect((await measurePlayer(frame)).innerHeight).toBe(initial.innerHeight);
  await show.click();
  await expect.poll(() => measurePlayer(frame)).toEqual(initial);
});

test('scales the review player without changing its viewport or answers', async ({ page }) => {
  await page.setViewportSize({ width: 1150, height: 900 });
  await page.goto(baseUrl);
  await expectPosition(page, 1);

  const iframe = page.locator('app-unit-view iframe');
  const player = iframe.contentFrame();
  const hidePanel = page.getByRole('button', { name: 'Reviewbereich ausblenden' });
  const showPanel = page.getByRole('button', { name: 'Reviewbereich einblenden' });
  const notice = page.getByText('Abweichende Darstellung', { exact: true });
  const frameDocument = await iframe.evaluateHandle(
    (frame: HTMLIFrameElement) => frame.contentDocument,
  );
  const measure = () => measurePlayer(iframe);
  const answer = player.getByRole('radio', { name: 'zum See', exact: true });
  const alternateAnswer = player.getByRole('radio', { name: 'zur Schule', exact: true });

  await hidePanel.click();
  await expect.poll(async () => (await measure()).width).toBeGreaterThan(1000);
  const fullSize = await measure();
  await answer.check();
  await showPanel.click();
  await expect.poll(async () => (await measure()).width).toBeLessThan(fullSize.width * 0.8);
  const scaled = await measure();
  expect(scaled.innerWidth).toBe(fullSize.innerWidth);
  expect(scaled.innerHeight).toBe(fullSize.innerHeight);
  expect(scaled.height / fullSize.height).toBeCloseTo(scaled.width / fullSize.width, 3);
  await expect(notice).toBeHidden();
  await expect(answer).toBeChecked();
  await alternateAnswer.check();

  const resizeHandle = page.getByRole('button', { name: 'Breite des Reviewbereichs ändern' });
  const container = page.locator('.player-container');
  for (let step = 0; step < 3; step += 1) await resizeHandle.press('ArrowLeft');
  await expect(notice).toBeHidden();
  await expect(iframe).toBeVisible();
  // The grid resizes before ResizeObserver applies the new scale to the player.
  const availableWidth = await container.evaluate((card) => card.clientWidth);
  await expect.poll(async () => Math.round((await measure()).width)).toBe(availableWidth);
  const limit = await measure();
  expect(limit.width).toBeLessThan(scaled.width);
  expect(limit.width / limit.innerWidth).toBeGreaterThanOrEqual(0.6);
  await resizeHandle.press('ArrowRight');
  await expect.poll(async () => (await measure()).width).toBeGreaterThan(limit.width);
  await expect(notice).toBeHidden();
  await expect(alternateAnswer).toBeChecked();

  await page.setViewportSize({ width: 801, height: 900 });
  await expect(resizeHandle).toBeHidden();
  await expect(notice).toBeHidden();
  await expect(iframe).toBeVisible();
  await expect(alternateAnswer).toBeChecked();
  await hidePanel.click();
  await expect(notice).toBeHidden();
  await expect(alternateAnswer).toBeChecked();
  expect(
    await iframe.evaluate(
      (frame: HTMLIFrameElement, original) => frame.contentDocument === original,
      frameDocument,
    ),
  ).toBe(true);

  await page.setViewportSize({ width: 800, height: 900 });
  await expect
    .poll(
      async () =>
        (await measure()).innerWidth === (await container.evaluate((card) => card.clientWidth)),
    )
    .toBe(true);
  const narrow = await measure();
  await showPanel.click();
  await expect(page.locator('#unit-additional-data')).toBeVisible();
  await expect(iframe).toBeVisible();
  await expect(notice).toBeHidden();
  await expect.poll(async () => (await measure()).innerWidth).toBe(narrow.innerWidth);
});

for (const mode of ['view-all', 'print-ids']) {
  test(`scales the ${mode} review preview and allows scrolling to the end of the task`, async ({
    page,
  }) => {
    await installLongPrintTask(page);
    await page.setViewportSize({ width: 1150, height: 900 });
    await page.goto(baseUrl);
    await expectPosition(page, 1);
    const iframe = page.locator('app-unit-view iframe');
    const hidePanel = page.getByRole('button', { name: 'Reviewbereich ausblenden' });
    const showPanel = page.getByRole('button', { name: 'Reviewbereich einblenden' });
    const notice = page.getByText('Abweichende Darstellung', { exact: true });

    await hidePanel.click();
    await page.getByRole('combobox', { name: 'Seitendarstellung der Aufgabe' }).selectOption(mode);
    await expectPosition(page, 1);
    const taskEnd = iframe.contentFrame().getByText('Ende der Aufgabe', { exact: true });
    await expect(taskEnd).toBeAttached();
    await expect(taskEnd).not.toBeInViewport();
    await expect.poll(async () => (await measurePlayer(iframe)).width).toBeGreaterThan(1000);
    const full = await measurePlayer(iframe);

    await showPanel.click();
    await expect
      .poll(async () => (await measurePlayer(iframe)).width)
      .toBeLessThan(full.width * 0.8);
    const scaled = await measurePlayer(iframe);
    expect(scaled.innerWidth).toBe(full.innerWidth);
    expect(scaled.innerHeight).toBe(full.innerHeight);
    expect(scaled.height / full.height).toBeCloseTo(scaled.width / full.width, 3);

    await scrollToTaskEnd(page, taskEnd);

    await page.setViewportSize({ width: 801, height: 900 });
    await expect(notice).toBeHidden();
    await expect(iframe).toBeVisible();
    await expect(page.locator('.panel-resize-handle')).toBeHidden();
    await hidePanel.click();
    await expect(notice).toBeHidden();
    await expectPosition(page, 1);
  });
}

test('allows scrolling in the existing print preview when review permissions arrive late', async ({
  page,
}) => {
  await installLongPrintTask(page);
  let releaseCapabilities!: () => void;
  const capabilitiesGate = new Promise<void>((resolve) => {
    releaseCapabilities = resolve;
  });
  await page.route(`**/api/view/ap/${apId}/capabilities`, async (route) => {
    const response = await route.fetch();
    await capabilitiesGate;
    await route.fulfill({ response });
  });

  await page.setViewportSize({ width: 1150, height: 900 });
  await page.goto(baseUrl);
  await expectPosition(page, 1);
  const hidePanel = page.getByRole('button', { name: 'Reviewbereich ausblenden' });
  await expect(hidePanel).toHaveCount(0);
  await page
    .getByRole('combobox', { name: 'Seitendarstellung der Aufgabe' })
    .selectOption('view-all');

  const iframe = page.locator('app-unit-view iframe');
  const taskEnd = iframe.contentFrame().getByText('Ende der Aufgabe', { exact: true });
  await expect(taskEnd).toBeAttached();
  const originalDocument = await iframe.evaluateHandle(
    (frame: HTMLIFrameElement) => frame.contentDocument,
  );

  releaseCapabilities();
  await expect(hidePanel).toBeVisible();
  await expect(page.locator('.review-player-preview')).toBeVisible();
  await expect(taskEnd).not.toBeInViewport();
  await scrollToTaskEnd(page, taskEnd);
  expect(
    await iframe.evaluate(
      (frame: HTMLIFrameElement, original) => frame.contentDocument === original,
      originalDocument,
    ),
  ).toBe(true);
});

test('pauses single-play audio while the review preview is too small', async ({ page }) => {
  const definition = persistentMediaVisibilityDefinition({ durationSeconds: 8, maxRuns: 1 });
  const definitionUrl = '/review-test-media.voud';
  await page.route(`**/api/view/ap/${apId}/units/${journeyUnitId}`, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    const dependency = data.dependencies.find(
      ({ type }: { type: string }) => type === 'UNIT_DEFINITION',
    );
    dependency.downloadUrl = definitionUrl;
    await route.fulfill({ response, json: data });
  });
  await page.route(`**${definitionUrl}*`, (route) => route.fulfill({ json: definition }));

  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto(baseUrl);
  const hidePanel = page.getByRole('button', { name: 'Reviewbereich ausblenden' });
  const showPanel = page.getByRole('button', { name: 'Reviewbereich einblenden' });
  const notice = page.getByText('Abweichende Darstellung', { exact: true });
  const iframe = page.locator('app-unit-view iframe');
  const player = iframe.contentFrame();
  const play = player.locator('button').filter({ hasText: 'play_arrow' });
  const audio = player.locator('audio');
  const playingTime = () => audio.evaluate((media: HTMLAudioElement) => media.currentTime);

  await hidePanel.click();
  await play.click();
  await expect.poll(playingTime).toBeGreaterThan(0);
  await showPanel.click();
  await expect(notice).toBeHidden();
  await expect(iframe).toBeVisible();
  await expect(audio).toHaveJSProperty('paused', false);

  // Simulate a constrained host that overrides the normal layout. The #244
  // fallback must still pause media if the player really cannot be shown.
  await page.addStyleTag({
    content: '.unit-layout.review-mode.with-panel { grid-template-columns: 40% 1fr !important; }',
  });
  await expect(notice).toBeVisible();
  await expect(iframe).toBeHidden();
  await expect(audio).toHaveJSProperty('paused', true);
  const pausedAt = await playingTime();
  expect(pausedAt).toBeGreaterThan(0);

  await hidePanel.click();
  await expect(iframe).toBeVisible();
  await expect(audio).toHaveJSProperty('paused', true);
  expect(await playingTime()).toBeCloseTo(pausedAt, 2);
  await play.click();
  await expect.poll(playingTime).toBeGreaterThan(pausedAt + 0.05);
});

test('keeps the review panel resizable and the workspace usable on narrow screens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(baseUrl);
  await expectPosition(page, 1);
  await expect(page.locator('.workspace-heading h2')).toHaveText(journeyBookletId);
  const panel = page.locator('.unit-layout.review-mode .meta-panel.split');
  const handle = page.getByRole('button', {
    name: 'Breite des Reviewbereichs ändern',
    exact: true,
  });
  await expect(handle).toBeVisible();
  const initialWidth = (await panel.boundingBox())!.width;
  await handle.focus();
  for (const delta of [24, 48]) {
    await handle.press('ArrowLeft');
    await expect
      .poll(async () => Math.round((await panel.boundingBox())!.width))
      .toBe(Math.round(initialWidth + delta));
  }
  const grip = (await handle.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 - 60, grip.y + grip.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => Math.round((await panel.boundingBox())!.width))
    .toBe(Math.round(initialWidth + 108));
  await captureView(page, 'review-workspace-desktop.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const player = (await page.locator('.player-container').boundingBox())!;
  expect((await panel.boundingBox())!.y).toBeGreaterThanOrEqual(player.y + player.height);
  await expect(
    page.getByRole('link', { name: 'Direktlink zur Aufgabe kopieren', exact: true }),
  ).toBeVisible();
  await captureView(page, 'review-workspace-mobile.png');
});

test('limits the panel width before the task disappears even after resizing the window', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(baseUrl);
  await expectPosition(page, 1);
  const frame = page.locator('app-unit-view iframe');
  const handle = page.getByRole('button', { name: 'Breite des Reviewbereichs ändern' });
  const grip = (await handle.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 32);
  await page.mouse.down();
  await page.mouse.move(grip.x - 350, grip.y + 32, { steps: 6 });
  await page.mouse.up();
  const panel = page.locator('.meta-panel.split');
  await expect.poll(async () => (await panel.boundingBox())!.width).toBeGreaterThan(450);
  for (const width of [1366, 1280, 1024, 1000, 961, 960, 900, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 720 });
    await expect
      .poll(async () => {
        const current = await measurePlayer(frame);
        return current.width / current.innerWidth;
      })
      .toBeGreaterThanOrEqual(0.6);
    await expect(frame).toBeVisible();
    await expect(page.locator('.player-preview-notice')).toBeHidden();
    await expect(panel).toBeVisible();
    const box = (await panel.boundingBox())!;
    const task = (await frame.boundingBox())!;
    if (width <= 960) {
      expect(box.y).toBeGreaterThanOrEqual(task.y + task.height);
      await expect(handle).toBeHidden();
    } else {
      expect(box.x).toBeGreaterThanOrEqual(task.x + task.width - 1);
      await expect(handle).toBeVisible();
    }
  }
});

test('resizes coding and comments independently while retaining drafts and the split', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(baseUrl);
  await expectPosition(page, 1);
  const splitter = page.getByRole('separator', { name: 'Höhe der Kodierung ändern' });
  const editor = page.locator('.new-comment-form textarea');
  const coding = page.locator('.review-coding-panel');
  const comments = page.locator('.meta-panel .panel-content');
  const height = async (element: Locator) => (await element.boundingBox())!.height;
  await expect(splitter).toHaveCount(0);
  await editor.fill('Entwurf');
  await page.getByRole('button', { name: 'Kodierung anzeigen', exact: true }).click();
  await expect(splitter).toHaveAttribute('aria-valuenow', '50');
  const start = await height(coding);
  const grip = (await splitter.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 140, { steps: 5 });
  await page.mouse.up();
  await expect(splitter).toHaveAttribute('aria-valuenow', '70');
  expect(await height(coding)).toBeGreaterThan(start + 30);
  expect(await height(comments)).toBeGreaterThan(50);
  await splitter.press('Home');
  await expect(splitter).toHaveAttribute('aria-valuenow', '30');
  expect(await height(coding)).toBeLessThan(start - 30);
  await expect(editor).toHaveValue('Entwurf');
  await page.setViewportSize({ width: 390, height: 844 });
  await splitter.press('ArrowDown');
  await expect(splitter).toHaveAttribute('aria-valuenow', '35');
  await expect(editor).toHaveValue('Entwurf');
  await page.getByRole('button', { name: 'Kodierung ausblenden', exact: true }).click();
  await expect(splitter).toHaveCount(0);
  await page.getByRole('button', { name: 'Kodierung anzeigen', exact: true }).click();
  await expect(splitter).toHaveAttribute('aria-valuenow', '35');
  await splitter.press('Enter');
  await expect(splitter).toHaveAttribute('aria-valuenow', '50');
});

test('keeps all workspace tools inside narrow screens when downloads are enabled', async ({
  page,
}) => {
  await page.route(`**/api/view/ap/${apId}`, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({
      json: {
        ...data,
        featureConfig: { ...data.featureConfig, allowUnitDownload: true },
      },
    });
  });
  await page.goto(baseUrl);
  await expectPosition(page, 1);
  const tools = page.locator('.workspace-actions > .btn');
  await expect(tools).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Download Testheft' })).toBeVisible();
  for (const width of [440, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() =>
        tools.evaluateAll((elements) =>
          elements.every((element) => {
            const bounds = element.getBoundingClientRect();
            return bounds.left >= 0 && bounds.right <= innerWidth;
          }),
        ),
      )
      .toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});

test('copies the current task link on click without navigating and confirms success', async ({
  page,
}) => {
  // Stub only the permission-dependent clipboard boundary, keeping routing and API real.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text: string) => {
          document.documentElement.dataset['copiedTaskLink'] = text;
        },
      },
    });
  });
  await page.goto(baseUrl);
  await expectPosition(page, 1);
  const link = page.getByRole('link', { name: 'Direktlink zur Aufgabe kopieren', exact: true });
  const href = (await link.getAttribute('href'))!;
  const originalUrl = page.url();
  await link.click();
  await expect(page.getByRole('status')).toHaveText('Link kopiert.');
  expect(await page.locator('html').getAttribute('data-copied-task-link')).toBe(
    new URL(href, originalUrl).href,
  );
  await expect(page).toHaveURL(originalUrl);
  await expectPosition(page, 1);
  await page.getByRole('button', { name: 'Weiter →', exact: true }).click();
  await expectPosition(page, 2);
  await expect(page.getByText('Link kopiert.', { exact: true })).toHaveCount(0);
});

test('offers a selectable task link when clipboard permission is denied', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw new DOMException('Clipboard access denied', 'NotAllowedError');
        },
      },
    });
  });
  await page.goto(`${baseUrl}&position=2`);
  await expectPosition(page, 2);
  const link = page.getByRole('link', { name: 'Direktlink zur Aufgabe kopieren', exact: true });
  const href = (await link.getAttribute('href'))!;
  await link.click();
  await expect(page.getByRole('status')).toHaveText(
    'Der Link konnte nicht automatisch kopiert werden.',
  );
  const input = page.getByRole('textbox', { name: 'Direktlink zum manuellen Kopieren' });
  await expect(input).toHaveValue(new URL(href, page.url()).href);
  await input.focus();
  expect(
    await input.evaluate(
      (element: HTMLInputElement) =>
        element.selectionStart === 0 && element.selectionEnd === element.value.length,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('copies an exact repeated occurrence into a new tab and survives reload', async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // All content, manifest parsing and permissions come from the isolated backend.
  const sequenceResponse = page.waitForResponse((response) =>
    response.url().includes(`/api/view/ap/${apId}/sequences/${journeyBookletId}?`),
  );
  await page.goto(baseUrl);
  const booklet = await (await sequenceResponse).json();
  await expectPosition(page, 1);
  await page.getByRole('button', { name: 'Aufgabenliste', exact: true }).click();
  const links = page.locator('.unit-direct-link');
  await expect(links).toHaveCount(3);
  const hrefs = await links.evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href')!));
  expect(new Set(hrefs).size).toBe(3);
  const secondHref = hrefs[1];
  expect(new URL(secondHref, page.url()).searchParams.get('occurrence')).toMatch(
    /^[A-Za-z0-9_-]{16}$/,
  );
  await links.nth(1).click();
  await expectPosition(page, 2);
  await expect(page).toHaveURL(secondHref);
  await expect(
    page.getByRole('link', { name: 'Direktlink zur Aufgabe kopieren', exact: true }),
  ).toHaveAttribute('href', secondHref);
  await page.reload();
  await expectPosition(page, 2);
  await page.getByRole('button', { name: 'Aufgabenliste', exact: true }).click();
  await expect(page.locator('.unit-list-item[aria-current="step"]')).toContainText('Alias: second');
  const copied = await context.newPage();
  try {
    await copied.goto(secondHref);
    await expectPosition(copied, 2);
    await copied.reload();
    await expectPosition(copied, 2);
    await copied.goto(`${baseUrl}&occurrence=${encodeURIComponent(booklet.units[1].occurrenceId)}`);
    await expectPosition(copied, 2);
    await expect(
      copied.getByRole('link', { name: 'Direktlink zur Aufgabe kopieren', exact: true }),
    ).toHaveAttribute('href', secondHref);
    await copied.setViewportSize({ width: 390, height: 844 });
    await expect(
      copied.getByRole('link', { name: 'Direktlink zur Aufgabe kopieren', exact: true }),
    ).toBeVisible();
    expect(await copied.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await captureView(copied, 'task-link-mobile.png');
  } finally {
    await copied.close();
  }
  expect(errors).toEqual([]);
});

test('synchronizes next, previous, task list and browser history without refetching', async ({
  page,
}) => {
  let sequenceRequests = 0;
  page.on('request', (request) => {
    if (request.url().includes(`/api/view/ap/${apId}/sequences/${journeyBookletId}?`)) {
      sequenceRequests += 1;
    }
  });
  await page.goto(baseUrl);
  await expectPosition(page, 1);
  await page.getByRole('button', { name: 'Weiter →', exact: true }).click();
  await expectPosition(page, 2);
  const secondUrl = page.url();
  await page.getByRole('button', { name: 'Weiter →', exact: true }).click();
  await expectPosition(page, 3);
  await page.goBack();
  await expectPosition(page, 2);
  await expect(page).toHaveURL(secondUrl);
  await page.goBack();
  await expectPosition(page, 1);
  await page.goForward();
  await expectPosition(page, 2);
  await page.getByRole('button', { name: '← Zurück', exact: true }).click();
  await expectPosition(page, 1);
  await page.getByRole('button', { name: 'Aufgabenliste', exact: true }).click();
  await page.locator('.unit-list-row').nth(2).getByRole('button').click();
  await expectPosition(page, 3);
  await page.goBack();
  await expectPosition(page, 1);
  expect(sequenceRequests).toBe(1);
});

test('clears the task selection on booklet switch and restores it through browser history', async ({
  page,
}) => {
  await page.goto(`${baseUrl}&position=3`);
  await expectPosition(page, 3);
  const opener = page.getByRole('button', { name: /^Testheft wechseln, aktuell/ });
  const dialog = page.getByRole('dialog', { name: 'Testheft wechseln' });
  await opener.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('searchbox', { name: 'Testhefte durchsuchen' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Testheftauswahl schließen' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expectPosition(page, 3);

  // Mouse activation need not focus buttons (for example in WebKit).
  await page.getByRole('button', { name: '← Zurück', exact: true }).focus();
  await opener.click();
  const search = dialog.getByRole('searchbox', { name: 'Testhefte durchsuchen' });
  await expect(search).toBeFocused();
  await search.fill('review-other');
  await expect(dialog.locator('.booklet-list-item')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();

  await opener.press('Enter');
  await expect(search).toHaveValue('');
  await page.keyboard.press('Tab');
  await expect(dialog.locator('.booklet-list-item').first()).toBeFocused();
  await dialog.getByRole('button', { name: 'review-other' }).press('Enter');
  await expectPosition(page, 1, 1);
  await expect(page).toHaveURL(`/view/${apId}/sequence/review-other?kind=booklet`);
  await page.goBack();
  await expectPosition(page, 3);
  await page.reload();
  await expectPosition(page, 3);
});

test('reports a stale link and lets navigation recover to a valid target', async ({ page }) => {
  await page.goto(`${baseUrl}&occurrence=not-in-this-booklet`);
  await expectPosition(page, 1);
  await expect(page.getByRole('status')).toContainText(
    'Die verlinkte Aufgabe wurde in diesem Testheft nicht gefunden.',
  );
  await expect(page.getByRole('status')).toContainText('ungültig oder veraltet');
  await page.getByRole('button', { name: 'Weiter →', exact: true }).click();
  await expectPosition(page, 2);
  await expect(
    page.getByText('Die verlinkte Aufgabe wurde in diesem Testheft nicht gefunden.'),
  ).toHaveCount(0);
  await page.reload();
  await expectPosition(page, 2);
});
