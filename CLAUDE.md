# CLAUDE.md - SealSend Codebase Guide

## What is SealSend?

SealSend is a digital invitation and RSVP platform. Hosts create event invitations, send them by email or SMS, and track guest responses. Live at https://sealsend.app.

**Current state:** controlled beta. `BETA_MODE = true` in `src/lib/constants.ts` hides paid checkout and gives every account the beta entitlement (one active event, up to 100 guests). Payments and outbound messages stay test-only (`PAYMENTS_TEST_ONLY`, `COMMUNICATIONS_TEST_ONLY`) until the launch gates pass. See `DEPLOYMENT_READINESS.md` and `docs/launch-operations.md` before changing any of this.

## How to talk to Cameron

- Use simple, plain English (about grade 8 level).
- Keep answers short. No walls of text.
- When Cameron needs to decide something, give 2–4 clear choices and say which one you recommend.
- Lead with the answer or next step. Skip the background unless asked.
- Use short bullet points instead of long paragraphs.
- Explain technical terms in a few words, or skip them.
- Do the hard technical work yourself. Just say what you did and what Cameron needs to decide.
- This applies to chat replies only. Code, commits, PRs and docs keep their normal detail.

## Tech Stack

- **Framework**: Next.js 16 (App Router), React 19, TypeScript 5 (strict)
- **Styling**: Tailwind CSS 4, design tokens in `src/app/globals.css`
- **Database**: SQLite: Cloudflare D1 in production, `node:sqlite` locally (raw SQL, no ORM). See `docs/d1-port.md`
- **Auth**: Custom database-backed sessions; email/SMS OTP for hosts, password login for admins
- **Email / SMS**: Mailgun / Twilio (`libphonenumber-js` for phone validation)
- **Payments**: Stripe
- **Other**: Framer Motion, React Hook Form + Zod, Sharp, QR code generation

## Commands

```bash
npm run dev            # Dev server
npm run build          # Production build
npm run typecheck      # tsc for app and scripts
npm run lint           # ESLint, --max-warnings=0 (any warning fails)
npm test               # Unit/readiness tests (node --test; files are listed explicitly in package.json)
npm run test:e2e       # Playwright (5 browser projects, tests/e2e)
npm run quality:score  # Evidence-bounded release scorecard
npm run launch:decision
npm run create-admin   # Create an admin user
```

Before pushing, run `typecheck`, `lint`, `test` and `build` — CI (`.github/workflows/ci.yml`) runs the same checks. When adding a unit test file, also add it to the `test` script in `package.json` or it will not run.

## Project Structure

```
src/
  app/
    (marketing)/  (auth)/  (dashboard)/   # Route groups
    e/[slug]/  invite/  guest/  team/      # Public event, invite, guest and co-host pages
    api/                                  # 96 route handlers
      auth/        send-code, verify-code, login-password, logout, change-password
      events/      CRUD plus guests, responses, announcements, members, check-in, publish, clone, ...
      rsvp/ comments/ signups/ calendar/ guest-qr/   # Public, slug/token-scoped endpoints
      checkout/ subscriptions/                       # Stripe checkout
      webhooks/    stripe, twilio, mailgun           # Inbound, signature-verified
      cron/        send-reminders, send-announcements, send-host-lifecycle, deliver-webhooks,
                   cleanup-drafts, cleanup-uploads, delete-accounts
      operations/ monitoring/ health/                # Ops endpoints (secret-protected except health)
      ai/ beta/ account/ upload/ uploads/ waitlist/ feedback/ team-invites/
  components/     ui/ auth/ dashboard/ events/ guests/ responses/ public-event/
                  pricing/ marketing/ features/ team/ layout/
  lib/
    auth/         session, api-auth, event-api-access, event-access, auth-service
    db/           client.ts (+ .cloudflare.ts), schema.sql, sqlite-dialect.ts
    ai/ messages/ monitoring/ analytics/
    constants.ts  BETA_MODE, FEATURE_FLAGS, tiers and pricing plans
    entitlements.ts, billing.ts, subscription.ts
    beta-*.ts     Controlled-beta enrollment, metrics and acceptance logic
  proxy.ts        Next 16 proxy (formerly middleware): CSRF origin check + route protection
tests/            Unit/readiness tests (node:test), e2e/ (Playwright), fixtures/
scripts/          Admin/beta CLIs, release/ (launch decision, scorecard), load/, test/
ops/              Scripts for the retired VPS (kept for reference)
config/           Launch evidence, quality scorecard, beta acceptance policy
docs/             Launch operations, evidence register, policy decisions
```

