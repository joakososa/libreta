# Spec: Projects (`PRJ`)

- Status: Proposed
- Implements: ADR-0005 (Optimistic concurrency with an integer `version`), ADR-0006 (Soft delete and audit log),
  ADR-0007 (Idempotent creation with client-generated ids)
- Related: cards (`docs/specs/cards.md`), views (`docs/specs/views.md`), weekly report (`docs/specs/report.md`)
- Changed 2026-12-18: PRJ-01, PRJ-06, PRJ-10, PRJ-11, PRJ-13, PRJ-14, PRJ-18 (marked); new PRJ-25 to PRJ-40
- Contract: `docs/openapi.yaml` (ADR-0014) · Schema: `docs/db-schema.md`
- Tests: recorded in `docs/tests/projects.md` (server rules: `test/projects.test.ts`)

A **project** ("Proyecto" in the UI) says which general topic a task belongs to: "Mantenimiento Moto", "Salud",
"joakososa.dev". Some never end (Salud), some do (Compra de auto). A project can hold other projects
("joakososa.dev › Blog › Producción contenido de blog"), to any depth. A card belongs to **at most one** project,
and may have none: Inbox ideas usually have none, since they are not refined yet.

The goal is to see where the effort goes and to **reward progress**: every project shows a star with the number
of tasks done.

## What a project has

| Field | Meaning |
| --- | --- |
| `name` | Required, 1–80 characters. Unique among the projects with the same parent |
| `description` | Optional, up to 2000 characters |
| `color` | One of a fixed palette of 10 colours readable in light and dark mode, or none (= same as its parent) |
| `parentId` | The project it is inside, or none (top level) |
| `kind` | `project` (has an end) or `maintenance` (never ends: Casa, Moto…). Chosen at the top level; sub-projects share it (PRJ-29) |
| `position` | Its priority among its siblings (PRJ-28), or none (= after the ones with a place) |
| `completedAt` | Set when completed (PRJ-30); only for kind `project` |
| `archivedAt` | Set when archived; projects are never deleted (ADR-0006) |
| `createdAt`, `updatedAt`, `version` | Bookkeeping, as for cards |

## Structure and colour

| Id | Requirement |
| --- | --- |
| PRJ-01 | A top-level project is created from the Proyectos tab: there the box at the top says "Nuevo proyecto…" and creates a project with that name (CARD-01), of kind `project`, last in priority (PRJ-28). A sub-project is created with "Nuevo subproyecto" on a project's page. Name is required; description, colour and kind are optional and can be set later with "Editar" (PRJ-11). On a project's page the box at the top creates a **task** instead (PRJ-26). *(changed 2026-12-18)* |
| PRJ-02 | A top-level project always has a colour: when none is chosen, the app picks the palette colour used least by the other top-level projects. |
| PRJ-03 | A sub-project without its own colour shows its parent's colour (and so on up). Choosing a colour for it overrides that; "Igual que el padre" goes back to inheriting. |
| PRJ-04 | A project can be moved under another project or to the top level by changing its parent. Moving a project under itself or under one of its own sub-projects is refused. |
| PRJ-05 | Two projects with the same parent cannot have the same name (ignoring letter case); the app says so and saves nothing. |

## Projects on cards

| Id | Requirement |
| --- | --- |
| PRJ-06 | The card editor (CARD-16) has a "Proyecto" field listing the active projects as a tree in priority order (PRJ-28), maintenance projects after them ("joakososa.dev › Blog"), plus "Sin proyecto". Completed and archived projects are not offered. *(changed 2026-12-18)* |
| PRJ-07 | A card with a project shows a chip in the project's colour with its **path**: "joakososa.dev › Blog › Producción contenido de blog". When the path does not fit in one line, the middle is shortened: "joakososa.dev › … › Producción contenido de blog". Tapping the chip opens the project's page. |

## Progress: the star

