// Spec: docs/specs/projects.md (PRJ-*), the app side. The server rules (PRJ-16 to PRJ-24) are tested in test/projects.test.ts.
// Tests that check whole lists serve invented projects and cards (mockProjects, mockCards); the others create
// their own projects on the TEST-ONLY server (e2e/worker.ts) with unique names.

import { expect, test, type Page } from "@playwright/test";
import {
  addDays,
  apiCreate,
  apiGet,
  apiGetProject,
  apiPatch,
  apiProject,
  card,
  fake,
  fakeProject,
  goTab,
  mockCards,
  mockProjects,
  open,
  projectRow,
  tab,
  todayAR,
  unique,
  write,
  type Project,
} from "./helpers";

const today = todayAR();
const dotColor = (page: Page, name: string) =>
  projectRow(page, name)
    .locator(".dot")
    .evaluate((el) => getComputedStyle(el).backgroundColor);

/** Opens a project from the Proyectos tab; a sub-project through its parents' pages (PRJ-10, PRJ-11). */
async function openProject(page: Page, ...path: string[]) {
  await goTab(page, "Proyectos");
  for (const name of path) {
    const exact = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
    await page.locator(".prow, .mchip", { has: page.locator(".pname", { hasText: exact }) }).first().click();
    await expect(page.locator(".ptitle")).toHaveText(name);
  }
}

/** Answers project writes in the browser, so tests on served (invented) projects can change them. */
async function fakeProjectWrites(page: Page, projects: Project[]) {
  const sent: { id: string; body: Record<string, unknown> }[] = [];
  await page.route("**/api/projects/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    const id = route.request().url().split("/").pop()!;
    const body = route.request().postDataJSON() as Record<string, unknown>;
    sent.push({ id, body });
    const p = projects.find((x) => x.id === id)!;
    const { version: _v, ...fields } = body;
    Object.assign(p, fields, { version: p.version + 1 });
    await route.fulfill({ json: p });
  });
  return sent;
}

test.describe("structure and colour", () => {
  test("PRJ-01 the box in Proyectos creates a project; 'Nuevo subproyecto' creates one inside it", async ({ page, request }) => {
    await open(page);
    await goTab(page, "Proyectos");
    await expect(page.getByLabel("Anotar algo")).toHaveAttribute("placeholder", "Nuevo proyecto…");
    const name = unique("Proyecto nuevo");
    await write(page, name);
    await expect(page.locator("#toast")).toContainText("Proyecto creado");
    await expect(projectRow(page, name)).toBeVisible();
    const all = (await (await request.get("/api/projects")).json()) as { name: string; parentId: string | null }[];
    expect(all.find((p) => p.name === name)).toMatchObject({ parentId: null });

    await projectRow(page, name).click();
    await page.getByRole("button", { name: "Nuevo subproyecto" }).click();
    const sub = unique("Sub");
    await page.getByLabel("Nombre del subproyecto").fill(sub);
    await page.getByRole("button", { name: "Crear" }).click();
    await expect(projectRow(page, sub)).toBeVisible(); // listed on the parent's page
    await goTab(page, "Proyectos");
    await expect(projectRow(page, sub)).toHaveCount(0); // sub-projects live on their parent's page (PRJ-10)
  });

  test("PRJ-02 a top-level project created without a colour gets one", async ({ page, request }) => {
    await open(page);
    await goTab(page, "Proyectos");
    const name = unique("Sin color elegido");
    await write(page, name);
    await expect(projectRow(page, name)).toBeVisible();
    const all = (await (await request.get("/api/projects")).json()) as { name: string; color: string | null }[];
    expect(all.find((p) => p.name === name)!.color).not.toBeNull();
    expect(await dotColor(page, name)).not.toBe("rgba(0, 0, 0, 0)");
  });

  test("PRJ-03 a sub-project shows its parent's colour until it gets its own; 'Igual que el padre' goes back", async ({ page, request }) => {
    const parent = await apiProject(request, { name: unique("Padre"), color: "green" });
    const child = await apiProject(request, { name: unique("Hijo"), parentId: parent.id });
    const parentDot = () => page.locator(".phead .dot").evaluate((el) => getComputedStyle(el).backgroundColor);
    await open(page);
    await openProject(page, parent.name);
    expect(await dotColor(page, child.name)).toBe(await parentDot());

    await openProject(page, parent.name, child.name);
    await page.locator(".ppage").getByRole("button", { name: "Editar" }).click();
    await page.getByRole("radio", { name: "Violeta" }).check();
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect.poll(async () => (await apiGetProject(request, child.id)).color).toBe("purple");
    await openProject(page, parent.name);
    expect(await dotColor(page, child.name)).not.toBe(await parentDot());

    await openProject(page, parent.name, child.name);
    await page.locator(".ppage").getByRole("button", { name: "Editar" }).click();
    await page.getByRole("radio", { name: "Igual que el padre" }).check();
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect.poll(async () => (await apiGetProject(request, child.id)).color).toBeNull();
    await openProject(page, parent.name);
    expect(await dotColor(page, child.name)).toBe(await parentDot());
  });

  test("PRJ-03 a top-level project cannot be left without a colour", async ({ page, request }) => {
    const top = await apiProject(request, { name: unique("Arriba") });
    await open(page);
    await openProject(page, top.name);
    await page.getByRole("button", { name: "Editar" }).click();
    const colours = page.getByRole("radiogroup", { name: "Color" }).getByRole("radio");
    await expect(colours).toHaveCount(10);
    await expect(page.getByRole("radio", { name: "Igual que el padre" })).toHaveCount(0);
  });

  test("PRJ-25 the colour field shows the palette as named circles, two rows of five, the chosen one ringed", async ({ page, request }) => {
    const top = await apiProject(request, { name: unique("Circulos"), color: "green" });
    await open(page);
    await openProject(page, top.name);
    await page.getByRole("button", { name: "Editar" }).click();
    const group = page.getByRole("radiogroup", { name: "Color" });
    const circles = group.locator(".swatch");
    await expect(circles).toHaveCount(10);
    await expect(group.getByRole("radio", { name: "Verde", exact: true })).toBeChecked();
    await expect(page.locator(".color-legend")).toHaveText("Color · Verde");
    const boxes = await circles.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ w: r.width, h: r.height, y: Math.round(r.top) })));
    for (const b of boxes) {
      expect(b.w).toBeGreaterThanOrEqual(32);
      expect(b.h).toBeGreaterThanOrEqual(32);
    }
    expect(new Set(boxes.map((b) => b.y)).size).toBe(2); // two rows of five on a phone
    expect(boxes.filter((b) => b.y === boxes[0]!.y)).toHaveLength(5);
    // Each circle is painted in its colour, and the chosen one has a ring.
    const bg = (name: string) => group.locator(".swatch", { has: page.getByRole("radio", { name, exact: true }) }).evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await bg("Rojo")).not.toBe(await bg("Azul"));
    const ring = (name: string) => group.locator(".swatch", { has: page.getByRole("radio", { name, exact: true }) }).evaluate((el) => getComputedStyle(el).boxShadow);
    expect(await ring("Verde")).not.toBe("none");
    expect(await ring("Rojo")).toBe("none");

    await group.getByRole("radio", { name: "Rosa" }).check();
    await expect(page.locator(".color-legend")).toHaveText("Color · Rosa");
    expect(await ring("Rosa")).not.toBe("none");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect.poll(async () => (await apiGetProject(request, top.id)).color).toBe("pink");
  });

  test("PRJ-25 a sub-project's colour field starts with 'Igual que el padre'", async ({ page, request }) => {
    const parent = await apiProject(request, { name: unique("PadreC"), color: "teal" });
    const child = await apiProject(request, { name: unique("HijoC"), parentId: parent.id });
    await open(page);
    await openProject(page, parent.name, child.name);
    await page.getByRole("button", { name: "Editar" }).click();
    const radios = page.getByRole("radiogroup", { name: "Color" }).getByRole("radio");
    await expect(radios).toHaveCount(11);
    await expect(radios.first()).toHaveAccessibleName("Igual que el padre");
    await expect(radios.first()).toBeChecked();
    await expect(page.locator(".color-legend")).toHaveText("Color · Igual que el padre");
  });

  test("PRJ-04 a project moves under another or to the top level, never under itself or its sub-projects", async ({ page, request }) => {
    const a = await apiProject(request, { name: unique("A") });
    const b = await apiProject(request, { name: unique("B"), parentId: a.id });
    const c = await apiProject(request, { name: unique("C") });
    await open(page);
    await openProject(page, a.name);
    await page.getByRole("button", { name: "Editar" }).click();
    const parents = await page.getByLabel("Dentro de").locator("option").allTextContents();
    expect(parents[0]).toBe("Ninguno (arriba de todo)");
    expect(parents).toContain(c.name);
    expect(parents.some((p) => p.includes(a.name))).toBe(false);
    expect(parents.some((p) => p.includes(b.name))).toBe(false);
    await page.getByLabel("Dentro de").selectOption({ label: c.name });
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect.poll(async () => (await apiGetProject(request, a.id)).parentId).toBe(c.id);
    await expect(page.locator(".ppath")).toContainText(c.name);

    await page.getByRole("button", { name: "Editar" }).click();
    await page.getByLabel("Dentro de").selectOption({ label: "Ninguno (arriba de todo)" });
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect.poll(async () => (await apiGetProject(request, a.id)).parentId).toBeNull();
  });

  test("PRJ-05 a repeated name among siblings is refused and nothing is saved", async ({ page, request }) => {
    const name = unique("Repetido");
    await apiProject(request, { name });
    await open(page);
    await goTab(page, "Proyectos");
    await write(page, name.toUpperCase());
    await expect(page.locator("#toast")).toContainText("Ya hay un proyecto con ese nombre ahí");
    const all = (await (await request.get("/api/projects")).json()) as { name: string }[];
    expect(all.filter((p) => p.name.toLowerCase() === name.toLowerCase())).toHaveLength(1);
    await expect(projectRow(page, name.toUpperCase())).toHaveCount(0);
  });
});

