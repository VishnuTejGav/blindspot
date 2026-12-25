import { afterEach, expect, it, vi } from "vitest";
import {searchOpenAlex} from "@/lib/providers/openalex";
import {runResearchAnalysis} from "@/lib/analysis/pipeline";
import {POST} from "@/app/api/query/route";
import {loadSavedDemo} from "@/lib/demos";
import {exportAsCsv} from "@/lib/export";
const params={query:"example",mutationId:"m",skipCache:true};
const question="How does sleep deprivation affect academic performance?";
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
it.each([429,503])("distinguishes %i from zero results",async status=>{
 vi.stubGlobal("fetch",async()=>new Response(null,{status}));
 expect((await searchOpenAlex(params)).snapshot.errorMessage).toContain(String(status));
});
it("times out without leaking provider errors",async()=>{
 vi.stubGlobal("fetch",(_:string,init:RequestInit)=>new Promise((_,reject)=>init.signal?.addEventListener("abort",()=>reject(new DOMException("test","AbortError")))));
 expect((await searchOpenAlex({...params,timeoutMs:10})).snapshot.errorMessage).toContain("timed out");
 vi.stubGlobal("fetch",async()=>{throw Error("secret")});
 await expect(runResearchAnalysis({question,skipCache:true})).rejects.toThrow("Network error");
});
it("keeps successful searches and missing abstracts, excludes failures from comparison",async()=>{
 let n=0;
 vi.stubGlobal("fetch",async()=>++n===2?new Response(null,{status:503}):Response.json({results:n===1?[{id:"W0"},{id:"W1",title:"Sleep"}]:[]}));
 const a=await runResearchAnalysis({question,skipCache:true});
 expect(a.publications[0].abstract).toBeNull();
 expect(a.publications[0].provenance[0].rank).toBe(2);
 expect(a.snapshots.length).toBe(a.mutations.length+1);
 expect(a.warnings.partialFailures).toHaveLength(1);
});
it.each([true,false])("routes validated perspectives to OpenAlex or falls back (%s)",async valid=>{
 vi.stubEnv("BLINDSPOT_AI_PROVIDER","gemini");vi.stubEnv("GEMINI_API_KEY","mock");
 const terms:string[]=[];
 vi.stubGlobal("fetch",async(url:string,opts:RequestInit)=>{
   if(url.includes("googleapis")){
     expect(url).not.toContain("mock");
     expect(opts.body).not.toContain("paper payload");
     const suggestion={originalTerm:"sleep deprivation",suggestedTerm:"caffeine intake",category:"related_disciplinary",explanation:"Caffeine may confound this association.",changesScope:false};
     return Response.json({candidates:[{content:{parts:[{text:valid?JSON.stringify({suggestions:[suggestion]}):"oops"}]}}]});
   }
   terms.push(new URL(url).searchParams.get("search")!);
   return Response.json({results:[{id:"W"+terms.length,title:"paper payload"}]})
 });
 const d=await runResearchAnalysis({question,skipCache:true});
 expect(d.warnings.aiProviderUsed).toBe(valid?"gemini":"deterministic");
 if(valid){
   expect(terms).toContain("academic performance sleep deprivation caffeine intake");
   expect(d.mutations[1].changesScope).toBe(true);
   expect(d.publications[1].retrievedBy).toContain(d.mutations[1].id)
 }else expect(d.warnings.aiFallbackReason).toBeTruthy()
});
it("extends a demo via the query route and protects CSV cells",async()=>{
 const analysis=loadSavedDemo("sleep-academic")!;
 analysis.publications[0].title="=unexpected";
 expect(exportAsCsv(analysis,{})).toContain("'=unexpected");
 vi.stubGlobal("fetch",async()=>Response.json({results:[]}));
 const request=(analysis:unknown)=>new Request("http://localhost/api/query",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({analysis,mode:"custom_term",customTerm:"naps"})});
 expect((await POST(request(analysis))).status).toBe(200);
 expect((await POST(request({...analysis,publications:[{}]}))).status).toBe(400);
});
