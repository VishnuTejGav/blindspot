import { afterEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/audit/route";
import { loadSavedDemo } from "@/lib/demos";
import { describeFollowUp, recordedPage, type FollowUp } from "@/lib/analysis/follow-up";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const post = (body: object) => POST(new Request("http://localhost/api/audit", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
}));

it("replays the saved correction with a supplied gain and loss at the same depth", () => {
  const data = loadSavedDemo("sleep-academic")!;
  const test: FollowUp = { editId: "edit", kind: "correction", filters: {},
    before: recordedPage(data, data.snapshots[1]), after: recordedPage(data, data.snapshots[0]) };
  const result = describeFollowUp(test, ["W7161540182", "W4363678534", "10.29408/jel.v11i4.32075"]);
  expect([result.suppliedGained, result.suppliedLost]).toEqual([1, 1]);
  expect([result.recovered.length, result.retained.length, result.displaced.length]).toEqual([12, 8, 12]);
  expect(result.checks[0].after[0].rank).toBe(1);
  expect(test.before.cap).toBe(test.after.cap);
});

it("keeps the same query and filters in the depth test and checks the leading ranks", async () => {
  const seen: URL[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const request = new URL(url);
    seen.push(request);
    const count = Number(request.searchParams.get("per-page"));
    return Response.json({ results: Array.from({ length: count }, (_, index) => ({
      id: "https://openalex.org/W" + (index + 1), title: "Work " + (index + 1),
    })) });
  });
  const response = await post({ query: "test depth AND rank", kind: "depth", cap: 40, yearFrom: 2012 });
  expect(response.status).toBe(200);
  expect(seen.map(url => url.searchParams.get("per-page"))).toEqual(["40", "50"]);
  expect(seen.every(url => url.searchParams.get("search") === "test depth AND rank" &&
    url.searchParams.get("filter") === "from_publication_date:2012-01-01")).toBe(true);
  const pages = await response.json();
  const test = { ...pages, kind: "depth", editId: "depth", filters: { yearFrom: 2012 } };
  expect(describeFollowUp(test, ["W46"])).toMatchObject({ prefixMatches: true, beyond: [{ id: "W46", rank: 46 }] });
  pages.after.rows[0].work = "W99";
  expect(describeFollowUp(test, ["W46"]).prefixMatches).toBe(false);
});

it("does not send private IDs or generate an apparent comparison when a provider is unavailable", async () => {
  const requests: URL[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    requests.push(new URL(url));
    return new Response("unavailable", { status: 429 });
  });
  const input = { query: "edited cool term", candidate: "original cool term", kind: "correction", cap: 20 };
  expect((await post({ ...input, ids: ["W12"] })).status).toBe(400);
  expect((await post({ ...input, candidate: input.query })).status).toBe(400);
  const failed = await post(input);
  expect(failed.status).toBe(502);
  expect(await failed.json()).toEqual({ error: expect.stringContaining("rate limit") });
  expect(requests.map(url => [url.searchParams.get("search"), url.searchParams.get("per-page")]))
    .toEqual([[input.query, "20"], [input.candidate, "20"]]);
  vi.stubEnv("BLINDSPOT_DEMO_ONLY", "1");
  expect((await post(input)).status).toBe(503);
  expect(requests).toHaveLength(2);
});
