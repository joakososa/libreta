# ADR-0016: Repeating cards create the next one when they are done

- Status: Accepted (2026-12-18)
- Date: 2026-12-18

## Context
Joaquin wants tasks that repeat ("todas las semanas", "todos los 1° de mes"), agreed on 2026-12-18. There are two
common models:
1. **Fixed schedule**: every occurrence appears on its date, done or not. Missed ones pile up.
2. **Next on completion**: one card at a time; marking it done creates the next one.

Joaquin chose the second ("Excelente", 2026-12-18): the next repetition is created when the previous one is marked
done.

## Decision
- A card may carry a `repeat` rule (`every` 1–99 of `day`, `week` on weekdays, `month` on a day of the month, or
  `year`) and must then have a day (CARD-42).
- **The server creates the next card** in the same transaction as the change that marks the card done (or discards
  it with "Saltear esta"), whoever writes: app, Claude through the connector, or a script (CARD-43). Its day is the
  first date the rule gives after the done card's day and not before today, so a late repetition never creates
  overdue copies. It copies text, note, links, project, repeat and time; not the due date.
- The new card's id is derived from the done card's id and day (a UUID v5), so a retried request never creates two
  (ADR-0007); its `repeatOf` names the card it came from.
- "Deshacer" (a done card going back to an open state) discards the card it created, if that one is still open
  (CARD-44). Nothing is deleted (ADR-0006).
- The next card lands in this week or, scheduled, in the Pila, by the day rule (CARD-26, ADR-0015).

## Consequences
- `cards` gains `repeat_json` and `repeat_of`; the OpenAPI contract gains `repeat` and `repeatOf` (ADR-0014).
- A change that marks a card done may write two cards; both are audited, each with its own row.
- The weekly report counts every done repetition (REP-03).
