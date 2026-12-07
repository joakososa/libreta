# Spec: Cards API (`CAPI`)

- Status: Proposed
- Implements: the server side of the cards spec (`docs/specs/cards.md`); ADR-0005 (Optimistic concurrency with an
  integer `version`), ADR-0006 (Soft delete and audit log), ADR-0007 (Idempotent creation with client-generated
  ids)
- Tests: `test/cards.test.ts`, recorded in `docs/tests/cards-api.md`
- Contract: `docs/api.md` · Schema: `docs/db-schema.md`

All requests carry a valid Access token (Access gate spec, `docs/specs/access.md`). A card is the object described
in `docs/api.md` (`Card`). Projects (`projectId`) are added by the projects API, not here.

The server keeps the rules that must hold whoever writes (the app, Claude through the connector, the import
script); what is only presentation (days in stage, sections, order of tabs) is computed by the app.

## Create and list

| Id | Requirement |
| --- | --- |
| CAPI-01 | `POST /api/cards { id?, text, note?, links?, state?, day?, time?, dueDate? }` creates a card and answers **201** with it: `text` and `note` trimmed (`note` defaults to `""`), `links` defaults to `[]`, `state` defaults to `inbox`, `version` 1, `createdAt` = `updatedAt` = `stateSince`, `position` null. Without `id`, the server generates a UUID. |
| CAPI-02 | A card can be created in `inbox`, `week`, `backlog` or `reference`, never directly `done` or `discarded`. `day` and `time` are only accepted with `state: "week"` (CARD-01: writing in Hoy creates a this-week card with today as its day). |
| CAPI-03 | **Links in the text** (CARD-02): every `http://` or `https://` link in `text` is removed from it and added to `links` (after the links sent), and extra spaces are collapsed. If nothing is left of the text, it becomes the first link's site name without `www.` (e.g. `youtube.com`). |
| CAPI-04 | Repeating a creation with the **same `id` and the same text** (as stored, after CAPI-03) answers **200** with the existing card and creates nothing (an offline retry, ADR-0007). |
| CAPI-05 | Creating with an `id` that already exists and a different text answers **409** `{ error, current }`. |
| CAPI-06 | `GET /api/cards` returns every card, in any state, oldest `createdAt` first. |

## Update

| Id | Requirement |
| --- | --- |
| CAPI-07 | `PATCH /api/cards/:id { version, …fields }` with the current `version` changes only the fields sent (`text`, `note`, `links`, `state`, `stateSince`, `day`, `time`, `dueDate`, `position`), increments `version`, refreshes `updatedAt` and answers **200** with the card. `null` clears `day`, `time`, `dueDate` and `position`. |
| CAPI-08 | A `PATCH` with a `version` that is not the current one answers **409** `{ error, current }` with the current card and changes nothing (CARD-17). |
| CAPI-09 | **Days in stage** (CARD-13): changing `state` sets `stateSince` to now; any other change keeps it. A `PATCH` may send `stateSince` explicitly (a past or present time), which wins: "Deshacer" uses it to put a card back exactly as it was (CARD-08). |
| CAPI-10 | A card that is not in `week` has no `day` and no `time`: moving a card out of `week` clears both (CARD-05, "Volver a la Pila"), and sending a `day` or `time` for a card that will not be in `week` answers **400**. |
| CAPI-11 | Changing the `day` clears the `time`, unless the same `PATCH` sends a `time` (CARD-22). |
| CAPI-12 | Changing `state` or `day` sets `position` to null, so the card goes to the end of its new section (CARD-21), unless the same `PATCH` sends a `position`. |
| CAPI-13 | A `PATCH` on an unknown card answers **404**. |
| CAPI-14 | **There is no delete** (ADR-0006; CARD-09): `DELETE /api/cards/:id` answers **404** like any unknown route, and discarding is `state: "discarded"`. |

## Validation

| Id | Requirement |
| --- | --- |
| CAPI-15 | Invalid input answers **400** `{ error }` and writes nothing: body not a JSON object; `id` not a UUID; `text` missing (on create), not a string, empty after trimming or longer than 500 characters; `note` not a string or longer than 5000; `links` not a list, more than 20, or an item without an `http(s)` `url` of up to 2000 characters or with a `title` that is not a string of up to 200; `state` not one of the six states; `day` or `dueDate` not a real date `YYYY-MM-DD`; `time` not `HH:MM` (00:00–23:59); `position` not an integer ≥ 0; `stateSince` not an ISO 8601 time or in the future. |
| CAPI-16 | A `PATCH` without an integer `version`, with nothing to change, or with a field that cannot be changed (e.g. `id`, `createdAt`, `version` only) answers **400**. |

## Audit

| Id | Requirement |
| --- | --- |
| CAPI-17 | Every successful write (create, update) adds exactly one row to `audit_log` with actor `pwa`, the operation (`create`, `update`), entity `cards`, the card id, and the whole card as JSON before (null on create) and after. |
| CAPI-18 | A write that is refused (validation error, stale version, taken id) or that changes nothing (a repeated creation) adds no audit row. |
| CAPI-19 | The write and its audit row are committed together: if the audit insert fails, the write is undone. |
