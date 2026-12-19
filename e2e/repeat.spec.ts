// Spec: docs/specs/cards.md, repeating cards in the app (CARD-37 to CARD-41; ADR-0016). Runs against the TEST-ONLY
// server (e2e/worker.ts). All data is invented.

import { expect, test, type Page } from "@playwright/test";
import { addDays, apiCreate, apiGet, apiNextOf, card, goTab, open, todayAR, unique } from "./helpers";

/** "lun 21 dic": how the toasts write a date (CARD-39). */
const short = (iso: string) =>
  new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" })
    .format(new Date(`${iso}T12:00:00Z`))
    .replace(/\./g, "")
    .replace(/,/g, "");

/** ISO weekday (1 = Monday … 7 = Sunday). */
const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay() || 7;
/** The first date from today on (today included) that falls on ISO weekday `wd`. */
const nextWeekday = (wd: number) => addDays(todayAR(), (wd - weekday(todayAR()) + 7) % 7);
/** The first 1st of a month from today on. */
const nextFirst = () => {
  const today = todayAR();
  if (today.endsWith("-01")) return today;
  const [y, m] = today.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
};

const editorOf = async (page: Page, text: string, id: string) => {
  await card(page, text).getByRole("button", { name: "Editar" }).click();
  return page.locator(`form[data-form="${id}"]`);
};

test.describe("choosing a repeat", () => {
  test("CARD-37 'Repetir' every week on a weekday fills an empty 'Día' with the first such day from today", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("sacar basura"), state: "backlog" });
    await open(page);
    await goTab(page, "Pila");
    const form = await editorOf(page, c.text, c.id);
    await form.getByLabel("Repetir").selectOption({ label: "Cada N semanas" });
    for (const name of ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"]) {
      await form.getByRole("checkbox", { name }).uncheck();
    }
    await form.getByRole("checkbox", { name: "Lunes" }).check();
    const monday = nextWeekday(1);
    await expect(form.getByLabel("Día", { exact: true })).toHaveValue(monday);
    await form.getByRole("button", { name: "Guardar" }).click();
    await expect
      .poll(async () => apiGet(request, c.id))
      .toMatchObject({ repeat: { every: 1, unit: "week", weekdays: [1] }, day: monday });
  });

  test("CARD-37 every N months on a day of the month; the day can be changed before saving", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("pagar"), state: "backlog" });
    await open(page);
    await goTab(page, "Pila");
    const form = await editorOf(page, c.text, c.id);
    await form.getByLabel("Repetir").selectOption({ label: "Cada N meses" });
    await form.getByLabel("Día del mes").fill("1");
    await form.getByLabel("Cada", { exact: true }).fill("2");
    await expect(form.getByLabel("Día", { exact: true })).toHaveValue(nextFirst());
    const chosen = addDays(nextFirst(), 31);
    await form.getByLabel("Día", { exact: true }).fill(chosen);
    await form.getByRole("button", { name: "Guardar" }).click();
    await expect
      .poll(async () => apiGet(request, c.id))
      .toMatchObject({ repeat: { every: 2, unit: "month", monthDay: 1 }, day: chosen });
  });

  test("CARD-37 / CARD-40 'No se repite' in the editor stops the repetition without discarding", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("dejar"), state: "week", day: addDays(todayAR(), 1), repeat: { every: 1, unit: "day" } });
    await open(page);
    await goTab(page, "Esta semana");
    const form = await editorOf(page, c.text, c.id);
    await expect(form.getByLabel("Repetir")).toHaveValue("day");
    await form.getByLabel("Repetir").selectOption({ label: "No se repite" });
    await form.getByRole("button", { name: "Guardar" }).click();
    await expect.poll(async () => apiGet(request, c.id)).toMatchObject({ state: "week", repeat: null });
  });
});

test.describe("the repeat chip", () => {
  test("CARD-38 a repeating card says how it repeats", async ({ page, request }) => {
    const day = addDays(todayAR(), 1);
    const cases: [Record<string, unknown>, string][] = [
      [{ every: 1, unit: "week", weekdays: [1] }, "↻ todos los lunes"],
      [{ every: 2, unit: "week", weekdays: [1, 4] }, "↻ cada 2 semanas (lun, jue)"],
      [{ every: 1, unit: "month", monthDay: 1 }, "↻ todos los 1°"],
      [{ every: 3, unit: "day" }, "↻ cada 3 días"],
      [{ every: 1, unit: "year" }, "↻ todos los años"],
    ];
    const made = [];
    for (const [repeat] of cases) made.push(await apiCreate(request, { text: unique("chip"), state: "week", day, repeat }));
    await open(page);
    await goTab(page, "Esta semana");
    for (const [k, [, label]] of cases.entries()) {
      await expect(card(page, made[k]!.text).locator("[data-chip='repeat']")).toHaveText(label);
    }
  });
});

