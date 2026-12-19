# CLAUDE.md — libreta

Joaquin's notebook (ideas, this week's tasks, the Pila, projects) moved from a claude.ai artifact to a Cloudflare
Worker with a D1 database, a private API behind Cloudflare Access, an installable PWA, an audit log and an MCP
connector for Claude. Created from the `ping` template (ADR-0002), whose ADRs 0001–0013 it inherits.
**Real personal data lives only in D1, never in this public repo**: tests and examples use invented data.

Cross-system plan and context: Joaquin's context folder `2026 - Migraciones` (`AGENTS.md`,
`docs/plan/02-libreta.md`).

## 1. How we work (non-negotiable)

**Git and PRs**
- **Never push to `main`. Never.** Every change goes on a branch and reaches `main` only through a PR that
  Joaquin reviews and merges. Merging to `main` deploys (Workers Builds).
- **Small, reviewable PRs:** one concern per PR. If a change grows past what can be reviewed in one sitting, split
  it (stacked PRs are fine: each PR says which one it builds on).
- **Green before the PR:** CI runs on every push to any branch. Claude pushes the branch, waits until CI is green,
  and only then opens the PR, so Joaquin is only notified of PRs that already pass. No draft PRs.

**Specs → tests → code**
1. The behavior is agreed in the chat with Joaquin.
2. Claude writes or updates the **spec** in `docs/specs/` (numbered requirements, e.g. `NOTE-07`: an update with a
   stale version is refused with 409). Joaquin approves.
3. Claude writes the **tests first**, one or more per requirement, with the requirement id in the test name (or,
   for what only the API contract says, the OpenAPI `operationId`; ADR-0014).
   They must fail for the right reason.
4. Then the code, until the tests pass. `npm run check` must pass before opening the PR.
5. Claude records the tests in `docs/tests/<spec>.md`: for each requirement, the tests that cover it (file, test
   name, what it proves). The PR's "Tests" table is taken from there, so the spec → test trace stays versioned.
Commits in a PR follow that order (tests commit, then implementation commit) when practical.

**Mentioning ADRs and specs**
- The first time an ADR or a spec requirement is mentioned in a text (a doc, a PR description, a message to
  Joaquin), write its title or content too: "ADR-0005 (Optimistic concurrency with an integer `version`)",
  "ACC-09 (every `/api` response has `Cache-Control: no-store`)". Later mentions in the same text can use the id.

**Decisions (ADRs)**
- Every important decision is an ADR in `docs/decisions/NNNN-title.md`, written by Claude from what was agreed in
  the chat. Status starts as **Proposed**; Joaquin approves it → **Accepted (date)**.
- **An accepted ADR is never edited**, except to add one line at the top: `Superseded by ADR-NNNN` (or
  `Amended by…`). Changing a decision = a new ADR.
- Every ADR is listed in the index below (§3) with a one-line summary of what it decides.

**PR description** (in Spanish, since it is for Joaquin):
```
## Qué agrega
<the functionality, in a few lines; link the spec / ADRs it implements>

## Tests
| Archivo | Test | Qué prueba |
| --- | --- | --- |
| test/x.test.ts | NOTE-07 refuses a stale version… | <what it proves, in plain words> |

## En qué enfocarse
<where review attention matters most: risky logic, security, decisions taken while coding>

## Fuera de alcance
<what is deliberately left for the next PR>
```

**Other rules**
- Talk to Joaquin in Spanish (rioplatense). Code, comments and `docs/` in English.
- Never put secrets or personal data in this repo (it is public). Emails and AUD tags are Worker secrets.
- **Repo visibility** (decided 2026-11-26): `ping` and `libreta` are public; `mesa`, `finanzas` and `respaldos`
  are private. Test data is always invented, never copied from real data. Public repos have GitHub secret
  scanning and push protection on. Every repo, public or private, runs the gitleaks history scan in CI
  (ADR-0012). **Before making a private repo public, review its whole git history** for
  secrets and personal data: anything ever committed stays in the history, and a public → private switch does not
  undo copies already made.
- Keep `src/core/` generic: it is copied into every system.
- No delete endpoints or tools (soft delete only). No tool that runs free-form SQL.
- `workers_dev` and `preview_urls` stay `false`.
- After changing `wrangler.jsonc`: `npm run types`.