| Id | Requirement |
| --- | --- |
| PRJ-08 | Every project shows a **star with the number of done tasks**: ★ 12. The number counts the done cards of the project **and of all its sub-projects**. Discarded cards do not count. |
| PRJ-09 | Marking done a card that has a project shows the reward in the toast: "Hecho · ★ 13 en joakososa.dev" (the top-level project and its new number), with the star briefly animated (no animation when the device asks for reduced motion). "Deshacer" still works (CARD-08) and the number goes back. |

## Proyectos tab and project page

| Id | Requirement |
| --- | --- |
| PRJ-10 | The **Proyectos** tab shows, in this order: "En curso esta semana" (a grid of tiles, two per row on a phone, one per top-level project en curso, PRJ-31, in priority order with maintenance ones after them: each tile tinted and bordered with its colour, with its place "#1" or the wrench, its name, "N esta semana" and ★; tapping a tile opens the project; not shown when none is en curso), "Prioridad" (every active top-level project of kind `project`, en curso or not, in **priority order** with its place "#1", "#2"…, each row with colour dot, name, ★ done count (PRJ-08), the number of open tasks (this week + Pila, sub-projects included) and the rail of PRJ-28), "Mantenimiento" (the active maintenance projects as chips with the wrench, alphabetical, PRJ-29; a chip is filled when it is en curso), then "Completados (N)" and "Archivados (N)", both collapsed. Sub-projects are listed on their parent's page (PRJ-11), not in this tab. Tapping a row or chip opens the project's page. *(changed 2026-12-18)* |
| PRJ-11 | A **project's page** shows: its path (each part opens that project), name, description, colour, its sub-projects (a tree, in their priority order with the rail of PRJ-28, each row with dot, name, ★ and open tasks), and its own cards: first the open ones grouped as "Esta semana", "Pila" and "Inbox", then the done ones **crossed out**, most recently done first. Discarded and reference cards are not listed. Cards of sub-projects are counted in the sub-project rows, not repeated. Its buttons: "Editar" (name, description, colour, kind and parent, with the same no-silent-overwrite rule as cards, CARD-17), "Nuevo subproyecto", "Completar" (PRJ-30; not for maintenance) and "Archivar". *(changed 2026-12-18)* |
| PRJ-12 | "Archivar" on a project's page hides it **and its sub-projects** from the Proyectos tab, the editor's list and the counters; its cards keep their project and its chip. Archived projects are listed, collapsed, under "Archivados" at the bottom of the Proyectos tab, where "Restaurar" brings the project and its sub-projects back. Nothing is deleted. |

## Colour, quick assignment and tasks from a project

| Id | Requirement |
| --- | --- |
| PRJ-25 | The colour field in "Editar" shows the 10 palette colours as **circles** of that colour (at least 32 px, in two rows of five on a phone), the chosen one with a ring and its name beside the label ("Color · Verde"); a sub-project adds a first option "Igual que el padre". Each circle has its colour's name for screen readers. |
| PRJ-26 | On a project's page the box at the top says "Nueva tarea en <name>…" and "Agregar": it creates a card with that project in the **Pila** (CARD-25 rules) and the toast says "Anotado en la Pila de <name>". Offline it is queued like any card (CAP-06). |
| PRJ-27 | A card with no project shows a "+ proyecto" chip; a card with a project shows "▾" beside its chip (the chip itself still opens the project, PRJ-07). Both open a **sheet from the bottom** to choose the project: a search box (name or path, ignoring case and accents) and the projects grouped as "En curso" (PRJ-31), "Por prioridad" (the other active projects, PRJ-28) and "Mantenimiento", plus "Sin proyecto". **One tap saves** and closes it, with the no-silent-overwrite rule (CARD-17). Not available offline (CAP-07). Inbox, this-week, Pila and reference cards have it. |

## Kind, priority and "en curso"

