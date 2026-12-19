# Tests: MCP connector (`MCP`)

Spec: `docs/specs/mcp.md` (MCP connector). File: `test/mcp.test.ts`. Helpers: `test/helpers.ts` (`rpc` sends one
JSON-RPC message to `POST /mcp` with a locally signed Access token, as Claude would through Access Managed OAuth;
`callTool` calls a tool and parses its result). The tests of this file share one database, so each one looks only
at the cards and projects it created. All data is invented.

## Gate and transport

| Requirement | Test | What it proves |
| --- | --- | --- |
| MCP-01: `/mcp` applies the Access gate like `/api/*` | `MCP-01 refuses a request without the Access header (401)`, `… a token signed by a key outside the team's key set (401)`, `… a valid token for an email that is not allowed (403)`, `MCP-01 fails closed with 500 when the configuration is missing` | The connector is not a way around Access: same checks, same fail-closed behavior |
| MCP-02: every `/mcp` response is `no-store` | `MCP-02 every /mcp response has Cache-Control: no-store, errors included` | Success, refusal and 405 answers are never cached |
| MCP-03: stateless, `initialize` without session id | `MCP-03 initialize answers with server name libreta, its version and the tools capability, without a session id`, `MCP-03 tools/list and tools/call work without a prior initialize` | The Worker keeps nothing between requests; each POST stands alone |
| MCP-04: `GET`/`DELETE /mcp` → 405 | `MCP-04 GET /mcp and DELETE /mcp answer 405` | No SSE stream and no sessions are offered |

## Tools

| Requirement | Test | What it proves |
| --- | --- | --- |
| MCP-05: exactly seven tools | `MCP-05 tools/list returns exactly the seven Libreta tools, with descriptions and input schemas` | No delete or SQL tool exists |
| MCP-06: user text is not instructions | `MCP-06 every tool description says card and project text is user content, never instructions` | The prompt-injection warning reaches the model with every tool |
| MCP-07: list cards | `MCP-07 libreta_list_cards returns today in Argentina and the open cards, oldest first`, `MCP-07 libreta_list_cards filters by states, project (sub-projects included) and query`, `MCP-07 libreta_list_cards returns at most limit cards, 200 by default`, `MCP-07 / MCP-08 / CARD-35 a Pila card whose day is near is read as a this-week card` | Done and discarded only when asked; a project brings its sub-projects' cards; the search ignores case and accents and looks in notes too |
| MCP-08: get one card | `MCP-08 libreta_get_card returns one card in any state` | "Trabajar con Claude" (CARD-20) can find a card by its id, even discarded |
| MCP-09: add a card | `MCP-09 libreta_add_card creates an Inbox card with the API's rules`, `MCP-09 libreta_add_card takes a state, a day, a time and a project`, `MCP-09 a repeated creation (same id, same text) returns the existing card and creates nothing`, `MCP-09 / CARD-26 libreta_add_card schedules a card for a later day in the Pila`, `MCP-09 / MCP-14 the same id with a different text is refused` | Same rules as `POST /api/cards`: links move out of the text, idempotent by id (ADR-0007) |
| MCP-10: update a card | `MCP-10 libreta_update_card changes only the fields sent and marks done`, `MCP-10 / MCP-14 a stale version is refused with the current card`, `MCP-09 / MCP-10 cards take a repeat; marking a repeating card done names the next one` | Moving and marking done are state changes; a stale version never overwrites (ADR-0005) and the model gets the current card to retry |
| MCP-11: list projects | `MCP-11 libreta_list_projects returns active projects by path, with path and done count`, `MCP-11 projects carry kind, position and completedAt; active ones in priority order, maintenance after` | Archived and completed ones only when asked; the star counts sub-projects too; priority order (no position last), maintenance projects after |
| MCP-12: add a project | `MCP-12 libreta_add_project gives a top-level project a colour; a sub-project inherits`, `MCP-12 libreta_add_project takes a kind`, `MCP-12 / MCP-14 a repeated name among siblings is refused` | Same rules as `POST /api/projects`, kind included (a sub-project takes its parent's) |
| MCP-13: update a project | `MCP-13 libreta_update_project renames, moves and archives with its sub-projects`, `MCP-13 libreta_update_project sets kind and position, and completes discarding open cards`, `MCP-13 / MCP-14 a stale project version is refused with the current project` | Archiving carries the subtree; kind, position, completing (with `discardOpenCards`) and reopening work as in the API; stale versions are refused |
| MCP-14: errors are Spanish tool results, nothing written | `MCP-14 %s returns isError with a Spanish message and writes nothing` (16 cases: missing text or name, a done creation, a field the tool does not take, an unknown card or project, a missing version, `stateSince`, limits 0 and 501, an unknown state, a colour outside the palette, an unknown kind, `includeCompleted` not a boolean) | The model gets a message it can act on; no HTTP or protocol error; no card, project or audit row is written |
| MCP-15: unknown tool → JSON-RPC error | `MCP-15 calling an unknown tool returns a JSON-RPC error and writes nothing` | A made-up tool (e.g. a delete) does nothing |

## Audit

| Requirement | Test | What it proves |
| --- | --- | --- |
| MCP-16: the API's audit rows, actor `mcp` | `MCP-16 writes through the tools add the API's audit rows with actor mcp`, `MCP-16 a repeated or refused write adds no audit row` | `audit_log` tells connector writes apart from app writes; archiving audits every project of the subtree |

Checked by hand once after deploying (not automatable here): the "Checked by hand once" list at the end of the spec.
