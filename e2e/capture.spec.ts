// Spec: docs/specs/capture.md (CAP-*): installing, sharing from other apps and working without connection.
// Android's share sheet itself (CAP-02) is checked once on the phone; here, the manifest that asks for it and what
// the app does with what Android sends: a GET to "/?title=…&text=…&url=…".

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { apiCreate, apiProject, card, goTab, open, projectRow, tab, unique, write, type Card, type Project } from "./helpers";

async function share(page: Page, fields: Record<string, string>) {
  await page.goto(`/?${new URLSearchParams(fields)}`);
}

const onServer = async (request: APIRequestContext) => (await (await request.get("/api/cards")).json()) as Card[];

test("CAP-01 has what Chrome needs to offer installing it", async ({ page, request }) => {
  await open(page);
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute("href");
  const manifest = await (await request.get(manifestHref!)).json();
  expect(manifest).toMatchObject({ name: "Libreta", display: "standalone", start_url: "/" });
  const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
  expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === "maskable")).toBe(true);
  for (const icon of manifest.icons) expect((await request.get(icon.src)).ok()).toBe(true);
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()))).toBe(true);
});

test("CAP-02 the manifest asks to be a share target for text and links", async ({ page, request }) => {
  await open(page);
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute("href");
  const manifest = await (await request.get(manifestHref!)).json();
  expect(manifest.share_target).toEqual({
    action: "/",
    method: "GET",
    params: { title: "title", text: "text", url: "url" },
  });
});

test("CAP-03 sharing a title and a link creates an Inbox card and opens the Inbox", async ({ page, request }) => {
  await open(page);
  await goTab(page, "Pila"); // the share opens on the Inbox whatever tab was open
  const title = unique("Artículo compartido");
  await share(page, { title, url: "https://example.com/articulo" });
  await expect(page.locator("#toast")).toContainText("Guardado en el Inbox");
  await expect(tab(page, "Inbox")).toHaveAttribute("aria-selected", "true");
  await expect(card(page, title)).not.toHaveClass(/pending/);
  expect(new URL(page.url()).search).toBe(""); // reloading does not share again
  const saved = (await onServer(request)).find((c) => c.text === title)!;
  expect(saved).toMatchObject({ state: "inbox", links: [{ url: "https://example.com/articulo" }] });
});

test("CAP-03 shared text with a link inside: the text without the link, the link under it", async ({ page, request }) => {
  await open(page);
  const words = unique("Mirá este video");
  await share(page, { text: `${words} https://example.com/video?v=1` });
  await expect(card(page, words)).not.toHaveClass(/pending/);
  const saved = (await onServer(request)).find((c) => c.text === words)!;
  expect(saved.links.map((l) => l.url)).toEqual(["https://example.com/video?v=1"]);
});

test("CAP-03 a share with only a link is named after the site", async ({ page, request }) => {
  await open(page);
  const url = `https://www.example.org/${unique("solo-link").replace(" ", "-")}`;
  await share(page, { url });
  await expect(page.locator("#toast")).toContainText("Guardado en el Inbox");
  await expect.poll(async () => (await onServer(request)).filter((c) => c.links.some((l) => l.url === url)).map((c) => c.text)).toEqual(["example.org"]);
});

test("CAP-04 sharing the same thing twice within a minute creates one card", async ({ page, request }) => {
  await open(page);
  const title = unique("Dos veces");
  await share(page, { title, url: "https://example.com/dos" });
  await expect(card(page, title)).not.toHaveClass(/pending/);
  await share(page, { title, url: "https://example.com/dos" });
  await expect(page.locator("#toast")).toContainText("Ya estaba en el Inbox");
  await expect(page.locator("body[data-synced='1']")).toHaveCount(1);
  expect((await onServer(request)).filter((c) => c.text === title)).toHaveLength(1);
});

test("CAP-05 without connection the app still opens with the cards seen last time", async ({ page, context }) => {
  await open(page);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const text = unique("antes del corte");
  await write(page, text);
  await expect(card(page, text)).not.toHaveClass(/pending/);
  await context.setOffline(true);
  await page.reload();
  await expect(card(page, text)).toBeVisible();
  await context.setOffline(false);
});

test("CAP-06 a card written offline is kept, marked pending, and sent when back online", async ({ page, context, request }) => {
  await open(page);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const text = unique("sin señal");

  await context.setOffline(true);
  await write(page, text);
  await expect(page.locator(".item.pending", { hasText: text })).toContainText("Pendiente de envío");
  await expect(page.locator("#notice")).toContainText("Sin conexión");

  await page.reload(); // still offline: the service worker serves the app and the queue survives
  await expect(page.locator(".item.pending", { hasText: text })).toBeVisible();

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(card(page, text)).not.toHaveClass(/pending/);
  await expect(page.locator("#toast")).toContainText("Se envió 1 tarjeta anotada sin conexión");
  expect((await onServer(request)).filter((c) => c.text === text)).toHaveLength(1);
});

