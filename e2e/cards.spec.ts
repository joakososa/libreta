// Spec: docs/specs/cards.md (CARD-*). Runs against the TEST-ONLY server (e2e/worker.ts). All data is invented.

import { expect, test } from "@playwright/test";
import {
  addDays,
  apiCreate,
  apiGet,
  type Card,
  apiPatch,
  apiProject,
  card,
  dayName,
  goTab,
  open,
  sectionTexts,
  todayAR,
  unique,
  write,
} from "./helpers";

/** "15 ene": how the app writes a date in the scheduled chip and the toasts (CARD-33). */
const dayMonth = (iso: string) =>
  new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", day: "numeric", month: "short" })
    .format(new Date(`${iso}T12:00:00Z`))
    .replace(/\./g, "");

test.describe("writing something down", () => {
  test("CARD-01 the box creates the card where the open tab says", async ({ page, request }) => {
    await open(page);
    const cases = [
      { tab: "Inbox", state: "inbox", day: null, toast: "Anotado en el Inbox" },
      { tab: "Hoy", state: "week", day: todayAR(), toast: "Anotado en Hoy" },
      { tab: "Esta semana", state: "week", day: null, toast: "Anotado en Esta semana" },
      { tab: "Pila", state: "backlog", day: null, toast: "Anotado en la Pila" },
      { tab: "Referencias", state: "reference", day: null, toast: "Anotado en Referencias" },
    ];
    for (const c of cases) {
      await goTab(page, c.tab);
      const text = unique(`en ${c.tab}`);
      await write(page, text);
      await expect(page.locator("#toast")).toContainText(c.toast);
      await expect(card(page, text)).toBeVisible();
      await expect(card(page, text)).not.toHaveClass(/pending/);
      const all = await (await request.get("/api/cards")).json();
      expect(all.find((x: { text: string }) => x.text === text)).toMatchObject({ state: c.state, day: c.day });
    }
    await goTab(page, "Archivo");
    await expect(page.getByLabel("Anotar algo")).toBeDisabled();
  });

  test("CARD-02 a link in the text becomes the card's link", async ({ page }) => {
    await open(page);
    const word = unique("Leer");
    await write(page, `${word} https://example.com/articulo`);
    const c = card(page, word);
    await expect(c.locator(".txt")).toHaveText(word);
    await expect(c.getByRole("link", { name: "example.com" })).toHaveAttribute("href", "https://example.com/articulo");
  });

  test("CARD-03 empty text creates nothing", async ({ page }) => {
    await open(page);
    const before = await page.locator("#view .item").count();
    await page.getByLabel("Anotar algo").fill("   ");
    await page.getByRole("button", { name: "Anotar" }).click();
    await expect(page.locator("#toast")).toBeHidden();
    expect(await page.locator("#view .item").count()).toBe(before);
  });
});

