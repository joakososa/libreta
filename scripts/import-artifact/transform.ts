// Import from the Libreta artifact (docs/migrations/0001-libreta-artifact.md, rules MIG-01 to MIG-07).
// Pure: takes the artifact export and the project list, returns the SQL statements to run with
// `wrangler d1 execute --file` and what the result must look like. No Node or Cloudflare APIs, so the tests run it
// in the Workers runtime against a real local D1.

import { cardRules, LINKS_MAX, NOTE_MAX, STATES, type Card, type CardState, type Link } from "../../src/cards";
import { PALETTE, type Color, type Project } from "../../src/projects";

/** One document of the artifact's `items` collection, with its id. Fields not listed are dropped (contract). */
export interface ArtifactItem {
  id: string;
  texto: string;
  nota?: string | null;
  url?: string | null;
  links?: { u: string; t?: string | null }[] | null;
  estado: string;
  diaFecha?: string | null;
  hora?: string | null;
  vence?: string | null;
  orden?: number | null;
  hechoEn?: string | null;
  creado: string;
  actualizado: string;
  [field: string]: unknown;
}

export interface ImportPlan {
  cards: Card[];
  projects: Project[];
  /** Run in order, all or nothing. */
  statements: string[];
  expected: Record<CardState, number>;
  /** Query whose result must match `expected`. */
  checkSql: string;
}

export class ImportError extends Error {}

/** Fixed namespace for the UUID v5 of artifact ids and project paths (MIG-01). Never change it. */
export const NAMESPACE = "6f1c3b0e-5a7d-4f2e-9c1a-2b8d4e6f0a13";

const STATE_MAP: Record<string, CardState> = {
  inbox: "inbox",
  semana: "week",
  pila: "backlog",
  referencia: "reference",
  hecho: "done",
  descartado: "discarded",
};

const TZ = "America/Argentina/Buenos_Aires";
const PATH_SEPARATOR = " › ";

// ---- MIG-01: UUID v5 ------------------------------------------------------------------------------------------

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

/** UUID version 5 (SHA-1, RFC 9562) of `name` in `namespace`. */
export async function uuidV5(name: string, namespace: string): Promise<string> {
  const ns = Uint8Array.from(namespace.replace(/-/g, "").match(/../g)!.map((h) => parseInt(h, 16)));
  const data = new Uint8Array([...ns, ...new TextEncoder().encode(name)]);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-1", data)).slice(0, 16);
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const h = hex(hash);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ---- Helpers --------------------------------------------------------------------------------------------------

const empty = (value: unknown): boolean => value === null || value === undefined || value === "";

/** YYYY-MM-DD of an instant in Argentina. */
const dateInArgentina = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(iso),
  );

/** 00:00 of a date in Argentina (UTC-3, no daylight saving time). */
const midnightInArgentina = (date: string) => new Date(`${date}T00:00:00-03:00`).toISOString();

const isoInstant = (value: unknown, field: string): string => {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value))) throw new Error(`${field} is not a date and time`);
  return new Date(value).toISOString();
};

