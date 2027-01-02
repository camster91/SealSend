# SealSend deployment readiness

> **Hosting changed.** Production now runs on Cloudflare Workers and D1 (see the README). VPS, Coolify, PostgreSQL, container and backup details below are history and do not describe the live site. The launch gates still apply.

Date: 2026-08-28

## Release decision

- **Free email-only sign-ups:** open since 2026-10-06 by owner decision (see below). Payments stay test-only and SMS is off.
- **Controlled AI beta:** deployed and verified for test-only operation.
- **Paid beta:** not cleared. Stripe's complete test lifecycle and controlled Mailgun/Twilio delivery/callback tests still require verified provider configuration.
- **Public paid launch:** not cleared. It additionally requires five real hosts to complete workflows, professional legal/accounting review, and observed conversion/cost evidence.

Payments and external communications must remain explicitly test-only until their provider gates pass. A green local build is not evidence of a completed charge or delivered message.

The machine-checked quality baseline is product capability **82/100**, competitive position **69/100**, and paid-launch readiness **7/18 (38.9%)**. Run `npm run quality:score` for the current evidence-bounded result; the scorecard refuses earned points without linked evidence and requires missing proof for every partial category.

## Monetization update (PR #202, 2026-10-04)

Not merged or deployed. While `BETA_MODE` is on, nothing here is sold in production; the readiness score stays 7/18 because no external gate has new evidence.

### Gates closed in code on this branch

- [x] **Organizer plan checkout:** owner-only Solo/Studio/Agency checkout for team workspaces (`POST /api/organizations/[id]/billing/checkout`). It is beta-gated and refuses `sk_live_` keys while `PAYMENTS_TEST_ONLY=true`.
- [x] **Plan change and cancellation:** owners can upgrade, downgrade, cancel at period end, and resume from Settings → Team (`GET`/`POST /api/organizations/[id]/billing/subscription`). The route only asks Stripe. The signed webhook is the only thing that changes `organizations.plan`.
- [x] **Webhook reads the current Stripe API shape.** The pinned SDK (`2026-02-25.clover`) moved `invoice.subscription` to `invoice.parent.subscription_details.subscription` and `current_period_end` onto subscription items. As a result, `invoice.paid` and `invoice.payment_failed` had silently stopped updating Pro subscriptions, and the period end was never stored. The handler now reads both the old and new shapes.
- [x] **Plan follows the billed price.** Previously, an upgrade or downgrade made in Stripe (dashboard or portal) kept the old plan, because the plan came from checkout metadata.
- [x] **Stale events can't overwrite a newer subscription.** A late event for an older subscription no longer replaces the one the workspace pays for now.
- [x] **Stripe lifecycle tooling:** one command runs the whole test-mode lifecycle (next section).
- [x] Unit and readiness tests cover all of the above (291 pass). The webhook SQL was also exercised against a PostgreSQL engine (PGlite) with signed, clover-shaped events covering checkout, replay, upgrade by price, failed and recovered invoices, scheduled cancellation, stale-event rejection, deletion, resubscription, livemode rejection, and bad signatures.

`apply-security-indexes.sql` adds `organization_subscriptions` (with `cancel_at_period_end`). Apply it before deploying this branch.

### Stripe test-mode end-to-end run

```bash
npm run stripe:test-e2e
```

Needs `STRIPE_SECRET_KEY=sk_test_…` and a **local** `DATABASE_URL`, in the shell or `.env.local`. An empty database gets the fresh schema, and an older one gets the idempotent migration. No webhook secret, Stripe CLI, or running app is needed.

What it does:

