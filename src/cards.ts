// Data access for `cards` (rules CARD-25 to CARD-32 in docs/specs/cards.md; contract docs/openapi.yaml). Shared by the HTTP API (actor "pwa") and, later, the MCP
// tools (actor "mcp") and the import script (actor "script"), so the rules hold whoever writes.

import { auditIfChanged, type Actor } from "./core/audit";
import { uuidV5 } from "./core/uuid";
import { isUuid, projectExists } from "./projects";

export const TEXT_MAX = 500;
export const NOTE_MAX = 5000;
export const LINKS_MAX = 20;
export const URL_MAX = 2000;
export const TITLE_MAX = 200;

export const STATES = ["inbox", "week", "backlog", "reference", "done", "discarded"] as const;
export type CardState = (typeof STATES)[number];
/** States a card can be created in: a card is never created already done or discarded (CARD-25). */
const CREATE_STATES: readonly CardState[] = ["inbox", "week", "backlog", "reference"];

/** CARD-42: how a card repeats. `weekdays` (1 = Monday … 7 = Sunday) only with `week`; `monthDay` only with `month`. */
export interface Repeat {
  every: number;
  unit: "day" | "week" | "month" | "year";
  weekdays?: number[];
  monthDay?: number;
}
const UNITS = ["day", "week", "month", "year"] as const;

/** Fixed namespace for the ids of the repetitions the server creates (CARD-43). Never change it. */
export const REPEAT_NAMESPACE = "3c9e2a71-8d4b-4f60-b5a2-71e0c4d9f816";

export interface Link {
  url: string;
  title: string;
}

export interface Card {
  id: string;
  text: string;
  note: string;
  links: Link[];
  projectId: string | null;
  state: CardState;
  stateSince: string;
  day: string | null;
  time: string | null;
  dueDate: string | null;
  position: number | null;
  repeat: Repeat | null;
  repeatOf: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

interface CardRow {
  id: string;
  text: string;
  note: string;
  links_json: string;
  project_id: string | null;
  state: CardState;
  state_since: string;
  day: string | null;
  time: string | null;
  due_date: string | null;
  position: number | null;
  repeat_json: string | null;
  repeat_of: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

const fromRow = (row: CardRow): Card => ({
  id: row.id,
  text: row.text,
  note: row.note,
  links: JSON.parse(row.links_json) as Link[],
  projectId: row.project_id,
  state: row.state,
  stateSince: row.state_since,
  day: row.day,
  time: row.time,
  dueDate: row.due_date,
  position: row.position,
  repeat: row.repeat_json === null ? null : (JSON.parse(row.repeat_json) as Repeat),
  repeatOf: row.repeat_of,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  version: row.version,
});

export type CardResult =
  | { ok: true; value: Card; created?: boolean; next?: Card }
  | { ok: false; error: "invalid"; message: string }
  | { ok: false; error: "not_found" }
  | { ok: false; error: "conflict"; current: Card };

const invalid = (message: string): CardResult => ({ ok: false, error: "invalid", message });

// ---- Validation -------------------------------------------------------------------------------------------------

class Invalid extends Error {}
const fail = (message: string): never => {
  throw new Invalid(message);
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
const HTTP_URL = /^https?:\/\/\S+$/i;
const URL_IN_TEXT = /https?:\/\/\S+/gi;

function text(value: unknown): string {
  if (typeof value !== "string") return fail("text must be a string");
  const trimmed = value.trim();
  if (trimmed === "") fail("text cannot be empty");
  return trimmed;
}

function checkTextLength(value: string): string {
  if (value.length > TEXT_MAX) fail(`text is longer than ${TEXT_MAX} characters`);
  return value;
}

function note(value: unknown): string {
  if (typeof value !== "string") return fail("note must be a string");
  const trimmed = value.trim();
  if (trimmed.length > NOTE_MAX) fail(`note is longer than ${NOTE_MAX} characters`);
  return trimmed;
}

function link(value: unknown): Link {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return fail("each link must be an object");
  const { url, title } = value as { url?: unknown; title?: unknown };
  if (typeof url !== "string" || !HTTP_URL.test(url.trim())) return fail("each link needs an http(s) url");
  if (url.trim().length > URL_MAX) fail(`a link url is longer than ${URL_MAX} characters`);
  if (title !== undefined && typeof title !== "string") fail("a link title must be a string");
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (cleanTitle.length > TITLE_MAX) fail(`a link title is longer than ${TITLE_MAX} characters`);
  return { url: url.trim(), title: cleanTitle };
}

function links(value: unknown): Link[] {
  if (!Array.isArray(value)) return fail("links must be a list");
  const list = value.map(link);
  return checkLinksCount(list);
}

function checkLinksCount(list: Link[]): Link[] {
  if (list.length > LINKS_MAX) fail(`a card has at most ${LINKS_MAX} links`);
  return list;
}

function state(value: unknown, allowed: readonly CardState[] = STATES): CardState {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) {
    return fail(`state must be one of: ${allowed.join(", ")}`);
  }
  return value as CardState;
}

function date(value: unknown, field: string): string {
  const m = typeof value === "string" ? DATE.exec(value) : null;
  if (!m) return fail(`${field} must be a date YYYY-MM-DD`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    fail(`${field} is not a real date`);
  }
  return value as string;
}

const nullableDate = (value: unknown, field: string) => (value === null ? null : date(value, field));

function time(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !TIME.test(value)) return fail("time must be HH:MM (00:00 to 23:59)");
  return value;
}

function position(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    return fail("position must be an integer >= 0 or null");
  }
  return value;
}

