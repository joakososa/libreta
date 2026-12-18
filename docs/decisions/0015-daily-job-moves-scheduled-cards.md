# ADR-0015: A daily job moves scheduled cards into the week

- Status: Proposed
- Date: 2026-12-18

## Context
Until now a card could only have a day within the next 7 days, and only while in this week (CARD-11, CARD-26 as
first written). Joaquin asked for dates further ahead ("not only for next week and not only as a due date") and for
repeating cards ("every week", "every 1st of the month"), whose next occurrence is often weeks away (2026-12-18).
A card planned for 15 January should wait in the Pila and show up in Esta semana by itself once its day is within
the next 7 days. Something has to make that move when time passes, even if nobody opens the app.

Options considered:
1. **The app moves them** when it opens. Claude, reading through the connector, would see a stale state until the
   app is opened; and two devices could race to move the same card.
2. **Views compute it**: a Pila card with a near day is *shown* in Esta semana without changing its state. The
   state in the database would no longer say where a card is, and every reader (app, MCP, report) would need the
   same rule.
3. **A scheduled job in the Worker** (Cloudflare Cron Triggers) moves them once a day.

## Decision
- Option 3. A Cron Trigger runs every day at 00:05 Argentina time (`5 3 * * *` UTC) and moves every `backlog` card
  whose `day` is within the next 7 days to `week`, keeping its day (CARD-35).
- Each move is an ordinary change: new version, `stateSince` = now, end of its section, one `audit_log` row. The
  audit actor is a new value, **`cron`**, next to `pwa`, `mcp` and `script`.
- The same rule ("the day decides between this week and the Pila", CARD-26) is applied on every write too, so the job
  only covers the passage of time.
- The job is idempotent: running it again the same day moves nothing.

## Consequences
- `wrangler.jsonc` gains a `triggers.crons` entry and the Worker a `scheduled` handler (then `npm run types`).
- The job runs without an Access token: it is not an HTTP route, so the Access gate (ADR-0004) is not involved and
  nothing new is exposed.
- If a run fails, the next one catches up (it moves every card whose day is near, not only today's).
- `audit_log.actor` accepts `cron`; a migration widens its check if there is one.
