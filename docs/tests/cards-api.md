# Tests: Cards API (`CAPI`)

Spec: `docs/specs/cards-api.md` (Cards API). File: `test/cards.test.ts`. Each test runs against a real local D1
with the migrations applied (`test/setup.ts`). All data is invented.

## Create and list

| Requirement | Test | What it proves |
| --- | --- | --- |
| CAPI-01: create → 201 with defaults, trimmed text, version 1; server UUID when no id | `CAPI-01 creates a card with defaults, trimmed text and version 1 (201)`, `CAPI-01 generates a UUID when no id is sent and keeps the optional fields` | A new card starts in the Inbox with its days in stage counted from now; optional fields are kept |
| CAPI-02: created only in inbox/week/backlog/reference; day and time only for week | `CAPI-02 creates a this-week card with a day and a time`, `CAPI-02 refuses to create %s (400)` (4 cases: done, discarded, day without week, time without week) | Writing in Hoy works; a card cannot be born done or with a day outside the week |
| CAPI-03: links in the text move to links | `CAPI-03 moves links out of the text into links, after the links sent`, `CAPI-03 a text that is only a link becomes the site's name without www` | Pasting a link gives a clean card, whoever creates it |
| CAPI-04: same id + same text → 200, no duplicate | `CAPI-04 a repeated creation (same id, same text) returns 200 and the existing card` | An offline retry never creates a second card |
| CAPI-05: same id + different text → 409 | `CAPI-05 refuses to reuse an id for a different text (409 with the current card)` | An id cannot be taken over |
| CAPI-06: list every card, any state, oldest first | `CAPI-06 lists every card in any state, oldest first` | The app gets everything it needs (Archivo and search included) in one call |

## Update

| Requirement | Test | What it proves |
| --- | --- | --- |
| CAPI-07: only the fields sent change; version + 1; null clears | `CAPI-07 changes only the fields sent: version + 1, updatedAt refreshed`, `CAPI-07 null clears the due date and the position` | Partial edits never touch other fields |
| CAPI-08: stale version → 409 with current card, nothing changes | `CAPI-08 refuses a stale version with 409 and the current card, changing nothing` | The phone and Claude cannot silently overwrite each other (checked in the database too) |
| CAPI-09: state change resets stateSince; explicit stateSince wins | `CAPI-09 changing state resets stateSince; other changes keep it`, `CAPI-09 an explicit stateSince wins (Deshacer puts the card back as it was)` | Days in stage only restart on a real move, and "Deshacer" restores them |
| CAPI-10: no day or time outside week | `CAPI-10 leaving week clears day and time`, `CAPI-10 refuses %s (400)` (3 cases) | "Volver a la Pila" leaves no stale day; a day cannot be set on a Pila card by mistake |
| CAPI-11: a new day clears the time unless sent | `CAPI-11 changing the day clears the time unless a time is sent` | Moving a task to another day does not keep today's hour |
| CAPI-12: state or day change → end of section unless a position is sent | `CAPI-12 changing state or day sends the card to the end of its section unless a position is sent` | Moved cards land at the end; "Deshacer" can restore the place; other edits keep it |
| CAPI-13: unknown card → 404 | `CAPI-13 answers 404 for an unknown card` | |
| CAPI-14: no delete | `CAPI-14 there is no delete: DELETE answers 404 and the card stays` | Discarding keeps the card; nothing can erase it |

## Validation

| Requirement | Test | What it proves |
| --- | --- | --- |
| CAPI-15: invalid input → 400, nothing written | `CAPI-15 refuses an invalid creation with 400: …` (21 cases), `CAPI-15 refuses an invalid update with 400: …` (6 cases, version unchanged) | Bad input never reaches the database: ids, lengths, links, states, dates, times, positions, stateSince |
| CAPI-16: update without version, with nothing to change or with a fixed field → 400 | `CAPI-16 refuses an update with 400: …` (5 cases) | Every update says which version it read; `id` and `createdAt` cannot be rewritten |

## Audit

| Requirement | Test | What it proves |
| --- | --- | --- |
| CAPI-17: one audit row per write, with actor, operation, before/after | `CAPI-17 records create and update with actor pwa, entity cards and before/after` | The history shows who changed what, from what to what, and when |
| CAPI-18: refused or no-op writes leave no audit row | `CAPI-18 refused or no-op writes add no audit rows` | The history only has real changes |
| CAPI-19: write and audit row committed together | `CAPI-19 a write whose audit insert fails is rolled back with it` | There is never a change without its history row |
