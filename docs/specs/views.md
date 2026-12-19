# Spec: Views (`VIEW`)

- Status: Proposed
- Implements: ADR-0009 (PWA freshness: refresh on open and focus, cached shell)
- Related: cards (`docs/specs/cards.md`), projects (`docs/specs/projects.md`), weekly report (`docs/specs/report.md`)
- Changed 2026-12-18: VIEW-01, VIEW-02, VIEW-09 (marked); new VIEW-18
- Changed 2026-12-19: VIEW-01 (marked)
- Tests: browser tests (ADR-0011, Browser tests with Playwright in CI), recorded in `docs/tests/views.md`

What each tab shows. Card states and buttons are in the cards spec. Sections are listed as written below. Inside a
section, cards follow the manual order (CARD-21, the ▲ handle ▼ rail); cards with no manual place yet go after
them, in the order given for each tab.

## Layout

| Id | Requirement |
| --- | --- |
| VIEW-01 | The top of the screen has the title "Libreta", today's date in Spanish ("lunes 7 de diciembre"), the box to write something down (CARD-01) and the search box (CARD-19). Below them, the tabs: **Inbox, Hoy, Esta semana, Pila, Proyectos, Reporte, Referencias, Archivo**. When they do not fit the width, the tab row scrolls sideways; it never scrolls up and down, so no vertical scroll bar appears next to it. *(changed 2026-12-19)* |
| VIEW-02 | Inbox, Hoy, Esta semana and Pila show how many cards they hold, and Proyectos how many active top-level projects there are (PRJ-35); no number when it is 0. *(changed 2026-12-18)* |
| VIEW-03 | The app reopens on the tab that was open last time on that device. |
| VIEW-04 | A tab with nothing to show explains what goes there (e.g. Inbox: "Inbox vacío. Lo que anotes arriba cae acá."). |
| VIEW-05 | Usable at 360 px width (a phone), in light and dark mode, in Spanish. |

## Tabs

| Id | Requirement |
| --- | --- |
| VIEW-06 | **Inbox**: every Inbox card in one list, oldest first. |
| VIEW-07 | **Hoy**: first "Atrasadas" (this-week cards whose day has passed, oldest day first), then a section titled with today's name ("Lunes 7") with today's cards: those with a time first, by time (CARD-22), then the rest. A hint under the title says "Lo que tiene hora va primero. Lo demás lo ordenás vos." |
| VIEW-08 | **Esta semana**: the this-week cards that are not in Hoy: one section per coming day with cards ("Martes 8 · mañana", "Miércoles 9"…), then "Cuando pueda" (no day), each oldest first. When Hoy has cards, a line at the top says "Lo de hoy está en Hoy (N)" and links to it. |
| VIEW-09 | **Pila**: "Programadas" (cards scheduled for a later date, CARD-33, nearest day first), then "Con fecha límite" (cards with a due date, nearest first), then "Sin fecha" (oldest first). The project filter (PRJ-34) applies to all three. *(changed 2026-12-18)* |
| VIEW-10 | **Proyectos**: see the projects spec (PRJ-10). |
| VIEW-11 | **Referencias**: every reference card, newest first. |
| VIEW-12 | **Archivo**: "Hecho y descartado", the last 40 by when they got there (`stateSince`), most recent first, with a hint "Los últimos 40". Search (CARD-19) still finds older ones. |
| VIEW-13 | **Projects counter** in the top right corner of Hoy, Esta semana and Pila: see PRJ-13 and PRJ-14 in the projects spec. |
| VIEW-18 | **Reporte**: see the weekly report spec (REP-*). |

## Freshness

| Id | Requirement |
| --- | --- |
| VIEW-14 | Opening the app shows at once the cards seen last time (kept on the device) and then refreshes them from the server. It refreshes again whenever the app comes back to the front. It is not live: something Claude changes appears when you come back to the app (ADR-0009). |
| VIEW-15 | While a card is being edited or dragged, a refresh does not interrupt it; the list updates when the edit or the drag ends. |
| VIEW-16 | When the Access session expires, the app says "Tu sesión venció" and offers "Entrar de nuevo", which goes through the Access login (from the template's PWA spec). |
| VIEW-17 | The service worker never stores `/api/*` responses: private data is never kept in the app's cache (from the template's PWA spec). |
