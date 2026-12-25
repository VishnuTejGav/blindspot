import { expect, test } from "@playwright/test";
import fs from "node:fs";

test("guided correction works with live APIs blocked and includes the undone test in export", async ({ page }) => {
  await page.route("**/api/{audit,analyze,query}", route => route.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.screenshot({ path: "test-results/final-home-390.png" });
  await page.getByRole("button", { name: "Try the saved stress test" }).click();
  const panel = page.getByRole("region", { name: "Known paper check" });
  await expect(panel.getByText("1 Left")).toBeVisible();
  await expect(panel.getByText(/Verified observation/)).toBeVisible();
  await panel.getByRole("button", { name: "Replay correction" }).click();
  const result = panel.getByRole("region", { name: "Verification results" });
  await expect(result.getByText("1 known paper recovered · 1 displaced")).toBeVisible();
  await expect(result.getByText("12 added")).toBeVisible();
  await expect(result.getByText("8 retained")).toBeVisible();
  for (const width of [390, 768, 1366]) {
    await page.setViewportSize({ width, height: 920 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await result.evaluate(node => node.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: `test-results/final-repair-${width}.png` });
  }
  await panel.getByRole("button", { name: "Undo test view" }).click();
  await expect(result).toBeHidden();
  const download = page.waitForEvent("download");
  await panel.getByRole("button", { name: "Download audit JSON" }).click();
  const report = JSON.parse(fs.readFileSync(await (await download).path(), "utf8"));
  expect(report.auditHistory.map((row: { action: string }) => row.action)).toEqual(["test", "undo"]);
  expect(report.auditHistory[0].result.after).toMatchObject({ cap: 20, source: "saved" });
  expect(report.auditHistory[0].trackedIds).toHaveLength(3);
});

test("offers the saved walkthrough after a live quota failure", async ({ page }) => {
  await page.route("**/api/analyze", route => route.fulfill({
    status: 429, json: { error: "OpenAlex quota reached." },
  }));
  await page.goto("/");
  await page.locator("#research-question-input").fill("Sleep deprivation and academic performance");
  await page.getByRole("button", { name: "Analyze Research" }).click();
  const error = page.getByRole("alert");
  await expect(error.getByText("OpenAlex quota reached.")).toBeVisible();
  await error.getByRole("button", { name: "Open saved stress test" }).click();
  await expect(page.getByRole("button", { name: "Replay correction" })).toBeVisible();
});