test.describe("done and the next one", () => {
  test("CARD-39 ticking a repeating card says when the next one is, and the next one appears", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("regar"), state: "week", day: todayAR(), repeat: { every: 2, unit: "day" } });
    await open(page);
    await goTab(page, "Hoy");
    await card(page, c.text).getByLabel("Marcar como hecha").check();
    const next = addDays(todayAR(), 2);
    await expect(page.locator("#toast")).toContainText(`Hecho · la próxima: ${short(next)}`);
    await goTab(page, "Esta semana");
    await expect(card(page, c.text)).toBeVisible();
    expect(await apiNextOf(request, c.id)).toMatchObject([{ day: next, state: "week" }]);
  });

  test("CARD-41 'Deshacer' puts the card back with its repeat and takes the next one back", async ({ page, request }) => {
    const repeat = { every: 1, unit: "week", weekdays: [1, 2, 3, 4, 5, 6, 7] };
    const c = await apiCreate(request, { text: unique("deshacer"), state: "week", day: todayAR(), time: "07:30", repeat });
    await open(page);
    await goTab(page, "Hoy");
    await card(page, c.text).getByLabel("Marcar como hecha").check();
    await expect(page.locator("#toast")).toContainText("la próxima");
    await page.locator("#toast").getByRole("button", { name: "Deshacer" }).click();
    await expect
      .poll(async () => apiGet(request, c.id))
      .toMatchObject({ state: "week", day: todayAR(), time: "07:30", repeat });
    await expect.poll(async () => (await apiNextOf(request, c.id)).map((n) => n.state)).toEqual(["discarded"]);
    await goTab(page, "Esta semana");
    await expect(card(page, c.text)).toHaveCount(0); // the discarded next one is not shown; the card itself is in Hoy
    await goTab(page, "Hoy");
    await expect(card(page, c.text)).toHaveCount(1);
  });
});

test.describe("discarding a repeating card", () => {
  test("CARD-40 'Saltear esta' discards it and creates the next one", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("saltear"), state: "week", day: addDays(todayAR(), 1), repeat: { every: 1, unit: "day" } });
    await open(page);
    await goTab(page, "Esta semana");
    await card(page, c.text).getByRole("button", { name: "Descartar" }).click();
    await expect(card(page, c.text).getByRole("button", { name: "Terminar repetición" })).toBeVisible();
    await card(page, c.text).getByRole("button", { name: "Saltear esta" }).click();
    await expect.poll(async () => (await apiGet(request, c.id)).state).toBe("discarded");
    await expect.poll(async () => (await apiNextOf(request, c.id)).map((n) => n.day)).toEqual([addDays(todayAR(), 2)]);
    await expect(page.locator("#toast")).toContainText(`la próxima: ${short(addDays(todayAR(), 2))}`);
  });

  test("CARD-40 'Terminar repetición' discards it and creates nothing", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("terminar"), state: "week", day: addDays(todayAR(), 1), repeat: { every: 1, unit: "day" } });
    await open(page);
    await goTab(page, "Esta semana");
    await card(page, c.text).getByRole("button", { name: "Descartar" }).click();
    await card(page, c.text).getByRole("button", { name: "Terminar repetición" }).click();
    await expect.poll(async () => apiGet(request, c.id)).toMatchObject({ state: "discarded", repeat: null });
    expect(await apiNextOf(request, c.id)).toHaveLength(0);
    await expect(page.locator("#toast")).toContainText("Repetición terminada");
  });

  test("CARD-42 a repeating card offers no move that would leave it without a day", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("sin mover"), state: "week", day: addDays(todayAR(), 1), repeat: { every: 1, unit: "day" } });
    const far = await apiCreate(request, { text: unique("lejana"), state: "backlog", day: addDays(todayAR(), 20), repeat: { every: 1, unit: "month", monthDay: 3 } });
    await open(page);
    await goTab(page, "Esta semana");
    await expect(card(page, c.text).getByRole("button", { name: "Volver a la Pila" })).toHaveCount(0);
    expect(await card(page, c.text).getByLabel("Día").locator("option").allTextContents()).not.toContain("Sin día");
    await goTab(page, "Pila");
    await expect(card(page, far.text).getByRole("button", { name: "Esta semana" })).toHaveCount(0);
  });
});
