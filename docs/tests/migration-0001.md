# Tests: Migration 0001, Libreta artifact → D1 (`MIG`)

Contract: `docs/migrations/0001-libreta-artifact.md`. File: `test/import-artifact.test.ts`.

Each test builds the import from an **invented** export and project list, runs the statements against the local
D1 (all or nothing, like `wrangler d1 execute --file`) and reads the cards back through `GET /api/cards`, so every
imported card is also checked against `docs/openapi.yaml`. Before opening the PR, the script was also run on the
real export into a local D1 (`wrangler d1 execute --local`): counts per state matched, 19 projects, 47 cards with a
project, 203 audit rows, and a second run added nothing.

| Rule | Test | What it proves |
| --- | --- | --- |
| MIG-01: ids become UUIDs | `MIG-01 uuidV5 matches the RFC 4122 / 9562 algorithm`, `MIG-01 the same artifact id always gives the same UUID, and the card is reachable by it` | The UUIDs are standard v5 and stable, so a re-run or a later export points at the same cards |
| MIG-02: states and fields | `MIG-02 maps every state and copies text, note, dates, due date and position`, `MIG-02 empty fields become none`, `MIG-02 day and time are kept only for this week's cards (CARD-26)`, `MIG-02 stops with the card's id on %s, writing nothing` (9 cases), `MIG-02 the plan gives the expected cards per state and the query that checks them` | Every card lands in the right state with its data, obeying the API's rules; a card that cannot is reported by id before anything is written |
| MIG-03: links | `MIG-03 url goes first, then links, without repeated URLs`, `MIG-03 links in the text move to the links (CARD-27); a text left empty becomes the site name`, `MIG-03 links over 20 are appended to the note as 'Más links:' lines` | No link is lost or repeated, and imported cards look like new ones |
| MIG-04: days in stage | `MIG-04 a done card uses actualizado when it falls on hechoEn in Argentina time`, `MIG-04 otherwise a done card starts at 00:00 of hechoEn in Argentina`, `MIG-04 every other card, and a done card without hechoEn, starts at the import time` | Done cards keep when they were done; the rest start fresh |
| MIG-05: projects | `MIG-05 creates the listed projects, their parents, colours by PRJ-17, and sets each card's project; --- ends the list`, `MIG-05 stops if the list names a card that is not in the export, or one card twice` | The project tree and each card's project come out as listed; a wrong list stops the import |
| MIG-06: audited | `MIG-06 each created card and project adds one audit row: actor script, operation create, the row as after` | The import shows in the history like any other write |
| MIG-07: safe to run again | `MIG-07 a second run changes nothing and adds no audit rows`, `MIG-07 a newer export only adds the new cards; changes to imported cards are not carried` | Running it twice, or again at the end of the week side by side, never duplicates or overwrites |
