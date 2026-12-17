import { test, expect } from '@playwright/test';
import { BETA_MODE } from '../../src/lib/constants';

// The pricing page headline follows BETA_MODE (src/components/pricing/PricingHeader.tsx).
const PRICING_HEADING = BETA_MODE ? /run one complete event, free, during the beta/i : /pay for one event, or host all year/i;

test.describe('Public marketing experience', () => {
  test('renders the complete homepage without runtime errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText("Send the invitation. Know who's coming.");
    await expect(page.getByText(/all features free/i)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'How it works' })).toBeVisible();
    if (BETA_MODE) {
      const offer = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'One event at a time, up to 100 guests.', exact: true }) });
      await expect(offer).toBeVisible();
      await expect(offer).toContainText('Free during the beta');
      await expect(offer).toContainText('When your event is over, archive it and start the next one.');
      await expect(offer.getByRole('link', { name: 'Create a free event', exact: true })).toHaveAttribute('href', '/signup');
      await expect(page.getByRole('heading', { level: 2, name: /One flat price per event, never per guest/i })).toHaveCount(0);
    } else {
      // Paid plans are on sale: the home page shows the three public plans and links to pricing.
      const offer = page.locator('section', { has: page.getByRole('heading', { level: 2, name: 'One flat price per event, never per guest.', exact: true }) });
      await expect(offer).toBeVisible();
      for (const plan of ['Free', 'Event Pass', 'SealSend Pro']) {
        await expect(offer.getByRole('heading', { level: 3, name: plan, exact: true })).toBeVisible();
      }
      await expect(offer.getByRole('link', { name: 'Compare plans', exact: true })).toHaveAttribute('href', '/pricing');
      await expect(page.getByText('Free during the beta')).toHaveCount(0);
      await expect(page.getByRole('heading', { level: 2, name: 'One event at a time, up to 100 guests.', exact: true })).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  });

  test('pricing and legal pages are reachable', async ({ page }) => {
    for (const [path, heading] of [
      ['/pricing', PRICING_HEADING],
      ['/privacy', 'Privacy Policy'],
      ['/terms', 'Terms of Service'],
    ] as const) {
      const response = await page.goto(path);
      expect(response?.ok()).toBeTruthy();
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    }
  });

  test('has no horizontal overflow at the configured viewport', async ({ page }) => {
    await page.goto('/');
    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));

    expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport);
  });
});
