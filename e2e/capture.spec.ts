// Spec: docs/specs/capture.md (CAP-*), the parts that the template already provides: installing and writing down
// without connection. Sharing from Android (CAP-02 to CAP-04) and CAP-07 come with the capture PR.

import { expect, test } from "@playwright/test";
import { card, open, unique, write } from "./helpers";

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
  const onServer = await (await request.get("/api/cards")).json();
  expect(onServer.filter((c: { text: string }) => c.text === text)).toHaveLength(1);
});