test.describe("moving a card", () => {
  test("CARD-04 an Inbox card can be marked done or moved to Semana, Pila, Referencia, Descartar", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("idea") });
    await open(page);
    const item = card(page, c.text);
    await expect(item.getByLabel("Marcar como hecha")).toBeVisible();
    for (const name of ["Semana", "Pila", "Referencia", "Descartar"]) {
      await expect(item.getByRole("button", { name, exact: true })).toBeVisible();
    }
    await item.getByRole("button", { name: "Pila", exact: true }).click();
    await expect(page.locator("#toast")).toContainText("Movido a la Pila");
    await expect(card(page, c.text)).toHaveCount(0);
    await expect.poll(async () => (await apiGet(request, c.id)).state).toBe("backlog");
  });

  test("CARD-05 a this-week card has a day selector and 'Volver a la Pila', which clears its day and time", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("semana"), state: "week", day: addDays(todayAR(), 2), time: "10:00" });
    await open(page);
    await goTab(page, "Esta semana");
    const item = card(page, c.text);
    await expect(item.getByLabel("Día")).toBeVisible();
    await expect(item.getByLabel("Marcar como hecha")).toBeVisible();
    await item.getByRole("button", { name: "Volver a la Pila" }).click();
    await expect.poll(async () => apiGet(request, c.id)).toMatchObject({ state: "backlog", day: null, time: null });
  });

  test("CARD-05 'Descartar' on a this-week card; 'Deshacer' puts it back exactly as it was", async ({ page, request }) => {
    const day = addDays(todayAR(), 2);
    let c = await apiCreate(request, { text: unique("descartar semana"), state: "week", day, time: "09:15" });
    c = await apiPatch(request, c, { position: 2, stateSince: "2026-01-06T10:00:00.000Z" });
    await open(page);
    await goTab(page, "Esta semana");
    await card(page, c.text).getByRole("button", { name: "Descartar" }).click();
    await expect(page.locator("#toast")).toContainText("Descartado");
    await expect(card(page, c.text)).toHaveCount(0);
    await expect.poll(async () => (await apiGet(request, c.id)).state).toBe("discarded");
    await page.locator("#toast").getByRole("button", { name: "Deshacer" }).click();
    await expect
      .poll(async () => apiGet(request, c.id))
      .toMatchObject({ state: "week", day, time: "09:15", position: 2, stateSince: "2026-01-06T10:00:00.000Z" });
    await expect(card(page, c.text)).toBeVisible();
  });

  test("CARD-06 a Pila card goes to this week with a day, without a day, or is discarded", async ({ page, request }) => {
    const withDay = await apiCreate(request, { text: unique("con día"), state: "backlog" });
    const noDay = await apiCreate(request, { text: unique("sin día"), state: "backlog" });
    const drop = await apiCreate(request, { text: unique("descartar"), state: "backlog" });
    await open(page);
    await goTab(page, "Pila");
    const day = addDays(todayAR(), 3);
    await card(page, withDay.text).getByLabel("Día").selectOption(day);
    await expect.poll(async () => apiGet(request, withDay.id)).toMatchObject({ state: "week", day });
    await card(page, noDay.text).getByRole("button", { name: "Esta semana" }).click();
    await expect.poll(async () => apiGet(request, noDay.id)).toMatchObject({ state: "week", day: null });
    await card(page, drop.text).getByRole("button", { name: "Descartar" }).click();
    await expect.poll(async () => (await apiGet(request, drop.id)).state).toBe("discarded");
  });

  test("CARD-07 a reference has 'A la Pila' and 'Descartar'; an archived card has 'A la Pila'", async ({ page, request }) => {
    const ref = await apiCreate(request, { text: unique("referencia"), state: "reference" });
    const old = await apiCreate(request, { text: unique("vieja"), state: "backlog" });
    await apiPatch(request, old, { state: "discarded" });
    await open(page);
    await goTab(page, "Referencias");
    await expect(card(page, ref.text).getByRole("button", { name: "Descartar" })).toBeVisible();
    await card(page, ref.text).getByRole("button", { name: "A la Pila" }).click();
    await expect.poll(async () => (await apiGet(request, ref.id)).state).toBe("backlog");
    await goTab(page, "Archivo");
    await card(page, old.text).getByRole("button", { name: "A la Pila" }).click();
    await expect.poll(async () => (await apiGet(request, old.id)).state).toBe("backlog");
  });

  test("CARD-08 ticking marks done; 'Deshacer' puts the card back exactly as it was", async ({ page, request }) => {
    const day = addDays(todayAR(), 4);
    let c = await apiCreate(request, { text: unique("hecha"), state: "week", day, time: "07:30" });
    c = await apiPatch(request, c, { position: 3, stateSince: "2026-01-05T10:00:00.000Z" });
    await open(page);
    await goTab(page, "Esta semana");
    await card(page, c.text).getByLabel("Marcar como hecha").click();
    await expect(page.locator("#toast")).toContainText("Hecho · pasó al Archivo");
    await expect(card(page, c.text)).toHaveCount(0);
    await expect.poll(async () => (await apiGet(request, c.id)).state).toBe("done");
    await page.locator("#toast").getByRole("button", { name: "Deshacer" }).click();
    await expect
      .poll(async () => apiGet(request, c.id))
      .toMatchObject({ state: "week", day, time: "07:30", position: 3, stateSince: "2026-01-05T10:00:00.000Z" });
    await expect(card(page, c.text)).toBeVisible();
  });

  test("CARD-08 an Inbox card can be marked done directly", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("directo") });
    await open(page);
    await card(page, c.text).getByLabel("Marcar como hecha").click();
    await expect.poll(async () => (await apiGet(request, c.id)).state).toBe("done");
  });

  test("CARD-09 nothing is deleted: there is no 'Borrar', and a discarded card waits in Archivo", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("descartada") });
    await open(page);
    await expect(page.getByRole("button", { name: "Borrar" })).toHaveCount(0);
    await card(page, c.text).getByRole("button", { name: "Descartar" }).click();
    await expect(page.locator("#toast")).toContainText("Descartado");
    await goTab(page, "Archivo");
    await expect(card(page, c.text)).toBeVisible();
    await expect(page.getByRole("button", { name: "Borrar" })).toHaveCount(0);
  });

  test("CARD-10 every move says where the card went", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("avisa") });
    await open(page);
    await card(page, c.text).getByRole("button", { name: "Referencia", exact: true }).click();
    await expect(page.locator("#toast")).toContainText("Movido a Referencias");
  });
});

