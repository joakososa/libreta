# Tests: Projects (`PRJ`)

Spec: `docs/specs/projects.md`. Contract: `docs/openapi.yaml` (ADR-0014). This file grows with each PR: the server
rules are tested here with the API; the app's requirements come with the app's browser tests.

## Server rules and contract: `test/projects.test.ts`

Each test runs against a real local D1 with the migrations applied (`test/setup.ts`); all data is invented.
Every call the tests make to `/api` is also checked against `docs/openapi.yaml` (`test/contract.ts`), as for cards.
Tests named after an `operationId` check something only the contract says.

| Requirement | Test | What it proves |
| --- | --- | --- |
| PRJ-16: new projects | `PRJ-16 creates a project with trimmed fields and version 1 (201)`, `PRJ-16 generates a UUID when no id is sent` | Creating works with and without a client id |
| PRJ-17: a top-level project always has a colour | `PRJ-17 a top-level project without colour gets the least used palette colour`, `PRJ-17 a sub-project without colour inherits (color null)`, `PRJ-17 a sub-project without colour moved to the top level gets a colour`, `PRJ-17 color null is refused at the top level and means 'inherit' below it` | New projects get distinct colours by themselves; sub-projects look like their parent; "Igual que el padre" only exists where there is a parent |
| PRJ-18: the tree has no loops | `PRJ-18 refuses an unknown or archived parent (400)`, `PRJ-18 moves a project under another one and back to the top level`, `PRJ-18 refuses to move a project under itself or under its own sub-project (400)` | The tree can be reorganised, never hanging from nothing or from itself |
| PRJ-19: unique names among siblings | `PRJ-19 refuses a name a sibling already has, ignoring case (409)`, `PRJ-19 refuses a rename to a sibling's name, archived siblings included (409)` | No two "Blog" under the same parent; the same name under another parent is fine |
| PRJ-20: a retry never duplicates | `PRJ-20 a repeated creation (same id, same name) returns 200; another name is 409` | An offline retry never creates a second project; an id cannot be taken over |
| PRJ-21: changes carry the version read | `PRJ-21 changes only the fields sent; stale version is 409; unknown is 404` | An edit made from an old copy never overwrites (ADR-0005) |
| PRJ-22: archiving carries the subtree | `PRJ-22 archiving archives the sub-projects too, and restoring brings them back`, `PRJ-22 archiving does not touch a sub-project that was already archived`, `PRJ-22 there is no delete: DELETE answers 404 and the project stays` | One action hides or brings back a whole branch, each change audited; cards keep their project; nothing erases a project |
| PRJ-23: a card's project | `PRJ-23 cards take a project on creation and on update, keeping stateSince and position`, `PRJ-23 a card without project has projectId null`, `PRJ-23 an archived project is still accepted (for the import)`, `PRJ-23 refuses a card with %s as project (400)` (3 cases) | Assigning a project never resets the days in stage or the order; a card cannot point to a project that does not exist |
| PRJ-24: every write is audited | `PRJ-24 audits every changed project, and nothing for refused or no-op writes`, `PRJ-24 a project write whose audit insert fails is rolled back with it` | Every real change to a project is in the history, and only those |
| Contract: `listProjects` | `listProjects lists every project, archived ones included, oldest first` | The app gets the whole tree, archived part included, in one call |
| Contract: `createProject` | `createProject refuses an invalid creation with 400: %s` (10 cases) | Ids, names, descriptions, colours and parents are checked before writing |
| Contract: `updateProject` | `updateProject refuses an invalid update with 400: %s` (6 cases, version unchanged) | Bad input never reaches the database; fixed fields cannot be rewritten |

## The app: `e2e/projects.spec.ts`

Browser tests (Playwright, ADR-0011) against the test-only Worker (`e2e/worker.ts`). Tests that check whole lists
serve invented projects and cards (`mockProjects`, `mockCards` in `e2e/helpers.ts`); the others create their own
projects with unique names. The server rules behind these (colour choice, sibling names, moves, archiving the
subtree, versions, audit) are the ones tested above.