const sql = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replace(/'/g, "''")}'`;

// ---- Cards (MIG-02 to MIG-04) ---------------------------------------------------------------------------------

/** MIG-03: url first, then links, then links written in the text; no repeated URLs; over 20 go to the note. */
function cardLinks(item: ArtifactItem, textFound: Link[]): { links: Link[]; overflow: Link[] } {
  const raw: Link[] = [];
  if (!empty(item.url)) raw.push(cardRules.link({ url: item.url }));
  for (const l of item.links ?? []) raw.push(cardRules.link({ url: l.u, title: l.t ?? "" }));
  raw.push(...textFound);
  const seen = new Set<string>();
  const unique = raw.filter((l) => !seen.has(l.url) && seen.add(l.url));
  return { links: cardRules.links(unique.slice(0, LINKS_MAX)), overflow: unique.slice(LINKS_MAX) };
}

/** MIG-04: a done card keeps when it was done; every other card starts now. */
function stateSince(item: ArtifactItem, state: CardState, updatedAt: string, now: string): string {
  if (state !== "done" || empty(item.hechoEn)) return now;
  const doneOn = cardRules.date(item.hechoEn, "hechoEn");
  return dateInArgentina(updatedAt) === doneOn ? updatedAt : midnightInArgentina(doneOn);
}

function toCard(item: ArtifactItem, id: string, now: string): Card {
  const state = STATE_MAP[item.estado];
  if (!state) throw new Error(`unknown estado "${item.estado}"`);
  const split = cardRules.splitLinks(cardRules.text(item.texto));
  const text = cardRules.checkTextLength(split.text);
  const { links, overflow } = cardLinks(item, split.found);
  let note = cardRules.note(item.nota ?? "");
  if (overflow.length > 0) {
    const lines = overflow.map((l) => (l.title ? `${l.title}: ${l.url}` : l.url));
    note = [note, ["Más links:", ...lines].join("\n")].filter((part) => part !== "").join("\n\n");
    if (note.length > NOTE_MAX) throw new Error(`note is longer than ${NOTE_MAX} characters with the extra links`);
  }
  const inWeek = state === "week";
  const createdAt = isoInstant(item.creado, "creado");
  const updatedAt = isoInstant(item.actualizado, "actualizado");
  return {
    id,
    text,
    note,
    links,
    projectId: null,
    state,
    stateSince: stateSince(item, state, updatedAt, now),
    day: inWeek && !empty(item.diaFecha) ? cardRules.date(item.diaFecha, "diaFecha") : null,
    time: inWeek && !empty(item.hora) ? cardRules.time(item.hora) : null,
    dueDate: empty(item.vence) ? null : cardRules.date(item.vence, "vence"),
    position: empty(item.orden) ? null : cardRules.position(item.orden),
    createdAt,
    updatedAt,
    version: 1,
  };
}

// ---- Projects (MIG-05) ----------------------------------------------------------------------------------------

/** Reads the private project list: `**A › B**` starts a project, "- `<artifact id>` …" puts a card in it, and a
 * `---` line ends the list (what follows, e.g. the cards left without a project, is not read). */
function parseProjectList(md: string): { paths: string[]; cardPath: Map<string, string> } {
  const paths: string[] = [];
  const cardPath = new Map<string, string>();
  let current: string | null = null;
  for (const line of md.split(/\r?\n/)) {
    if (/^---\s*$/.test(line)) break;
    const header = /^\*\*(.+?)\*\*/.exec(line);
    if (header) {
      const parts = header[1]!.split("›").map((p) => p.trim());
      current = parts.join(PATH_SEPARATOR);
      for (let i = 1; i <= parts.length; i++) {
        const path = parts.slice(0, i).join(PATH_SEPARATOR);
        if (!paths.includes(path)) paths.push(path);
      }
      continue;
    }
    const card = /^- `([^`]+)`/.exec(line);
    if (card && current !== null) {
      const artifactId = card[1]!;
      if (cardPath.has(artifactId)) throw new ImportError(`card ${artifactId} is listed in two projects`);
      cardPath.set(artifactId, current);
    }
  }
  return { paths, cardPath };
}

async function toProjects(paths: string[], now: string): Promise<Project[]> {
  const used = new Map<Color, number>(PALETTE.map((c) => [c, 0]));
  const projects: Project[] = [];
  for (const path of paths) {
    const parts = path.split(PATH_SEPARATOR);
    const parentId = parts.length > 1 ? await uuidV5(parts.slice(0, -1).join(PATH_SEPARATOR), NAMESPACE) : null;
    let color: Color | null = null;
    if (parentId === null) {
      // PRJ-17: the palette colour used by the fewest top-level projects; ties go to palette order.
      color = PALETTE.reduce((best, c) => (used.get(c)! < used.get(best)! ? c : best), PALETTE[0]);
      used.set(color, used.get(color)! + 1);
    }
    projects.push({
      id: await uuidV5(path, NAMESPACE),
      name: parts[parts.length - 1]!,
      description: "",
      color,
      parentId,
      archivedAt: null,
      kind: "project", // PRJ-36: the columns' defaults (migration 0005)
      position: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    });
  }
  return projects;
}

// ---- SQL (MIG-06, MIG-07) -------------------------------------------------------------------------------------

/** The audit row is added only if the insert right before it created the row (same rule as src/core/audit.ts). */
const audit = (now: string, entity: string, id: string, after: unknown) =>
  `INSERT INTO audit_log (changed_at, actor, operation, entity, entity_id, before_json, after_json) ` +
  `SELECT ${sql(now)}, 'script', 'create', ${sql(entity)}, ${sql(id)}, NULL, ${sql(JSON.stringify(after))} ` +
  `WHERE changes() = 1`;

const insertProject = (p: Project) =>
  `INSERT OR IGNORE INTO projects (id, name, description, color, parent_id, archived_at, created_at, updated_at, version) ` +
  `VALUES (${[p.id, p.name, p.description, p.color, p.parentId, p.archivedAt, p.createdAt, p.updatedAt, p.version].map(sql).join(", ")})`;

const insertCard = (c: Card) =>
  `INSERT OR IGNORE INTO cards (id, text, note, links_json, project_id, state, state_since, day, time, due_date, ` +
  `position, created_at, updated_at, version) VALUES (${[
    c.id,
    c.text,
    c.note,
    JSON.stringify(c.links),
    c.projectId,
    c.state,
    c.stateSince,
    c.day,
    c.time,
    c.dueDate,
    c.position,
    c.createdAt,
    c.updatedAt,
    c.version,
  ]
    .map(sql)
    .join(", ")})`;

// ---- Entry point ----------------------------------------------------------------------------------------------

export async function buildImport(items: ArtifactItem[], projectsMd: string, at: Date): Promise<ImportPlan> {
  const now = at.toISOString();
  const { paths, cardPath } = parseProjectList(projectsMd);
  const known = new Set(items.map((i) => i.id));
  for (const artifactId of cardPath.keys()) {
    if (!known.has(artifactId)) throw new ImportError(`the project list names card ${artifactId}, which is not in the export`);
  }
  const projects = await toProjects(paths, now);

  const cards: Card[] = [];
  for (const item of items) {
    try {
      const card = toCard(item, await uuidV5(item.id, NAMESPACE), now);
      const path = cardPath.get(item.id);
      if (path !== undefined) card.projectId = await uuidV5(path, NAMESPACE);
      cards.push(card);
    } catch (error) {
      throw new ImportError(`card ${item.id}: ${(error as Error).message}`);
    }
  }

  const statements: string[] = [];
  for (const p of projects) statements.push(insertProject(p), audit(now, "projects", p.id, p));
  for (const c of cards) statements.push(insertCard(c), audit(now, "cards", c.id, c));

  const expected = Object.fromEntries(STATES.map((s) => [s, 0])) as Record<CardState, number>;
  for (const c of cards) expected[c.state]++;
  return {
    cards,
    projects,
    statements,
    expected,
    checkSql: "SELECT state, COUNT(*) AS cards FROM cards GROUP BY state ORDER BY state;",
  };
}
