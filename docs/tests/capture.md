# Tests: Capture (`CAP`)

Spec: `docs/specs/capture.md` (installing, sharing from Android, writing without connection). File:
`e2e/capture.spec.ts`, browser tests (Playwright, ADR-0011) against the test-only Worker (`e2e/worker.ts`).

| Requirement | Test | What it proves |
| --- | --- | --- |
| CAP-01: installable | `CAP-01 has what Chrome needs to offer installing it` | Manifest named Libreta, standalone, 192/512 and maskable icons that load, a registered service worker |
| CAP-02: in Android's share sheet | `CAP-02 the manifest asks to be a share target for text and links` | The manifest declares a GET share target with title, text and url. That Android lists it is checked once on the phone |
| CAP-03: a share becomes an Inbox card | `CAP-03 sharing a title and a link creates an Inbox card and opens the Inbox`, `CAP-03 shared text with a link inside: the text without the link, the link under it`, `CAP-03 a share with only a link is named after the site` | Whatever tab was open, the Inbox opens with "Guardado en el Inbox"; the address is cleaned so a reload does not share again |
| CAP-04: no duplicate shares | `CAP-04 sharing the same thing twice within a minute creates one card` | The second share says "Ya estaba en el Inbox" and the server has one card |
| CAP-05: opens offline | `CAP-05 without connection the app still opens with the cards seen last time` | The shell and the last cards load with no network |
| CAP-06: offline writing queue | `CAP-06 a card written offline is kept, marked pending, and sent when back online`, `CAP-06 sharing without connection is kept and sent when back online` | A pending card survives a reload and reaches the server once, when back online (ADR-0007), and a message says how many were sent; sharing uses the same queue |
| CAP-07: other actions offline | `CAP-07 without connection, moving, editing and marking done are off and say so` | Buttons, checkbox, day selector and inline edit are off and the card says "Sin conexión"; writing down stays on; nothing reaches the server |
| CAP-08: creating projects offline | `CAP-08 a project created offline is kept, marked pending, and sent when back online`, `CAP-08 a sub-project created offline is sent under its parent`, `CAP-08 a name taken while offline is not created and a notice says so`, `CAP-08 a repeated name is refused at once, pending projects included` | The project shows at once, survives a reload, reaches the server once and cannot be opened while pending; sub-projects keep their parent; a name clash creates nothing and is told |
