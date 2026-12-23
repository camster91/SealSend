# AI assistants (MCP)

SealSend is a remote [Model Context Protocol](https://modelcontextprotocol.io) server, so a host can run the whole app from Claude, ChatGPT or any MCP client.

- **Server URL:** `https://sealsend.app/api/mcp` (Streamable HTTP, stateless, JSON responses)
- **Directory URL:** `https://sealsend.app/mcp`, the address listed in Claude's and ChatGPT's app directories. Same sign-in, but without the tools marked `unlisted` in `src/lib/mcp/tools.ts` (payments, image generation, API keys, webhooks, account deletion), which their rules bar.
- **Sign-in:** OAuth 2.1 with dynamic client registration and PKCE. No API keys.
- **Host page:** Settings → AI assistants (`/settings/ai`) shows the URL and lets the host disconnect apps.

## How it works

| Piece | File |
| --- | --- |
| MCP endpoint (`initialize`, `ping`, `tools/list`, `tools/call`) | `src/app/api/mcp/route.ts`, `src/app/mcp/route.ts`, `src/lib/mcp/endpoint.ts`, `src/lib/mcp/server.ts` |
| Tool list (one entry per host API route) | `src/lib/mcp/tools.ts` |
| OAuth storage and checks | `src/lib/mcp/oauth.ts` |
| Discovery: `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server` | rewrites in `next.config.ts` → `src/app/api/oauth/resource-metadata`, `src/app/api/oauth/metadata` |
| Client registration (RFC 7591) | `src/app/api/oauth/register/route.ts` |
| Consent page ("Connect Claude?") | `src/app/(auth)/oauth/authorize/page.tsx`, `src/components/auth/ConnectAssistantForm.tsx`, `src/app/api/oauth/authorize/route.ts` |
| Tokens (authorization_code + refresh_token) | `src/app/api/oauth/token/route.ts` |
| Connected apps list / disconnect | `src/app/api/oauth/connections/*`, `src/components/settings/AiAssistantSettings.tsx` |
| Tables | `oauth_clients`, `oauth_codes`, `oauth_grants` (`src/lib/db/migrations/2026-12-15-mcp-oauth.sql`) |

A tool call runs the matching API route handler inside `withMobileContext()` as the token's host, the same server-side identity the native app gateway uses. So every tool keeps the route's permission checks (`requireApiHost`, `requireEventPermission`, workspace roles), Zod validation, rate limits, entitlements, audit logs, webhooks and the `COMMUNICATIONS_TEST_ONLY` / `PAYMENTS_TEST_ONLY` switches. Cookies are never read on `/api/mcp`.

Tool input schemas are generated from the same Zod rules the routes use (`src/lib/validations.ts`, `src/lib/api-schemas.ts`, feature libs). Object bodies are merged into the tool arguments with the path parameters; arrays and unions go under `body`.

## Security notes

- Public clients only (`token_endpoint_auth_method: none`), PKCE S256 required, redirect URIs must be https (or http on localhost) and match the registration exactly.
- Codes (10 minutes, single use), access tokens (1 hour) and refresh tokens (90 days, rotated on every use) are random and stored as SHA-256 hashes.
- The consent POST is same-origin (CSRF-checked by `src/proxy.ts`) and returns the redirect address for the page to follow, because the CSP's `form-action 'self'` blocks cross-origin form redirects.
- `/api/mcp`, `/api/oauth/token` and `/api/oauth/register` are exempt from the Origin check: they are called server-to-server and never use cookies.
- Disconnecting on Settings → AI assistants deletes the grant, so its tokens stop working at once. Expired codes and grants are removed by the daily `delete-accounts` cron.

## Adding a feature

Add the API route as usual, then add one entry to `MCP_TOOLS` in `src/lib/mcp/tools.ts`. Set `readOnly`, `destructive` (also for messages, which can't be taken back) and `outside` (reaches people or pages outside SealSend) truthfully: directory reviewers check them. `tests/mcp.test.ts` fails if a host route has no tool (routes that aren't host features, like guest pages, cron and webhooks, are listed in its `NOT_TOOLS`).

## Directory reviewers

Settings → App directories (platform owner only) makes a sample host with a password and made-up events. It works for 90 days, has every feature, and its guests' `.invalid` addresses are never really emailed. The page also saves the code OpenAI asks for, served at `/.well-known/openai-apps-challenge`.

## Deploying

Run `src/lib/db/migrations/2026-12-15-mcp-oauth.sql` on D1 before merging.

## Trying it locally

`npx @modelcontextprotocol/inspector`, then connect to `http://localhost:3000/api/mcp` with OAuth.
