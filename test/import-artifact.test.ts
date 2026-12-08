// Migration contract: docs/migrations/0001-libreta-artifact.md (rules MIG-01 to MIG-07). The import is built from
// an invented export and an invented project list, run against the local D1 like `wrangler d1 execute` would run
// it, and read back through the API, so every imported card is also checked against docs/openapi.yaml.

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { buildImport, ImportError, NAMESPACE, uuidV5, type ArtifactItem } from "../scripts/import-artifact/transform";
import { call } from "./helpers";

const NOW = new Date("2026-12-09T15:00:00.000Z");

let seq = 0;
/** An artifact item with a fresh id; only the fields a test cares about need to be given. */
const item = (over: Partial<ArtifactItem> = {}): ArtifactItem => ({
  id: `t${Date.now().toString(36)}x${++seq}`,
  texto: `tarjeta ${seq}`,
  nota: "",
  url: "",
  links: null,
  estado: "pila",
  dia: "",
  diaFecha: "",
  hora: null,
  vence: "",
  orden: null,
  creado: "2026-10-15T12:00:00.000Z",
  actualizado: "2026-11-01T12:00:00.000Z",
  lote: "Sueltos",
  origen: "web",
  semana: false,
  propuesta: null,
  ...over,
});

/** Runs the statements all or nothing, as `wrangler d1 execute --file` does. */
const run = async (statements: string[]) => {
  await env.DB.batch(statements.map((s) => env.DB.prepare(s)));
};

const importAll = async (items: ArtifactItem[], projectsMd = "", now = NOW) => {
  const plan = await buildImport(items, projectsMd, now);
  await run(plan.statements);
  return plan;
};

const idOf = (artifactId: string) => uuidV5(artifactId, NAMESPACE);

/** The imported card as the app reads it (listCards), so it is also checked against the contract. */
const getCard = async (artifactId: string) => {
  const id = await idOf(artifactId);
  const res = await call("GET", "/api/cards");
  expect(res.status).toBe(200);
  const card = (res.body as { id: string }[]).find((c) => c.id === id);
  expect(card).toBeDefined();
  return card as any;
};

const auditRows = async (id: string) =>
  (await env.DB.prepare("SELECT * FROM audit_log WHERE entity_id = ? ORDER BY id").bind(id).all()).results;

/** A unique project name, so tests sharing the database never collide. */
const uniqueName = (base: string) => `${base} ${Date.now().toString(36)}${++seq}`;

describe("MIG-01 ids become UUIDs", () => {
  it("MIG-01 uuidV5 matches the RFC 4122 / 9562 algorithm", async () => {
    // Known vector: the DNS namespace and "www.example.com".
    expect(await uuidV5("www.example.com", "6ba7b810-9dad-11d1-80b4-00c04fd430c8")).toBe(
      "2ed6657d-e927-568b-95e1-2665a8aea6a2",
    );
  });

  it("MIG-01 the same artifact id always gives the same UUID, and the card is reachable by it", async () => {
    const a = item({ id: `m${++seq}` });
    const b = item({ id: `c-20261207-${++seq}` });
    const plan = await importAll([a, b]);
    const ids = plan.cards.map((c) => c.id);
    expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(ids[0]).toBe(await idOf(a.id));
    expect(ids[0]).not.toBe(ids[1]);
    expect((await buildImport([a, b], "", NOW)).cards.map((c) => c.id)).toEqual(ids);
    expect((await getCard(a.id)).text).toBe(a.texto);
  });
});

describe("MIG-02 states and fields", () => {
  it("MIG-02 maps every state and copies text, note, dates, due date and position", async () => {
    const states = { inbox: "inbox", semana: "week", pila: "backlog", referencia: "reference", hecho: "done", descartado: "discarded" };
    const items = Object.keys(states).map((estado) =>
      item({ estado, texto: `  ${estado} con espacios  `, nota: " una nota ", vence: "2026-12-20", orden: 3 }),
    );
    await importAll(items);
    for (const it of items) {
      const card = await getCard(it.id);
      expect(card.state).toBe(states[it.estado as keyof typeof states]);
      expect(card.text).toBe(`${it.estado} con espacios`);
      expect(card.note).toBe("una nota");
      expect(card.dueDate).toBe("2026-12-20");
      expect(card.position).toBe(3);
      expect(card.createdAt).toBe("2026-10-15T12:00:00.000Z");
      expect(card.updatedAt).toBe("2026-11-01T12:00:00.000Z");
      expect(card.version).toBe(1);
    }
  });

  it("MIG-02 empty fields become none", async () => {
    const it = item({ vence: "", orden: null, nota: "" });
    await importAll([it]);
    const card = await getCard(it.id);
    expect(card).toMatchObject({ dueDate: null, position: null, note: "", links: [], projectId: null, day: null, time: null });
  });

  it("MIG-02 day and time are kept only for this week's cards (CARD-26)", async () => {
    const week = item({ estado: "semana", diaFecha: "2026-12-10", hora: "09:30" });
    const weekNoDay = item({ estado: "semana", diaFecha: "", hora: "" });
    const done = item({ estado: "hecho", diaFecha: "2026-11-02", hora: "21:00", hechoEn: "2026-11-02" });
    await importAll([week, weekNoDay, done]);
    expect(await getCard(week.id)).toMatchObject({ day: "2026-12-10", time: "09:30" });
    expect(await getCard(weekNoDay.id)).toMatchObject({ day: null, time: null });
    expect(await getCard(done.id)).toMatchObject({ day: null, time: null });
  });

  it.each([
    ["an unknown state", { estado: "archivado" }],
    ["an empty text", { texto: "   " }],
    ["a text longer than 500 characters", { texto: "a".repeat(501) }],
    ["a note longer than 5000 characters", { nota: "a".repeat(5001) }],
    ["a time that is not HH:MM", { estado: "semana", diaFecha: "2026-12-10", hora: "9.30" }],
    ["a day that is not a real date", { estado: "semana", diaFecha: "2026-02-30" }],
    ["a due date that is not a date", { vence: "pronto" }],
    ["a link that is not http(s)", { links: [{ u: "ftp://example.com/x", t: "" }] }],
    ["a link title longer than 200 characters", { links: [{ u: "https://example.com/x", t: "a".repeat(201) }] }],
  ])("MIG-02 stops with the card's id on %s, writing nothing", async (_name, over) => {
    const good = item();
    const bad = item(over as Partial<ArtifactItem>);
    const attempt = buildImport([good, bad], "", NOW);
    await expect(attempt).rejects.toThrow(ImportError);
    await expect(attempt).rejects.toThrow(bad.id);
  });
});