function projectId(value: unknown): string | null {
  if (value === null) return null;
  if (!isUuid(value)) return fail("projectId must be a project id or null");
  return value.toLowerCase();
}

/** CARD-42: a repeat rule, normalised (weekdays in order). */
function repeat(value: unknown): Repeat | null {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return fail("repeat must be an object or null");
  const { every, unit, weekdays, monthDay, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) fail(`repeat cannot have: ${Object.keys(rest).join(", ")}`);
  if (typeof every !== "number" || !Number.isInteger(every) || every < 1 || every > 99) fail("repeat.every must be an integer 1 to 99");
  if (typeof unit !== "string" || !(UNITS as readonly string[]).includes(unit)) fail(`repeat.unit must be one of: ${UNITS.join(", ")}`);
  const out: Repeat = { every: every as number, unit: unit as Repeat["unit"] };
  if (unit === "week") {
    const ok =
      Array.isArray(weekdays) &&
      weekdays.length > 0 &&
      weekdays.every((d) => Number.isInteger(d) && d >= 1 && d <= 7) &&
      new Set(weekdays).size === weekdays.length;
    if (!ok) fail("repeat.weekdays must be one or more different days 1 (Monday) to 7 (Sunday)");
    out.weekdays = [...(weekdays as number[])].sort((a, b) => a - b);
  } else if (weekdays !== undefined) fail("repeat.weekdays is only for unit week");
  if (unit === "month") {
    if (typeof monthDay !== "number" || !Number.isInteger(monthDay) || monthDay < 1 || monthDay > 31) {
      fail("repeat.monthDay must be an integer 1 to 31");
    }
    out.monthDay = monthDay as number;
  } else if (monthDay !== undefined) fail("repeat.monthDay is only for unit month");
  return out;
}

function stateSince(value: unknown, now: Date): string {
  if (typeof value !== "string" || !ISO_TIME.test(value) || Number.isNaN(Date.parse(value))) {
    return fail("stateSince must be an ISO 8601 time");
  }
  const at = new Date(value);
  if (at.getTime() > now.getTime()) fail("stateSince cannot be in the future");
  return at.toISOString();
}

const siteName = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return url;
  }
};

/** CARD-27: links written inside the text are moved to the card's links. */
function splitLinks(raw: string): { text: string; found: Link[] } {
  const found = (raw.match(URL_IN_TEXT) ?? []).map((url) => link({ url }));
  if (found.length === 0) return { text: raw, found };
  const rest = raw.replace(URL_IN_TEXT, " ").replace(/\s+/g, " ").trim();
  return { text: rest === "" ? siteName(found[0]!.url) : rest, found };
}

