import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const email = process.env.SEALSEND_TEMPLATE_EMAIL;
const password = process.env.SEALSEND_TEMPLATE_PASSWORD;

test.skip(!email || !password, 'Disposable template QA account is required');

async function signIn(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email Address').fill(email!);
  await page.getByLabel('Password').fill(password!);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function expectAccessibleAndContained(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${label}: horizontal overflow`).toBeLessThanOrEqual(1);
  const results = await new AxeBuilder({ page }).analyze();
  const blocking = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(blocking, `${label}: ${blocking.map((v) => `${v.id} (${v.nodes.length})`).join(', ')}`).toEqual([]);
}

for (const viewport of [{ width: 375, height: 812 }, { width: 768, height: 1024 }, { width: 1440, height: 1000 }]) {
  test(`host builds, publishes and edits an invite at ${viewport.width}px`, async ({ page }) => {
    test.setTimeout(180_000);
    const output = path.resolve('qa-screenshots', 'live-builder');
    await mkdir(output, { recursive: true });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await signIn(page);
    // Lets Copy link really write to the clipboard; the test still passes if the browser refuses.
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
    let eventId: string | undefined;
    try {
      // Start screen
      await page.goto('/events/new');
      await expect(page.getByRole('heading', { name: 'What are you planning?' })).toBeVisible();
      await expectAccessibleAndContained(page, 'start');
      await page.getByRole('button', { name: /Build it yourself/ }).click();

      // Basics: name, date, place. Leaving the name field (blur) creates the draft; fill alone doesn't blur.
      const created = page.waitForResponse((res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/api/events');
      await page.getByLabel('Name of your event').fill(`QA builder ${viewport.width}`);
      await page.getByLabel('Name of your event').press('Tab');
      const response = await created;
      expect(response.status()).toBe(201);
      eventId = (await response.json()).id as string;
      const start = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      await page.getByLabel('Starts').fill(`${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}T18:00`);
      await page.getByLabel('Place name').fill('QA Hall');
      await page.getByLabel('Address', { exact: true }).fill('123 Main St, Toronto');
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
      await expectAccessibleAndContained(page, 'basics');
      await page.screenshot({ path: path.join(output, `basics-${viewport.width}.png`), fullPage: true });

      // Reload: the draft resumes.
      await page.goto('/events/new');
      await expect(page.getByRole('heading', { name: 'Continue your draft' })).toBeVisible();
      await page.getByRole('link', { name: 'Continue your draft' }).click();
      await expect(page).toHaveURL(new RegExp(`/events/${eventId}/build`));
      await expect(page.getByLabel('Name of your event')).toHaveValue(`QA builder ${viewport.width}`);
      await expect(page.getByLabel('Place name')).toHaveValue('QA Hall');

      // Look
      await page.getByRole('button', { name: /Next: The look/ }).click();
      // Colours and fonts are folded away until asked for.
      await page.getByRole('button', { name: 'Change colours and fonts' }).click();
      await expect(page.getByLabel('Main colour')).toBeVisible();
      await page.getByLabel('Main colour').fill('#2a6f4e');
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
      await expect.poll(async () => (await (await page.request.get(`/api/events/${eventId}`)).json()).customization?.primaryColor).toBe('#2a6f4e');
      await expectAccessibleAndContained(page, 'look');

      // Guests
      await page.getByRole('button', { name: /^Next: / }).click();
      await expect(page.getByLabel('Name', { exact: true })).toBeVisible();
      await expectAccessibleAndContained(page, 'guests');
      await page.getByLabel('Name', { exact: true }).fill('QA Guest');
      await page.getByLabel('Email (optional)').fill(`qa-guest-${viewport.width}@example.com`);
      const guestAdded = page.waitForResponse((res) => res.request().method() === 'POST' && /\/api\/events\/[^/]+\/guests/.test(new URL(res.url()).pathname));
      await page.getByRole('button', { name: 'Add guest', exact: true }).click();
      expect((await guestAdded).ok()).toBe(true);
      await expect(page.getByRole('region', { name: /Your guest list/ }).getByText('QA Guest', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: /^Next: / }).click();

      // Review, publish
      await expect(page.getByRole('heading', { name: 'Must-haves' })).toBeVisible();
      // New drafts show the server's default questions; switch one off and wait for it to save.
      const questions = page.getByRole('region', { name: 'Questions to ask guests' }).getByRole('switch');
      await expect(questions.first()).toBeVisible();
      const questionsSaved = page.waitForResponse((res) => res.request().method() === 'PUT' && new URL(res.url()).pathname === `/api/events/${eventId}/rsvp-fields`);
      await questions.last().click();
      expect((await questionsSaved).ok()).toBe(true);
      await expectAccessibleAndContained(page, 'review');
      // A second edit uses the same saver after rerender; Publish must flush it.
      const updatedQuestion = `QA question ${viewport.width}`;
      const finalQuestionsSaved = page.waitForResponse((res) =>
        res.request().method() === 'PUT'
        && new URL(res.url()).pathname === `/api/events/${eventId}/rsvp-fields`
        && (res.request().postData() ?? '').includes(updatedQuestion));
      await page.getByLabel('Question', { exact: true }).last().fill(updatedQuestion);
      // A guest is on the list, so Publish sends the invites too, once the host confirms the guests expect them.
      await page.getByRole('button', { name: 'Publish and send invites', exact: true }).click();
      const publishDialog = page.getByRole('alertdialog', { name: 'Publish and send invites to 1 guest?' });
      await publishDialog.getByLabel('These guests know me and expect to hear from me.').check();
      await publishDialog.getByRole('button', { name: 'Publish and send', exact: true }).click();
      expect((await finalQuestionsSaved).ok()).toBe(true);

      await expect(page.getByRole('heading', { name: 'Your invite is live' })).toBeVisible();
      await page.getByRole('button', { name: 'Copy link' }).click();
      await expect(page.getByText(/^(Link copied|Could not copy\.)/)).toBeVisible();
      await expectAccessibleAndContained(page, 'published');
      await page.screenshot({ path: path.join(output, `published-${viewport.width}.png`), fullPage: true });

      // Edit: change the title, see Saved, reload, still published.
      await page.goto(`/events/${eventId}/edit`);
      const title = page.getByLabel('Name of your event');
      await expect(title).toHaveValue(`QA builder ${viewport.width}`);
      await title.fill(`QA builder ${viewport.width} edited`);
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
      await page.reload();
      await expect(page.getByLabel('Name of your event')).toHaveValue(`QA builder ${viewport.width} edited`);
      const event = await (await page.request.get(`/api/events/${eventId}`)).json();
      expect(event.status).toBe('published');
      expect(event.title).toBe(`QA builder ${viewport.width} edited`);
      await expect(page.getByLabel('Name of your event')).toHaveValue(`QA builder ${viewport.width} edited`);
      await expectAccessibleAndContained(page, 'edit');
    } finally {
      // Free the account's one-event limit for the next viewport.
      if (eventId) {
        const del = await page.request.delete(`/api/events/${eventId}`, { headers: { Origin: new URL(page.url()).origin } });
        expect(del.ok()).toBe(true);
      }
    }

    expect(errors).toEqual([]);
  });
}
