// Spec: docs/specs/cards.md (server rules CARD-25 to CARD-32, and CARD-09) and the contract in docs/openapi.yaml
// (tests named after an operationId check what only the contract says). Test data is invented.

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { asOf } from "../src/cards";
import { call } from "./helpers";

type Link = { url: string; title: string };
type Card = {
  id: string;
  text: string;
  note: string;
  links: Link[];
  state: string;
  stateSince: string;
  day: string | null;
  time: string | null;
  dueDate: string | null;
  position: number | null;
  createdAt: string;
  updatedAt: string;
  version: number;
};

const auditRows = async (id: string) =>
  (await env.DB.prepare("SELECT * FROM audit_log WHERE entity_id = ? ORDER BY id").bind(id).all()).results;

const create = async (body: Record<string, unknown>) => {
  const res = await call("POST", "/api/cards", { body });
  expect(res.status).toBe(201);
  return res.body as Card;
};

const patch = (card: Pick<Card, "id">, body: Record<string, unknown>) =>
  call("PATCH", `/api/cards/${card.id}`, { body });

const tick = () => new Promise((r) => setTimeout(r, 5));

/** The date `offset` days from today in Argentina (UTC-3, no daylight saving), as YYYY-MM-DD. */
const artDay = (offset: number) => {
  const d = new Date(Date.now() - 3 * 3600_000);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

describe("create and list", () => {
  it("CARD-25 creates an Inbox card with trimmed text, version 1 and days counted from creation (201)", async () => {
    const id = crypto.randomUUID();
    const res = await call("POST", "/api/cards", { body: { id, text: "  Comprar yerba  " } });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      id,
      text: "Comprar yerba",
      note: "",
      links: [],
      state: "inbox",
      day: null,
      time: null,
      dueDate: null,
      position: null,
      version: 1,
    });
    expect(res.body.createdAt).toBe(res.body.updatedAt);
    expect(res.body.stateSince).toBe(res.body.createdAt);
  });

  it("CARD-25 generates a UUID when no id is sent and keeps the optional fields", async () => {
    const card = await create({
      text: "Llamar al plomero",
      note: " por la canilla ",
      links: [{ url: "https://example.com/plomeros" }],
      state: "backlog",
      dueDate: "2027-01-15",
    });
    expect(card.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(card).toMatchObject({
      note: "por la canilla",
      links: [{ url: "https://example.com/plomeros", title: "" }],
      state: "backlog",
      dueDate: "2027-01-15",
    });
  });

  it("CARD-26 creates a this-week card with a day and a time", async () => {
    const card = await create({ text: "Turno dentista", state: "week", day: "2026-12-09", time: "09:30" });
    expect(card).toMatchObject({ state: "week", day: "2026-12-09", time: "09:30" });
  });

  it.each([
    ["state done", { text: "x", state: "done" }],
    ["state discarded", { text: "x", state: "discarded" }],
    ["a time without a day", { text: "x", time: "10:00" }],
    ["a time on a this-week card without a day", { text: "x", state: "week", time: "10:00" }],
    ["a day on a reference card", { text: "x", state: "reference", day: "2026-12-09" }],
  ])("CARD-25 / CARD-26 refuses to create %s (400)", async (_label, body) => {
    expect((await call("POST", "/api/cards", { body })).status).toBe(400);
  });

  it("CARD-27 moves links out of the text into links, after the links sent", async () => {
    const card = await create({
      text: "Leer  https://example.com/a  sobre agentes https://example.org/b",
      links: [{ url: "https://example.net/first", title: "Primero" }],
    });
    expect(card.text).toBe("Leer sobre agentes");
    expect(card.links).toEqual([
      { url: "https://example.net/first", title: "Primero" },
      { url: "https://example.com/a", title: "" },
      { url: "https://example.org/b", title: "" },
    ]);
  });

  it("CARD-27 a text that is only a link becomes the site's name without www", async () => {
    const card = await create({ text: "https://www.example.com/watch?v=123" });
    expect(card.text).toBe("example.com");
    expect(card.links).toEqual([{ url: "https://www.example.com/watch?v=123", title: "" }]);
  });

  it("CARD-28 a repeated creation (same id, same text) returns 200 and the existing card", async () => {
    const id = crypto.randomUUID();
    await create({ id, text: "Ver https://example.com/v" });
    const retry = await call("POST", "/api/cards", { body: { id, text: "Ver https://example.com/v" } });
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ id, text: "Ver", version: 1 });
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM cards WHERE id = ?").bind(id).first("n");
    expect(count).toBe(1);
  });

  it("CARD-28 refuses to reuse an id for a different text (409 with the current card)", async () => {
    const id = crypto.randomUUID();
    await create({ id, text: "uno" });
    const res = await call("POST", "/api/cards", { body: { id, text: "otro" } });
    expect(res.status).toBe(409);
    expect(res.body.current).toMatchObject({ id, text: "uno" });
  });

  it("listCards lists every card in any state, oldest first", async () => {
    const older = await create({ text: "vieja" });
    await tick();
    const newer = await create({ text: "nueva", state: "reference" });
    await patch(older, { version: 1, state: "discarded" });
    const list = (await call("GET", "/api/cards")).body as Card[];
    const ids = list.map((c) => c.id);
    expect(ids).toContain(older.id);
    expect(ids.indexOf(older.id)).toBeLessThan(ids.indexOf(newer.id));
    expect(list.find((c) => c.id === older.id)?.state).toBe("discarded");
  });
});

