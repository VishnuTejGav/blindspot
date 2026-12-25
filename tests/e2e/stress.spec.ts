import {test,expect} from "@playwright/test";
import fs from "node:fs";
test("known papers, map handoff and private export",async({page})=>{
  await page.setViewportSize({width:1366,height:850});
  await page.goto("/");
  await page.getByRole("button",{name:/Try the saved stress test/}).click();
  const panel=page.getByRole("region",{name:"Known paper check"});
  await expect(panel.getByText("1 Left")).toBeVisible();
  await expect(panel.getByText("1 Entered")).toBeVisible();
  await expect(panel.getByText("1 Stayed")).toBeVisible();
  await panel.getByRole("button",{name:"Compare on map"}).click();
  await expect(page.getByText("−12 absent")).toBeVisible();
  await panel.getByRole("button",{name:"Sleep Deprivation and Academic Performance",exact:true}).click();
  await page.getByRole("button",{name:"Close publication details"}).click();
  for (const width of [1920,1366,768,390]){
    await page.setViewportSize({width,height:900});
    await page.waitForTimeout(160);
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.evaluate(()=>window.scrollTo(0,0));
    await panel.screenshot({path:"test-results/stress-"+width+".png"});
  }
  await panel.getByLabel("Known paper comparison").selectOption({index:1});
  await panel.locator("textarea").fill("W7161540182\nW33333333333\nbad-id");
  await expect(panel.getByRole("alert")).toBeVisible();
  const dl=page.waitForEvent("download");
  await page.getByRole("button",{name:"JSON",exact:true}).click();
  const report=JSON.parse(fs.readFileSync(await (await dl).path(),"utf8"));
  expect(report.knownPaperAudit.ids).toHaveLength(2);
  expect(report.knownPaperAudit.comparisons).toHaveLength(6);
  expect(report.analysis.publications.every((p:{abstract:unknown})=>!p.abstract)).toBe(true);
});
test("strategy mode keeps input IDs private and preserves Boolean text",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"OpenAlex strategy"}).click();
  await page.locator("#research-question-input").fill("grades AND sleep");
  await page.getByLabel(/Comparison queries/).fill("grades OR sleep");
  await page.getByText(/Add known papers/).click();
  await page.getByLabel(/One DOI or OpenAlex/).fill("W33333333333");
  await page.route("**/api/analyze",async r=>{
    await r.fulfill({status:429,json:{error:"Please retry later"}});
  });
  const sent=page.waitForRequest("**/api/analyze");
  await page.getByRole("button",{name:"Compare searches"}).click();
  const body=(await sent).postDataJSON();
  expect(body.strategies).toEqual(["grades OR sleep"]);
  expect(body.allowAI).toBe(false);
  expect(JSON.stringify(body)).not.toContain("33333333333");
  await expect(page.getByText("Please retry later")).toBeVisible();
});
