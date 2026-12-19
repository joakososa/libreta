-- Repeating cards (CARD-42, CARD-43; ADR-0016, Repeating cards create the next one when they are done).
-- repeat_json: the rule { every, unit, weekdays?, monthDay? } as JSON, or NULL; only on open cards with a day
-- (enforced in code). repeat_of: for a repetition the server created, the id of the card it came from.

ALTER TABLE cards ADD COLUMN repeat_json TEXT;
ALTER TABLE cards ADD COLUMN repeat_of TEXT;

CREATE INDEX cards_repeat_of ON cards (repeat_of);