## Key Patterns

### Authentication and authorization
- With an email provider configured, hosts sign in with a 6-digit email/SMS code (`/api/auth/send-code` → `/api/auth/verify-code`). Password sign-in is `/api/auth/login-password` (`admin_users` table); password sign-up (`signup-password`) is open only while no email provider is configured. `admin_users.email_verified_at` is set only by a one-time code or the operator CLI; never trust an account's email before that (`src/lib/auth/verified-account.ts`).
- After sign-up the form goes to a safe `redirect` (kept across the sign-in and sign-up pages), else `/dashboard?plan=` for a picked plan, else straight into the builder at `/events/new` (`src/lib/auth/post-auth-redirect.ts`).
- Cookies: `sealsend_session` (httpOnly, authoritative) and `sealsend_user` (client-readable display data only — never trust it for authorization).
- In API routes:
  - `requireApiHost()` from `@/lib/auth/api-auth` for any signed-in host.
  - `requireEventPermission(eventId, permission)` from `@/lib/auth/event-api-access` for anything scoped to an event. It resolves the event owner, co-host roles (`event_members`) and workspace roles (`organization_members`), taking the most privileged; use it rather than hand-rolled ownership checks.
  - Both return `{ error }` or `{ user }`; return `auth.error` early.
- Server components: `getCurrentUser()` from `@/lib/auth/session`. Client: `getClientUser()` from `@/lib/auth/client-auth`.
- `src/proxy.ts` rejects state-changing `/api/*` requests without a same-origin `Origin`/`Referer`, except `/api/webhooks/*`, `/api/cron/*` and `/api/unsubscribe/*` (signed token; RFC 8058 one-click POSTs carry no Origin).
- Cron routes require `Authorization: Bearer $CRON_SECRET`; operations routes use `OPERATIONS_SECRET`.

### Database
- Use `query()` / `queryOne()` / `batch()` from `@/lib/db/client` with parameterized SQL only (`$1` placeholders, SQLite syntax).
- `src/lib/db/schema.sql` is the SQLite schema (idempotent; `tests/readiness.test.mjs` and `tests/sqlite-dialect.test.ts` check it). Ids are TEXT UUIDs, timestamps ISO-8601 UTC text, booleans 0/1, JSON as text. Rows are decoded back to JS types by column name (`src/lib/db/sqlite-dialect.ts`), so don't reuse a decoded column name as an alias for something else.
- There are no interactive transactions or row locks. Put writes that must succeed together in one `batch([...])` and race-sensitive checks inside it with `guard(condition, params, code)`; catch with `abortCode()`. See "Transactions without locks" in `docs/d1-port.md`.
- Bind timestamps as `Date`s (or use `SQL_NOW` / `sqlNowPlus()`), never raw strings.
- `node scripts/db/check-sql.mjs` prepares every literal query against the schema and flags Postgres-only syntax.
- Local database: `SQLITE_PATH` (default `.data/sealsend.db`). CLIs reach the real D1 with `D1_REMOTE=true` plus `CLOUDFLARE_ACCOUNT_ID`, `D1_DATABASE_ID` and `CLOUDFLARE_API_TOKEN`.
- The old Postgres schema and upgrade migration live in `src/lib/db/legacy-postgres/` only for the production data copy.