test.describe("day of a this-week card", () => {
  test("CARD-11 the day selector offers the next 7 days, 'Otra fecha…' and 'Sin día'; today sends the card to Hoy", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("elegir día"), state: "backlog" });
    await open(page);
    await goTab(page, "Pila");
    const options = await card(page, c.text).getByLabel("Día").locator("option").allTextContents();
    const today = todayAR();
    expect(options.slice(1)).toEqual([
      `${dayName(today)} · hoy`,
      `${dayName(addDays(today, 1))} · mañana`,
      ...[2, 3, 4, 5, 6].map((k) => dayName(addDays(today, k))),
      "Otra fecha…",
    ]);
    await card(page, c.text).getByLabel("Día").selectOption(today);
    await expect(page.locator("#toast")).toContainText("Anotado para hoy");
    await goTab(page, "Hoy");
    await expect(card(page, c.text)).toBeVisible();
    // On a this-week card, "Sin día" keeps it in the week, under "Cuando pueda".
    await card(page, c.text).getByLabel("Día").selectOption("");
    await expect.poll(async () => apiGet(request, c.id)).toMatchObject({ state: "week", day: null });
  });
});

test.describe("scheduled dates", () => {
  test("CARD-33 'Otra fecha…' schedules a card for a later date: it waits in the Pila under Programadas with its chip", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("otra fecha"), state: "backlog" });
    const day = addDays(todayAR(), 20);
    await open(page);
    await goTab(page, "Pila");
    await card(page, c.text).getByLabel("Día").selectOption({ label: "Otra fecha…" });
    await card(page, c.text).getByLabel("Otra fecha").fill(day);
    await expect(page.locator("#toast")).toContainText(`Programada para el ${dayMonth(day)} · está en la Pila`);
    await expect.poll(async () => apiGet(request, c.id)).toMatchObject({ state: "backlog", day });
    await expect(card(page, c.text).locator("[data-chip='scheduled']")).toHaveText(`para el ${dayMonth(day)}`);
    expect(await sectionTexts(page, "Programadas")).toContain(c.text);
  });

  test("CARD-33 from this week, 'Otra fecha…' moves the card to the Pila, scheduled", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("posponer"), state: "week", day: addDays(todayAR(), 1) });
    const day = addDays(todayAR(), 9);
    await open(page);
    await goTab(page, "Esta semana");
    await card(page, c.text).getByLabel("Día").selectOption({ label: "Otra fecha…" });
    await card(page, c.text).getByLabel("Otra fecha").fill(day);
    await expect.poll(async () => apiGet(request, c.id)).toMatchObject({ state: "backlog", day });
    await expect(card(page, c.text)).toHaveCount(0);
  });

  test("CARD-33 a date after the due date is saved with a warning", async ({ page, request }) => {
    const due = addDays(todayAR(), 8);
    const c = await apiCreate(request, { text: unique("tarde"), state: "backlog", dueDate: due });
    const day = addDays(todayAR(), 15);
    await open(page);
    await goTab(page, "Pila");
    await card(page, c.text).getByLabel("Día").selectOption({ label: "Otra fecha…" });
    await card(page, c.text).getByLabel("Otra fecha").fill(day);
    await expect(page.locator("#toast")).toContainText(`Queda después de la fecha límite (vence ${dayMonth(due)})`);
    await expect.poll(async () => apiGet(request, c.id)).toMatchObject({ state: "backlog", day, dueDate: due });
  });

  test("CARD-33 the day selector of a scheduled card shows its date; a day of this week moves it to the week", async ({ page, request }) => {
    const day = addDays(todayAR(), 12);
    const c = await apiCreate(request, { text: unique("traer"), state: "backlog", day });
    await open(page);
    await goTab(page, "Pila");
    const select = card(page, c.text).getByLabel("Día");
    await expect(select.locator("option:checked")).toHaveText(`para el ${dayMonth(day)}`);
    await select.selectOption(addDays(todayAR(), 1));
    await expect.poll(async () => apiGet(request, c.id)).toMatchObject({ state: "week", day: addDays(todayAR(), 1) });
  });

  test("CARD-36 'Volver a la Pila' clears the day: the card is not scheduled", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("volver"), state: "week", day: addDays(todayAR(), 3) });
    await open(page);
    await goTab(page, "Esta semana");
    await card(page, c.text).getByRole("button", { name: "Volver a la Pila" }).click();
    await expect.poll(async () => apiGet(request, c.id)).toMatchObject({ state: "backlog", day: null });
    await goTab(page, "Pila");
    expect(await sectionTexts(page, "Sin fecha")).toContain(c.text);
    await expect(card(page, c.text).locator("[data-chip='scheduled']")).toHaveCount(0);
  });
});

