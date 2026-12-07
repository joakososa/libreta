// Spec: docs/specs/projects.md (server rules PRJ-16 to PRJ-24) and the contract docs/openapi.yaml (ADR-0014).
// Test data is invented.

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { call } from "./helpers";

type Project = {
  id: string;
  name: string;
  description: string;
  color: string | null;
  parentId: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
};

const PALETTE = ["red", "orange", "amber", "green", "teal", "cyan", "blue", "indigo", "purple", "pink"];

// Names are unique among siblings, so every test uses its own names.
const unique = (name: string) => `${name} ${crypto.randomUUID().slice(0, 8)}`;

const create = async (body: Record<string, unknown>) => {
  const res = await call("POST", "/api/projects", { body });
  expect(res.status).toBe(201);
  return res.body as Project;
};

const patch = (p: Pick<Project, "id">, body: Record<string, unknown>) =>
  call("PATCH", `/api/projects/${p.id}`, { body });

const list = async () => (await call("GET", "/api/projects")).body as Project[];
const get = async (id: string) => (await list()).find((p) => p.id === id)!;

/** The colour PRJ-17 expects for a new top-level project, given the projects that exist now. */
const leastUsedColor = async () => {
  const uses = new Map(PALETTE.map((c) => [c, 0]));
  for (const p of await list()) if (!p.parentId && !p.archivedAt && p.color) uses.set(p.color, uses.get(p.color)! + 1);
  return PALETTE.reduce((best, c) => (uses.get(c)! < uses.get(best)! ? c : best), PALETTE[0]!);
};

const auditRows = async (id: string) =>
  (await env.DB.prepare("SELECT * FROM audit_log WHERE entity_id = ? ORDER BY id").bind(id).all()).results;

describe("create and list", () => {
  it("PRJ-16 creates a project with trimmed fields and version 1 (201)", async () => {
    const id = crypto.randomUUID();
    const name = unique("Huerta");
    const res = await call("POST", "/api/projects", {
      body: { id, name: `  ${name} `, description: " tomates ", color: "green" },
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      id,
      name,
      description: "tomates",
      color: "green",
      parentId: null,
      archivedAt: null,
      version: 1,
    });
    expect(res.body.createdAt).toBe(res.body.updatedAt);
  });

  it("PRJ-16 generates a UUID when no id is sent", async () => {
    const p = await create({ name: unique("Guitarra"), color: "blue" });
    expect(p.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(p.description).toBe("");
  });

  it("PRJ-17 a top-level project without colour gets the least used palette colour", async () => {
    const expected = await leastUsedColor();
    const p = await create({ name: unique("Bici") });
    expect(p.color).toBe(expected);
  });

  it("PRJ-17 a sub-project without colour inherits (color null)", async () => {
    const parent = await create({ name: unique("Casa"), color: "amber" });
    const child = await create({ name: "Cocina", parentId: parent.id });
    expect(child).toMatchObject({ parentId: parent.id, color: null });
  });

  it("PRJ-18 refuses an unknown or archived parent (400)", async () => {
    expect((await call("POST", "/api/projects", { body: { name: "x", parentId: crypto.randomUUID() } })).status).toBe(
      400,
    );
    const archived = await create({ name: unique("Viejo"), color: "red" });
    await patch(archived, { version: 1, archived: true });
    expect((await call("POST", "/api/projects", { body: { name: "x", parentId: archived.id } })).status).toBe(400);
  });

  it("PRJ-19 refuses a name a sibling already has, ignoring case (409)", async () => {
    const name = unique("Estudio");
    await create({ name, color: "teal" });
    const same = await call("POST", "/api/projects", { body: { name: name.toUpperCase() } });
    expect(same.status).toBe(409);
    const parent = await create({ name: unique("Padre"), color: "pink" });
    await create({ name: "Lecturas", parentId: parent.id });
    expect((await call("POST", "/api/projects", { body: { name: "lecturas", parentId: parent.id } })).status).toBe(409);
    // The same name under another parent is fine.
    const other = await create({ name: unique("Otro"), color: "cyan" });
    await create({ name: "Lecturas", parentId: other.id });
  });

  it("PRJ-19 refuses a rename to a sibling's name, archived siblings included (409)", async () => {
    const parent = await create({ name: unique("Padre"), color: "indigo" });
    const a = await create({ name: "Uno", parentId: parent.id });
    await patch(a, { version: 1, archived: true });
    const b = await create({ name: "Dos", parentId: parent.id });
    const res = await patch(b, { version: 1, name: "uno" });
    expect(res.status).toBe(409);
    expect((await get(b.id)).name).toBe("Dos");
  });

  it("PRJ-20 a repeated creation (same id, same name) returns 200; another name is 409", async () => {
    const id = crypto.randomUUID();
    const name = unique("Yoga");
    await create({ id, name, color: "purple" });
    const retry = await call("POST", "/api/projects", { body: { id, name, color: "purple" } });
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ id, version: 1 });
    const taken = await call("POST", "/api/projects", { body: { id, name: unique("Otro") } });
    expect(taken.status).toBe(409);
    expect(taken.body.current).toMatchObject({ id, name });
  });

  it("listProjects lists every project, archived ones included, oldest first", async () => {
    const older = await create({ name: unique("Primero"), color: "red" });
    await new Promise((r) => setTimeout(r, 5));
    const newer = await create({ name: unique("Segundo"), color: "red" });
    await patch(older, { version: 1, archived: true });
    const ids = (await list()).map((p) => p.id);
    expect(ids.indexOf(older.id)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(older.id)).toBeLessThan(ids.indexOf(newer.id));
  });
});