/** The field rules above, for the import script (docs/migrations/0001-libreta-artifact.md, MIG-02/MIG-03), so
 * imported cards obey exactly what the API enforces. Each throws on a value the API would refuse. */
export const cardRules = { text, checkTextLength, note, link, links: checkLinksCount, date, time, position, splitLinks };

// ---- Days ---------------------------------------------------------------------------------------------------------

/** Argentina is UTC-3 all year (no daylight saving), so its midnight is 03:00 UTC. */
const ART_OFFSET_MS = 3 * 3600_000;

/** Today's date in Argentina, YYYY-MM-DD (CARD-11). */
export const todayIn = (now: Date): string => new Date(now.getTime() - ART_OFFSET_MS).toISOString().slice(0, 10);

/** The date `n` days after `day` (YYYY-MM-DD; `n` may be negative). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** 00:00 in Argentina of `day`, as an ISO time. */
const artMidnight = (day: string): string => `${day}T03:00:00.000Z`;

/** CARD-26: a day within the next 7 days (today included, or already passed) is this week's; a later one waits in
 * the Pila, scheduled. */
const isNear = (day: string, today: string): boolean => day <= addDays(today, 6);

/**
 * CARD-35 (ADR-0015, Scheduled cards enter the week when read): how a stored card reads at `now`. A Pila card whose
 * day has come within the next 7 days is a this-week card, its days in stage counted from 00:00 of the first day it
 * was within them (or from when it was scheduled, if later), at the end of its section. Every other card reads as
 * stored. Pure, so every reader (API, MCP, the read before a write) sees the same card.
 */
export function asOf(card: Card, now: Date): Card {
  if (card.state !== "backlog" || card.day === null || !isNear(card.day, todayIn(now))) return card;
  const entered = artMidnight(addDays(card.day, -6));
  return { ...card, state: "week", stateSince: card.stateSince > entered ? card.stateSince : entered, position: null };
}

/** ISO weekday of a date: 1 = Monday … 7 = Sunday. */
const isoWeekday = (day: string): number => new Date(`${day}T12:00:00Z`).getUTCDay() || 7;

const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/** `day` of the month `months` after the month of `from`, or the month's last day if it has no such day. */
function monthDate(from: string, months: number, day: number): string {
  const [y, m] = from.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, last));
  return first.toISOString().slice(0, 10);
}

/**
 * CARD-39 (ADR-0016): the day of the next repetition: the first date the rule gives after `from` (the done card's
 * day) and not before `today`, so a late repetition never creates overdue copies.
 */
export function nextOccurrence(rule: Repeat, from: string, today: string): string {
  const ok = (day: string) => day > from && day >= today;
  switch (rule.unit) {
    case "day": {
      const skip = Math.max(1, Math.ceil(daysBetween(from, today) / rule.every));
      return addDays(from, skip * rule.every);
    }
    case "week": {
      // Weeks start on Monday; the cycle counts from the week of `from`.
      const anchor = addDays(from, 1 - isoWeekday(from));
      let day = addDays(from, 1);
      if (today > day) day = today;
      for (;;) {
        const week = Math.floor(daysBetween(anchor, day) / 7);
        if (week % rule.every === 0 && rule.weekdays!.includes(isoWeekday(day)) && ok(day)) return day;
        // Jump to the next week of the cycle when this week is not one.
        day = week % rule.every === 0 ? addDays(day, 1) : addDays(anchor, (week + rule.every - (week % rule.every)) * 7);
      }
    }
    case "month":
    case "year": {
      const months = rule.unit === "month" ? rule.every : rule.every * 12;
      const dayOfMonth = rule.unit === "month" ? rule.monthDay! : Number(from.slice(8));
      for (let k = rule.unit === "month" ? 0 : 1; ; k++) {
        const day = monthDate(from, k * months, dayOfMonth);
        if (ok(day)) return day;
      }
    }
  }
}

// ---- Reads ------------------------------------------------------------------------------------------------------

