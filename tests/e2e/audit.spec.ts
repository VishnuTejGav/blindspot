import {test,expect} from "@playwright/test";
import fs from "node:fs";
test("pairwise comparison, downloads, keyboard, persistence and interrupted rerun",async({page,request})=>{
 const start=Date.now();
 await page.goto("/");
 const load=Date.now()-start;
 const button=(name:string)=>page.getByRole("button",{name,exact:true});
 await button("Explore map").click();
 const select=page.getByLabel("Compare baseline against a single variation");
 await select.selectOption({index:1});
 await expect(page.getByText("−12 absent")).toBeVisible();
 await expect(button("All (32)")).toBeVisible();
 await select.selectOption({index:0});
 await button("Zoom in").click();
 await button("Reset map view and filters").click();
 await page.locator("svg g[role=button]").first().press("Enter");
 await button("Close publication details").click();
 const t=Date.now();
 await button("Disable alternatives").click();
 await expect(page.getByText(/102 currently excluded/)).toBeVisible();
 console.log({load,toggle:Date.now()-t,heap:await page.evaluate(()=>Reflect.get(performance,"memory")?.usedJSHeapSize)});
 for(const name of ["CSV","JSON","BibTeX"]){
  const dl=page.waitForEvent("download");
  await button(name).click();
  const content=fs.readFileSync(await (await dl).path(),"utf8");
  expect(content).toContain("Sleep Deprivation");
  if(name==="JSON") expect(JSON.parse(content).activeMutationIds).toEqual(["mut_baseline"]);
 }
 await page.emulateMedia({media:"print"});
 expect((await page.pdf()).length).toBeGreaterThan(10000);
 await page.emulateMedia({media:"screen"});
 await button("Save configuration locally").click();
 await page.reload();
 await page.getByRole("button",{name:/Saved \(1\)/}).click();
 await page.getByRole("dialog").getByRole("button",{name:/sleep deprivation/i}).first().click();
 await expect(page.getByText(/102 currently excluded/)).toBeVisible();
 await page.route("**/api/analyze",r=>r.fulfill({contentType:"text/event-stream",body:"event: stage\ndata: {}\n\n"}));
 await button("Re-run live").click();
 await expect(page.getByText(/Analysis interrupted/)).toBeVisible();
 await expect(select).toBeVisible();
 for(const data of [{question:"!!!?"},{question:"example",yearFrom:2020,yearTo:2010}]){
   expect((await request.post("/api/analyze",{data})).status()).toBe(400)
 }
});