describe("update", () => {
  it("CARD-29 changes only the fields sent: version + 1, updatedAt refreshed", async () => {
    const card = await create({ text: "v1", note: "nota", dueDate: "2027-02-01" });
    await tick();
    const res = await patch(card, { version: 1, text: " v2 ", links: [{ url: "https://example.com", title: "Ej" }] });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      text: "v2",
      note: "nota",
      dueDate: "2027-02-01",
      links: [{ url: "https://example.com", title: "Ej" }],
      version: 2,
      createdAt: card.createdAt,
    });
    expect(res.body.updatedAt > card.updatedAt).toBe(true);
  });

  it("updateCard null clears the due date and the position", async () => {
    const card = await create({ text: "x", dueDate: "2027-02-01" });
    const withPos = (await patch(card, { version: 1, position: 3 })).body as Card;
    expect(withPos.position).toBe(3);
    const res = await patch(card, { version: 2, dueDate: null, position: null });
    expect(res.body).toMatchObject({ dueDate: null, position: null });
  });

  it("CARD-29 refuses a stale version with 409 and the current card, changing nothing", async () => {
    const card = await create({ text: "v1" });
    await patch(card, { version: 1, text: "v2" });
    const stale = await patch(card, { version: 1, text: "pisada" });
    expect(stale.status).toBe(409);
    expect(stale.body.current).toMatchObject({ text: "v2", version: 2 });
    const row = await env.DB.prepare("SELECT text, version FROM cards WHERE id = ?").bind(card.id).first();
    expect(row).toEqual({ text: "v2", version: 2 });
  });

  it("CARD-30 changing state resets stateSince; other changes keep it", async () => {
    const card = await create({ text: "x", state: "backlog" });
    await tick();
    const edited = (await patch(card, { version: 1, text: "y", note: "n", dueDate: "2027-01-01" })).body as Card;
    expect(edited.stateSince).toBe(card.stateSince);
    await tick();
    const moved = (await patch(card, { version: 2, state: "week", day: "2026-12-10" })).body as Card;
    expect(moved.stateSince > card.stateSince).toBe(true);
    expect(moved.stateSince).toBe(moved.updatedAt);
    await tick();
    const otherDay = (await patch(card, { version: 3, day: "2026-12-11" })).body as Card;
    expect(otherDay.stateSince).toBe(moved.stateSince);
  });

  it("CARD-30 an explicit stateSince wins (Deshacer puts the card back as it was)", async () => {
    const card = await create({ text: "x", state: "backlog" });
    await tick();
    const done = (await patch(card, { version: 1, state: "done" })).body as Card;
    expect(done.stateSince > card.stateSince).toBe(true);
    const undone = (await patch(card, { version: 2, state: "backlog", stateSince: card.stateSince })).body as Card;
    expect(undone).toMatchObject({ state: "backlog", stateSince: card.stateSince });
  });

  it("CARD-26 leaving week clears day and time", async () => {
    const card = await create({ text: "x", state: "week", day: "2026-12-09", time: "18:00" });
    const res = await patch(card, { version: 1, state: "backlog" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: "backlog", day: null, time: null });
  });

  it.each([
    ["a time on a card without a day", { time: "10:00" }],
    ["a day while moving to reference", { state: "reference", day: "2026-12-09" }],
    ["a time while marking done", { state: "done", time: "10:00" }],
  ])("CARD-26 refuses %s (400)", async (_label, body) => {
    const card = await create({ text: "x", state: "backlog" });
    expect((await patch(card, { version: 1, ...body })).status).toBe(400);
  });

  it("CARD-26 a reference card cannot get a day (400)", async () => {
    const card = await create({ text: "x", state: "reference" });
    expect((await patch(card, { version: 1, day: artDay(2) })).status).toBe(400);
  });

  it("CARD-26 marking done or discarding clears the day and the time", async () => {
    const card = await create({ text: "x", state: "week", day: artDay(1), time: "09:00" });
    const res = await patch(card, { version: 1, state: "done" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: "done", day: null, time: null });
  });

  it("CARD-31 changing the day clears the time unless a time is sent", async () => {
    const card = await create({ text: "x", state: "week", day: "2026-12-09", time: "18:00" });
    const cleared = (await patch(card, { version: 1, day: "2026-12-10" })).body as Card;
    expect(cleared).toMatchObject({ day: "2026-12-10", time: null });
    const kept = (await patch(card, { version: 2, day: "2026-12-11", time: "08:15" })).body as Card;
    expect(kept).toMatchObject({ day: "2026-12-11", time: "08:15" });
    const sameDay = (await patch(card, { version: 3, day: "2026-12-11", note: "n" })).body as Card;
    expect(sameDay.time).toBe("08:15");
  });

  it("CARD-31 changing state or day sends the card to the end of its section unless a position is sent", async () => {
    const card = await create({ text: "x", state: "week", day: "2026-12-09" });
    await patch(card, { version: 1, position: 2 });
    expect((await patch(card, { version: 2, day: "2026-12-10" })).body.position).toBeNull();
    await patch(card, { version: 3, position: 4 });
    expect((await patch(card, { version: 4, state: "backlog" })).body.position).toBeNull();
    const undo = await patch(card, { version: 5, state: "week", day: "2026-12-10", position: 4 });
    expect(undo.body).toMatchObject({ state: "week", position: 4 });
    await patch(card, { version: 6, position: 1 });
    expect((await patch(card, { version: 7, text: "renamed" })).body.position).toBe(1);
  });

  it("updateCard answers 404 for an unknown card", async () => {
    const res = await call("PATCH", `/api/cards/${crypto.randomUUID()}`, { body: { version: 1, text: "x" } });
    expect(res.status).toBe(404);
  });

  it("CARD-09 there is no delete: DELETE answers 404 and the card stays", async () => {
    const card = await create({ text: "x" });
    expect((await call("DELETE", `/api/cards/${card.id}`)).status).toBe(404);
    const discarded = await patch(card, { version: 1, state: "discarded" });
    expect(discarded.body.state).toBe("discarded");
    expect(await env.DB.prepare("SELECT id FROM cards WHERE id = ?").bind(card.id).first()).not.toBeNull();
  });
});