test.describe("projects on cards", () => {
  test("PRJ-06 the card editor lists active projects as a tree, plus 'Sin proyecto'", async ({ page, request }) => {
    const top = await apiProject(request, { name: unique("Casa") });
    const sub = await apiProject(request, { name: unique("Cocina"), parentId: top.id });
    const gone = await apiProject(request, { name: unique("Archivado") });
    await request.patch(`/api/projects/${gone.id}`, { data: { version: 1, archived: true } });
    const c = await apiCreate(request, { text: unique("con proyecto"), state: "backlog" });
    await open(page);
    await goTab(page, "Pila");
    await card(page, c.text).getByRole("button", { name: "Editar" }).click();
    const options = await page.getByLabel("Proyecto", { exact: true }).locator("option").allTextContents();
    expect(options[0]).toBe("Sin proyecto");
    expect(options).toContain(`${top.name} › ${sub.name}`);
    expect(options).not.toContain(gone.name);
    await page.getByLabel("Proyecto", { exact: true }).selectOption({ label: `${top.name} › ${sub.name}` });
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect.poll(async () => (await apiGet(request, c.id)).projectId).toBe(sub.id);
    // CARD-13 still holds: changing the project keeps the days in stage.
    expect((await apiGet(request, c.id)).stateSince).toBe(c.stateSince);
  });

  test("PRJ-07 a card shows its project's path as a chip; tapping it opens the project", async ({ page, request }) => {
    const a = await apiProject(request, { name: unique("Sitio") });
    const b = await apiProject(request, { name: "Blog", parentId: a.id });
    const c = await apiCreate(request, { text: unique("con chip"), state: "backlog", projectId: b.id });
    await open(page);
    await goTab(page, "Pila");
    const chip = card(page, c.text).locator('[data-chip="project"]');
    await expect(chip).toHaveText(`${a.name} › Blog`);
    await chip.click();
    await expect(tab(page, "Proyectos")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".ptitle")).toHaveText("Blog");
  });

  test("PRJ-07 a path that does not fit one line is shortened in the middle", async ({ browser }) => {
    const page = await (await browser.newContext({ viewport: { width: 360, height: 740 } })).newPage();
    const top = fakeProject("Proyecto largo");
    const mid = fakeProject("Un nivel intermedio con un nombre bastante largo", { parentId: top.id });
    const leaf = fakeProject("Contenido", { parentId: mid.id });
    await mockProjects(page, [top, mid, leaf]);
    await mockCards(page, [fake("tarjeta profunda", { state: "backlog", projectId: leaf.id })]);
    await open(page);
    await goTab(page, "Pila");
    await expect(card(page, "tarjeta profunda").locator('[data-chip="project"]')).toHaveText(
      "Proyecto largo › … › Contenido",
    );
  });
});

