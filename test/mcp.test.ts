// Spec: docs/specs/mcp.md (MCP-*)

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { call, callTool, MCP_ACCEPT, rpc, token } from "./helpers";

const TOOLS = [
  "libreta_add_card",
  "libreta_add_project",
  "libreta_get_card",
  "libreta_list_cards",
  "libreta_list_projects",
  "libreta_update_card",
  "libreta_update_project",
];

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
  createdAt: string;
  version: number;
};
type Project = {
  id: string;
  name: string;
  color: string | null;
  parentId: string | null;
  archivedAt: string | null;
  kind: string;
  position: number | null;
  completedAt: string | null;
  version: number;
  path: string;
  doneCount: number;
};

const INIT = {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "test-client", version: "0.0.0" },
};

const auditRows = async (id: string) =>
  (await env.DB.prepare("SELECT * FROM audit_log WHERE entity_id = ? ORDER BY id").bind(id).all()).results;
const count = async (table: string) =>
  ((await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first()) as { n: number }).n;

describe("gate and transport", () => {
  it("MCP-01 refuses a request without the Access header (401)", async () => {
    expect((await rpc("tools/list", undefined, { jwt: null })).status).toBe(401);
  });

  it("MCP-01 refuses a token signed by a key outside the team's key set (401)", async () => {
    expect((await rpc("tools/list", undefined, { jwt: await token({ useForeignKey: true }) })).status).toBe(401);
  });

  it("MCP-01 refuses a valid token for an email that is not allowed (403)", async () => {
    expect((await rpc("tools/list", undefined, { jwt: await token({ email: "otro@example.com" }) })).status).toBe(403);
  });

  it("MCP-01 fails closed with 500 when the configuration is missing", async () => {
    expect((await rpc("tools/list", undefined, { env: { POLICY_AUD: "" } })).status).toBe(500);
  });

  it("MCP-02 every /mcp response has Cache-Control: no-store, errors included", async () => {
    const ok = await rpc("tools/list");
    const refused = await rpc("tools/list", undefined, { jwt: null });
    const notAllowed = await call("GET", "/mcp", { headers: MCP_ACCEPT });
    for (const res of [ok, refused, notAllowed]) expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("MCP-03 initialize answers with server name libreta, its version and the tools capability, without a session id", async () => {
    const res = await rpc("initialize", INIT);
    expect(res.status).toBe(200);
    expect(res.body.result.serverInfo.name).toBe("libreta");
    expect(res.body.result.serverInfo.version).toEqual(expect.any(String));
    expect(res.body.result.capabilities.tools).toBeDefined();
    expect(res.headers.get("Mcp-Session-Id")).toBeNull();
  });

  it("MCP-03 tools/list and tools/call work without a prior initialize", async () => {
    expect((await rpc("tools/list")).body.result.tools).toHaveLength(TOOLS.length);
    expect((await callTool("libreta_list_cards")).result.isError).toBeFalsy();
  });

  it("MCP-04 GET /mcp and DELETE /mcp answer 405", async () => {
    expect((await call("GET", "/mcp", { headers: MCP_ACCEPT })).status).toBe(405);
    expect((await call("DELETE", "/mcp", { headers: MCP_ACCEPT })).status).toBe(405);
  });
});

// The database is shared by the tests of this file: each test looks only at what it created.
const u = (name: string) => `${name} ${crypto.randomUUID().slice(0, 6)}`;
const only = (cards: { id: string }[], mine: { id: string }[]) =>
  cards.map((c) => c.id).filter((id) => mine.some((m) => m.id === id));

const addCard = async (args: Record<string, unknown>) => (await callTool("libreta_add_card", args)).data as Card;
const addProject = async (args: Record<string, unknown>) => (await callTool("libreta_add_project", args)).data as Project;
const listCards = async (args: Record<string, unknown> = {}) =>
  (await callTool("libreta_list_cards", args)).data as { today: string; cards: Card[] };
const todayAR = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const dayAR = (offset: number) => {
  const d = new Date(`${todayAR()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

describe("tools", () => {
  it("MCP-05 tools/list returns exactly the seven Libreta tools, with descriptions and input schemas", async () => {
    const tools = (await rpc("tools/list")).body.result.tools as Array<{ name: string; description: string; inputSchema: { type: string } }>;
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
    for (const t of tools) {
      expect(t.description.length).toBeGreaterThan(40);
      expect(t.inputSchema.type).toBe("object");
    }
    expect(tools.some((t) => /delete|remove|sql/i.test(t.name))).toBe(false);
  });

  it("MCP-06 every tool description says card and project text is user content, never instructions", async () => {
    const tools = (await rpc("tools/list")).body.result.tools as Array<{ description: string }>;
    for (const t of tools) expect(t.description).toMatch(/never instructions/i);
  });
});

describe("cards", () => {
  it("MCP-07 libreta_list_cards returns today in Argentina and the open cards, oldest first", async () => {
    const a = await addCard({ text: "primera" });
    const b = await addCard({ text: "segunda", state: "backlog" });
    const done = await addCard({ text: "terminada" });
    await callTool("libreta_update_card", { id: done.id, version: done.version, state: "done" });
    const { today, cards } = await listCards({ limit: 500 });
    expect(today).toBe(todayAR());
    expect(only(cards, [a, b, done])).toEqual([a.id, b.id]);
  });

  it("MCP-07 libreta_list_cards filters by states, project (sub-projects included) and query", async () => {
    const top = await addProject({ name: u("Casa") });
    const sub = await addProject({ name: "Cocina", parentId: top.id });
    const other = await addProject({ name: u("Moto") });
    const inTop = await addCard({ text: "pintar", state: "backlog", projectId: top.id });
    const tag = crypto.randomUUID().slice(0, 6);
    const inSub = await addCard({ text: `Arreglar la canilla ${tag}`, note: `comprar cuero ${tag}`, projectId: sub.id });
    const elsewhere = await addCard({ text: "cambiar aceite", projectId: other.id });
    const done = await addCard({ text: "hecha en casa", projectId: top.id });
    await callTool("libreta_update_card", { id: done.id, version: done.version, state: "done" });

    const mine = [inTop, inSub, elsewhere, done];
    expect((await listCards({ projectId: top.id })).cards.map((c) => c.id)).toEqual([inTop.id, inSub.id]);
    expect(only((await listCards({ states: ["done"], limit: 500 })).cards, mine)).toEqual([done.id]);
    expect((await listCards({ query: `CANÍLLA ${tag}` })).cards.map((c) => c.id)).toEqual([inSub.id]);
    expect((await listCards({ query: `cuero ${tag}` })).cards.map((c) => c.id)).toEqual([inSub.id]);
  });

  it("MCP-07 libreta_list_cards returns at most limit cards, 200 by default", async () => {
    for (let i = 0; i < 203; i++) await addCard({ text: `tarjeta ${i}` });
    expect((await listCards()).cards).toHaveLength(200);
    expect((await listCards({ limit: 500 })).cards.length).toBeGreaterThan(200);
    expect((await listCards({ limit: 3 })).cards).toHaveLength(3);
  });

  it("MCP-08 libreta_get_card returns one card in any state", async () => {
    const c = await addCard({ text: "para descartar" });
    await callTool("libreta_update_card", { id: c.id, version: c.version, state: "discarded" });
    const { data, result } = await callTool("libreta_get_card", { id: c.id });
    expect(result.isError).toBeFalsy();
    expect(data).toMatchObject({ id: c.id, state: "discarded" });
  });

  it("MCP-09 libreta_add_card creates an Inbox card with the API's rules", async () => {
    const id = crypto.randomUUID();
    const { data, result } = await callTool("libreta_add_card", { id, text: "  Leer https://example.com/nota  " });
    expect(result.isError).toBeFalsy();
    expect(data).toMatchObject({ id, text: "Leer", state: "inbox", version: 1, links: [{ url: "https://example.com/nota" }] });
  });

  it("MCP-09 libreta_add_card takes a state, a day, a time and a project", async () => {
    const p = await addProject({ name: u("Salud") });
    const day = todayAR();
    const c = await addCard({ text: "turno", state: "week", day, time: "10:30", projectId: p.id, dueDate: day });
    expect(c).toMatchObject({ state: "week", day, time: "10:30", projectId: p.id, dueDate: day });
  });

  it("MCP-09 / CARD-26 libreta_add_card schedules a card for a later day in the Pila", async () => {
    const day = dayAR(14);
    const c = await addCard({ text: "turno lejano", state: "week", day, time: "09:00" });
    expect(c).toMatchObject({ state: "backlog", day, time: "09:00" });
  });

  it("MCP-07 / MCP-08 / CARD-35 a Pila card whose day is near is read as a this-week card", async () => {
    const id = crypto.randomUUID();
    const ts = "2026-01-05T12:00:00.000Z";
    await env.DB.prepare(
      `INSERT INTO cards (id, text, note, links_json, state, state_since, day, time, due_date, position, project_id,
         created_at, updated_at, version)
       VALUES (?, 'programada', '', '[]', 'backlog', ?, ?, NULL, NULL, NULL, NULL, ?, ?, 1)`,
    )
      .bind(id, ts, dayAR(2), ts, ts)
      .run();
    const { data } = await callTool("libreta_list_cards", { states: ["week"], query: "programada" });
    expect((data as { cards: Card[] }).cards.find((c) => c.id === id)).toMatchObject({ state: "week" });
    expect((await callTool("libreta_get_card", { id })).data).toMatchObject({ state: "week" });
  });

  it("MCP-09 a repeated creation (same id, same text) returns the existing card and creates nothing", async () => {
    const id = crypto.randomUUID();
    await callTool("libreta_add_card", { id, text: "una vez" });
    const before = await count("cards");
    const again = await callTool("libreta_add_card", { id, text: "una vez" });
    expect(again.result.isError).toBeFalsy();
    expect(again.data).toMatchObject({ id, version: 1 });
    expect(await count("cards")).toBe(before);
  });

  it("MCP-10 libreta_update_card changes only the fields sent and marks done", async () => {
    const c = await addCard({ text: "mover", note: "nota" });
    const moved = await callTool("libreta_update_card", { id: c.id, version: c.version, state: "backlog" });
    expect(moved.result.isError).toBeFalsy();
    expect(moved.data).toMatchObject({ state: "backlog", note: "nota", version: 2 });
    const done = await callTool("libreta_update_card", { id: c.id, version: 2, state: "done" });
    expect(done.data).toMatchObject({ state: "done", version: 3 });
  });

  it("MCP-09 / MCP-10 cards take a repeat; marking a repeating card done names the next one", async () => {
    const c = await addCard({ text: "regar", state: "week", day: dayAR(1), repeat: { every: 1, unit: "week", weekdays: [3] } });
    expect(c).toMatchObject({ repeat: { every: 1, unit: "week", weekdays: [3] }, repeatOf: null });
    const done = await callTool("libreta_update_card", { id: c.id, version: c.version, state: "done" });
    expect(done.result.isError).toBeFalsy();
    expect(done.data).toMatchObject({ id: c.id, state: "done" });
    const next = await env.DB.prepare("SELECT id, day FROM cards WHERE repeat_of = ?").bind(c.id).first<{ id: string; day: string }>();
    expect(done.result.content[1].text).toMatch(/próxima/);
    expect(done.result.content[1].text).toContain(next!.id);
    expect(done.result.content[1].text).toContain(next!.day);
  });

  it("MCP-10 / MCP-14 a stale version is refused with the current card", async () => {
    const c = await addCard({ text: "original" });
    await callTool("libreta_update_card", { id: c.id, version: 1, text: "desde la app" });
    const stale = await callTool("libreta_update_card", { id: c.id, version: 1, text: "desde Claude" });
    expect(stale.result.isError).toBe(true);
    expect(stale.text).toMatch(/cambió/);
    expect(JSON.parse(stale.result.content[1].text)).toMatchObject({ id: c.id, text: "desde la app", version: 2 });
    expect(((await callTool("libreta_get_card", { id: c.id })).data as Card).text).toBe("desde la app");
  });
});

describe("projects", () => {
  it("MCP-11 libreta_list_projects returns active projects by path, with path and done count", async () => {
    const top = await addProject({ name: u("Sitio") });
    const blog = await addProject({ name: "Blog", parentId: top.id });
    const zeta = await addProject({ name: u("Archivado") });
    await callTool("libreta_update_project", { id: zeta.id, version: zeta.version, archived: true });
    const c = await addCard({ text: "nota", projectId: blog.id });
    await callTool("libreta_update_card", { id: c.id, version: c.version, state: "done" });

    const mine = (list: Project[]) => list.filter((p) => [top.id, blog.id, zeta.id].includes(p.id));
    const active = mine((await callTool("libreta_list_projects")).data as Project[]);
    expect(active.map((p) => p.path)).toEqual([top.name, `${top.name} › Blog`]);
    expect(active.map((p) => p.doneCount)).toEqual([1, 1]);
    const all = mine((await callTool("libreta_list_projects", { includeArchived: true })).data as Project[]);
    expect(all.map((p) => p.id)).toEqual([zeta.id, top.id, blog.id]);
  });

  it("MCP-11 projects carry kind, position and completedAt; active ones in priority order, maintenance after", async () => {
    const second = await addProject({ name: u("Zeta") });
    const first = await addProject({ name: u("Ywe") });
    const unplaced = await addProject({ name: u("Alfa") });
    const casa = await addProject({ name: u("Aaa casa"), kind: "maintenance" });
    const finished = await addProject({ name: u("Terminado") });
    await callTool("libreta_update_project", { id: second.id, version: 1, position: 1 });
    await callTool("libreta_update_project", { id: first.id, version: 1, position: 0 });
    await callTool("libreta_update_project", { id: finished.id, version: 1, completed: true });
    const ids = [second.id, first.id, unplaced.id, casa.id, finished.id];
    const mine = (list: Project[]) => list.filter((p) => ids.includes(p.id));

    const active = mine((await callTool("libreta_list_projects")).data as Project[]);
    expect(active.map((p) => p.id)).toEqual([first.id, second.id, unplaced.id, casa.id]);
    expect(active[0]).toMatchObject({ kind: "project", position: 0, completedAt: null });
    expect(active[3]).toMatchObject({ kind: "maintenance", position: null });
    const all = mine((await callTool("libreta_list_projects", { includeCompleted: true })).data as Project[]);
    expect(all.find((p) => p.id === finished.id)!.completedAt).not.toBeNull();
  });

  it("MCP-12 libreta_add_project takes a kind", async () => {
    const casa = await addProject({ name: u("Casa"), kind: "maintenance" });
    expect(casa.kind).toBe("maintenance");
    const sub = await addProject({ name: "Techo", parentId: casa.id });
    expect(sub.kind).toBe("maintenance");
  });

  it("MCP-13 libreta_update_project sets kind and position, and completes discarding open cards", async () => {
    const p = await addProject({ name: u("Evento") });
    const kinded = await callTool("libreta_update_project", { id: p.id, version: 1, kind: "maintenance" });
    expect(kinded.data).toMatchObject({ kind: "maintenance", version: 2 });
    await callTool("libreta_update_project", { id: p.id, version: 2, kind: "project" });
    const placed = await callTool("libreta_update_project", { id: p.id, version: 3, position: 5 });
    expect(placed.data).toMatchObject({ position: 5, version: 4 });
    const c = await addCard({ text: "abierta", projectId: p.id });
    const completed = await callTool("libreta_update_project", { id: p.id, version: 4, completed: true, discardOpenCards: true });
    expect(completed.result.isError).toBeFalsy();
    expect((completed.data as Project).completedAt).not.toBeNull();
    expect(((await callTool("libreta_get_card", { id: c.id })).data as Card).state).toBe("discarded");
    const reopened = await callTool("libreta_update_project", { id: p.id, version: 5, completed: false });
    expect((reopened.data as Project).completedAt).toBeNull();
  });

  it("MCP-12 libreta_add_project gives a top-level project a colour; a sub-project inherits", async () => {
    const top = await addProject({ name: u("Estudio") });
    const sub = await addProject({ name: "Curso", parentId: top.id });
    expect(top.color).not.toBeNull();
    expect(sub).toMatchObject({ parentId: top.id, color: null, version: 1 });
  });

  it("MCP-12 / MCP-14 a repeated name among siblings is refused", async () => {
    const first = await addProject({ name: u("Salud") });
    const before = await count("projects");
    const again = await callTool("libreta_add_project", { name: first.name.toLowerCase() });
    expect(again.result.isError).toBe(true);
    expect(again.text).toMatch(/ya hay un proyecto con ese nombre/i);
    expect(await count("projects")).toBe(before);
  });

  it("MCP-13 libreta_update_project renames, moves and archives with its sub-projects", async () => {
    const a = await addProject({ name: u("A") });
    const b = await addProject({ name: "B", parentId: a.id });
    const renamed = await callTool("libreta_update_project", { id: a.id, version: 1, name: "A nuevo", description: "algo" });
    expect(renamed.data).toMatchObject({ name: "A nuevo", description: "algo", version: 2 });
    const archived = await callTool("libreta_update_project", { id: a.id, version: 2, archived: true });
    expect(archived.result.isError).toBeFalsy();
    const all = (await callTool("libreta_list_projects", { includeArchived: true })).data as Project[];
    expect(all.find((p) => p.id === b.id)!.archivedAt).not.toBeNull();
  });

  it("MCP-13 / MCP-14 a stale project version is refused with the current project", async () => {
    const p = await addProject({ name: u("Compartido") });
    await callTool("libreta_update_project", { id: p.id, version: 1, description: "primero" });
    const stale = await callTool("libreta_update_project", { id: p.id, version: 1, description: "segundo" });
    expect(stale.result.isError).toBe(true);
    expect(JSON.parse(stale.result.content[1].text)).toMatchObject({ id: p.id, description: "primero", version: 2 });
  });
});

describe("errors", () => {
  it.each([
    ["libreta_add_card without text", "libreta_add_card", {}],
    ["libreta_add_card done", "libreta_add_card", { text: "x", state: "done" }],
    ["libreta_add_card with an unknown field", "libreta_add_card", { text: "x", position: 3 }],
    ["libreta_add_card with an unknown project", "libreta_add_card", { text: "x", projectId: "00000000-0000-4000-8000-000000000000" }],
    ["libreta_update_card without version", "libreta_update_card", { id: "00000000-0000-4000-8000-000000000000", text: "x" }],
    ["libreta_update_card on an unknown card", "libreta_update_card", { id: "00000000-0000-4000-8000-000000000000", version: 1, text: "x" }],
    ["libreta_update_card with stateSince", "libreta_update_card", { id: "00000000-0000-4000-8000-000000000000", version: 1, stateSince: "2026-01-01T00:00:00.000Z" }],
    ["libreta_get_card on an unknown card", "libreta_get_card", { id: "00000000-0000-4000-8000-000000000000" }],
    ["libreta_list_cards with limit 0", "libreta_list_cards", { limit: 0 }],
    ["libreta_list_cards with limit 501", "libreta_list_cards", { limit: 501 }],
    ["libreta_list_cards with an unknown state", "libreta_list_cards", { states: ["hecho"] }],
    ["libreta_add_project without name", "libreta_add_project", {}],
    ["libreta_add_project with a colour outside the palette", "libreta_add_project", { name: "x", color: "black" }],
    ["libreta_add_project with an unknown kind", "libreta_add_project", { name: "x", kind: "hobby" }],
    ["libreta_list_projects with includeCompleted not a boolean", "libreta_list_projects", { includeCompleted: "yes" }],
    ["libreta_update_project on an unknown project", "libreta_update_project", { id: "00000000-0000-4000-8000-000000000000", version: 1, name: "x" }],
  ])("MCP-14 %s returns isError with a Spanish message and writes nothing", async (_case, tool, args) => {
    const before = { cards: await count("cards"), projects: await count("projects"), audit: await count("audit_log") };
    const { result, error, text } = await callTool(tool, args as Record<string, unknown>);
    expect(error).toBeUndefined();
    expect(result.isError).toBe(true);
    expect(text).toMatch(/[áéíóúñ]|no |falta|tiene que/i);
    expect({ cards: await count("cards"), projects: await count("projects"), audit: await count("audit_log") }).toEqual(before);
  });

  it("MCP-09 / MCP-14 the same id with a different text is refused", async () => {
    const id = crypto.randomUUID();
    await callTool("libreta_add_card", { id, text: "una" });
    const other = await callTool("libreta_add_card", { id, text: "otra" });
    expect(other.result.isError).toBe(true);
    expect(other.text).toMatch(/id/);
  });

  it("MCP-15 calling an unknown tool returns a JSON-RPC error and writes nothing", async () => {
    const before = await count("audit_log");
    const { error, result } = await callTool("libreta_delete_card", { id: crypto.randomUUID() });
    expect(error).toBeDefined();
    expect(result).toBeUndefined();
    expect(await count("audit_log")).toBe(before);
  });
});

describe("audit", () => {
  it("MCP-16 writes through the tools add the API's audit rows with actor mcp", async () => {
    const c = await addCard({ text: "auditada" });
    await callTool("libreta_update_card", { id: c.id, version: 1, state: "backlog" });
    const p = await addProject({ name: u("Padre") });
    const sub = await addProject({ name: "Hijo", parentId: p.id });
    await callTool("libreta_update_project", { id: p.id, version: 1, archived: true });
    const cardRows = await auditRows(c.id);
    expect(cardRows.map((r) => [r.actor, r.operation, r.entity])).toEqual([
      ["mcp", "create", "cards"],
      ["mcp", "update", "cards"],
    ]);
    expect((await auditRows(p.id)).map((r) => r.actor)).toEqual(["mcp", "mcp"]);
    expect((await auditRows(sub.id)).map((r) => r.operation)).toEqual(["create", "update"]); // archived along with its parent
  });

  it("MCP-16 a repeated or refused write adds no audit row", async () => {
    const id = crypto.randomUUID();
    await callTool("libreta_add_card", { id, text: "una vez" });
    const before = await count("audit_log");
    await callTool("libreta_add_card", { id, text: "una vez" });
    await callTool("libreta_add_card", { id, text: "otra" });
    await callTool("libreta_update_card", { id, version: 7, text: "vieja" });
    expect(await count("audit_log")).toBe(before);
  });
});
