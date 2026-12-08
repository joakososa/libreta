# Migration 0001 — Libreta artifact → Libreta D1

Status: **Accepted (2026-12-08)**. One-time data migration, not a system feature. Rule ids (`MIG-*`) name the tests of the
import script.

## What and where
- **Source:** the old Libreta, a claude.ai artifact with one collection `items` (one document per card).
- **Inputs, private (never in this repo):** the export of `items` (JSON, ids included) and the list of projects
  with the cards of each, both in Joaquin's private context repo (`migrations-docs`, `backups/import/` and
  `docs/plan/02-libreta-projects.md`). The generated `.sql` goes there too.
- **Here:** this contract, the import script and its tests (invented data only).
- **Run:** Joaquin, from his PC, in his clone of this repo (`npm ci` first):
  ```sh
  npm run import:artifact -- <export.json> <projects.md> <out.sql>   # prints the expected counts and the check query
  npx wrangler d1 execute <libreta db> --remote --file=<out.sql>       # D1 runs the file all or nothing
  ```
  Script: `scripts/import-artifact/` (`transform.ts` holds the rules; tests: `docs/tests/migration-0001.md`).

## Cards: field mapping
| Artifact field | Card field | Transformation |
| --- | --- | --- |
| `id` | `id` | MIG-01 |
| `texto` | `text` | Trimmed; links in it move to the links (MIG-03) |
| `nota` | `note` | Trimmed |
| `url`, `links` (`[{u, t}]`) | `links` (`[{url, title}]`) | MIG-03 |
| `estado` | `state` | `inbox` → `inbox`, `semana` → `week`, `pila` → `backlog`, `referencia` → `reference`, `hecho` → `done`, `descartado` → `discarded` |
| `diaFecha`, `hora` | `day`, `time` | Only for `week` cards; empty → none (CARD-26: only this week's cards have a day and a time) |
| `vence` | `dueDate` | Empty → none |
| `orden` | `position` | Copied; none → none |
| `hechoEn` | `stateSince` | MIG-04 |
| `creado`, `actualizado` | `createdAt`, `updatedAt` | Copied |
| — | `version` | 1 |
| — | `projectId` | MIG-05 |

**Dropped** (agreed in the review of libreta #1, 2026-12-07): `lote`, `origen`, `grupo`, `grupos`, `supuesto`,
`anticipacion`, `propuesta` (always empty), `semana` (the state says it), `dia` (weekday name; `diaFecha` says it),
and the day and time of cards that are not in this week.

## Rules
| Id | Rule |
| --- | --- |
| MIG-01 | **Ids become UUIDs.** The API contract says every card and project id is a UUID (`docs/openapi.yaml`), and artifact ids are not (`m01`, `c-20261207-01`…). Each artifact id becomes a UUID v5 of itself under a fixed namespace, so the same artifact id always gives the same UUID. Projects get a UUID v5 of their path (`joakososa.dev › Blog`). |
| MIG-02 | **States and fields** follow the mapping table; the result obeys the rules the API keeps (CARD-26, text 1–500 chars, note up to 5000). A card that cannot obey them stops the script with its id; nothing is written. |
| MIG-03 | **Links:** `url` (if not empty) first, then `links`, without repeated URLs; then CARD-27 (links in the text move to the links; a text left empty becomes the first link's site name). If a card ends with more than 20 links (the API maximum), the extra ones are appended to its note as `Más links:` lines. Today one card has 22. |
| MIG-04 | **Days in stage:** a `done` card with `hechoEn` gets `stateSince` = `actualizado` if it falls on that date in Argentina time, else 00:00 of that date in Argentina. Every other card starts with `stateSince` = the import time (fresh start: there is no date for it). |
| MIG-05 | **Projects:** the projects in the private list are created (a bold line `**A › B**` is a project, with its parents; each `- \`<artifact id>\`` line under it is a card; a `---` line ends the list) (`›` = sub-project, empty description). Top-level projects get a colour by PRJ-17 (the palette colour used least, in list order); sub-projects get none. Each card listed under a project gets that `projectId`; the rest have none. |
| MIG-06 | **Audited:** each created card and project adds one `audit_log` row: actor `script`, operation `create`, the whole row as `after`. |
| MIG-07 | **Safe to run again:** rows whose id already exists are left as they are, with no audit row. A later run with a newer export only adds the cards created since. Changes to already imported cards are not carried (during the week side by side the PWA is the main one). |

## Validation (after the run)
1. Cards per state match the export (2026-12-08: 96 discarded, 47 backlog, 37 done, 2 week, 1 inbox, 1 reference;
   184 in total). The script prints the expected counts and the `SELECT` that checks them.
2. Projects created = projects in the list; `audit_log` rows = cards + projects.
3. Joaquin opens 10 cards in the PWA and compares them with the artifact (text, links, state, day, project).

## If it goes wrong
The database is new and empty before the import: restore it with D1 Time Travel to before the run, fix the
script, run again. The artifact is not touched; it is frozen only after the week side by side, with Joaquin's
approval.