test.describe("progress: the star", () => {
  test("PRJ-08 the star counts done cards of the project and its sub-projects, not discarded ones", async ({ page }) => {
    const top = fakeProject("Salud");
    const sub = fakeProject("Yoga", { parentId: top.id });
    await mockProjects(page, [top, sub]);
    await mockCards(page, [
      fake("hecha arriba", { state: "done", projectId: top.id }),
      fake("hecha abajo", { state: "done", projectId: sub.id }),
      fake("otra hecha abajo", { state: "done", projectId: sub.id }),
      fake("descartada", { state: "discarded", projectId: top.id }),
      fake("abierta", { state: "backlog", projectId: sub.id }),
    ]);
    await open(page);
    await goTab(page, "Proyectos");
    await expect(projectRow(page, "Salud").locator(".star")).toHaveText("★ 3");
    await openProject(page, "Salud");
    await expect(projectRow(page, "Yoga").locator(".star")).toHaveText("★ 2");
  });

  test("PRJ-09 marking done shows the top-level project's new star count; 'Deshacer' takes it back", async ({ page, request }) => {
    const top = await apiProject(request, { name: unique("Premio") });
    const sub = await apiProject(request, { name: unique("Parte"), parentId: top.id });
    const old = await apiCreate(request, { text: unique("ya hecha"), state: "backlog", projectId: top.id });
    await apiPatch(request, old, { state: "done" });
    const c = await apiCreate(request, { text: unique("a premiar"), state: "backlog", projectId: sub.id });
    await open(page);
    await goTab(page, "Pila");
    await card(page, c.text).getByLabel("Marcar como hecha").click();
    await expect(page.locator("#toast")).toContainText(`Hecho · ★ 2 en ${top.name}`);
    await goTab(page, "Proyectos");
    await expect(projectRow(page, top.name).locator(".star")).toHaveText("★ 2");
    await page.locator("#toast").getByRole("button", { name: "Deshacer" }).click();
    await expect(projectRow(page, top.name).locator(".star")).toHaveText("★ 1");
    await expect.poll(async () => (await apiGet(request, c.id)).state).toBe("backlog");
  });
});

