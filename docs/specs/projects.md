# Spec: Projects (`PRJ`)

- Status: Proposed
- Implements: ADR-0005 (Optimistic concurrency with an integer `version`), ADR-0006 (Soft delete and audit log),
  ADR-0007 (Idempotent creation with client-generated ids)
- Related: cards (`docs/specs/cards.md`), views (`docs/specs/views.md`)
- Tests: written in the implementation PRs, recorded in `docs/tests/projects.md`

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
| `archivedAt` | Set when archived; projects are never deleted (ADR-0006) |
| `createdAt`, `updatedAt`, `version` | Bookkeeping, as for cards |

## Structure and colour

| Id | Requirement |
| --- | --- |
| PRJ-01 | A top-level project is created from the Proyectos tab: there the box at the top says "Nuevo proyecto…" and creates a project with that name (CARD-01). A sub-project is created with "Nuevo subproyecto" on a project's page. Name is required; description and colour are optional and can be set later with "Editar" (PRJ-11). |
| PRJ-02 | A top-level project always has a colour: when none is chosen, the app picks the palette colour used least by the other top-level projects. |
| PRJ-03 | A sub-project without its own colour shows its parent's colour (and so on up). Choosing a colour for it overrides that; "Igual que el padre" goes back to inheriting. |
| PRJ-04 | A project can be moved under another project or to the top level by changing its parent. Moving a project under itself or under one of its own sub-projects is refused. |
| PRJ-05 | Two projects with the same parent cannot have the same name (ignoring letter case); the app says so and saves nothing. |

## Projects on cards

| Id | Requirement |
| --- | --- |
| PRJ-06 | The card editor (CARD-16) has a "Proyecto" field listing active projects as a tree ("joakososa.dev › Blog"), plus "Sin proyecto". |
| PRJ-07 | A card with a project shows a chip in the project's colour with its **path**: "joakososa.dev › Blog › Producción contenido de blog". When the path does not fit in one line, the middle is shortened: "joakososa.dev › … › Producción contenido de blog". Tapping the chip opens the project's page. |

## Progress: the star

| Id | Requirement |
| --- | --- |
| PRJ-08 | Every project shows a **star with the number of done tasks**: ★ 12. The number counts the done cards of the project **and of all its sub-projects**. Discarded cards do not count. |
| PRJ-09 | Marking done a card that has a project shows the reward in the toast: "Hecho · ★ 13 en joakososa.dev" (the top-level project and its new number), with the star briefly animated (no animation when the device asks for reduced motion). "Deshacer" still works (CARD-08) and the number goes back. |

## Proyectos tab and project page

| Id | Requirement |
| --- | --- |
| PRJ-10 | The **Proyectos** tab lists the active projects as a tree (sub-projects indented under their parent, alphabetical at each level). Each row: colour dot, name, ★ done count (PRJ-08) and the number of open tasks (this week + Pila, sub-projects included). Tapping a row opens the project's page. |
| PRJ-11 | A **project's page** shows: its path (each part opens that project), name, description, colour, its sub-projects (as in PRJ-10), and its own cards: first the open ones grouped as "Esta semana", "Pila" and "Inbox", then the done ones **crossed out**, most recently done first. Discarded and reference cards are not listed. Cards of sub-projects are counted in the sub-project rows, not repeated. Name, description, colour and parent are edited from here ("Editar"), with the same no-silent-overwrite rule as cards (CARD-17). |
| PRJ-12 | "Archivar" on a project's page hides it **and its sub-projects** from the Proyectos tab, the editor's list and the counters; its cards keep their project and its chip. Archived projects are listed, collapsed, under "Archivados" at the bottom of the Proyectos tab, where "Restaurar" brings the project and its sub-projects back. Nothing is deleted. |

## Projects counter in Hoy, Esta semana and Pila

| Id | Requirement |
| --- | --- |
| PRJ-13 | In the top right corner of the **Hoy**, **Esta semana** and **Pila** tabs, a badge shows how many **top-level** projects have at least one card in that tab: "4 proyectos". In Hoy it counts today's and overdue cards; in Esta semana it counts the whole week, Hoy included; in Pila, the Pila. A card in a sub-project counts for its top-level project. No badge when there are none. |
| PRJ-14 | Tapping the badge (or hovering it with a mouse) opens a list: each of those top-level projects with its colour dot, name and number of cards in that tab, most cards first; a project with sub-projects in that tab can be expanded to show them with their own numbers. A last line "Sin proyecto: N" counts the cards with no project. Tapping outside closes it. |

## Rules shared with cards

| Id | Requirement |
| --- | --- |
| PRJ-15 | Creating a project is idempotent (ADR-0007): sending the same creation twice (e.g. a retry) creates one project. Every change is checked against the `version` read (ADR-0005) and written to `audit_log` together with the change (ADR-0006). |