test.describe("days in the current stage", () => {
  test("CARD-12 active cards show their whole days in the state; references do not", async ({ page, request }) => {
    const fresh = await apiCreate(request, { text: unique("nueva") });
    const old = await apiCreate(request, { text: unique("vieja"), state: "backlog" });
    const threeDaysAgo = new Date(Date.now() - 3 * 86400000).toISOString();
    await apiPatch(request, old, { stateSince: threeDaysAgo });
    const ref = await apiCreate(request, { text: unique("ref"), state: "reference" });
    await open(page);
    await expect(card(page, fresh.text).locator("[data-chip='stage']")).toHaveText("hoy");
    await goTab(page, "Pila");
    await expect(card(page, old.text).locator("[data-chip='stage']")).toHaveText("3 d");
    await goTab(page, "Referencias");
    await expect(card(page, ref.text).locator("[data-chip='stage']")).toHaveCount(0);
  });

  test("CARD-13 editing a card does not restart its days in stage", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("constante"), state: "backlog" });
    await apiPatch(request, c, { stateSince: new Date(Date.now() - 2 * 86400000).toISOString() });
    await open(page);
    await goTab(page, "Pila");
    await card(page, c.text).locator(".txt").click();
    await page.getByLabel("Editar texto").fill(`${c.text} editada`);
    await page.getByLabel("Editar texto").press("Enter");
    await expect(card(page, `${c.text} editada`).locator("[data-chip='stage']")).toHaveText("2 d");
  });
});

