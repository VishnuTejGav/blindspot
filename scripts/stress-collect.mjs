import fs from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'))
const dir='benchmark/stress/'
const gt=read('benchmark/ground-truth/sysrev-ground-truth.json').topics
const key=process.env.OPENALEX_API_KEY
if(!key)throw Error("Free OpenAlex key required")
const file=dir+'requests.json'
const log=fs.existsSync(file)?read(file):[]
async function collect(topic,arm,params){
 const old=log.filter(r=>r.topic===topic&&r.arm===arm)
 if(old.some(r=>r.status===200))return
 for(let i=old.length;i<2;i++){
  const time=new Date().toISOString(),start=Date.now()
  let status=0,results=[],retry=5
  try{
   const response=await fetch('https://api.openalex.org/works?'+new URLSearchParams({...params,api_key:key}),{signal:AbortSignal.timeout(18000)})
   status=response.status
   retry=Math.max(5,Number(response.headers.get("retry-after"))||5)
   if(response.ok){
     const data=await response.json()
     if(!Array.isArray(data.results))throw Error()
     results=data.results
   }
   const rem=response.headers.get('x-ratelimit-remaining')
   if(rem!==null && Number(rem)<250)process.exit(2)
  }catch{status=0}
  log.push({topic,arm,params,time,status,ms:Date.now()-start,results})
  fs.writeFileSync(file,JSON.stringify(log)+'\n')
  console.log(topic,arm,status,results.length)
  if(status===401||status===403)process.exit(1)
  await sleep(status===200?320:retry*1000)
  if(status===200)return
 }
}
const ids=[...new Set(gt.flatMap(t=>t.includedOpenAlexIds))]
for(let i=0;i<ids.length;i+=75)await collect("identity",i,{filter:"openalex:"+ids.slice(i,i+75).map(x=>x.split('/').pop()).join('|'),per_page:'100',select:'id,ids,publication_date'})
for(const [n,...terms] of read(dir+'topics.json')){
 const topic='sysrev-'+n
 const t=gt.find(x=>x.id===topic)
 const [a,b,c,d,e]=terms.map(x=>'"'+x+'"')
 const base=a+' AND '+b
 const variants=[base,base,b+' AND '+a,c+' AND '+b,a,base+' AND "randomized controlled trial"',d+' AND '+b,'('+a+' OR '+c+') AND ('+b+' OR '+e+')',terms.slice(0,3).join(' ')]
 for(const [arm,search] of variants.entries()){
   await collect(topic,arm,{search,filter:'from_publication_date:'+t.dateFromIso+',to_publication_date:'+t.dateToIso,per_page:'50',select:'id,doi,title,publication_date'})
 }
}
