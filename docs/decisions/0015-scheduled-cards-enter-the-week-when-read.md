# ADR-0015: Scheduled cards enter the week when read, not by a job

- Status: Accepted (2026-12-18)
- Date: 2026-12-18

## Context
Until now a card could only have a day within the next 7 days, and only while in this week (CARD-11, CARD-26 as
first written). Joaquin asked for dates further ahead and for repeating cards (2026-12-18), whose next occurrence is
often weeks away. A card planned for 15 January waits in the Pila and must be in this week, for the app and for
Claude, from the moment its day is within the next 7 days (CARD-35), even if nobody opens the app. Something has to
account for time passing.

Options considered:
1. **A daily job** (Cloudflare Cron Trigger at 00:05) moves those cards to `week` and audits each move as `cron`.
   Needs a trigger and a `scheduled` handler; leaves a gap of minutes after midnight; if a run fails, cards stay in
   the Pila until the next one; adds one audit row per card for something nobody did.
2. **The app moves them** when it opens. Claude, reading through the connector, sees a stale state until then, and
   two devices can race to move the same card.
3. **The server computes it when reading.** Every read of a card already goes through one place in `src/cards.ts`
   (`listCards`, `getCard`, and the read inside `updateCard`), which serves the API and the MCP tools alike. One
   function there returns a Pila card whose day is within the next 7 days as a this-week card.

Discussed with Joaquin on 2026-12-18: the job is not necessary, since all readers share that path.

## Decision
- Option 3. A pure function `asOf(card, now)` is applied to every card the server reads. For a `backlog` card whose
  `day` is within the next 7 days (Argentina time), it returns `state: "week"`, `stateSince` = 00:00 of the first day
  the card was within them (day − 6), or the stored `stateSince` if later, and `position: null` (end of its section).
  Every other card is returned as stored.
- Writes keep the same rule (CARD-26: the day decides between this week and the Pila), so a write stores what the
  reader saw; time passing is the only thing `asOf` covers.
- `updateCard` applies `asOf` before comparing, so a change to such a card (mark done, "Volver a la Pila", a new day)
  behaves exactly as for a stored this-week card, and the first write stores the derived state.
- No Cron Trigger, no `scheduled` handler, no `cron` audit actor.

## Consequences
- The app, the connector and their filters (e.g. `states: ["week"]`) all see the same thing with no extra code.
- Exact at 00:00; nothing runs at night, so nothing can fail at night.
- No audit row when a card enters the week by date: nobody changed it, time passed.
- The raw `cards` table can say `backlog` for a card every reader sees in this week, until its next write. This only
  shows in hand-run SQL or a raw backup; anything reading through the Worker gets the derived state.
- Tests pass a fixed `now` to `asOf` and to the routes, so "today" never depends on the clock.