test.describe("Proyectos tab and project page", () => {
  function tabSetup() {
    const viaje = fakeProject("Viaje", { position: 1 });
    const pasajes = fakeProject("Pasajes", { parentId: viaje.id });
    const curso = fakeProject("Curso", { position: 0 });
    const libro = fakeProject("Libro");
    const moto = fakeProject("Moto", { kind: "maintenance" });
    const casa = fakeProject("Casa", { kind: "maintenance" });
    const mudanza = fakeProject("Mudanza", { completedAt: "2026-12-18T15:00:00.000Z" });
    const feria = fakeProject("Feria", { completedAt: "2026-12-10T15:00:00.000Z" });
    const guardado = fakeProject("Guardado", { archivedAt: "2026-02-01T00:00:00.000Z" });
    const projects = [viaje, pasajes, curso, libro, moto, casa, mudanza, feria, guardado];
    const cards = [
      fake("sacar pasajes", { state: "week", projectId: pasajes.id }),
      fake("plomero", { state: "week", day: addDays(today, -1), projectId: casa.id }),
      fake("pila de viaje", { state: "backlog", projectId: viaje.id }),
      fake("idea de viaje", { state: "inbox", projectId: viaje.id }),
      fake("hecha", { state: "done", projectId: pasajes.id }),
      fake("hecha en la mudanza", { state: "done", projectId: mudanza.id }),
    ];
    return { projects, cards };
  }

  test("PRJ-10 the tab shows En curso, Prioridad, Mantenimiento, Completados and Archivados, sub-projects on their page", async ({ page }) => {
    const { projects, cards } = tabSetup();
    await mockProjects(page, projects);
    await mockCards(page, cards);
    await open(page);
    await goTab(page, "Proyectos");
    expect(await page.locator("#view .sec h3").allTextContents()).toEqual(["En curso esta semana", "Prioridad", "Mantenimiento"]);
    const rows = page.locator(".prio .prow");
    expect(await rows.locator(".pname").allTextContents()).toEqual(["Curso", "Viaje", "Libro"]); // sub-projects are not listed
    await expect(projectRow(page, "Viaje").locator(".open")).toHaveText("2 abiertas"); // week + Pila, sub-projects included
    await expect(projectRow(page, "Viaje").locator(".star")).toHaveText("★ 1");
    expect(await page.locator(".mchip .pname").allTextContents()).toEqual(["Casa", "Moto"]);
    await expect(page.locator("details.completed summary")).toHaveText("Completados (2)");
    await expect(page.locator("details.archived summary")).toHaveText("Archivados (1)");
    await expect(page.locator("details.completed")).not.toHaveAttribute("open");
    await projectRow(page, "Viaje").click();
    await expect(page.locator(".ptitle")).toHaveText("Viaje");
    await expect(projectRow(page, "Pasajes")).toBeVisible();
    await page.locator(".ppath").getByRole("button", { name: "Proyectos" }).click();
    await page.locator(".mchip", { hasText: "Moto" }).click();
    await expect(page.locator(".ptitle")).toHaveText("Moto");
  });

  test("PRJ-31 a project is en curso when it or a sub-project has a this-week card; its tile shows place or wrench", async ({ page }) => {
    const { projects, cards } = tabSetup();
    await mockProjects(page, projects);
    await mockCards(page, cards);
    await open(page);
    await goTab(page, "Proyectos");
    const tiles = page.locator(".ptile");
    expect(await tiles.locator(".pname").allTextContents()).toEqual(["Viaje", "Casa"]); // priority order, maintenance after
    await expect(tiles.nth(0).locator(".prank")).toHaveText("#2");
    await expect(tiles.nth(0).locator(".pweek")).toHaveText("1 esta semana");
    await expect(tiles.nth(1).locator(".wrench")).toHaveCount(1); // overdue counts as this week
    await expect(tiles.nth(1).locator(".pweek")).toHaveText("1 esta semana");
    await expect(page.locator(".mchip", { hasText: "Casa" })).toHaveClass(/en-curso/);
    await expect(page.locator(".mchip", { hasText: "Moto" })).not.toHaveClass(/en-curso/);
    await tiles.nth(0).click();
    await expect(page.locator(".ptitle")).toHaveText("Viaje");
  });

  test("PRJ-31 no 'En curso esta semana' when no project has a this-week card", async ({ page }) => {
    await mockProjects(page, [fakeProject("Quieto")]);
    await mockCards(page, [fake("en la pila", { state: "backlog" })]);
    await open(page);
    await goTab(page, "Proyectos");
    await expect(page.locator(".ptile")).toHaveCount(0);
    await expect(page.locator("#view .sec h3", { hasText: "En curso" })).toHaveCount(0);
  });

  test("PRJ-28 the Prioridad list shows each place and reorders with the rail; the order is saved", async ({ page }) => {
    const { projects, cards } = tabSetup();
    await mockProjects(page, projects);
    await mockCards(page, cards);
    const sent = await fakeProjectWrites(page, projects);
    await open(page);
    await goTab(page, "Proyectos");
    const prio = page.locator(".prio");
    expect(await prio.locator(".prank").allTextContents()).toEqual(["#1", "#2", "#3"]);
    await prio.locator(".pitem", { hasText: "Libro" }).getByRole("button", { name: "Subir" }).click();
    expect(await prio.locator(".pname").allTextContents()).toEqual(["Curso", "Libro", "Viaje"]);
    expect(await prio.locator(".prank").allTextContents()).toEqual(["#1", "#2", "#3"]);
    await expect.poll(() => sent.map((x) => [projects.find((p) => p.id === x.id)!.name, x.body.position])).toEqual([
      ["Libro", 1],
      ["Viaje", 2],
    ]);
    // Arrow keys on the handle move it too.
    await prio.locator(".pitem", { hasText: "Curso" }).locator(".grip").focus();
    await page.keyboard.press("ArrowDown");
    expect(await prio.locator(".pname").allTextContents()).toEqual(["Libro", "Curso", "Viaje"]);
    // The order is used elsewhere: the card editor's list (PRJ-06).
    await goTab(page, "Pila");
    await card(page, "pila de viaje").getByRole("button", { name: "Editar" }).click();
    const options = await page.getByLabel("Proyecto", { exact: true }).locator("option").allTextContents();
    expect(options).toEqual(["Sin proyecto", "Libro", "Curso", "Viaje", "Viaje › Pasajes", "Casa", "Moto"]);
  });

  test("PRJ-28 sub-projects are ordered among their siblings on the parent's page", async ({ page }) => {
    const top = fakeProject("Casa nueva");
    const a = fakeProject("Pintura", { parentId: top.id, position: 0 });
    const b = fakeProject("Muebles", { parentId: top.id, position: 1 });
    const c = fakeProject("Jardín", { parentId: top.id });
    const projects = [top, a, b, c];
    await mockProjects(page, projects);
    await mockCards(page, []);
    const sent = await fakeProjectWrites(page, projects);
    await open(page);
    await openProject(page, "Casa nueva");
    const subs = page.locator(".psubs");
    expect(await subs.locator(".pname").allTextContents()).toEqual(["Pintura", "Muebles", "Jardín"]);
    await subs.locator(".pitem", { hasText: "Pintura" }).getByRole("button", { name: "Bajar" }).click();
    expect(await subs.locator(".pname").allTextContents()).toEqual(["Muebles", "Pintura", "Jardín"]);
    // Every sibling whose place changed is saved, the one with no place included.
    await expect.poll(() => sent.map((x) => [projects.find((p) => p.id === x.id)!.name, x.body.position])).toEqual([
      ["Muebles", 0],
      ["Pintura", 1],
      ["Jardín", 2],
    ]);
  });

  test("PRJ-11 the page shows path, description, sub-projects and its own cards, done ones crossed out", async ({ page }) => {
    const top = fakeProject("Casa");
    const p = fakeProject("Cocina", { parentId: top.id, description: "Todo lo de la cocina" });
    const sub = fakeProject("Heladera", { parentId: p.id });
    await mockProjects(page, [top, p, sub]);
    await mockCards(page, [
      fake("en la semana", { state: "week", day: today, projectId: p.id }),
      fake("en la pila", { state: "backlog", projectId: p.id }),
      fake("una idea", { state: "inbox", projectId: p.id }),
      fake("hecha antes", { state: "done", projectId: p.id, stateSince: "2026-02-01T10:00:00.000Z" }),
      fake("hecha después", { state: "done", projectId: p.id, stateSince: "2026-02-02T10:00:00.000Z" }),
      fake("descartada", { state: "discarded", projectId: p.id }),
      fake("de referencia", { state: "reference", projectId: p.id }),
      fake("del subproyecto", { state: "backlog", projectId: sub.id }),
    ]);
    await open(page);
    await openProject(page, "Casa", "Cocina");
    await expect(page.locator(".ppath")).toHaveText("Proyectos › Casa › Cocina");
    await expect(page.locator(".pdesc")).toHaveText("Todo lo de la cocina");
    await expect(projectRow(page, "Heladera")).toBeVisible();
    const titles = await page.locator("#view .sec h3").allTextContents();
    expect(titles).toEqual(["Esta semana", "Pila", "Inbox", "Hechas"]);
    const texts = await page.locator("#view .item .txt").allTextContents();
    expect(texts).toEqual(["en la semana", "en la pila", "una idea", "hecha después", "hecha antes"]);
    await expect(card(page, "hecha antes")).toHaveClass(/done/);
    await page.locator(".ppath").getByRole("button", { name: "Casa" }).click();
    await expect(page.locator(".ptitle")).toHaveText("Casa");
  });

  test("PRJ-11 a project changed elsewhere is not overwritten", async ({ page, request }) => {
    const p = await apiProject(request, { name: unique("Compartido") });
    await open(page);
    await openProject(page, p.name);
    await request.patch(`/api/projects/${p.id}`, { data: { version: 1, description: "desde Claude" } });
    await page.getByRole("button", { name: "Editar" }).click();
    await page.getByLabel("Descripción").fill("desde la app");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.locator("#toast")).toContainText("Este proyecto cambió en otro lado");
    await expect(page.locator(".pdesc")).toHaveText("desde Claude");
    expect((await apiGetProject(request, p.id)).description).toBe("desde Claude");
  });

  test("CARD-05 a this-week card on a project's page can be discarded directly", async ({ page, request }) => {
    const p = await apiProject(request, { name: unique("Mudanza") });
    const c = await apiCreate(request, { text: unique("embalar"), state: "week", projectId: p.id });
    await open(page);
    await openProject(page, p.name);
    await card(page, c.text).getByRole("button", { name: "Descartar" }).click();
    await expect(page.locator("#toast")).toContainText("Descartado");
    await expect.poll(async () => (await apiGet(request, c.id)).state).toBe("discarded");
    await expect(card(page, c.text)).toHaveCount(0);
  });

  test("PRJ-12 'Archivar' hides the project and its sub-projects; 'Restaurar' brings them back; cards keep their chip", async ({ page, request }) => {
    const p = await apiProject(request, { name: unique("Terminado") });
    const sub = await apiProject(request, { name: unique("Parte"), parentId: p.id });
    const c = await apiCreate(request, { text: unique("de un archivado"), state: "backlog", projectId: sub.id });
    await open(page);
    await openProject(page, p.name);
    await page.getByRole("button", { name: "Archivar" }).click();
    await expect(page.locator("#toast")).toContainText("Archivado");
    await goTab(page, "Proyectos");
    await expect(projectRow(page, p.name)).toHaveCount(0);
    const archived = page.locator("details.archived");
    await archived.locator("summary").click();
    await expect(archived).toContainText(p.name);

    await goTab(page, "Pila");
    await expect(card(page, c.text).locator('[data-chip="project"]')).toHaveText(`${p.name} › ${sub.name}`);
    await card(page, c.text).getByRole("button", { name: "Editar" }).click();
    // The card's own (archived) project stays selectable, so saving does not drop it; other archived ones are not listed.
    await expect(page.getByLabel("Proyecto", { exact: true })).toHaveValue(sub.id);
    await page.getByRole("button", { name: "Cancelar" }).click();

    await goTab(page, "Proyectos");
    await page.locator("details.archived summary").click();
    await page.locator("details.archived").locator(".arow", { hasText: p.name }).getByRole("button", { name: "Restaurar" }).click();
    await expect(projectRow(page, p.name)).toBeVisible();
    await openProject(page, p.name);
    await expect(projectRow(page, sub.name)).toBeVisible();
  });
});

