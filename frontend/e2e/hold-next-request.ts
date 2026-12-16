import type { Page, Route } from '@playwright/test';

// Register before the action. The test continues or fulfills the route once the UI is ready.
export async function holdNextRequest(page: Page, url: string) {
  let intercept!: (route: Route) => void;
  const route = new Promise<Route>((resolve) => {
    intercept = resolve;
  });
  await page.route(url, intercept, { times: 1 });
  return { route };
}