### Workspaces (organizations)
- Every event belongs to a workspace (`events.organization_id`). Each host has a personal workspace (`organizations.is_personal`), created on first use by `ensurePersonalOrganization()` / `personalOrganizationStatements()` in `src/lib/auth/organization-access.ts`; an `AFTER INSERT` trigger on `events` fills `organization_id` with it when none is given (so `INSERT ... RETURNING organization_id` returns NULL; read the row again).
- Workspace roles (`organization_members.role`): `owner` and `admin` get owner access to every workspace event, `planner` gets manager access, `check_in` gets check-in access. The mapping lives in `src/lib/auth/event-access.ts`.
- Workspace permissions (`src/lib/auth/organization-access.ts`): use `requireOrganizationPermission(organizationId, permission)` in workspace routes. Owners and admins manage members and the brand; planners manage clients; admins can't change owners or admins; a workspace always keeps at least one owner.
- Team workspaces (`/settings/team`): invites are hashed one-time tokens in `organization_invites` accepted at `/team/workspace/[token]`. Seat limits per plan are in `ORGANIZATION_SEAT_LIMITS`, with organizer plan prices and seats in `ORGANIZER_PLANS` (`constants.ts`). Organizer plans are not sold yet: owner-only checkout (`POST /api/organizations/[id]/billing/checkout`) returns 503 while `BETA_MODE` is on, and the Stripe webhook keeps `organization_subscriptions` and `organizations.plan` in sync (only active/trialing unlock a paid plan; the billed price, not metadata, decides the plan). Owners change plan, cancel at period end or resume through `POST /api/organizations/[id]/billing/subscription`, which only asks Stripe; the webhook applies the result. Read Stripe period ends and invoice subscriptions through `subscriptionPeriodEnd()` / `invoiceSubscriptionId()` in `src/lib/billing.ts` (the pinned API version moved both fields). `npm run stripe:test-e2e` runs the whole lifecycle against a Stripe test account and a local database; it refuses keys that don't start with `sk_test_`. Account deletion hands team workspaces and their events to remaining members (`src/app/api/cron/delete-accounts/route.ts`).
- Brand kit (`src/lib/brands.ts`, `/settings/brand`): a workspace's default brand fills unset event-page styling and sets the email footer, From display name, Reply-To and SMS signature. Every guest-facing email/SMS send path must pass `getEventBranding()` through `emailBrand()`, `emailSendOptions()` and `smsSignature()`. Guest emails also need the anti-spam pieces from `src/lib/guest-email.ts`: `getGuestEmailSender()` once per event, then per recipient `guestEmailCompliance()` (footer `compliance` + `List-Unsubscribe` `headers`) and `guestEmailSendOptions()` (wraps `emailSendOptions()`; Reply-To falls back to the owner's account email). Unsubscribe links are signed tokens (`src/lib/unsubscribe.ts`) that stop email from that host only; the sender's postal address lives in `src/lib/legal.ts`. White-label only applies on organizer plans (`solo`, `studio`, `agency`).
- Service keys (`/settings/email-sms`, platform owner only): the owner pastes one key per service. `src/lib/provider-setup.ts` finds the sending domain and phone number and makes the Stripe webhook, Pro price and portal; fields marked `automatic` in `src/lib/provider-settings.ts` are never shown or accepted from the page.
- App directories (`/settings/app-directories`, platform owner only): makes the reviewers' sample host (`src/lib/review-account.ts`, fixed id in `src/lib/review-user.ts`) and saves OpenAI's domain code. `/mcp` is the address listed in Claude's and ChatGPT's directories; it leaves out tools marked `unlisted`.
- Clients (`src/lib/clients.ts`, `/settings/clients`): workspace-scoped client records, `events.client_id`, and read-only review links (`event_client_shares`, public page `/client/[token]`) that show RSVP totals only, never guest details, and record the client's approval in `event_audit_log`. Each client has an event history with RSVP totals and a CSV export (`GET /api/organizations/[id]/clients/[clientId]`, `?format=csv`); build CSVs with `toCsv()` from `src/lib/csv.ts`, which neutralises spreadsheet formulas.
- Outbound webhooks (`src/lib/webhooks.ts`, `/settings/integrations`, docs in `docs/webhooks.md`): owners and admins of organizer-plan workspaces (every workspace while `BETA_MODE` is on) register endpoints in `organization_webhooks`. Call `enqueueWebhookEvent(eventId, type, data)` after the change commits (it never throws); `/api/cron/deliver-webhooks` sends queued `webhook_deliveries` with an HMAC `SealSend-Signature` and retries with backoff. Deliveries go through `postWebhook()`, which requires public https targets and re-checks DNS at connect time; never deliver webhooks with `fetch()`.
- Strategy and roadmap for organizer workspaces: `docs/product-strategy-organizer-platform.md`.

