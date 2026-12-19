// Spec: docs/specs/cards.md, repeating cards (server rules CARD-39, CARD-42 to CARD-44; ADR-0016). Test data is invented.

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { nextOccurrence, type Repeat } from "../src/cards";
import { call } from "./helpers";

type Card = {
  id: string;
  text: string;
  note: string;
  links: { url: string; title: string }[];
  projectId: string | null;
  state: string;
  stateSince: string;
  day: string | null;
  time: string | null;
  dueDate: string | null;
  position: number | null;
  repeat: Repeat | null;
  repeatOf: string | null;
  version: number;
};

/** The date `offset` days from today in Argentina (UTC-3, no daylight saving), as YYYY-MM-DD. */
const artDay = (offset: number) => {
  const d = new Date(Date.now() - 3 * 3600_000);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

const create = async (body: Record<string, unknown>) => {
  const res = await call("POST", "/api/cards", { body });
  expect(res.status).toBe(201);
  return res.body as Card;
};
const patch = (card: Pick<Card, "id">, body: Record<string, unknown>) => call("PATCH", `/api/cards/${card.id}`, { body });
const nextOf = async (id: string) =>
  (await env.DB.prepare("SELECT id FROM cards WHERE repeat_of = ?").bind(id).all<{ id: string }>()).results;
const read = async (id: string) => ((await call("GET", "/api/cards")).body as Card[]).find((c) => c.id === id)!;
const auditRows = async (id: string) =>
  (await env.DB.prepare("SELECT * FROM audit_log WHERE entity_id = ? ORDER BY id").bind(id).all()).results;

const DAILY: Repeat = { every: 1, unit: "day" };
const WEEKLY_MON_THU: Repeat = { every: 1, unit: "week", weekdays: [1, 4] };

describe("the repeat rule", () => {
  it("CARD-42 a card is created with a repeat and a day; weekdays are kept in order", async () => {
    const card = await create({ text: "Regar", state: "week", day: artDay(1), repeat: { every: 2, unit: "week", weekdays: [4, 1] } });
    expect(card).toMatchObject({ repeat: { every: 2, unit: "week", weekdays: [1, 4] }, repeatOf: null });
    expect(await create({ text: "Pagar", day: artDay(20), repeat: { every: 1, unit: "month", monthDay: 31 } })).toMatchObject({
      state: "backlog",
      repeat: { every: 1, unit: "month", monthDay: 31 },
    });
  });

  it("CARD-42 a card without a repeat has repeat and repeatOf null", async () => {
    expect(await create({ text: "x" })).toMatchObject({ repeat: null, repeatOf: null });
  });

  it.each([
    ["every 0", { every: 0, unit: "day" }],
    ["every 100", { every: 100, unit: "day" }],
    ["every not an integer", { every: 1.5, unit: "day" }],
    ["an unknown unit", { every: 1, unit: "hour" }],
    ["week without weekdays", { every: 1, unit: "week" }],
    ["week with no weekday", { every: 1, unit: "week", weekdays: [] }],
    ["a repeated weekday", { every: 1, unit: "week", weekdays: [1, 1] }],
    ["weekday 8", { every: 1, unit: "week", weekdays: [8] }],
    ["weekdays on a daily repeat", { every: 1, unit: "day", weekdays: [1] }],
    ["month without monthDay", { every: 1, unit: "month" }],
    ["monthDay 32", { every: 1, unit: "month", monthDay: 32 }],
    ["monthDay on a weekly repeat", { every: 1, unit: "week", weekdays: [1], monthDay: 3 }],
    ["an unknown field", { every: 1, unit: "day", at: "10:00" }],
    ["not an object", "weekly"],
  ])("CARD-42 refuses a repeat with %s (400)", async (_label, repeat) => {
    expect((await call("POST", "/api/cards", { body: { text: "x", state: "week", day: artDay(1), repeat } })).status).toBe(400);
  });

  it.each([
    ["without a day", { text: "x", repeat: DAILY }],
    ["on a reference", { text: "x", state: "reference", repeat: DAILY }],
  ])("CARD-42 refuses to create a repeating card %s (400)", async (_label, body) => {
    expect((await call("POST", "/api/cards", { body })).status).toBe(400);
  });

  it("CARD-42 refuses a change that leaves a repeating card without a day (400)", async () => {
    const card = await create({ text: "x", state: "week", day: artDay(1), repeat: DAILY });
    expect((await patch(card, { version: 1, day: null })).status).toBe(400);
    expect((await patch({ id: (await create({ text: "y" })).id }, { version: 1, repeat: DAILY })).status).toBe(400);
  });

  it("CARD-40 removing the repeat stops it without discarding the card", async () => {
    const card = await create({ text: "x", state: "week", day: artDay(1), repeat: DAILY });
    const res = await patch(card, { version: 1, repeat: null });
    expect(res.body).toMatchObject({ state: "week", day: artDay(1), repeat: null });
    await patch(card, { version: 2, state: "done" });
    expect(await nextOf(card.id)).toHaveLength(0);
  });
});

describe("the next date", () => {
  const next = (repeat: Repeat, from: string, today: string) => nextOccurrence(repeat, from, today);

  it("CARD-39 'todos los 14': done on the 17th → the 14th of next month; done a month late → the one after", () => {
    const r: Repeat = { every: 1, unit: "month", monthDay: 14 };
    expect(next(r, "2027-01-14", "2027-01-17")).toBe("2027-02-14");
    expect(next(r, "2027-01-14", "2027-02-20")).toBe("2027-03-14");
  });

  it("CARD-39 / CARD-42 a month without the day uses its last day", () => {
    expect(next({ every: 1, unit: "month", monthDay: 31 }, "2027-01-31", "2027-01-31")).toBe("2027-02-28");
    expect(next({ every: 2, unit: "month", monthDay: 1 }, "2026-12-01", "2026-12-18")).toBe("2027-02-01");
  });

  it("CARD-39 every N days counts from the card's day, never before today", () => {
    expect(next({ every: 3, unit: "day" }, "2027-01-10", "2027-01-11")).toBe("2027-01-13");
    expect(next({ every: 3, unit: "day" }, "2027-01-10", "2027-01-20")).toBe("2027-01-22");
    expect(next(DAILY, "2027-01-10", "2027-01-05")).toBe("2027-01-11");
  });

  it("CARD-39 every N weeks on weekdays: the next chosen weekday in a week of the cycle", () => {
    expect(next(WEEKLY_MON_THU, "2027-01-04", "2027-01-04")).toBe("2027-01-07"); // Mon → Thu
    expect(next({ every: 1, unit: "week", weekdays: [1] }, "2027-01-04", "2027-01-04")).toBe("2027-01-11");
    const fortnight: Repeat = { every: 2, unit: "week", weekdays: [1, 4] };
    expect(next(fortnight, "2027-01-07", "2027-01-07")).toBe("2027-01-18"); // the week of 11 Jan is skipped
    expect(next(fortnight, "2027-01-07", "2027-01-19")).toBe("2027-01-21");
    expect(next(fortnight, "2027-01-07", "2027-01-22")).toBe("2027-02-01");
  });

  it("CARD-39 every year on the day's date; 29 Feb falls on 28 Feb", () => {
    expect(next({ every: 1, unit: "year" }, "2027-03-05", "2027-03-05")).toBe("2028-03-05");
    expect(next({ every: 1, unit: "year" }, "2028-02-29", "2028-03-01")).toBe("2029-02-28");
    expect(next({ every: 2, unit: "year" }, "2027-03-05", "2029-06-01")).toBe("2031-03-05");
  });
});

describe("done creates the next one", () => {
  it("CARD-39 / CARD-43 marking a repeating card done creates the next one with the same content, created by the server", async () => {
    const project = (await call("POST", "/api/projects", { body: { name: `Casa ${crypto.randomUUID()}` } })).body as { id: string };
    const card = await create({
      text: "Sacar la basura",
      note: "los dos tachos",
      links: [{ url: "https://example.com/horarios", title: "Horarios" }],
      state: "week",
      day: artDay(0),
      time: "21:00",
      dueDate: artDay(3),
      projectId: project.id,
      repeat: { every: 2, unit: "day" },
    });
    const res = await patch(card, { version: 1, state: "done" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ state: "done", day: null, time: null, repeat: null });
    const [next] = await nextOf(card.id);
    expect(await read(next!.id)).toMatchObject({
      text: "Sacar la basura",
      note: "los dos tachos",
      links: [{ url: "https://example.com/horarios", title: "Horarios" }],
      projectId: project.id,
      repeat: { every: 2, unit: "day" },
      repeatOf: card.id,
      state: "week",
      day: artDay(2),
      time: "21:00",
      dueDate: null,
      position: null,
      version: 1,
    });
  });

  it("CARD-39 / CARD-26 a next one more than 6 days ahead is scheduled in the Pila", async () => {
    const card = await create({ text: "Cortar el pasto", state: "week", day: artDay(1), repeat: { every: 3, unit: "week", weekdays: [1, 2, 3, 4, 5, 6, 7] } });
    await patch(card, { version: 1, state: "done" });
    const [next] = await nextOf(card.id);
    const got = await read(next!.id);
    expect(got.state).toBe("backlog");
    expect(got.day! > artDay(6)).toBe(true);
  });

  it("CARD-39 a late repetition does not pile up: the next day is not before today", async () => {
    const card = await create({ text: "Tomar la pastilla", state: "week", day: artDay(-5), repeat: DAILY });
    await patch(card, { version: 1, state: "done" });
    const [next] = await nextOf(card.id);
    expect((await read(next!.id)).day).toBe(artDay(0));
  });

  it("CARD-43 the next card's id comes from the done card's id and day, and it has its own audit row", async () => {
    const day = artDay(1);
    const card = await create({ text: "x", state: "week", day, repeat: DAILY });
    await patch(card, { version: 1, state: "done" });
    const [next] = await nextOf(card.id);
    const { uuidV5 } = await import("../src/core/uuid");
    const { REPEAT_NAMESPACE } = await import("../src/cards");
    expect(next!.id).toBe(await uuidV5(`${card.id}/${day}`, REPEAT_NAMESPACE));
    const rows = await auditRows(next!.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor: "pwa", operation: "create", entity: "cards", before_json: null });
  });

  it("CARD-40 / CARD-43 discarding while keeping the repeat ('Saltear esta') creates the next one", async () => {
    const card = await create({ text: "x", state: "week", day: artDay(1), repeat: DAILY });
    expect((await patch(card, { version: 1, state: "discarded" })).status).toBe(200);
    expect(await nextOf(card.id)).toHaveLength(1);
  });

  it("CARD-40 / CARD-43 discarding and clearing the repeat ('Terminar repetición') creates none", async () => {
    const card = await create({ text: "x", state: "week", day: artDay(1), repeat: DAILY });
    expect((await patch(card, { version: 1, state: "discarded", repeat: null })).status).toBe(200);
    expect(await nextOf(card.id)).toHaveLength(0);
  });

  it("CARD-42 a repeat cannot be sent with a closed state (400)", async () => {
    const card = await create({ text: "x", state: "week", day: artDay(1) });
    expect((await patch(card, { version: 1, state: "done", repeat: DAILY })).status).toBe(400);
  });

  it("CARD-43 a stale change creates nothing", async () => {
    const card = await create({ text: "x", state: "week", day: artDay(1), repeat: DAILY });
    await patch(card, { version: 1, note: "otro" });
    expect((await patch(card, { version: 1, state: "done" })).status).toBe(409);
    expect(await nextOf(card.id)).toHaveLength(0);
  });

  it("CARD-43 a card that is not repeating creates nothing when done", async () => {
    const card = await create({ text: "x", state: "week", day: artDay(1) });
    await patch(card, { version: 1, state: "done" });
    expect(await nextOf(card.id)).toHaveLength(0);
  });
});

