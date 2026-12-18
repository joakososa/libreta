// Data access for `projects` (docs/specs/projects.md, server rules PRJ-16 to PRJ-24 and PRJ-36 to PRJ-40). Shared by
// every actor, like cards.

import { discardStatements, openCardsOf } from "./cards";
import { auditIfChanged, type Actor } from "./core/audit";

export const NAME_MAX = 80;
export const DESCRIPTION_MAX = 2000;
/** Fixed palette (PRJ-01); the app maps each name to shades readable in light and dark mode. */
export const PALETTE = ["red", "orange", "amber", "green", "teal", "cyan", "blue", "indigo", "purple", "pink"] as const;
export type Color = (typeof PALETTE)[number];
/** PRJ-36: a project has an end; maintenance never ends. */
export const KINDS = ["project", "maintenance"] as const;
export type Kind = (typeof KINDS)[number];

export interface Project {
  id: string;
  name: string;
  description: string;
  color: Color | null;
  parentId: string | null;
  archivedAt: string | null;
  kind: Kind;
  position: number | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

interface ProjectRow {
  id: string;
  name: string;
  description: string;
  color: Color | null;
  parent_id: string | null;
  archived_at: string | null;
  kind: Kind;
  position: number | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

const fromRow = (row: ProjectRow): Project => ({
  id: row.id,
  name: row.name,
  description: row.description,
  color: row.color,
  parentId: row.parent_id,
  archivedAt: row.archived_at,
  kind: row.kind,
  position: row.position,
  completedAt: row.completed_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  version: row.version,
});

export type ProjectResult =
  | { ok: true; value: Project; created?: boolean }
  | { ok: false; error: "invalid"; message: string }
  | { ok: false; error: "not_found" }
  | { ok: false; error: "name_taken"; message: string }
  | { ok: false; error: "conflict"; current: Project };

const invalid = (message: string): ProjectResult => ({ ok: false, error: "invalid", message });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

function validName(value: unknown): string | { message: string } {
  if (typeof value !== "string") return { message: "name must be a string" };
  const trimmed = value.trim();
  if (trimmed === "") return { message: "name cannot be empty" };
  if (trimmed.length > NAME_MAX) return { message: `name is longer than ${NAME_MAX} characters` };
  return trimmed;
}

function validDescription(value: unknown): string | { message: string } {
  if (typeof value !== "string") return { message: "description must be a string" };
  const trimmed = value.trim();
  if (trimmed.length > DESCRIPTION_MAX) return { message: `description is longer than ${DESCRIPTION_MAX} characters` };
  return trimmed;
}

const isKind = (value: unknown): value is Kind => typeof value === "string" && (KINDS as readonly string[]).includes(value);
const isPosition = (value: unknown): value is number | null =>
  value === null || (typeof value === "number" && Number.isInteger(value) && value >= 0);
/** PRJ-18, PRJ-32: a parent must be neither archived nor completed. */
const isActive = (p: Project | undefined): p is Project => !!p && p.archivedAt === null && p.completedAt === null;

const isColor = (value: unknown): value is Color => typeof value === "string" && (PALETTE as readonly string[]).includes(value);

const sameName = (a: string, b: string) => a.toLocaleLowerCase("es") === b.toLocaleLowerCase("es");

// ---- Reads ------------------------------------------------------------------------------------------------------

/** Every project, archived ones included, oldest first (listProjects). */
export async function listProjects(db: D1Database): Promise<Project[]> {
  const { results } = await db.prepare("SELECT * FROM projects ORDER BY created_at, id").all<ProjectRow>();
  return results.map(fromRow);
}

export async function getProject(db: D1Database, id: string): Promise<Project | null> {
  const row = await db.prepare("SELECT * FROM projects WHERE id = ?").bind(id).first<ProjectRow>();
  return row ? fromRow(row) : null;
}

/** PRJ-17: the palette colour used by the fewest active top-level projects (ties: palette order). */
function leastUsedColor(all: Project[], exceptId?: string): Color {
  const uses = new Map<Color, number>(PALETTE.map((c) => [c, 0]));
  for (const p of all) {
    if (p.id !== exceptId && p.parentId === null && p.archivedAt === null && p.color) {
      uses.set(p.color, (uses.get(p.color) ?? 0) + 1);
    }
  }
  return PALETTE.reduce((best, c) => (uses.get(c)! < uses.get(best)! ? c : best), PALETTE[0]);
}

const siblingHasName = (all: Project[], parentId: string | null, name: string, exceptId?: string) =>
  all.some((p) => p.id !== exceptId && p.parentId === parentId && sameName(p.name, name));

/** The parents of `p`, nearest first. */
function ancestors(all: Project[], p: Project): Project[] {
  const out: Project[] = [];
  for (let x = all.find((q) => q.id === p.parentId); x && !out.includes(x); x = all.find((q) => q.id === x!.parentId)) {
    out.push(x);
  }
  return out;
}

/** Every project below `id`, at any depth. */
function descendants(all: Project[], id: string): Project[] {
  const out: Project[] = [];
  const queue = [id];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const p of all) {
      if (p.parentId === current) {
        out.push(p);
        queue.push(p.id);
      }
    }
  }
  return out;
}

