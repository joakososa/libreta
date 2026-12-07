# Tests: Capture (`CAP`)

Spec: `docs/specs/capture.md` (installing, sharing from Android, writing without connection). File:
`e2e/capture.spec.ts`, browser tests (Playwright, ADR-0011) against the test-only Worker (`e2e/worker.ts`).

| Requirement | Test | What it proves |
| --- | --- | --- |
| CAP-01: installable | `CAP-01 has what Chrome needs to offer installing it` | Manifest named Libreta, standalone, 192/512 and maskable icons that load, a registered service worker |
| CAP-02 to CAP-04: Android share target | Not covered yet | Come with the capture PR (plan PR 6) |
| CAP-05: opens offline | `CAP-05 without connection the app still opens with the cards seen last time` | The shell and the last cards load with no network |
| CAP-06: offline writing queue | `CAP-06 a card written offline is kept, marked pending, and sent when back online` | A pending card survives a reload and reaches the server once, when back online (ADR-0007) |
| CAP-07: other actions offline | Not covered yet | Comes with the capture PR (plan PR 6) |