test.describe("projects counter", () => {
  function setup() {
    const salud = fakeProject("Salud");
    const yoga = fakeProject("Yoga", { parentId: salud.id });
    const casa = fakeProject("Casa");
    const moto = fakeProject("Moto");
    const viejo = fakeProject("Viejo", { archivedAt: "2026-02-01T00:00:00.000Z" });
    const projects = [salud, yoga, casa, moto, viejo];
    const cards = [
      fake("yoga hoy", { state: "week", day: today, projectId: yoga.id }),
      fake("salud atrasada", { state: "week", day: addDays(today, -1), projectId: salud.id }),
      fake("casa mañana", { state: "week", day: addDays(today, 1), projectId: casa.id }),
      fake("suelta hoy", { state: "week", day: today }),
      fake("moto pila", { state: "backlog", projectId: moto.id }),
      fake("viejo pila", { state: "backlog", projectId: viejo.id }),
      fake("idea de casa", { state: "inbox", projectId: casa.id }),
    ];
    return { projects, cards };
  }

  test("PRJ-13 Hoy, Esta semana and Pila count the top-level projects with cards there", async ({ page }) => {
    const { projects, cards } = setup();
    await mockProjects(page, projects);
    await mockCards(page, cards);
    await open(page);
    await goTab(page, "Hoy");
    await expect(page.locator(".pbadge")).toHaveText("1 proyecto"); // Salud (Yoga counts for it)
    await goTab(page, "Esta semana");
    await expect(page.locator(".pbadge")).toHaveText("2 proyectos"); // Salud and Casa: the whole week, Hoy included
    await goTab(page, "Pila");
    await expect(page.locator(".pbadge")).toHaveText("1 proyecto"); // Moto; archived projects do not count
    await goTab(page, "Inbox");
    await expect(page.locator(".pbadge")).toHaveCount(0);
  });

  test("PRJ-13 no badge when no card in the tab has a project", async ({ page }) => {
    await mockProjects(page, [fakeProject("Nada")]);
    await mockCards(page, [fake("suelta", { state: "backlog" })]);
    await open(page);
    await goTab(page, "Pila");
    await expect(page.locator(".pbadge")).toHaveCount(0);
  });

  test("PRJ-14 tapping the badge lists the projects in priority order, maintenance after, with sub-projects and 'Sin proyecto'", async ({ page }) => {
    const { projects, cards } = setup();
    projects[0]!.position = 1; // Salud
    projects[2]!.position = 0; // Casa
    const auto = fakeProject("Auto", { kind: "maintenance" });
    await mockProjects(page, [...projects, auto]);
    await mockCards(page, [...cards, fake("casa otra", { state: "week", projectId: projects[2]!.id }), fake("auto", { state: "week", projectId: auto.id })]);
    await open(page);
    await goTab(page, "Esta semana");
    await page.locator(".pbadge").click();
    const pop = page.locator(".ppop");
    await expect(pop).toBeVisible();
    const rows = pop.locator(".pop-row[data-depth='0']");
    expect(await rows.locator(".pname").allTextContents()).toEqual(["Casa", "Salud", "Auto"]);
    expect(await rows.locator(".pcount").allTextContents()).toEqual(["2", "2", "1"]);
    await expect(rows.nth(2).locator(".wrench")).toHaveCount(1); // PRJ-29
    await pop.locator("summary", { hasText: "Salud" }).click();
    await expect(pop.locator(".pop-row[data-depth='1']", { hasText: "Yoga" }).locator(".pcount")).toHaveText("1");
    await expect(pop.locator(".pop-none")).toHaveText("Sin proyecto: 1");
    await page.locator("h1").click();
    await expect(pop).toBeHidden();
  });
});