1. Finds or creates test products and prices by lookup key (Solo, Studio and Agency monthly, plus Pro annual) and prints the price IDs for the test environment. Price IDs already set in the environment are used instead, after checking that they are test-mode and recurring.
2. Creates a disposable host and team workspace, then a Stripe test clock and customer with the 4242 card (`pm_card_visa`).
3. Checks out Solo with card 4242, using the real `buildOrganizerCheckoutParams` session.
4. Pulls the real test-mode events from Stripe, signs them, and delivers them to the real webhook handler. After each step it checks the workspace plan, seat limit, and white-label entitlement. Steps:
   - checkout
   - signed replay (acknowledged once, nothing changes)
   - forged signature (HTTP 400)
   - upgrade to Studio
   - downgrade to Solo
   - renewal paid (period end advances)
   - renewal failed with `pm_card_chargeCustomerFail` (`past_due`, paid features withheld)
   - recovery (plan restored)
   - cancel at period end (plan kept)
   - resume
   - cancellation at period end (free plan)
   - Pro annual checkout and cancellation
5. Deletes the test clock (which deletes its customer and subscriptions) and the database fixtures. It prints a pass/fail line per step and the IDs to record in `docs/paid-beta-evidence-register.md`, and exits 1 on any failure.

Options:

- `--checkout=browser` pays on the hosted Checkout page with Playwright.
- `--checkout=manual` prints the Checkout URL so you can pay with 4242 yourself.
- `--app-url=http://localhost:3000` posts the signed events to a running app instead. The app needs the same `DATABASE_URL` and `STRIPE_WEBHOOK_SECRET`.
- `--skip-pro` skips the Pro annual steps.
- `--keep` leaves the fixtures in place for inspection.

In the default `--checkout=api` mode, the 4242 payment goes through the API, and `checkout.session.completed` is built from the real (then expired) test session. Use `browser` or `manual` to put the hosted Checkout page itself on record.

Safety:

- Refuses to start unless the key starts with `sk_test_`.
- Forces `PAYMENTS_TEST_ONLY=true` and aborts on any livemode object.
- Refuses a non-local database unless `STRIPE_E2E_ALLOW_REMOTE_DB=true`.
- Never touches production.

**Status:** not yet run against a Stripe account (no test key was available). The key/database guards and the webhook and database parts were verified locally; the Stripe API calls were not. Run it once with Cameron's test account and record the result before marking `stripe_test_lifecycle` as passed.

The Stripe secret key can be pasted on Settings → Email, SMS, payments and AI (platform owner only) instead of set as a Cloudflare secret. SealSend then makes the webhook, the Pro yearly price and the customer portal in Stripe itself. A saved value wins over a secret of the same name. Saving keys charges nobody: `PAYMENTS_TEST_ONLY=true` ignores live keys, and `BETA_MODE` keeps checkout off.

For a real deployment, the Stripe webhook endpoint must send `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`, `charge.refunded`, `charge.dispute.created` and `charge.dispute.closed`. A full refund or a new dispute on an Event Pass drops the event to free and removes up to its 500 SMS segments; on an SMS top-up it removes only that top-up's segments. Partial refunds change nothing. A dispute closed as won gives back what was removed. Refunds and disputes on Pro or workspace invoices change nothing locally; the subscription events that follow do. Prefer endpoint API version `2026-02-25.clover` to match the SDK; older versions are still handled.

### Still open (needs people, accounts, or legal review)

- [ ] Stripe test account: reauthenticate, create test prices (or let the runner create them), set the `STRIPE_*_PRICE_ID` values and `STRIPE_WEBHOOK_SECRET`, then run and record `npm run stripe:test-e2e`.
- [ ] Mailgun: production credentials return HTTP 401, and the webhook signing key is missing.
- [ ] Twilio: credentials return HTTP 401, and callback authentication is incomplete.
- [ ] Alerting: point `ERROR_ALERT_WEBHOOK_URL` at a receiver and record a synthetic alert.
- [ ] Five real hosts complete the controlled-beta matrix.
- [ ] Physical-device accessibility checks: iOS and macOS VoiceOver, Android TalkBack, Windows NVDA.
- [ ] Qualified reviews: privacy and terms, refund/cancellation and entitlement treatment, sales tax, CASL/TCPA.
- [ ] Launch metrics: activation, conversion, delivery, support, and willingness-to-pay evidence.
- [ ] Annual Pro self-serve billing: Settings now shows the plan and a **Manage billing** button that opens the Stripe customer portal (`POST /api/billing/portal`). Before launch, configure the portal in the Stripe Dashboard (Settings → Billing → Customer portal) for test and live mode: allow cancelling subscriptions (at period end), updating the payment method and viewing invoices, and set the business links. Decide the refund/cancellation policy and match the portal settings to it.
- [ ] Sales tax: `STRIPE_AUTOMATIC_TAX=true` turns on Stripe Tax for every Checkout session once Stripe Tax is set up (origin address, registrations). It stays `false` until then.