test.describe("editing", () => {
  test("CARD-15 the text is edited in place: Enter saves, Escape cancels", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("en el lugar") });
    await open(page);
    await card(page, c.text).locator(".txt").click();
    await page.getByLabel("Editar texto").fill("no va");
    await page.getByLabel("Editar texto").press("Escape");
    await expect(card(page, c.text)).toBeVisible();

    await card(page, c.text).locator(".txt").click();
    await page.getByLabel("Editar texto").fill(`${c.text} bis`);
    await page.getByLabel("Editar texto").press("Enter");
    await expect.poll(async () => (await apiGet(request, c.id)).text).toBe(`${c.text} bis`);
  });

  test("CARD-15 on a touch screen, Enter in the note inserts a line break and leaving the field saves", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("nota táctil") });
    await open(page);
    await card(page, c.text).getByText("+ agregar nota").click();
    const note = page.getByLabel("Editar nota");
    await note.pressSequentially("primera");
    await note.press("Enter");
    await note.pressSequentially("segunda");
    await expect(note).toBeVisible(); // Enter did not save
    await page.locator("h1").click(); // leaving the field saves
    await expect.poll(async () => (await apiGet(request, c.id)).note).toBe("primera\nsegunda");
  });

  test.describe("with a keyboard", () => {
    test.use({ hasTouch: false, isMobile: false });

    test("CARD-15 in the note, Ctrl+Enter inserts a line break and Enter saves", async ({ page, request }) => {
      const c = await apiCreate(request, { text: unique("nota teclado") });
      await open(page);
      await card(page, c.text).getByText("+ agregar nota").click();
      const note = page.getByLabel("Editar nota");
      await note.pressSequentially("uno");
      await note.press("Control+Enter");
      await note.pressSequentially("dos");
      await note.press("Shift+Enter");
      await note.pressSequentially("tres");
      await note.press("Enter");
      await expect.poll(async () => (await apiGet(request, c.id)).note).toBe("uno\ndos\ntres");
      await expect(card(page, c.text).locator(".note")).toHaveText("uno\ndos\ntres");
    });

    test("CARD-16 in the editor's note, Enter inserts a line break and Ctrl+Enter saves", async ({ page, request }) => {
      const c = await apiCreate(request, { text: unique("editor teclado") });
      await open(page);
      await card(page, c.text).getByRole("button", { name: "Editar" }).click();
      const note = page.getByLabel("Nota / para qué");
      await note.pressSequentially("línea 1");
      await note.press("Enter");
      await note.pressSequentially("línea 2");
      await note.press("Control+Enter");
      await expect.poll(async () => (await apiGet(request, c.id)).note).toBe("línea 1\nlínea 2");
      await expect(page.locator(`form[data-form="${c.id}"]`)).toHaveCount(0);
    });
  });

  test("CARD-16 the full editor changes text, note, state, day, time, due date and links at once", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("completa"), links: [{ url: "https://example.com/viejo" }] });
    await open(page);
    await card(page, c.text).getByRole("button", { name: "Editar" }).click();
    const form = page.locator(`form[data-form="${c.id}"]`);
    await form.getByLabel("Qué es").fill(`${c.text} 2`);
    await form.getByLabel("Nota / para qué").fill("detalle");
    await form.getByLabel("Dónde va").selectOption("week");
    const day = addDays(todayAR(), 2);
    await form.getByLabel("Día").fill(day);
    await form.getByLabel("Hora").fill("18:30");
    await form.getByLabel("Fecha límite").fill("2027-03-01");
    await form.getByRole("button", { name: "Quitar" }).click();
    await form.getByLabel("Link nuevo").fill("https://example.org/nuevo");
    await form.getByLabel("Título del link").fill("Nuevo");
    await form.getByRole("button", { name: "Agregar link" }).click();
    await form.getByRole("button", { name: "Guardar" }).click();
    await expect.poll(async () => apiGet(request, c.id)).toMatchObject({
      text: `${c.text} 2`,
      note: "detalle",
      state: "week",
      day,
      time: "18:30",
      dueDate: "2027-03-01",
      links: [{ url: "https://example.org/nuevo", title: "Nuevo" }],
    });
  });

  test("CARD-16 / CARD-33 the editor's 'Día' takes any date: a later one schedules the card in the Pila", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("editor lejos"), state: "week", day: addDays(todayAR(), 1) });
    await open(page);
    await goTab(page, "Esta semana");
    await card(page, c.text).getByRole("button", { name: "Editar" }).click();
    const form = page.locator(`form[data-form="${c.id}"]`);
    const day = addDays(todayAR(), 30);
    await form.getByLabel("Día").fill(day);
    await form.getByLabel("Hora").fill("11:45");
    await form.getByRole("button", { name: "Guardar" }).click();
    await expect.poll(async () => apiGet(request, c.id)).toMatchObject({ state: "backlog", day, time: "11:45" });
  });

  test("CARD-16 '+ link' opens the editor on the link field; 'Cancelar' discards", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("con link") });
    await open(page);
    await card(page, c.text).getByRole("button", { name: "+ link" }).click();
    await expect(page.getByLabel("Link nuevo")).toBeFocused();
    await page.getByLabel("Qué es").fill("no se guarda");
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(card(page, c.text)).toBeVisible();
    expect((await apiGet(request, c.id)).text).toBe(c.text);
  });

  test("CARD-17 a card changed elsewhere is not overwritten; the current version is shown", async ({ browser, request }) => {
    const c = await apiCreate(request, { text: unique("original") });
    const page = await (await browser.newContext()).newPage();
    await open(page);
    await apiPatch(request, c, { text: `${c.text} (Claude)` }); // changed elsewhere while the app is open
    await card(page, c.text).getByRole("button", { name: "Editar" }).click();
    await page.getByLabel("Qué es").fill(`${c.text} (celu)`);
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.locator("#toast")).toContainText("Esta tarjeta cambió en otro lado");
    await expect(card(page, `${c.text} (Claude)`)).toBeVisible();
    expect((await apiGet(request, c.id)).text).toBe(`${c.text} (Claude)`);
  });
});