test.describe("maintenance and completing", () => {
  test("PRJ-29 'Tipo' in Editar makes a top-level project maintenance: wrench, no 'Completar', listed under Mantenimiento", async ({ page, request }) => {
    const p = await apiProject(request, { name: unique("Bici") });
    const sub = await apiProject(request, { name: unique("Frenos"), parentId: p.id });
    const c = await apiCreate(request, { text: unique("ajustar"), state: "backlog", projectId: sub.id });
    await open(page);
    await openProject(page, p.name);
    await expect(page.getByRole("button", { name: "Completar" })).toBeVisible();
    await page.locator(".ppage").getByRole("button", { name: "Editar" }).click();
    await page.getByLabel("Tipo").selectOption({ label: "Mantenimiento" });
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect.poll(async () => (await apiGetProject(request, p.id)).kind).toBe("maintenance");
    await expect.poll(async () => (await apiGetProject(request, sub.id)).kind).toBe("maintenance");
    await expect(page.getByRole("button", { name: "Completar" })).toHaveCount(0);
    await expect(page.locator(".phead .wrench")).toHaveCount(1);
    await expect(projectRow(page, sub.name).locator(".wrench")).toHaveCount(1);
    // A sub-project has no "Tipo": it shares its top-level project's.
    await openProject(page, p.name, sub.name);
    await page.locator(".ppage").getByRole("button", { name: "Editar" }).click();
    await expect(page.getByLabel("Tipo")).toHaveCount(0);
    await goTab(page, "Proyectos");
    await expect(page.locator(".mchip", { hasText: p.name })).toBeVisible();
    await expect(projectRow(page, p.name)).toHaveCount(0);
    await goTab(page, "Pila");
    await expect(card(page, c.text).locator('[data-chip="project"] .wrench, .pchip-row .wrench')).not.toHaveCount(0);
  });

  test("PRJ-30 'Completar' with open cards asks; 'Descartarlas y completar' discards them and celebrates; 'Deshacer' takes it all back", async ({ page, request }) => {
    const p = await apiProject(request, { name: unique("Mudanza") });
    const sub = await apiProject(request, { name: unique("Cajas"), parentId: p.id });
    const done1 = await apiCreate(request, { text: unique("hecha 1"), state: "backlog", projectId: p.id });
    await apiPatch(request, done1, { state: "done" });
    const done2 = await apiCreate(request, { text: unique("hecha 2"), state: "backlog", projectId: sub.id });
    await apiPatch(request, done2, { state: "done" });
    const week = await apiCreate(request, { text: unique("embalar"), state: "week", projectId: sub.id });
    const pila = await apiCreate(request, { text: unique("flete"), state: "backlog", projectId: p.id });
    await open(page);
    await openProject(page, p.name);
    await page.getByRole("button", { name: "Completar" }).click();
    const ask = page.getByRole("dialog", { name: "Quedan 2 tareas abiertas" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Descartarlas y completar" }).click();
    const party = page.locator(".celebrate");
    await expect(party).toContainText("¡Proyecto completado!");
    await expect(party).toContainText(p.name);
    await expect(party).toContainText("★ 2 tareas hechas");
    await expect(party.locator(".confetti i").first()).toBeAttached();
    await expect.poll(async () => (await apiGetProject(request, p.id)).completedAt).not.toBeNull();
    await expect.poll(async () => (await apiGetProject(request, sub.id)).completedAt).not.toBeNull();
    await expect.poll(async () => (await apiGet(request, week.id)).state).toBe("discarded");
    await expect.poll(async () => (await apiGet(request, pila.id)).state).toBe("discarded");

    await party.getByRole("button", { name: "Deshacer" }).click();
    await expect.poll(async () => (await apiGetProject(request, p.id)).completedAt).toBeNull();
    await expect.poll(async () => (await apiGetProject(request, sub.id)).completedAt).toBeNull();
    await expect.poll(async () => (await apiGet(request, week.id)).state).toBe("week");
    await expect.poll(async () => (await apiGet(request, pila.id)).state).toBe("backlog");
    await goTab(page, "Proyectos");
    await expect(projectRow(page, p.name)).toBeVisible();
  });

  test("PRJ-30 'Completar igual' leaves the cards with their chip; 'Cancelar' changes nothing", async ({ page, request }) => {
    const p = await apiProject(request, { name: unique("Curso") });
    const c = await apiCreate(request, { text: unique("último módulo"), state: "backlog", projectId: p.id });
    await open(page);
    await openProject(page, p.name);
    await page.getByRole("button", { name: "Completar" }).click();
    await page.getByRole("dialog", { name: "Queda 1 tarea abierta" }).getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await apiGetProject(request, p.id)).completedAt).toBeNull();

    await page.getByRole("button", { name: "Completar" }).click();
    await page.getByRole("button", { name: "Completar igual" }).click();
    await expect(page.locator(".celebrate")).toContainText("¡Proyecto completado!");
    await expect.poll(async () => (await apiGetProject(request, p.id)).completedAt).not.toBeNull();
    expect((await apiGet(request, c.id)).state).toBe("backlog");
    await goTab(page, "Pila");
    await expect(card(page, c.text).locator('[data-chip="project"]')).toHaveText(p.name);
  });

  test("PRJ-30 a project with no open cards completes at once; no confetti when the device asks for reduced motion", async ({ page, request }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const p = await apiProject(request, { name: unique("Trámite") });
    await open(page);
    await openProject(page, p.name);
    await page.getByRole("button", { name: "Completar" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".celebrate")).toContainText("★ 0 tareas hechas");
    await expect(page.locator(".celebrate .confetti")).toHaveCount(0);
    await expect.poll(async () => (await apiGetProject(request, p.id)).completedAt).not.toBeNull();
  });

  test("PRJ-32 completed projects are listed most recent first, with date and star; they leave the lists", async ({ page }) => {
    const { projects, cards } = (() => {
      const mudanza = fakeProject("Mudanza", { completedAt: "2026-12-18T15:00:00.000Z" });
      const feria = fakeProject("Feria", { completedAt: "2026-12-10T15:00:00.000Z" });
      const activo = fakeProject("Activo");
      return {
        projects: [feria, mudanza, activo],
        cards: [
          fake("hecha en la mudanza", { state: "done", projectId: mudanza.id }),
          fake("quedó en la pila", { state: "backlog", projectId: mudanza.id }),
        ],
      };
    })();
    await mockProjects(page, projects);
    await mockCards(page, cards);
    await open(page);
    await goTab(page, "Proyectos");
    await page.locator("details.completed summary").click();
    const rows = page.locator("details.completed .crow");
    expect(await rows.locator(".pname").allTextContents()).toEqual(["Mudanza", "Feria"]);
    await expect(rows.nth(0).locator(".cdate")).toHaveText("completado el 18 dic");
    await expect(rows.nth(0).locator(".star")).toHaveText("★ 1");
    await expect(page.locator("#c-proyectos")).toHaveText("1"); // PRJ-35: completed ones do not count
    // Its cards keep their chip; it is not offered in the editor or the sheet, nor counted by the badge.
    await goTab(page, "Pila");
    await expect(card(page, "quedó en la pila").locator('[data-chip="project"]')).toHaveText("Mudanza");
    await expect(page.locator(".pbadge")).toHaveCount(0);
    await card(page, "quedó en la pila").getByRole("button", { name: "Cambiar proyecto" }).click();
    await expect(page.getByRole("dialog", { name: "Elegir proyecto" }).locator("[data-pick]", { hasText: "Mudanza" })).toHaveCount(0);
  });

  test("PRJ-32 'Reabrir' brings a completed project and its sub-projects back as active", async ({ page, request }) => {
    const p = await apiProject(request, { name: unique("Reabrible") });
    const sub = await apiProject(request, { name: unique("Etapa"), parentId: p.id });
    await request.patch(`/api/projects/${p.id}`, { data: { version: 1, completed: true } });
    await open(page);
    await goTab(page, "Proyectos");
    await expect(projectRow(page, p.name)).toHaveCount(0);
    await page.locator("details.completed summary").click();
    await page.locator("details.completed .crow", { hasText: p.name }).getByRole("button", { name: "Reabrir" }).click();
    await expect(page.locator("#toast")).toContainText(`Reabierto: ${p.name}`);
    await expect(projectRow(page, p.name)).toBeVisible();
    await expect.poll(async () => (await apiGetProject(request, sub.id)).completedAt).toBeNull();
  });
});