describe("scheduled dates", () => {
  it.each([
    ["an Inbox card for in 3 days", "inbox", 3, "week"],
    ["a Pila card for today", "backlog", 0, "week"],
    ["a Pila card for in 6 days", "backlog", 6, "week"],
    ["a Pila card for a day that has passed", "backlog", -2, "week"],
    ["an Inbox card for in 7 days", "inbox", 7, "backlog"],
    ["a this-week card for in 10 days", "week", 10, "backlog"],
    ["a Pila card for in 40 days", "backlog", 40, "backlog"],
  ])("CARD-26 creating %s places it by the day", async (_label, state, offset, expected) => {
    const card = await create({ text: "x", state, day: artDay(offset as number) });
    expect(card).toMatchObject({ state: expected, day: artDay(offset as number) });
  });

  it("CARD-26 a scheduled card can have a time", async () => {
    const card = await create({ text: "Turno", state: "backlog", day: artDay(20), time: "10:00" });
    expect(card).toMatchObject({ state: "backlog", day: artDay(20), time: "10:00" });
  });

  it("CARD-26 giving a Pila card a near day moves it to this week, restarting its days and its place", async () => {
    const card = await create({ text: "x", state: "backlog" });
    await patch(card, { version: 1, position: 3 });
    await tick();
    const res = await patch(card, { version: 2, day: artDay(2) });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: "week", day: artDay(2), position: null });
    expect((res.body as Card).stateSince).not.toBe(card.stateSince);
  });

  it("CARD-26 / CARD-33 giving a this-week card a later day schedules it in the Pila, with its time", async () => {
    const card = await create({ text: "x", state: "week", day: artDay(1), time: "18:00" });
    const res = await patch(card, { version: 1, state: "backlog", day: artDay(15), time: "18:00" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: "backlog", day: artDay(15), time: "18:00", position: null });
    const later = await patch(card, { version: 2, day: artDay(9) });
    expect(later.body).toMatchObject({ state: "backlog", day: artDay(9), time: null });
  });

  it("CARD-26 a later day sent with state week still schedules the card in the Pila", async () => {
    const card = await create({ text: "x" });
    const res = await patch(card, { version: 1, state: "week", day: artDay(12) });
    expect(res.body).toMatchObject({ state: "backlog", day: artDay(12) });
  });

  it("CARD-26 / CARD-36 moving a card to another open state without a day clears the day and the time", async () => {
    const scheduled = await create({ text: "x", state: "backlog", day: artDay(20), time: "10:00" });
    const toWeek = await patch(scheduled, { version: 1, state: "week" });
    expect(toWeek.body).toMatchObject({ state: "week", day: null, time: null });
    const toPila = await patch(scheduled, { version: 2, state: "backlog" });
    expect(toPila.body).toMatchObject({ state: "backlog", day: null, time: null });
  });

  it("CARD-26 clearing a scheduled card's day keeps it in the Pila without a time", async () => {
    const card = await create({ text: "x", state: "backlog", day: artDay(20), time: "10:00" });
    const res = await patch(card, { version: 1, day: null });
    expect(res.body).toMatchObject({ state: "backlog", day: null, time: null });
  });
});