/** Every card, in any state, oldest first (listCards in docs/openapi.yaml), as it reads at `now` (CARD-35). */
export async function listCards(db: D1Database, now: Date = new Date()): Promise<Card[]> {
  const { results } = await db.prepare("SELECT * FROM cards ORDER BY created_at, id").all<CardRow>();
  return results.map((row) => asOf(fromRow(row), now));
}

/** One card as it reads at `now` (CARD-35). */
export async function getCard(db: D1Database, id: string, now: Date = new Date()): Promise<Card | null> {
  const row = await db.prepare("SELECT * FROM cards WHERE id = ?").bind(id).first<CardRow>();
  return row ? asOf(fromRow(row), now) : null;
}

// ---- Writes -----------------------------------------------------------------------------------------------------

export interface CreateInput {
  id?: unknown;
  text?: unknown;
  note?: unknown;
  links?: unknown;
  state?: unknown;
  day?: unknown;
  time?: unknown;
  dueDate?: unknown;
  projectId?: unknown;
  repeat?: unknown;
}

/**
 * Creates a card (CARD-25 to CARD-28). Idempotent by id: retrying the same creation returns the existing card
 * instead of creating a duplicate (ADR-0007).
 */
export async function createCard(
  db: D1Database,
  input: CreateInput,
  actor: Actor,
  now: Date = new Date(),
): Promise<CardResult> {
  let card: Card;
  try {
    let id: string;
    if (input.id === undefined) id = crypto.randomUUID();
    else if (typeof input.id === "string" && UUID.test(input.id)) id = input.id.toLowerCase();
    else return invalid("id must be a UUID");

    const split = splitLinks(text(input.text));
    const sentState = input.state === undefined ? "inbox" : state(input.state, CREATE_STATES);
    const day = input.day === undefined ? null : nullableDate(input.day, "day");
    const cardTime = input.time === undefined ? null : time(input.time);
    const cardRepeat = input.repeat === undefined ? null : repeat(input.repeat);
    checkDayAndTime(sentState, day, cardTime);
    checkRepeat(sentState, day, cardRepeat);
    const cardState = placeByDay(sentState, day, todayIn(now));
    const ts = now.toISOString();
    card = {
      id,
      text: checkTextLength(split.text),
      note: input.note === undefined ? "" : note(input.note),
      links: checkLinksCount([...(input.links === undefined ? [] : links(input.links)), ...split.found]),
      projectId: input.projectId === undefined ? null : projectId(input.projectId),
      state: cardState,
      stateSince: ts,
      day,
      time: cardTime,
      dueDate: input.dueDate === undefined ? null : nullableDate(input.dueDate, "dueDate"),
      position: null,
      repeat: cardRepeat,
      repeatOf: null,
      createdAt: ts,
      updatedAt: ts,
      version: 1,
    };
  } catch (error) {
    if (error instanceof Invalid) return invalid(error.message);
    throw error;
  }
  if (card.projectId !== null && !(await projectExists(db, card.projectId))) return invalid("projectId: unknown project");

  const [insert] = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO cards (id, text, note, links_json, state, state_since, day, time, due_date, position,
           project_id, repeat_json, repeat_of, created_at, updated_at, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      )
      .bind(...rowValues(card), card.createdAt, card.updatedAt),
    auditIfChanged(db, {
      changedAt: card.createdAt,
      actor,
      operation: "create",
      entity: "cards",
      entityId: card.id,
      before: null,
      after: card,
    }),
  ]);

  if (insert?.meta.changes === 1) return { ok: true, value: card, created: true };

  // The id already existed: a retry of the same creation is fine, anything else is a conflict.
  const existing = await getCard(db, card.id);
  if (existing && existing.text === card.text) return { ok: true, value: existing, created: false };
  if (existing) return { ok: false, error: "conflict", current: existing };
  return { ok: false, error: "not_found" };
}