// ---- Writes -----------------------------------------------------------------------------------------------------

/** Creates a project (PRJ-16 to PRJ-20). Idempotent by id (ADR-0007). */
const CREATABLE = ["id", "name", "description", "color", "parentId", "kind"];

export async function createProject(
  db: D1Database,
  input: { id?: unknown; name?: unknown; description?: unknown; color?: unknown; parentId?: unknown; kind?: unknown },
  actor: Actor,
  now: Date = new Date(),
): Promise<ProjectResult> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return invalid("body must be an object");
  const extra = Object.keys(input).filter((k) => !CREATABLE.includes(k));
  if (extra.length > 0) return invalid(`cannot set: ${extra.join(", ")}`);
  if (input.kind !== undefined && !isKind(input.kind)) return invalid(`kind must be one of: ${KINDS.join(", ")}`);
  let id: string;
  if (input.id === undefined) id = crypto.randomUUID();
  else if (isUuid(input.id)) id = input.id.toLowerCase();
  else return invalid("id must be a UUID");

  const name = validName(input.name);
  if (typeof name !== "string") return invalid(name.message);
  const description = input.description === undefined ? "" : validDescription(input.description);
  if (typeof description !== "string") return invalid(description.message);
  if (input.color !== undefined && input.color !== null && !isColor(input.color)) {
    return invalid(`color must be one of: ${PALETTE.join(", ")}`);
  }
  if (input.parentId !== undefined && input.parentId !== null && !isUuid(input.parentId)) {
    return invalid("parentId must be a UUID or null");
  }
  const parentId = isUuid(input.parentId) ? input.parentId.toLowerCase() : null;

  // A retry of a creation that already happened (PRJ-20) is answered before any other check.
  const existing = await getProject(db, id);
  if (existing) {
    return existing.name === name
      ? { ok: true, value: existing, created: false }
      : { ok: false, error: "conflict", current: existing };
  }

  const all = await listProjects(db);
  const parent = parentId === null ? undefined : all.find((p) => p.id === parentId);
  if (parentId !== null && !isActive(parent)) return invalid("parentId must be an existing, active project");
  // PRJ-36: a sub-project has its parent's kind.
  if (parent && input.kind !== undefined && input.kind !== parent.kind) {
    return invalid("a sub-project has the kind of its parent");
  }
  const kind: Kind = parent ? parent.kind : ((input.kind as Kind | undefined) ?? "project");
  if (siblingHasName(all, parentId, name)) {
    return { ok: false, error: "name_taken", message: "Another project with the same parent has that name" };
  }

  const color: Color | null = isColor(input.color) ? input.color : parentId === null ? leastUsedColor(all) : null;
  const ts = now.toISOString();
  const project: Project = {
    id,
    name,
    description,
    color,
    parentId,
    archivedAt: null,
    kind,
    position: null, // PRJ-37: a new project goes last
    completedAt: null,
    createdAt: ts,
    updatedAt: ts,
    version: 1,
  };

  const [insert] = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO projects (id, name, description, color, parent_id, archived_at, kind, position,
           completed_at, created_at, updated_at, version)
         VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, NULL, ?, ?, 1)`,
      )
      .bind(id, name, description, color, parentId, kind, ts, ts),
    auditIfChanged(db, { changedAt: ts, actor, operation: "create", entity: "projects", entityId: id, before: null, after: project }),
  ]);
  if (insert?.meta.changes === 1) return { ok: true, value: project, created: true };

  // Created by someone else between our check and our insert.
  const raced = await getProject(db, id);
  if (raced && raced.name === name) return { ok: true, value: raced, created: false };
  if (raced) return { ok: false, error: "conflict", current: raced };
  return { ok: false, error: "not_found" };
}

const EDITABLE = ["name", "description", "color", "parentId", "archived", "kind", "position", "completed", "discardOpenCards"] as const;

/**
 * Partial update, move, archive, kind, priority and completion (PRJ-17, PRJ-18, PRJ-21, PRJ-22, PRJ-36 to PRJ-39).
 * Every project that changes with it (its subtree) and every card it discards is written in the same transaction.
 */
export async function updateProject(
  db: D1Database,
  id: string,
  input: Record<string, unknown>,
  actor: Actor,
  now: Date = new Date(),
): Promise<ProjectResult> {
  if (typeof input.version !== "number" || !Number.isInteger(input.version)) {
    return invalid("version (integer) is required");
  }
  const keys = Object.keys(input).filter((k) => k !== "version");
  const notEditable = keys.filter((k) => !(EDITABLE as readonly string[]).includes(k));
  if (notEditable.length > 0) return invalid(`cannot change: ${notEditable.join(", ")}`);
  if (keys.length === 0) return invalid("nothing to change");
  const has = (k: (typeof EDITABLE)[number]) => k in input;

  let name: string | undefined;
  if (has("name")) {
    const v = validName(input.name);
    if (typeof v !== "string") return invalid(v.message);
    name = v;
  }
  let description: string | undefined;
  if (has("description")) {
    const v = validDescription(input.description);
    if (typeof v !== "string") return invalid(v.message);
    description = v;
  }
  if (has("color") && input.color !== null && !isColor(input.color)) {
    return invalid(`color must be one of: ${PALETTE.join(", ")}`);
  }
  if (has("parentId") && input.parentId !== null && !isUuid(input.parentId)) {
    return invalid("parentId must be a UUID or null");
  }
  if (has("archived") && typeof input.archived !== "boolean") return invalid("archived must be true or false");
  if (has("kind") && !isKind(input.kind)) return invalid(`kind must be one of: ${KINDS.join(", ")}`);
  if (has("position") && !isPosition(input.position)) return invalid("position must be an integer >= 0 or null");
  if (has("completed") && typeof input.completed !== "boolean") return invalid("completed must be true or false");
  if (has("discardOpenCards")) {
    if (typeof input.discardOpenCards !== "boolean") return invalid("discardOpenCards must be true or false");
    if (input.completed !== true) return invalid("discardOpenCards only goes with completed: true");
  }

  const all = await listProjects(db);
  const before = all.find((p) => p.id === id);
  if (!before) return { ok: false, error: "not_found" };
  if (before.version !== input.version) return { ok: false, error: "conflict", current: before };

  const parentId = has("parentId") ? (input.parentId === null ? null : (input.parentId as string).toLowerCase()) : before.parentId;
  const moved = parentId !== before.parentId;
  const below = descendants(all, id);
  const parent = parentId === null ? undefined : all.find((p) => p.id === parentId);
  if (moved && parentId !== null) {
    if (parentId === id || below.some((p) => p.id === parentId)) {
      return invalid("a project cannot be moved under itself or under one of its sub-projects");
    }
    if (!isActive(parent)) return invalid("parentId must be an existing, active project");
  }

  let color: Color | null = has("color") ? (input.color as Color | null) : before.color;
  if (parentId === null && color === null) {
    if (has("color")) return invalid("a top-level project always has a colour");
    color = leastUsedColor(all, id); // PRJ-17: moved to the top level without a colour
  }

  const nextName = name ?? before.name;
  if ((nextName !== before.name || moved) && siblingHasName(all, parentId, nextName, id)) {
    return { ok: false, error: "name_taken", message: "Another project with the same parent has that name" };
  }

  // PRJ-36: a whole tree has its top-level project's kind.
  let kind: Kind = has("kind") ? (input.kind as Kind) : before.kind;
  if (parent) {
    if (has("kind") && input.kind !== parent.kind) return invalid("a sub-project has the kind of its parent");
    kind = parent.kind;
  }

  const ts = now.toISOString();
  let archivedAt = before.archivedAt;
  if (has("archived")) archivedAt = input.archived ? (before.archivedAt ?? ts) : null;

  // PRJ-38: completing and reopening.
  let completedAt = before.completedAt;
  if (input.completed === true) {
    if (kind === "maintenance") return invalid("a maintenance project is never completed");
    if (archivedAt !== null) return invalid("an archived project cannot be completed");
    if ((parent ? [parent, ...ancestors(all, parent)] : []).some((p) => p.completedAt !== null)) {
      return invalid("a project whose parent is completed cannot be completed on its own");
    }
    completedAt = before.completedAt ?? ts;
  } else if (input.completed === false) {
    completedAt = null;
  }
  if (kind === "maintenance" && [{ completedAt }, ...below].some((p) => p.completedAt !== null)) {
    return invalid("a completed project cannot become maintenance");
  }

  // PRJ-37: moving clears the priority unless one is sent; maintenance projects have none.
  const position = has("position") ? (input.position as number | null) : moved ? null : before.position;
  if (kind === "maintenance" && position !== null) {
    if (has("position")) return invalid("maintenance projects have no position");
  }

  const after: Project = {
    ...before,
    name: nextName,
    description: description ?? before.description,
    color,
    parentId,
    archivedAt,
    kind,
    position: kind === "maintenance" ? null : position,
    completedAt,
    updatedAt: ts,
    version: before.version + 1,
  };

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE projects SET name = ?, description = ?, color = ?, parent_id = ?, archived_at = ?, kind = ?, position = ?,
           completed_at = ?, updated_at = ?, version = version + 1
         WHERE id = ? AND version = ?`,
      )
      .bind(after.name, after.description, after.color, after.parentId, after.archivedAt, after.kind, after.position,
        after.completedAt, ts, id, before.version),
    auditIfChanged(db, { changedAt: ts, actor, operation: "update", entity: "projects", entityId: id, before, after }),
  ];
  // The rest of the batch only applies if this project's own update did (someone else may have written first).
  const mainApplied = { sql: "EXISTS (SELECT 1 FROM projects WHERE id = ? AND version = ? AND updated_at = ?)", args: [id, after.version, ts] };

  // The subtree follows: archiving and restoring (PRJ-22), kind (PRJ-36, PRJ-37), completing and reopening (PRJ-38).
  for (const sub of below) {
    const next: Project = { ...sub };
    if (has("archived")) {
      if (input.archived && sub.archivedAt === null) next.archivedAt = ts;
      if (!input.archived && sub.archivedAt !== null) next.archivedAt = null;
    }
    next.kind = kind;
    if (kind === "maintenance") next.position = null;
    if (input.completed === true && sub.completedAt === null && sub.archivedAt === null) next.completedAt = ts;
    if (input.completed === false) next.completedAt = null;
    const changed = next.archivedAt !== sub.archivedAt || next.kind !== sub.kind || next.position !== sub.position ||
      next.completedAt !== sub.completedAt;
    if (!changed) continue;
    const subAfter: Project = { ...next, updatedAt: ts, version: sub.version + 1 };
    statements.push(
      db
        .prepare(
          `UPDATE projects SET archived_at = ?, kind = ?, position = ?, completed_at = ?, updated_at = ?,
             version = version + 1
           WHERE id = ? AND version = ? AND ${mainApplied.sql}`,
        )
        .bind(subAfter.archivedAt, subAfter.kind, subAfter.position, subAfter.completedAt, ts, sub.id, sub.version,
          ...mainApplied.args),
      auditIfChanged(db, {
        changedAt: ts,
        actor,
        operation: "update",
        entity: "projects",
        entityId: sub.id,
        before: sub,
        after: subAfter,
      }),
    );
  }

  // PRJ-39: "Descartarlas y completar" discards the open cards of the whole branch, each audited (CARD-32).
  if (input.discardOpenCards === true) {
    for (const card of await openCardsOf(db, [id, ...below.map((p) => p.id)])) {
      statements.push(...discardStatements(db, card, actor, now, mainApplied));
    }
  }

  const [update] = await db.batch(statements);
  if (update?.meta.changes === 1) return { ok: true, value: after };

  // Someone else wrote between our read and our update.
  const current = await getProject(db, id);
  if (!current) return { ok: false, error: "not_found" };
  return { ok: false, error: "conflict", current };
}

/** PRJ-23: a card's project is an existing project (archived ones included) or null. */
export async function projectExists(db: D1Database, id: string): Promise<boolean> {
  return (await db.prepare("SELECT 1 AS found FROM projects WHERE id = ?").bind(id.toLowerCase()).first("found")) === 1;
}
