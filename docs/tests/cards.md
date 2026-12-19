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
| CARD-25: new cards | `CARD-25 creates an Inbox card with trimmed text, version 1 and days counted from creation (201)`, `CARD-25 generates a UUID when no id is sent and keeps the optional fields`, `CARD-25 / CARD-26 refuses to create %s (400)` (done, discarded, a time without a day, a day on a reference) | A new card starts in the Inbox with its days counted from now; it cannot be born done |
| CARD-26: the day decides between this week and the Pila | `CARD-26 creates a this-week card with a day and a time`, `CARD-26 leaving week clears day and time`, `CARD-26 refuses %s (400)` (3 cases), `CARD-26 a reference card cannot get a day (400)`, `CARD-26 marking done or discarding clears the day and the time`, `CARD-26 creating %s places it by the day` (7 cases), `CARD-26 a scheduled card can have a time`, `CARD-26 giving a Pila card a near day moves it to this week, restarting its days and its place`, `CARD-26 / CARD-33 giving a this-week card a later day schedules it in the Pila, with its time`, `CARD-26 a later day sent with state week still schedules the card in the Pila`, `CARD-26 / CARD-36 moving a card to another open state without a day clears the day and the time`, `CARD-26 clearing a scheduled card's day keeps it in the Pila without a time` | Writing in Hoy works; a day within the next 7 (or passed) puts an open card in this week and a later one schedules it in the Pila, whatever state was sent; a time needs a day; closed cards have none; "Volver a la Pila" leaves no day or time behind |
| CARD-35: scheduled cards enter the week when read (ADR-0015) | `CARD-35 a stored Pila card whose day is near is read as a this-week card, days counted from the day it entered`, `CARD-35 a card scheduled after it would have entered keeps its own stateSince`, `CARD-35 a card whose day is still later stays scheduled in the Pila`, `CARD-35 a write on such a card starts from what was read and stores it`, `CARD-35 the card enters the week at 00:00 Argentina time of the day 6 days before its day` (`asOf` with a fixed clock), and `MCP-07 / MCP-08 / CARD-35 …` in test/mcp.test.ts | Without anyone moving it, the card reads as this week from 00:00 ART of the first day its day is within 7, with its days counted from then, for the app and the connector alike; one millisecond earlier it is still scheduled; a write stores what was read |
| CARD-27: links in the text | `CARD-27 moves links out of the text into links, after the links sent`, `CARD-27 a text that is only a link becomes the site's name without www` | Pasting a link gives a clean card, whoever writes it |
| CARD-28: a retry never duplicates | `CARD-28 a repeated creation (same id, same text) returns 200 and the existing card`, `CARD-28 refuses to reuse an id for a different text (409 with the current card)` | An offline retry never creates a second card; an id cannot be taken over |
| CARD-29: changes carry the version read | `CARD-29 changes only the fields sent: version + 1, updatedAt refreshed`, `CARD-29 refuses a stale version with 409 and the current card, changing nothing` | A change made from an old copy never overwrites (ADR-0005) |
| CARD-30: days in stage | `CARD-30 changing state resets stateSince; other changes keep it`, `CARD-30 an explicit stateSince wins (Deshacer puts the card back as it was)` | Only a move restarts the count; undo restores it exactly |
| CARD-31: time and place after a change | `CARD-31 changing the day clears the time unless a time is sent`, `CARD-31 changing state or day sends the card to the end of its section unless a position is sent` | Moving a card does not carry a stale time or place |
| CARD-32: every write is audited | `CARD-32 records create and update with actor pwa, entity cards and before/after`, `CARD-32 refused or no-op writes add no audit rows`, `CARD-32 a write whose audit insert fails is rolled back with it` | The history shows who changed what, only real changes, and never a change without its row |
| Contract: `listCards` | `listCards lists every card in any state, oldest first` | The app gets everything it needs (Archivo and search included) in one call |
| Contract: `updateCard` | `updateCard null clears the due date and the position`, `updateCard answers 404 for an unknown card`, `updateCard refuses an invalid update with 400: %s` (6 cases, version unchanged), `updateCard refuses an update with 400: %s` (5 cases: no version, nothing to change, a fixed field) | Bad input never reaches the database; `id` and `createdAt` cannot be rewritten |
| Contract: `createCard` | `createCard refuses an invalid creation with 400: %s` (21 cases) | Ids, lengths, links, states, real dates, times and positions are checked before writing |

## The app: `e2e/cards.spec.ts`

Browser tests (Playwright, ADR-0011) against the test-only Worker that plays Access (`e2e/worker.ts`). All data is
invented.