describe("update, move and archive", () => {
  it("PRJ-21 changes only the fields sent; stale version is 409; unknown is 404", async () => {
    const p = await create({ name: unique("Auto"), description: "usado", color: "orange" });
    const res = await patch(p, { version: 1, description: " cero km " });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: p.name, description: "cero km", color: "orange", version: 2 });
    const stale = await patch(p, { version: 1, color: "blue" });
    expect(stale.status).toBe(409);
    expect(stale.body.current).toMatchObject({ color: "orange", version: 2 });
    expect((await get(p.id)).color).toBe("orange");
    const unknown = await call("PATCH", `/api/projects/${crypto.randomUUID()}`, { body: { version: 1, name: "x" } });
    expect(unknown.status).toBe(404);
  });

  it("PRJ-18 moves a project under another one and back to the top level", async () => {
    const a = await create({ name: unique("A"), color: "red" });
    const b = await create({ name: unique("B"), color: "blue" });
    const moved = await patch(b, { version: 1, parentId: a.id });
    expect(moved.body).toMatchObject({ parentId: a.id, color: "blue" });
    const back = await patch(b, { version: 2, parentId: null });
    expect(back.body).toMatchObject({ parentId: null, color: "blue" });
  });

  it("PRJ-18 refuses to move a project under itself or under its own sub-project (400)", async () => {
    const top = await create({ name: unique("Raíz"), color: "green" });
    const mid = await create({ name: "Medio", parentId: top.id });
    const leaf = await create({ name: "Hoja", parentId: mid.id });
    expect((await patch(top, { version: 1, parentId: top.id })).status).toBe(400);
    expect((await patch(top, { version: 1, parentId: leaf.id })).status).toBe(400);
    expect((await get(top.id)).parentId).toBeNull();
  });

  it("PRJ-17 a sub-project without colour moved to the top level gets a colour", async () => {
    const parent = await create({ name: unique("Padre"), color: "teal" });
    const child = await create({ name: unique("Hijo"), parentId: parent.id });
    const expected = await leastUsedColor();
    const moved = await patch(child, { version: 1, parentId: null });
    expect(moved.body).toMatchObject({ parentId: null, color: expected });
  });

  it("PRJ-17 color null is refused at the top level and means 'inherit' below it", async () => {
    const parent = await create({ name: unique("Padre"), color: "amber" });
    expect((await patch(parent, { version: 1, color: null })).status).toBe(400);
    const child = await create({ name: "Hijo", parentId: parent.id, color: "pink" });
    const inherit = await patch(child, { version: 1, color: null });
    expect(inherit.status).toBe(200);
    expect(inherit.body.color).toBeNull();
  });

  it("PRJ-22 archiving archives the sub-projects too, and restoring brings them back", async () => {
    const top = await create({ name: unique("Blog"), color: "purple" });
    const mid = await create({ name: "Contenido", parentId: top.id });
    const leaf = await create({ name: "Ideas", parentId: mid.id });
    const card = (await call("POST", "/api/cards", { body: { text: "Escribir post", projectId: leaf.id } })).body;

    const archived = await patch(top, { version: 1, archived: true });
    expect(archived.status).toBe(200);
    expect(archived.body.archivedAt).not.toBeNull();
    for (const id of [mid.id, leaf.id]) {
      const p = await get(id);
      expect(p.archivedAt).toBe(archived.body.archivedAt);
      expect(p.version).toBe(2);
      expect((await auditRows(id)).map((r) => r.operation)).toEqual(["create", "update"]);
    }
    const cards = (await call("GET", "/api/cards")).body as { id: string; projectId: string | null }[];
    expect(cards.find((c) => c.id === card.id)?.projectId).toBe(leaf.id);

    const restored = await patch(top, { version: 2, archived: false });
    expect(restored.body.archivedAt).toBeNull();
    for (const id of [mid.id, leaf.id]) expect((await get(id)).archivedAt).toBeNull();
  });

  it("PRJ-22 archiving does not touch a sub-project that was already archived", async () => {
    const top = await create({ name: unique("Top"), color: "red" });
    const old = await create({ name: "Viejo", parentId: top.id });
    const first = (await patch(old, { version: 1, archived: true })).body as Project;
    await new Promise((r) => setTimeout(r, 5));
    await patch(top, { version: 1, archived: true });
    expect(await get(old.id)).toMatchObject({ archivedAt: first.archivedAt, version: 2 });
  });

  it("PRJ-22 there is no delete: DELETE answers 404 and the project stays", async () => {
    const p = await create({ name: unique("Queda"), color: "red" });
    expect((await call("DELETE", `/api/projects/${p.id}`)).status).toBe(404);
    expect(await get(p.id)).toBeDefined();
  });
});

