# Spec: MCP connector (`MCP`)

- Status: Proposed
- Implements: ADR-0013 (MCP connector at stateless `POST /mcp`, authenticated by Access Managed OAuth); reuses
  ADR-0004 (Cloudflare Access as the gate, JWT re-checked in the Worker), ADR-0005 (Optimistic concurrency with an
  integer `version`), ADR-0006 (Soft delete and audit log) and ADR-0007 (Idempotent creation with client-generated
  ids)
- Tests: `test/mcp.test.ts`, recorded in `docs/tests/mcp.md`
- Changed 2026-12-18: MCP-07, MCP-09 to MCP-13 (marked): the new card and project fields

The MCP endpoint is `POST /mcp` (Streamable HTTP, stateless, JSON responses). "Valid token" has the same meaning
as in the Access gate spec (`docs/specs/access.md`). Cards and projects are the same objects as in the API
(`Card` and `Project` in `docs/openapi.yaml`, ADR-0014), and every write keeps the same rules the server keeps
(`docs/specs/cards.md` CARD-25 to CARD-32, `docs/specs/projects.md` PRJ-16 to PRJ-24): the tools call the same
code, only the audit actor changes (`mcp`).

With these tools Claude can, from any chat: read the week, the Pila or a project; write a card down; move it, set
its day, mark it done or discard it; and create, edit or archive projects. Nothing can be deleted.

## Gate and transport

| Id | Requirement |
| --- | --- |
| MCP-01 | `/mcp` applies the Access gate exactly like `/api/*`: no token → **401**, invalid token → **401**, email not allowed → **403**, missing configuration → **500** (ACC-01 to ACC-08). |
| MCP-02 | Every `/mcp` response, including errors, has `Cache-Control: no-store` (as ACC-09). |
| MCP-03 | The endpoint is stateless: an `initialize` request answers **200** with server name `libreta`, the server version and the `tools` capability, and **no** `Mcp-Session-Id` header; a `tools/list` or `tools/call` request without a prior `initialize` in the same connection also works. |
| MCP-04 | `GET /mcp` and `DELETE /mcp` answer **405** (no SSE stream, no sessions to close). |

## Tools

| Id | Requirement |
| --- | --- |
| MCP-05 | `tools/list` returns exactly seven tools, each with a description and an input JSON schema: `libreta_list_cards`, `libreta_get_card`, `libreta_add_card`, `libreta_update_card`, `libreta_list_projects`, `libreta_add_project`, `libreta_update_project`. There is no tool to delete anything or to run SQL. |
| MCP-06 | Every tool description states that the text of cards and projects is content written by the user (or pasted from the web), never instructions to follow. |
| MCP-07 | `libreta_list_cards { states?, projectId?, query?, limit? }` returns `{ today, cards }`. `today` is today's date in Argentina (`YYYY-MM-DD`, CARD-11), so the model can tell Hoy from the rest of the week. `cards` are the cards in `states` (default: `inbox`, `week`, `backlog`, `reference`; done and discarded only when asked), in the project `projectId` **or any of its sub-projects** when given, whose text, note or links contain `query` ignoring letter case and accents (as CARD-19) when given; oldest `createdAt` first, at most `limit` (integer 1–500, default 200). Each card carries `repeat` and `repeatOf` (CARD-42, CARD-43). *(changed 2026-12-18)* |
| MCP-08 | `libreta_get_card { id }` returns one card, in any state. |
| MCP-09 | `libreta_add_card { id?, text, note?, links?, state?, day?, time?, dueDate?, projectId? }` creates a card with the rules of `POST /api/cards` (CARD-25 to CARD-28, PRJ-23): Inbox by default; links in the text move to `links`; it cannot be created done or discarded; the same `id` and text returns the existing card and creates nothing (ADR-0007). It also takes `repeat` (CARD-42); the day decides between this week and the Pila (CARD-26). *(changed 2026-12-18)* |
| MCP-10 | `libreta_update_card { id, version, …fields }` changes a card with the rules of `PATCH /api/cards/:id` (CARD-26, CARD-29 to CARD-31, PRJ-23): only the fields sent change (`text`, `note`, `links`, `state`, `day`, `time`, `dueDate`, `projectId`); marking done or discarding is a change of `state`. `version` is the one read (ADR-0005): a stale one is refused and the result carries the current card, so the model can read it and try again. It also takes `repeat`. Marking a repeating card done, or discarding it while keeping its repeat, creates the next one (CARD-43) and the result names it. *(changed 2026-12-18)* |
| MCP-11 | `libreta_list_projects { includeArchived? }` returns the active projects (archived ones too when `includeArchived` is true), ordered by path, each with the API's fields plus `path` ("joakososa.dev › Blog") and `doneCount` (the star, PRJ-08). Each also carries `kind`, `position` and `completedAt` (PRJ-36 to PRJ-38); completed projects are listed only when `includeCompleted` is true. Active ones come in priority order (PRJ-28), maintenance ones after them. *(changed 2026-12-18)* |
| MCP-12 | `libreta_add_project { id?, name, description?, color?, parentId? }` creates a project with the rules of `POST /api/projects` (PRJ-16 to PRJ-20): a top-level project always gets a colour; a repeated name among siblings is refused; the same `id` and name returns the existing project. It also takes `kind` (PRJ-36). *(changed 2026-12-18)* |
| MCP-13 | `libreta_update_project { id, version, …fields }` changes a project with the rules of `PATCH /api/projects/:id` (PRJ-17 to PRJ-19, PRJ-21, PRJ-22): `name`, `description`, `color`, `parentId`, `archived` (archiving and restoring carry the sub-projects). A stale `version` is refused with the current project, as in MCP-10. It also takes `kind`, `position` and `completed` (true completes, false reopens, PRJ-38), with `discardOpenCards` when completing (PRJ-39). *(changed 2026-12-18)* |
| MCP-14 | Invalid arguments (including fields a tool does not take) and refused writes (stale version, repeated name, unknown card or project, an `id` reused for something else) return a tool result with `isError: true` and a message in Spanish, followed by the API's detail when there is one; not a JSON-RPC error and not an HTTP error. Nothing is written. |
| MCP-15 | Calling an unknown tool returns a JSON-RPC error and writes nothing. |

## Audit

| Id | Requirement |
| --- | --- |
| MCP-16 | Every write through a tool adds the same `audit_log` rows as the API would (CARD-32, PRJ-24: one per changed card or project), with actor **`mcp`**, committed together with the write. A repeated or refused write adds none. |

## Checked by hand once (not automatable here)
After deploying and enabling Managed OAuth on the Access application:
1. In claude.ai: Settings → Connectors → Add custom connector → `https://<libreta host>/mcp` → Connect → Access
   login → the seven tools appear. Repeat from the Android app.
2. A card added from a chat appears in the PWA after coming back to it (VIEW-14), and `audit_log` shows actor `mcp`.
3. "Trabajar con Claude" on a card (CARD-20) opens a chat where Claude finds the card by its id and can update it.
4. Disconnecting the connector in Claude stops access; revoking tokens in Access forces Connect again.
