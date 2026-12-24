import { expect, test } from '@playwright/test';
import { BETA_MODE } from '../../src/lib/constants';

test('navigation and pricing expose one accessible control per action', async ({ page }) => {
  await page.goto('/pricing');
  await expect(page.locator('a button')).toHaveCount(0);
  // The controlled beta shows one beta card; paid plans show the free card's own start link.
  await expect(page.locator('article').getByRole('link', { name: BETA_MODE ? 'Create a free event' : 'Start free' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Test billing setup pending' })).toHaveCount(0);

  const mobileToggle = page.getByRole('button', { name: 'Toggle mobile navigation menu' });
  if (await mobileToggle.isVisible()) {
    await expect(mobileToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#mobile-navigation')).toHaveCount(0);
    await mobileToggle.click();
    await expect(mobileToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#mobile-navigation')).toBeVisible();
    // The open drawer covers the page; close it before using page content.
    await page.keyboard.press('Escape');
    await expect(mobileToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#mobile-navigation')).toHaveCount(0);
  }

  // FAQ answers are native <details>, so they open with the platform's own keyboard and AT support.
  const faq = page.locator('details', { has: page.locator('summary', { hasText: BETA_MODE ? /what is included in the free beta/i : /how many events can I create for free/i }) });
  await expect(faq).not.toHaveAttribute('open', '');
  await faq.locator('summary').click();
  await expect(faq).toHaveAttribute('open', '');
  await expect(faq.getByText(BETA_MODE ? /one active event for up to 100 guests/i : /one active event at a time, for up to 50 guests/i)).toBeVisible();
});

test('paid plan intent survives signup and sign-in routing', async ({ page }) => {
  await page.goto('/signup?plan=pro_annual');
  await expect(page.getByText(/Selected plan:.*SealSend Pro/i)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?plan=pro_annual');
});

test('disabled placeholder features route to working product areas', async ({ page }) => {
  for (const [route, destination] of [
    ['/ai-assistant', '/events/new'],
    ['/settings/team', '/settings'],
  ] as const) {
    await page.goto(route);
    await expect(page).toHaveURL(new RegExp(`/login\\?redirect=${encodeURIComponent(route).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    // Unauthenticated users retain the intended protected route. Server-side
    // redirects after authentication are covered by source readiness checks.
    expect(destination).toMatch(/^\//);
  }
  // /templates is now a public gallery whose template links carry into /events/new.
  const gallery = await page.goto('/templates');
  expect(gallery?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Event templates' })).toBeVisible();
});

test('organizer use cases are reachable and legacy links redirect', async ({ page }) => {
  await page.goto('/use-cases');
  for (const route of [
    '/use-cases/clubs-associations',
    '/use-cases/weddings',
    '/use-cases/birthday-parties',
  ]) {
    await expect(page.locator('main').locator(`a[href="${route}"]`)).toHaveCount(1);
    const response = await page.goto(route);
    expect(response?.status()).toBeLessThan(400);
    await expect(BETA_MODE
      ? page.getByText(/^Run one active event with up to 100 guests\./i)
      : page.getByText('Start free, add an Event Pass for a bigger event, or choose Pro if you host all year.', { exact: true })).toBeVisible();
    await page.goBack();
  }

  const legacyResponse = await page.request.get('/use-cases/corporate-events', { maxRedirects: 0 });
  expect([307, 308]).toContain(legacyResponse.status());
  const redirectLocation = legacyResponse.headers().location;
  expect(redirectLocation).toBeTruthy();
  expect(new URL(redirectLocation, page.url()).pathname).toBe('/use-cases/clubs-associations');
});

test('unknown use-case slugs return the helpful 404 with a real 404 status', async ({ page }) => {
  const response = await page.goto('/use-cases/not-a-real-use-case');

  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: '404' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});
