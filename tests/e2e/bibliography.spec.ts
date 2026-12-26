import { expect, test } from "@playwright/test";

test("homepage entry points, offline BibTeX audit, ambiguous picker, and responsive screenshots", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/");

  // Verify updated positioning & clean entry points
  await expect(
    page.getByRole("heading", { name: /See what your search might be missing/i })
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Import references" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Explore a demonstration/i })).toBeVisible();
  await page.screenshot({ path: "tests/e2e/screenshots/13-home-upgrade-1366.png", fullPage: true });

  // Open Personalized Research Audit -> load real 6-paper BibTeX demo offline
  await page.getByRole("button", { name: "Import references" }).click();
  await expect(page.getByRole("heading", { name: "Personalized Research Audit" })).toBeVisible();
  await page.getByRole("button", { name: /Load real BibTeX demo/i }).click();

  await expect(page.getByText("6 matched", { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(page.getByText("4 of 6 matched papers appear in baseline top 20; 2 absent.")).toBeVisible();
  await expect(page.getByText("Found in another variation").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: /Terminology gaps/i })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Perspective & scope gaps/i })).toBeVisible();
  await page.screenshot({ path: "tests/e2e/screenshots/14-bib-audit-1366.png", fullPage: true });

  // Verify export triggers download with expected JSON fields
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export Audit JSON" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^blindspot-bibliography-audit-\d+\.json$/);

  // Test ambiguous title workflow & duplicate detection
  await page.getByRole("button", { name: /Test ambiguous titles/i }).click();
  await expect(page.getByText("1 duplicate")).toBeVisible({ timeout: 10000 });

  // Send matched IDs straight to Evidence Map / Known paper check
  await page.getByRole("button", { name: /Track on Evidence Map/i }).click();
  await expect(page.getByRole("region", { name: "Known paper check" })).toBeVisible({ timeout: 10000 });

  // Responsive overflow checks across 1920, 768, 390
  for (const [w, h, shot] of [
    [1920, 1080, "15-home-upgrade-1920.png"],
    [768, 1024, "16-home-upgrade-768.png"],
    [390, 844, "17-home-upgrade-390.png"],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    expect(overflow, `Horizontal overflow at ${w}px`).toBe(false);
    await page.screenshot({ path: `tests/e2e/screenshots/${shot}`, fullPage: true });
  }

  // Mobile bibliography audit overflow check
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Import references" }).click();
  await page.getByRole("button", { name: /Load real BibTeX demo/i }).click();
  await expect(page.getByText("6 matched", { exact: true })).toBeVisible({ timeout: 10000 });
  const bibOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1
  );
  expect(bibOverflow, "Horizontal overflow in bibliography audit at 390px").toBe(false);
  await page.screenshot({ path: "tests/e2e/screenshots/18-bib-audit-390.png", fullPage: true });
});
