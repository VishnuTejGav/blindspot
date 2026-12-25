import fs from "node:fs";
import assert from "node:assert/strict";
import {tokenize} from "../lib/query/parser";
import type {AnalysisResult} from "../lib/types";
for(const f of fs.readdirSync("fixtures/demos")){
 const d:AnalysisResult=JSON.parse(fs.readFileSync("fixtures/demos/"+f,"utf8"));
 const ps=d.publications,c=d.comparison,n=ps.length;
 const sets=d.snapshots.map(s=>{
   const rows=ps.flatMap(p=>p.provenance.filter(v=>v.mutationId===s.mutationId).map(v=>{
     assert.equal(v.executedQuery,s.executedQuery);
     assert.equal(v.retrievedAt,s.retrievedAt);
     return {id:p.id,rank:v.rank}
   })).sort((x,y)=>x.rank-y.rank);
   const missing=f.startsWith("social") && s.executedQuery.startsWith("anxiety symptoms") ? [13] : []
   assert.deepEqual(rows.map(x=>x.rank),Array.from({length:s.returnedCount},(_,i)=>i+1).filter(r=>!missing.includes(r)))
   return rows.map(x=>x.id)
 })
 const base=sets[0],alts=new Set(sets.slice(1).flat())
 assert.equal(new Set(sets.flat()).size,n)
 assert.equal(c.sharedCount,base.filter(id=>alts.has(id)).length)
 assert.equal(c.additionalDistinctCount,n-base.length)
 assert.equal(c.baselinePoolCoverage,base.length/n)
 assert.equal(c.activePoolCoverage,1)
 console.log(f,n,c.additionalDistinctCount,c.sharedCount,c.additionalPotentiallyRelevantCount)
 for(const [i,ids] of sets.entries()){
   const p=c.perMutation[i],both=ids.filter(id=>base.includes(id)).length
   const extra=ids.length-both,lost=base.length-both
   const exclusive=ids.filter(id=>sets.filter(s=>s.includes(id)).length===1).length
   assert.deepEqual([extra,lost,exclusive,both/(ids.length+lost),both/base.length,extra/base.length],
   [p.newVsBaselineCount,p.lostVsBaselineCount,p.exclusiveCount,p.jaccardVsBaseline,p.baselineRetention,p.relativeRetrievalGain])
   console.log(p.shortLabel,extra,lost,both,exclusive,p.jaccardVsBaseline)
 }
 const q=[...new Set(tokenize(d.researchQuery.question))],other=new Set(d.mutations.flatMap(m=>m.addedTerms.flatMap(t=>tokenize(t))).filter(t=>!q.includes(t)))
 const docs=ps.map(p=>[...tokenize(p.title),...tokenize(p.title),...tokenize(p.abstract||""),...tokenize(p.concepts.join(" "))])
 const avg=docs.flat().length/n
 const raw=docs.map(doc=>q.reduce((score,t)=>{
   const tf=doc.filter(w=>w===t).length,df=docs.filter(x=>x.includes(t)).length
   return score+Math.log((n+1)/(df+.5))*tf*2.5/(tf+.375+1.125*doc.length/avg)
 },0))
 const concepts=d.researchQuery.concepts
 ps.forEach((p,i)=>{
   const cov=concepts.reduce((v,c)=>{
     const w=tokenize(c.normalized)
     return v+([p.title,p.abstract||""].some(t=>t.toLowerCase().includes(c.normalized))?1:w.filter(t=>docs[i].includes(t)).length/w.length>=.5?.55:0)
   },0)/concepts.length
   const title=q.filter(t=>tokenize(p.title).includes(t)).length/q.length
   const boost=Math.min(4,[...other].filter(t=>docs[i].includes(t)).length)*.025
   const score=+(.46*raw[i]/Math.max(...raw)+.30*cov+.14*title+boost).toFixed(4)
   assert.equal(score,p.relevance.score)
   assert.equal(+raw[i].toFixed(4),p.relevance.bm25Raw)
 })
}
