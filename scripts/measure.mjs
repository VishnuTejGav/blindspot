const url="http://127.0.0.1:3000/api/"
const t=performance.now()
const reads=await Promise.all(Array.from({length:4},()=>fetch(url+"demos/sleep-academic").then(r=>r.json())))
console.log("4 demo reads",Math.round(performance.now()-t),reads.map(r=>r.publications.length))
const start=performance.now()
const res=await fetch(url+"analyze",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({question:reads[0].researchQuery.question,resultsPerQuery:20,maxVariations:6})})
const result=await res.json()
console.log("analysis",res.status,Math.round(performance.now()-start),result.error??result.snapshots.map(s=>[s.status,s.durationMs,s.returnedCount]),result.publications?.length)