/** CARD-26: only open cards (Inbox, this week, Pila) have a day, and a time needs a day. */
function checkDayAndTime(cardState: CardState, day: string | null, cardTime: string | null) {
  if (day !== null && !OPEN_STATES.includes(cardState)) fail("a reference, done or discarded card has no day");
  if (cardTime !== null && day === null) fail("a time needs a day");
}

const OPEN_STATES: readonly CardState[] = ["inbox", "week", "backlog"];

/** CARD-42: a repeating card is open and has a day to count from. */
function checkRepeat(cardState: CardState, day: string | null, rule: Repeat | null) {
  if (rule === null) return;
  if (!OPEN_STATES.includes(cardState)) fail("a reference, done or discarded card does not repeat");
  if (day === null) fail("a repeating card needs a day");
}

/** CARD-26: an open card with a day is in this week if the day is near, and scheduled in the Pila if it is later. */
function placeByDay(cardState: CardState, day: string | null, today: string): CardState {
  if (day === null || !OPEN_STATES.includes(cardState)) return cardState;
  return isNear(day, today) ? "week" : "backlog";
}

const EDITABLE = [
  "text",
  "note",
  "links",
  "projectId",
  "state",
  "stateSince",
  "day",
  "time",
  "dueDate",
  "position",
  "repeat",
] as const;