test.describe("links, search and Claude", () => {
  test("CARD-18 one link shows its title or site; two or more show 'N links'", async ({ page, request }) => {
    const one = await apiCreate(request, { text: unique("un link"), links: [{ url: "https://www.example.com/a" }] });
    const titled = await apiCreate(request, { text: unique("con título"), links: [{ url: "https://example.com/b", title: "Guía" }] });
    const two = await apiCreate(request, {
      text: unique("dos links"),
      links: [{ url: "https://example.com/c" }, { url: "https://example.org/d" }],
    });
    await open(page);
    await expect(card(page, one.text).getByRole("link", { name: "example.com" })).toHaveAttribute("target", "_blank");
    await expect(card(page, titled.text).getByRole("link", { name: "Guía" })).toBeVisible();
    await expect(card(page, two.text).getByText("2 links")).toBeVisible();
  });

  test("CARD-19 search finds any card by text, note or link, ignoring case and accents", async ({ page, request }) => {
    const tag = Math.random().toString(36).slice(2, 7);
    const a = await apiCreate(request, { text: `Turno médico ${tag}`, state: "backlog" });
    const b = await apiCreate(request, { text: `Otra ${tag}`, note: "llevar estudios", state: "reference" });
    const c = await apiCreate(request, { text: `Video ${tag}`, links: [{ url: "https://example.com/tutorial-medico" }] });
    await apiPatch(request, c, { state: "discarded" });
    await open(page);
    await page.getByLabel("Buscar").fill(`MEDICO ${tag}`);
    await expect(card(page, a.text)).toBeVisible();
    await expect(page.locator(".sec h3", { hasText: "Pila" })).toBeVisible();
    await page.getByLabel("Buscar").fill(`estudios`);
    await expect(card(page, b.text)).toBeVisible();
    await page.getByLabel("Buscar").fill(`tutorial-medico`);
    await expect(card(page, c.text)).toBeVisible();
    await expect(page.locator(".sec h3", { hasText: "Descartado" })).toBeVisible();
    await page.getByLabel("Buscar").fill("");
    await expect(page.getByRole("tab", { name: /^Inbox/ })).toHaveAttribute("aria-selected", "true");
  });

  test("CARD-19 search finds a card by its project's name", async ({ page, request }) => {
    const p = await apiProject(request, { name: unique("Odontólogo") });
    const c = await apiCreate(request, { text: unique("pedir turno"), state: "backlog", projectId: p.id });
    await open(page);
    await page.getByLabel("Buscar").fill(p.name.replace("ó", "o").toUpperCase());
    await expect(card(page, c.text)).toBeVisible();
  });

  test("CARD-20 'Trabajar con Claude' opens claude.ai with a prompt naming the card", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("con Claude"), note: "contexto", links: [{ url: "https://example.com/x" }] });
    await open(page);
    const href = await card(page, c.text).getByRole("link", { name: "Trabajar con Claude" }).getAttribute("href");
    const prompt = new URL(href!).searchParams.get("q")!;
    expect(href).toMatch(/^https:\/\/claude\.ai\/new\?q=/);
    expect(prompt).toContain(c.id);
    expect(prompt).toContain(c.text);
    expect(prompt).toContain("contexto");
    expect(prompt).toContain("https://example.com/x");
    expect(prompt).toContain("conector");
  });
});

