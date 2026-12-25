import fs from 'node:fs'
for(const file of fs.readdirSync('fixtures/demos')){
 const d=JSON.parse(fs.readFileSync('fixtures/demos/'+file))
 const p=d.publications.find(p=>p.doi&&p.abstract)
 const id=p.providerIds[0]
 const res=await fetch('https://api.openalex.org/works/'+id)
 if(!res.ok){console.log(id,res.status);continue}
 const w=await res.json()
 const words=[]
 for(const [token,positions] of Object.entries(w.abstract_inverted_index??{}))for(const i of positions)words[i]=token
 const doi=await fetch('https://doi.org/'+p.doi,{redirect:'manual',signal:AbortSignal.timeout(8000)}).catch(()=>null)
 console.log(id,p.doi,doi?.status,doi?.headers.get('location')?.split('/')[2],w.doi?.toLowerCase().endsWith(p.doi),p.title===w.title,p.year===w.publication_year,p.authors[0]===w.authorships[0]?.author.display_name,p.abstract===words.filter(Boolean).join(' ').replace(/\s+/g,' ').trim())
}