## Current production

> **2026-10-06 free email-only sign-ups (owner decision).** Cameron chose to open free sign-ups to anyone, by email only, ahead of the remaining paid-launch gates. Production now runs `main` at `6d52d01` (#212) with:
>
> - `COMMUNICATIONS_TEST_ONLY=false`. Any visitor can get an email sign-in code, and hosts can email their guests. This deliberately overrides the configuration gate below for **email**.
> - `PAYMENTS_TEST_ONLY=true` (unchanged). `BETA_MODE` stays on, so checkout is hidden and every account gets the beta plan.
> - **SMS off.** `TWILIO_ACCOUNT_SID` was renamed to `DISABLED_TWILIO_ACCOUNT_SID` in Coolify, so `isTwilioConfigured()` is false. Every SMS send path skips SMS, `send-code` refuses phone codes with HTTP 400, and `/login` hides the SMS option (#212). Rename the variable back to re-enable SMS.
> - **Mailgun working.** A new `MAILGUN_API_KEY` was installed on 2026-10-05 after a pre-save check against the Mailgun API (US region; `src/lib/mailgun.ts` hardcodes the US endpoint and does not read `MAILGUN_URL`). A real sign-in code was delivered to the owner's inbox. `MAILGUN_WEBHOOK_SIGNING_KEY` is set, Mailgun webhooks for delivered, permanent/temporary failure, complaints and unsubscribes point at `https://sealsend.app/api/webhooks/mailgun`, and a forged event is rejected with HTTP 401.
> - **Email abuse cap.** Each account can send at most `EMAIL_DAILY_LIMIT_PER_ACCOUNT` (default 300) guest-facing emails per rolling 24 hours, counted against the event owner. Invites and manual reminders reserve the whole batch up front, all-or-nothing, with HTTP 429 `EMAIL_DAILY_LIMIT`. Announcement and cron-reminder emails reserve one at a time and fail individually once the cap is reached. Before this, one account could send about 24,000 emails a day by repeating announcements or cycling guests.
> - **SMS cost limits.** Every text (sign-in codes, invites, reminders, announcements) goes only to numbers whose region is in `SMS_ALLOWED_COUNTRIES` (default `US,CA`; Caribbean +1 areas report their own region and are refused; US +1 900 premium numbers report US and are left to Twilio). Others fail with "SMS not available for this country". Sign-in texts are capped at 3 per IP per 10 minutes and 60 an hour overall (`[sms-cap]` warning in logs when hit). Guest texts are capped at `SMS_DAILY_SEGMENT_CAP` (default 300) segments per event owner per UTC day on every plan, including beta, in `rate_limit_attempts` (no migration).
> - Public event pages show the venue as an address card with directions (#210). The OpenStreetMap iframe was blocked by CSP and could not geocode.
> - CI: `pull_request` runs `Build` for every PR, including docs-only (#209); the `source-map-js` advisory GHSA-68fv-2mgg-jv7q is fixed (#211).
>
> Still open before any wider promotion: qualified privacy/terms and CASL/CAN-SPAM review, alerting (`ERROR_ALERT_WEBHOOK_URL`), and the five-host acceptance evidence. Paid launch still requires the Stripe and legal gates.

> **2026-10-04 domain cutover.** SealSend now runs as Coolify application `zysawgfigxocm1s6qbgttk5y` (resource `sealsend`, container `zysawgfigxocm1s6qbgttk5y-<n>`), built from `main` by the Coolify push webhook. The VPS edge is the standalone Traefik on `vps.ashbi.ca`: `/opt/coolify-route-sync` generates the `sealsend.apps.ashbi.ca` route, and `/opt/traefik/dynamic/sealsend-public.yml` routes `sealsend.app` (and 301s `www.sealsend.app`) to that same generated service. `APP_URL` and `NEXT_PUBLIC_SITE_URL` are `https://sealsend.app`. The `organization_subscriptions` table was applied after a pre-change backup in `/opt/sealsend/backups/20261004T213703Z/` (UTC). The ops scripts now find the container under either resource name (`sealsend` or the older `seal-send`). Sign-in still can't send codes: `COMMUNICATIONS_TEST_ONLY=true` with no approved recipients, and Mailgun returns 401.

> **2026-09-29 deployment, operator record pending.** The organizer-platform release is serving at `https://sealsend.app`: workspaces, brand kit, clients and review links, SMS metering, webhooks, the welcome tour, confirm dialogs, and the colour/touch-target fixes, up to master `87cca1c` (#193). Checked externally without credentials:
>
> - `/api/health` returns 200.
> - The home page footer shows "Source code (AGPL-3.0)".
> - `/api/cron/deliver-webhooks` returns 401 without `CRON_SECRET`.
> - `/client/<invalid>` returns 404 without a login redirect.
> - HSTS, CSP, `X-Frame-Options: DENY`, `nosniff` and the referrer policy are present.
>
> Not yet recorded:
>
> - image tag
> - backup file
> - rollback target
> - `apply-security-indexes.sql` output
> - the installed `sealsend-maintenance.cron` (webhooks job)
>
> Add them here from the operator's deploy report. Until then, the image, commit and backup fields below describe the previous (2026-08-27) release.

- Public origin: `https://sealsend.app`
- Host: Hostinger VPS `vps.ashbi.ca`
- Application container: `x8okwogw0so8s08oss04s088-011248616962`
- Database container: `sealsend-postgres` (`postgres:16-alpine`)
- Current verified image: `sealsend:20260827T213741Z`
- Current verified application commit: `10e05912a062919a0da71999c43340317b57970a`
- Current release source: `/opt/sealsend/releases/20260827T213741Z`
- Immediate rollback image/source: `sealsend:20260827T195857Z` and `/opt/sealsend/releases/20260827T195857Z`
- Earlier rollback source: `/opt/sealsend/releases/20260808T130600Z`
- Verified pre-release database backup: `/opt/sealsend/backups/20260827T194856Z/sealsend-predeploy.dump`
- Pre-change Coolify configuration backup: `/opt/sealsend/backups/20260808T134336Z/coolify.env`

The application and PostgreSQL containers are healthy and `/api/health` returns HTTP 200. HTTP redirects to HTTPS, the expected CSP/HSTS/content-type/referrer headers are present, protected cron returns 401, and the synthetic monitoring route returns 404 without its secret. The health cron and verified database backup are installed.

## Locally verified release candidate

- 228 unit/readiness tests passed, including the evidence-bounded quality scorecard, launch-document score consistency, approved pre-cohort beta thresholds, factual support expectations, canonical sitemap metadata, signed review proofs, billed-segment SMS cost preview, approved announcement-content delivery, provider readiness, fail-closed launch evidence, invitation-controlled beta enrollment, operator revocation, pseudonymous per-host acceptance reporting, evidence-integrity checks for unreviewed defects, privacy-safe repeat events, denominator-safe beta metrics, guest-ready publication enforcement, partial CSV import and duplicate-contact handling, cross-browser coverage, replay-safe callbacks, alert delivery backoff, Stripe lifecycle mapping, account deletion/export, upload quotas, timezone/DST handling, atomic RSVP-field, checkout authorization, accessible checkout and host-management failures, and operational cron safeguards.
- TypeScript typecheck passed.
- ESLint passed with zero warnings.
- Next.js 16 production build passed.
- The complete local Playwright run passed 31 tests with 12 intentional credential skips; three tests that timed out only under six-worker development-server load then passed serially (six accessibility and four visual checks).
- Axe found no serious or critical violations on the audited public routes at 375, 768, and 1440 pixels.
- Visual/responsive coverage ran at 375, 768, and 1440 pixels with reduced motion.
- Fresh PostgreSQL 16 schema and the production migration applied successfully, and the migration applied a second time successfully to prove idempotency; 34 public tables were verified.
- Runtime dependency audit reported zero known vulnerabilities; GitHub Dependabot had zero open alerts when checked on 2026-08-08.
- `git diff --check` passed.

## Production QA evidence

- A 2026-08-28 read-only public audit passed 40/50 checks across Chromium, mobile Chromium, Firefox, desktop WebKit, and mobile WebKit. All accessibility, horizontal-overflow, keyboard-navigation, pricing, and protected-route checks passed. The ten failures were the same two known deployment gaps repeated across five engines: the older production image returns HTTP 200 for the legacy weddings route instead of redirecting, and returns HTTP 200 for an unknown use-case slug instead of a real 404. The candidate passes both routing regressions 5/5 locally; this is deployment-gap evidence, not a production pass. HTTPS redirect, HSTS, CSP, nosniff, referrer policy, health no-store, protected operations, cron authentication, all nine sitemap URLs, and the TLS certificate were also verified read-only. The candidate additionally declares canonical links for every sitemap marketing page.
- On 2026-08-27, exact application revision `10e05912a062919a0da71999c43340317b57970a` was deployed as `sealsend:20260827T213741Z`; the container was running and healthy, public home and health returned 200, and payments and communications remained test-only.
- The deployed authenticated host/guest/check-in/repeat-event lifecycle and public responsive suite passed 2/2. The repeat-event assertions verified explicit contact reuse, guest-note exclusion, reset occurrence state, tag remapping, and empty signup claims.
- The disposable QA account and event records were removed. One orphaned repeat-event fixture caused by an earlier test-navigation race was deleted by exact UUID; subsequent checks found zero matching QA events, beta participation, beta feedback, admin accounts, and event announcements.
- The `20260827T194856Z` pre-deploy backup restored 34 public tables with current image `sealsend:20260827T213741Z` and immediate rollback image `sealsend:20260827T195857Z`; both rehearsals returned health 200 and unauthenticated events 401 on isolated Docker networks.
- The recovery rehearsal initially exposed a PostgreSQL initialization race: `pg_isready` could accept the image's temporary initialization server immediately before shutdown. The runner now waits for the official image's initialization-complete marker before checking readiness; a regression assertion covers that ordering.

- A disposable production owner completed the authenticated lifecycle on Chromium; public navigation/responsive checks passed on desktop and Pixel 7 emulation.
- Verified AI event fallback and acceptance, template-to-wizard routing, event creation/publishing, default RSVP fields and JSON options, guests/bulk guests, magic links, public RSVP plus-one, comments, response dashboard, CSV, and plan enforcement.
- Verified aggregate RSVP summary, resolved email audience and selected-channel counts, AI message fallback and helpful/accepted feedback, and beta-feedback persistence. No announcement was scheduled or sent.
- The monitoring test captured one sanitized `/api/monitoring/test` event. No guest content, error message, stack, token, or contact value was stored in that monitoring row.
- Disposable account/event/feedback data was deleted; final checks returned `qa_accounts=0`, `qa_events=0`, and no orphan feedback.
- The earlier release exposed an RSVP-option serialization defect in production logs. It was fixed in `8e04ba4`, redeployed, and the complete lifecycle plus explicit six-field/option assertions passed. The corrected release has no recurrence of that database error.
- A disposable check-in-only staff account passed the production least-privilege matrix at 375px: guest list, check-in, check-out, keyboard focus, and no overflow passed; event edit, response export, member administration, messaging, and checkout were denied. The test exposed and drove fixes for checkout configuration leakage and a PostgreSQL UUID assignment error before passing. Final fixture counts were zero.
- A disposable paid-event fixture verified Google and Outlook calendar links plus a downloadable ICS with the stable event UID. A future approved email announcement remained queued with `dispatch=null`, appeared in status history, and was cancelled before dispatch. No provider send occurred and the fixture was deleted.
- All 13 launch templates passed production QA at 375px and 1440px. Both galleries had no horizontal overflow; every template opened the correct named wizard and persisted its complete customization into an isolated editable draft; no browser runtime errors occurred. The disposable account was deleted.
- The deployed Terms and Privacy pages match the verified support-request deletion workflow. Health and both policy pages returned HTTP 200, and 12 production desktop/mobile marketing and accessibility checks passed with no serious or critical Axe findings.
- A disposable production owner passed the new account-privacy lifecycle: authenticated JSON export, deletion scheduling, cooling-off cancellation, and settings accessibility. The account was removed directly after the non-destructive test; final counts showed zero QA accounts and zero pending QA deletion requests.
- Production contains the account-deletion, upload-asset, host-lifecycle-notification, and deleted-account-upload-cleanup tables. The revised maintenance runner was installed with backups; draft cleanup, orphan cleanup, and host lifecycle jobs passed in report-only/disabled mode.
- The current release keeps `PAYMENTS_TEST_ONLY=true`, `COMMUNICATIONS_TEST_ONLY=true`, all three automation enable flags false, and draft retention at 90 days. Public export and cron routes reject unauthenticated access, while the operations endpoint remains hidden until configured.
- Stripe now handles delayed-payment success, failed-payment recovery, safe subscription-state mapping, and replay claims. Twilio callbacks update delivery state transactionally, reject replays, preserve terminal states, and return 500 on transient processing failures so the provider can retry.
- The secret-gated provider-readiness endpoint reports configuration booleans and key mode without returning credentials. Production returns 404 without valid authorization; unsigned Stripe and Twilio probes returned 400 and 401 respectively.
- After the provider hardening deployment, 12 desktop/mobile public marketing and Axe checks passed at 375, 768, and 1440 pixels; the container remained healthy with no recent error, fatal, or panic log entries.
- A bounded production-safe load run completed 200 read-only requests at concurrency 10 with zero failures, 286 ms p95, and 629 ms maximum latency. A disposable capacity test sent ten simultaneous RSVPs to a three-seat event; exactly three persisted and seven were rejected, proving the production serialization boundary without overbooking. All fixtures were removed.
- The latest 33-table backup restored into isolated PostgreSQL 16 and booted both `sealsend:20260809T012633Z` and rollback image `sealsend:20260809T003511Z`; each returned health 200 and unauthenticated events 401. The rehearsal used isolated Docker networks and removed its containers after each run.
- Firefox, desktop WebKit, and iPhone WebKit emulation passed 27/27 live accessibility and public regression checks. The initial desktop WebKit run caught a transient reduced-motion hero contrast failure; the deployed fix suppresses entrance/floating motion for reduced-motion users and the complete production rerun passed.
- Alert delivery now verifies a successful webhook response, stores only a safe fingerprint/status/timestamps, suppresses successful repeats for 15 minutes by default, and retries failed delivery after one minute. Fresh PostgreSQL 16 schema plus the production migration succeeded twice idempotently with 34 public tables.
- The alert-delivery release `sealsend:20260809T170408Z` was deployed on 2026-08-09. Its container is healthy at application commit `bb7c882309215c4d578b1fe8f49a4cc63e1b87a3`; public health returned 200/no-store, unauthenticated operational metrics returned 404, and authorized aggregate metrics returned 200 with an empty alert-delivery summary. An alert receiver is still required to prove external alert receipt.
- The `20260808T134326Z` production backup restored successfully into an isolated PostgreSQL 16 container with 26 public tables. The restore container was removed after the rehearsal.
- Parallel Playwright navigation produced two Next.js “destination stream closed early” client-disconnect logs without failed assertions, unhealthy state, or persisted-data errors. Track recurrence, but this is not currently a release blocker.

## Implemented product scope

- Core host/guest lifecycle: account access, events, publishing, guests, RSVP fields, plus-ones, comments, signup boards, tags, invitations, reminders, announcements, responses, CSV, QR/magic links, and plan enforcement.
- Least-privilege event collaboration with owner, manager, check-in-only, and viewer roles plus audit records.
- Stable timezone-aware ICS and Google Calendar output.
- Scheduled/targeted messaging with resolved-recipient preview, delivery state, retry safeguards, explicit approval, and selected-channel cost status.
- Mobile guest search, QR-assisted check-in, and reversible check-in audit history.
- Structured prompt-to-event AI drafts with strict validation, assumptions, deterministic fallback, quotas, telemetry, and manual review.
- AI-assisted message drafts with tone, length, urgency, and channel controls; no AI route can send externally.
- Traceable aggregate RSVP intelligence that excludes guest free text from AI interpretation.
- Thirteen editable templates, template-to-wizard population, safe artwork upload, and non-destructive crop/focus controls.
- Operator-issued, expiring, one-time beta invitations with hashed token storage, server-assigned cohort segments, privacy-limited listing, and idempotent pre-acceptance revocation; pseudonymous per-host acceptance reporting that leaves critical-defect assessment explicitly unclaimed; privacy-limited activation analytics, sanitized server-error monitoring, authenticated beta feedback, health checks, backups, and rollback artifacts.
- Self-service portable JSON export plus scheduled account deletion with a seven-day cooling-off period, paid-subscription protection, cancellation, and retry-safe upload cleanup.
- Per-account upload accounting and serialized quotas: 250 MB free, 1 GB paid-event, and 5 GB annual Pro; orphan deletion remains report-only until explicitly enabled.
- First-event onboarding, checkout lifecycle analytics, aggregate secret-gated operational metrics, and deduplicated host lifecycle messaging that remains disabled until provider verification.
- Explicit English/USD controlled-beta scope, locale-aware previews, selected event-timezone conversion, DST validation, and international E.164 guest phone handling.

## Production configuration gates

- `PAYMENTS_TEST_ONLY=true` must remain set.
- `COMMUNICATIONS_TEST_ONLY=true` must remain set for **SMS** if Twilio is re-enabled before its delivery/callback tests pass. Email was opened by owner decision on 2026-10-06 (see Current production).
- Use a Stripe **test-mode** secret, recurring annual Pro price, organizer Solo/Studio/Agency monthly prices, and webhook secret before payment QA. Verify success, cancellation, failure, delayed payment, renewal/update, plan change, cancellation, and webhook replay; `npm run stripe:test-e2e` runs most of this in one command (see the monetization update above).
- Verify Mailgun/Twilio credentials and allowlists before sending only to approved recipients. Confirm queued, accepted, delivered, failed, bounced, and opted-out states where supported.
- Configure `ERROR_ALERT_WEBHOOK_URL`, then call the secret-protected monitoring test route and verify receipt. The health cron alone does not prove alert delivery.
- Review and approve `docs/provider-cost-envelope.md`, then set channel-specific `EMAIL_ESTIMATED_COST_MICROS` per email and `SMS_ESTIMATED_COST_MICROS` per billed SMS segment before relying on the approval estimate.
- Approve a retention policy before enabling draft cleanup. Reminder/announcement cron jobs remain gated until controlled delivery verification.
- Keep `ENABLE_STALE_DRAFT_CLEANUP=false`, `ENABLE_ORPHAN_UPLOAD_CLEANUP=false`, and `ENABLE_HOST_LIFECYCLE_EMAILS=false` until retention/provider gates are approved and verified.
- Keep the configured `OPERATIONS_SECRET` private, rotate it after any suspected exposure, and retrieve aggregate operational metrics only from an approved operator context.
- Keep `/app/uploads` on persistent storage and retain verified database backups before every migration.

The read-only production provider probe on 2026-08-08 returned: Stripe authentication HTTP 200 with a live-mode key, Mailgun HTTP 401, Twilio unconfigured, and OpenAI unconfigured. Therefore provider-dependent tests remain blocked and both test-only flags remain mandatory.

On 2026-08-08, a generated 64-character `OPERATIONS_SECRET` was installed in the protected Coolify environment after backing it up to `/opt/sealsend/backups/20260809T014642Z-coolify.env`. The authenticated readiness endpoint worked without returning credential values. Fresh read-only probes returned Stripe HTTP 200 in live mode, Mailgun HTTP 401, and Twilio HTTP 401; the connected Stripe app also required reauthentication. No charge, message, refund, provider mutation, or guest-data submission occurred.

## Required deployment and QA sequence

1. Run unit/readiness tests, typecheck, lint, production build, dependency audit, and the complete local Playwright suite.
2. Commit and push only the reviewed source; exclude `.hermes/`, screenshots, reports, credentials, and temporary archives.
3. Create and verify a new PostgreSQL backup, retain the prior image/release, and record an explicit rollback target.
4. Build a uniquely tagged image and apply `apply-security-indexes.sql` with `ON_ERROR_STOP` before switching the app.
5. Verify explicit test-only environment flags, container health, logs, HTTP-to-HTTPS, TLS, CSP/security headers, sensitive-path protection, robots, sitemap, and `/api/health`.
6. Create a one-time `repeat_planner` QA invitation with `npm run create-beta-invite -- repeat_planner`, confirm its pseudonymous status with `npm run list-beta-invites`, pass the code only as `SEALSEND_QA_BETA_INVITE_TOKEN`, and use a disposable production QA owner to exercise consent, AI fallback, templates, event create/edit/publish, guests, public RSVP/plus-one/comment, RSVP summary, audience/cost preview, message-draft feedback, calendar/CSV, beta feedback, withdrawal, and cleanup. Never record the raw invitation code in evidence. If QA cannot proceed, revoke the unused invitation with `npm run revoke-beta-invite -- <host-xxxxxxxxxxxx>`.
7. Verify a disposable check-in-only user can check guests in but cannot access event design, exports, or billing.
8. Run public visual/accessibility checks at 375, 768, and 1440 pixels, including long content and missing artwork.
9. Run `npm run report-beta-participants`, verify the QA participant contains only pseudonymous acceptance fields and `criticalDefects: null`, then withdraw the participant and remove all disposable QA accounts/events/feedback. Verify cleanup counts.
10. Update this file with the deployed commit/image, backup, rollback target, exact QA results, and remaining external gates. Do not convert `criticalDefects: null` into zero without human severity triage.

## Known evidence gap

The current candidate changes authenticated event creation, guest import, and the AI-assisted event brief. The brief now persists intended audience, accessibility review, and communication intent; schedule, location, and capacity remain canonical event fields and override generated copy. Every publication boundary blocks an incomplete brief, while private drafts remain saveable. AI draft contract `1.1` requires missing capacity to be disclosed instead of inferred.

Candidate evidence on 2026-08-28: 228/228 local contract tests, TypeScript, ESLint with zero warnings, the Next.js production build, and the high-severity runtime dependency audit passed. The synchronized PR #159 head `174dcb2` also passed Ashbi Local CI before this evidence-consistency follow-up. Isolated PostgreSQL 16 and internal-HTTPS Chromium exercised the complete host lifecycle, guest authentication, role denials, signed announcement review, repeat-event transition, and cleanup using synthetic data. Every sitemap marketing page declares a canonical URL, and the candidate passes the legacy redirect and true-404 regressions that the older production image currently fails. The `recurring-community-v1` five-host thresholds are machine-valid and owner-approved before any host consent; enrollment, completed host workflows, and real outcome evidence remain pending. The candidate includes factual public support expectations with a two-business-day initial-response target, priority categories, safe-data instructions, and an explicit no-24/7 boundary; this is not counted as published trust evidence until deployed and verified. The provider cost envelope remains an owner proposal, not an approved rate or delivered-message claim. The launch decision remains `NO_GO` at 7/18 because 11 provider, compliance, real-host, real-device, and human-evidence gates remain pending. No production deployment is claimed by this checkpoint.
