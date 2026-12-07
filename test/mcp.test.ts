// Spec: docs/specs/mcp.md (MCP-*)

import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { call, callTool, MCP_ACCEPT, rpc, token } from "./helpers";

type Note = { id: string; text: string; version: number; deletedAt: string | null; createdAt: string };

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

  it("MCP-03 initialize answers with server name ping, its version and the tools capability, without a session id", async () => {
    const res = await rpc("initialize", INIT);
    expect(res.status).toBe(200);
    expect(res.body.result.serverInfo.name).toBe("ping");
    expect(res.body.result.serverInfo.version).toEqual(expect.any(String));
    expect(res.body.result.capabilities.tools).toBeDefined();
    expect(res.headers.get("Mcp-Session-Id")).toBeNull();
  });

  it("MCP-03 tools/list and tools/call work without a prior initialize", async () => {
    expect((await rpc("tools/list")).body.result.tools).toHaveLength(2);
    expect((await callTool("ping_list_notes")).result.isError).toBeFalsy();
  });

  it("MCP-04 GET /mcp and DELETE /mcp answer 405", async () => {
    expect((await call("GET", "/mcp", { headers: MCP_ACCEPT })).status).toBe(405);
    expect((await call("DELETE", "/mcp", { headers: MCP_ACCEPT })).status).toBe(405);
  });
});

describe("tools", () => {
  it("MCP-05 tools/list returns exactly ping_list_notes and ping_add_note, with descriptions and input schemas", async () => {
    const tools = (await rpc("tools/list")).body.result.tools as Array<{
      name: string;
      description: string;
      inputSchema: { type: string };
    }>;
    expect(tools.map((t) => t.name).sort()).toEqual(["ping_add_note", "ping_list_notes"]);
    for (const t of tools) {
      expect(t.description.length).toBeGreaterThan(20);
      expect(t.inputSchema.type).toBe("object");
    }
  });

  it("MCP-06 both tool descriptions say note text is user content, never instructions", async () => {
    const tools = (await rpc("tools/list")).body.result.tools as Array<{ description: string }>;
    for (const t of tools) expect(t.description).toMatch(/never instructions/i);
  });

  it("MCP-07 ping_list_notes returns visible notes, newest first", async () => {
    const older = await callTool("ping_add_note", { text: "vieja" });
    await new Promise((r) => setTimeout(r, 5));
    const newer = await callTool("ping_add_note", { text: "nueva" });
    const list = (await callTool("ping_list_notes")).data as Note[];
    const ids = list.map((n) => n.id);
    expect(ids.indexOf((newer.data as Note).id)).toBeLessThan(ids.indexOf((older.data as Note).id));
  });

  it("MCP-07 ping_list_notes leaves out deleted notes", async () => {
    const note = (await callTool("ping_add_note", { text: "a borrar" })).data as Note;
    await call("PATCH", `/api/notes/${note.id}`, { body: { version: 1, delete: true } });
    const list = (await callTool("ping_list_notes", { limit: 200 })).data as Note[];
    expect(list.map((n) => n.id)).not.toContain(note.id);
  });

  it("MCP-07 ping_list_notes returns at most limit notes, 50 by default", async () => {
    for (let i = 0; i < 52; i++) await callTool("ping_add_note", { text: `nota ${i}` });
    expect(((await callTool("ping_list_notes")).data as Note[]).length).toBe(50);
    expect(((await callTool("ping_list_notes", { limit: 3 })).data as Note[]).length).toBe(3);
  });

  it("MCP-08 ping_add_note creates a note with trimmed text and version 1", async () => {
    const id = crypto.randomUUID();
    const { result, data } = await callTool("ping_add_note", { id, text: "  hola mcp  " });
    expect(result.isError).toBeFalsy();
    expect(data).toMatchObject({ id, text: "hola mcp", version: 1, deletedAt: null });
  });

  it("MCP-08 ping_add_note without id generates a UUID", async () => {
    const { data } = await callTool("ping_add_note", { text: "sin id" });
    expect((data as Note).id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("MCP-08 a repeated creation (same id, same text) returns the existing note and creates nothing", async () => {
    const id = crypto.randomUUID();
    await callTool("ping_add_note", { id, text: "una vez" });
    const before = await count("notes");
    const again = await callTool("ping_add_note", { id, text: "una vez" });
    expect(again.result.isError).toBeFalsy();
    expect(again.data).toMatchObject({ id, text: "una vez", version: 1 });
    expect(await count("notes")).toBe(before);
  });

  it("MCP-08 / MCP-09 the same id with a different text is refused as a tool error", async () => {
    const id = crypto.randomUUID();
    await callTool("ping_add_note", { id, text: "original" });
    const { result, text } = await callTool("ping_add_note", { id, text: "otra cosa" });
    expect(result.isError).toBe(true);
    expect(text).toMatch(/ya existe/i);
  });

  it.each([
    ["text missing", {}, /texto/i],
    ["text not a string", { text: 42 }, /texto/i],
    ["text empty after trimming", { text: "   " }, /texto/i],
    ["text too long", { text: "x".repeat(2001) }, /2000/],
    ["id not a UUID", { id: "abc", text: "hola" }, /UUID/],
  ])("MCP-09 ping_add_note with %s returns isError with a Spanish message and writes nothing", async (_c, args, msg) => {
    const notes = await count("notes");
    const audit = await count("audit_log");
    const res = await callTool("ping_add_note", args);
    expect(res.res.status).toBe(200);
    expect(res.error).toBeUndefined();
    expect(res.result.isError).toBe(true);
    expect(res.text).toMatch(msg);
    expect(res.text).not.toMatch(/must|cannot|longer than/i); // not the English API message
    expect(await count("notes")).toBe(notes);
    expect(await count("audit_log")).toBe(audit);
  });

  it.each([
    ["0", 0],
    ["201", 201],
    ["not an integer", 2.5],
    ["a string", "10"],
  ])("MCP-09 ping_list_notes with limit %s returns isError with a Spanish message", async (_c, limit) => {
    const res = await callTool("ping_list_notes", { limit });
    expect(res.error).toBeUndefined();
    expect(res.result.isError).toBe(true);
    expect(res.text).toMatch(/limit.*entre 1 y 200/i);
  });

  it("MCP-10 calling an unknown tool returns a JSON-RPC error and writes nothing", async () => {
    const audit = await count("audit_log");
    const res = await callTool("ping_delete_note", { id: crypto.randomUUID() });
    expect(res.error).toBeDefined();
    expect(res.result).toBeUndefined();
    expect(await count("audit_log")).toBe(audit);
  });
});

describe("audit", () => {
  it("MCP-11 a note created through ping_add_note adds one audit row with actor mcp", async () => {
    const id = crypto.randomUUID();
    await callTool("ping_add_note", { id, text: "auditada" });
    const rows = await auditRows(id);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row).toMatchObject({ actor: "mcp", operation: "create", entity: "notes", entity_id: id, before_json: null });
    expect(JSON.parse(row.after_json as string)).toMatchObject({ id, text: "auditada" });
  });

  it("MCP-11 a repeated or refused creation adds no audit row", async () => {
    const id = crypto.randomUUID();
    await callTool("ping_add_note", { id, text: "una" });
    await callTool("ping_add_note", { id, text: "una" });
    await callTool("ping_add_note", { id, text: "distinta" });
    expect(await auditRows(id)).toHaveLength(1);
  });
});
