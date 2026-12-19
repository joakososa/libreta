// Data access for `cards` (rules CARD-25 to CARD-32 in docs/specs/cards.md; contract docs/openapi.yaml). Shared by the HTTP API (actor "pwa") and, later, the MCP
// tools (actor "mcp") and the import script (actor "script"), so the rules hold whoever writes.

import { auditIfChanged, type Actor } from "./core/audit";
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
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  version: row.version,
});

export type CardResult =
  | { ok: true; value: Card; created?: boolean }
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
    checkDayAndTime(sentState, day, cardTime);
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
           project_id, created_at, updated_at, version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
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
  try {
    checkDayAndTime(sentState, day, cardTime);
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
    // CARD-31: a card that lands in another section goes to its end, unless a position comes with it.
    position: has("position") ? patch.position! : stateChanged || dayChanged ? null : before.position,
    updatedAt: ts,
    version: before.version + 1,
  };

  const [update] = await db.batch([
    db
      .prepare(
        `UPDATE cards SET text = ?, note = ?, links_json = ?, state = ?, state_since = ?, day = ?, time = ?,
           due_date = ?, position = ?, project_id = ?, updated_at = ?, version = version + 1
         WHERE id = ? AND version = ?`,
      )
      .bind(...rowValues(after).slice(1), ts, id, before.version),
    auditIfChanged(db, { changedAt: ts, actor, operation: "update", entity: "cards", entityId: id, before, after }),
  ]);

  if (update?.meta.changes === 1) return { ok: true, value: after };

  // Someone else wrote between our read and our update.
  const current = await getCard(db, id);
  if (!current) return { ok: false, error: "not_found" };
  return { ok: false, error: "conflict", current };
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
    updatedAt: ts,
    version: card.version + 1,
  };
  return [
    db
      .prepare(
        `UPDATE cards SET state = 'discarded', state_since = ?, day = NULL, time = NULL, position = NULL, updated_at = ?,
           version = version + 1
         WHERE id = ? AND version = ? AND ${when.sql}`,
      )
      .bind(ts, ts, card.id, card.version, ...when.args),
    auditIfChanged(db, { changedAt: ts, actor, operation: "update", entity: "cards", entityId: card.id, before: card, after }),
  ];
}

/** Column values in table order, from `id` to `project_id`. */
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
  ] as const;
}