| Requirement | Test | What it proves |
| --- | --- | --- |
| PRJ-01: creating projects | `PRJ-01 the box in Proyectos creates a project; 'Nuevo subproyecto' creates one inside it` | In Proyectos the box says "Nuevo proyecto…" and creates a top-level project; a project's page creates sub-projects, shown indented |
| PRJ-02: a top-level project always has a colour | `PRJ-02 a top-level project created without a colour gets one` | The new project gets a palette colour and its dot shows it |
| PRJ-03: inherited colour | `PRJ-03 a sub-project shows its parent's colour until it gets its own; 'Igual que el padre' goes back`, `PRJ-03 a top-level project cannot be left without a colour` | Inheriting, overriding and going back; the top level offers only the 10 colours |
| PRJ-25: colour circles | `PRJ-25 the colour field shows the palette as named circles, two rows of five, the chosen one ringed`, `PRJ-25 a sub-project's colour field starts with 'Igual que el padre'` | Ten circles named for screen readers, at least 32 px, two rows of five on a phone, each in its colour; the chosen one has a ring and its name beside the label; saving stores it; a sub-project starts on "Igual que el padre" |
| PRJ-04: moving | `PRJ-04 a project moves under another or to the top level, never under itself or its sub-projects` | "Dentro de" leaves out the project and its sub-projects; both moves are saved |
| PRJ-05: unique names among siblings | `PRJ-05 a repeated name among siblings is refused and nothing is saved` | Same name in other letter case: a message, and still one project |
| PRJ-06: project in the card editor | `PRJ-06 the card editor lists active projects as a tree, plus 'Sin proyecto'` | Paths like "Casa › Cocina", no archived projects; choosing one saves it and keeps the days in stage |
| PRJ-07: path chip | `PRJ-07 a card shows its project's path as a chip; tapping it opens the project`, `PRJ-07 a path that does not fit one line is shortened in the middle` | The chip opens the project's page; at 360 px a long path becomes "first › … › last" |
| PRJ-08: the star | `PRJ-08 the star counts done cards of the project and its sub-projects, not discarded ones` | Sub-projects add up into their parent; discarded cards do not count |
| PRJ-09: the reward on marking done | `PRJ-09 marking done shows the top-level project's new star count; 'Deshacer' takes it back` | The toast names the top-level project and its new number; undo brings the number back |
| PRJ-10: Proyectos tab | `PRJ-10 the tab lists active projects as a tree, alphabetical, with star and open tasks` | Alphabetical at each level ignoring case, indented, archived ones left out; open = this week + Pila, sub-projects included |
| PRJ-11: project page | `PRJ-11 the page shows path, description, sub-projects and its own cards, done ones crossed out`, `PRJ-11 a project changed elsewhere is not overwritten` | Sections Esta semana, Pila, Inbox, Hechas (most recent first, crossed out); no discarded, reference or sub-project cards; the path navigates; a stale edit shows the server's version (ADR-0005) |
| PRJ-12: archiving | `PRJ-12 'Archivar' hides the project and its sub-projects; 'Restaurar' brings them back; cards keep their chip` | Hidden from the tree, listed under "Archivados"; the card keeps its chip and its project in the editor; restoring brings the sub-projects too |
| PRJ-13: projects counter | `PRJ-13 Hoy, Esta semana and Pila count the top-level projects with cards there`, `PRJ-13 no badge when no card in the tab has a project` | Sub-projects count for their top-level project; Esta semana includes Hoy; archived projects do not count; no badge in Inbox or when there are none |
| PRJ-14: the counter's list | `PRJ-14 tapping the badge lists the projects, most cards first, with sub-projects and 'Sin proyecto'` | Counts per project, sub-projects on expanding, "Sin proyecto: N", closes on a tap outside |
| PRJ-15: idempotent, versioned, audited | Covered by the server rules' tests: `PRJ-20`, `PRJ-21`, `PRJ-24` in `test/projects.test.ts` (above) | The app sends a client UUID and the version it read; the server does the rest |
| PRJ-26: task from a project's page | `PRJ-26 on a project's page the box creates a task in that project's Pila` | The box says "Nueva tarea en <name>…" and "Agregar"; the card is created in the Pila with that project and shows on the page; back in the list the box creates projects again |
| PRJ-27: project in one tap | `PRJ-27 '+ proyecto' opens the sheet; one tap on a project saves it`, `PRJ-27 '▾' beside the chip changes the project or removes it; the chip still opens the project`, `PRJ-27 the sheet lists the projects en curso first, then the others as a tree` | Search ignores case; one tap saves and keeps the days in stage; "Sin proyecto" removes it; groups "En curso" and "Por prioridad" (archived left out); Escape closes. The "Mantenimiento" group and priority order come with PR 18 |
| PRJ-33: searching projects | `PRJ-33 in Proyectos the search box looks through projects by name and description, grouped`, `PRJ-33 on a project's page the box searches projects too; clearing it returns to the page` | The box says "Buscar proyectos…"; name and description match ignoring case and accents; results show the path, grouped "Activos" and "Archivados", no cards; tapping one opens its page; clearing returns to the page; other tabs still search cards. The "Completados" group comes with PR 18 |
| PRJ-34: Pila filter | `PRJ-34 tapping a project in the Pila's badge list filters the Pila; the chip removes it`, `PRJ-34 a sub-project filters to it alone; 'Sin proyecto' to cards without one; closing the app clears it` | A top-level project filters to it and its sub-projects; "Filtrando: <name>" and "N de M tarjetas"; it survives changing tabs, ✕ removes it, reloading clears it |
| PRJ-35: projects count | `PRJ-35 the Proyectos tab shows how many active top-level projects there are`, `PRJ-35 no number when there are no active projects` | Sub-projects and archived projects do not count; no number at 0 |
