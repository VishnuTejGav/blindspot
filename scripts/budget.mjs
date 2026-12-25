import fs from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
const demo=JSON.parse(fs.readFileSync('fixtures/demos/sleep-academic.json'))
const [base,a,b]=demo.mutations.map(m=>m.executedQuery)
const expanded='(academic performance OR academic achievement) AND (sleep deprivation OR insufficient sleep)'
const naive=base+' grades'
const log=process.argv.includes('--resume')?JSON.parse(fs.readFileSync('audit/budget-run.json')):{started:new Date(),requests:[]}
async function query(search,size,page=1){
 const prev=log.requests.find(r=>r.search===search&&r.page===page&&r.size===size&&r.status===200)
 if(prev)return prev.results.map(x=>x.id)
 const params=new URLSearchParams({search,'per-page':size,page,select:'id,doi,title,publication_year'})
 if(process.env.OPENALEX_API_KEY)params.set('api_key',process.env.OPENALEX_API_KEY)
 for(let i=0;i<6;i++){
 const start=Date.now()
 const r=await fetch('https://api.openalex.org/works?'+params,{signal:AbortSignal.timeout(15000)})
 const data=await r.json()
 const record={time:new Date(),search,size,page,status:r.status,ms:Date.now()-start,results:data.results}
 log.requests.push(record)
 console.log(search,size,page,r.status,record.ms)
 fs.writeFileSync('audit/budget-run.json',JSON.stringify(log,null,2))
 if(r.ok){await wait(12500);return data.results.map(x=>x.id)}
 if(r.status!==429||i===5)throw Error('Incomplete run, do not infer zero results')
 await wait(Math.max(15,Number(r.headers.get('retry-after')||15))*1000)
 }
}
const deep=await query(base,60)
const orig=await query(base,20)
const paged=orig.concat(await query(base,20,2),await query(base,20,3))
const mixed=orig.concat(await query(a,20),await query(b,20))
for(const [arm,rows] of Object.entries({orig,deep,paged,mixed,expanded:await query(expanded,60),naive:await query(naive,60)})){
 const ids=[...new Set(rows)]
 console.log(arm,rows.length,ids.length,ids.filter(x=>!orig.includes(x)).length,ids.filter(x=>!deep.includes(x)).length,deep.filter(x=>!ids.includes(x)).length)
}