## 2. Docs map

| Path | What |
| --- | --- |
| `docs/specs/` | Behavior specs with numbered requirements, including the rules the server keeps; tests are derived from them |
| `docs/tests/` | One file per spec: which tests cover each requirement and what they prove |
| `docs/decisions/` | ADRs (see index below) |
| `docs/openapi.yaml` | API contract (OpenAPI 3.1, ADR-0014); every test call is checked against it |
| `docs/db-schema.md` | Database schema and its rules |
| `docs/migrations/` | One-time data migrations into this system: field mapping and numbered rules (`MIG-*`) the import tests follow |
| `README.md` | Overview, development commands, one-time setup in Cloudflare |

## 3. ADR index

| ADR | Status | Decides |
| --- | --- | --- |
| [0001](docs/decisions/0001-record-decisions-as-adrs.md) | Accepted (2026-11-26) | Decisions are recorded as ADRs; accepted ADRs are immutable except for supersede notes |
| [0002](docs/decisions/0002-one-repo-per-system-ping-as-template.md) | Accepted (2026-11-26) | One repo per system; `ping` is the template; `src/core/` is copied, not shared as a package |
| [0003](docs/decisions/0003-stack.md) | Accepted (2026-11-26) | Cloudflare Workers + D1, TypeScript, Hono, Vitest in the Workers runtime; plain HTML/JS PWA |
| [0004](docs/decisions/0004-access-gate-and-jwt-recheck.md) | Accepted (2026-11-26) | Cloudflare Access gates every system; the Worker re-verifies the JWT, checks one allowed email and fails closed |
| [0005](docs/decisions/0005-optimistic-concurrency-with-version.md) | Accepted (2026-11-26) | Writes carry the integer `version` they read; stale writes get 409, never overwrite |
| [0006](docs/decisions/0006-soft-delete-and-audit-log.md) | Accepted (2026-11-26) | No hard deletes; every write is audited in `audit_log` in the same transaction |
| [0007](docs/decisions/0007-idempotent-create-with-client-ids.md) | Accepted (2026-11-26) | Clients generate UUIDs, so offline retries never duplicate |
| [0008](docs/decisions/0008-deploy-with-workers-builds.md) | Accepted (2026-11-26) | Deploy on merge with Workers Builds; no Cloudflare token in GitHub; workers.dev and previews off |
| [0009](docs/decisions/0009-pwa-refresh-on-focus.md) | Accepted (2026-11-26) | PWA refreshes on open/focus (not live); cached shell; offline queue for creations |
| [0010](docs/decisions/0010-english-names.md) | Accepted (2026-11-26) | Code, API, database and docs in English; only the UI text is in Spanish |
| [0011](docs/decisions/0011-browser-tests-with-playwright.md) | Accepted (2026-11-29) | PWA requirements tested with Playwright in CI against a test-only Worker that plays Access |
| [0012](docs/decisions/0012-secret-scan-with-gitleaks.md) | Accepted (2026-11-29) | Every repo from the template scans its whole git history with a pinned gitleaks on every push |
| [0013](docs/decisions/0013-mcp-connector-with-access-managed-oauth.md) | Accepted (2026-11-29) | MCP connector at stateless `POST /mcp`, authenticated by Access Managed OAuth on the same Access app; the Worker re-checks the same JWT |
| [0014](docs/decisions/0014-api-contract-in-openapi.md) | Accepted (2026-12-07) | The API contract is `docs/openapi.yaml`, checked on every test call; behaviour rules a schema cannot say are requirements in the feature specs; no separate API spec |
| [0015](docs/decisions/0015-scheduled-cards-enter-the-week-when-read.md) | Accepted (2026-12-18) | Pila cards whose day is within 7 days are returned as this-week cards by one server function on every read; no cron job |
| [0016](docs/decisions/0016-recurring-cards-spawn-next-when-done.md) | Accepted (2026-12-18) | A repeating card gets its next occurrence, created by the server, when it is marked done (or skipped); Deshacer discards it |

## 4. Plan