| Id | Requirement |
| --- | --- |
| PRJ-28 | **Priority** is the order of the top-level projects of kind `project` in the "Prioridad" list of the Proyectos tab (PRJ-10), changed with the same rail as cards (▲, handle, ▼; drag or arrow keys, CARD-21); each shows its place "#1", "#2"… A sub-project is ordered the same way among its siblings, in its parent's page (PRJ-11). A new project goes last. The same order is used in the card editor's list (PRJ-06), the badge list (PRJ-14), the Pila filter (PRJ-34) and the project sheet (PRJ-27). It never reorders cards. |
| PRJ-29 | A **maintenance** project ("Mantenimiento" in "Editar" → "Tipo": "Proyecto" or "Mantenimiento") never ends: it has no "Completar" and no priority. Its sub-projects are maintenance too. It shows a **wrench** icon before its name in rows, the badge list, the project sheet and on card chips (an icon, not an emoji), and is listed in the Proyectos tab under "Mantenimiento", alphabetical. |
| PRJ-30 | "Completar" on a project's page marks it and its sub-projects **completed**. If they have open cards (Inbox, this week or Pila), the app first asks "Quedan N tareas abiertas" with "Descartarlas y completar", "Completar igual" (the cards stay where they are, with their chip) and "Cancelar". Then a celebration: confetti and "¡Proyecto completado!" with its name and "★ N tareas hechas" (no animation when the device asks for reduced motion), and "Deshacer" for 6 seconds. |
| PRJ-31 | A project is **en curso** when it, or one of its sub-projects, has at least one this-week card (Hoy and overdue included). Nobody marks it: it follows the cards, and Joaquin's own sense of what matters goes in the priority (PRJ-28). En curso top-level projects show as tiles in "En curso esta semana" (PRJ-10) and first in the project sheet (PRJ-27). Maintenance projects can be en curso too. |
| PRJ-32 | Completed projects are listed, collapsed, under "Completados (N)" in the Proyectos tab, most recent first, each with its date ("completado el 18 dic") and ★; "Reabrir" brings the project and its sub-projects back as active. Like archived ones (PRJ-12), they leave the editor's list, the badge and the project sheet, and their cards keep their chip. |

## Searching, counting and filtering

| Id | Requirement |
| --- | --- |
| PRJ-33 | In the Proyectos tab and on a project's page, the search box says "Buscar proyectos…" and looks through **projects** by name and description, ignoring case and accents: results show the path, grouped as "Activos", "Completados" and "Archivados"; tapping one opens its page. Clearing the box returns to where you were. |
| PRJ-34 | In the **Pila**, tapping a project in the badge list (PRJ-14) **filters** the Pila to that project and its sub-projects (tapping a sub-project: only it; "Sin proyecto": cards without one). A chip "Filtrando: <name> ✕" at the top removes it, and a hint says "N de M tarjetas". The filter lasts while the app is open and is cleared when it is closed. |
| PRJ-35 | The **Proyectos** tab shows how many active top-level projects there are, maintenance included (VIEW-02): "Proyectos 16". Completed and archived ones do not count. |

## Projects counter in Hoy, Esta semana and Pila

| Id | Requirement |
| --- | --- |
| PRJ-13 | In the top right corner of the **Hoy**, **Esta semana** and **Pila** tabs, a badge shows how many **top-level** projects have at least one card in that tab: "4 proyectos". In Hoy it counts today's and overdue cards; in Esta semana it counts the whole week, Hoy included; in Pila, the Pila. A card in a sub-project counts for its top-level project. Completed and archived projects are left out. No badge when there are none. *(changed 2026-12-18)* |
| PRJ-14 | Tapping the badge (or hovering it with a mouse) opens a list: each of those top-level projects with its colour dot, name and number of cards in that tab, in priority order (PRJ-28), maintenance projects after them; a project with sub-projects in that tab can be expanded to show them with their own numbers. A last line "Sin proyecto: N" counts the cards with no project. Tapping outside closes it. In the Pila, tapping a line filters (PRJ-34). *(changed 2026-12-18)* |

## Rules shared with cards

| Id | Requirement |
| --- | --- |
| PRJ-15 | Creating a project is idempotent (ADR-0007): sending the same creation twice (e.g. a retry) creates one project. Every change is checked against the `version` read (ADR-0005) and written to `audit_log` together with the change (ADR-0006). |