describe("cards and projects", () => {
  it("PRJ-23 cards take a project on creation and on update, keeping stateSince and position", async () => {
    const p = await create({ name: unique("Moto"), color: "orange" });
    const q = await create({ name: unique("Salud"), color: "green" });
    const created = await call("POST", "/api/cards", { body: { text: "Cambiar aceite", projectId: p.id } });
    expect(created.status).toBe(201);
    expect(created.body.projectId).toBe(p.id);

    const card = created.body;
    await call("PATCH", `/api/cards/${card.id}`, { body: { version: 1, position: 2 } });
    const moved = await call("PATCH", `/api/cards/${card.id}`, { body: { version: 2, projectId: q.id } });
    expect(moved.body).toMatchObject({ projectId: q.id, position: 2, stateSince: card.stateSince });
    const none = await call("PATCH", `/api/cards/${card.id}`, { body: { version: 3, projectId: null } });
    expect(none.body.projectId).toBeNull();
  });

  it("PRJ-23 a card without project has projectId null", async () => {
    const res = await call("POST", "/api/cards", { body: { text: "Idea suelta" } });
    expect(res.body.projectId).toBeNull();
  });

  it("PRJ-23 an archived project is still accepted (for the import)", async () => {
    const p = await create({ name: unique("Archivado"), color: "red" });
    await patch(p, { version: 1, archived: true });
    expect((await call("POST", "/api/cards", { body: { text: "x", projectId: p.id } })).status).toBe(201);
  });

  it.each([
    ["an unknown project", () => crypto.randomUUID()],
    ["not a UUID", () => "moto"],
    ["a number", () => 7],
  ])("PRJ-23 refuses a card with %s as project (400)", async (_label, value) => {
    expect((await call("POST", "/api/cards", { body: { text: "x", projectId: value() } })).status).toBe(400);
    const card = (await call("POST", "/api/cards", { body: { text: "x" } })).body;
    expect((await call("PATCH", `/api/cards/${card.id}`, { body: { version: 1, projectId: value() } })).status).toBe(
      400,
    );
  });
});