test.describe("manual order, time and due date", () => {
  // A day used only by this test, so its section holds only these cards.
  const orderDay = () => addDays(todayAR(), 5);

  test("CARD-21 ▲▼ and dragging reorder a section, and the order is saved", async ({ page, request }) => {
    const tag = unique("orden");
    const made: Card[] = [];
    for (const n of ["A", "B", "C"]) made.push(await apiCreate(request, { text: `${tag} ${n}`, state: "week", day: orderDay() }));
    await open(page);
    await goTab(page, "Esta semana");
    const texts = () => page.locator(`.item[data-group="semana:${orderDay()}"] .txt`).allTextContents();
    await expect.poll(texts).toEqual([`${tag} A`, `${tag} B`, `${tag} C`]);

    await expect(card(page, `${tag} A`).getByLabel("Subir")).toBeDisabled();
    await expect(card(page, `${tag} C`).getByLabel("Bajar")).toBeDisabled();
    await card(page, `${tag} A`).getByLabel("Bajar").click();
    await expect.poll(texts).toEqual([`${tag} B`, `${tag} A`, `${tag} C`]);
    await expect
      .poll(async () => (await Promise.all(made.map((m) => apiGet(request, m.id)))).map((m) => m.position))
      .toEqual([1, 0, 2]);

    // Drag C above B.
    const grip = card(page, `${tag} C`).getByLabel("Arrastrar para reordenar");
    // Centre C, so B (right above it) is on screen too, wherever the section falls in the week.
    await card(page, `${tag} C`).evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(grip).toBeInViewport();
    await expect(card(page, `${tag} B`)).toBeInViewport();
    const from = (await grip.boundingBox())!;
    const to = (await card(page, `${tag} B`).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, to.y + 5, { steps: 12 });
    await page.mouse.up();
    await expect.poll(texts).toEqual([`${tag} C`, `${tag} B`, `${tag} A`]);

    await expect
      .poll(async () => (await Promise.all(made.map((m) => apiGet(request, m.id)))).map((m) => m.position))
      .toEqual([2, 1, 0]);
    await page.reload();
    await goTab(page, "Esta semana");
    await expect.poll(texts).toEqual([`${tag} C`, `${tag} B`, `${tag} A`]);
  });

  test("CARD-22 in Hoy a time puts the card first; the time shows as a chip outside Hoy", async ({ page, request }) => {
    const tag = unique("hora");
    const first = await apiCreate(request, { text: `${tag} sin hora`, state: "week", day: todayAR() });
    const later = await apiCreate(request, { text: `${tag} con hora`, state: "week", day: todayAR() });
    const elsewhere = await apiCreate(request, { text: `${tag} otro día`, state: "week", day: addDays(todayAR(), 1), time: "09:15" });
    await open(page);
    await goTab(page, "Hoy");
    await card(page, later.text).getByLabel("Hora para hoy").fill("08:00");
    await card(page, later.text).getByLabel("Hora para hoy").blur();
    await expect.poll(async () => (await apiGet(request, later.id)).time).toBe("08:00");
    const order = await page.locator("#view .item .txt").allTextContents();
    expect(order.indexOf(later.text)).toBeLessThan(order.indexOf(first.text));
    await goTab(page, "Esta semana");
    await expect(card(page, elsewhere.text).locator("[data-chip='time']")).toHaveText("09:15");
  });

  test("CARD-22 a scheduled card with a time shows both in its chip", async ({ page, request }) => {
    const day = addDays(todayAR(), 25);
    const c = await apiCreate(request, { text: unique("programada con hora"), state: "backlog", day, time: "10:00" });
    await open(page);
    await goTab(page, "Pila");
    await expect(card(page, c.text).locator("[data-chip='scheduled']")).toHaveText(`para el ${dayMonth(day)} · 10:00`);
    await expect(card(page, c.text).locator("[data-chip='time']")).toHaveCount(0);
  });

  test("CARD-23 a due date shows as a chip, red when 3 days or less remain or it passed", async ({ page, request }) => {
    const today = todayAR();
    const far = await apiCreate(request, { text: unique("lejos"), state: "backlog", dueDate: addDays(today, 20) });
    const soon = await apiCreate(request, { text: unique("pronto"), state: "backlog", dueDate: addDays(today, 2) });
    const now = await apiCreate(request, { text: unique("hoy vence"), state: "backlog", dueDate: today });
    const past = await apiCreate(request, { text: unique("pasada"), state: "backlog", dueDate: addDays(today, -1) });
    await open(page);
    await goTab(page, "Pila");
    const chip = (t: string) => card(page, t).locator("[data-chip='due']");
    await expect(chip(far.text)).toHaveText(/^vence .+ · 20 d$/);
    await expect(chip(far.text)).not.toHaveClass(/due/);
    await expect(chip(soon.text)).toHaveText(/^vence .+ · 2 d$/);
    await expect(chip(soon.text)).toHaveClass(/due/);
    await expect(chip(now.text)).toHaveText("vence hoy");
    await expect(chip(past.text)).toHaveText("venció hace 1 d");
    await expect(chip(past.text)).toHaveClass(/due/);
  });

  test("CARD-24 a card due within 7 days and without a day appears in the yellow box until it gets one", async ({ page, request }) => {
    const c = await apiCreate(request, { text: unique("ubicar"), state: "backlog", dueDate: addDays(todayAR(), 3) });
    const far = await apiCreate(request, { text: unique("tranqui"), state: "backlog", dueDate: addDays(todayAR(), 30) });
    await open(page);
    const box = page.locator("#soon");
    await expect(box).toContainText("Vence en los próximos 7 días · ubicalo en un día");
    await expect(box.locator(`[data-soon="${c.id}"]`)).toBeVisible();
    await expect(box.locator(`[data-soon="${far.id}"]`)).toHaveCount(0);
    await box.locator(`[data-soon="${c.id}"] select`).selectOption(addDays(todayAR(), 1));
    await expect.poll(async () => apiGet(request, c.id)).toMatchObject({ state: "week", day: addDays(todayAR(), 1) });
    await expect(box.locator(`[data-soon="${c.id}"]`)).toHaveCount(0);
  });
});
