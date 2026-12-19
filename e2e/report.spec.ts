// Spec: docs/specs/report.md (REP-*) and VIEW-18. The lists are mocked (invented data); weeks are counted from the
// real today, in Argentina time.

import { expect, test, type Page } from "@playwright/test";
import { addDays, fake, fakeProject, goTab, mockCards, mockProjects, open, todayAR, type Card } from "./helpers";

/** Monday of the current week (REP-01), and of `k` weeks before. */
const monday = (k = 0) => {
  const t = todayAR();
  const wd = new Date(`${t}T12:00:00Z`).getUTCDay() || 7;
  return addDays(t, 1 - wd - 7 * k);
};
/** A done card marked done at `hh:mm` Argentina time on `day`. */
const doneOn = (text: string, day: string, fields: Partial<Card> = {}, hhmm = "12:00") =>
  fake(text, { state: "done", stateSince: new Date(`${day}T${hhmm}:00-03:00`).toISOString(), ...fields });

const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];
const title = (mon: string) => {
  const sun = addDays(mon, 6);
  const d = (iso: string) => Number(iso.slice(8));
  const m = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1];
  return m(mon) === m(sun) ? `Semana del ${d(mon)} al ${d(sun)} de ${m(sun)}` : `Semana del ${d(mon)} ${m(mon)} al ${d(sun)} ${m(sun)}`;
};

const report = async (page: Page) => {
  await open(page);
  await goTab(page, "Reporte");
};
const total = (page: Page) => page.locator(".rep-total");
const projectRows = (page: Page) => page.locator(".rep-projects > details > summary > .rep-row");

test.describe("weekly report", () => {
  test("REP-01 / REP-03 a task counts in the week it was marked done, Monday 00:00 to Sunday 24:00 in Argentina", async ({ page }) => {
    await mockProjects(page, []);
    await mockCards(page, [
      doneOn("lunes temprano", monday(), {}, "00:30"),
      doneOn("domingo tarde", addDays(monday(), -1), {}, "23:59"),
      fake("descartada", { state: "discarded", stateSince: new Date(`${monday()}T12:00:00-03:00`).toISOString() }),
      fake("de la semana", { state: "week", day: todayAR(), stateSince: new Date(`${monday()}T12:00:00-03:00`).toISOString() }),
    ]);
    await report(page);
    await expect(total(page)).toHaveText("1");
    await page.getByRole("button", { name: "Semana anterior" }).click();
    await expect(total(page)).toHaveText("1");
  });

  test("REP-02 opens on the current week; ‹ and › move between weeks; › is off on the current one", async ({ page }) => {
    await mockProjects(page, []);
    await mockCards(page, [doneOn("x", monday())]);
    await report(page);
    await expect(page.locator(".rep-title")).toHaveText(title(monday()));
    await expect(page.getByRole("button", { name: "Semana siguiente" })).toBeDisabled();
    await page.getByRole("button", { name: "Semana anterior" }).click();
    await expect(page.locator(".rep-title")).toHaveText(title(monday(1)));
    await page.getByRole("button", { name: "Semana siguiente" }).click();
    await expect(page.locator(".rep-title")).toHaveText(title(monday()));
    // A week that spans two months names both.
    let k = 0;
    while (monday(k).slice(5, 7) === addDays(monday(k), 6).slice(5, 7)) k++;
    for (let i = 0; i < k; i++) await page.getByRole("button", { name: "Semana anterior" }).click();
    await expect(page.locator(".rep-title")).toHaveText(title(monday(k)));
    // Leaving the tab and coming back opens the current week again.
    await goTab(page, "Inbox");
    await goTab(page, "Reporte");
    await expect(page.locator(".rep-title")).toHaveText(title(monday()));
  });

  test("REP-04 the number of tasks done, with the difference to the week before", async ({ page }) => {
    await mockProjects(page, []);
    const week = (k: number, n: number) => Array.from({ length: n }, (_, i) => doneOn(`w${k}-${i}`, addDays(monday(k), i % 7)));
    await mockCards(page, [...week(0, 3), ...week(1, 1), ...week(2, 1), ...week(3, 4)]);
    await report(page);
    await expect(total(page)).toHaveText("3");
    await expect(page.locator(".rep-label")).toHaveText("tareas hechas");
    await expect(page.locator(".rep-delta")).toHaveText("+2 vs. la semana pasada (1)");
    await page.getByRole("button", { name: "Semana anterior" }).click();
    await expect(page.locator(".rep-delta")).toHaveText("igual que la semana pasada");
    await page.getByRole("button", { name: "Semana anterior" }).click();
    await expect(page.locator(".rep-delta")).toHaveText("−3 vs. la semana pasada (4)");
  });

  test("REP-05 'Por proyecto': top-level projects by tasks done, ties by priority, sub-projects inside, 'Sin proyecto' last", async ({ page }) => {
    const casa = fakeProject("Casa", { color: "green", position: 0 });
    const cocina = fakeProject("Cocina", { parentId: casa.id });
    const trabajo = fakeProject("Trabajo", { color: "blue", position: 1 });
    const moto = fakeProject("Moto", { color: "orange", kind: "maintenance" });
    const viejo = fakeProject("Viejo", { color: "purple", archivedAt: "2026-01-01T00:00:00.000Z" });
    const quiet = fakeProject("Sin nada", { color: "red" });
    await mockProjects(page, [casa, cocina, trabajo, moto, viejo, quiet]);
    const on = (text: string, projectId: string | null) => doneOn(text, monday(), { projectId });
    await mockCards(page, [
      on("t1", trabajo.id), on("t2", trabajo.id), on("t3", trabajo.id),
      on("c0", casa.id), on("c1", cocina.id), on("c2", cocina.id),
      on("m1", moto.id),
      on("s1", null), on("s2", null),
      on("v1", viejo.id),
      doneOn("antes", monday(1), { projectId: quiet.id }),
    ]);
    await report(page);
    const rows = projectRows(page);
    await expect(rows.locator(".rep-name")).toHaveText(["Casa", "Trabajo", "Viejo", "Moto", "Sin proyecto"]);
    await expect(rows.locator(".rep-n")).toHaveText(["3", "3", "1", "1", "2"]);
    await expect(rows.nth(3).locator(".wrench")).toHaveCount(1);
    const width = (k: number) => rows.nth(k).locator(".rep-bar i").evaluate((el) => (el as HTMLElement).style.width);
    expect(await width(0)).toBe("100%");
    expect(await width(3)).toBe("33%"); // maintenance goes after on a tie (PRJ-28)
    // Casa has sub-projects with tasks: it opens to show them with their own numbers.
    await page.locator(".rep-projects > details > summary", { hasText: "Casa" }).click();
    const sub = page.locator(".rep-projects details summary > .rep-sub");
    await expect(sub.locator(".rep-name")).toHaveText(["Cocina", "Directas en Casa"]);
    await expect(sub.locator(".rep-n")).toHaveText(["2", "1"]);
  });

  test("REP-06 'Completados esta semana' lists the projects completed that week with their ★, and hides when none", async ({ page }) => {
    const done = fakeProject("Mudanza", { color: "teal", completedAt: new Date(`${monday()}T15:00:00-03:00`).toISOString() });
    const before = fakeProject("Viaje", { color: "pink", completedAt: new Date(`${monday(1)}T15:00:00-03:00`).toISOString() });
    await mockProjects(page, [done, before]);
    await mockCards(page, [doneOn("caja 1", monday(1), { projectId: done.id }), doneOn("caja 2", monday(), { projectId: done.id })]);
    await report(page);
    const completed = page.locator(".rep-completed");
    await expect(completed.locator(".rep-name")).toHaveText(["Mudanza"]);
    await expect(completed.locator(".star")).toHaveText("★ 2");
    await page.getByRole("button", { name: "Semana anterior" }).click();
    await expect(completed.locator(".rep-name")).toHaveText(["Viaje"]);
    await page.getByRole("button", { name: "Semana anterior" }).click();
    await expect(page.locator(".rep-completed")).toHaveCount(0);
  });

  test("REP-07 a week with nothing done says so and keeps the arrows", async ({ page }) => {
    await mockProjects(page, []);
    await mockCards(page, [doneOn("antes", monday(1))]);
    await report(page);
    await expect(page.locator("#view")).toContainText("Ninguna tarea hecha esta semana.");
    await expect(page.getByRole("button", { name: "Semana anterior" })).toBeVisible();
    await expect(page.locator(".rep-projects")).toHaveCount(0);
  });

  test("VIEW-18 / CARD-01 the writing box is off in Reporte", async ({ page }) => {
    await mockProjects(page, []);
    await mockCards(page, []);
    await report(page);
    await expect(page.getByLabel("Anotar algo")).toBeDisabled();
  });
});