describe("MIG-03 links", () => {
  it("MIG-03 url goes first, then links, without repeated URLs", async () => {
    const it = item({
      url: "https://example.com/a",
      links: [
        { u: "https://example.com/b", t: "Bee" },
        { u: "https://example.com/a", t: "repetido" },
      ],
    });
    await importAll([it]);
    expect((await getCard(it.id)).links).toEqual([
      { url: "https://example.com/a", title: "" },
      { url: "https://example.com/b", title: "Bee" },
    ]);
  });

  it("MIG-03 links in the text move to the links (CARD-27); a text left empty becomes the site name", async () => {
    const mixed = item({ texto: "Ver esto https://example.com/video  después", links: [{ u: "https://example.com/doc", t: "Doc" }] });
    const only = item({ texto: "https://www.example.org/x" });
    await importAll([mixed, only]);
    const a = await getCard(mixed.id);
    expect(a.text).toBe("Ver esto después");
    expect(a.links).toEqual([
      { url: "https://example.com/doc", title: "Doc" },
      { url: "https://example.com/video", title: "" },
    ]);
    const b = await getCard(only.id);
    expect(b.text).toBe("example.org");
    expect(b.links).toEqual([{ url: "https://www.example.org/x", title: "" }]);
  });

  it("MIG-03 links over 20 are appended to the note as 'Más links:' lines", async () => {
    const links = Array.from({ length: 22 }, (_, i) => ({ u: `https://example.com/${i}`, t: i === 21 ? "Último" : "" }));
    const it = item({ nota: "Nota original", links });
    await importAll([it]);
    const card = await getCard(it.id);
    expect(card.links).toHaveLength(20);
    expect(card.links[19].url).toBe("https://example.com/19");
    expect(card.note).toBe("Nota original\n\nMás links:\nhttps://example.com/20\nÚltimo: https://example.com/21");
  });
});

describe("MIG-04 days in stage", () => {
  it("MIG-04 a done card uses actualizado when it falls on hechoEn in Argentina time", async () => {
    // 2026-11-05T01:30Z is still 2026-11-04 in Argentina (UTC-3).
    const it = item({ estado: "hecho", hechoEn: "2026-11-04", actualizado: "2026-11-05T01:30:00.000Z" });
    await importAll([it]);
    expect((await getCard(it.id)).stateSince).toBe("2026-11-05T01:30:00.000Z");
  });

  it("MIG-04 otherwise a done card starts at 00:00 of hechoEn in Argentina", async () => {
    const it = item({ estado: "hecho", hechoEn: "2026-11-04", actualizado: "2026-11-20T10:00:00.000Z" });
    await importAll([it]);
    expect((await getCard(it.id)).stateSince).toBe("2026-11-04T03:00:00.000Z");
  });

  it("MIG-04 every other card, and a done card without hechoEn, starts at the import time", async () => {
    const pila = item({ estado: "pila", hechoEn: "2026-11-04" });
    const done = item({ estado: "hecho" });
    await importAll([pila, done]);
    expect((await getCard(pila.id)).stateSince).toBe(NOW.toISOString());
    expect((await getCard(done.id)).stateSince).toBe(NOW.toISOString());
  });
});

