# Spec: Views (`VIEW`)

- Status: Proposed
- Implements: ADR-0009 (PWA freshness: refresh on open and focus, cached shell)
- Related: cards (`docs/specs/cards.md`), projects (`docs/specs/projects.md`)
- Tests: browser tests (ADR-0011, Browser tests with Playwright in CI), recorded in `docs/tests/views.md`

What each tab shows. Card states and buttons are in the cards spec. Sections are ordered as written below;
inside a section, cards go **oldest first** (by when they entered that state), unless open decision D1 (manual
order) in the cards spec is kept.

## Layout

| Id | Requirement |
| --- | --- |
| VIEW-01 | The top of the screen has the title "Libreta", today's date in Spanish ("lunes 7 de diciembre"), the box to write something down (CARD-01) and the search box (CARD-20). Below them, the tabs: **Inbox, Hoy, Esta semana, Pila, Proyectos, Archivo**. |
| VIEW-02 | Each tab except Proyectos and Archivo shows how many cards it holds (no number when it is 0). |
| VIEW-03 | The app reopens on the tab that was open last time on that device. |
| VIEW-04 | A tab with nothing to show explains what goes there (e.g. Inbox: "Inbox vacío. Lo que anotes arriba cae acá."). |
| VIEW-05 | Usable at 360 px width (a phone), in light and dark mode, in Spanish. |

## Tabs

| Id | Requirement |
| --- | --- |
| VIEW-06 | **Inbox**: every Inbox card in one list. |
| VIEW-07 | **Hoy**: first "Atrasadas" (this-week cards whose day has passed, oldest day first), then a section titled with today's name ("Lunes 7") with today's cards. |
| VIEW-08 | **Esta semana**: the this-week cards that are not in Hoy: one section per coming day with cards ("Martes 8 · mañana", "Miércoles 9"…), then "Cuando pueda" (no day). When Hoy has cards, a line at the top says "Lo de hoy está en Hoy (N)" and links to it. |
| VIEW-09 | **Pila**: every Pila card in one list. |
| VIEW-10 | **Proyectos**: see the projects spec. |
| VIEW-11 | **Archivo**: "Referencia" (all references, newest first), then "Hecho y descartado" (the last 40, most recently changed first). |
| VIEW-12 | **Projects counter** in the top right corner of Esta semana and Pila: see PRJ-13 and PRJ-14 in the projects spec. |

## Freshness

| Id | Requirement |
| --- | --- |
| VIEW-13 | Opening the app shows at once the cards seen last time (kept on the device) and then refreshes them from the server. It refreshes again whenever the app comes back to the front. It is not live: something Claude changes appears when you come back to the app (ADR-0009). |
| VIEW-14 | While a card is being edited, a refresh does not interrupt the edit; the list updates when the edit ends. |