### Tiers and entitlements
- Per-event tiers (`events.tier`): `free` (50 guests, email only) and `event_pass` (the only tier sold: 250 guests, every event feature, 500 SMS segments). Legacy `silver`/`gold`/`platinum`/`diamond`/`standard`/`premium` stay valid for events that bought them.
- Event Pass SMS is metered in `event_sms_ledger` (`src/lib/sms-allowance.ts`): purchases credit segments, each sent SMS debits them. Every SMS send path must check `isSmsMetered()` and record usage.
- Recurring plans: Pro annual (`PRO_ANNUAL`) plus `SUBSCRIPTION_TIERS` in `constants.ts`.
- Resolve limits and features through `src/lib/entitlements.ts` (`getEffectiveEventLimits`, `canUseFeature`, `getTeamMemberLimit`), passing the account plan from `getUserTier()` in `src/lib/subscription.ts`. That returns `"beta"` while `BETA_MODE` is on, so don't read tier constants directly.
- `FeatureGate` (`src/components/features/FeatureGate.tsx`) gates UI by tier.

### AI drafting & runtime switches
AI event/announcement drafting lives in `src/lib/ai` and `/api/ai/*`, configured by `AI_PROVIDER`/`AI_MODEL`. Runtime switches (`BETA_MODE`, `COMMUNICATIONS_TEST_ONLY`, `PAYMENTS_TEST_ONLY`, `ENABLE_NATIVE_MOBILE_API`) live in `src/lib/constants.ts` and `cloudflare.config.ts`.

### AI assistants (MCP)
Hosts can run the whole app from Claude, ChatGPT or any MCP client through `/api/mcp` (OAuth 2.1 + PKCE, Settings → AI assistants). Each tool in `src/lib/mcp/tools.ts` calls an existing API route as the host, so routes stay the single source of truth. **When you add or change a host API route, add or update its entry in `MCP_TOOLS`**; `tests/mcp.test.ts` fails if a host route has no tool. Request body schemas that both a route and a tool need live in `src/lib/api-schemas.ts`. Details: `docs/mcp.md`.

## Conventions

- Validate API input with Zod (`src/lib/validations.ts` and per-feature schemas).
- Rate-limit sensitive endpoints with `rateLimit()` from `@/lib/rate-limit`.
- Icons from `lucide-react`; `cn()` from `@/lib/utils` for class merging.
- Client components need `"use client"`; wrap `useSearchParams()` in `<Suspense>`.
- UI primitives in `src/components/ui/` use `forwardRef` and extend native element props.
- Conventional commit messages (`feat:`, `fix:`, `chore:`, `docs:`).

## Environment

See `.env.example` for the full list. Core: `SQLITE_PATH` (local only), `NEXT_PUBLIC_SITE_URL`, `SESSION_SECRET`, Mailgun (`MAILGUN_API_KEY`, `MAILGUN_DOMAIN`, `FROM_EMAIL`, `MAILGUN_WEBHOOK_SIGNING_KEY`), Twilio (`TWILIO_*`), Stripe (`STRIPE_*`), `CRON_SECRET`, `OPERATIONS_SECRET`, and the safety switches `PAYMENTS_TEST_ONLY` / `COMMUNICATIONS_TEST_ONLY`.

## Cloudflare Workers build

The same code also builds as a Cloudflare Worker (vinext): `npm run build:vinext`. Platform-specific modules come in pairs, `name.ts` (Node) and `name.cloudflare.ts` (Worker); `vite.config.ts` swaps them for the Worker build only, and `tests/readiness.test.mjs` checks the pairs export the same names. The pairs are `blob-store` (files: disk vs R2), `db/client` (node:sqlite vs D1 binding `DB`), `image-processor` (sharp vs Cloudflare Images), `runtime-bindings` and `webhook-transport`. Use them (never import `sharp`, `node:fs` for uploads, or `node:dns` directly in app code). Mailgun and Twilio use `fetch`, not their SDKs. Verify Stripe webhooks with `constructEventAsync`. Env vars only reach the Worker if they are declared in `cloudflare.config.ts`. Runbook: `docs/cloudflare-migration.md`.

## Deployment

Production runs on Cloudflare Workers with D1, R2 and Cloudflare Images. Every push to `main` deploys through Workers Builds (`npm run build:vinext`, then `scripts/cloudflare/deploy.mjs`), except changes only to `*.md`, `docs/` or `apps/mobile/`. `schema.sql` does not alter existing tables: run new files in `src/lib/db/migrations/` on D1 before merging code that needs them. Cron Triggers (`cloudflare.config.ts`, `worker/index.ts`) call the `/api/cron/*` endpoints. The Docker build and `ops/` belong to the retired VPS. `DEPLOYMENT_READINESS.md` is a historical record apart from its launch gates.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