describe("scheduled cards enter the week when read", () => {
  const insertBacklog = async (day: string, stateSince: string) => {
    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO cards (id, text, note, links_json, state, state_since, day, time, due_date, position, project_id,
         created_at, updated_at, version)
       VALUES (?, 'Programada', '', '[]', 'backlog', ?, ?, NULL, NULL, 2, NULL, ?, ?, 1)`,
    )
      .bind(id, stateSince, day, stateSince, stateSince)
      .run();
    return id;
  };
  const read = async (id: string) => ((await call("GET", "/api/cards")).body as Card[]).find((c) => c.id === id);
  const midnight = (day: string) => `${day}T03:00:00.000Z`;
  const minusDays = (day: string, n: number) => {
    const d = new Date(`${day}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  };

  it("CARD-35 a stored Pila card whose day is near is read as a this-week card, days counted from the day it entered", async () => {
    const day = artDay(3);
    const id = await insertBacklog(day, "2026-01-05T12:00:00.000Z");
    expect(await read(id)).toMatchObject({
      state: "week",
      day,
      stateSince: midnight(minusDays(day, 6)),
      position: null,
      version: 1,
    });
  });

  it("CARD-35 a card scheduled after it would have entered keeps its own stateSince", async () => {
    const since = new Date(Date.now() - 60_000).toISOString();
    const id = await insertBacklog(artDay(6), since);
    expect(await read(id)).toMatchObject({ state: "week", stateSince: since });
  });

  it("CARD-35 a card whose day is still later stays scheduled in the Pila", async () => {
    const id = await insertBacklog(artDay(7), "2026-01-05T12:00:00.000Z");
    expect(await read(id)).toMatchObject({ state: "backlog", position: 2 });
  });

  it("CARD-35 a write on such a card starts from what was read and stores it", async () => {
    const day = artDay(1);
    const id = await insertBacklog(day, "2026-01-05T12:00:00.000Z");
    const res = await call("PATCH", `/api/cards/${id}`, { body: { version: 1, note: "n" } });
    expect(res.body).toMatchObject({ state: "week", stateSince: midnight(minusDays(day, 6)), note: "n", version: 2 });
    const row = await env.DB.prepare("SELECT state, state_since FROM cards WHERE id = ?").bind(id).first();
    expect(row).toEqual({ state: "week", state_since: midnight(minusDays(day, 6)) });
  });

  it("CARD-35 the card enters the week at 00:00 Argentina time of the day 6 days before its day", () => {
    const card = {
      id: crypto.randomUUID(),
      text: "x",
      note: "",
      links: [],
      projectId: null,
      state: "backlog" as const,
      stateSince: "2026-12-01T15:00:00.000Z",
      day: "2027-01-16",
      time: null,
      dueDate: null,
      position: 0,
      repeat: null,
      repeatOf: null,
      createdAt: "2026-12-01T15:00:00.000Z",
      updatedAt: "2026-12-01T15:00:00.000Z",
      version: 3,
    };
    expect(asOf(card, new Date("2027-01-10T02:59:59.999Z"))).toEqual(card);
    expect(asOf(card, new Date("2027-01-10T03:00:00.000Z"))).toEqual({
      ...card,
      state: "week",
      stateSince: "2027-01-10T03:00:00.000Z",
      position: null,
    });
    expect(asOf({ ...card, state: "inbox" }, new Date("2027-01-12T12:00:00Z")).state).toBe("inbox");
  });
});