/** Partial update with optimistic concurrency (CARD-26, CARD-29 to CARD-31). There is no delete: discarding is a state. */
export async function updateCard(
  db: D1Database,
  id: string,
  input: Record<string, unknown>,
  actor: Actor,
  now: Date = new Date(),
): Promise<CardResult> {
  if (typeof input.version !== "number" || !Number.isInteger(input.version)) {
    return invalid("version (integer) is required");
  }
  const keys = Object.keys(input).filter((k) => k !== "version");
  const notEditable = keys.filter((k) => !(EDITABLE as readonly string[]).includes(k));
  if (notEditable.length > 0) return invalid(`cannot change: ${notEditable.join(", ")}`);
  if (keys.length === 0) return invalid("nothing to change");
  const has = (k: (typeof EDITABLE)[number]) => k in input;

  // Validate everything before reading, so invalid input never depends on the stored card.
  let patch: Partial<Card>;
  try {
    patch = {};
    if (has("text")) patch.text = checkTextLength(text(input.text));
    if (has("note")) patch.note = note(input.note);
    if (has("links")) patch.links = links(input.links);
    if (has("state")) patch.state = state(input.state);
    if (has("stateSince")) patch.stateSince = stateSince(input.stateSince, now);
    if (has("day")) patch.day = nullableDate(input.day, "day");
    if (has("time")) patch.time = time(input.time);
    if (has("dueDate")) patch.dueDate = nullableDate(input.dueDate, "dueDate");
    if (has("position")) patch.position = position(input.position);
    if (has("projectId")) patch.projectId = projectId(input.projectId);
    if (has("repeat")) patch.repeat = repeat(input.repeat);
  } catch (error) {
    if (error instanceof Invalid) return invalid(error.message);
    throw error;
  }
  if (patch.projectId && !(await projectExists(db, patch.projectId))) return invalid("projectId: unknown project");

  // CARD-35: the write starts from the card as it reads now, so what is stored is what everyone already saw.
  const before = await getCard(db, id, now);
  if (!before) return { ok: false, error: "not_found" };
  if (before.version !== input.version) return { ok: false, error: "conflict", current: before };

  const ts = now.toISOString();
  const sentState = patch.state ?? before.state;
  const open = OPEN_STATES.includes(sentState);

  // CARD-26 / CARD-36: moving to another state without sending a day clears the day ("Volver a la Pila");
  // a closed card has no day.
  let day: string | null;
  if (has("day")) day = patch.day!;
  else if (!open || sentState !== before.state) day = null;
  else day = before.day;
  // CARD-31: a new day clears the time unless a time comes with it.
  const cardTime = has("time") ? patch.time! : day !== before.day ? null : before.time;
  // CARD-42: a closed card does not repeat; sending a repeat with a closed state is refused.
  const cardRepeat = has("repeat") ? patch.repeat! : open ? before.repeat : null;
  try {
    checkDayAndTime(sentState, day, cardTime);
    checkRepeat(sentState, day, cardRepeat);
  } catch (error) {
    if (error instanceof Invalid) return invalid(error.message);
    throw error;
  }
  const nextState = placeByDay(sentState, day, todayIn(now));
  const stateChanged = nextState !== before.state;
  const dayChanged = day !== before.day;

  const after: Card = {
    ...before,
    text: patch.text ?? before.text,
    note: patch.note ?? before.note,
    links: patch.links ?? before.links,
    projectId: has("projectId") ? patch.projectId! : before.projectId,
    state: nextState,
    // CARD-30: a state change restarts the days in stage, unless the caller says when (Deshacer).
    stateSince: patch.stateSince ?? (stateChanged ? ts : before.stateSince),
    day,
    time: cardTime,
    dueDate: has("dueDate") ? patch.dueDate! : before.dueDate,
    repeat: cardRepeat,
    // CARD-31: a card that lands in another section goes to its end, unless a position comes with it.
    position: has("position") ? patch.position! : stateChanged || dayChanged ? null : before.position,
    updatedAt: ts,
    version: before.version + 1,
  };

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE cards SET text = ?, note = ?, links_json = ?, state = ?, state_since = ?, day = ?, time = ?,
           due_date = ?, position = ?, project_id = ?, repeat_json = ?, repeat_of = ?, updated_at = ?,
           version = version + 1
         WHERE id = ? AND version = ?`,
      )
      .bind(...rowValues(after).slice(1), ts, id, before.version),
    auditIfChanged(db, { changedAt: ts, actor, operation: "update", entity: "cards", entityId: id, before, after }),
  ];
  // The rest of the batch only applies if this card's own update did (someone else may have written first).
  const mainApplied = { sql: "EXISTS (SELECT 1 FROM cards WHERE id = ? AND version = ? AND updated_at = ?)", args: [id, after.version, ts] };

  // CARD-39, CARD-40, CARD-43: done, or discarded keeping the repeat, creates the next repetition.
  let next: Card | undefined;
  const closing = OPEN_STATES.includes(before.state) && (after.state === "done" || after.state === "discarded");
  const keepsRepeat = !has("repeat") || patch.repeat !== null;
  if (closing && before.repeat !== null && before.day !== null && keepsRepeat) {
    const made = await repetitionStatements(db, before, before.repeat, before.day, actor, now, mainApplied);
    statements.push(...made.statements);
    next = made.next;
  }
  // CARD-44: a card that leaves done (or discarded) back to an open state takes back the open card it created.
  if (!OPEN_STATES.includes(before.state) && OPEN_STATES.includes(after.state)) {
    const { results } = await db
      .prepare("SELECT * FROM cards WHERE repeat_of = ? AND state IN ('inbox', 'week', 'backlog')")
      .bind(id)
      .all<CardRow>();
    for (const row of results) statements.push(...discardStatements(db, asOf(fromRow(row), now), actor, now, mainApplied));
  }

  const [update] = await db.batch(statements);
  if (update?.meta.changes === 1) return { ok: true, value: after, ...(next ? { next } : {}) };

  // Someone else wrote between our read and our update.
  const current = await getCard(db, id);
  if (!current) return { ok: false, error: "not_found" };
  return { ok: false, error: "conflict", current };
}

/**
 * CARD-39, CARD-43 (ADR-0016): the statements that create the next repetition of `card` (same text, note, links,
 * project, repeat and time; no due date; placed by its day, CARD-26), with its audit row, when `when` holds. Its id
 * comes from the card's id and day, so a retry never makes two: if that card already exists and was discarded
 * (Deshacer, CARD-44), it is brought back instead; if it is open or done, nothing is written.
 */
async function repetitionStatements(
  db: D1Database,
  card: Card,
  rule: Repeat,
  day: string,
  actor: Actor,
  now: Date,
  when: { sql: string; args: unknown[] },
): Promise<{ statements: D1PreparedStatement[]; next?: Card }> {
  const ts = now.toISOString();
  const id = await uuidV5(`${card.id}/${day}`, REPEAT_NAMESPACE);
  const nextDay = nextOccurrence(rule, day, todayIn(now));
  const fresh = {
    text: card.text,
    note: card.note,
    links: card.links,
    projectId: card.projectId,
    state: placeByDay("week", nextDay, todayIn(now)),
    stateSince: ts,
    day: nextDay,
    time: card.time,
    dueDate: null,
    position: null,
    repeat: rule,
    repeatOf: card.id,
    updatedAt: ts,
  };
  const existing = await getCard(db, id, now);
  if (existing && existing.state !== "discarded") return { statements: [] };
  if (existing) {
    const next: Card = { ...existing, ...fresh, version: existing.version + 1 };
    return {
      next,
      statements: [
        db
          .prepare(
            `UPDATE cards SET text = ?, note = ?, links_json = ?, state = ?, state_since = ?, day = ?, time = ?,
               due_date = ?, position = ?, project_id = ?, repeat_json = ?, repeat_of = ?, updated_at = ?,
               version = version + 1
             WHERE id = ? AND version = ? AND ${when.sql}`,
          )
          .bind(...rowValues(next).slice(1), ts, id, existing.version, ...when.args),
        auditIfChanged(db, { changedAt: ts, actor, operation: "update", entity: "cards", entityId: id, before: existing, after: next }),
      ],
    };
  }
  const next: Card = { id, ...fresh, createdAt: ts, version: 1 };
  return {
    next,
    statements: [
      db
        .prepare(
          `INSERT OR IGNORE INTO cards (id, text, note, links_json, state, state_since, day, time, due_date, position,
             project_id, repeat_json, repeat_of, created_at, updated_at, version)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1 WHERE ${when.sql}`,
        )
        .bind(...rowValues(next), ts, ts, ...when.args),
      auditIfChanged(db, { changedAt: ts, actor, operation: "create", entity: "cards", entityId: id, before: null, after: next }),
    ],
  };
}

/** PRJ-39: the Inbox, this-week and Pila cards of these projects. */
export async function openCardsOf(db: D1Database, projectIds: string[]): Promise<Card[]> {
  if (projectIds.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT * FROM cards WHERE state IN ('inbox', 'week', 'backlog')
         AND project_id IN (${projectIds.map(() => "?").join(", ")}) ORDER BY created_at, id`,
    )
    .bind(...projectIds)
    .all<CardRow>();
  return results.map(fromRow);
}