describe("validation and audit", () => {
  it.each([
    ["body is an array", ["x"]],
    ["id not a UUID", { id: "moto", name: "x" }],
    ["name missing", {}],
    ["name not a string", { name: 3 }],
    ["name blank", { name: "  " }],
    ["name over 80 chars", { name: "n".repeat(81) }],
    ["description not a string", { name: "x", description: 1 }],
    ["description over 2000 chars", { name: "x", description: "d".repeat(2001) }],
    ["color not in the palette", { name: "x", color: "#ff0000" }],
    ["parentId not a UUID", { name: "x", parentId: "casa" }],
  ])("createProject refuses an invalid creation with 400: %s", async (_label, body) => {
    const res = await call("POST", "/api/projects", { body });
    expect(res.status).toBe(400);
    expect(typeof res.body.error).toBe("string");
  });

  it.each([
    ["no version", { name: "y" }],
    ["version not an integer", { version: "1", name: "y" }],
    ["nothing to change", { version: 1 }],
    ["a field that cannot change", { version: 1, createdAt: "2020-01-01T00:00:00.000Z" }],
    ["archived not a boolean", { version: 1, archived: "yes" }],
    ["name blank", { version: 1, name: " " }],
  ])("updateProject refuses an invalid update with 400: %s", async (_label, body) => {
    const p = await create({ name: unique("Valida"), color: "red" });
    expect((await patch(p, body)).status).toBe(400);
    expect((await get(p.id)).version).toBe(1);
  });

  it("PRJ-24 audits every changed project, and nothing for refused or no-op writes", async () => {
    const id = crypto.randomUUID();
    const name = unique("Auditado");
    await create({ id, name, color: "blue" });
    await call("POST", "/api/projects", { body: { id, name } }); // repeated creation
    await call("PATCH", `/api/projects/${id}`, { body: { version: 9, name: "x" } }); // stale
    await call("PATCH", `/api/projects/${id}`, { body: { version: 1, color: "black" } }); // invalid
    await call("PATCH", `/api/projects/${id}`, { body: { version: 1, description: "nueva" } });

    const rows = await auditRows(id);
    expect(rows.map((r) => r.operation)).toEqual(["create", "update"]);
    for (const r of rows) expect(r).toMatchObject({ actor: "pwa", entity: "projects", entity_id: id });
    expect(rows[0]!.before_json).toBeNull();
    expect(JSON.parse(rows[1]!.before_json as string).description).toBe("");
    expect(JSON.parse(rows[1]!.after_json as string)).toMatchObject({ description: "nueva", version: 2 });
  });

  it("PRJ-24 a project write whose audit insert fails is rolled back with it", async () => {
    await env.DB.prepare("ALTER TABLE audit_log RENAME TO audit_log_off").run();
    try {
      const id = crypto.randomUUID();
      const res = await call("POST", "/api/projects", { body: { id, name: unique("Sin"), color: "red" } });
      expect(res.status).toBe(500);
      expect(await env.DB.prepare("SELECT id FROM projects WHERE id = ?").bind(id).first()).toBeNull();
    } finally {
      await env.DB.prepare("ALTER TABLE audit_log_off RENAME TO audit_log").run();
    }
  });
});
