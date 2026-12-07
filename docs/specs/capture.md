# Spec: Capture from Android and offline (`CAP`)

- Status: Proposed
- Implements: ADR-0007 (Idempotent creation with client-generated ids), ADR-0009 (PWA freshness: refresh on open
  and focus, cached shell; offline queue for creations)
- Related: cards (`docs/specs/cards.md`)
- Tests: browser tests (ADR-0011, Browser tests with Playwright in CI), recorded in `docs/tests/capture.md`; CAP-01
  and CAP-02 also checked once by Joaquin on the phone

Writing something down must work from anywhere, fast: from any Android app through "Compartir", and without
connection. Joaquin rated sharing from Android "súper importante" (2026-12-07).

## Install

| Id | Requirement |
| --- | --- |
| CAP-01 | **Installable on Android**: Chrome offers "Instalar app"; once installed, the Libreta has its own icon and opens full screen, without Chrome's address bar. |

## Share from other apps

| Id | Requirement |
| --- | --- |
| CAP-02 | Once installed, the **Libreta appears in Android's share sheet** ("Compartir") of any app that shares text or links: Chrome, LinkedIn, YouTube, Instagram… |
| CAP-03 | Sharing creates an **Inbox card**: its text is the shared title (or the shared text, without the link), and the shared link goes to its links (as CARD-02). When the share carries only a link, the text is the site's name. The Libreta opens on the Inbox and says "Guardado en el Inbox". |
| CAP-04 | Sharing the same thing twice in a row (same text and link, within a minute) creates one card, not two. |

## Without connection

| Id | Requirement |
| --- | --- |
| CAP-05 | Without connection, the app still opens and shows the cards seen last time. |
| CAP-06 | Without connection, writing something down (CARD-01) or sharing (CAP-03) still works: the new card shows at once, marked "Pendiente de envío", and is kept on the device, even if the app is closed. When the connection returns it is sent and the mark disappears; a notice says how many were sent. A retry never duplicates a card (ADR-0007). |
| CAP-07 | Without connection, everything else (moving, editing, marking done) is not available: the buttons say "Sin conexión" and nothing is lost or half-saved. |
| CAP-08 | Without connection, **creating a project** (PRJ-01: the box in Proyectos or "Nuevo subproyecto") still works, like writing down a card (CAP-06): the project shows at once in the tree, marked "Pendiente de envío", and is kept on the device, even if the app is closed. When the connection returns, waiting projects are sent before waiting cards, the mark disappears and the notice counts them too. A retry never duplicates a project (ADR-0007). A name a sibling already has is refused at once, pending ones included (PRJ-05); if a sibling took the name while offline, the project is not created and a notice says so. Until it is sent, a pending project cannot be opened, edited or chosen for a card. |