/**
 * PRJ-39: the statements that discard one card (state, day and time as CARD-26, CARD-30 and CARD-31 say for any
 * change of state) with its audit row (CARD-32), for a caller's batch. `when` is a condition the caller's own
 * write must meet for the card to change.
 */
export function discardStatements(
  db: D1Database,
  card: Card,
  actor: Actor,
  now: Date,
  when: { sql: string; args: unknown[] },
): D1PreparedStatement[] {
  const ts = now.toISOString();
  const after: Card = {
    ...card,
    state: "discarded",
    stateSince: ts,
    day: null,
    time: null,
    position: null,
    repeat: null,
    updatedAt: ts,
    version: card.version + 1,
  };
  return [
    db
      .prepare(
        `UPDATE cards SET state = 'discarded', state_since = ?, day = NULL, time = NULL, position = NULL, repeat_json = NULL,
           updated_at = ?,
           version = version + 1
         WHERE id = ? AND version = ? AND ${when.sql}`,
      )
      .bind(ts, ts, card.id, card.version, ...when.args),
    auditIfChanged(db, { changedAt: ts, actor, operation: "update", entity: "cards", entityId: card.id, before: card, after }),
  ];
}

/** Column values from `id` to `repeat_of`, in the order the statements above list them. */
function rowValues(card: Card) {
  return [
    card.id,
    card.text,
    card.note,
    JSON.stringify(card.links),
    card.state,
    card.stateSince,
    card.day,
    card.time,
    card.dueDate,
    card.position,
    card.projectId,
    card.repeat === null ? null : JSON.stringify(card.repeat),
    card.repeatOf,
  ] as const;
}