test("CAP-06 sharing without connection is kept and sent when back online", async ({ page, context, request }) => {
  await open(page);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  const title = unique("compartido sin señal");
  await context.setOffline(true);
  await share(page, { title, url: "https://example.com/sin-senal" });
  await expect(page.locator(".item.pending", { hasText: title })).toBeVisible();
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(card(page, title)).not.toHaveClass(/pending/);
  expect((await onServer(request)).filter((c) => c.text === title)).toHaveLength(1);
});

test("CAP-07 without connection, moving, editing and marking done are off and say so", async ({ page, context, request }) => {
  const c = await apiCreate(request, { text: unique("quieta"), state: "backlog" });
  await open(page);
  await goTab(page, "Pila");
  await context.setOffline(true);
  const item = card(page, c.text);
  await expect(item).toContainText("Sin conexión");
  await expect(item.getByRole("button", { name: "Esta semana" })).toBeDisabled();
  await expect(item.getByRole("button", { name: "Editar" })).toBeDisabled();
  await expect(item.getByLabel("Marcar como hecha")).toBeDisabled();
  await expect(item.getByLabel("Día")).toBeDisabled();
  await item.locator(".txt").click();
  await expect(page.getByLabel("Editar texto")).toHaveCount(0); // no inline edit either
  // Writing down still works offline (CAP-06).
  await expect(page.getByLabel("Anotar algo")).toBeEnabled();

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(item.getByRole("button", { name: "Esta semana" })).toBeEnabled();
  expect((await onServer(request)).find((x) => x.id === c.id)).toMatchObject({ state: "backlog", version: c.version });
});

const projectsOnServer = async (request: APIRequestContext) =>
  (await (await request.get("/api/projects")).json()) as Project[];

test("CAP-08 a project created offline is kept, marked pending, and sent when back online", async ({ page, context, request }) => {
  await open(page);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await goTab(page, "Proyectos");
  const name = unique("Proyecto sin señal");

  await context.setOffline(true);
  await write(page, name);
  const row = projectRow(page, name);
  await expect(row).toHaveClass(/pending/);
  await expect(row).toContainText("Pendiente de envío");
  await expect(page.locator("#toast")).toContainText("Se crea cuando vuelva la señal");
  await row.click();
  await expect(page.locator(".ppage")).toHaveCount(0); // a pending project cannot be opened

  await page.reload(); // still offline: the queue survives
  await expect(projectRow(page, name)).toHaveClass(/pending/);

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(projectRow(page, name)).not.toHaveClass(/pending/);
  await expect(page.locator("#toast")).toContainText("Se envió 1 proyecto creado sin conexión");
  const sent = (await projectsOnServer(request)).filter((p) => p.name === name);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ parentId: null });
  expect(sent[0]!.color).not.toBeNull(); // the server picked its colour (PRJ-17)
});

test("CAP-08 a sub-project created offline is sent under its parent", async ({ page, context, request }) => {
  const parent = await apiProject(request, { name: unique("Padre offline") });
  await open(page);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await goTab(page, "Proyectos");
  await projectRow(page, parent.name).click();
  await context.setOffline(true);
  await page.getByRole("button", { name: "Nuevo subproyecto" }).click();
  const sub = unique("Sub offline");
  await page.getByLabel("Nombre del subproyecto").fill(sub);
  await page.getByRole("button", { name: "Crear" }).click();
  await expect(projectRow(page, sub)).toHaveClass(/pending/); // listed on the parent's page at once

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(projectRow(page, sub)).not.toHaveClass(/pending/);
  expect((await projectsOnServer(request)).filter((p) => p.name === sub)).toEqual([
    expect.objectContaining({ parentId: parent.id }),
  ]);
});

test("CAP-08 a name taken while offline is not created and a notice says so", async ({ page, context, request }) => {
  await open(page);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await goTab(page, "Proyectos");
  const name = unique("Tomado");
  await context.setOffline(true);
  await write(page, name);
  await expect(projectRow(page, name)).toHaveClass(/pending/);
  await apiProject(request, { name }); // meanwhile, someone else (Claude) creates it

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator("#notice")).toContainText(`No se creó el proyecto «${name}»: ya hay uno con ese nombre ahí.`);
  await expect(projectRow(page, name)).toHaveCount(1);
  await expect(projectRow(page, name)).not.toHaveClass(/pending/);
  expect((await projectsOnServer(request)).filter((p) => p.name === name)).toHaveLength(1);
});

test("CAP-08 a repeated name is refused at once, pending projects included", async ({ page, context, request }) => {
  await open(page);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await goTab(page, "Proyectos");
  const name = unique("Dos veces");
  await context.setOffline(true);
  await write(page, name);
  await write(page, name.toUpperCase());
  await expect(page.locator("#toast")).toContainText("Ya hay un proyecto con ese nombre ahí");
  await expect(page.locator(".prow.pending")).toHaveCount(1);

  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(projectRow(page, name)).not.toHaveClass(/pending/);
  expect((await projectsOnServer(request)).filter((p) => p.name.toLowerCase() === name.toLowerCase())).toHaveLength(1);
});