test.describe("the tasks behind each number", () => {
  test("REP-08 each row opens to the tasks done that week, in the order they were done, with their day", async ({ page }) => {
    const casa = fakeProject("Casa", { color: "green", position: 0 });
    const cocina = fakeProject("Cocina", { parentId: casa.id });
    const salud = fakeProject("Salud", { color: "red", position: 1 });
    await mockProjects(page, [casa, cocina, salud]);
    const at = (text: string, projectId: string | null, k: number, hhmm = "12:00") => doneOn(text, addDays(monday(), k), { projectId }, hhmm);
    await mockCards(page, [
      at("Turno médico", salud.id, 2),
      at("Comprar remedios", salud.id, 0),
      at("Limpiar horno", cocina.id, 1),
      at("Arreglar canilla", casa.id, 0),
      at("Llamar al banco", null, 3),
      doneOn("Otra semana", monday(1), { projectId: salud.id }),
    ]);
    await report(page);
    const day = (k: number) =>
      new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", weekday: "short", day: "numeric" })
        .format(new Date(`${addDays(monday(), k)}T12:00:00Z`))
        .replace(/\./g, "")
        .replace(/,/g, "");
    const tasksOf = (name: string) => page.locator(".rep-projects details", { has: page.locator(":scope > summary .rep-name", { hasText: new RegExp(`^${name}$`) }) }).first();

    // A project without sub-projects opens straight to its tasks.
    await tasksOf("Salud").locator(":scope > summary").click();
    await expect(tasksOf("Salud").locator(".rep-task")).toHaveText(["Comprar remedios", "Turno médico"]);
    await expect(tasksOf("Salud").locator(".rep-when")).toHaveText([day(0), day(2)]);

    // One with sub-projects shows them and "Directas en …"; each opens to its own tasks.
    await tasksOf("Casa").locator(":scope > summary").click();
    await tasksOf("Cocina").locator(":scope > summary").click();
    await expect(tasksOf("Cocina").locator(".rep-task")).toHaveText(["Limpiar horno"]);
    await tasksOf("Directas en Casa").locator(":scope > summary").click();
    await expect(tasksOf("Directas en Casa").locator(".rep-task")).toHaveText(["Arreglar canilla"]);

    // "Sin proyecto" opens too.
    await tasksOf("Sin proyecto").locator(":scope > summary").click();
    await expect(tasksOf("Sin proyecto").locator(".rep-task")).toHaveText(["Llamar al banco"]);
  });
});
