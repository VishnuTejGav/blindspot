import { expect, test } from "@playwright/test";
import fs from "fs";
import path from "path";

const SCREENSHOT_DIR = path.join(process.cwd(), "tests", "e2e", "screenshots");

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test("homepage, saved demo dashboard, stress test toggles, drawer, challenge modal, and exports", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });

  // 1. Desktop 1366x768 homepage
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Stress-test your research search" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Analyze Research" })).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "01-home-1366.png"), fullPage: true });

  // 2. Open Blindspot Challenge modal and reveal real measured result
  await page.getByRole("button", { name: /Blindspot Challenge/i }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Reveal measured result" }).click();
  await expect(page.getByText(/Actual additional distinct papers/i)).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "02-challenge-1366.png") });
  await page.getByRole("button", { name: /Open full Evidence Map/i }).click();

  // 3. Verify Dashboard & Evidence Map loaded from saved real OpenAlex snapshot
  await expect(page.getByRole("heading", { name: "Interactive Evidence Map" })).toBeVisible();
  await expect(page.getByText("Saved real OpenAlex snapshot")).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "03-dashboard-1366.png"), fullPage: true });

  // 4. Stress-test toggle: disable alternatives -> assert live dynamic lost feedback appears
  await page.getByRole("button", { name: "Disable alternatives" }).click();
  await expect(page.getByText(/no longer present|excluded from your active result set/i)).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "04-toggled-lost-1366.png") });

  // Restore all
  await page.getByRole("button", { name: "Enable all" }).click();

  // 5. Switch to accessible List view and open Publication Detail Drawer
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page.getByText(/citations/).first()).toBeVisible();
  // Click first publication row in the list
  const mapListSection = page.locator("div.max-h-\\[520px\\] button").first();
  await mapListSection.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("button", { name: "Relevant", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Relevant", exact: true }).click();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "05-drawer-1366.png") });
  await page.getByRole("button", { name: "Close publication details" }).click();

  // Switch back to Map view
  await page.getByRole("button", { name: "Map", exact: true }).click();

  // 6. Test wide desktop (1920x1080)
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "06-dashboard-1920.png"), fullPage: true });

  // 7. Test tablet (768x1024)
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "07-dashboard-768.png"), fullPage: true });

  // 8. Test mobile (390x844) — check no major horizontal overflow
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "08-dashboard-390.png"), fullPage: true });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 4);
  expect(overflow).toBe(false);

  // Also capture mobile homepage
  await page.goto("/");
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "09-home-390.png"), fullPage: true });
  const homeOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 4);
  expect(homeOverflow).toBe(false);

  // Filter out any benign Recharts SSR resize notices if present
  const seriousErrors = consoleErrors.filter((e) => !e.includes("Download the React DevTools"));
  expect(seriousErrors).toEqual([]);
});

test("health and demos API endpoints respond accurately", async ({ request }) => {
  const health = await request.get("/api/health");
  expect(health.ok()).toBe(true);
  const hJson = await health.json();
  expect(hJson.status).toBe("ok");
  expect(hJson.academicProvider).toBe("openalex");
  // Ensure no secret key value is ever exposed
  expect(JSON.stringify(hJson)).not.toMatch(/sk-|AIza/);

  const demos = await request.get("/api/demos");
  expect(demos.ok()).toBe(true);
  const dJson = await demos.json();
  expect(dJson.demos.length).toBe(3);

  const single = await request.get("/api/demos/sleep-academic");
  expect(single.ok()).toBe(true);
  const sJson = await single.json();
  expect(sJson.comparison.baselineCount).toBe(20);
  expect(sJson.comparison.additionalDistinctCount).toBeGreaterThan(0);

  const bench = await request.get("/api/benchmark");
  expect(bench.ok()).toBe(true);
  const bJson = await bench.json();
  expect(bJson.topicCount).toBe(100);
  expect(bJson.devCount).toBe(20);
  expect(bJson.heldOutCount).toBe(80);
  expect(bJson.preliminaryAuditReplay.rows.length).toBe(6);
});

test("validation dashboard renders honest pending state and real preliminary audit replay", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/validation");
  await expect(page.getByRole("heading", { name: /Validation & Benchmark Dashboard/i })).toBeVisible();
  await expect(page.getByText(/Round 2 Human-Labeled Benchmark/i)).toBeVisible();
  await expect(page.getByText(/Pilot Round 1 — Frozen Held-Out Results/i)).toBeVisible();
  await expect(page.getByRole("heading", { name: /Preliminary Single-Question Audit Probe/i })).toBeVisible();
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, "10-validation-1366.png"), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 4);
  expect(overflow).toBe(false);
});