## Rules the server keeps

These hold whoever writes: the app, Claude through the connector, or the import script, so the server enforces
them. The shape of the API (routes, fields, types, limits, status codes) is the contract in `docs/openapi.yaml`
(ADR-0014, API contract in OpenAPI; behaviour rules in the feature specs); these are the rules a schema cannot say.
What is only presentation (the tree, inherited colours, the star, the counters) is computed by the app from the
lists of projects and cards.

| Id | Requirement |
| --- | --- |
| PRJ-16 | A new project has its name and description trimmed (no description = empty), no parent unless one is given (top level), is not archived and starts with version 1. Without an id, the server gives it one. |
| PRJ-17 | **A top-level project always has a colour** (PRJ-02): created, or moved to the top level, without one, it gets the palette colour used by the fewest active top-level projects (ties: palette order). Removing the colour of a top-level project is refused. A sub-project without a colour keeps none: it shows its parent's (PRJ-03). |
| PRJ-18 | **The tree has no loops** (PRJ-04): a parent must be an existing project that is neither archived nor completed, and a project can never be moved under itself or under one of its own sub-projects. Both are refused and change nothing. *(changed 2026-12-18)* |
| PRJ-19 | **Names are unique among siblings** (PRJ-05): creating or renaming a project with a name that another project with the same parent already has (ignoring letter case, archived ones included) is refused and writes nothing. The same name under another parent is fine. |
| PRJ-20 | **A retry never duplicates** (ADR-0007): creating again with the same id and the same name returns the existing project and creates nothing; the same id with another name is refused, with the existing project. |
| PRJ-21 | **Changes carry the version read** (ADR-0005): a change touches only the fields sent and adds 1 to the version; a change made with an old version is refused with the current project and changes nothing (PRJ-11). |
| PRJ-22 | **Archiving carries the subtree** (PRJ-12): archiving a project also archives every sub-project below it that is not archived yet; restoring brings the project and every sub-project below it back. Each project that changes gets its own new version and audit row, all in one transaction. Cards keep their project. Nothing is deleted. |
| PRJ-23 | **A card's project** (PRJ-06) is an existing project, archived ones included (the import needs them), or none; anything else is refused. Changing a card's project keeps its days in stage and its place (CARD-30, CARD-31). |
| PRJ-24 | **Every write is audited** (ADR-0006): each creation or change adds one row to `audit_log` per project that changed, with who wrote (`pwa`, `mcp` or `script`), the operation, the project id and the whole project before (none on creation) and after, committed together with the write (if an audit row fails, the write is undone). A refused write or a repeated creation adds none. |

## Rules the server keeps for kind, priority and completion

| Id | Requirement |
| --- | --- |
| PRJ-36 | **Kind** is `project` or `maintenance`; a new top-level project is `project` unless given. A sub-project always has its top-level project's kind: created or moved under a parent it takes the parent's; sending another kind for it is refused; changing a top-level project's kind changes its whole subtree (each one versioned and audited, in one transaction). A completed project cannot become maintenance. |
| PRJ-37 | **Position** (priority) is an integer or none, like a card's (CARD-21): a new project has none (last); moving a project to another parent clears it unless the same change sends one. Maintenance projects keep none. |
| PRJ-38 | **Completing** sets `completedAt` on the project and on every sub-project below it that is not completed or archived yet; **reopening** clears it on the project and every sub-project below it. Completing a maintenance project, an archived one, or one whose parent is completed, is refused. Each project that changes gets its own new version and audit row, all in one transaction (as PRJ-22). |
| PRJ-39 | Completing with `discardOpenCards: true` (PRJ-30, "Descartarlas y completar") also discards, in the same transaction, every Inbox, this-week and Pila card of the project and its subtree, each with its own audit row (CARD-32). Without it, cards are not touched. |
| PRJ-40 | A card's project may be a completed project (like an archived one, PRJ-23): cards keep their project when it is completed. |
