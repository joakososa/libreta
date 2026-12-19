# Tests: Weekly report (`REP`)

Spec: `docs/specs/report.md`. Browser tests (ADR-0011, Browser tests with Playwright in CI) in `e2e/report.spec.ts`,
against the test-only server; the card and project lists are mocked with invented data, and weeks are counted from
the real today in Argentina time.

| Requirement | Test | What it proves |
| --- | --- | --- |
| REP-01: a week is Monday to Sunday, Argentina time | `REP-01 / REP-03 a task counts in the week it was marked done, Monday 00:00 to Sunday 24:00 in Argentina` | A card done at 00:30 on Monday counts in that week; one done at 23:59 on Sunday counts in the week before |
| REP-02: title and arrows | `REP-02 opens on the current week; ‹ and › move between weeks; › is off on the current one` | "Semana del 14 al 20 de dic", and "Semana del 28 dic al 3 ene" across two months; › is off on the current week; coming back to the tab opens the current week |
| REP-03: what counts | `REP-01 / REP-03 …` | Only done cards count, by when they were marked done; discarded and open cards do not |
| REP-04: total and difference | `REP-04 the number of tasks done, with the difference to the week before` | "+2 vs. la semana pasada (1)", "igual que la semana pasada", "−3 vs. la semana pasada (4)" |
| REP-05: by project | `REP-05 'Por proyecto': top-level projects by tasks done, ties by priority, sub-projects inside, 'Sin proyecto' last` | Sub-project tasks count in their top-level project; most first, ties by priority (maintenance after, PRJ-28); archived projects are listed; bars are proportional to the largest; a project opens to show its sub-projects' numbers (and "Directas en …" for its own); "Sin proyecto" last |
| REP-06: completed that week | `REP-06 'Completados esta semana' lists the projects completed that week with their ★, and hides when none` | Each week lists its own completed projects with their ★; the section is absent when there are none |
| REP-07: an empty week | `REP-07 a week with nothing done says so and keeps the arrows` | "Ninguna tarea hecha esta semana." with the arrows still there |
| REP-08: the tasks behind each number | `REP-08 each row opens to the tasks done that week, in the order they were done, with their day` | A project opens to its tasks in the order they were done, with "lun 14"; one with sub-projects opens to them and "Directas en …", each opening to its own tasks; "Sin proyecto" opens too; tasks of other weeks are not listed |
| VIEW-18 / CARD-01: the box in Reporte | `VIEW-18 / CARD-01 the writing box is off in Reporte` | Nothing can be written down from the report, as in Archivo |
