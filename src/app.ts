import { Hono } from "hono";
import type { JWTVerifyGetKey } from "jose";
import { requireAccess, type AccessBindings, type AccessIdentity } from "./core/access";
import { createCard, listCards, updateCard, type CardResult } from "./cards";
import { handleMcp } from "./mcp";
import { createProject, listProjects, updateProject, type ProjectResult } from "./projects";
import { createNote, listNotes, updateNote, type Note, type Result } from "./notes";

export interface Bindings extends AccessBindings {
  DB: D1Database;
  ASSETS: Fetcher;
}

export interface AppDeps {
  /** Where Access public keys come from. Production: the team's JWKS URL. Tests: a local key set. */
  getKeyFor: (env: Bindings) => JWTVerifyGetKey;
}

export type AppEnv = { Bindings: Bindings; Variables: { identity: AccessIdentity } };

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function createApp(deps: AppDeps) {
  const app = new Hono<AppEnv>();

  // Every /api response is private and must never be cached by the browser, the service worker or Cloudflare.
  app.use("/api/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });
  app.use("/api/*", requireAccess<Bindings>(deps.getKeyFor));

  // The MCP connector (docs/specs/mcp.md) is private in the same way: same no-store header (MCP-02) and the same
  // Access gate (MCP-01). Claude reaches it through Access Managed OAuth, which forwards the same JWT (ADR-0013).
  app.use("/mcp", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });
  app.use("/mcp", requireAccess<Bindings>(deps.getKeyFor));
  app.post("/mcp", (c) => handleMcp(c.req.raw, c.env.DB));
  // Stateless: no SSE stream to open (GET) and no session to close (DELETE) (MCP-04).
  app.all("/mcp", (c) => c.json({ error: "Method not allowed" }, 405, { Allow: "POST" }));

  const reply = (c: { json: (body: unknown, status?: number) => Response }, result: Result<Note>, okStatus = 200) => {
    if (result.ok) return c.json(result.value, result.created ? 201 : okStatus);
    switch (result.error) {
      case "invalid":
        return c.json({ error: result.message }, 400);
      case "not_found":
        return c.json({ error: "Not found" }, 404);
      case "conflict":
        return c.json({ error: "Changed since you read it", current: result.current }, 409);
    }
  };

  const replyCard = (c: { json: (body: unknown, status?: number) => Response }, result: CardResult) => {
    if (result.ok) return c.json(result.value, result.created ? 201 : 200);
    switch (result.error) {
      case "invalid":
        return c.json({ error: result.message }, 400);
      case "not_found":
        return c.json({ error: "Not found" }, 404);
      case "conflict":
        return c.json({ error: "Changed since you read it", current: result.current }, 409);
    }
  };

  const replyProject = (c: { json: (body: unknown, status?: number) => Response }, result: ProjectResult) => {
    if (result.ok) return c.json(result.value, result.created ? 201 : 200);
    switch (result.error) {
      case "invalid":
        return c.json({ error: result.message }, 400);
      case "not_found":
        return c.json({ error: "Not found" }, 404);
      case "name_taken":
        return c.json({ error: result.message }, 409);
      case "conflict":
        return c.json({ error: "Changed since you read it", current: result.current }, 409);
    }
  };

  app.get("/api/me", (c) => c.json({ email: c.var.identity.email }));

  // Cards (docs/specs/cards.md, docs/openapi.yaml). No delete route: discarding is a state (CARD-09).
  app.get("/api/cards", async (c) => c.json(await listCards(c.env.DB)));

  app.post("/api/cards", async (c) => {
    const body = await readJson(c.req.raw);
    if (!body) return c.json({ error: "Body must be a JSON object" }, 400);
    return replyCard(c, await createCard(c.env.DB, body, "pwa"));
  });

  app.patch("/api/cards/:id", async (c) => {
    const body = await readJson(c.req.raw);
    if (!body) return c.json({ error: "Body must be a JSON object" }, 400);
    return replyCard(c, await updateCard(c.env.DB, c.req.param("id"), body, "pwa"));
  });

  app.get("/api/notes", async (c) => c.json(await listNotes(c.env.DB)));

  app.post("/api/notes", async (c) => {
    const body = await readJson(c.req.raw);
    if (!body) return c.json({ error: "Body must be a JSON object" }, 400);
    return reply(c, await createNote(c.env.DB, body, "pwa"));
  });

  app.patch("/api/notes/:id", async (c) => {
    const body = await readJson(c.req.raw);
    if (!body) return c.json({ error: "Body must be a JSON object" }, 400);
    return reply(c, await updateNote(c.env.DB, c.req.param("id"), body, "pwa"));
  });

  // Projects (docs/specs/projects.md, PRJ-16 to PRJ-24). No delete route: archiving is the soft delete (PRJ-22).
  app.get("/api/projects", async (c) => c.json(await listProjects(c.env.DB)));

  app.post("/api/projects", async (c) => {
    const body = await readJson(c.req.raw);
    if (!body) return c.json({ error: "Body must be a JSON object" }, 400);
    return replyProject(c, await createProject(c.env.DB, body, "pwa"));
  });

  app.patch("/api/projects/:id", async (c) => {
    const body = await readJson(c.req.raw);
    if (!body) return c.json({ error: "Body must be a JSON object" }, 400);
    return replyProject(c, await updateProject(c.env.DB, c.req.param("id"), body, "pwa"));
  });

  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

  // Anything else is a static file (normally served before the Worker runs; this is the fallback).
  app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: "Internal error" }, 500);
  });

  return app;
}