describe("validation", () => {
  const link = (url: unknown, title?: unknown) => ({ url, ...(title === undefined ? {} : { title }) });

  it.each([
    ["body is an array", ["x"]],
    ["id not a UUID", { id: "abc", text: "x" }],
    ["text missing", {}],
    ["text not a string", { text: 5 }],
    ["text blank", { text: "   " }],
    ["text over 500 chars", { text: "x".repeat(501) }],
    ["note not a string", { text: "x", note: 1 }],
    ["note over 5000 chars", { text: "x", note: "n".repeat(5001) }],
    ["links not a list", { text: "x", links: "https://example.com" }],
    ["more than 20 links", { text: "x", links: Array.from({ length: 21 }, (_, i) => link(`https://e.com/${i}`)) }],
    ["link without url", { text: "x", links: [{ title: "t" }] }],
    ["link not http(s)", { text: "x", links: [link("ftp://example.com")] }],
    ["link url over 2000 chars", { text: "x", links: [link(`https://e.com/${"a".repeat(2000)}`)] }],
    ["link title not a string", { text: "x", links: [link("https://e.com", 3)] }],
    ["link title over 200 chars", { text: "x", links: [link("https://e.com", "t".repeat(201))] }],
    ["unknown state", { text: "x", state: "someday" }],
    ["day not a real date", { text: "x", state: "week", day: "2026-02-30" }],
    ["day in another format", { text: "x", state: "week", day: "09/12/2026" }],
    ["time out of range", { text: "x", state: "week", day: "2026-12-09", time: "24:00" }],
    ["time in another format", { text: "x", state: "week", day: "2026-12-09", time: "9:30" }],
    ["dueDate not a date", { text: "x", dueDate: "mañana" }],
  ])("createCard refuses an invalid creation with 400: %s", async (_label, body) => {
    const res = await call("POST", "/api/cards", { body });
    expect(res.status).toBe(400);
    expect(typeof res.body.error).toBe("string");
  });

  it.each([
    ["position negative", { position: -1 }],
    ["position not an integer", { position: 1.5 }],
    ["stateSince not a time", { stateSince: "ayer" }],
    ["stateSince in the future", { stateSince: "2999-01-01T00:00:00.000Z" }],
    ["state unknown", { state: "someday" }],
    ["text blank", { text: " " }],
  ])("updateCard refuses an invalid update with 400: %s", async (_label, body) => {
    const card = await create({ text: "x" });
    expect((await patch(card, { version: 1, ...body })).status).toBe(400);
    expect((await call("GET", "/api/cards")).body.find((c: Card) => c.id === card.id).version).toBe(1);
  });

  it.each([
    ["no version", { text: "y" }],
    ["version not an integer", { text: "y", version: "1" }],
    ["nothing to change", { version: 1 }],
    ["a field that cannot change (id)", { version: 1, id: crypto.randomUUID() }],
    ["a field that cannot change (createdAt)", { version: 1, createdAt: "2020-01-01T00:00:00.000Z" }],
  ])("updateCard refuses an update with 400: %s", async (_label, body) => {
    const card = await create({ text: "x" });
    expect((await patch(card, body)).status).toBe(400);
  });
});