| Requirement | Test | What it proves |
| --- | --- | --- |
| CARD-01: the box writes where the open tab says | `CARD-01 the box creates the card where the open tab says` | Inbox → inbox, Hoy → this week today, Esta semana → this week without a day, Pila → backlog, Referencias → reference, each with a message; in Archivo the box is off |
| CARD-02: a link in the text becomes the card's link | `CARD-02 a link in the text becomes the card's link` | Pasting a link gives a clean card with the link under it |
| CARD-03: empty text creates nothing | `CARD-03 empty text creates nothing` | Spaces only do not create a card |
| CARD-04: Inbox actions | `CARD-04 an Inbox card can be marked done or moved to Semana, Pila, Referencia, Descartar` | Every Inbox move works from the card |
| CARD-05: this-week actions | `CARD-05 a this-week card has a day selector and 'Volver a la Pila', which clears its day and time`, `CARD-05 'Descartar' on a this-week card; 'Deshacer' puts it back exactly as it was` (e2e/cards.spec.ts), `CARD-05 a this-week card on a project's page can be discarded directly` (e2e/projects.spec.ts) | Back to the Pila leaves no day or time behind; discarding from the week, also on a project's page, can be undone with the same state, day, time, place and days in stage |
| CARD-06: Pila actions | `CARD-06 a Pila card goes to this week with a day, without a day, or is discarded` | The three ways out of the Pila |
| CARD-07: references and archived cards | `CARD-07 a reference has 'A la Pila' and 'Descartar'; an archived card has 'A la Pila'` | A finished or discarded card can come back |
| CARD-08: marking done and undo | `CARD-08 ticking marks done; 'Deshacer' puts the card back exactly as it was`, `CARD-08 an Inbox card can be marked done directly` | Undo restores state, days in stage, day, time and position; Inbox cards can be ticked too |
| CARD-09: nothing is deleted | `CARD-09 nothing is deleted: there is no 'Borrar', and a discarded card waits in Archivo` | There is no delete anywhere |
| CARD-10: every move says where the card went | `CARD-10 every move says where the card went` | A card never vanishes without a message |
| CARD-11: day selector | `CARD-11 the day selector offers the next 7 days, 'Otra fecha…' and 'Sin día'; today sends the card to Hoy` | Days are counted in Argentina time; "Otra fecha…" follows the 7 days |
| CARD-12: days in stage | `CARD-12 active cards show their whole days in the state; references do not` | The chip counts whole days since the last state change |
| CARD-13: editing keeps the count | `CARD-13 editing a card does not restart its days in stage` | Only a state change restarts the count |
| CARD-14: imported cards start at 0 days | Not covered here | Belongs to the import (plan PR 8) |
| CARD-15: inline edit | `CARD-15 the text is edited in place: Enter saves, Escape cancels`, `CARD-15 on a touch screen, Enter in the note inserts a line break and leaving the field saves`, `CARD-15 in the note, Ctrl+Enter inserts a line break and Enter saves` | Quick edits without opening the editor; with a keyboard Ctrl+Enter and Shift+Enter break the note's line and Enter saves; on a phone (Pixel 7 emulation, no Ctrl key) Enter breaks the line and leaving the field saves |
| CARD-16: full editor | `CARD-16 the full editor changes text, note, state, day, time, due date and links at once`, `CARD-16 / CARD-33 the editor's 'Día' takes any date: a later one schedules the card in the Pila`, `CARD-16 '+ link' opens the editor on the link field; 'Cancelar' discards`, `CARD-16 in the editor's note, Enter inserts a line break and Ctrl+Enter saves` | One save sends every change; cancel sends nothing; Ctrl+Enter saves from the keyboard |
| CARD-17: no overwrite | `CARD-17 a card changed elsewhere is not overwritten; the current version is shown` | A stale write (409, ADR-0005) shows the server's card and a message |
| CARD-18: links summary | `CARD-18 one link shows its title or site; two or more show 'N links'` | Links stay compact |
| CARD-19: search | `CARD-19 search finds any card by text, note or link, ignoring case and accents`, `CARD-19 search finds a card by its project's name` | "codigo" finds "Código", in any state; a project's name finds its cards. In Proyectos the box searches projects: see PRJ-33 |
| CARD-20: work with Claude | `CARD-20 'Trabajar con Claude' opens claude.ai with a prompt naming the card` | The prompt carries the card's id, text, note and links and points Claude to the connector |
| CARD-21: manual order | `CARD-21 ▲▼ and dragging reorder a section, and the order is saved` | Buttons and drag reorder; the order survives a reload |
| CARD-22: time for today | `CARD-22 in Hoy a time puts the card first; the time shows as a chip outside Hoy`, `CARD-22 a scheduled card with a time shows both in its chip` | Timed cards lead Hoy; a scheduled card reads "para el 15 ene · 10:00" in one chip |
| CARD-23: due date chip | `CARD-23 a due date shows as a chip, red when 3 days or less remain or it passed` | Close or past due dates stand out |
| CARD-24: yellow box | `CARD-24 a card due within 7 days and without a day appears in the yellow box until it gets one` | Choosing a day there takes it out of the box |
| CARD-33: any date, scheduled in the Pila | `CARD-33 'Otra fecha…' schedules a card for a later date: it waits in the Pila under Programadas with its chip`, `CARD-33 from this week, 'Otra fecha…' moves the card to the Pila, scheduled`, `CARD-33 a date after the due date is saved with a warning`, `CARD-33 the day selector of a scheduled card shows its date; a day of this week moves it to the week` | The calendar takes any later date; the card leaves the week, shows "para el …" and is listed under Programadas; a date after the due date warns but saves; choosing one of the 7 days brings it to the week |
| CARD-34: a scheduled card moves to the week by itself | Covered by the CARD-35 server tests (the app shows what the server returns, VIEW-08) | The move happens on the server's read, so no browser test can add to it |
| CARD-36: "Volver a la Pila" clears the day | `CARD-36 'Volver a la Pila' clears the day: the card is not scheduled` | The card lands in "Sin fecha", without a "para el …" chip |
