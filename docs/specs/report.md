# Spec: Weekly report (`REP`)

- Status: Proposed
- Related: cards (`docs/specs/cards.md`), projects (`docs/specs/projects.md`), views (`docs/specs/views.md`, VIEW-18)
- Changed 2026-12-19: REP-05 (marked); new REP-08
- Tests: browser tests (ADR-0011, Browser tests with Playwright in CI), recorded in `docs/tests/report.md`

The **Reporte** tab shows what got done in a week, to see where the effort went. It is computed by the app from the
cards and projects it already has; there is no new API. Agreed with Joaquin on 2026-12-18: how many tasks were done,
and how many per project; for now nothing else, besides the projects completed that week. On 2026-12-19 he asked to see which tasks are behind each project's number (REP-08).

| Id | Requirement |
| --- | --- |
| REP-01 | A **week** runs from Monday 00:00 to Sunday 24:00, Argentina time (`America/Argentina/Buenos_Aires`). This is not the "Esta semana" tab, which is always the next 7 days (VIEW-08). |
| REP-02 | The tab opens on the current week, titled "Semana del 14 al 20 de dic" (with the month on both dates when the week spans two months: "Semana del 28 dic al 3 ene"). "‹" goes to the previous week and "›" to the next; "›" is disabled on the current week. |
| REP-03 | A task **counts in the week when it was marked done**: a card that is done now and whose `stateSince` (CARD-13) falls in that week. A card taken back with "Deshacer" does not count; each done repetition (CARD-39) counts once. Discarded cards never count. |
| REP-04 | The top shows the number of tasks done that week in large type, "tareas hechas", and the difference with the week before: "+2 vs. la semana pasada (18)", "−3 vs. …" or "igual que la semana pasada". |
| REP-05 | "Por proyecto" lists each top-level project with tasks done that week (sub-projects counted in their top-level project, PRJ-08), with its colour dot, name (with the wrench for maintenance, PRJ-29), number and a bar in its colour proportional to the largest; most tasks first, ties by priority (PRJ-28). A project with sub-projects that have tasks can be expanded to show them with their own numbers. "Sin proyecto" goes last. Archived and completed projects are listed like the others. Every row (top-level project, sub-project, "Sin proyecto") opens to show its tasks (REP-08). *(changed 2026-12-19)* |
| REP-06 | "Completados esta semana" lists the projects completed that week (`completedAt`, PRJ-30) with their ★; the section is not shown when there are none. |
| REP-07 | A week with nothing done says "Ninguna tarea hecha esta semana." and still shows the arrows. |
| REP-08 | **The tasks behind each number**: opening a row of "Por proyecto" lists the tasks done that week that it counts, in the order they were marked done, each with its text and the day ("lun 14"). A top-level project with sub-projects that have tasks first shows those sub-projects and "Directas en …" (its own tasks), and each of them opens to its tasks; one without them opens straight to its tasks. *(new 2026-12-19)* |