describe("MIG-05 projects", () => {
  it("MIG-05 creates the listed projects, their parents, colours by PRJ-17, and sets each card's project; --- ends the list", async () => {
    const top1 = uniqueName("Casa");
    const top2 = uniqueName("Estudio");
    const inCasa = item();
    const inSub = item();
    const loose = item();
    const md = [
      "# Projects (invented)",
      "- Intro line with an id that is not a card line: `nada`",
      "",
      `**${top1}**`,
      `- \`${inCasa.id}\` Arreglar algo`,
      "",
      `**${top2} › Cursos › Curso A** (comment after the name)`,
      `- \`${inSub.id}\` Ver la clase`,
      "",
      `**${top2} › Otro** (no cards yet)`,
      "",
      "---",
      "**Sin proyecto** (after the end of the list: not a project)",
      `- \`${loose.id}\` Suelta`,
    ].join("\n");
    const plan = await importAll([inCasa, inSub, loose], md);

    const projects = (await call("GET", "/api/projects")).body as { id: string; name: string; parentId: string | null; color: string | null }[];
    const byId = new Map(projects.map((p) => [p.id, p]));
    const path = async (p: string) => byId.get(await uuidV5(p, NAMESPACE));
    const casa = await path(top1);
    const estudio = await path(top2);
    const cursos = await path(`${top2} › Cursos`);
    const cursoA = await path(`${top2} › Cursos › Curso A`);
    const otro = await path(`${top2} › Otro`);
    expect([casa?.name, estudio?.name, cursos?.name, cursoA?.name, otro?.name]).toEqual([top1, top2, "Cursos", "Curso A", "Otro"]);
    expect(casa?.parentId).toBeNull();
    expect(cursos?.parentId).toBe(estudio?.id);
    expect(cursoA?.parentId).toBe(cursos?.id);
    expect(otro?.parentId).toBe(estudio?.id);
    // PRJ-17 in list order: the first top-level project takes the first palette colour, the next one the second.
    expect([casa?.color, estudio?.color]).toEqual(["red", "orange"]);
    expect([cursos?.color, cursoA?.color, otro?.color]).toEqual([null, null, null]);
    expect(plan.projects).toHaveLength(5);

    expect((await getCard(inCasa.id)).projectId).toBe(casa?.id);
    expect((await getCard(inSub.id)).projectId).toBe(cursoA?.id);
    expect((await getCard(loose.id)).projectId).toBeNull();
  });

  it("MIG-05 stops if the list names a card that is not in the export, or one card twice", async () => {
    const it = item();
    await expect(buildImport([it], `**${uniqueName("P")}**\n- \`no-existe\` x`, NOW)).rejects.toThrow("no-existe");
    await expect(buildImport([it], `**${uniqueName("P")}**\n- \`${it.id}\` x\n**${uniqueName("Q")}**\n- \`${it.id}\` x`, NOW)).rejects.toThrow(it.id);
  });
});

describe("MIG-06 audited", () => {
  it("MIG-06 each created card and project adds one audit row: actor script, operation create, the row as after", async () => {
    const name = uniqueName("Auditado");
    const it = item({ estado: "semana", diaFecha: "2026-12-10" });
    await importAll([it], `**${name}**\n- \`${it.id}\` x`);
    const card = await getCard(it.id);
    const cardRows = await auditRows(card.id);
    expect(cardRows).toHaveLength(1);
    expect(cardRows[0]).toMatchObject({ actor: "script", operation: "create", entity: "cards", before_json: null, changed_at: NOW.toISOString() });
    expect(JSON.parse(cardRows[0]!.after_json as string)).toEqual(card);

    const projectId = await uuidV5(name, NAMESPACE);
    const projectRows = await auditRows(projectId);
    expect(projectRows).toHaveLength(1);
    expect(projectRows[0]).toMatchObject({ actor: "script", operation: "create", entity: "projects", before_json: null });
    expect(JSON.parse(projectRows[0]!.after_json as string)).toMatchObject({ id: projectId, name, version: 1 });
  });
});

describe("MIG-07 safe to run again", () => {
  it("MIG-07 a second run changes nothing and adds no audit rows", async () => {
    const name = uniqueName("Repetido");
    const it = item();
    const md = `**${name}**\n- \`${it.id}\` x`;
    await importAll([it], md);
    const before = await getCard(it.id);
    await importAll([it], md, new Date("2026-12-10T15:00:00.000Z"));
    expect(await getCard(it.id)).toEqual(before);
    expect(await auditRows(before.id)).toHaveLength(1);
    expect(await auditRows(await uuidV5(name, NAMESPACE))).toHaveLength(1);
  });

  it("MIG-07 a newer export only adds the new cards; changes to imported cards are not carried", async () => {
    const old = item({ texto: "versión vieja" });
    await importAll([old]);
    const changed = { ...old, texto: "versión nueva en el artifact" };
    const fresh = item();
    await importAll([changed, fresh]);
    expect((await getCard(old.id)).text).toBe("versión vieja");
    expect((await getCard(fresh.id)).text).toBe(fresh.texto);
  });
});

describe("expected counts", () => {
  it("MIG-02 the plan gives the expected cards per state and the query that checks them", async () => {
    const plan = await buildImport([item({ estado: "pila" }), item({ estado: "pila" }), item({ estado: "hecho" })], "", NOW);
    expect(plan.expected).toEqual({ inbox: 0, week: 0, backlog: 2, reference: 0, done: 1, discarded: 0 });
    expect(plan.checkSql).toMatch(/SELECT state, COUNT\(\*\)/);
  });
});