test.describe("searching, counting and filtering", () => {
  function setup() {
    const salud = fakeProject("Salud", { description: "Turnos y estudios médicos" });
    const yoga = fakeProject("Yoga", { parentId: salud.id });
    const casa = fakeProject("Casa", { color: "green" });
    const viejo = fakeProject("Huerta vieja", { archivedAt: "2026-02-01T00:00:00.000Z" });
    const hecho = fakeProject("Huerta hecha", { completedAt: "2026-02-01T00:00:00.000Z" });
    const projects = [salud, yoga, casa, viejo, hecho];
    const cards = [
      fake("pedir turno", { state: "backlog", projectId: salud.id }),
      fake("clase de yoga", { state: "backlog", projectId: yoga.id }),
      fake("pintar la reja", { state: "backlog", projectId: casa.id }),
      fake("suelta en la pila", { state: "backlog" }),
      fake("salud esta semana", { state: "week", projectId: salud.id }),
    ];
    return { salud, yoga, casa, viejo, projects, cards };
  }

  test("PRJ-33 in Proyectos the search box looks through projects by name and description, grouped", async ({ page }) => {
    const { projects, cards } = setup();
    await mockProjects(page, projects);
    await mockCards(page, cards);
    await open(page);
    await goTab(page, "Proyectos");
    const search = page.getByLabel("Buscar");
    await expect(search).toHaveAttribute("placeholder", "Buscar proyectos…");
    await search.fill("MEDICOS"); // the description, ignoring case and accents
    await expect(page.locator(".presult")).toHaveText(["Salud"]);
    await expect(page.locator(".sec h3")).toHaveText(["Activos"]);
    await expect(page.locator("#view .item")).toHaveCount(0); // cards are not searched here
    await search.fill("yoga");
    await expect(page.locator(".presult")).toHaveText(["Salud › Yoga"]); // results show the path
    await search.fill("huerta");
    await expect(page.locator(".sec h3")).toHaveText(["Completados", "Archivados"]);
    await search.fill("a");
    await expect(page.locator(".sec h3")).toHaveText(["Activos", "Completados", "Archivados"]);
    await search.fill("yoga");
    await page.locator(".presult", { hasText: "Yoga" }).click();
    await expect(page.locator(".ptitle")).toHaveText("Yoga");
    await expect(search).toHaveValue("");
  });

  test("PRJ-33 on a project's page the box searches projects too; clearing it returns to the page", async ({ page }) => {
    const { projects, cards } = setup();
    await mockProjects(page, projects);
    await mockCards(page, cards);
    await open(page);
    await openProject(page, "Casa");
    const search = page.getByLabel("Buscar");
    await expect(search).toHaveAttribute("placeholder", "Buscar proyectos…");
    await search.fill("salud");
    await expect(page.locator(".presult")).toHaveText(["Salud"]);
    await search.fill("");
    await expect(page.locator(".ptitle")).toHaveText("Casa");
    // Elsewhere the box still searches cards (CARD-19).
    await goTab(page, "Pila");
    await expect(search).toHaveAttribute("placeholder", "Buscar en toda la libreta…");
  });

  test("PRJ-34 tapping a project in the Pila's badge list filters the Pila; the chip removes it", async ({ page }) => {
    const { projects, cards } = setup();
    await mockProjects(page, projects);
    await mockCards(page, cards);
    await open(page);
    await goTab(page, "Pila");
    await page.locator(".pbadge").click();
    await page.locator(".ppop").getByRole("button", { name: "Filtrar: Salud" }).click();
    await expect(page.locator(".ppop")).toBeHidden();
    await expect(page.locator(".pfilter")).toHaveText(/Filtrando: Salud/);
    await expect(page.locator(".pfilter-hint")).toHaveText("2 de 4 tarjetas");
    const texts = () => page.locator("#view .item .txt").allTextContents();
    expect((await texts()).sort()).toEqual(["clase de yoga", "pedir turno"]); // the project and its sub-projects

    // It lasts while the app is open.
    await goTab(page, "Inbox");
    await goTab(page, "Pila");
    await expect(page.locator(".pfilter")).toHaveText(/Filtrando: Salud/);

    await page.getByRole("button", { name: "Quitar filtro" }).click();
    await expect(page.locator(".pfilter")).toHaveCount(0);
    await expect(page.locator("#view .item")).toHaveCount(4);
  });

  test("PRJ-34 a sub-project filters to it alone; 'Sin proyecto' to cards without one; closing the app clears it", async ({ page }) => {
    const { projects, cards } = setup();
    await mockProjects(page, projects);
    await mockCards(page, cards);
    await open(page);
    await goTab(page, "Pila");
    await page.locator(".pbadge").click();
    await page.locator(".ppop summary", { hasText: "Salud" }).locator(".pop-toggle").click();
    await page.locator(".ppop").getByRole("button", { name: "Filtrar: Yoga" }).click();
    await expect(page.locator(".pfilter")).toHaveText(/Filtrando: Yoga/);
    await expect(page.locator("#view .item .txt")).toHaveText(["clase de yoga"]);
    await expect(page.locator(".pfilter-hint")).toHaveText("1 de 4 tarjetas");

    await page.locator(".pbadge").click();
    await page.locator(".ppop").getByRole("button", { name: "Filtrar: Sin proyecto" }).click();
    await expect(page.locator(".pfilter")).toHaveText(/Filtrando: Sin proyecto/);
    await expect(page.locator("#view .item .txt")).toHaveText(["suelta en la pila"]);

    await page.reload();
    await expect(page.locator("#view .item")).toHaveCount(4);
    await expect(page.locator(".pfilter")).toHaveCount(0);
  });

  test("PRJ-35 the Proyectos tab shows how many active top-level projects there are, completed ones left out", async ({ page }) => {
    const { projects, cards } = setup();
    await mockProjects(page, projects);
    await mockCards(page, cards);
    await open(page);
    await expect(page.locator("#c-proyectos")).toHaveText("2"); // Salud and Casa: not Yoga (a sub-project), not the archived or completed one
    await expect(tab(page, "Proyectos")).toHaveText("Proyectos2");
  });

  test("PRJ-35 no number when there are no active projects", async ({ page }) => {
    await mockProjects(page, [fakeProject("Archivado", { archivedAt: "2026-02-01T00:00:00.000Z" })]);
    await mockCards(page, []);
    await open(page);
    await expect(page.locator("#c-proyectos")).toHaveText("");
  });
});

