# ping

Stage-1 proof system of Joaquin's personal systems, and the **template** every other system (Libreta, Mesa,
Finanzas…) is created from.

It proves the whole chain with throwaway data: a Cloudflare Worker with a D1 database, an installable PWA, a
private API behind Cloudflare Access, an audit log, deploy on merge, and (next PR) an MCP connector for Claude.

```
browser / Android PWA ──▶ Cloudflare Access (only Joaquin) ──▶ Worker "ping" ──▶ D1 "ping"
                                                                 ├─ web/      static PWA (no Worker code runs)
                                                                 ├─ /api/*    JSON API, re-checks the Access JWT
                                                                 └─ /mcp      MCP connector (next PR)
```

## Layout

| Path | What |
| --- | --- |
| `src/core/` | **Template code**, copied as-is into every system: Access JWT verification, audit log |
| `src/cards.ts`, `src/projects.ts` | Data access for this system (shared by the API and the MCP tools) |
| `src/mcp.ts` | MCP connector: stateless `POST /mcp`, tools for cards and projects (`docs/specs/mcp.md`, ADR-0013) |
| `src/app.ts` | Hono app: `/api/*` and `/mcp` routes, `no-store`, Access middleware, static fallback |
| `src/index.ts` | Worker entry |
| `web/` | PWA: `index.html`, `app.js`, `styles.css`, `manifest.webmanifest`, `sw.js`, `icons/` |
| `migrations/` | D1 migrations (applied on every deploy) |
| `test/` | Vitest tests that run inside the Workers runtime with a real local D1 |

## Docs
Working rules, ADR index and plan: [CLAUDE.md](CLAUDE.md). API contract: [docs/openapi.yaml](docs/openapi.yaml). Schema:
[docs/db-schema.md](docs/db-schema.md). Specs: [docs/specs/](docs/specs/).

## Development

```sh
npm ci
npm run check        # typecheck + tests
npm run types        # after changing wrangler.jsonc
```

`npm run dev` serves the PWA, but every `/api` call answers `500` locally because Access is not configured there.
That is on purpose (fail closed). The tests cover the API with locally signed tokens.

## Setup (once, in Joaquin's personal Cloudflare account)

1. **D1:** database `ping` (done; its id is in `wrangler.jsonc`).
2. **Team domain:** `joakososa.cloudflareaccess.com` (done; in `wrangler.jsonc` as `vars.TEAM_DOMAIN`).
3. **Access application** (first, so the domain is protected from the moment it exists): Zero Trust → Access →
   Applications → Add → Self-hosted, domain `ping.joakososa.dev`. Policy: Allow, include Emails = Joaquin's email.
   Session duration: 1 month. Copy the **Application Audience (AUD) tag**.
4. **Deploy on merge (Workers Builds):** Workers & Pages → Create → Import a repository → `joakososa/ping`.
   - Build command `npm run check`; deploy command `npm run deploy` (applies the D1 migrations, then deploys);
     production branch `main`.
   - **Non-production branch deploy command: `npx wrangler versions upload`.** Branch builds only upload a version
     (no traffic, no URL because `preview_urls` is off) and never touch the database. Do not use
     `npx wrangler preview`: it needs a `previews` block and would create public preview URLs.
   - Leave "Protect with Cloudflare Access" for previews off: workers.dev and preview URLs are disabled, so there
     is nothing for it to protect. The custom domain is protected by the application of step 3.
   - No Cloudflare token is stored in GitHub. If the deploy cannot apply migrations, give the build's API token
     D1 edit permission (Settings → Build).
   - The first build creates the Worker. Until step 5 is done, `/api` answers 500 on purpose (fails closed).
5. **Worker secrets** (Workers & Pages → ping → Settings → Variables and Secrets, type *Secret*; the Worker exists
   after step 4): `POLICY_AUD` = the AUD tag, `ALLOWED_EMAIL` = Joaquin's email. Secrets are kept across deploys.
6. **Checklist after the first deploy:**
   - [ ] `https://ping.joakososa.dev` asks for the Access login, then opens.
   - [ ] Workers & Pages → ping → Settings → Domains & Routes: **workers.dev and Preview URLs disabled**.
   - [ ] `curl -i https://ping.joakososa.dev/api/cards` without logging in does not return cards.
   - [ ] Install on Android (Chrome menu → Add to home screen / Install app) and add a note.
   - [ ] A row appears in `audit_log` for every write (D1 console: `SELECT * FROM audit_log ORDER BY id DESC`).
7. **MCP connector for Claude** (ADR-0013, MCP connector authenticated by Access Managed OAuth):
   - Zero Trust → Access controls → Applications → `ping` → Edit → **Advanced settings** → turn on **Managed OAuth**
     (beta). Allowed redirect URIs: `https://claude.ai/api/mcp/auth_callback` and
     `https://claude.com/api/mcp/auth_callback`. Access token lifetime 15 minutes; grant session duration 30 days.
     Localhost and loopback clients off. **Save** (the button is at the bottom of the page).
   - If the zone has Bot Fight Mode, "Block AI bots" or WAF rules, make sure they do not block `ping.joakososa.dev/mcp`.
   - In Claude (web): Settings → Connectors → Add custom connector → `https://ping.joakososa.dev/mcp` → Connect →
     Access login. Then run the hand checks at the end of `docs/specs/mcp.md`.

## Creating a new system from this template
1. GitHub → *Use this template* → new private repo (e.g. `libreta`).
2. Rename `ping` in `wrangler.jsonc`, `package.json`, `web/manifest.webmanifest`, `web/index.html`, the service
   worker cache name, and the route.
3. Keep `src/core/` and ADRs 0001–0009 (continue the numbering); replace `src/notes.ts`, the routes in `src/app.ts`,
   the migrations, the specs and the PWA.
4. Repeat "Setup" for the new database, Access application and Worker.