describe("audit", () => {
  it("CARD-32 records create and update with actor pwa, entity cards and before/after", async () => {
    const card = await create({ text: "v1" });
    await patch(card, { version: 1, text: "v2", state: "backlog" });

    const rows = await auditRows(card.id);
    expect(rows.map((r) => r.operation)).toEqual(["create", "update"]);
    for (const r of rows) expect(r).toMatchObject({ actor: "pwa", entity: "cards", entity_id: card.id });
    expect(rows[0]!.before_json).toBeNull();
    expect(JSON.parse(rows[0]!.after_json as string)).toMatchObject({ text: "v1", state: "inbox" });
    expect(JSON.parse(rows[1]!.before_json as string)).toMatchObject({ text: "v1", state: "inbox" });
    const after = JSON.parse(rows[1]!.after_json as string);
    expect(after).toMatchObject({ text: "v2", state: "backlog", version: 2 });
    expect(rows[1]!.changed_at).toBe(after.updatedAt);
  });

  it("CARD-32 refused or no-op writes add no audit rows", async () => {
    const id = crypto.randomUUID();
    await create({ id, text: "v1" });
    await call("POST", "/api/cards", { body: { id, text: "v1" } }); // repeated creation
    await call("POST", "/api/cards", { body: { id, text: "otro" } }); // id taken
    await call("PATCH", `/api/cards/${id}`, { body: { version: 7, text: "x" } }); // stale version
    await call("PATCH", `/api/cards/${id}`, { body: { version: 1, text: " " } }); // invalid
    await call("PATCH", `/api/cards/${id}`, { body: { version: 1, time: "10:00" } }); // time without a day
    expect(await auditRows(id)).toHaveLength(1);
  });

  it("CARD-32 a write whose audit insert fails is rolled back with it", async () => {
    // Break the audit table for this test only: the write must not survive without its audit row.
    await env.DB.prepare("ALTER TABLE audit_log RENAME TO audit_log_off").run();
    try {
      const id = crypto.randomUUID();
      const res = await call("POST", "/api/cards", { body: { id, text: "sin auditoría" } });
      expect(res.status).toBe(500);
      expect(await env.DB.prepare("SELECT id FROM cards WHERE id = ?").bind(id).first()).toBeNull();
    } finally {
      await env.DB.prepare("ALTER TABLE audit_log_off RENAME TO audit_log").run();
    }
  });
});