| # | PR | Status |
| --- | --- | --- |
| 1 | `docs`: specs for cards (`CARD-*`), views (`VIEW-*`), projects (`PRJ-*`) and capture (`CAP-*`); this plan | Done (2026-12-07, #1) |
| 2 | Cards API: OpenAPI contract (ADR-0014), server rules `CARD-25` to `CARD-32`, migration, API, audit | Done (2026-12-07, #2) |
| 3 | Projects API: contract, server rules `PRJ-16` to `PRJ-24`, migration, API, `projectId` on cards | Done (2026-12-07, #3) |
| 4 | PWA: tabs, cards and editor (`VIEW-*`, `CARD-*` UI) | Done (2026-12-07, #4) |
| 5 | PWA: Proyectos tab, project page, counters, star (`PRJ-*` UI) | Done (2026-12-07, #5) |
| 6 | Capture: install, Android share target, offline queue for cards and projects (`CAP-*`) | Done (2026-12-07, #6) |
| 7 | MCP connector tools for cards and projects (spec + code) | Done (2026-12-07, #7) |
| 8 | Remove the template's notes API, spec, tests and table (nothing uses them after 4 and 7) | Done (2026-12-07, #8) |
| 9 | Migration contract for the import from the artifact (`docs/migrations/0001-libreta-artifact.md`) | Done (2026-12-08, #9) |
| 10 | Import script + tests (`MIG-*`); inputs and output kept in the private context repo | Done (2026-12-08, #10) |
| 11 | Rename to libreta (Worker, domain, D1) + README setup and import steps; then Joaquin runs the setup, the import and a week side by side | Done (2026-12-08, #11). Setup and import run by Joaquin (2026-12-08): 184 cards, 19 projects. Side by side until ~2026-12-15, then the artifact is frozen with his OK |
| 14 | `docs`: new features of 2026-12-18 (specs `CARD-33`–`44`, `PRJ-25`–`40`, `REP-*`, changed rows marked; ADR-0015, ADR-0016) | Done (2026-12-18, #14) |
| 15 | PWA card shortcuts: "Descartar" in the week (CARD-05), Ctrl+Enter (CARD-15), task from a project page (PRJ-26), quick project sheet (PRJ-27) | Done (2026-12-18, #15) |
| 16 | PWA Proyectos tab: colour circles (PRJ-25), project count (PRJ-35), project search (PRJ-33), Pila filter (PRJ-34) | Done (2026-12-18, #16) |
| 17 | Projects server: `kind`, `position`, `completedAt` (PRJ-36 to PRJ-40): migration, contract, API, MCP, audit | Done (2026-12-19, #17) |
| 18 | PWA projects: priority (PRJ-28), maintenance (PRJ-29), complete and celebrate (PRJ-30, PRJ-32), en curso (PRJ-31); then the 6 "Mantenimiento …" projects are renamed and set to maintenance through the connector, with Joaquin's OK | Done (2026-12-19, #18). The 6 projects renamed and set to maintenance through the connector (2026-12-19) |
| 19 | Scheduled dates: day rule (CARD-26), "Otra fecha…" (CARD-33, CARD-34, CARD-36), read-time rule (CARD-35, ADR-0015), Pila "Programadas" (VIEW-09) | Done (2026-12-19, #19) |
| 20 | Repeating cards, server (CARD-39, CARD-42 to CARD-44, ADR-0016): migration, contract, API, MCP, audit | Done (2026-12-19, #20) |
| 21 | Repeating cards, PWA: "Repetir" in the editor (CARD-37), chip (CARD-38), done toast (CARD-39), "Saltear esta" / "Terminar repetición" (CARD-40), Deshacer (CARD-41) | Done (2026-12-19, #21) |
| 22 | Weekly report tab (`REP-*`, VIEW-01, VIEW-18) | Done (2026-12-19, #22) |
| 23 | Fixes after using it: no vertical scroll bar on the tabs (VIEW-01), the tasks behind each number in the report (REP-08) | In review |

Plan numbers are the GitHub PR numbers. If a row needs two PRs, split it here before opening them.

## 5. Commands

```sh
npm ci
npm run check     # typecheck + tests (required before every PR)
npm run test:e2e  # browser tests of the PWA (Playwright; PW_CHROME_PATH=<chrome> to use an installed Chrome)
npm run types     # regenerate worker-configuration.d.ts after changing wrangler.jsonc
npm run dev       # local server; /api answers 500 locally on purpose (Access not configured)
npm run import:artifact -- <export.json> <projects.md> <out.sql>   # one-time import SQL (docs/migrations/0001)
```
