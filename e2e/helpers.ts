// Shared helpers for the browser tests. All data is invented.

import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const TZ = "America/Argentina/Buenos_Aires";

export type Card = {
  id: string;
  text: string;
  note: string;
  links: { url: string; title: string }[];
  projectId: string | null;
  state: "inbox" | "week" | "backlog" | "reference" | "done" | "discarded";
  stateSince: string;
  day: string | null;
  time: string | null;
  dueDate: string | null;
  position: number | null;
  repeat: Repeat | null;
  repeatOf: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
};
export type Repeat = { every: number; unit: "day" | "week" | "month" | "year"; weekdays?: number[]; monthDay?: number };

export const unique = (label: string) => `${label} ${Math.random().toString(36).slice(2, 8)}`;

/** Today in Argentina, as the app counts days (CARD-11). */
export const todayAR = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export const addDays = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
};

export const DAY_NAMES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
export const dayName = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${DAY_NAMES[new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay()]} ${d}`;
};

export async function open(page: Page) {
  await page.goto("/");
  await expect(page.locator("body[data-synced='1']")).toHaveCount(1);
}

export const tab = (page: Page, name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });

export async function goTab(page: Page, name: string) {
  await tab(page, name).click();
  await expect(tab(page, name)).toHaveAttribute("aria-selected", "true");
}

/** A card on screen, found by its (unique) text. */
export const card = (page: Page, text: string) => page.locator(".item", { has: page.locator(".txt", { hasText: text }) });

export async function write(page: Page, text: string) {
  await page.getByLabel("Anotar algo").fill(text);
  await page.getByRole("button", { name: "Anotar" }).click();
}

export async function apiCreate(request: APIRequestContext, body: Record<string, unknown>): Promise<Card> {
  const res = await request.post("/api/cards", { data: body });
  expect(res.status()).toBe(201);
  return res.json();
}

export async function apiPatch(request: APIRequestContext, c: Card, body: Record<string, unknown>): Promise<Card> {
  const res = await request.patch(`/api/cards/${c.id}`, { data: { version: c.version, ...body } });
  expect(res.status()).toBe(200);
  return res.json();
}

export async function apiGet(request: APIRequestContext, id: string): Promise<Card> {
  const all = (await (await request.get("/api/cards")).json()) as Card[];
  return all.find((c) => c.id === id)!;
}

/** The repetitions the server created from a card (CARD-43). */
export async function apiNextOf(request: APIRequestContext, id: string): Promise<Card[]> {
  const all = (await (await request.get("/api/cards")).json()) as Card[];
  return all.filter((c) => c.repeatOf === id);
}

let seq = 0;
/** A card object for mocked lists (views tests). */
export function fake(text: string, fields: Partial<Card> = {}): Card {
  seq += 1;
  const at = fields.stateSince ?? new Date(Date.UTC(2026, 0, 1, 12, 0, seq)).toISOString();
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    text,
    note: "",
    links: [],
    projectId: null,
    state: "inbox",
    stateSince: at,
    day: null,
    time: null,
    dueDate: null,
    position: null,
    repeat: null,
    repeatOf: null,
    createdAt: at,
    updatedAt: at,
    version: 1,
    ...fields,
  };
}

/** Serves `cards` as the list from the server; writes still reach the test server. */
export async function mockCards(page: Page, cards: Card[]) {
  await page.route("**/api/cards", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: cards }) : route.continue(),
  );
}

/** Texts of the cards in a section, in screen order. */
export const sectionTexts = (page: Page, title: string) =>
  page.evaluate((t) => {
    const out: string[] = [];
    let el = [...document.querySelectorAll("#view .sec h3")].find((h) => h.textContent === t)?.parentElement
      ?.nextElementSibling;
    while (el && !el.classList.contains("sec")) {
      const txt = el.querySelector(".txt");
      if (txt) out.push(txt.textContent ?? "");
      el = el.nextElementSibling;
    }
    return out;
  }, title);

export type Project = {
  id: string;
  name: string;
  description: string;
  color: string | null;
  parentId: string | null;
  archivedAt: string | null;
  kind: "project" | "maintenance";
  position: number | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
};

export async function apiProject(request: APIRequestContext, body: Record<string, unknown>): Promise<Project> {
  const res = await request.post("/api/projects", { data: body });
  expect(res.status()).toBe(201);
  return res.json();
}

export async function apiGetProject(request: APIRequestContext, id: string): Promise<Project> {
  const all = (await (await request.get("/api/projects")).json()) as Project[];
  return all.find((p) => p.id === id)!;
}

let pseq = 0;
/** A project object for mocked lists. */
export function fakeProject(name: string, fields: Partial<Project> = {}): Project {
  pseq += 1;
  const at = new Date(Date.UTC(2026, 0, 1, 12, 0, pseq)).toISOString();
  return {
    id: `00000000-0000-4000-9000-${String(pseq).padStart(12, "0")}`,
    name,
    description: "",
    color: fields.parentId ? null : "blue",
    parentId: null,
    archivedAt: null,
    kind: "project",
    position: null,
    completedAt: null,
    createdAt: at,
    updatedAt: at,
    version: 1,
    ...fields,
  };
}

/** Serves `projects` as the list from the server; writes still reach the test server. */
export async function mockProjects(page: Page, projects: Project[]) {
  await page.route("**/api/projects", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: projects }) : route.continue(),
  );
}

/** A row of the projects tree (Proyectos tab or a project's sub-projects), found by the project's name. */
export const projectRow = (page: Page, name: string) =>
  page.locator(".prow", { has: page.locator(".pname", { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) });
