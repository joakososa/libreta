# libreta

Joaquin's notebook: ideas (Inbox), this week's tasks, the Pila, references and projects. It moved from a claude.ai
artifact to a Cloudflare Worker with a D1 database, an installable PWA, a private API behind Cloudflare Access, an
audit log and an MCP connector for Claude. Created from the `ping` template.

```
browser / Android PWA ──▶ Cloudflare Access (only Joaquin) ──▶ Worker "libreta" ──▶ D1 "libreta"
Claude (MCP connector) ──▶ Access Managed OAuth ──────────────▶   ├─ web/      static PWA (no Worker code runs)
                                                                  ├─ /api/*    JSON API, re-checks the Access JWT
                                                                  └─ /mcp      MCP connector, re-checks the same JWT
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

The same steps as `ping`, for the new names. Everything is done in the dashboard except the import (step 7).

1. **D1:** Storage & Databases → D1 → Create → name `libreta`. Its id goes in `wrangler.jsonc` (done in PR 11).
2. **Access application** (first, so the domain is protected from the moment it exists): Zero Trust → Access →
   Applications → Add → Self-hosted, domain `libreta.joakososa.dev`. Policy: Allow, include Emails = Joaquin's
   email. Session duration: 1 month. Copy the **Application Audience (AUD) tag**.
3. **Deploy on merge (Workers Builds):** Workers & Pages → Create → Import a repository → `joakososa/libreta`.
   - Build command `npm run check`; deploy command `npm run deploy` (applies the D1 migrations, then deploys);
     production branch `main`.
   - **Enable Preview builds: off** (leave the Preview command as it is; it is not used). For a new Worker the
     Preview command must run `npx wrangler preview`, which needs a `previews` block and creates public preview URLs
     that bypass Access. GitHub CI already tests every branch; only `main` is deployed.
   - **API token** (Advanced settings): **Create new token**, one per system, so revoking it never breaks `ping` or
     the site. Cloudflare creates it with the permissions the deploy needs, D1 Storage (edit) included, so the
     migrations apply. No Cloudflare token is stored in GitHub.
   - The first build creates the Worker. Until step 4 is done, `/api` answers 500 on purpose (fails closed).
4. **Worker secrets** (Workers & Pages → libreta → Settings → Variables and Secrets, type *Secret*):
   `POLICY_AUD` = the AUD tag, `ALLOWED_EMAIL` = Joaquin's email. Secrets are kept across deploys.
5. **Checklist after the first deploy:**
   - [ ] `https://libreta.joakososa.dev` asks for the Access login, then opens (empty).
   - [ ] Workers & Pages → libreta → Settings → Domains & Routes: **workers.dev and Preview URLs disabled**.
   - [ ] `curl -i https://libreta.joakososa.dev/api/cards` without logging in does not return cards.
6. **MCP connector for Claude** (ADR-0013, MCP connector authenticated by Access Managed OAuth):
   - Zero Trust → Access controls → Applications → `libreta` → Edit → **Advanced settings** → turn on **Managed
     OAuth** (beta). Allowed redirect URIs: `https://claude.ai/api/mcp/auth_callback` and
     `https://claude.com/api/mcp/auth_callback`. Access token lifetime 15 minutes; grant session duration 30 days.
     Localhost and loopback clients off. **Save** (the button is at the bottom of the page).
   - In Claude (web): Settings → Connectors → Add custom connector → `https://libreta.joakososa.dev/mcp` → Connect →
     Access login. Then run the hand checks at the end of `docs/specs/mcp.md`.
7. **Import from the artifact** (`docs/migrations/0001-libreta-artifact.md`), from Joaquin's PC, in a clone of this
   repo (Node 22 or later). The export, the project list and the SQL are real data: they stay in the private context
   repo, never here.
   ```sh
   npm ci
   npx wrangler login
   npm run import:artifact -- <export.json> <projects.md> <out.sql>
   npx wrangler d1 execute libreta --remote --file=<out.sql>
   npx wrangler d1 execute libreta --remote --command "SELECT state, COUNT(*) AS cards FROM cards GROUP BY state ORDER BY state"
   ```
   - [ ] The counts match the ones the script printed.
   - [ ] 10 cards opened in the PWA match the artifact (text, links, state, day, project).
   - [ ] Install on Android (Chrome menu → Install app) and write a card; it shows in `audit_log`.
8. **A week side by side:** the PWA is the main one; the artifact stays for comparison. At the end, run step 7 again
   with a new export if cards were added to the artifact (only new cards are added, MIG-07). Then, with Joaquin's
   approval, freeze the artifact.
