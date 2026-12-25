import {expect,it,vi,afterEach} from "vitest";
import fs from "node:fs";
import {compareReferences,parseReferences,stressReport} from "@/lib/analysis/stress";
import {loadSavedDemo} from "@/lib/demos";
import {loadRound2Summary} from "@/lib/benchmark/round2Summary";
import {POST} from "@/app/api/analyze/route";
import {generateSearchMutations} from "@/lib/mutations/engine";
import {buildBaselineQuery,extractConcepts} from "@/lib/query/parser";

afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
it("normalizes DOI/URL/work aliases, rejects unsupported identifiers and handles empty input",()=>{
 expect(parseReferences("https://openalex.org/w123\nW123\nDOI:10.1234/A\nhttps://doi.org/10.1234/a\nPMID:345")).toEqual({ids:["W123","10.1234/a"],invalid:["PMID:345"]});
 expect(compareReferences([],[],[])).toEqual([]);
});
it("tracks the sleep example without exposing cached abstract text",()=>{
 const a=loadSavedDemo("sleep-academic")!;
 expect(a.publications.every(p=>!p.abstract && p.relevance.excerpt===p.title)).toBe(true);
 const rows=stressReport(a,"W7161540182\nW4363678534\n10.29408/jel.v11i4.32075\nW000").comparisons[0];
 expect(rows.checks.map(x=>x.status)).toEqual(["Left","Stayed","Entered","Neither"]);
 a.snapshots[1].status="error";
 expect(stressReport(a,"W7161540182").comparisons.some(c=>c.id===rows.id)).toBe(false);
});
it("uses actual ranked IDs, independent of merged title and canonical paper metadata",()=>{
 const a=loadSavedDemo("sleep-academic")!;
 a.snapshots[0].rankedIds=[{work:"W22",doi:null,rank:5}];
 a.snapshots[1].rankedIds=[{work:"W23",doi:null,rank:1}];
 const row=stressReport(a,"W22").comparisons[0];
 expect(row.checks[0].before[0].rank).toBe(5);
 expect(row.lost).toBe(true);
 expect(row.added).toEqual(["achievement"]);
 expect(row.removed).toEqual(["performance"]);
});
it("reproduces every frozen warning from visible IDs only",()=>{
 const read=(f:string)=>JSON.parse(fs.readFileSync("benchmark/stress/"+f+".json","utf8"));
 const {splits,pairs}=read("scores");
 const logs=read("requests") as {topic:string;arm:number;status:number;results:{id:string}[]}[];
 expect(pairs.length).toBe(96);
 for(const pair of pairs){
   const {visible,withheld}=splits[pair.topic];
   expect(visible.some((x:string)=>withheld.includes(x))).toBe(false);
   const short=(x:string)=>x.split("/").pop()!;
   const page=(arm:number)=>logs.find(r=>r.topic===pair.topic&&r.arm===arm&&r.status===200)!.results.map((x,i)=>({work:short(x.id),rank:i+1,doi:null}));
   const checks=compareReferences(visible.map(short),page(0),page(pair.arm));
   expect(checks.some(c=>c.status==="Left")).toBe(pair.warnings.paired);
 }
});
it("reports distinct macro and micro recall and adjusted exact tests",()=>{
 const a=loadRound2Summary()!;
 expect(a.rows[7].micro).toBeCloseTo(31/983,6);
 expect(a.rows[7].recall.mean).toBeCloseTo(.0585,4);
 expect(a.pairedVsR2[6].holm).toBeCloseTo(.38671875,6);
});
it("keeps six concepts during a substitution",()=>{
 const q="thyroid cancer autopsy prevalence decades history geography";
 const c=extractConcepts(q).sort((a,b)=>b.importance-a.importance);
 expect(c.length).toBe(6);
 const base=buildBaselineQuery(c,q);
 const population=generateSearchMutations("x",base,c,[{id:"p",category:"narrower",perspectiveRole:"population",accepted:true,source:"gemini",originalTerm:c[0].term,suggestedTerm:"college students",confidence:1,changesScope:true,explanation:"test"}]);
 expect(population[1].executedQuery).toBe(base+" college students");
 const m=generateSearchMutations("x",base,c,[{id:"a",category:"synonym",accepted:true,source:"user",originalTerm:c[0].term,suggestedTerm:"altered",confidence:1,changesScope:false,explanation:"test"}]);
 expect(m[1].executedQuery).toBe(base.replace(c[0].term,"altered"));
});
it("passes literal expressions including case-sensitive operators without Gemini and never counts a failed variation",async()=>{
 vi.stubEnv("BLINDSPOT_AI_PROVIDER","gemini");vi.stubEnv("GEMINI_API_KEY","mock");
 const queries:string[]=[];
 vi.stubGlobal("fetch",async(url:string)=>{
   queries.push(new URL(url).searchParams.get("search")!);
   return queries.length===3?new Response(null,{status:429}):Response.json({results:[{id:"W9",title:"Example"}]});
 });
 const question='"alpha" AND beta',strategies=['"alpha" and beta','"alpha" OR beta'];
 const res=await POST(new Request("http://localhost/api/analyze",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({question,strategies,allowAI:true})}));
 const d=await res.json();
 expect(queries).toEqual([question,...strategies]);
 expect(d.warnings.partialFailures).toHaveLength(1);
 expect(stressReport(d,"W9").comparisons).toHaveLength(1);
});