describe("Deshacer takes the next one back", () => {
  it("CARD-41 / CARD-44 a done card going back discards the open card it created, with its audit row", async () => {
    const day = artDay(1);
    const card = await create({ text: "x", state: "week", day, time: "08:00", repeat: DAILY });
    const done = (await patch(card, { version: 1, state: "done" })).body as Card;
    const [next] = await nextOf(card.id);
    const back = await patch(card, { version: done.version, state: "week", day, time: "08:00", repeat: DAILY, stateSince: card.stateSince });
    expect(back.body).toMatchObject({ state: "week", day, time: "08:00", repeat: DAILY });
    expect(await read(next!.id)).toMatchObject({ state: "discarded" });
    expect(await auditRows(next!.id)).toHaveLength(2);
  });

  it("CARD-44 a next card already done stays done", async () => {
    const day = artDay(1);
    const card = await create({ text: "x", state: "week", day, repeat: DAILY });
    await patch(card, { version: 1, state: "done" });
    const [next] = await nextOf(card.id);
    await patch(next!, { version: 1, state: "done" });
    await patch(card, { version: 2, state: "week", day, repeat: DAILY });
    expect((await read(next!.id)).state).toBe("done");
  });

  it("CARD-43 / CARD-44 done again after Deshacer brings the same next card back, never a second one", async () => {
    const day = artDay(1);
    const card = await create({ text: "x", state: "week", day, repeat: DAILY });
    await patch(card, { version: 1, state: "done" });
    await patch(card, { version: 2, state: "week", day, repeat: DAILY });
    await patch(card, { version: 3, state: "done" });
    const all = await nextOf(card.id);
    expect(all).toHaveLength(1);
    expect(await read(all[0]!.id)).toMatchObject({ state: "week", day: artDay(2), repeatOf: card.id });
  });
});
