# Tests: Views (`VIEW`)

Spec: `docs/specs/views.md` (tabs, what each tab shows, freshness). File: `e2e/views.spec.ts`, browser tests
(Playwright, ADR-0011) against the test-only Worker (`e2e/worker.ts`). Most tests serve a fixed, invented list of
cards (`mockCards` in `e2e/helpers.ts`), so what each tab shows does not depend on other tests.

| Requirement | Test | What it proves |
| --- | --- | --- |
| VIEW-01: layout and tabs | `VIEW-01 title, date, writing box, search and the tabs in order` | Today's date in Argentina time; tabs in the agreed order, Reporte between Proyectos and Referencias |
| VIEW-01: no vertical scroll on the tab row | `VIEW-01 the tab row never scrolls up and down (no vertical scroll bar on a computer)` | At a computer's width the tab row has nothing to scroll up and down, so no vertical scroll bar shows |
| VIEW-02: counts on tabs | `VIEW-02 Inbox, Hoy, Esta semana and Pila show how many cards they hold`, `VIEW-02 no number when a tab is empty` | Overdue cards count in Hoy; Referencias shows no number. Proyectos: see PRJ-35 in `docs/tests/projects.md` |
| VIEW-03: last tab remembered | `VIEW-03 reopens on the tab that was open last time` | Reopening lands where you were |
| VIEW-04: empty tabs explain themselves | `VIEW-04 an empty tab explains what goes there` | No blank screen |
| VIEW-05: Spanish, 360 px, dark mode | `VIEW-05 is in Spanish, fits 360 px and has a dark mode` | No horizontal scroll on a phone; the dark scheme changes the colors |
| VIEW-06: Inbox | `VIEW-06 Inbox: every Inbox card in one list, oldest first` | Oldest ideas first |
| VIEW-07: Hoy | `VIEW-07 Hoy: overdue first, then today's cards with a time first, by time` | Overdue → timed → the rest |
| VIEW-08: Esta semana | `VIEW-08 Esta semana: one section per coming day, then 'Cuando pueda', and a link to Hoy` | Today's cards live in Hoy, reachable from the link |
| VIEW-09: Pila | `VIEW-09 Pila: scheduled cards first, nearest day first; then due-dated, nearest first; then the rest` | Programadas, Con fecha límite and Sin fecha in that order; a scheduled card with a due date is listed once, under Programadas |
| VIEW-18: Reporte | See `docs/tests/report.md` (REP-*) | The weekly report has its own spec and tests |
| VIEW-10: Proyectos | See PRJ-10 to PRJ-12 in `docs/tests/projects.md` | The tab, the project page and archiving |
| VIEW-11: Referencias | `VIEW-11 Referencias: every reference, newest first` | Only references, newest first |
| VIEW-12: Archivo | `VIEW-12 Archivo: the last 40 done or discarded, most recent first` | Capped at 40, most recent first |
| VIEW-13: projects counter | See PRJ-13 and PRJ-14 in `docs/tests/projects.md` | The badge and its list |
| VIEW-14: open fast, refresh on focus | `VIEW-14 shows the cards seen last time at once, then refreshes`, `VIEW-14 refreshes when the app comes back to the front` | Cards from the device show before the server answers; a change made elsewhere appears on coming back (ADR-0009) |
| VIEW-15: a refresh never interrupts an edit | `VIEW-15 a refresh does not interrupt an edit` | Half-typed text survives a refresh; the list updates after |
| VIEW-16: expired session | `VIEW-16 an expired session offers to log in again` | An Access redirect on `/api` shows "Tu sesión venció" and "Entrar de nuevo" |
| VIEW-17: no private data in the cache | `VIEW-17 the service worker never stores API responses` | The shell is cached, `/api/*` never is |
