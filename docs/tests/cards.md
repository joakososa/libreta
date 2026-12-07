# Tests: Cards (`CARD`)

Spec: `docs/specs/cards.md`. Contract: `docs/openapi.yaml` (ADR-0014). This file grows with each PR: the server
rules are tested here with the API; the app's requirements come with the app's browser tests.

## Server rules and contract: `test/cards.test.ts`

Each test runs against a real local D1 with the migrations applied (`test/setup.ts`); all data is invented.
**Every call the tests make to `/api` is also checked against `docs/openapi.yaml`** (`test/contract.ts`, called by
`call` in `test/helpers.ts`): the status must be one the contract lists for that route and the body must match its
schema, so the contract cannot drift from the code. Tests named after an `operationId` check something only the
contract says.

| Requirement | Test | What it proves |
| --- | --- | --- |
| CARD-09: nothing is deleted | `CARD-09 there is no delete: DELETE answers 404 and the card stays` | Discarding keeps the card; no route deletes |
| CARD-25: new cards | `CARD-25 creates an Inbox card with trimmed text, version 1 and days counted from creation (201)`, `CARD-25 generates a UUID when no id is sent and keeps the optional fields`, `CARD-25 / CARD-26 refuses to create %s (400)` (done, discarded, day or time without week) | A new card starts in the Inbox with its days counted from now; it cannot be born done |
| CARD-26: day and time only this week | `CARD-26 creates a this-week card with a day and a time`, `CARD-26 leaving week clears day and time`, `CARD-26 refuses %s (400)` (3 cases) | Writing in Hoy works; "Volver a la Pila" leaves no day or time behind |
| CARD-27: links in the text | `CARD-27 moves links out of the text into links, after the links sent`, `CARD-27 a text that is only a link becomes the site's name without www` | Pasting a link gives a clean card, whoever writes it |
| CARD-28: a retry never duplicates | `CARD-28 a repeated creation (same id, same text) returns 200 and the existing card`, `CARD-28 refuses to reuse an id for a different text (409 with the current card)` | An offline retry never creates a second card; an id cannot be taken over |
| CARD-29: changes carry the version read | `CARD-29 changes only the fields sent: version + 1, updatedAt refreshed`, `CARD-29 refuses a stale version with 409 and the current card, changing nothing` | A change made from an old copy never overwrites (ADR-0005) |
| CARD-30: days in stage | `CARD-30 changing state resets stateSince; other changes keep it`, `CARD-30 an explicit stateSince wins (Deshacer puts the card back as it was)` | Only a move restarts the count; undo restores it exactly |
| CARD-31: time and place after a change | `CARD-31 changing the day clears the time unless a time is sent`, `CARD-31 changing state or day sends the card to the end of its section unless a position is sent` | Moving a card does not carry a stale time or place |
| CARD-32: every write is audited | `CARD-32 records create and update with actor pwa, entity cards and before/after`, `CARD-32 refused or no-op writes add no audit rows`, `CARD-32 a write whose audit insert fails is rolled back with it` | The history shows who changed what, only real changes, and never a change without its row |
| Contract: `listCards` | `listCards lists every card in any state, oldest first` | The app gets everything it needs (Archivo and search included) in one call |
| Contract: `updateCard` | `updateCard null clears the due date and the position`, `updateCard answers 404 for an unknown card`, `updateCard refuses an invalid update with 400: %s` (6 cases, version unchanged), `updateCard refuses an update with 400: %s` (5 cases: no version, nothing to change, a fixed field) | Bad input never reaches the database; `id` and `createdAt` cannot be rewritten |
| Contract: `createCard` | `createCard refuses an invalid creation with 400: %s` (21 cases) | Ids, lengths, links, states, real dates, times and positions are checked before writing |
