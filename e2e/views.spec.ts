// Spec: docs/specs/views.md (VIEW-*). Most tests serve a fixed, invented list of cards (mockCards), so what each
// tab shows does not depend on other tests. Runs against the TEST-ONLY server (e2e/worker.ts).

import { expect, test, type Page } from "@playwright/test";
import {
  addDays,
  apiCreate,
  card,
  dayName,
  fake,
  goTab,
  mockCards,
  open,
  sectionTexts,
  tab,
  todayAR,
  unique,
} from "./helpers";

const today = todayAR();

test.describe("layout", () => {
  test("VIEW-01 title, date, writing box, search and the tabs in order", async ({ page }) => {
    await mockCards(page, []);
    await open(page);
    await expect(page.getByRole("heading", { name: "Libreta", level: 1 })).toBeVisible();
    const date = new Intl.DateTimeFormat("es-AR", {
      timeZone: "America/Argentina/Buenos_Aires",
      weekday: "long",
      day: "numeric",
      month: "long",
    }).format(new Date());
    await expect(page.locator("#today")).toHaveText(date);
    await expect(page.getByLabel("Anotar algo")).toBeVisible();
    await expect(page.getByLabel("Buscar")).toBeVisible();
    const names = (await page.getByRole("tab").allTextContents()).map((t) => t.replace(/\d+$/, ""));
    expect(names).toEqual(["Inbox", "Hoy", "Esta semana", "Pila", "Proyectos", "Reporte", "Referencias", "Archivo"]);
  });

  test("VIEW-01 the tab row never scrolls up and down (no vertical scroll bar on a computer)", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockCards(page, []);
    await open(page);
    const tabs = page.locator("nav.tabs");
    expect(await tabs.evaluate((el) => getComputedStyle(el).overflowY)).toBe("hidden");
    expect(await tabs.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  });

  test("VIEW-02 Inbox, Hoy, Esta semana and Pila show how many cards they hold", async ({ page }) => {
    await mockCards(page, [
      fake("i1"),
      fake("i2"),
      fake("hoy", { state: "week", day: today }),
      fake("atrasada", { state: "week", day: addDays(today, -1) }),
      fake("mañana", { state: "week", day: addDays(today, 1) }),
      fake("p1", { state: "backlog" }),
      fake("p2", { state: "backlog" }),
      fake("p3", { state: "backlog" }),
      fake("ref", { state: "reference" }),
    ]);
    await open(page);
    await expect(page.locator("#c-inbox")).toHaveText("2");
    await expect(page.locator("#c-hoy")).toHaveText("2");
    await expect(page.locator("#c-semana")).toHaveText("1");
    await expect(page.locator("#c-pila")).toHaveText("3");
    await expect(tab(page, "Referencias")).toHaveText("Referencias");
  });

  test("VIEW-02 no number when a tab is empty", async ({ page }) => {
    await mockCards(page, [fake("sola", { state: "backlog" })]);
    await open(page);
    await expect(page.locator("#c-inbox")).toHaveText("");
    await expect(page.locator("#c-pila")).toHaveText("1");
  });

  test("VIEW-03 reopens on the tab that was open last time", async ({ page }) => {
    await mockCards(page, []);
    await open(page);
    await goTab(page, "Pila");
    await page.reload();
    await expect(tab(page, "Pila")).toHaveAttribute("aria-selected", "true");
  });

  test("VIEW-04 an empty tab explains what goes there", async ({ page }) => {
    await mockCards(page, []);
    await open(page);
    await goTab(page, "Inbox");
    await expect(page.locator("#view")).toContainText("Inbox vacío. Lo que anotes arriba cae acá.");
  });

  test("VIEW-05 is in Spanish, fits 360 px and has a dark mode", async ({ browser }) => {
    const ctx = { viewport: { width: 360, height: 740 } };
    const light = await (await browser.newContext({ ...ctx, colorScheme: "light" })).newPage();
    await mockCards(light, [fake("Una tarjeta con un texto bastante largo para ver si entra en la pantalla del celu", { state: "backlog" })]);
    await open(light);
    await goTab(light, "Pila");
    expect(await light.locator("html").getAttribute("lang")).toBe("es");
    expect(await light.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

    const dark = await (await browser.newContext({ ...ctx, colorScheme: "dark" })).newPage();
    await mockCards(dark, []);
    await open(dark);
    const bg = (p: Page) => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(await bg(dark)).not.toBe(await bg(light));
  });
});

test.describe("tabs", () => {
  test("VIEW-06 Inbox: every Inbox card in one list, oldest first", async ({ page }) => {
    await mockCards(page, [
      fake("segunda", { stateSince: "2026-03-02T10:00:00.000Z" }),
      fake("primera", { stateSince: "2026-03-01T10:00:00.000Z" }),
      fake("en la pila", { state: "backlog" }),
    ]);
    await open(page);
    expect(await sectionTexts(page, "Inbox")).toEqual(["primera", "segunda"]);
  });

  test("VIEW-07 Hoy: overdue first, then today's cards with a time first, by time", async ({ page }) => {
    await mockCards(page, [
      fake("de hoy sin hora", { state: "week", day: today }),
      fake("de hoy a las 11", { state: "week", day: today, time: "11:00" }),
      fake("de hoy a las 9", { state: "week", day: today, time: "09:00" }),
      fake("de anteayer", { state: "week", day: addDays(today, -2) }),
      fake("de ayer", { state: "week", day: addDays(today, -1) }),
      fake("de mañana", { state: "week", day: addDays(today, 1) }),
    ]);
    await open(page);
    await goTab(page, "Hoy");
    const titles = await page.locator("#view .sec h3").allTextContents();
    expect(titles).toEqual(["Atrasadas", dayName(today)]);
    expect(await sectionTexts(page, "Atrasadas")).toEqual(["de anteayer", "de ayer"]);
    expect(await sectionTexts(page, dayName(today))).toEqual(["de hoy a las 9", "de hoy a las 11", "de hoy sin hora"]);
    await expect(page.locator("#view")).toContainText("Lo que tiene hora va primero. Lo demás lo ordenás vos.");
  });

  test("VIEW-08 Esta semana: one section per coming day, then 'Cuando pueda', and a link to Hoy", async ({ page }) => {
    await mockCards(page, [
      fake("pasado mañana", { state: "week", day: addDays(today, 2) }),
      fake("mañana", { state: "week", day: addDays(today, 1) }),
      fake("cuando pueda", { state: "week" }),
      fake("hoy", { state: "week", day: today }),
    ]);
    await open(page);
    await goTab(page, "Esta semana");
    const titles = await page.locator("#view .sec h3").allTextContents();
    expect(titles).toEqual([`${dayName(addDays(today, 1))} · mañana`, dayName(addDays(today, 2)), "Cuando pueda"]);
    await expect(page.locator("#view")).toContainText("Lo de hoy está en Hoy (1)");
    await page.getByRole("button", { name: "Hoy (1)" }).click();
    await expect(tab(page, "Hoy")).toHaveAttribute("aria-selected", "true");
  });

  test("VIEW-09 Pila: scheduled cards first, nearest day first; then due-dated, nearest first; then the rest", async ({ page }) => {
    await mockCards(page, [
      fake("sin fecha", { state: "backlog" }),
      fake("para en 30", { state: "backlog", day: addDays(today, 30) }),
      fake("para en 10 con límite", { state: "backlog", day: addDays(today, 10), dueDate: addDays(today, 40) }),
      fake("vence en 9", { state: "backlog", dueDate: addDays(today, 9) }),
      fake("vence en 8", { state: "backlog", dueDate: addDays(today, 8) }),
    ]);
    await open(page);
    await goTab(page, "Pila");
    expect(await page.locator("#view .sec h3").allTextContents()).toEqual(["Programadas", "Con fecha límite", "Sin fecha"]);
    expect(await sectionTexts(page, "Programadas")).toEqual(["para en 10 con límite", "para en 30"]);
    expect(await sectionTexts(page, "Con fecha límite")).toEqual(["vence en 8", "vence en 9"]);
    expect(await sectionTexts(page, "Sin fecha")).toEqual(["sin fecha"]);
  });

  test("VIEW-11 Referencias: every reference, newest first", async ({ page }) => {
    await mockCards(page, [
      fake("vieja", { state: "reference", stateSince: "2026-02-01T10:00:00.000Z" }),
      fake("nueva", { state: "reference", stateSince: "2026-02-03T10:00:00.000Z" }),
      fake("hecha", { state: "done" }),
    ]);
    await open(page);
    await goTab(page, "Referencias");
    expect(await sectionTexts(page, "Referencias")).toEqual(["nueva", "vieja"]);
  });

  test("VIEW-12 Archivo: the last 40 done or discarded, most recent first", async ({ page }) => {
    const many = Array.from({ length: 45 }, (_, k) =>
      fake(`archivada ${String(k).padStart(2, "0")}`, {
        state: k % 2 ? "done" : "discarded",
        stateSince: new Date(Date.UTC(2026, 1, 1, 0, k)).toISOString(),
      }),
    );
    await mockCards(page, many);
    await open(page);
    await goTab(page, "Archivo");
    const texts = await sectionTexts(page, "Hecho y descartado");
    expect(texts).toHaveLength(40);
    expect(texts[0]).toBe("archivada 44");
    expect(texts[39]).toBe("archivada 05");
    await expect(page.locator("#view")).toContainText("Los últimos 40");
  });
});

test.describe("freshness", () => {
  test("VIEW-14 shows the cards seen last time at once, then refreshes", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("guardada") });
    await open(page);
    await expect(card(page, c.text)).toBeVisible();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    await page.route("**/api/cards", async (route) => {
      await gate;
      await route.continue();
    });
    await page.reload();
    await expect(card(page, c.text)).toBeVisible(); // from the device, before the server answers
    release();
    await expect(page.locator("body[data-synced='1']")).toHaveCount(1);
  });

  test("VIEW-14 refreshes when the app comes back to the front", async ({ page, request }) => {
    await open(page);
    const c = await apiCreate(request, { text: unique("desde Claude") });
    await expect(card(page, c.text)).toHaveCount(0);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(card(page, c.text)).toBeVisible();
  });

  test("VIEW-15 a refresh does not interrupt an edit", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("editando") });
    await open(page);
    await card(page, c.text).getByRole("button", { name: "Editar" }).click();
    await page.getByLabel("Qué es").fill("a medio escribir");
    const other = await apiCreate(request, { text: unique("llegó mientras") });
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(300);
    await expect(page.getByLabel("Qué es")).toHaveValue("a medio escribir");
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(card(page, other.text)).toBeVisible();
  });

  test("VIEW-16 an expired session offers to log in again", async ({ page }) => {
    await open(page);
    // What Access does when the session expired: redirect API calls to its login page.
    await page.route("**/api/**", (route) =>
      route.fulfill({ status: 302, headers: { Location: "https://e2e.cloudflareaccess.com/cdn-cgi/access/login" } }),
    );
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.locator("#notice")).toContainText("Tu sesión venció");
    await expect(page.getByRole("button", { name: "Entrar de nuevo" })).toBeVisible();
  });

  test("VIEW-17 the service worker never stores API responses", async ({ page }) => {
    await open(page);
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await page.reload();
    await expect(page.locator("body[data-synced='1']")).toHaveCount(1);
    const cached = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        for (const req of await (await caches.open(name)).keys()) urls.push(new URL(req.url).pathname);
      }
      return urls;
    });
    expect(cached.length).toBeGreaterThan(0);
    expect(cached.filter((path) => path.startsWith("/api/"))).toEqual([]);
  });
});