test.describe("tasks from a project and quick assignment", () => {
  test("PRJ-26 on a project's page the box creates a task in that project's Pila", async ({ page, request }) => {
    const p = await apiProject(request, { name: unique("Jardín") });
    await open(page);
    await openProject(page, p.name);
    await expect(page.getByLabel("Anotar algo")).toHaveAttribute("placeholder", `Nueva tarea en ${p.name}…`);
    await expect(page.getByRole("button", { name: "Agregar" })).toBeVisible();
    const text = unique("podar");
    await page.getByLabel("Anotar algo").fill(text);
    await page.getByRole("button", { name: "Agregar" }).click();
    await expect(page.locator("#toast")).toContainText(`Anotado en la Pila de ${p.name}`);
    await expect(card(page, text)).toBeVisible();
    await expect(page.locator(".ptitle")).toHaveText(p.name); // still on the project's page
    const all = await (await request.get("/api/cards")).json();
    expect(all.find((x: { text: string }) => x.text === text)).toMatchObject({ state: "backlog", projectId: p.id });
    // Back in the projects list, the box creates projects again (PRJ-01).
    await page.locator(".ppath").getByRole("button", { name: "Proyectos" }).click();
    await expect(page.getByLabel("Anotar algo")).toHaveAttribute("placeholder", "Nuevo proyecto…");
  });

  test("PRJ-27 '+ proyecto' opens the sheet; one tap on a project saves it", async ({ page, request }) => {
    const p = await apiProject(request, { name: unique("Auto") });
    const c = await apiCreate(request, { text: unique("sin proyecto"), state: "backlog" });
    await open(page);
    await goTab(page, "Pila");
    await card(page, c.text).getByRole("button", { name: "+ proyecto" }).click();
    const sheet = page.getByRole("dialog", { name: "Elegir proyecto" });
    await expect(sheet).toContainText(c.text);
    await sheet.getByLabel("Buscar proyecto").fill(p.name.slice(0, 6).toUpperCase()); // ignoring case
    await sheet.getByRole("button", { name: p.name, exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect.poll(async () => (await apiGet(request, c.id)).projectId).toBe(p.id);
    await expect(card(page, c.text).locator('[data-chip="project"]')).toHaveText(p.name);
    // CARD-13 still holds: the days in stage do not restart.
    expect((await apiGet(request, c.id)).stateSince).toBe(c.stateSince);
  });

  test("PRJ-27 '▾' beside the chip changes the project or removes it; the chip still opens the project", async ({ page, request }) => {
    const a = await apiProject(request, { name: unique("Uno") });
    const c = await apiCreate(request, { text: unique("cambiar"), state: "backlog", projectId: a.id });
    await open(page);
    await goTab(page, "Pila");
    await card(page, c.text).getByRole("button", { name: "Cambiar proyecto" }).click();
    const sheet = page.getByRole("dialog", { name: "Elegir proyecto" });
    await sheet.getByRole("button", { name: "Sin proyecto" }).click();
    await expect.poll(async () => (await apiGet(request, c.id)).projectId).toBe(null);
    await expect(card(page, c.text).getByRole("button", { name: "+ proyecto" })).toBeVisible();
  });

  test("PRJ-27 the sheet lists the projects en curso first, then the others as a tree", async ({ page }) => {
    const casa = fakeProject("Casa");
    const cocina = fakeProject("Cocina", { parentId: casa.id });
    const auto = fakeProject("Auto");
    const viejo = fakeProject("Viejo", { archivedAt: "2026-02-01T00:00:00.000Z" });
    const hecho = fakeProject("Hecho", { completedAt: "2026-02-01T00:00:00.000Z" });
    const moto = fakeProject("Moto", { kind: "maintenance" });
    await mockProjects(page, [casa, cocina, auto, viejo, hecho, moto]);
    await mockCards(page, [fake("en la semana", { state: "week", projectId: cocina.id }), fake("suelta", { state: "backlog" })]);
    await open(page);
    await goTab(page, "Pila");
    await card(page, "suelta").getByRole("button", { name: "+ proyecto" }).click();
    const sheet = page.getByRole("dialog", { name: "Elegir proyecto" });
    expect(await sheet.locator(".sheet-group").allTextContents()).toEqual(["En curso", "Por prioridad", "Mantenimiento"]);
    expect(await sheet.locator("[data-pick]").evaluateAll((els) => els.map((e) => e.textContent?.trim()))).toEqual([
      "Casa",
      "Casa › Cocina",
      "Auto",
      "Moto",
      "Sin proyecto",
    ]); // archived and completed ones are not offered (PRJ-32)
    await expect(sheet.locator("[data-pick]", { hasText: "Moto" }).locator(".wrench")).toHaveCount(1); // PRJ-29
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
  });
});
